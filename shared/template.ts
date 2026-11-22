// Tiny {{template}} engine for mock response bodies and headers.
//
//   {{params.id}}  {{query.page}}  {{headers.user-agent}}  {{body.user.name}}
//   {{method}}  {{path}}  {{uuid}}  {{now}}  {{timestamp}}  {{randomInt 1 100}}
//   {{query.limit || 10}}   ← fallback when the value is missing
//
// Unknown expressions are left untouched so mistakes are visible in the output.

export interface TemplateContext {
  method: string
  path: string
  params: Record<string, string>
  query: Record<string, string>
  /** Lower-cased header names. */
  headers: Record<string, string>
  /** Parsed JSON or form body, or the raw text. */
  body: unknown
  now?: Date
  random?: () => number
}

const NAMESPACES = new Set(['params', 'query', 'headers', 'body'])

function uuid(random: () => number): string {
  const b = Array.from({ length: 16 }, () => Math.floor(random() * 256))
  b[6] = (b[6]! & 0x0f) | 0x40
  b[8] = (b[8]! & 0x3f) | 0x80
  const h = b.map((x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

function lookup(root: unknown, path: string[]): unknown {
  let cur = root
  for (const key of path) {
    if (cur === null || cur === undefined) return undefined
    if (Array.isArray(cur) && /^\d+$/.test(key)) cur = cur[Number(key)]
    else if (typeof cur === 'object') cur = (cur as Record<string, unknown>)[key]
    else return undefined
  }
  return cur
}

/** Escapes a string so it can sit inside a JSON string literal. */
export function jsonEscape(s: string): string {
  return JSON.stringify(s).slice(1, -1)
}

const MISSING = Symbol('missing')

function evaluate(expr: string, ctx: TemplateContext): unknown | typeof MISSING {
  const random = ctx.random ?? Math.random
  const [head, ...args] = expr.split(/\s+/)
  if (!head) return MISSING
  switch (head) {
    case 'uuid':
      return uuid(random)
    case 'now':
      return (ctx.now ?? new Date()).toISOString()
    case 'timestamp':
      return (ctx.now ?? new Date()).getTime()
    case 'method':
      return ctx.method
    case 'path':
      return ctx.path
    case 'randomInt': {
      const min = Number(args[0] ?? 0)
      const max = Number(args[1] ?? 100)
      if (!Number.isFinite(min) || !Number.isFinite(max)) return MISSING
      return Math.floor(min + random() * (max - min + 1))
    }
  }
  const [ns, ...rest] = head.split('.')
  if (!ns || !NAMESPACES.has(ns)) return MISSING
  if (ns === 'headers') return rest.length ? ctx.headers[rest.join('.').toLowerCase()] : ctx.headers
  const root = ns === 'params' ? ctx.params : ns === 'query' ? ctx.query : ctx.body
  return rest.length ? lookup(root, rest) : root
}

export interface RenderOptions {
  /** Escape substituted strings for use inside JSON string literals. */
  json?: boolean
}

export function renderTemplate(template: string, ctx: TemplateContext, opts: RenderOptions = {}): string {
  if (!template.includes('{{')) return template
  return template.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (whole, inner: string) => {
    const [exprRaw, fallbackRaw] = inner.split('||').map((s) => s.trim())
    let value = evaluate(exprRaw ?? '', ctx)
    if (value === MISSING) {
      const ns = (exprRaw ?? '').split('.')[0] ?? ''
      // Unknown helper → leave it as is, so the author notices.
      if (!NAMESPACES.has(ns)) return whole
      value = undefined
    }
    if ((value === undefined || value === null || value === '') && fallbackRaw !== undefined) {
      value = fallbackRaw.replace(/^(['"])(.*)\1$/, '$2')
    }
    if (value === undefined || value === null) return ''
    if (typeof value === 'object') return JSON.stringify(value)
    const s = String(value)
    return opts.json && typeof value === 'string' ? jsonEscape(s) : s
  })
}
