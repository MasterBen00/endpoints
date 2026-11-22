import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { toCurl } from '../shared/curl'
import { checkSignature } from '../shared/hmac'

const enc = new TextEncoder()

describe('toCurl', () => {
  it('builds a curl command, skipping hop headers and quoting safely', () => {
    const out = toCurl({
      method: 'post',
      url: 'https://example.com/a?b=1',
      headers: [
        ['Host', 'hook.baniamin.com'],
        ['Content-Type', 'application/json'],
        ['CF-Ray', 'x'],
        ['X-Note', "it's"],
      ],
      body: enc.encode(`{"a":"it's"}`),
    })
    const q = `'\\''`
    expect(out).toBe(
      [
        `curl -X POST 'https://example.com/a?b=1'`,
        `-H 'Content-Type: application/json'`,
        `-H 'X-Note: it${q}s'`,
        `--data-raw '{"a":"it${q}s"}'`,
      ].join(' \\\n  '),
    )
  })

  it('pipes binary bodies through base64', () => {
    const out = toCurl({ method: 'PUT', url: 'https://e.com', headers: [], body: new Uint8Array([0, 1, 2, 255]) })
    expect(out.startsWith(`printf %s 'AAEC/w==' | base64 -d | curl -X PUT`)).toBe(true)
    expect(out.endsWith('--data-binary @-')).toBe(true)
  })
})

describe('checkSignature', () => {
  const secret = 'whsec_test'
  const payload = '{"id":"evt_1"}'
  const body = enc.encode(payload)
  const hex = (data: string) => createHmac('sha256', secret).update(data).digest('hex')

  it('verifies GitHub signatures', async () => {
    const good = await checkSignature('github', secret, [['X-Hub-Signature-256', `sha256=${hex(payload)}`]], body)
    expect(good.valid).toBe(true)
    const bad = await checkSignature('github', 'wrong', [['X-Hub-Signature-256', `sha256=${hex(payload)}`]], body)
    expect(bad.valid).toBe(false)
  })

  it('verifies Stripe signatures', async () => {
    const t = '1700000000'
    const sig = `t=${t},v1=${hex(`${t}.${payload}`)},v0=abc`
    const r = await checkSignature('stripe', secret, [['Stripe-Signature', sig]], body)
    expect(r.valid).toBe(true)
    expect(r.signedPayload).toBe(`${t}.${payload}`)
  })

  it('verifies Slack signatures', async () => {
    const ts = '1700000000'
    const r = await checkSignature(
      'slack',
      secret,
      [
        ['X-Slack-Signature', `v0=${hex(`v0:${ts}:${payload}`)}`],
        ['X-Slack-Request-Timestamp', ts],
      ],
      body,
    )
    expect(r.valid).toBe(true)
  })

  it('supports custom base64 signatures', async () => {
    const b64 = createHmac('sha512', secret).update(payload).digest('base64')
    const r = await checkSignature('custom', secret, [['X-Sig', `sig=${b64}`]], body, { header: 'X-Sig', algo: 'SHA-512', encoding: 'base64', prefix: 'sig=' })
    expect(r.valid).toBe(true)
  })
})
