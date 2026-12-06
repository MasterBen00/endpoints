import { describe, expect, it } from 'vitest'
import type { CapturedRequest } from '../shared/types'
import { captureSearch, makeWebhookFixture } from '../src/lib/webhook-fixture'

function capture(overrides: Partial<CapturedRequest> = {}): CapturedRequest {
  return {
    id: 'capture1', seq: 1, ts: 0, method: 'POST', path: '/private-path-secret', query: 'access_token=query-secret&client=demo',
    headers: [['Authorization', 'header-secret'], ['Content-Type', 'application/json'], ['Host', 'private-host.example']], contentType: 'application/json',
    size: 100, body: null, bodyTruncated: false, ip: '192.0.2.10', country: 'US', city: null, colo: null, ...overrides,
  }
}

describe('webhook fixture and search coverage', () => {
  it('redacts credential keys and chosen keys without exporting identifiers or modifying the capture', () => {
    const event = capture()
    const body = new TextEncoder().encode(JSON.stringify({ rows: [{ password: 'secret-1', profileId: 'secret-2', colour: 'blue' }] }))
    const fixture = makeWebhookFixture(event, body, { fieldNames: 'profile_id' })
    const json = JSON.stringify(fixture)
    expect(json).toContain('blue')
    expect(json).toContain('[REDACTED]')
    expect(json).not.toMatch(/secret|192\.0\.2\.10|capture1|private-host/)
    expect(event.headers[0]![1]).toBe('header-secret')
  })

  it('never exports opaque, unavailable, malformed, or truncated data as a body', () => {
    const body = new TextEncoder().encode('{"secret":"value"')
    expect(makeWebhookFixture(capture(), body).bodyStatus).toBe('omitted-invalid-json')
    expect(makeWebhookFixture(capture({ bodyTruncated: true }), body).bodyStatus).toBe('omitted-truncated')
    expect(makeWebhookFixture(capture(), null).bodyStatus).toBe('omitted-unavailable')
    expect(makeWebhookFixture(capture({ contentType: 'application/octet-stream' }), body).bodyStatus).toBe('omitted-unsupported')
  })

  it('searches UTF-8 text and labels bodies outside the searchable coverage', () => {
    const text = 'café'
    const encoded = btoa(String.fromCharCode(...new TextEncoder().encode(text)))
    expect(captureSearch(capture({ body: encoded }))).toMatchObject({ coverage: 'complete' })
    expect(captureSearch(capture({ body: encoded })).text).toContain(text)
    expect(captureSearch(capture())).toMatchObject({ coverage: 'separate' })
    expect(captureSearch(capture({ body: encoded, bodyTruncated: true }))).toMatchObject({ coverage: 'truncated' })
    expect(captureSearch(capture({ body: encoded, contentType: 'application/octet-stream' }))).toMatchObject({ coverage: 'binary' })
  })
})
