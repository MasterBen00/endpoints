export function methodColor(method: string): string {
  switch (method.toUpperCase()) {
    case 'GET':
    case 'HEAD':
      return 'var(--m-get)'
    case 'POST':
      return 'var(--m-post)'
    case 'PUT':
    case 'PATCH':
      return 'var(--m-put)'
    case 'DELETE':
      return 'var(--m-delete)'
    default:
      return 'var(--m-other)'
  }
}

export function statusColor(status: number): string {
  if (status >= 500) return 'var(--m-delete)'
  if (status >= 400) return 'var(--m-put)'
  if (status >= 300) return 'var(--m-other)'
  if (status >= 200) return 'var(--m-post)'
  return 'var(--c-muted)'
}

export function bytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

export function timeAgo(ts: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ts) / 1000))
  if (s < 5) return 'just now'
  if (s < 60) return `${s}s ago`
  const m = Math.round(s / 60)
  if (m < 60) return `${m}m ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h}h ago`
  return `${Math.round(h / 24)}d ago`
}

export function clockTime(ts: number): string {
  return new Date(ts).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

export function dateTime(ts: number): string {
  return new Date(ts).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' })
}

export function daysLeft(ts: number): string {
  const d = Math.ceil((ts - Date.now()) / 86_400_000)
  return d <= 1 ? 'less than a day' : `${d} days`
}

/** Regional-indicator flag for an ISO country code (plain text, no HTML). */
export function flag(country: string | null): string {
  if (!country || !/^[A-Z]{2}$/.test(country) || country === 'XX' || country === 'T1') return ''
  return String.fromCodePoint(...[...country].map((c) => 0x1f1a5 + c.charCodeAt(0)))
}

export function countryName(code: string | null): string {
  if (!code) return 'Unknown'
  try {
    return new Intl.DisplayNames(undefined, { type: 'region' }).of(code) ?? code
  } catch {
    return code
  }
}

export function fromBase64(b64: string): Uint8Array {
  const s = atob(b64)
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}

export function decodeText(bytes: Uint8Array): string | null {
  try {
    const t = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(t) ? null : t
  } catch {
    return null
  }
}

export function hexDump(bytes: Uint8Array, max = 64 * 1024): string {
  const lines: string[] = []
  const n = Math.min(bytes.length, max)
  for (let off = 0; off < n; off += 16) {
    const row = bytes.subarray(off, Math.min(off + 16, n))
    const hex = Array.from(row, (b) => b.toString(16).padStart(2, '0')).join(' ')
    const ascii = Array.from(row, (b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : '.')).join('')
    lines.push(`${off.toString(16).padStart(8, '0')}  ${hex.padEnd(47)}  ${ascii}`)
  }
  if (bytes.length > max) lines.push(`… ${bytes.length - max} more bytes`)
  return lines.join('\n')
}
