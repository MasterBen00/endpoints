// Small helpers shared by the Worker and the Durable Objects.

import type { Header } from '../../shared/types'

/** URL-safe random token (default 32 bytes). */
export function randomToken(bytes = 32): string {
  const b = crypto.getRandomValues(new Uint8Array(bytes))
  let s = ''
  for (const x of b) s += String.fromCharCode(x)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** Lower-case alphanumeric id, safe in URLs and hostnames. */
export function randomId(len: number): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789'
  const b = crypto.getRandomValues(new Uint8Array(len * 2))
  let out = ''
  for (const x of b) {
    if (x < 252) out += alphabet[x % 36] // 252 = 7 * 36, avoids modulo bias
    if (out.length === len) break
  }
  return out.length === len ? out : randomId(len)
}

export async function sha256Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('')
}

export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

export function bearer(req: Request): string | null {
  const h = req.headers.get('authorization') ?? ''
  const m = h.match(/^Bearer\s+([A-Za-z0-9_-]{20,100})$/)
  return m ? m[1]! : null
}

/** Token sent as a WebSocket subprotocol ("token.<value>"), since browsers can't set headers. */
export function tokenFromProtocols(req: Request): string | null {
  const protos = (req.headers.get('sec-websocket-protocol') ?? '').split(',').map((s) => s.trim())
  const t = protos.find((p) => p.startsWith('token.'))
  return t && /^token\.[A-Za-z0-9_-]{20,100}$/.test(t) ? t.slice(6) : null
}

export function headerList(h: Headers): Header[] {
  const out: Header[] = []
  h.forEach((v, k) => out.push([k, v]))
  return out
}

export function toBase64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

export function fromBase64(b64: string): Uint8Array {
  const s = atob(b64)
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}

/** Reads at most `limit` bytes of a body; the rest is discarded. */
export async function readLimited(
  body: ReadableStream<Uint8Array> | null,
  limit: number,
): Promise<{ bytes: Uint8Array; truncated: boolean; received: number }> {
  if (!body) return { bytes: new Uint8Array(0), truncated: false, received: 0 }
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let kept = 0
  let received = 0
  let truncated = false
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    received += value.length
    if (kept < limit) {
      const take = value.subarray(0, limit - kept)
      chunks.push(take)
      kept += take.length
    }
    if (received > limit) {
      truncated = true
      await reader.cancel().catch(() => {})
      break
    }
  }
  const bytes = new Uint8Array(kept)
  let o = 0
  for (const c of chunks) {
    bytes.set(c, o)
    o += c.length
  }
  return { bytes, truncated, received }
}

/** Security headers added to every response that carries user-defined content. */
export const UNTRUSTED_CONTENT_HEADERS: Header[] = [
  ['Content-Security-Policy', "sandbox; default-src 'none'; frame-ancestors 'none'"],
  ['X-Content-Type-Options', 'nosniff'],
  ['X-Robots-Tag', 'noindex, nofollow'],
  ['Referrer-Policy', 'no-referrer'],
  ['Cross-Origin-Resource-Policy', 'cross-origin'],
]

/** Headers the user may not set on mock / hook responses (they would break the Worker or the security model). */
const FORBIDDEN_RESPONSE_HEADERS = new Set([
  'content-length',
  'transfer-encoding',
  'connection',
  'keep-alive',
  'upgrade',
  'content-security-policy',
  'content-security-policy-report-only',
  'x-content-type-options',
  'set-cookie',
  'set-cookie2',
  'clear-site-data',
  'service-worker-allowed',
  'strict-transport-security',
  'content-encoding',
])

export function isForbiddenResponseHeader(name: string): boolean {
  return FORBIDDEN_RESPONSE_HEADERS.has(name.toLowerCase())
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
