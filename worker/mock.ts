// Serving mock calls (/x/<id>/...) and the mock management API.

import { Hono, type Context } from 'hono'
import { resolveMock } from '../shared/engine'
import { DAY_MS, LIMITS } from '../shared/limits'
import type { CorsConfig, Header, MockView, StoredMock } from '../shared/types'
import { ValidationError, validateDefinition } from '../shared/validate'
import type { NewLogEntry } from './mocklog'
import {
  UNTRUSTED_CONTENT_HEADERS,
  bearer,
  headerList,
  isForbiddenResponseHeader,
  randomId,
  randomToken,
  readLimited,
  safeEqual,
  sha256Hex,
  sleep,
  tokenFromProtocols,
} from './lib/util'

export const MOCK_ID_RE = /^[a-z0-9]{10}$/
const TTL_SECONDS = LIMITS.mockTtlDays * 24 * 60 * 60

const kvKey = (id: string) => `mock:${id}`

async function loadMock(env: Env, id: string): Promise<StoredMock | null> {
  if (!MOCK_ID_RE.test(id)) return null
  return env.MOCKS.get<StoredMock>(kvKey(id), 'json')
}

async function saveMock(env: Env, mock: StoredMock): Promise<void> {
  await env.MOCKS.put(kvKey(mock.id), JSON.stringify(mock), { expirationTtl: TTL_SECONDS })
}

function toView(m: StoredMock): MockView {
  const { tokenHash: _omit, ...view } = m
  return view
}

function logStub(env: Env, id: string) {
  return env.MOCK_LOG.get(env.MOCK_LOG.idFromName(id))
}

// ---- CORS ------------------------------------------------------------------------

export function corsHeaders(cors: CorsConfig, req: Request): Header[] {
  if (!cors.enabled) return []
  const origin = req.headers.get('origin')
  const out: Header[] = []
  const list = cors.origins.split(',').map((s) => s.trim()).filter(Boolean)
  const any = list.includes('*')
  if (any && !cors.credentials) out.push(['Access-Control-Allow-Origin', '*'])
  else if (origin && (any || list.includes(origin))) out.push(['Access-Control-Allow-Origin', origin], ['Vary', 'Origin'])
  else return [] // origin not allowed
  if (cors.credentials) out.push(['Access-Control-Allow-Credentials', 'true'])
  out.push(['Access-Control-Expose-Headers', '*'])
  return out
}

function preflightHeaders(cors: CorsConfig, req: Request): Header[] {
  const base = corsHeaders(cors, req)
  if (!base.length) return []
  const reqHeaders = req.headers.get('access-control-request-headers')
  const allowHeaders = cors.allowHeaders.trim() === '*' ? reqHeaders || '*' : cors.allowHeaders
  base.push(
    ['Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS'],
    ['Access-Control-Allow-Headers', allowHeaders],
    ['Access-Control-Max-Age', String(cors.maxAge)],
  )
  return base
}

function respond(status: number, headers: Header[], body: string | null): Response {
  const h = new Headers()
  for (const [k, v] of headers) {
    if (isForbiddenResponseHeader(k)) continue
    try {
      h.append(k, v)
    } catch {
      /* invalid header value: skip */
    }
  }
  for (const [k, v] of UNTRUSTED_CONTENT_HEADERS) h.set(k, v)
  h.set('Cache-Control', h.get('Cache-Control') ?? 'no-store')
  const noBody = status === 204 || status === 205 || status === 304 || status < 200
  return new Response(noBody ? null : body, { status, headers: h })
}

// ---- serving /x/<id>/... ---------------------------------------------------------------

export async function serveMock(c: Context<{ Bindings: Env }>, id: string, subPath: string): Promise<Response> {
  const started = Date.now()
  const req = c.req.raw
  const url = new URL(req.url)
  const mock = await loadMock(c.env, id)
  if (!mock) {
    return respond(
      404,
      [
        ['Content-Type', 'application/json; charset=utf-8'],
        ['Access-Control-Allow-Origin', '*'],
      ],
      JSON.stringify({ error: 'Mock not found. It may have expired (mocks live 30 days after their last edit).' }),
    )
  }

  const cf = (req as Request & { cf?: IncomingRequestCfProperties }).cf
  const country = typeof cf?.country === 'string' ? cf.country : null
  const log = (entry: Omit<NewLogEntry, 'ts' | 'method' | 'path' | 'query' | 'country' | 'durationMs'>) => {
    c.executionCtx.waitUntil(
      logStub(c.env, id)
        .append({
          ts: started,
          method: req.method,
          path: subPath,
          query: url.search.slice(1),
          country,
          durationMs: Date.now() - started,
          ...entry,
        })
        .catch(() => {}),
    )
  }
  const reqHeaders = headerList(req.headers).filter(([k]) => !k.startsWith('cf-') && k !== 'x-forwarded-proto' && k !== 'x-real-ip')

  const { success } = await c.env.MOCK_LIMITER.limit({ key: id })
  if (!success) {
    log({ status: 429, delayMs: 0, endpointId: null, responseName: 'rate limited', injected: false, preflight: false, limited: true, headers: reqHeaders, body: '', bodyTruncated: false })
    return respond(
      429,
      [['Content-Type', 'application/json; charset=utf-8'], ['Retry-After', '60'], ...corsHeaders(mock.cors, req)],
      JSON.stringify({ error: `Rate limit: this mock accepts about 120 requests per minute.` }),
    )
  }

  // CORS preflight
  if (req.method === 'OPTIONS' && req.headers.has('access-control-request-method') && mock.cors.enabled) {
    log({ status: 204, delayMs: 0, endpointId: null, responseName: 'preflight', injected: false, preflight: true, limited: false, headers: reqHeaders, body: '', bodyTruncated: false })
    return respond(204, preflightHeaders(mock.cors, req), null)
  }

  const { bytes, truncated } = await readLimited(req.body, 256 * 1024)
  const bodyText = new TextDecoder().decode(bytes)

  let result = resolveMock(mock, { method: req.method, path: subPath, query: url.searchParams, headers: req.headers, bodyText, bodyTruncated: truncated })
  if (result.sequence) {
    const { endpointId, at } = result.sequence
    try {
      result = at(await logStub(c.env, id).countSequenceCall(endpointId))
    } catch (err) {
      // Keep the mock working: answer with the default response, as if there were no sequence.
      console.error(err)
    }
  }
  if (result.delayMs > 0) await sleep(result.delayMs)

  const extra: Header[] = [['X-Mock-Endpoint', result.endpointId ?? 'none']]
  if (result.injected) extra.push(['X-Mock-Injected-Error', 'true'])
  if (result.sequenceStep) extra.push(['X-Mock-Sequence-Step', result.sequenceStep])
  const headers = [...result.headers, ...extra, ...corsHeaders(mock.cors, req)]
  log({
    status: result.status,
    delayMs: result.delayMs,
    endpointId: result.endpointId,
    responseName: result.responseName,
    injected: result.injected,
    preflight: false,
    limited: false,
    headers: reqHeaders,
    body: bodyText.slice(0, LIMITS.mockLogBodyBytes),
    bodyTruncated: truncated || bodyText.length > LIMITS.mockLogBodyBytes,
    ...(result.validationIssues ? { validationIssues: result.validationIssues } : {}),
  })
  return respond(result.status, headers, req.method === 'HEAD' ? null : result.body)
}

// ---- management API --------------------------------------------------------------------

type Env_ = { Bindings: Env }

async function authorized(c: Context<Env_>): Promise<StoredMock | Response> {
  const id = c.req.param('id') ?? ''
  const mock = await loadMock(c.env, id)
  if (!mock) return c.json({ error: 'Mock not found or expired' }, 404)
  const token = bearer(c.req.raw) ?? tokenFromProtocols(c.req.raw)
  if (!token || !safeEqual(await sha256Hex(token), mock.tokenHash)) return c.json({ error: 'This link does not allow editing' }, 401)
  return mock
}

async function readJson(c: Context<Env_>): Promise<unknown> {
  const len = Number(c.req.header('content-length') ?? 0)
  if (len > LIMITS.mockBytes * 2) throw new ValidationError('Request body is too large')
  const { bytes, truncated } = await readLimited(c.req.raw.body, LIMITS.mockBytes * 2)
  if (truncated) throw new ValidationError('Request body is too large')
  try {
    return JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    throw new ValidationError('Body must be JSON')
  }
}

export const mockApi = new Hono<Env_>()

mockApi.onError((err, c) => {
  if (err instanceof ValidationError) return c.json({ error: err.message }, 400)
  console.error(err)
  return c.json({ error: 'Something went wrong' }, 500)
})

mockApi.post('/', async (c) => {
  const ip = c.req.header('cf-connecting-ip') ?? 'local'
  if (!(await c.env.CREATE_LIMITER.limit({ key: `mock:${ip}` })).success) return c.json({ error: 'Too many new mocks, try again in a minute' }, 429)
  const def = validateDefinition(await readJson(c))
  const token = randomToken()
  const now = Date.now()
  const mock: StoredMock = {
    ...def,
    id: randomId(10),
    tokenHash: await sha256Hex(token),
    createdAt: now,
    updatedAt: now,
    expiresAt: now + LIMITS.mockTtlDays * DAY_MS,
  }
  await saveMock(c.env, mock)
  return c.json({ id: mock.id, token, mock: toView(mock) }, 201)
})

mockApi.get('/:id', async (c) => {
  const m = await authorized(c)
  return m instanceof Response ? m : c.json(toView(m))
})

mockApi.put('/:id', async (c) => {
  const m = await authorized(c)
  if (m instanceof Response) return m
  const def = validateDefinition(await readJson(c))
  const now = Date.now()
  const next: StoredMock = { ...def, id: m.id, tokenHash: m.tokenHash, createdAt: m.createdAt, updatedAt: now, expiresAt: now + LIMITS.mockTtlDays * DAY_MS }
  await saveMock(c.env, next)
  // A changed or removed sequence starts again from its first step.
  const before = new Map(m.endpoints.map((e) => [e.id, JSON.stringify(e.sequence)]))
  const after = new Map(next.endpoints.map((e) => [e.id, JSON.stringify(e.sequence)]))
  const changed = [...before].filter(([id, seq]) => seq && seq !== after.get(id)).map(([id]) => id)
  if (changed.length) {
    try {
      await logStub(c.env, m.id).resetSequences(changed)
    } catch (err) {
      console.error(err)
    }
  }
  return c.json(toView(next))
})

mockApi.delete('/:id', async (c) => {
  const m = await authorized(c)
  if (m instanceof Response) return m
  await c.env.MOCKS.delete(kvKey(m.id))
  await logStub(c.env, m.id).destroy()
  return c.json({ ok: true })
})

mockApi.get('/:id/log', async (c) => {
  const m = await authorized(c)
  if (m instanceof Response) return m
  return c.json(await logStub(c.env, m.id).list())
})

mockApi.delete('/:id/log', async (c) => {
  const m = await authorized(c)
  if (m instanceof Response) return m
  await logStub(c.env, m.id).clear()
  return c.json({ ok: true })
})

mockApi.delete('/:id/sequences/:endpointId', async (c) => {
  const m = await authorized(c)
  if (m instanceof Response) return m
  await logStub(c.env, m.id).resetSequences([c.req.param('endpointId')])
  return c.json({ ok: true })
})

mockApi.get('/:id/live', async (c) => {
  const m = await authorized(c)
  if (m instanceof Response) return m
  return logStub(c.env, m.id).fetch(c.req.raw)
})

