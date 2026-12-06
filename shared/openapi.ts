// OpenAPI 3.x / Swagger 2.0 → mock endpoints.
//
// Example responses come from the spec when it has them (`example`, `examples`,
// schema `example` / `default` / `enum`), otherwise realistic fake data is
// generated from the schema. Generation is deterministic per operation, so the
// same spec always gives the same mock.

import { LIMITS } from './limits'
import { newEndpoint, newResponse, shortId } from './defaults'
import { normalizePath } from './matching'
import { importRequestContract } from './request-contract'
import type { EndpointMethod, Header, MockEndpoint, MockResponse } from './types'

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)

export interface GenerateResult {
  title: string
  version: string
  /** "openapi 3.0.3", "swagger 2.0" … */
  flavor: string
  basePath: string
  endpoints: MockEndpoint[]
  warnings: string[]
}

export interface GenerateOptions {
  /** Prefix paths with the server / basePath path (e.g. /v1). Default true. */
  includeBasePath?: boolean
}

const OPERATION_METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'] as const

// ---- deterministic randomness -------------------------------------------------

function hashString(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// ---- fake data --------------------------------------------------------------

const FIRST = ['Ada', 'Alan', 'Grace', 'Linus', 'Margaret', 'Dennis', 'Barbara', 'Ken', 'Radia', 'Tim', 'Hedy', 'Edsger']
const LAST = ['Lovelace', 'Turing', 'Hopper', 'Torvalds', 'Hamilton', 'Ritchie', 'Liskov', 'Thompson', 'Perlman', 'Berners-Lee', 'Lamarr', 'Dijkstra']
const CITIES = ['Dhaka', 'Berlin', 'Lisbon', 'Toronto', 'Tokyo', 'Nairobi', 'Oslo', 'Austin', 'Melbourne', 'Seoul']
const COUNTRIES = ['Bangladesh', 'Germany', 'Portugal', 'Canada', 'Japan', 'Kenya', 'Norway', 'United States', 'Australia', 'South Korea']
const WORDS = ['signal', 'orbit', 'vector', 'pixel', 'aurora', 'cobalt', 'nimbus', 'quartz', 'ember', 'harbor', 'lumen', 'atlas']
const STREETS = ['Market Street', 'Baker Street', 'Elm Avenue', 'Gulshan Avenue', 'King Road', 'Lake Drive']
const COMPANIES = ['Acme Corp', 'Globex', 'Initech', 'Umbrella Labs', 'Stark Industries', 'Hooli']
const STATUSES = ['active', 'pending', 'archived']

class Faker {
  constructor(private rnd: () => number) {}
  int(min: number, max: number): number {
    return Math.floor(min + this.rnd() * (max - min + 1))
  }
  pick<T>(list: readonly T[]): T {
    return list[Math.floor(this.rnd() * list.length)]!
  }
  uuid(): string {
    const hex = Array.from({ length: 32 }, () => this.int(0, 15).toString(16)).join('')
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${'89ab'[this.int(0, 3)]}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
  }
  date(): Date {
    // Somewhere in 2025–2026, stable per seed.
    return new Date(Date.UTC(2025, 0, 1) + this.int(0, 600) * 86_400_000 + this.int(0, 86_399) * 1000)
  }
  sentence(): string {
    const n = this.int(4, 8)
    const w = Array.from({ length: n }, () => this.pick(WORDS))
    const s = w.join(' ')
    return s[0]!.toUpperCase() + s.slice(1) + '.'
  }
}

/** Fake string chosen by format, then by property name. */
function fakeString(f: Faker, schema: Obj, name: string): string {
  const format = String(schema.format ?? '')
  switch (format) {
    case 'date-time':
      return f.date().toISOString().replace(/\.\d{3}Z$/, 'Z')
    case 'date':
      return f.date().toISOString().slice(0, 10)
    case 'time':
      return f.date().toISOString().slice(11, 19)
    case 'email':
      return `${f.pick(FIRST).toLowerCase()}.${f.pick(LAST).toLowerCase().replace(/[^a-z]/g, '')}@example.com`
    case 'uuid':
      return f.uuid()
    case 'uri':
    case 'url':
      return `https://example.com/${f.pick(WORDS)}/${f.int(1, 999)}`
    case 'hostname':
      return `${f.pick(WORDS)}.example.com`
    case 'ipv4':
      return `192.0.2.${f.int(1, 254)}`
    case 'ipv6':
      return `2001:db8::${f.int(1, 0xffff).toString(16)}`
    case 'byte':
      return 'U3dhZ2dlciByb2Nrcw=='
    case 'password':
      return '********'
  }
  const n = name.toLowerCase().replace(/[_-]/g, '')
  const has = (...keys: string[]) => keys.some((k) => n.includes(k))
  if (n === 'id' || n.endsWith('id') || n === 'uuid' || n === 'guid') return f.uuid()
  if (has('email')) return fakeString(f, { format: 'email' }, '')
  if (has('firstname', 'givenname')) return f.pick(FIRST)
  if (has('lastname', 'surname', 'familyname')) return f.pick(LAST)
  if (has('username', 'login', 'handle')) return `${f.pick(FIRST).toLowerCase()}${f.int(1, 99)}`
  if (has('fullname', 'displayname') || n === 'name' || n === 'author' || n === 'owner') return `${f.pick(FIRST)} ${f.pick(LAST)}`
  if (has('company', 'organization', 'organisation')) return f.pick(COMPANIES)
  if (has('phone', 'mobile')) return `+1-555-${String(f.int(100, 999))}-${String(f.int(1000, 9999))}`
  if (has('avatar', 'image', 'photo', 'picture', 'thumbnail')) return `https://picsum.photos/seed/${f.pick(WORDS)}/200`
  if (has('url', 'uri', 'link', 'website', 'homepage')) return fakeString(f, { format: 'uri' }, '')
  if (has('city', 'town')) return f.pick(CITIES)
  if (has('country')) return f.pick(COUNTRIES)
  if (has('street', 'address')) return `${f.int(1, 250)} ${f.pick(STREETS)}`
  if (has('zip', 'postal', 'postcode')) return String(f.int(10000, 99999))
  if (has('currency')) return f.pick(['USD', 'EUR', 'BDT', 'GBP'])
  if (has('color', 'colour')) return `#${f.int(0, 0xffffff).toString(16).padStart(6, '0')}`
  if (has('date', 'time') || n.endsWith('at')) return fakeString(f, { format: 'date-time' }, '')
  if (has('status', 'state')) return f.pick(STATUSES)
  if (has('description', 'summary', 'bio', 'comment', 'message', 'text', 'content', 'body')) return f.sentence()
  if (has('title', 'subject', 'label')) return f.sentence().replace(/\.$/, '')
  if (has('slug')) return `${f.pick(WORDS)}-${f.pick(WORDS)}`
  if (has('token', 'secret', 'key', 'hash')) return Array.from({ length: 24 }, () => f.int(0, 35).toString(36)).join('')
  if (has('version')) return `${f.int(1, 3)}.${f.int(0, 9)}.${f.int(0, 9)}`
  if (has('lang', 'locale')) return f.pick(['en', 'bn', 'de', 'fr'])
  if (has('type', 'kind', 'category')) return f.pick(WORDS)
  return `${f.pick(WORDS)} ${f.pick(WORDS)}`
}

function fakeNumber(f: Faker, schema: Obj, name: string, integer: boolean): number {
  const n = name.toLowerCase()
  let min = typeof schema.minimum === 'number' ? schema.minimum : undefined
  let max = typeof schema.maximum === 'number' ? schema.maximum : undefined
  if (min === undefined && max === undefined) {
    if (/price|amount|total|cost|balance/.test(n)) [min, max] = [1, 500]
    else if (/age/.test(n)) [min, max] = [18, 80]
    else if (/lat/.test(n)) [min, max] = [-90, 90]
    else if (/lon|lng/.test(n)) [min, max] = [-180, 180]
    else if (/count|quantity|qty|size|total/.test(n)) [min, max] = [0, 50]
    else if (/rating|score/.test(n)) [min, max] = [1, 5]
    else if (/year/.test(n)) [min, max] = [2015, 2026]
    else if (n === 'id' || n.endsWith('id')) [min, max] = [1, 9999]
    else [min, max] = [1, 100]
  }
  min ??= max! - 100
  max ??= min + 100
  if (integer) return f.int(Math.ceil(min), Math.floor(max))
  return Math.round((min + f.int(0, 10_000) / 10_000 * (max - min)) * 100) / 100
}

// ---- schema walking -----------------------------------------------------------

class Resolver {
  constructor(private root: Obj) {}
  /** Follows local `#/...` refs. External refs resolve to undefined. */
  deref(v: unknown, seen = new Set<string>()): unknown {
    let cur = v
    while (isObj(cur) && typeof cur.$ref === 'string') {
      const ref = cur.$ref
      if (seen.has(ref) || !ref.startsWith('#/')) return undefined
      seen.add(ref)
      cur = ref
        .slice(2)
        .split('/')
        .map((p) => p.replace(/~1/g, '/').replace(/~0/g, '~'))
        .reduce<unknown>((o, key) => (isObj(o) ? o[key] : undefined), this.root)
    }
    return cur
  }
}

const MAX_DEPTH = 6

function sampleFromSchema(schemaIn: unknown, r: Resolver, f: Faker, name = '', depth = 0, refs: string[] = []): unknown {
  const ref = isObj(schemaIn) && typeof schemaIn.$ref === 'string' ? schemaIn.$ref : null
  if (ref && refs.includes(ref)) return null // recursive structure
  const schema = r.deref(schemaIn)
  if (!isObj(schema)) return null
  const nextRefs = ref ? [...refs, ref] : refs

  if (schema.example !== undefined) return schema.example
  if (Array.isArray(schema.examples) && schema.examples.length) return schema.examples[0]
  if (schema.const !== undefined) return schema.const
  if (schema.default !== undefined) return schema.default
  if (Array.isArray(schema.enum) && schema.enum.length) return schema.enum[0]
  if (depth > MAX_DEPTH) return null

  if (Array.isArray(schema.allOf)) {
    const merged: Obj = {}
    let any = false
    for (const part of schema.allOf) {
      const v = sampleFromSchema(part, r, f, name, depth + 1, nextRefs)
      if (isObj(v)) {
        Object.assign(merged, v)
        any = true
      } else if (v !== null && !any) return v
    }
    if (isObj(schema.properties)) Object.assign(merged, sampleObject(schema, r, f, depth, nextRefs))
    return merged
  }
  for (const key of ['oneOf', 'anyOf'] as const) {
    const list = schema[key]
    if (Array.isArray(list) && list.length) return sampleFromSchema(list[0], r, f, name, depth + 1, nextRefs)
  }

  let type = schema.type
  if (Array.isArray(type)) type = type.find((t) => t !== 'null') ?? 'null'
  if (!type) type = isObj(schema.properties) ? 'object' : schema.items ? 'array' : 'string'

  switch (type) {
    case 'object':
      return sampleObject(schema, r, f, depth, nextRefs)
    case 'array': {
      const minItems = typeof schema.minItems === 'number' ? schema.minItems : 0
      const maxItems = typeof schema.maxItems === 'number' ? schema.maxItems : 10
      const count = Math.max(minItems, Math.min(2, maxItems))
      const singular = name.endsWith('s') ? name.slice(0, -1) : name
      return Array.from({ length: count }, () => sampleFromSchema(schema.items, r, f, singular, depth + 1, nextRefs))
    }
    case 'integer':
      return fakeNumber(f, schema, name, true)
    case 'number':
      return fakeNumber(f, schema, name, false)
    case 'boolean':
      return f.int(0, 3) > 0
    case 'null':
      return null
    default: {
      let s = fakeString(f, schema, name)
      if (typeof schema.maxLength === 'number' && s.length > schema.maxLength) s = s.slice(0, schema.maxLength)
      if (typeof schema.minLength === 'number' && s.length < schema.minLength) s = s.padEnd(schema.minLength, 'x')
      return s
    }
  }
}

function sampleObject(schema: Obj, r: Resolver, f: Faker, depth: number, refs: string[]): Obj {
  const out: Obj = {}
  const props = isObj(schema.properties) ? schema.properties : {}
  for (const [key, prop] of Object.entries(props)) {
    const p = r.deref(prop)
    if (isObj(p) && p.writeOnly === true) continue
    out[key] = sampleFromSchema(prop, r, f, key, depth + 1, refs)
  }
  if (!Object.keys(props).length && isObj(schema.additionalProperties)) {
    out[f.pick(WORDS)] = sampleFromSchema(schema.additionalProperties, r, f, '', depth + 1, refs)
  }
  return out
}

// ---- operations → endpoints ------------------------------------------------------

interface ResponseSample {
  contentType: string
  body: unknown | undefined
  raw?: string
}

function pickContent(content: Obj): [string, Obj] | null {
  const entries = Object.entries(content).filter(([, v]) => isObj(v)) as [string, Obj][]
  if (!entries.length) return null
  return entries.find(([ct]) => /json/i.test(ct)) ?? entries[0]!
}

function sampleOas3Response(resp: Obj, r: Resolver, f: Faker): ResponseSample {
  const content = isObj(resp.content) ? resp.content : null
  if (!content) return { contentType: 'application/json', body: undefined }
  const picked = pickContent(content)
  if (!picked) return { contentType: 'application/json', body: undefined }
  const [contentType, media] = picked
  if (media.example !== undefined) return { contentType, body: media.example }
  if (isObj(media.examples)) {
    const first = Object.values(media.examples)[0]
    const ex = r.deref(first)
    if (isObj(ex) && ex.value !== undefined) return { contentType, body: ex.value }
  }
  if (media.schema !== undefined) return { contentType, body: sampleFromSchema(media.schema, r, f) }
  return { contentType, body: undefined }
}

function sampleSwagger2Response(resp: Obj, op: Obj, root: Obj, r: Resolver, f: Faker): ResponseSample {
  const produces = (Array.isArray(op.produces) ? op.produces : Array.isArray(root.produces) ? root.produces : []) as string[]
  let contentType = produces.find((p) => /json/i.test(p)) ?? produces[0] ?? 'application/json'
  if (isObj(resp.examples)) {
    const entries = Object.entries(resp.examples)
    const hit = entries.find(([ct]) => /json/i.test(ct)) ?? entries[0]
    if (hit) {
      contentType = hit[0]
      return { contentType, body: hit[1] }
    }
  }
  if (resp.schema !== undefined) return { contentType, body: sampleFromSchema(resp.schema, r, f) }
  return { contentType, body: undefined }
}

function bodyToText(sample: ResponseSample): string {
  if (sample.body === undefined) return ''
  if (typeof sample.body === 'string' && !/json/i.test(sample.contentType)) return sample.body
  return JSON.stringify(sample.body, null, 2)
}

function responseHeaders(resp: Obj, r: Resolver, f: Faker): Header[] {
  if (!isObj(resp.headers)) return []
  const out: Header[] = []
  for (const [name, defRaw] of Object.entries(resp.headers)) {
    if (name.toLowerCase() === 'content-type') continue
    const def = r.deref(defRaw)
    if (!isObj(def)) continue
    const schema = isObj(def.schema) ? def.schema : def
    const v = def.example ?? sampleFromSchema(schema, r, f, name)
    if (v !== null && v !== undefined) out.push([name, typeof v === 'string' ? v : JSON.stringify(v)])
    if (out.length >= LIMITS.headersPerResponse) break
  }
  return out
}

function statusName(status: number, desc: unknown): string {
  const d = typeof desc === 'string' ? desc.trim().split('\n')[0]! : ''
  const label = d.length > 0 && d.length <= 40 ? d : ''
  return label || String(status)
}

function basePathOf(root: Obj, isSwagger2: boolean): string {
  if (isSwagger2) return typeof root.basePath === 'string' ? root.basePath : ''
  const servers = Array.isArray(root.servers) ? root.servers : []
  const first = servers[0]
  if (!isObj(first) || typeof first.url !== 'string') return ''
  // Resolve {variables} with their defaults, then keep only the path.
  let url = first.url
  if (isObj(first.variables)) {
    for (const [k, v] of Object.entries(first.variables)) {
      if (isObj(v) && v.default !== undefined) url = url.replaceAll(`{${k}}`, String(v.default))
    }
  }
  try {
    return new URL(url, 'https://placeholder.invalid').pathname
  } catch {
    return ''
  }
}

function joinPath(base: string, path: string): string {
  const b = base.replace(/\/+$/, '')
  return normalizePath((b && b !== '/' ? b : '') + '/' + path.replace(/^\/+/, ''))
}

export function generateFromSpec(spec: unknown, opts: GenerateOptions = {}): GenerateResult {
  if (!isObj(spec)) throw new Error('The spec must be a YAML or JSON object.')
  const isSwagger2 = typeof spec.swagger === 'string' && spec.swagger.startsWith('2')
  const isOas3 = typeof spec.openapi === 'string' && spec.openapi.startsWith('3')
  if (!isSwagger2 && !isOas3) throw new Error('Not an OpenAPI 3.x or Swagger 2.0 document (missing "openapi: 3.x" or "swagger: 2.0").')
  if (!isObj(spec.paths)) throw new Error('The spec has no "paths".')

  const info = isObj(spec.info) ? spec.info : {}
  const r = new Resolver(spec)
  const warnings: string[] = []
  const base = opts.includeBasePath === false ? '' : basePathOf(spec, isSwagger2)
  const endpoints: MockEndpoint[] = []
  let skipped = 0

  for (const [rawPath, itemRaw] of Object.entries(spec.paths)) {
    const item = r.deref(itemRaw)
    if (!isObj(item)) continue
    for (const m of OPERATION_METHODS) {
      const op = item[m]
      if (!isObj(op)) continue
      if (endpoints.length >= LIMITS.endpointsPerMock) {
        skipped++
        continue
      }
      const path = joinPath(base, rawPath)
      const f = new Faker(mulberry32(hashString(`${m} ${rawPath}`)))
      const responsesObj = isObj(op.responses) ? op.responses : {}
      const responses: MockResponse[] = []
      const codes = Object.keys(responsesObj).sort((a, b) => {
        // 2xx first (lowest first), then the others in order, "default" last.
        const rank = (c: string) => (c === 'default' ? 1000 : /^2/.test(c) ? Number(c) - 1000 : Number(c) || 999)
        return rank(a) - rank(b)
      })
      for (const code of codes) {
        const resp = r.deref(responsesObj[code])
        if (!isObj(resp)) continue
        const status = code === 'default' ? 500 : /^\dXX$/i.test(code) ? Number(code[0]) * 100 : Number(code)
        if (!Number.isInteger(status) || status < 100 || status > 599) continue
        if (responses.some((x) => x.status === status)) continue
        const sample = isSwagger2 ? sampleSwagger2Response(resp, op, spec, r, f) : sampleOas3Response(resp, r, f)
        let body = bodyToText(sample)
        if (body.length > LIMITS.responseBodyBytes) {
          body = body.slice(0, LIMITS.responseBodyBytes)
          warnings.push(`${m.toUpperCase()} ${path} ${status}: example body was cut to ${LIMITS.responseBodyBytes / 1024} KB.`)
        }
        responses.push(
          newResponse({
            id: shortId(),
            name: statusName(status, resp.description),
            status,
            contentType: sample.contentType,
            headers: responseHeaders(resp, r, f),
            body,
          }),
        )
        if (responses.length >= LIMITS.responsesPerEndpoint) break
      }
      if (!responses.length) responses.push(newResponse({ body: '{}' }))
      const summary = typeof op.summary === 'string' ? op.summary : typeof op.operationId === 'string' ? op.operationId : ''
      endpoints.push(
        newEndpoint({
          method: m.toUpperCase() as EndpointMethod,
          path,
          description: summary.slice(0, 200),
          responses,
          contract: importRequestContract(item, op, isSwagger2 ? spec : null, value => r.deref(value)),
        }),
      )
    }
  }

  if (skipped) warnings.unshift(`Only the first ${LIMITS.endpointsPerMock} operations were imported; ${skipped} more were skipped.`)
  if (!endpoints.length) warnings.push('No operations were found under "paths".')

  return {
    title: typeof info.title === 'string' && info.title.trim() ? info.title.trim().slice(0, LIMITS.nameLength) : 'Imported API',
    version: typeof info.version === 'string' ? info.version : '',
    flavor: isSwagger2 ? `swagger ${String(spec.swagger)}` : `openapi ${String(spec.openapi)}`,
    basePath: base,
    endpoints,
    warnings,
  }
}

/** Parses YAML or JSON text. `loadYaml` is injected so the YAML parser stays in the importer's chunk. */
export function parseSpecText(text: string, loadYaml: (s: string) => unknown): unknown {
  const t = text.trim()
  if (!t) throw new Error('Paste an OpenAPI or Swagger document first.')
  if (new TextEncoder().encode(t).length > LIMITS.specBytes) throw new Error(`The spec is larger than ${LIMITS.specBytes / 1024 / 1024} MB.`)
  if (t.startsWith('{')) {
    try {
      return JSON.parse(t)
    } catch (e) {
      throw new Error(`Invalid JSON: ${(e as Error).message}`)
    }
  }
  try {
    return loadYaml(t)
  } catch (e) {
    throw new Error(`Invalid YAML: ${(e as Error).message.split('\n')[0]}`)
  }
}
