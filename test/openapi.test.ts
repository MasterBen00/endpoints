import { load } from 'js-yaml'
import { describe, expect, it } from 'vitest'
import { generateFromSpec, parseSpecText } from '../shared/openapi'
import { PETSTORE_OAS3, SWAGGER2 } from './fixtures'

describe('OpenAPI 3 → endpoints', () => {
  const result = generateFromSpec(parseSpecText(PETSTORE_OAS3, load))

  it('reads title, flavour and base path', () => {
    expect(result.title).toBe('Petstore')
    expect(result.flavor).toBe('openapi 3.0.3')
    expect(result.basePath).toBe('/v1')
  })

  it('creates one endpoint per operation with :params', () => {
    expect(result.endpoints.map((e) => `${e.method} ${e.path}`)).toEqual([
      'GET /v1/pets',
      'POST /v1/pets',
      'GET /v1/pets/:petId',
      'DELETE /v1/pets/:petId',
    ])
    expect(result.endpoints[0]!.description).toBe('List pets')
  })

  it('uses media-type examples when present', () => {
    const post = result.endpoints[1]!
    expect(post.responses[0]!.status).toBe(201)
    expect(JSON.parse(post.responses[0]!.body)).toEqual({ id: 7, name: 'Rex', tag: 'dog' })
    // "default" becomes a 500 alternative, generated from the schema with its example
    expect(post.responses[1]!.status).toBe(500)
    expect(JSON.parse(post.responses[1]!.body).message).toBe('Something broke')
  })

  it('uses named examples for alternate responses', () => {
    const get = result.endpoints[2]!
    expect(get.responses.map((r) => r.status)).toEqual([200, 404])
    expect(JSON.parse(get.responses[1]!.body)).toEqual({ code: 404, message: 'Pet not found' })
  })

  it('generates realistic data from schemas, resolving $refs and stopping recursion', () => {
    const list = JSON.parse(result.endpoints[0]!.responses[0]!.body)
    expect(Array.isArray(list)).toBe(true)
    expect(list).toHaveLength(2)
    const pet = list[0]
    expect(typeof pet.id).toBe('number')
    expect(typeof pet.name).toBe('string')
    expect(pet.tag).toBe('dog') // first enum value
    expect(pet.owner.email).toMatch(/@example\.com$/)
    expect(pet.createdAt).toMatch(/^\d{4}-\d\d-\d\dT/)
    // Pet → Owner → pets: [Pet] is recursive; the inner Pet becomes null
    expect(pet.owner.pets.every((p: unknown) => p === null)).toBe(true)
  })

  it('keeps response header examples', () => {
    expect(result.endpoints[0]!.responses[0]!.headers).toEqual([['X-Total-Count', '42']])
  })

  it('gives an empty body for responses without content', () => {
    const del = result.endpoints[3]!
    expect(del.responses[0]!.status).toBe(204)
    expect(del.responses[0]!.body).toBe('')
  })

  it('is deterministic', () => {
    const again = generateFromSpec(parseSpecText(PETSTORE_OAS3, load))
    expect(again.endpoints.map((e) => e.responses[0]!.body)).toEqual(result.endpoints.map((e) => e.responses[0]!.body))
  })

  it('can skip the server base path', () => {
    const r = generateFromSpec(parseSpecText(PETSTORE_OAS3, load), { includeBasePath: false })
    expect(r.endpoints[0]!.path).toBe('/pets')
  })
})

describe('Swagger 2 → endpoints', () => {
  const result = generateFromSpec(SWAGGER2)

  it('uses basePath, definitions and examples', () => {
    expect(result.flavor).toBe('swagger 2.0')
    const ep = result.endpoints[0]!
    expect(`${ep.method} ${ep.path}`).toBe('GET /api/users/:id')
    expect(ep.description).toBe('getUser')
    const user = JSON.parse(ep.responses[0]!.body)
    expect(user.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4/)
    expect(user.email).toMatch(/@example\.com$/)
    expect(user.age).toBeGreaterThanOrEqual(18)
    expect(user.age).toBeLessThanOrEqual(30)
    expect(typeof user.active).toBe('boolean')
    expect(JSON.parse(ep.responses[1]!.body)).toEqual({ error: 'nope' })
  })
})

describe('spec parsing errors', () => {
  it('rejects non-OpenAPI documents', () => {
    expect(() => generateFromSpec({ hello: 'world' })).toThrow(/OpenAPI 3/)
    expect(() => parseSpecText('', load)).toThrow(/Paste/)
    expect(() => parseSpecText('{ bad json', load)).toThrow(/Invalid JSON/)
    expect(() => parseSpecText('a: [unclosed', load)).toThrow(/Invalid YAML/)
  })

  it('caps the number of endpoints', () => {
    const paths: Record<string, unknown> = {}
    for (let i = 0; i < 120; i++) paths[`/r${i}`] = { get: { responses: { 200: { description: 'ok' } } } }
    const r = generateFromSpec({ openapi: '3.1.0', info: { title: 'Big' }, paths })
    expect(r.endpoints).toHaveLength(100)
    expect(r.warnings[0]).toMatch(/first 100/)
  })
})
