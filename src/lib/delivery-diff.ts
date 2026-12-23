// Compares two captured deliveries field by field. Pure: bodies are passed in as bytes.

import type { CapturedRequest } from '../../shared/types'
import { bytes as formatBytes, decodeText } from './format'

export type Change = 'added' | 'removed' | 'changed'

export interface DiffRow {
  field: string
  change: Change
  /** Missing when the field was added. */
  before?: string
  /** Missing when the field was removed. */
  after?: string
  /** Usually differs between deliveries: a timestamp, id or signature. */
  volatile: boolean
}

export interface DeliveryDiff {
  request: DiffRow[]
  query: DiffRow[]
  headers: DiffRow[]
  body: DiffRow[]
  /** Explains when body fields could not be compared. */
  bodyNote: string
}

const MAX_DEPTH = 200

const TIME_WORDS = new Set(['timestamp', 'timestamps', 'time', 'datetime', 'date', 'ts', 'created', 'updated', 'modified', 'expires', 'expiry', 'iat', 'exp', 'nbf'])
const ID_WORDS = new Set(['id', 'uuid', 'guid', 'ulid', 'nonce', 'etag', 'traceparent', 'tracestate'])
const SIGNATURE_WORDS = new Set(['signature', 'sig', 'hmac', 'digest'])
const ID_NAMES = new Set(['cf-ray', 'idempotency-key', 'x-idempotency-key', 'x-github-delivery'])
const UNITS = new Set(['ms', 'sec', 'seconds', 'unix', 'utc'])

/** Goes by the field name: `createdAt`, `event_id`, `X-Hub-Signature-256`. */
export function isVolatileName(name: string): boolean {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
  if (words.some((w) => SIGNATURE_WORDS.has(w)) || ID_NAMES.has(name.toLowerCase())) return true
  while (words.length > 1 && UNITS.has(words.at(-1)!)) words.pop()
  const last = words.at(-1) ?? ''
  return TIME_WORDS.has(last) || ID_WORDS.has(last) || (last === 'at' && words.length > 1)
}

const ISO_TIME = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function isVolatile(name: string, before: unknown, after: unknown): boolean {
  if (isVolatileName(name)) return true
  return [ISO_TIME, UUID].some((re) => typeof before === 'string' && typeof after === 'string' && re.test(before) && re.test(after))
}

function row(field: string, name: string, before: string | undefined, after: string | undefined, raw: [unknown, unknown] = [before, after]): DiffRow {
  return {
    field,
    change: before === undefined ? 'added' : after === undefined ? 'removed' : 'changed',
    ...(before === undefined ? {} : { before }),
    ...(after === undefined ? {} : { after }),
    volatile: isVolatile(name, raw[0], raw[1]),
  }
}

/** Order between different names is ignored; repeated names compare as an ordered list. */
function diffPairs(a: Iterable<[string, string]>, b: Iterable<[string, string]>): DiffRow[] {
  const group = (pairs: Iterable<[string, string]>) => {
    const map = new Map<string, string[]>()
    for (const [name, value] of pairs) map.set(name, [...(map.get(name) ?? []), value])
    return map
  }
  const before = group(a)
  const after = group(b)
  const rows: DiffRow[] = []
  for (const name of new Set([...before.keys(), ...after.keys()])) {
    const x = before.get(name)
    const y = after.get(name)
    if (JSON.stringify(x) !== JSON.stringify(y)) rows.push(row(name, name, x?.join('\n'), y?.join('\n')))
  }
  return rows
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)

function show(value: unknown): string {
  if (typeof value === 'bigint') return String(value)
  return JSON.stringify(value, (_, v: unknown) => (typeof v === 'bigint' ? String(v) : v))
}

function diffJson(a: unknown, b: unknown, path: string, name: string, rows: DiffRow[], depth = 0): void {
  if (depth > MAX_DEPTH) throw new RangeError('Too deep')
  if (Array.isArray(a) && Array.isArray(b)) {
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      const field = `${path}[${i}]`
      if (i >= a.length) rows.push(row(field, name, undefined, show(b[i])))
      else if (i >= b.length) rows.push(row(field, name, show(a[i]), undefined))
      else diffJson(a[i], b[i], field, name, rows, depth + 1)
    }
  } else if (isObj(a) && isObj(b)) {
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const field = /^[A-Za-z_$][\w$-]*$/.test(key) ? (path ? `${path}.${key}` : key) : `${path}[${JSON.stringify(key)}]`
      if (!Object.hasOwn(a, key)) rows.push(row(field, key, undefined, show(b[key])))
      else if (!Object.hasOwn(b, key)) rows.push(row(field, key, show(a[key]), undefined))
      else diffJson(a[key], b[key], field, key, rows, depth + 1)
    }
  } else if (a !== b) {
    rows.push(row(path || '(whole body)', name, show(a), show(b), [a, b]))
  }
}

/** Keeps integers that a JavaScript number would round, where the browser gives access to the source text. */
function parseJson(text: string): unknown {
  const reviver = (_: string, value: unknown, context?: { source?: string }) =>
    typeof value === 'number' && !Number.isSafeInteger(value) && /^-?\d+$/.test(context?.source ?? '') ? BigInt(context!.source!) : value
  return JSON.parse(text, reviver as (key: string, value: unknown) => unknown)
}

type Body = { kind: 'empty' } | { kind: 'json'; value: unknown } | { kind: 'form'; fields: [string, string][] } | { kind: 'other' }

function readBody(request: CapturedRequest, body: Uint8Array): Body {
  if (!body.length) return { kind: 'empty' }
  const text = decodeText(body)
  if (text === null) return { kind: 'other' }
  if (/json/i.test(request.contentType) || /^\s*[[{]/.test(text)) {
    try {
      return { kind: 'json', value: parseJson(text) }
    } catch (error) {
      if (error instanceof RangeError) throw error // nested too deeply
      return { kind: 'other' }
    }
  }
  if (/application\/x-www-form-urlencoded/i.test(request.contentType)) return { kind: 'form', fields: [...new URLSearchParams(text)] }
  return { kind: 'other' }
}

function describe(request: CapturedRequest, body: Body): string | undefined {
  if (body.kind === 'empty') return undefined
  if (body.kind === 'json') return show(body.value)
  return `${request.contentType.split(';')[0] || 'unknown type'}, ${formatBytes(request.size)}`
}

function diffBody(a: CapturedRequest, b: CapturedRequest, bytesA: Uint8Array, bytesB: Uint8Array): { rows: DiffRow[]; note: string } {
  if (a.bodyTruncated || b.bodyTruncated) return { rows: [], note: 'Bodies were not compared because at least one was cut at 1 MB.' }
  if (bytesA.length === bytesB.length && bytesA.every((byte, i) => byte === bytesB[i])) return { rows: [], note: '' }
  try {
    const x = readBody(a, bytesA)
    const y = readBody(b, bytesB)
    if (x.kind === 'form' && y.kind === 'form') return { rows: diffPairs(x.fields, y.fields), note: '' }
    if (x.kind === 'json' && y.kind === 'json') {
      const rows: DiffRow[] = []
      diffJson(x.value, y.value, '', '', rows)
      return { rows, note: rows.length ? '' : 'The JSON values are the same. Only the formatting or key order differs.' }
    }
    const rows = [row('(whole body)', '', describe(a, x), describe(b, y))]
    return { rows, note: x.kind === 'empty' || y.kind === 'empty' ? '' : 'The bodies differ, but fields can only be compared when both are JSON or both are forms.' }
  } catch (error) {
    if (error instanceof RangeError) return { rows: [], note: 'The bodies differ, but the JSON is nested too deeply to compare.' }
    throw error
  }
}

/** `a` is the earlier delivery, `b` the later one. */
export function diffDeliveries(a: CapturedRequest, b: CapturedRequest, bodyA: Uint8Array, bodyB: Uint8Array): DeliveryDiff {
  const lower = (request: CapturedRequest) => request.headers.map(([name, value]): [string, string] => [name.toLowerCase(), value])
  const request: DiffRow[] = []
  if (a.method !== b.method) request.push({ ...row('method', '', a.method, b.method), volatile: false })
  if (a.path !== b.path) request.push({ ...row('path', '', a.path, b.path), volatile: false })
  const body = diffBody(a, b, bodyA, bodyB)
  return {
    request,
    query: diffPairs(new URLSearchParams(a.query), new URLSearchParams(b.query)),
    headers: diffPairs(lower(a), lower(b)),
    body: body.rows,
    bodyNote: body.note,
  }
}
