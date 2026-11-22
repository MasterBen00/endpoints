// Express-style path matching for mock endpoints: `/users/:id`, `/files/*`.

import type { MockEndpoint } from './types'

type Segment = { kind: 'static'; value: string } | { kind: 'param'; name: string } | { kind: 'wildcard' }

function splitPath(path: string): string[] {
  return path.split('/').filter((s) => s.length > 0)
}

export function parsePattern(pattern: string): Segment[] {
  return splitPath(pattern).map((s): Segment => {
    if (s === '*') return { kind: 'wildcard' }
    if (s.startsWith(':') && s.length > 1) return { kind: 'param', name: s.slice(1) }
    // OpenAPI style {id} is accepted too.
    if (s.startsWith('{') && s.endsWith('}') && s.length > 2) return { kind: 'param', name: s.slice(1, -1) }
    return { kind: 'static', value: s }
  })
}

function decode(s: string): string {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

/** Returns the captured params, or null if the path does not match. `*` captures the rest as `params['*']`. */
export function matchPath(pattern: string, path: string): Record<string, string> | null {
  const segs = parsePattern(pattern)
  const parts = splitPath(path)
  const params: Record<string, string> = {}
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i]!
    if (seg.kind === 'wildcard') {
      params['*'] = parts.slice(i).map(decode).join('/')
      return params
    }
    const part = parts[i]
    if (part === undefined) return null
    if (seg.kind === 'static') {
      if (decode(part).toLowerCase() !== decode(seg.value).toLowerCase()) return null
    } else {
      params[seg.name] = decode(part)
    }
  }
  return parts.length === segs.length ? params : null
}

/** Higher is more specific: static segments beat params, params beat wildcards. */
export function specificity(pattern: string): number {
  return parsePattern(pattern).reduce((score, s) => score * 4 + (s.kind === 'static' ? 3 : s.kind === 'param' ? 2 : 1), 1)
}

function methodMatches(epMethod: string, method: string): boolean {
  if (epMethod === 'ANY') return true
  if (epMethod === method) return true
  return method === 'HEAD' && epMethod === 'GET'
}

export interface EndpointMatch {
  endpoint: MockEndpoint
  params: Record<string, string>
}

/**
 * Finds the most specific endpoint for a request. An exact method beats `ANY`,
 * and among equals the more specific path wins (then the earlier one).
 */
export function findEndpoint(endpoints: MockEndpoint[], method: string, path: string): EndpointMatch | null {
  let best: { match: EndpointMatch; score: number } | null = null
  for (const ep of endpoints) {
    if (!methodMatches(ep.method, method)) continue
    const params = matchPath(ep.path, path)
    if (!params) continue
    const segs = parsePattern(ep.path).length
    const score = specificity(ep.path) * 2 + (ep.method === 'ANY' ? 0 : 1) + segs * 1e-9
    if (!best || score > best.score) best = { match: { endpoint: ep, params }, score }
  }
  return best?.match ?? null
}

/** True when some endpoint matches the path with another method (→ 405 instead of 404). */
export function pathExists(endpoints: MockEndpoint[], path: string): string[] {
  return endpoints.filter((ep) => matchPath(ep.path, path)).map((ep) => ep.method)
}

/** Normalises user input into `/a/:b` form. */
export function normalizePath(input: string): string {
  let p = input.trim()
  if (!p.startsWith('/')) p = '/' + p
  p = p.replace(/\{([^}/]+)\}/g, ':$1').replace(/\/{2,}/g, '/')
  if (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1)
  return p
}
