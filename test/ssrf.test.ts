import { describe, expect, it } from 'vitest'
import { checkReplayTarget } from '../worker/lib/ssrf'

describe('checkReplayTarget', () => {
  it('accepts public http(s) URLs', () => {
    expect(checkReplayTarget('https://example.com/hook')).toBeNull()
    expect(checkReplayTarget('http://93.184.215.14:8080/x')).toBeNull()
  })

  it.each([
    'ftp://example.com',
    'http://localhost:8787',
    'http://foo.localhost',
    'http://printer.local',
    'http://metadata.google.internal',
    'http://127.0.0.1',
    'http://10.1.2.3',
    'http://172.20.0.1',
    'http://192.168.1.1',
    'http://169.254.169.254/latest/meta-data',
    'http://100.64.0.1',
    'http://0.0.0.0',
    'http://[::1]/',
    'http://[fd00::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://2130706433/',
    'http://0x7f.1/',
    'http://intranet/',
    'https://user:pass@example.com',
    'https://example.com:22/',
    'not a url',
  ])('blocks %s', (url) => {
    expect(checkReplayTarget(url)).not.toBeNull()
  })

  it('allows private targets only when explicitly enabled (local dev)', () => {
    expect(checkReplayTarget('http://localhost:5173/x/abc', true)).toBeNull()
  })
})
