// HMAC signature checks for common webhook providers. Runs in the browser;
// the secret never leaves it.

import type { Header } from './types'

export type HmacPreset = 'stripe' | 'github' | 'slack' | 'shopify' | 'custom'
export type HmacAlgo = 'SHA-256' | 'SHA-1' | 'SHA-512'

export interface CustomHmac {
  header: string
  algo: HmacAlgo
  encoding: 'hex' | 'base64'
  /** e.g. "sha256=" */
  prefix: string
}

export interface HmacCheck {
  /** Signature(s) found in the request, normalised (without prefixes). */
  received: string[]
  expected: string
  valid: boolean
  /** What was signed, for display. */
  signedPayload: string
  note?: string
}

export const PRESETS: Record<Exclude<HmacPreset, 'custom'>, { label: string; header: string; hint: string }> = {
  stripe: { label: 'Stripe', header: 'Stripe-Signature', hint: 'HMAC-SHA256 of "{t}.{body}", hex, from the t= and v1= parts.' },
  github: { label: 'GitHub', header: 'X-Hub-Signature-256', hint: 'HMAC-SHA256 of the body, hex, prefixed sha256=.' },
  slack: { label: 'Slack', header: 'X-Slack-Signature', hint: 'HMAC-SHA256 of "v0:{X-Slack-Request-Timestamp}:{body}", hex, prefixed v0=.' },
  shopify: { label: 'Shopify', header: 'X-Shopify-Hmac-Sha256', hint: 'HMAC-SHA256 of the body, base64.' },
}

function header(headers: Header[], name: string): string | null {
  const n = name.toLowerCase()
  return headers.find(([k]) => k.toLowerCase() === n)?.[1] ?? null
}

function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('')
}

function toBase64(buf: ArrayBuffer): string {
  let s = ''
  for (const b of new Uint8Array(buf)) s += String.fromCharCode(b)
  return btoa(s)
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length)
  out.set(a)
  out.set(b, a.length)
  return out
}

export async function hmac(algo: HmacAlgo, secret: string, data: Uint8Array): Promise<ArrayBuffer> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: algo }, false, ['sign'])
  return crypto.subtle.sign('HMAC', key, data as BufferSource)
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

const enc = new TextEncoder()
const dec = new TextDecoder()

export async function checkSignature(
  preset: HmacPreset,
  secret: string,
  headers: Header[],
  body: Uint8Array,
  custom?: CustomHmac,
): Promise<HmacCheck> {
  const bodyText = dec.decode(body)
  switch (preset) {
    case 'stripe': {
      const sig = header(headers, 'stripe-signature') ?? ''
      const parts = sig.split(',').map((p) => p.trim().split('='))
      const t = parts.find(([k]) => k === 't')?.[1] ?? ''
      const received = parts.filter(([k]) => k === 'v1').map(([, v]) => v ?? '')
      const expected = toHex(await hmac('SHA-256', secret, concat(enc.encode(`${t}.`), body)))
      return {
        received,
        expected,
        valid: received.some((r) => safeEqual(r, expected)),
        signedPayload: `${t}.${bodyText}`,
        note: t ? `Timestamp ${new Date(Number(t) * 1000).toISOString()}` : 'No t= timestamp in Stripe-Signature',
      }
    }
    case 'github': {
      const sig = header(headers, 'x-hub-signature-256') ?? ''
      const expected = toHex(await hmac('SHA-256', secret, body))
      const received = sig ? [sig.replace(/^sha256=/, '')] : []
      return { received, expected, valid: received.some((r) => safeEqual(r, expected)), signedPayload: bodyText }
    }
    case 'slack': {
      const sig = header(headers, 'x-slack-signature') ?? ''
      const ts = header(headers, 'x-slack-request-timestamp') ?? ''
      const expected = toHex(await hmac('SHA-256', secret, concat(enc.encode(`v0:${ts}:`), body)))
      const received = sig ? [sig.replace(/^v0=/, '')] : []
      return { received, expected, valid: received.some((r) => safeEqual(r, expected)), signedPayload: `v0:${ts}:${bodyText}` }
    }
    case 'shopify': {
      const sig = header(headers, 'x-shopify-hmac-sha256') ?? ''
      const expected = toBase64(await hmac('SHA-256', secret, body))
      const received = sig ? [sig] : []
      return { received, expected, valid: received.some((r) => safeEqual(r, expected)), signedPayload: bodyText }
    }
    case 'custom': {
      const c = custom ?? { header: 'X-Signature', algo: 'SHA-256', encoding: 'hex', prefix: '' }
      const sig = header(headers, c.header) ?? ''
      const raw = await hmac(c.algo, secret, body)
      const expected = c.encoding === 'hex' ? toHex(raw) : toBase64(raw)
      const received = sig ? [c.prefix && sig.startsWith(c.prefix) ? sig.slice(c.prefix.length) : sig] : []
      const cmp = (r: string) => (c.encoding === 'hex' ? safeEqual(r.toLowerCase(), expected) : safeEqual(r, expected))
      return { received, expected, valid: received.some(cmp), signedPayload: bodyText }
    }
  }
}
