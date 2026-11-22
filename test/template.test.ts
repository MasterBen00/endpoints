import { describe, expect, it } from 'vitest'
import { renderTemplate, type TemplateContext } from '../shared/template'

const ctx: TemplateContext = {
  method: 'POST',
  path: '/users/42',
  params: { id: '42' },
  query: { q: 'say "hi"', page: '2' },
  headers: { 'user-agent': 'curl/8', 'x-trace': 'abc' },
  body: { user: { name: 'Ada', tags: ['a', 'b'] } },
  now: new Date('2026-01-02T03:04:05.000Z'),
  random: () => 0.5,
}

describe('renderTemplate', () => {
  it('substitutes params, query, headers and nested body fields', () => {
    expect(renderTemplate('{{params.id}} {{query.page}} {{headers.User-Agent}} {{body.user.name}} {{body.user.tags.1}}', ctx)).toBe(
      '42 2 curl/8 Ada b',
    )
  })

  it('has now, timestamp, uuid, randomInt, method and path helpers', () => {
    expect(renderTemplate('{{now}}|{{timestamp}}|{{method}}|{{path}}', ctx)).toBe('2026-01-02T03:04:05.000Z|1767323045000|POST|/users/42')
    expect(renderTemplate('{{uuid}}', ctx)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(renderTemplate('{{randomInt 1 10}}', ctx)).toBe('6')
  })

  it('escapes strings for JSON bodies but keeps objects as JSON', () => {
    const out = renderTemplate('{"q":"{{query.q}}","user":{{body.user}}}', ctx, { json: true })
    expect(JSON.parse(out)).toEqual({ q: 'say "hi"', user: { name: 'Ada', tags: ['a', 'b'] } })
  })

  it('uses || fallbacks and blanks missing values', () => {
    expect(renderTemplate('{{query.limit || 10}}/{{query.missing}}/{{params.x || "none"}}', ctx)).toBe('10//none')
  })

  it('leaves unknown helpers untouched and tolerates spaces', () => {
    expect(renderTemplate('{{ nope }} {{  params.id  }}', ctx)).toBe('{{ nope }} 42')
  })
})
