import { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_CORS, newEndpoint, newResponse } from '../shared/defaults'
import { resolveMock, sequenceIndex } from '../shared/engine'
import type { MockDefinition, MockEndpoint, ResponseSequence } from '../shared/types'
import { validateDefinition } from '../shared/validate'

vi.mock('cloudflare:workers', () => ({ DurableObject: class { constructor(public ctx: unknown, public env: unknown) {} } }))
vi.stubGlobal('WebSocketRequestResponsePair', class {})

// The Worker is type-checked by its own tsconfig; these paths keep its global types out of this one.
const mockModule: string = '../worker/mock'
const logModule: string = '../worker/mocklog'
const { mockApi, serveMock } = await import(/* @vite-ignore */ mockModule)
const { MockLog } = await import(/* @vite-ignore */ logModule)

const ID = 'abcdefghij'
const TOKEN = 'edit-token-for-this-test-only'
const down = newResponse({ id: 'down', name: 'Down', status: 503, body: '{"n":"{{params.id}}"}' })
const ok = newResponse({ id: 'ok', name: 'OK', status: 200, body: '{}' })
const definition = (sequence?: ResponseSequence, partial: Partial<MockEndpoint> = {}): MockDefinition => ({
  name: 'Test',
  source: 'manual',
  cors: DEFAULT_CORS,
  endpoints: [newEndpoint({ id: 'job', path: '/jobs/:id', responses: [ok, down], ...(sequence ? { sequence } : {}), ...partial })],
})
const retry: ResponseSequence = { steps: ['down', 'down', 'ok'], mode: 'hold' }

/** The real MockLog on an in-memory SQLite database. */
function makeLog() {
  const db = new DatabaseSync(':memory:')
  const exec = (sql: string, ...args: (string | number)[]) => {
    const rows = db.prepare(sql).all(...args)
    return { one: () => rows[0], toArray: () => rows }
  }
  const storage = { sql: { exec }, getAlarm: async () => null, setAlarm: async () => {} }
  return new MockLog({ storage, setWebSocketAutoResponse() {}, getWebSockets: () => [] }, {})
}

let log: ReturnType<typeof makeLog>
let kv: Map<string, string>
let env: Record<string, unknown>
let counted: ReturnType<typeof vi.spyOn>
let reset: ReturnType<typeof vi.spyOn>

async function store(def: MockDefinition) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(TOKEN))
  const tokenHash = Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('')
  kv.set(`mock:${ID}`, JSON.stringify({ ...def, id: ID, tokenHash, createdAt: 0, updatedAt: 0, expiresAt: 0 }))
}
beforeEach(() => {
  log = makeLog()
  counted = vi.spyOn(log, 'countSequenceCall')
  reset = vi.spyOn(log, 'resetSequences')
  kv = new Map()
  env = {
    MOCKS: { get: async (key: string) => JSON.parse(kv.get(key) ?? 'null'), put: async (key: string, value: string) => void kv.set(key, value) },
    MOCK_LOG: { idFromName: (name: string) => name, get: () => log },
    MOCK_LIMITER: { limit: async () => ({ success: true }) },
  }
})

async function call(query = '', headers: Record<string, string> = {}): Promise<Response> {
  const req = new Request(`https://m.test/x/${ID}/jobs/7${query}`, { headers })
  return serveMock({ req: { raw: req }, env, executionCtx: { waitUntil() {} } }, ID, '/jobs/7')
}
const manage = (method: string, path: string, token?: string, body?: unknown): Promise<Response> =>
  mockApi.request(`/${ID}${path}`, { method, headers: token ? { Authorization: `Bearer ${token}` } : {}, body: body === undefined ? undefined : JSON.stringify(body) }, env)

describe('sequence rules', () => {
  it('holds the last step or loops', () => {
    const steps = (mode: 'hold' | 'loop') => [1, 2, 3, 4, 5, 6, 7].map((n) => sequenceIndex({ steps: ['a', 'b', 'c'], mode }, n))
    expect(steps('hold')).toEqual([0, 1, 2, 2, 2, 2, 2])
    expect(steps('loop')).toEqual([0, 1, 2, 0, 1, 2, 0])
  })

  it('validates steps and leaves mocks without a sequence unchanged', () => {
    expect(validateDefinition(definition()).endpoints[0]).not.toHaveProperty('sequence')
    expect(validateDefinition(definition({ steps: [], mode: 'loop' })).endpoints[0]).not.toHaveProperty('sequence')
    expect(validateDefinition(definition(retry)).endpoints[0]!.sequence).toEqual(retry)
    expect(() => validateDefinition(definition({ steps: ['nope'], mode: 'hold' }))).toThrow(/step 1 uses a response that does not exist/)
    expect(() => validateDefinition(definition({ steps: Array(21).fill('ok'), mode: 'hold' }))).toThrow(/at most 20 steps/)
  })

  it('gives mocks without a sequence the same result shape as before', () => {
    const req = { method: 'GET', path: '/jobs/7', query: new URLSearchParams(), headers: new Headers(), bodyText: '' }
    expect(Object.keys(resolveMock(definition(), req))).toEqual(['status', 'headers', 'body', 'delayMs', 'endpointId', 'responseName', 'injected'])
  })
})

describe('sequences in the Worker', () => {
  it('answers in order, then holds', async () => {
    await store(definition(retry))
    const responses = [await call(), await call(), await call(), await call()]
    expect(responses.map((r) => r.status)).toEqual([503, 503, 200, 200])
    expect(responses.map((r) => r.headers.get('X-Mock-Sequence-Step'))).toEqual(['1/3', '2/3', '3/3', '3/3'])
    expect(await responses[0]!.text()).toBe('{"n":"7"}')
  })

  it('gives parallel calls different steps', async () => {
    await store(definition({ steps: ['down', 'down', 'ok'], mode: 'loop' }))
    const responses = await Promise.all(Array.from({ length: 9 }, () => call()))
    expect(responses.filter((r) => r.status === 503)).toHaveLength(6)
    expect(responses.filter((r) => r.status === 200)).toHaveLength(3)
  })

  it('never counts calls for endpoints without a sequence', async () => {
    await store(definition())
    const res = await call()
    expect(res.status).toBe(200)
    expect(res.headers.has('X-Mock-Sequence-Step')).toBe(false)
    expect(counted).not.toHaveBeenCalled()
  })

  it('does not use up a step for overrides, injected errors or rejected requests', async () => {
    await store(definition(retry))
    expect((await call('?__status=200')).status).toBe(200)
    expect((await call('?__status=418')).status).toBe(418)
    expect((await call('?__response=ok')).status).toBe(200)
    expect((await call('', { 'X-Mock-Status': '200' })).status).toBe(200)
    expect((await call('', { 'X-Mock-Response': 'OK' })).status).toBe(200)
    await store(definition(retry, { error: { rate: 100, status: 500, body: '' } }))
    expect((await call()).status).toBe(500)
    await store({ ...definition(retry, { contract: { parameters: [{ in: 'query', name: 'page' }] } }), strictValidation: true })
    expect((await call()).status).toBe(400)
    expect(counted).not.toHaveBeenCalled()
    await store(definition(retry))
    expect((await call()).headers.get('X-Mock-Sequence-Step')).toBe('1/3')
  })

  it('answers with the default response if the counter is unavailable', async () => {
    await store(definition(retry))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    counted.mockRejectedValueOnce(new Error('down'))
    expect((await call()).status).toBe(200)
  })

  it('needs edit access to reset', async () => {
    await store(definition(retry))
    await call()
    await call()
    expect((await manage('DELETE', '/sequences/job')).status).toBe(401)
    expect((await manage('DELETE', '/sequences/job', 'some-other-token-of-full-length')).status).toBe(401)
    expect(reset).not.toHaveBeenCalled()
    expect((await manage('DELETE', '/sequences/job', TOKEN)).status).toBe(200)
    expect((await call()).headers.get('X-Mock-Sequence-Step')).toBe('1/3')
  })

  it('starts again after the sequence is changed, but not after other edits', async () => {
    await store(definition(retry))
    await call()
    expect((await manage('PUT', '', TOKEN, { ...definition(retry), name: 'Renamed' })).status).toBe(200)
    expect(reset).not.toHaveBeenCalled()
    expect((await manage('PUT', '', TOKEN, definition({ ...retry, mode: 'loop' }))).status).toBe(200)
    expect((await call()).headers.get('X-Mock-Sequence-Step')).toBe('1/3')
  })
})
