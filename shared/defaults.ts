// Factories for new mocks / endpoints / responses.

import type { CorsConfig, HookResponseConfig, MockEndpoint, MockResponse } from './types'

export function shortId(len = 8): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789'
  const bytes = crypto.getRandomValues(new Uint8Array(len))
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('')
}

export const DEFAULT_CORS: CorsConfig = {
  enabled: true,
  origins: '*',
  allowHeaders: '*',
  credentials: false,
  maxAge: 600,
}

export function newResponse(partial: Partial<MockResponse> = {}): MockResponse {
  return {
    id: shortId(),
    name: partial.status && partial.status !== 200 ? String(partial.status) : 'OK',
    status: 200,
    contentType: 'application/json',
    headers: [],
    body: '{}',
    ...partial,
  }
}

export function newEndpoint(partial: Partial<MockEndpoint> = {}): MockEndpoint {
  return {
    id: shortId(),
    method: 'GET',
    path: '/',
    description: '',
    responses: [newResponse()],
    delay: { mode: 'none', ms: 300, min: 100, max: 800 },
    error: { rate: 0, status: 500, body: '' },
    ...partial,
  }
}

/** The endpoints a manual mock starts with. */
export function starterEndpoints(): MockEndpoint[] {
  return [
    newEndpoint({
      method: 'GET',
      path: '/users',
      description: 'List users',
      responses: [
        newResponse({
          body: JSON.stringify(
            [
              { id: 1, name: 'Ada Lovelace', email: 'ada@example.com' },
              { id: 2, name: 'Alan Turing', email: 'alan@example.com' },
            ],
            null,
            2,
          ),
        }),
      ],
    }),
    newEndpoint({
      method: 'GET',
      path: '/users/:id',
      description: 'One user; try ?__status=404',
      responses: [
        newResponse({
          body: '{\n  "id": "{{params.id}}",\n  "name": "User {{params.id}}",\n  "requestId": "{{uuid}}",\n  "fetchedAt": "{{now}}"\n}',
        }),
        newResponse({ name: 'Not found', status: 404, body: '{\n  "error": "User {{params.id}} not found"\n}' }),
      ],
    }),
    newEndpoint({
      method: 'POST',
      path: '/users',
      description: 'Create a user (echoes the body)',
      responses: [newResponse({ name: 'Created', status: 201, body: '{\n  "id": {{randomInt 100 999}},\n  "name": "{{body.name || Anonymous}}",\n  "createdAt": "{{now}}"\n}' })],
      delay: { mode: 'random', ms: 300, min: 200, max: 900 },
      error: { rate: 10, status: 503, body: '' },
    }),
  ]
}

export const DEFAULT_HOOK_RESPONSE: HookResponseConfig = {
  status: 200,
  contentType: 'application/json',
  headers: [],
  body: '{"ok":true}',
  delayMs: 0,
}
