import type { CapturedRequest, Header } from '../../shared/types'
import { decodeText, fromBase64 } from './format'

export function captureSearch(request: CapturedRequest) {
  let body = ''
  let coverage: 'complete' | 'separate' | 'binary' | 'truncated' = 'complete'
  if (request.body === null) coverage = 'separate'
  else if (request.body || request.bodyTruncated) {
    try {
      const binaryMedia = /^(?:(?:image|audio|video)\/|application\/(?:octet-stream|zip|pdf)(?:;|$))/i.test(request.contentType)
      const decoded = binaryMedia ? null : decodeText(fromBase64(request.body))
      if (decoded === null) coverage = 'binary'
      else body = decoded
    } catch { coverage = 'binary' }
  }
  if (request.bodyTruncated && coverage === 'complete') coverage = 'truncated'
  // Search both raw query text and decoded values (for percent encoding and non-ASCII text).
  const decodedQuery = new URLSearchParams(request.query)
  const query = Array.from(decodedQuery.entries(), ([name, value]) => name + '=' + value).join(' ')
  const text = [request.method, request.path, request.query, query, request.ip,
    ...request.headers.map(([name, value]) => name + ': ' + value), body,
  ].join(' ').toLowerCase()
  return { text, coverage }
}

const replacement = '[REDACTED]'
const normalize = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '')
const alwaysRedact = new Set([
  'authorization', 'proxyauthorization', 'cookie', 'setcookie', 'apikey', 'xapikey', 'key', 'jwt', 'auth',
  'pwd', 'passphrase', 'forwarded', 'xforwardedfor', 'xrealip', 'cfconnectingip', 'referer', 'referrer',
  'origin', 'privatekey', 'clientsecret', 'session', 'sessionid', 'csrf', 'xsrf', 'signature', 'code',
])
const transportHeaders = new Set(['host', 'mf-original-hostname', 'content-length', 'content-encoding', 'transfer-encoding'])

export interface FixtureOptions {
  fieldNames?: string
  includePath?: boolean
  includeHeaders?: boolean
  includeQuery?: boolean
  includeBody?: boolean
}

type BodyStatus = 'empty' | 'included' | 'omitted-by-choice' | 'omitted-unavailable' | 'omitted-truncated' | 'omitted-unsupported' | 'omitted-invalid-json'

export function makeWebhookFixture(request: CapturedRequest, body: Uint8Array | null, options: FixtureOptions = {}) {
  const custom = new Set((options.fieldNames ?? '').split(',').map(normalize).filter(Boolean))
  function sensitive(name: string) {
    const key = normalize(name)
    return custom.has(key) || alwaysRedact.has(key) || /token|password|secret|signature|credential|apikey/.test(key)
  }
  function redactPairs(pairs: Header[]): Header[] {
    return pairs.map(([name, value]) => [name, sensitive(name) ? replacement : value])
  }
  function redactJson(value: unknown, depth = 0): unknown {
    if (depth >= 80) return replacement
    if (Array.isArray(value)) return value.map(item => redactJson(item, depth + 1))
    if (value !== null && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, sensitive(key) ? replacement : redactJson(item, depth + 1)]))
    }
    return value
  }

  function fixtureBody(): { bodyStatus: BodyStatus; body?: unknown } {
    if (options.includeBody === false) return { bodyStatus: 'omitted-by-choice' }
    if (request.bodyTruncated) return { bodyStatus: 'omitted-truncated' }
    if (body === null) return { bodyStatus: 'omitted-unavailable' }
    if (!body.length) return { bodyStatus: 'empty' }
    const media = request.contentType.split(';')[0]!.trim().toLowerCase()
    if (media !== 'application/json' && !media.endsWith('+json')) return { bodyStatus: 'omitted-unsupported' }
    const text = decodeText(body)
    if (text === null) return { bodyStatus: 'omitted-invalid-json' }
    try { return { bodyStatus: 'included', body: redactJson(JSON.parse(text)) } }
    catch { return { bodyStatus: 'omitted-invalid-json' } }
  }

  return {
    format: 'endpoints.webhook-fixture.v1',
    method: request.method,
    ...(options.includePath ? { path: request.path } : {}),
    ...(options.includeHeaders === false ? {} : { headers: redactPairs(request.headers.filter(([name]) => !transportHeaders.has(name.toLowerCase()))) }),
    ...(options.includeQuery === false ? {} : { query: redactPairs(Array.from(new URLSearchParams(request.query).entries())) }),
    ...fixtureBody(),
  }
}
