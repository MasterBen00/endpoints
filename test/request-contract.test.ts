import { describe, expect, it } from 'vitest'
import { generateFromSpec } from '../shared/openapi'
import { resolveMock } from '../shared/engine'
import { validateDefinition } from '../shared/validate'
import { DEFAULT_CORS } from '../shared/defaults'

const op = {
  parameters: [{ name: 'q', in: 'query', required: false }, { name: 'X-Client', in: 'header', required: true }],
  requestBody: { $ref: '#/components/requestBodies/Create' },
  responses: { 201: { description: 'Created' } },
}
const spec = {
  openapi: '3.1.0',
  paths: { '/items/{id}': {
    parameters: [{ name: 'q', in: 'query', required: true }, { name: 'id', in: 'path', required: true }],
    post: op,
  } },
  components: {
    requestBodies: { Create: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/Input' } } } } },
    schemas: { Input: { type: 'object', required: ['items'], properties: { items: { type: 'array', items: { allOf: [
      { type: 'object', required: ['name'] },
      { type: 'object', required: ['count', 'server'], properties: { count: { type: 'integer' }, server: { type: 'string', readOnly: true } } },
    ] } } } } },
  },
}
const definition = () => ({ name: 'Items', source: 'openapi' as const, cors: DEFAULT_CORS, endpoints: generateFromSpec(spec).endpoints })
const request = (bodyText: string, headers: Record<string, string> = {}, bodyTruncated = false) => ({
  method: 'POST', path: '/items/42', query: new URLSearchParams(), bodyText, bodyTruncated,
  headers: new Headers(headers),
})
describe('imported request contracts', () => {
  it('round-trips checks and observes mismatches without changing the configured response', () => {
    const mock = validateDefinition(definition())
    const result = resolveMock(mock, request('{"items":[{"count":1.5}]}', { 'content-type': 'application/json; charset=utf-8' }))
    expect(result.status).toBe(201)
    expect(result.validationIssues).toEqual(['Missing required header: X-Client', 'Missing required field: $.items[0].name', 'Expected integer at $.items[0].count'])
  })
  it('rejects missing, malformed and oversized bodies only in strict mode and permits valid requests', () => {
    const mock = validateDefinition({ ...definition(), strictValidation: true })
    const headers = { 'Content-Type': 'application/json', 'x-client': 'demo' }
    expect(resolveMock(mock, request('', headers)).status).toBe(400)
    expect(resolveMock(mock, request('{', headers)).validationIssues).toEqual(['Body is not valid JSON'])
    expect(resolveMock(mock, request('{"items":', headers, true)).status).toBe(413)
    expect(resolveMock(mock, request('{"items":[{"name":"widget","count":3}]}', headers)).status).toBe(201)
  })
  it('keeps existing mocks unchanged and tolerates an explicitly supported non-JSON alternative', () => {
    const old = validateDefinition({ ...definition(), strictValidation: true, endpoints: definition().endpoints.map(({ contract: _, ...ep }) => ep) })
    expect(resolveMock(old, request('not JSON')).status).toBe(201)
    const mixed = structuredClone(spec)
    Object.assign(mixed.components.requestBodies.Create.content, { 'text/plain': {} })
    const mock = validateDefinition({ ...definition(), strictValidation: true, endpoints: generateFromSpec(mixed).endpoints })
    expect(resolveMock(mock, request('fixture', { 'content-type': 'text/plain', 'x-client': 'demo' })).status).toBe(201)
    expect(resolveMock(mock, request('fixture', { 'content-type': 'application/xml', 'x-client': 'demo' })).status).toBe(400)
  })
  it('validates Swagger body parameters and preserves an optional body', () => {
    const swagger = {
      swagger: '2.0',
      consumes: ['application/vnd.sample+json'],
      paths: { '/items/{id}': { post: {
        parameters: [{ in: 'body', name: 'payload', schema: { type: 'object', required: ['name'] } }],
        responses: { 201: { description: 'Created' } },
      } } },
    }
    const mock = validateDefinition({ ...definition(), strictValidation: true, endpoints: generateFromSpec(swagger).endpoints })
    expect(resolveMock(mock, request('')).status).toBe(201)
    expect(resolveMock(mock, request('{}', { 'content-type': 'application/vnd.sample+json' })).validationIssues)
      .toEqual(['Missing required field: $.name'])
  })
})
