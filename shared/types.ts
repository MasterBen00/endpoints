// Types shared by the Worker and the Vue app.

export const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as const
export type HttpMethod = (typeof HTTP_METHODS)[number]
/** "ANY" matches every method. */
export type EndpointMethod = HttpMethod | 'ANY'

export type Header = [name: string, value: string]

// ---- Mock server ------------------------------------------------------------

export interface MockResponse {
  id: string
  /** Short label, also selectable with `?__response=<name>` or `X-Mock-Response: <name>`. */
  name: string
  status: number
  contentType: string
  headers: Header[]
  /** Response body; supports {{templates}}. */
  body: string
}

export interface DelayConfig {
  mode: 'none' | 'fixed' | 'random'
  ms: number
  min: number
  max: number
}

export interface ErrorInjection {
  /** 0–100, percentage of requests that fail. */
  rate: number
  status: number
  body: string
}

export type JsonType = 'null' | 'boolean' | 'object' | 'array' | 'number' | 'integer' | 'string'

export interface JsonRule {
  type?: JsonType[]
  required?: string[]
  properties?: Record<string, JsonRule>
  items?: JsonRule
  allOf?: JsonRule[]
}

export interface RequestParameter {
  in: 'path' | 'query' | 'header' | 'cookie'
  name: string
}

export interface RequestContract {
  parameters: RequestParameter[]
  body?: { required: boolean; content: Record<string, JsonRule | null> }
}

/** Answers calls with these responses in order. Absent = always the default response. */
export interface ResponseSequence {
  /** Response ids; the same response may appear more than once. */
  steps: string[]
  /** After the last step: keep repeating it, or start again. */
  mode: 'hold' | 'loop'
}

export interface MockEndpoint {
  id: string
  method: EndpointMethod
  /** Express-style path, e.g. `/users/:id` or `/files/*`. */
  path: string
  description: string
  /** The first response is the default. */
  responses: MockResponse[]
  delay: DelayConfig
  error: ErrorInjection
  contract?: RequestContract
  sequence?: ResponseSequence
}

export interface CorsConfig {
  enabled: boolean
  /** `*` or a comma separated list of origins. */
  origins: string
  /** `*` echoes whatever the browser asks for. */
  allowHeaders: string
  credentials: boolean
  maxAge: number
}

export interface MockDefinition {
  name: string
  source: 'openapi' | 'manual'
  cors: CorsConfig
  endpoints: MockEndpoint[]
  strictValidation?: boolean
}

export interface StoredMock extends MockDefinition {
  id: string
  tokenHash: string
  createdAt: number
  updatedAt: number
  expiresAt: number
}

/** What the editor gets back (no token hash). */
export type MockView = Omit<StoredMock, 'tokenHash'>

export interface MockLogEntry {
  seq: number
  ts: number
  method: string
  path: string
  query: string
  status: number
  durationMs: number
  delayMs: number
  endpointId: string | null
  responseName: string | null
  injected: boolean
  preflight: boolean
  limited: boolean
  country: string | null
  headers: Header[]
  body: string
  bodyTruncated: boolean
  validationIssues?: string[]
}

// ---- Webhook inspector ---------------------------------------------------------

export interface HookResponseConfig {
  status: number
  contentType: string
  headers: Header[]
  body: string
  delayMs: number
}

export interface CapturedRequest {
  id: string
  seq: number
  ts: number
  method: string
  /** Sub-path after /h/<id>, always starts with "/". */
  path: string
  /** Raw query string without "?". */
  query: string
  headers: Header[]
  contentType: string
  /** Size of the body as received (or Content-Length when truncated). */
  size: number
  /** Base64 of the stored body; null when not inlined (fetch it separately). */
  body: string | null
  bodyTruncated: boolean
  ip: string | null
  country: string | null
  city: string | null
  colo: string | null
}

export interface HookSnapshot {
  id: string
  createdAt: number
  lastActivity: number
  expiresAt: number
  response: HookResponseConfig
  requests: CapturedRequest[]
}

export interface ReplayResult {
  ok: boolean
  status: number
  statusText: string
  headers: Header[]
  body: string
  bodyTruncated: boolean
  durationMs: number
  error?: string
}

/** Messages pushed over the live WebSockets. */
export type LiveMessage =
  | { type: 'request'; request: CapturedRequest }
  | { type: 'cleared' }
  | { type: 'response'; response: HookResponseConfig }
  | { type: 'log'; entry: MockLogEntry }
  | { type: 'log-cleared' }
