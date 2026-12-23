// Turns an incoming request into a mock response. Pure: no I/O, randomness injected.

import { LIMITS } from './limits'
import { findEndpoint, pathExists } from './matching'
import { inspectRequestContract } from './request-contract'
import { renderTemplate } from './template'
import type { DelayConfig, Header, MockDefinition, MockEndpoint, MockResponse, ResponseSequence } from './types'

export interface MockRequest {
  method: string
  /** Path below the mock base, starts with "/". */
  path: string
  query: URLSearchParams
  headers: Headers
  bodyText: string
  bodyTruncated?: boolean
}

export interface MockResult {
  status: number
  headers: Header[]
  body: string
  delayMs: number
  endpointId: string | null
  responseName: string | null
  injected: boolean
  validationIssues?: string[]
  /**
   * Set only when this call uses up a step of the endpoint's sequence. Count the call, then answer with
   * `at(count)`. Until then the result holds the default response.
   */
  sequence?: { endpointId: string; at: (count: number) => MockResult }
  /** Position in the sequence, for example "2/3". */
  sequenceStep?: string
}

/** Query params / headers that steer the mock and are hidden from templates. */
export const CONTROL = {
  statusParam: '__status',
  responseParam: '__response',
  delayParam: '__delay',
  statusHeader: 'x-mock-status',
  responseHeader: 'x-mock-response',
  delayHeader: 'x-mock-delay',
} as const

export function computeDelay(delay: DelayConfig, random: () => number): number {
  const clamp = (n: number) => Math.max(0, Math.min(LIMITS.maxDelayMs, Math.round(n || 0)))
  if (delay.mode === 'fixed') return clamp(delay.ms)
  if (delay.mode === 'random') {
    const lo = clamp(Math.min(delay.min, delay.max))
    const hi = clamp(Math.max(delay.min, delay.max))
    return Math.round(lo + random() * (hi - lo))
  }
  return 0
}

/** Error injection: true for `rate`% of calls. */
export function shouldInject(rate: number, random: () => number): boolean {
  if (!(rate > 0)) return false
  if (rate >= 100) return true
  return random() * 100 < rate
}

/** Picks the response asked for with ?__response= / ?__status= (or the headers), else the default. */
export function selectResponse(
  ep: MockEndpoint,
  query: URLSearchParams,
  headers: Headers,
): { response: MockResponse; explicit: boolean; status?: number } {
  const byName = query.get(CONTROL.responseParam) ?? headers.get(CONTROL.responseHeader)
  if (byName) {
    const r = ep.responses.find((x) => x.id === byName) ?? ep.responses.find((x) => x.name.toLowerCase() === byName.toLowerCase())
    if (r) return { response: r, explicit: true }
  }
  const statusRaw = query.get(CONTROL.statusParam) ?? headers.get(CONTROL.statusHeader)
  if (statusRaw) {
    const status = Number(statusRaw)
    // 1xx is ignored: a Worker cannot send informational responses (it would be a 500).
    if (Number.isInteger(status) && status >= 200 && status <= 599) {
      const r = ep.responses.find((x) => x.status === status)
      if (r) return { response: r, explicit: true }
      // Not defined: answer with that status and an empty body.
      return { response: { id: '', name: String(status), status, contentType: 'application/json', headers: [], body: '' }, explicit: true, status }
    }
  }
  return { response: ep.responses[0]!, explicit: false }
}

/** Zero-based step for the nth call (n starts at 1). */
export function sequenceIndex({ steps, mode }: ResponseSequence, count: number): number {
  const n = Math.max(1, Math.floor(count) || 1) - 1
  return mode === 'loop' ? n % steps.length : Math.min(n, steps.length - 1)
}

function parseBody(text: string, contentType: string): unknown {
  if (!text) return {}
  if (contentType.includes('json')) {
    try {
      return JSON.parse(text)
    } catch {
      return text
    }
  }
  if (contentType.includes('application/x-www-form-urlencoded')) {
    return Object.fromEntries(new URLSearchParams(text))
  }
  return text
}

function withoutControl(query: URLSearchParams): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of query) if (!k.startsWith('__') && !(k in out)) out[k] = v
  return out
}

function hasHeader(headers: Header[], name: string): boolean {
  const n = name.toLowerCase()
  return headers.some(([k]) => k.toLowerCase() === n)
}

export function resolveMock(def: MockDefinition, req: MockRequest, random: () => number = Math.random, now = new Date()): MockResult {
  const match = findEndpoint(def.endpoints, req.method, req.path)
  if (!match) {
    const methods = pathExists(def.endpoints, req.path)
    const status = methods.length ? 405 : 404
    const body = JSON.stringify(
      {
        error: status === 405 ? 'Method not allowed' : 'No mock endpoint matches this request',
        method: req.method,
        path: req.path,
        ...(status === 405 ? { allowed: methods } : {}),
        endpoints: def.endpoints.slice(0, 50).map((e) => `${e.method} ${e.path}`),
      },
      null,
      2,
    )
    const headers: Header[] = [['Content-Type', 'application/json; charset=utf-8']]
    if (status === 405) headers.push(['Allow', methods.join(', ')])
    return { status, headers, body, delayMs: 0, endpointId: null, responseName: null, injected: false }
  }

  const { endpoint: ep, params } = match
  const validation = ep.contract && inspectRequestContract(ep.contract, req, params)
  const validationIssues = validation && validation.issues.length ? validation.issues : undefined
  if (def.strictValidation && validationIssues) {
    return {
      status: validation && validation.tooLarge ? 413 : 400,
      headers: [['Content-Type', 'application/json; charset=utf-8']],
      body: JSON.stringify({ error: 'Request does not match the imported contract', issues: validationIssues }),
      delayMs: 0,
      endpointId: ep.id,
      responseName: 'validation rejected',
      injected: false,
      validationIssues,
    }
  }
  const validationLog = validationIssues ? { validationIssues } : {}
  const contentTypeIn = req.headers.get('content-type') ?? ''
  const headerMap: Record<string, string> = {}
  req.headers.forEach((v, k) => (headerMap[k.toLowerCase()] = v))
  const ctx = {
    method: req.method,
    path: req.path,
    params,
    query: withoutControl(req.query),
    headers: headerMap,
    body: parseBody(req.bodyText, contentTypeIn),
    now,
    random,
  }

  // Delay: ?__delay=ms overrides the configured delay.
  const delayOverride = Number(req.query.get(CONTROL.delayParam) ?? req.headers.get(CONTROL.delayHeader) ?? NaN)
  const delayMs = Number.isFinite(delayOverride)
    ? computeDelay({ mode: 'fixed', ms: delayOverride, min: 0, max: 0 }, random)
    : computeDelay(ep.delay, random)

  const selected = selectResponse(ep, req.query, req.headers)
  if (!selected.explicit && shouldInject(ep.error.rate, random)) {
    const body = ep.error.body || JSON.stringify({ error: 'Injected failure', status: ep.error.status })
    return {
      status: ep.error.status || 500,
      headers: [['Content-Type', 'application/json; charset=utf-8']],
      body: renderTemplate(body, ctx, { json: true }),
      delayMs,
      endpointId: ep.id,
      responseName: 'injected error',
      injected: true,
      ...validationLog,
    }
  }

  const answer = (r: MockResponse): MockResult => {
    const isJson = /json/i.test(r.contentType)
    const headers: Header[] = r.headers
      .filter(([k]) => k.trim())
      .map(([k, v]): Header => [k.trim(), renderTemplate(v, ctx).replace(/[\r\n]/g, ' ')])
    if (!hasHeader(headers, 'content-type') && r.contentType) {
      const ct = r.contentType.includes('charset') || !/^(text\/|application\/(json|xml|javascript))/.test(r.contentType) ? r.contentType : `${r.contentType}; charset=utf-8`
      headers.unshift(['Content-Type', ct])
    }
    return {
      status: r.status,
      headers,
      body: renderTemplate(r.body, ctx, { json: isJson }),
      delayMs,
      endpointId: ep.id,
      responseName: r.name,
      injected: false,
      ...validationLog,
    }
  }

  const result = answer(selected.response)
  const sequence = ep.sequence
  if (selected.explicit || !sequence?.steps.length) return result
  return {
    ...result,
    sequence: {
      endpointId: ep.id,
      at: (count) => {
        const i = sequenceIndex(sequence, count)
        const response = ep.responses.find((r) => r.id === sequence.steps[i]) ?? ep.responses[0]!
        return { ...answer(response), sequenceStep: `${i + 1}/${sequence.steps.length}` }
      },
    },
  }
}
