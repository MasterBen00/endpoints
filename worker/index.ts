// Entry point. One Worker serves both tools:
//   /x/<mockId>/...   mock API calls           (mock.baniamin.com)
//   /h/<hookId>/...   captured webhooks        (hook.baniamin.com)
//   /api/...          JSON API for the Vue app
// Everything else is the SPA (static assets); the app picks Mock or Hook by hostname.

import { Hono } from 'hono'
import { captureHook, hookApi } from './hook'
import { mockApi, serveMock } from './mock'

export { Inspector } from './inspector'
export { MockLog } from './mocklog'

const app = new Hono<{ Bindings: Env }>()

app.use('/api/*', async (c, next) => {
  await next()
  c.header('Cache-Control', 'no-store')
  c.header('X-Content-Type-Options', 'nosniff')
  c.header('X-Robots-Tag', 'noindex')
})

app.route('/api/mocks', mockApi)
app.route('/api/hooks', hookApi)
app.get('/api/health', (c) => c.json({ ok: true }))
app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404))

/** Splits "/x/<id>/rest" into the id and "/rest". */
function split(pathname: string, prefix: string): { id: string; sub: string } {
  const rest = pathname.slice(prefix.length)
  const slash = rest.indexOf('/')
  return slash === -1 ? { id: rest, sub: '/' } : { id: rest.slice(0, slash), sub: rest.slice(slash) || '/' }
}

app.all('/x/*', (c) => {
  const { id, sub } = split(new URL(c.req.url).pathname, '/x/')
  return serveMock(c, id, sub)
})

app.all('/h/*', (c) => {
  const { id, sub } = split(new URL(c.req.url).pathname, '/h/')
  return captureHook(c, id, sub)
})

app.notFound((c) => c.json({ error: 'Not found' }, 404))

export default app
