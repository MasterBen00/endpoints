// Headers that belong to the original hop, not to the request itself.

/** Headers that curl sets itself or that only make sense for the original hop. */
export const SKIP_HEADERS = new Set([
  'host',
  'content-length',
  'connection',
  'accept-encoding',
  'cdn-loop',
  'cf-connecting-ip',
  'cf-ipcountry',
  'cf-ray',
  'cf-visitor',
  'cf-worker',
  'cf-ew-via',
  'x-forwarded-for',
  'x-forwarded-proto',
  'x-forwarded-host',
  'x-real-ip',
  'true-client-ip',
])

export function isHopHeader(name: string): boolean {
  const n = name.toLowerCase()
  return SKIP_HEADERS.has(n) || n.startsWith('cf-') || n.startsWith('sec-websocket')
}

