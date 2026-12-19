import { describe, expect, it } from 'vitest'
import { DEFAULT_CORS, newEndpoint, newResponse } from '../shared/defaults'
import { computeDelay, resolveMock, shouldInject } from '../shared/engine'
import type { MockDefinition } from '../shared/types'

const def: MockDefinition = {
  name: 'Test',
  source: 'manual',
  cors: DEFAULT_CORS,
  endpoints: [
    newEndpoint({
      id: 'user',
      method: 'GET',
      path: '/users/:id',
      responses: [
        newResponse({ name: 'OK', body: '{"id":"{{params.id}}","q":"{{query.q}}"}', headers: [['X-Id', '{{params.id}}']] }),
        newResponse({ name: 'Not found', status: 404, body: '{"error":"missing"}' }),
      ],
      error: { rate: 50, status: 503, body: '' },
      delay: { mode: 'random', ms: 0, min: 100, max: 300 },
    }),
  ],
}

function req(path: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) {
  const url = new URL('https://m.test' + path)
  return { method: init.method ?? 'GET', path: url.pathname, query: url.searchParams, headers: new Headers(init.headers), bodyText: init.body ?? '' }
}

const seq = (...values: number[]) => {
  let i = 0
  return () => values[i++ % values.length]!
}

describe('error injection', () => {
  it('fails roughly rate% of calls', () => {
    let fails = 0
    let x = 1
    const rnd = () => (x = (x * 48271) % 2147483647) / 2147483647
    for (let i = 0; i < 10_000; i++) if (shouldInject(30, rnd)) fails++
    expect(fails / 10_000).toBeGreaterThan(0.27)
    expect(fails / 10_000).toBeLessThan(0.33)
    expect(shouldInject(0, () => 0)).toBe(false)
    expect(shouldInject(100, () => 0.999)).toBe(true)
  })

  it('returns the configured error status when the dice say so', () => {
    // random sequence: delay draw, then injection draw (0.1*100 = 10 < 50 → inject)
    const r = resolveMock(def, req('/users/1'), seq(0.5, 0.1))
    expect(r.status).toBe(503)
    expect(r.injected).toBe(true)
    expect(JSON.parse(r.body).error).toBe('Injected failure')
  })

  it('serves the normal response otherwise', () => {
    const r = resolveMock(def, req('/users/1?q=x'), seq(0.5, 0.9))
    expect(r.status).toBe(200)
    expect(r.injected).toBe(false)
    expect(JSON.parse(r.body)).toEqual({ id: '1', q: 'x' })
    expect(r.headers).toContainEqual(['X-Id', '1'])
    expect(r.headers[0]).toEqual(['Content-Type', 'application/json; charset=utf-8'])
  })

  it('never injects when a response is chosen explicitly', () => {
    const r = resolveMock(def, req('/users/1?__status=404'), () => 0)
    expect(r.status).toBe(404)
    expect(r.injected).toBe(false)
  })
})

describe('response selection', () => {
  it('prefers the exact alternate ID even when another response uses it as a name', () => {
    const endpoint = def.endpoints[0]!
    const responses = [newResponse({ name: 'alternate' }), newResponse({ id: 'alternate', status: 404 })]
    const mock = { ...def, endpoints: [{ ...endpoint, responses }] }
    const result = resolveMock(mock, req('/users/1?__response=alternate'), () => 0)
    expect(result.status).toBe(404)
    expect(result.injected).toBe(false)
  })

  it('picks by ?__status, ?__response and the X-Mock-* headers', () => {
    expect(resolveMock(def, req('/users/1?__response=not%20found'), () => 0.99).status).toBe(404)
    expect(resolveMock(def, req('/users/1', { headers: { 'X-Mock-Status': '404' } }), () => 0.99).status).toBe(404)
    expect(resolveMock(def, req('/users/1', { headers: { 'X-Mock-Response': 'Not found' } }), () => 0.99).status).toBe(404)
  })

  it('answers undefined statuses with an empty body', () => {
    const r = resolveMock(def, req('/users/1?__status=418'), () => 0.99)
    expect(r.status).toBe(418)
    expect(r.body).toBe('')
  })

  it('ignores 1xx overrides, which a Worker cannot send', () => {
    expect(resolveMock(def, req('/users/1?__status=101'), () => 0.99).status).toBe(200)
  })

  it('hides __control params from templates', () => {
    const r = resolveMock(def, req('/users/9?q=a&__delay=0'), () => 0.99)
    expect(JSON.parse(r.body)).toEqual({ id: '9', q: 'a' })
  })
})

describe('delay', () => {
  it('computes fixed and random delays within bounds', () => {
    expect(computeDelay({ mode: 'none', ms: 500, min: 0, max: 0 }, () => 0.5)).toBe(0)
    expect(computeDelay({ mode: 'fixed', ms: 500, min: 0, max: 0 }, () => 0.5)).toBe(500)
    expect(computeDelay({ mode: 'fixed', ms: 999_999, min: 0, max: 0 }, () => 0.5)).toBe(10_000)
    expect(computeDelay({ mode: 'random', ms: 0, min: 100, max: 300 }, () => 0)).toBe(100)
    expect(computeDelay({ mode: 'random', ms: 0, min: 300, max: 100 }, () => 1)).toBe(300)
  })

  it('applies the endpoint delay and the ?__delay override', () => {
    expect(resolveMock(def, req('/users/1'), seq(0.5, 0.99)).delayMs).toBe(200)
    expect(resolveMock(def, req('/users/1?__delay=1234'), seq(0.99)).delayMs).toBe(1234)
  })
})

describe('no match', () => {
  it('404s with the list of endpoints, or 405 when only the method is wrong', () => {
    const nf = resolveMock(def, req('/nope'))
    expect(nf.status).toBe(404)
    expect(JSON.parse(nf.body).endpoints).toEqual(['GET /users/:id'])
    const na = resolveMock(def, req('/users/1', { method: 'POST' }))
    expect(na.status).toBe(405)
    expect(na.headers).toContainEqual(['Allow', 'GET'])
  })
})

describe('request body templating', () => {
  it('reads JSON and form bodies', () => {
    const d: MockDefinition = {
      ...def,
      endpoints: [newEndpoint({ method: 'POST', path: '/echo', responses: [newResponse({ body: '{"name":"{{body.name}}"}' })] })],
    }
    const json = resolveMock(d, req('/echo', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"name":"Ada \\"L\\""}' }))
    expect(JSON.parse(json.body)).toEqual({ name: 'Ada "L"' })
    const form = resolveMock(d, req('/echo', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'name=Alan+T' }))
    expect(JSON.parse(form.body)).toEqual({ name: 'Alan T' })
  })
})
