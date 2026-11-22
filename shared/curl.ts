// "Copy as curl" for captured webhook requests.

import type { Header } from './types'
import { isHopHeader } from './headers'

/** Single-quotes a value for POSIX shells. */
export function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`
}

export interface CurlInput {
  method: string
  url: string
  headers: Header[]
  /** Raw body bytes (null = no body). */
  body: Uint8Array | null
}

function isPrintable(bytes: Uint8Array): string | null {
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes)
    // Control characters other than tab / newline / CR → treat as binary.
    return /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text) ? null : text
  } catch {
    return null
  }
}

function toBase64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

export function toCurl(input: CurlInput): string {
  const lines: string[] = []
  const method = input.method.toUpperCase()
  const hasBody = input.body !== null && input.body.length > 0
  const text = hasBody ? isPrintable(input.body!) : null
  let prefix = ''
  if (hasBody && text === null) prefix = `printf %s ${shellQuote(toBase64(input.body!))} | base64 -d | `
  lines.push(`${prefix}curl -X ${method} ${shellQuote(input.url)}`)
  for (const [k, v] of input.headers) {
    if (isHopHeader(k)) continue
    lines.push(`-H ${shellQuote(`${k}: ${v}`)}`)
  }
  if (hasBody) lines.push(text !== null ? `--data-raw ${shellQuote(text)}` : '--data-binary @-')
  return lines.join(' \\\n  ')
}
