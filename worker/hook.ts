// Capturing webhooks (/h/<id>/...), the inspector API and replay.

import { Hono, type Context } from 'hono'
import { isHopHeader } from '../shared/headers'
import { LIMITS } from '../shared/limits'
import type { Header, ReplayResult } from '../shared/types'
import { ValidationError, validateHookResponse } from '../shared/validate'
import type { Result } from './inspector'
import { checkReplayTarget } from './lib/ssrf'
import {
  UNTRUSTED_CONTENT_HEADERS,
  bearer,
  fromBase64,
  headerList,
  isForbiddenResponseHeader,
  randomId,
  randomToken,
  readLimited,
  sha256Hex,
  sleep,
  tokenFromProtocols,
} from './lib/util'

export const HOOK_ID_RE = /^[a-z0-9]{12}$/

type Env_ = { Bindings: Env }

function stub(env: Env, id: string) {
  return env.INSPECTOR.get(env.INSPECTOR.idFromName(id))
}

const OPEN_CORS: Header[] = [
  ['Access-Control-Allow-Origin', '*'],
  ['Access-Control-Expose-Headers', '*'],
]

// ---- capture -----------------------------------------------------------------------------

export async function captureHook(c: Context<Env_>, id: string, subPath: string): Promise<Response> {
  const req = c.req.raw
  const url = new URL(req.url)
  const plain = (status: number, msg: string) =>
    new Response(JSON.stringify({ error: msg }), {
      status,
      headers: [['Content-Type', 'application/json; charset=utf-8'], ...OPEN_CORS, ...UNTRUSTED_CONTENT_HEADERS],
    })
  if (!HOOK_ID_RE.test(id)) return plain(404, 'Inspector not found')
  if (!(await c.env.HOOK_LIMITER.limit({ key: id })).success) {
    return plain(429, 'Rate limit: this inspector accepts about 120 requests per minute.')
  }

  const declared = Number(req.headers.get('content-length') ?? NaN)
  const { bytes, truncated, received } = await readLimited(req.body, LIMITS.hookBodyBytes)
  const cf = (req as Request & { cf?: IncomingRequestCfProperties }).cf
  const headers = headerList(req.headers).filter(([k]) => !k.startsWith('cf-') || k === 'cf-ipcountry')
  const ip = req.headers.get('cf-connecting-ip') ?? req.headers.get('x-real-ip')
  const result = await stub(c.env, id).capture({
    method: req.method,
    path: subPath,
    query: url.search.slice(1),
    headers,
    body: bytes,
    bodyTruncated: truncated,
    size: truncated && Number.isFinite(declared) ? declared : received,
    ip,
    country: typeof cf?.country === 'string' ? cf.country : null,
    city: typeof cf?.city === 'string' ? cf.city : null,
    colo: typeof cf?.colo === 'string' ? cf.colo : null,
  })
  if (!result) return plain(404, 'Inspector not found. It may have expired after 7 days without activity.')

  const cfg = result.response
  if (cfg.delayMs > 0) await sleep(Math.min(cfg.delayMs, LIMITS.maxDelayMs))
  const h = new Headers()
  for (const [k, v] of cfg.headers) {
    if (isForbiddenResponseHeader(k)) continue
    try {
      h.append(k, v)
    } catch {
      /* skip invalid */
    }
  }
  if (!h.has('content-type') && cfg.contentType) h.set('Content-Type', cfg.contentType)
  for (const [k, v] of OPEN_CORS) if (!h.has(k)) h.set(k, v)
  if (req.method === 'OPTIONS' && req.headers.has('access-control-request-method')) {
    h.set('Access-Control-Allow-Methods', '*')
    h.set('Access-Control-Allow-Headers', req.headers.get('access-control-request-headers') ?? '*')
  }
  for (const [k, v] of UNTRUSTED_CONTENT_HEADERS) h.set(k, v)
  h.set('X-Hook-Request-Id', result.id)
  h.set('Cache-Control', 'no-store')
  const noBody = req.method === 'HEAD' || cfg.status === 204 || cfg.status === 205 || cfg.status === 304 || cfg.status < 200
  return new Response(noBody ? null : cfg.body, { status: cfg.status, headers: h })
}

// ---- API ---------------------------------------------------------------------------------------

function unwrap<T>(c: Context<Env_>, r: Result<T>): Response {
  if (r.ok) return c.json(r.data as object)
  return c.json({ error: r.status === 404 ? 'Inspector not found or expired' : 'This link does not give access to the inspector' }, r.status)
}

function token(c: Context<Env_>): string | null {
  return bearer(c.req.raw) ?? tokenFromProtocols(c.req.raw)
}

function idParam(c: Context<Env_>): string | null {
  const id = c.req.param('id') ?? ''
  return HOOK_ID_RE.test(id) ? id : null
}

export const hookApi = new Hono<Env_>()

hookApi.onError((err, c) => {
  if (err instanceof ValidationError) return c.json({ error: err.message }, 400)
  console.error(err)
  return c.json({ error: 'Something went wrong' }, 500)
})

hookApi.post('/', async (c) => {
  const ip = c.req.header('cf-connecting-ip') ?? 'local'
  if (!(await c.env.CREATE_LIMITER.limit({ key: `hook:${ip}` })).success) return c.json({ error: 'Too many new inspectors, try again in a minute' }, 429)
  const id = randomId(12)
  const key = randomToken()
  const ok = await stub(c.env, id).init(await sha256Hex(key))
  if (!ok) return c.json({ error: 'Please try again' }, 409)
  return c.json({ id, key }, 201)
})

hookApi.get('/:id', async (c) => {
  const id = idParam(c)
  if (!id) return c.json({ error: 'Inspector not found' }, 404)
  const r = await stub(c.env, id).snapshot(token(c))
  if (r.ok) r.data.id = id
  return unwrap(c, r)
})

hookApi.get('/:id/requests/:rid', async (c) => {
  const id = idParam(c)
  if (!id) return c.json({ error: 'Inspector not found' }, 404)
  return unwrap(c, await stub(c.env, id).getRequest(token(c), c.req.param('rid')))
})

hookApi.delete('/:id/requests', async (c) => {
  const id = idParam(c)
  if (!id) return c.json({ error: 'Inspector not found' }, 404)
  return unwrap(c, await stub(c.env, id).clear(token(c)))
})

hookApi.put('/:id/response', async (c) => {
  const id = idParam(c)
  if (!id) return c.json({ error: 'Inspector not found' }, 404)
  let body: unknown
  try {
    body = await c.req.json()
  } catch {
    throw new ValidationError('Body must be JSON')
  }
  return unwrap(c, await stub(c.env, id).setResponse(token(c), validateHookResponse(body)))
})

hookApi.delete('/:id', async (c) => {
  const id = idParam(c)
  if (!id) return c.json({ error: 'Inspector not found' }, 404)
  return unwrap(c, await stub(c.env, id).destroy(token(c)))
})

hookApi.get('/:id/live', async (c) => {
  const id = idParam(c)
  if (!id) return c.json({ error: 'Inspector not found' }, 404)
  const t = token(c)
  const headers = new Headers(c.req.raw.headers)
  headers.set('authorization', `Bearer ${t ?? ''}`)
  return stub(c.env, id).fetch(new Request(c.req.raw.url, { headers }))
})

hookApi.post('/:id/requests/:rid/replay', async (c) => {
  const id = idParam(c)
  if (!id) return c.json({ error: 'Inspector not found' }, 404)
  let input: { url?: unknown; method?: unknown }
  try {
    input = await c.req.json()
  } catch {
    throw new ValidationError('Body must be JSON')
  }
  const target = typeof input.url === 'string' ? input.url.trim() : ''
  const problem = checkReplayTarget(target, c.env.ALLOW_PRIVATE_REPLAY === 'true')
  if (problem) return c.json({ error: problem }, 400)

  const r = await stub(c.env, id).getRequest(token(c), c.req.param('rid'))
  if (!r.ok) return unwrap(c, r)
  if (!(await c.env.REPLAY_LIMITER.limit({ key: id })).success) return c.json({ error: 'Too many replays, try again in a minute' }, 429)

  const orig = r.data
  const method = typeof input.method === 'string' && /^[A-Z]{3,7}$/.test(input.method) ? input.method : orig.method
  const headers = new Headers()
  for (const [k, v] of orig.headers) {
    const n = k.toLowerCase()
    if (isHopHeader(n) || n === 'origin' || n === 'referer' || n === 'cookie') continue
    try {
      headers.append(k, v)
    } catch {
      /* skip */
    }
  }
  headers.set('X-Replayed-By', 'hook.baniamin.com')
  const body = orig.body && method !== 'GET' && method !== 'HEAD' ? fromBase64(orig.body) : undefined

  const started = Date.now()
  let out: ReplayResult
  try {
    const res = await fetch(target, { method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(15_000) })
    const { bytes, truncated } = await readLimited(res.body, LIMITS.replayBodyBytes)
    out = {
      ok: true,
      status: res.status,
      statusText: res.statusText,
      headers: headerList(res.headers),
      body: new TextDecoder().decode(bytes),
      bodyTruncated: truncated,
      durationMs: Date.now() - started,
    }
  } catch (e) {
    const msg = e instanceof Error ? (e.name === 'TimeoutError' ? 'Timed out after 15 s' : e.message) : 'Request failed'
    out = { ok: false, status: 0, statusText: '', headers: [], body: '', bodyTruncated: false, durationMs: Date.now() - started, error: msg }
  }
  return c.json(out)
})

