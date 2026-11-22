// Replay target validation: public http(s) URLs only.

function ipv4Parts(host: string): number[] | null {
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (!m) return null
  const parts = m.slice(1).map(Number)
  return parts.every((p) => p >= 0 && p <= 255) ? parts : null
}

export function isPrivateIPv4(host: string): boolean {
  const p = ipv4Parts(host)
  if (!p) return false
  const [a, b] = p as [number, number, number, number]
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) || // CGNAT
    (a === 169 && b === 254) || // link-local / cloud metadata
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224 // multicast + reserved + broadcast
  )
}

export function isPrivateIPv6(hostIn: string): boolean {
  const host = hostIn.replace(/^\[|\]$/g, '').toLowerCase()
  if (!host.includes(':')) return false
  if (host === '::' || host === '::1') return true
  // IPv4-mapped (::ffff:10.0.0.1 or ::ffff:a00:1)
  const mapped = host.match(/^::ffff:(.+)$/)
  if (mapped) {
    const rest = mapped[1]!
    if (ipv4Parts(rest)) return isPrivateIPv4(rest)
    return true // hex form: be conservative
  }
  return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(host) || host.startsWith('64:ff9b:') || host.startsWith('2001:db8:')
}

const BLOCKED_SUFFIXES = ['.localhost', '.local', '.internal', '.intranet', '.lan', '.home.arpa', '.corp', '.private']

/** Returns an error message, or null if the URL is an acceptable replay target. */
export function checkReplayTarget(raw: string, allowPrivate = false): string | null {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return 'Enter a full URL, e.g. https://example.com/webhook'
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'Only http:// and https:// URLs can be replayed to'
  if (url.username || url.password) return 'URLs with credentials are not allowed'
  if (allowPrivate) return null
  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  if (!host || host === 'localhost' || BLOCKED_SUFFIXES.some((s) => host.endsWith(s)) || !host.includes('.') && !host.includes(':')) {
    return 'Private and internal hosts are blocked'
  }
  if (isPrivateIPv4(host) || isPrivateIPv6(host)) return 'Private and internal IP addresses are blocked'
  // Decimal / hex / octal IPv4 forms like http://2130706433 or http://0x7f.1
  if (/^(0x[0-9a-f]+|\d+)(\.(0x[0-9a-f]+|\d+))*$/i.test(host) && !ipv4Parts(host)) return 'Numeric host forms are not allowed'
  if (url.port && !['80', '443', '8080', '8443'].includes(url.port)) return 'Only ports 80, 443, 8080 and 8443 are allowed'
  return null
}
