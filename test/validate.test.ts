import { describe, expect, it } from 'vitest'
import { validateDefinition, validateHookResponse } from '../shared/validate'

describe('status codes', () => {
  it('clamps 1xx to 200, since a Worker cannot send informational responses', () => {
    const def = validateDefinition({ endpoints: [{ path: '/a', responses: [{ status: 102 }], error: { status: 100 } }] })
    expect(def.endpoints[0]!.responses[0]!.status).toBe(200)
    expect(def.endpoints[0]!.error.status).toBe(200)
    expect(validateHookResponse({ status: 101 }).status).toBe(200)
  })
  it('keeps normal statuses', () => {
    expect(validateHookResponse({ status: 418 }).status).toBe(418)
    expect(validateHookResponse({ status: 204 }).status).toBe(204)
  })
})
