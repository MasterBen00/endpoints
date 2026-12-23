// Validates and normalises a mock definition coming from the client.

import { LIMITS } from './limits'
import { normalizePath } from './matching'
import { normalizeRequestContract } from './request-contract'
import { HTTP_METHODS, type CorsConfig, type HookResponseConfig, type EndpointMethod, type Header, type MockDefinition, type MockEndpoint, type MockResponse, type ResponseSequence } from './types'

export class ValidationError extends Error {}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)

function str(v: unknown, max: number, field: string, fallback = ''): string {
  if (v === undefined || v === null) return fallback
  if (typeof v !== 'string') throw new ValidationError(`${field} must be a string`)
  if (v.length > max) throw new ValidationError(`${field} is longer than ${max} characters`)
  return v
}

function int(v: unknown, min: number, max: number, field: string, fallback: number): number {
  if (v === undefined || v === null || v === '') return fallback
  const n = Number(v)
  if (!Number.isFinite(n)) throw new ValidationError(`${field} must be a number`)
  return Math.max(min, Math.min(max, Math.round(n)))
}

/** Workers can't send 1xx responses (new Response() throws), so the lowest status is 200. */
const MIN_STATUS = 200

const TOKEN_RE = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/

function headers(v: unknown, field: string): Header[] {
  if (v === undefined || v === null) return []
  if (!Array.isArray(v)) throw new ValidationError(`${field} must be a list`)
  if (v.length > LIMITS.headersPerResponse) throw new ValidationError(`${field}: at most ${LIMITS.headersPerResponse} headers`)
  const out: Header[] = []
  for (const h of v) {
    if (!Array.isArray(h) || h.length !== 2) throw new ValidationError(`${field}: each header is [name, value]`)
    const name = str(h[0], 128, `${field} name`).trim()
    const value = str(h[1], 4096, `${field} value`).replace(/[\r\n]/g, ' ')
    if (!name) continue
    if (!TOKEN_RE.test(name)) throw new ValidationError(`${field}: "${name.slice(0, 40)}" is not a valid header name`)
    out.push([name, value])
  }
  return out
}

function byteLength(s: string): number {
  return new TextEncoder().encode(s).length
}

function response(v: unknown, field: string): MockResponse {
  if (!isObj(v)) throw new ValidationError(`${field} must be an object`)
  const body = str(v.body, LIMITS.responseBodyBytes * 4, `${field} body`)
  if (byteLength(body) > LIMITS.responseBodyBytes) throw new ValidationError(`${field} body is larger than ${LIMITS.responseBodyBytes / 1024} KB`)
  return {
    id: str(v.id, 32, `${field} id`) || crypto.randomUUID().slice(0, 8),
    name: str(v.name, 60, `${field} name`).trim() || 'Response',
    status: int(v.status, MIN_STATUS, 599, `${field} status`, 200),
    contentType: str(v.contentType, 200, `${field} content type`, 'application/json').replace(/[\r\n]/g, '').trim() || 'application/json',
    headers: headers(v.headers, `${field} headers`),
    body,
  }
}

/** Undefined when there is no sequence, so older mocks are stored exactly as before. */
function sequence(v: unknown, responses: MockResponse[], field: string): ResponseSequence | undefined {
  if (!isObj(v) || !Array.isArray(v.steps) || v.steps.length === 0) return undefined
  if (v.steps.length > LIMITS.sequenceSteps) throw new ValidationError(`${field} sequence: at most ${LIMITS.sequenceSteps} steps`)
  const steps = v.steps.map((s, i) => {
    const id = str(s, 32, `${field} sequence step ${i + 1}`)
    if (!responses.some((r) => r.id === id)) throw new ValidationError(`${field} sequence step ${i + 1} uses a response that does not exist`)
    return id
  })
  return { steps, mode: v.mode === 'loop' ? 'loop' : 'hold' }
}

function endpoint(v: unknown, i: number): MockEndpoint {
  const field = `Endpoint ${i + 1}`
  if (!isObj(v)) throw new ValidationError(`${field} must be an object`)
  const method = str(v.method, 10, `${field} method`, 'GET').toUpperCase()
  if (method !== 'ANY' && !(HTTP_METHODS as readonly string[]).includes(method)) throw new ValidationError(`${field}: unknown method ${method}`)
  const path = normalizePath(str(v.path, LIMITS.pathLength, `${field} path`, '/'))
  if (!Array.isArray(v.responses) || v.responses.length === 0) throw new ValidationError(`${field} needs at least one response`)
  if (v.responses.length > LIMITS.responsesPerEndpoint) throw new ValidationError(`${field}: at most ${LIMITS.responsesPerEndpoint} responses`)
  const delay = isObj(v.delay) ? v.delay : {}
  const error = isObj(v.error) ? v.error : {}
  const mode = delay.mode === 'fixed' || delay.mode === 'random' ? delay.mode : 'none'
  const contract = normalizeRequestContract(v.contract)
  const responses = v.responses.map((r, j) => response(r, `${field} response ${j + 1}`))
  const seq = sequence(v.sequence, responses, field)
  return {
    id: str(v.id, 32, `${field} id`) || crypto.randomUUID().slice(0, 8),
    method: method as EndpointMethod,
    path,
    description: str(v.description, 300, `${field} description`),
    responses,
    delay: {
      mode,
      ms: int(delay.ms, 0, LIMITS.maxDelayMs, `${field} delay`, 0),
      min: int(delay.min, 0, LIMITS.maxDelayMs, `${field} delay min`, 0),
      max: int(delay.max, 0, LIMITS.maxDelayMs, `${field} delay max`, 0),
    },
    error: {
      rate: int(error.rate, 0, 100, `${field} error rate`, 0),
      status: int(error.status, MIN_STATUS, 599, `${field} error status`, 500),
      body: str(error.body, 8192, `${field} error body`),
    },
    ...(contract ? { contract } : {}),
    ...(seq ? { sequence: seq } : {}),
  }
}

function cors(v: unknown): CorsConfig {
  const c = isObj(v) ? v : {}
  return {
    enabled: c.enabled !== false,
    origins: str(c.origins, 1000, 'CORS origins', '*').trim() || '*',
    allowHeaders: str(c.allowHeaders, 1000, 'CORS allowed headers', '*').trim() || '*',
    credentials: c.credentials === true,
    maxAge: int(c.maxAge, 0, 86400, 'CORS max age', 600),
  }
}

export function validateDefinition(v: unknown): MockDefinition {
  if (!isObj(v)) throw new ValidationError('Body must be a JSON object')
  if (!Array.isArray(v.endpoints)) throw new ValidationError('endpoints must be a list')
  if (v.endpoints.length > LIMITS.endpointsPerMock) throw new ValidationError(`At most ${LIMITS.endpointsPerMock} endpoints per mock`)
  const def: MockDefinition = {
    name: str(v.name, LIMITS.nameLength, 'Name').trim() || 'Untitled mock',
    source: v.source === 'openapi' ? 'openapi' : 'manual',
    cors: cors(v.cors),
    endpoints: v.endpoints.map(endpoint),
    ...(v.strictValidation === true ? { strictValidation: true } : {}),
  }
  if (byteLength(JSON.stringify(def)) > LIMITS.mockBytes) throw new ValidationError(`The mock is larger than ${LIMITS.mockBytes / 1024} KB`)
  return def
}

export function validateHookResponse(v: unknown): HookResponseConfig {
  if (!isObj(v)) throw new ValidationError('Body must be a JSON object')
  const body = str(v.body, LIMITS.hookResponseBodyBytes * 4, 'Body')
  if (byteLength(body) > LIMITS.hookResponseBodyBytes) throw new ValidationError(`Body is larger than ${LIMITS.hookResponseBodyBytes / 1024} KB`)
  return {
    status: int(v.status, MIN_STATUS, 599, 'Status', 200),
    contentType: str(v.contentType, 200, 'Content type', 'application/json').replace(/[\r\n]/g, '').trim() || 'text/plain',
    headers: headers(v.headers, 'Headers'),
    body,
    delayMs: int(v.delayMs, 0, LIMITS.maxDelayMs, 'Delay', 0),
  }
}
