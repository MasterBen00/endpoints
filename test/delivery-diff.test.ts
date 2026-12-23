import { describe, expect, it } from 'vitest'
import type { CapturedRequest } from '../shared/types'
import { diffDeliveries, isVolatileName } from '../src/lib/delivery-diff'

const request = (partial: Partial<CapturedRequest> = {}): CapturedRequest => ({
  id: 'r', seq: 1, ts: 0, method: 'POST', path: '/orders', query: '', headers: [], contentType: 'application/json',
  size: 0, body: '', bodyTruncated: false, ip: null, country: null, city: null, colo: null, ...partial,
})
const encode = (value: unknown) => new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value))
const bodies = (a: unknown, b: unknown, partial: Partial<CapturedRequest> = {}) => diffDeliveries(request(partial), request(partial), encode(a), encode(b))
const brief = (rows: { field: string; change: string; before?: string; after?: string }[]) => rows.map((r) => [r.field, r.change, r.before, r.after])

describe('delivery diff', () => {
  it('finds nothing in identical deliveries', () => {
    expect(bodies({ a: 1 }, { a: 1 })).toEqual({ request: [], query: [], headers: [], body: [], bodyNote: '' })
  })

  it('compares method, path, query and headers', () => {
    const d = diffDeliveries(
      request({ method: 'POST', path: '/a', query: 'x=1&tag=a&tag=b&gone=1', headers: [['X-Plan', 'free'], ['Accept', '*/*']] }),
      request({ method: 'PUT', path: '/b', query: 'tag=a&tag=c&x=1&new=', headers: [['accept', '*/*'], ['x-plan', 'pro'], ['X-New', '1']] }),
      encode(''),
      encode(''),
    )
    expect(brief(d.request)).toEqual([['method', 'changed', 'POST', 'PUT'], ['path', 'changed', '/a', '/b']])
    expect(brief(d.query)).toEqual([['tag', 'changed', 'a\nb', 'a\nc'], ['gone', 'removed', '1', undefined], ['new', 'added', undefined, '']])
    expect(brief(d.headers)).toEqual([['x-plan', 'changed', 'free', 'pro'], ['x-new', 'added', undefined, '1']])
  })

  it('compares nested JSON fields, arrays, nulls and types', () => {
    const d = bodies(
      { order: { total: 10, note: null, items: [{ sku: 'a' }, { sku: 'b' }] }, 'odd key': 1, same: [1] },
      { order: { total: '10', items: [{ sku: 'z' }], paid: false }, 'odd key': 2, same: [1] },
    )
    expect(brief(d.body)).toEqual([
      ['order.total', 'changed', '10', '"10"'],
      ['order.note', 'removed', 'null', undefined],
      ['order.items[0].sku', 'changed', '"a"', '"z"'],
      ['order.items[1]', 'removed', '{"sku":"b"}', undefined],
      ['order.paid', 'added', undefined, 'false'],
      ['["odd key"]', 'changed', '1', '2'],
    ])
  })

  it('handles keys that exist on every object', () => {
    expect(brief(bodies('{}', '{"__proto__":1,"toString":2}').body)).toEqual([
      ['__proto__', 'added', undefined, '1'],
      ['toString', 'added', undefined, '2'],
    ])
  })

  it('says when only the formatting differs', () => {
    const d = bodies('{"a":1,"b":2}', '{ "b": 2, "a": 1 }')
    expect(d.body).toEqual([])
    expect(d.bodyNote).toContain('formatting or key order')
  })

  it('explains bodies it cannot compare by field', () => {
    expect(bodies('hello', 'world', { contentType: 'text/plain', size: 5 })).toMatchObject({ body: [{ field: '(whole body)', before: 'text/plain, 5 B' }], bodyNote: expect.stringContaining('both are JSON') })
    expect(brief(bodies('', { a: 1 }).body)).toEqual([['(whole body)', 'added', undefined, '{"a":1}']])
    expect(bodies('{"a":1', '{"a":2', { bodyTruncated: true })).toMatchObject({ body: [], bodyNote: expect.stringContaining('cut at 1 MB') })
    expect(bodies(`${'['.repeat(5000)}1${']'.repeat(5000)}`, `${'['.repeat(5000)}2${']'.repeat(5000)}`).bodyNote).toContain('too deeply')
    expect(brief(bodies('a=1&b=2', 'a=1&b=3', { contentType: 'application/x-www-form-urlencoded' }).body)).toEqual([['b', 'changed', '2', '3']])
  })

  it('marks timestamps, ids and signatures as volatile, but not other fields', () => {
    for (const name of ['id', 'event_id', 'requestID', 'X-Request-Id', 'createdAt', 'created', 'updated_at', 'timestamp_ms', 'Date', 'X-Hub-Signature-256', 'Stripe-Signature', 'X-GitHub-Delivery', 'CF-Ray', 'nonce', 'traceparent']) {
      expect(isVolatileName(name), name).toBe(true)
    }
    for (const name of ['status', 'amount', 'paid', 'valid', 'format', 'time_zone', 'at', 'updates', 'grid', 'design', 'Content-Type']) {
      expect(isVolatileName(name), name).toBe(false)
    }
    const d = bodies({ ref: '3f2b8c1e-5a4d-4e6f-9a7b-1c2d3e4f5a6b', when: '2026-01-01T00:00:00Z', amount: 1 }, { ref: '4f2b8c1e-5a4d-4e6f-9a7b-1c2d3e4f5a6b', when: '2026-01-02T00:00:00Z', amount: 2 })
    expect(d.body.map((r) => [r.field, r.volatile])).toEqual([['ref', true], ['when', true], ['amount', false]])
  })
})
