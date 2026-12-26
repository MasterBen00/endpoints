# Endpoints: API Mock Server + Webhook Inspector

Two small developer tools in one Cloudflare Worker:

- **API Mock Server** (`mock.baniamin.com`): paste an OpenAPI 3.x / Swagger 2.0 spec (YAML or JSON) or define endpoints by hand, and get a live mock API at `https://mock.baniamin.com/x/<id>/…`. It supports per-endpoint delays, error injection, alternate responses, `{{templating}}`, CORS and a live request log.
- **Webhook Inspector** (`hook.baniamin.com`): one click gives you `https://hook.baniamin.com/h/<id>`. Every request sent to it (any method, any sub-path) appears in the browser live. You can inspect it, replay it to another URL, copy it as curl, verify its HMAC signature, and choose the response the endpoint sends back.

There are no accounts. Whoever has the secret link can edit a mock or view an inspector, the same model as Present Me's presenter link. The link's secret sits in the URL fragment (`#edit=…` / `#key=…`), so it never appears in server logs or `Referer` headers. The browser also remembers your mocks and inspectors locally.

These tools are linked from [DevTools](https://tools.baniamin.com). They live in their own project because they need a server, and DevTools is deliberately browser-only.

## Features

### Mock server
- **OpenAPI import**: OAS 3.0/3.1 and Swagger 2.0, as YAML or JSON. The spec is parsed in the browser, and you preview the endpoints before creating the mock. Response bodies come from, in order: media-type `example`, named `examples`, schema `example` / `default` / `enum`, and otherwise realistic fake data generated from the schema. Generation follows `$ref`, `allOf`, `oneOf` and `anyOf`, chooses values by `format` and property name (email, uuid, date-time, price, city…) and stops at recursive structures. It is deterministic, so the same spec always gives the same mock. Every documented status becomes an alternate response, and `default` becomes a 500.
- **Manual endpoints**: method (or `ANY`), an Express-style path (`/users/:id`, `/files/*`), status, content type, headers and body.
- **Per endpoint**:
  - **delay**: none, fixed, or a random range, up to 10 s.
  - **error injection**: X% of calls return a status you choose.
  - **alternate responses**: pick one with `?__status=404`, `?__response=<name>`, or the headers `X-Mock-Status` / `X-Mock-Response`. `?__delay=ms` overrides the delay for one call.
- **Templating** in response bodies and header values: `{{params.id}}`, `{{query.page || 1}}`, `{{headers.user-agent}}`, `{{body.user.name}}`, `{{method}}`, `{{path}}`, `{{uuid}}`, `{{now}}`, `{{timestamp}}`, `{{randomInt 1 100}}`. In JSON bodies, substituted strings are JSON-escaped, so a quote in a query parameter can't break the document.
- **CORS** is on by default and configurable: origins, allowed headers, credentials and max-age. OPTIONS preflight is answered automatically.
- **Request log**: the last 100 calls, streamed live over a WebSocket.
- **Imported request validation**: checks required query, path, header and cookie fields plus body presence, media type, JSON syntax, and common JSON shapes. Mismatches appear in the request log while the mock still returns its normal response. Turn on **Strict request validation** in Settings to return 400 for mismatches or 413 when a JSON body exceeds the 256 KB validation limit. The checks cover basic types, required properties, arrays and `allOf`, including local references. They cover a subset of OpenAPI and apply to newly imported contracts.
- **Response sequences**: an endpoint can answer with its responses in order, for example 503, 503, 200, then repeat the last one or loop. Each answer has an `X-Mock-Sequence-Step` header. Explicit `?__status`, `?__response`, `X-Mock-Status` and `X-Mock-Response` overrides, injected errors and requests rejected by strict validation do not use up a step. **Reset** in the editor, or saving a changed sequence, starts again from step 1.
- **Try it** panel in the editor, with a copyable curl command.

### Webhook inspector
- Live feed over a hibernating WebSocket, with no refresh or polling. It shows method, path, query, headers, body, size, source IP, country and city (from `request.cf`) and the time.
- Body views: pretty JSON, form fields (urlencoded and multipart), raw text, and a hex dump for binary.
- **Replay** a request (method, headers, body) to another URL. The Worker sends it, with private targets blocked, and the UI shows the response.
- **Copy as curl**. Binary bodies are piped through `base64 -d`.
- **Custom response**: status, content type, headers, body and delay, with presets (204, 500, 429 + Retry-After…).
- **Search and filter** by method or by text across the path, headers and inlined text bodies. The search notes when separate large bodies, binary content or truncation leave coverage incomplete. **Clear history**, **delete inspector**.
- **Compare** two captured requests: method, path, query, headers and JSON body fields that were added, removed or changed. You can hide fields that usually differ, such as timestamps, ids and signatures. It runs in the browser.
- **Redact & export** creates a JSON fixture from the selected request in the browser. Review the preview, add field names to redact, and choose which parts to include. Common credential fields are redacted by default. The export omits the source address, capture identifiers, and unsupported or truncated bodies.
- **HMAC signature check** for Stripe, GitHub, Slack, Shopify and custom headers. It runs with WebCrypto in the browser, so the secret never leaves it.

## Architecture

```
                ┌──────────────── one Cloudflare Worker ("endpoints") ───────────────┐
mock.baniamin.com ─┐                                                                   │
hook.baniamin.com ─┼─► /x/<mockId>/…   serveMock ── KV "MOCKS" (definition, 30-day TTL)
*.workers.dev     ─┤                              └─ DO MockLog  (last 100 calls + WS)
localhost:5173    ─┤   /h/<hookId>/…   captureHook ─ DO Inspector (history + WS + alarm)
                   ├─► /api/…          Hono JSON API (create / edit / log / replay / live)
                   └─► everything else static assets: the Vue SPA (SPA fallback)
```

- **Frontend**: Vue 3 + Vite + TypeScript + Tailwind CSS v4 (`src/`). One SPA serves both hosts. On `mock.*` the root is the mock tool, and on `hook.*` it is the inspector. On any other host (localhost, workers.dev) the root is a small landing page, and the tools are at `/mock` and `/hook`. Links between the tools switch hostnames when running on the product domains.
- **Worker**: Hono (`worker/`). `assets.run_worker_first` sends `/api/*`, `/x/*` and `/h/*` to the Worker; every other path is served as a static asset.
- **Shared logic** (`shared/`): path matching, templating, the mock engine, OpenAPI → endpoints, validation, curl and HMAC. All of it is pure TypeScript and unit-tested.
- **Storage**:
  - **Workers KV** (`MOCKS`) holds mock definitions as `mock:<id>` with `expirationTtl` = 30 days, reset on every save. Only creating and editing write to KV, so mock calls are reads only.
  - **Durable Object `MockLog`**, one per mock, keeps the last 100 calls in SQLite and pushes new ones to open editors. It also counts calls to endpoints that have a response sequence, with one atomic SQL update per call. An alarm deletes it about 31 days after the last call.
  - **Durable Object `Inspector`**, one per inspector, stores captured requests (bodies as BLOBs), the custom response and the key hash. A hibernating WebSocket streams new requests to the browser. An alarm wipes the inspector after 7 days with no request, no visit and no open tab.
- **Auth**: secrets are 32 random bytes, base64url-encoded. Only their SHA-256 is stored. The API takes them as `Authorization: Bearer …`. For WebSockets, where browsers can't set headers, the secret is sent as a subprotocol (`token.<secret>`).
- **Rate limits**: Workers Rate Limiting bindings, which are available on the Free plan:
  - creating mocks or inspectors: 10/min per IP
  - mock calls: 120/min per mock
  - webhook captures: 120/min per inspector
  - replays: 20/min per inspector

## Limits

| | |
|---|---|
| OpenAPI spec (parsed in the browser) | 2 MB |
| Mock definition (stored) | 768 KB |
| Endpoints per mock | 100 |
| Responses per endpoint | 10 |
| Steps per response sequence | 20 |
| Response body template | 64 KB |
| Headers per response | 30 |
| Delay | 10 s |
| Mock lifetime | 30 days after the last save |
| Mock request log | last 100 calls (request bodies cut at 8 KB) |
| Webhook body | 1 MB (larger bodies are truncated and marked) |
| Inspector history | last 200 requests, 5 MB of bodies in total |
| Inspector lifetime | deleted after 7 days without activity |
| Replay | 15 s timeout, response shown up to 256 KB, redirects not followed |

## Security model

Mock and webhook responses are untrusted user content served from our own domains, so:

- They are only ever served as **API responses**. Every user-defined response carries `Content-Security-Policy: sandbox; default-src 'none'`, `X-Content-Type-Options: nosniff`, `X-Robots-Tag: noindex`, `Referrer-Policy: no-referrer` and `Cache-Control: no-store`. A body set to `text/html` with `<script>` therefore can't run in the app's origin.
- Users can't set `Set-Cookie` (it could plant cookies on `.baniamin.com`), CSP, `X-Content-Type-Options`, HSTS, `Clear-Site-Data`, `Content-Encoding` or hop-by-hop headers. Header values are stripped of CR and LF.
- The app UI renders all captured and mocked content as text through Vue's escaping. There is no `v-html`; JSON highlighting uses token spans. The SPA has a strict CSP (`script-src 'self'`, `frame-ancestors 'none'`), set in `public/_headers`.
- **Replay SSRF guard** (`worker/lib/ssrf.ts`): only `http(s)`, no credentials in the URL, ports 80/443/8080/8443 only, and these targets are blocked:
  - `localhost`, `*.local`, `*.internal` and similar names, and single-label hosts
  - private, loopback, link-local, CGNAT and metadata IPv4 ranges
  - ULA and link-local IPv6, including IPv4-mapped forms
  - numeric and hex IPv4 tricks such as `http://2130706433`

  Redirects are not followed. The `global_fetch_strictly_public` compatibility flag makes outbound fetches go over the public internet. `ALLOW_PRIVATE_REPLAY=true` is set only in `.dev.vars`, so local replay works during development.
- Secrets live in the URL fragment and in localStorage on the tool's own origin. User content on that origin is sandboxed and can't read them.
- Inspector contents are visible only with the private key. Knowing the webhook URL is not enough.

## Local development

Requires Node 20+ and npm.

```bash
npm install
cp .dev.vars.example .dev.vars   # allows replay to localhost while developing
npm run dev                      # Vite + the Worker (workerd) together on http://localhost:5173
```

- App: http://localhost:5173 (landing), http://localhost:5173/mock, http://localhost:5173/hook
- KV, Durable Objects and rate limits are simulated locally and kept in `.wrangler/state`.
- To see the per-host behaviour, open http://mock.localhost:5173 or http://hook.localhost:5173 (browsers resolve `*.localhost` to your machine).

Other scripts:

```bash
npm test             # unit tests (vitest): OpenAPI generation, matching, templating, engine, SSRF, curl, HMAC
npm run typecheck    # vue-tsc -b over app, worker, tests and config
npm run build        # typecheck + production build (dist/client = SPA, dist/endpoints = Worker)
npm run cf-typegen   # regenerate worker-configuration.d.ts after changing wrangler.jsonc
```

## Deploying to Cloudflare (step by step)

Everything runs as **one Worker named `endpoints`** and works on the **Workers Free plan**.

### Option A: from your machine

1. `npx wrangler login`
2. **KV namespace.** `wrangler.jsonc` lists `MOCKS` without an `id`, so `wrangler deploy` creates the namespace on the first deploy. To create it yourself instead:
   ```bash
   npx wrangler kv namespace create MOCKS
   ```
   Then paste the printed id into `wrangler.jsonc` → `kv_namespaces[0].id`.
3. **Durable Objects.** Nothing to create by hand. The `migrations` block (`tag: "v1"`, `new_sqlite_classes: ["Inspector", "MockLog"]`) runs on the first deploy. SQLite-backed classes are the kind the Free plan allows. If you add DO classes later, add a new migration tag rather than editing `v1`.
4. Deploy:
   ```bash
   npm run deploy        # = npm run build && wrangler deploy
   ```
5. **Custom domains.** In the dashboard go to **Workers & Pages → endpoints → Settings → Domains & Routes → Add → Custom domain**, and add `mock.baniamin.com` and then `hook.baniamin.com`. The `baniamin.com` zone must be on the same Cloudflare account; DNS records and certificates are created for you. Alternatively, uncomment the `routes` block at the bottom of `wrangler.jsonc` and deploy again.
6. Open https://mock.baniamin.com and https://hook.baniamin.com.

### Option B: Git-connected build (Workers Builds)

In **Workers & Pages → Create → Import a repository**, choose this repo, then set:

| Setting | Value |
|---|---|
| Build command | `npm run build` |
| Deploy command | `npx wrangler deploy` |
| Root directory | `/` |
| Node version (env var `NODE_VERSION`) | `22` (or 20+) |

`wrangler.jsonc` also has `"build": { "command": "npm run build:only" }`. That means a plain `npx wrangler deploy` builds the SPA first, even if the dashboard build command is left empty, which is what broke a sibling project's first deploy. This was verified from a clean checkout with `npx wrangler deploy --dry-run`.

Then add the two custom domains as in step 5.

### Free plan notes
- **Workers**: 100,000 requests/day. Every mock call, webhook capture and API call counts; static assets do not.
- **Durable Objects (SQLite)**: free tier included, with limits on requests and rows written per day. Each mock call writes one log row (plus one counter row if the endpoint has a response sequence), and each webhook writes one request row. WebSockets use the hibernation API, so idle tabs cost nothing.
- **KV**: 100,000 reads and 1,000 writes per day. Only creating or saving a mock writes, which caps edits at about 1,000 per day. KV is eventually consistent, so an edit can take up to about 60 s to reach other Cloudflare locations.
- **Rate Limiting** bindings are available on Free. Limits are per Cloudflare location and approximate.
- Delays use `setTimeout` (wall time, not CPU time), so a 10 s delay does not use up CPU limits.
- If you see Bot Fight Mode or WAF challenges on webhook deliveries, add a WAF skip rule for `hook.baniamin.com/h/*` (and `mock.baniamin.com/x/*`).

## Project layout

```
shared/     engine, matching, template, openapi, validate, curl, hmac, limits, types
worker/     index.ts (routes), mock.ts, hook.ts, mocklog.ts (DO), inspector.ts (DO), lib/ (ssrf, util)
src/        Vue app: pages/mock, pages/hook, components, lib (api, host, live, saved)
test/       vitest unit tests
public/     favicon, _headers (CSP), theme-init.js, robots.txt
```

---

Made by [Baniamin Shams](https://baniamin.com) · more tools at [tools.baniamin.com](https://tools.baniamin.com)

## Licence

The code is open source under the [MIT licence](LICENSE).
