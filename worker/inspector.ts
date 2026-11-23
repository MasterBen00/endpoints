// One Durable Object per webhook inspector: request history in SQLite, the custom
// response, and a hibernating WebSocket that streams new requests to the browser.

import { DurableObject } from 'cloudflare:workers'
import { DEFAULT_HOOK_RESPONSE } from '../shared/defaults'
import { DAY_MS, LIMITS } from '../shared/limits'
import type { CapturedRequest, Header, HookResponseConfig, HookSnapshot, LiveMessage } from '../shared/types'
import { randomId, safeEqual, sha256Hex, toBase64 } from './lib/util'

export interface CaptureInput {
  method: string
  path: string
  query: string
  headers: Header[]
  body: Uint8Array
  bodyTruncated: boolean
  size: number
  ip: string | null
  country: string | null
  city: string | null
  colo: string | null
}

export type Result<T> = { ok: true; data: T } | { ok: false; status: 401 | 404 }

type Meta = Omit<CapturedRequest, 'seq' | 'body'>

const IDLE_MS = LIMITS.hookIdleDays * DAY_MS
/** Only move the expiry alarm when it shifted by more than this (saves storage writes). */
const ACTIVITY_GRANULARITY = 60 * 60 * 1000

export class Inspector extends DurableObject<Env> {
  private sql: SqlStorage

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.sql = ctx.storage.sql
    this.createTables()
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
  }

  /** Also run after deleteAll(), which drops the tables while this instance stays alive. */
  private createTables(): void {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS reqs (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL UNIQUE,
        meta TEXT NOT NULL,
        body BLOB,
        stored INTEGER NOT NULL
      );
    `)
  }

  // ---- meta helpers --------------------------------------------------------------

  private get(k: string): string | null {
    const rows = this.sql.exec<{ v: string }>('SELECT v FROM meta WHERE k = ?', k).toArray()
    return rows[0]?.v ?? null
  }

  private set(k: string, v: string): void {
    this.sql.exec('INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', k, v)
  }

  private exists(): boolean {
    return this.get('keyHash') !== null
  }

  private async authorize(token: string | null): Promise<401 | 404 | null> {
    const hash = this.get('keyHash')
    if (!hash) return 404
    if (!token || !safeEqual(await sha256Hex(token), hash)) return 401
    return null
  }

  private response(): HookResponseConfig {
    const raw = this.get('response')
    return raw ? (JSON.parse(raw) as HookResponseConfig) : DEFAULT_HOOK_RESPONSE
  }

  private async touch(): Promise<void> {
    const now = Date.now()
    const last = Number(this.get('lastActivity') ?? 0)
    if (now - last < ACTIVITY_GRANULARITY) return
    this.set('lastActivity', String(now))
    await this.ctx.storage.setAlarm(now + IDLE_MS)
  }

  private rowToRequest(r: { seq: number; meta: string; body: ArrayBuffer | null }, inlineLimit: number): CapturedRequest {
    const meta = JSON.parse(r.meta) as Meta
    const bytes = r.body ? new Uint8Array(r.body) : new Uint8Array(0)
    return { ...meta, seq: r.seq, body: bytes.length <= inlineLimit ? toBase64(bytes) : null }
  }

  // ---- RPC -------------------------------------------------------------------------

  async init(keyHash: string): Promise<boolean> {
    if (this.exists()) return false
    const now = Date.now()
    this.set('keyHash', keyHash)
    this.set('createdAt', String(now))
    this.set('lastActivity', String(now))
    await this.ctx.storage.setAlarm(now + IDLE_MS)
    return true
  }

  /** Stores an incoming webhook and returns the configured reply (null = no such inspector). */
  async capture(input: CaptureInput): Promise<{ id: string; response: HookResponseConfig } | null> {
    if (!this.exists()) return null
    const id = randomId(12)
    const meta: Meta = {
      id,
      ts: Date.now(),
      method: input.method,
      path: input.path,
      query: input.query,
      headers: input.headers,
      contentType: input.headers.find(([k]) => k.toLowerCase() === 'content-type')?.[1] ?? '',
      size: input.size,
      bodyTruncated: input.bodyTruncated,
      ip: input.ip,
      country: input.country,
      city: input.city,
      colo: input.colo,
    }
    const row = this.sql
      .exec<{ seq: number }>(
        'INSERT INTO reqs (id, meta, body, stored) VALUES (?, ?, ?, ?) RETURNING seq',
        id,
        JSON.stringify(meta),
        input.body.length ? input.body : null,
        input.body.length,
      )
      .one()
    this.evict()
    await this.touch()
    const body = input.body.length <= LIMITS.hookInlineBodyBytes ? toBase64(input.body) : null
    this.broadcast({ type: 'request', request: { ...meta, seq: row.seq, body } })
    return { id, response: this.response() }
  }

  /** Drops the oldest requests beyond the count / byte budget (always keeps the newest). */
  private evict(): void {
    this.sql.exec(
      'DELETE FROM reqs WHERE seq NOT IN (SELECT seq FROM reqs ORDER BY seq DESC LIMIT ?)',
      LIMITS.hookRequests,
    )
    let total = this.sql.exec<{ t: number | null }>('SELECT SUM(stored) AS t FROM reqs').one().t ?? 0
    while (total > LIMITS.hookStoredBytes) {
      const oldest = this.sql.exec<{ seq: number; stored: number }>('SELECT seq, stored FROM reqs ORDER BY seq ASC LIMIT 2').toArray()
      if (oldest.length < 2) break
      this.sql.exec('DELETE FROM reqs WHERE seq = ?', oldest[0]!.seq)
      total -= oldest[0]!.stored
    }
  }

  async snapshot(token: string | null): Promise<Result<HookSnapshot>> {
    const denied = await this.authorize(token)
    if (denied) return { ok: false, status: denied }
    await this.touch()
    const rows = this.sql
      .exec<{ seq: number; meta: string; body: ArrayBuffer | null }>('SELECT seq, meta, body FROM reqs ORDER BY seq DESC')
      .toArray()
    const lastActivity = Number(this.get('lastActivity'))
    return {
      ok: true,
      data: {
        id: '',
        createdAt: Number(this.get('createdAt')),
        lastActivity,
        expiresAt: lastActivity + IDLE_MS,
        response: this.response(),
        // Keep the snapshot small: big bodies are fetched one by one.
        requests: rows.map((r) => this.rowToRequest(r, 16 * 1024)),
      },
    }
  }

  async getRequest(token: string | null, id: string): Promise<Result<CapturedRequest>> {
    const denied = await this.authorize(token)
    if (denied) return { ok: false, status: denied }
    const rows = this.sql
      .exec<{ seq: number; meta: string; body: ArrayBuffer | null }>('SELECT seq, meta, body FROM reqs WHERE id = ?', id)
      .toArray()
    if (!rows[0]) return { ok: false, status: 404 }
    return { ok: true, data: this.rowToRequest(rows[0], Infinity) }
  }

  async setResponse(token: string | null, cfg: HookResponseConfig): Promise<Result<HookResponseConfig>> {
    const denied = await this.authorize(token)
    if (denied) return { ok: false, status: denied }
    this.set('response', JSON.stringify(cfg))
    this.broadcast({ type: 'response', response: cfg })
    return { ok: true, data: cfg }
  }

  async clear(token: string | null): Promise<Result<true>> {
    const denied = await this.authorize(token)
    if (denied) return { ok: false, status: denied }
    this.sql.exec('DELETE FROM reqs')
    this.broadcast({ type: 'cleared' })
    return { ok: true, data: true }
  }

  async destroy(token: string | null): Promise<Result<true>> {
    const denied = await this.authorize(token)
    if (denied) return { ok: false, status: denied }
    await this.wipe()
    return { ok: true, data: true }
  }

  private async wipe(): Promise<void> {
    for (const ws of this.ctx.getWebSockets()) ws.close(4404, 'Inspector deleted')
    await this.ctx.storage.deleteAlarm()
    await this.ctx.storage.deleteAll()
    // Without this, later captures / API calls to the deleted id hit "no such table" (500, not 404).
    this.createTables()
  }

  // ---- WebSocket ------------------------------------------------------------------

  async fetch(req: Request): Promise<Response> {
    if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket') return new Response('Expected WebSocket', { status: 426 })
    const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/, '')
    const denied = await this.authorize(token || null)
    if (denied) return new Response(denied === 404 ? 'Not found' : 'Unauthorized', { status: denied })
    await this.touch()
    const pair = new WebSocketPair()
    this.ctx.acceptWebSocket(pair[1])
    return new Response(null, { status: 101, webSocket: pair[0], headers: { 'Sec-WebSocket-Protocol': 'endpoints' } })
  }

  async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    try {
      ws.close(code === 1005 || code === 1006 ? 1000 : code)
    } catch {
      /* already closed */
    }
  }

  async alarm(): Promise<void> {
    const last = Number(this.get('lastActivity') ?? 0)
    // Someone with an open tab counts as activity.
    if (Date.now() - last >= IDLE_MS && this.ctx.getWebSockets().length === 0) {
      await this.wipe()
    } else {
      await this.ctx.storage.setAlarm(Math.max(last + IDLE_MS, Date.now() + DAY_MS))
    }
  }

  private broadcast(msg: LiveMessage): void {
    const data = JSON.stringify(msg)
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(data)
      } catch {
        /* closing */
      }
    }
  }
}
