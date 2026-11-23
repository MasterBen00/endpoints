// One Durable Object per mock: keeps the last ~100 calls and streams new ones
// to open editors over a hibernating WebSocket.

import { DurableObject } from 'cloudflare:workers'
import { DAY_MS, LIMITS } from '../shared/limits'
import type { LiveMessage, MockLogEntry } from '../shared/types'

export type NewLogEntry = Omit<MockLogEntry, 'seq'>

export class MockLog extends DurableObject<Env> {
  private sql: SqlStorage

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.sql = ctx.storage.sql
    this.createTables()
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
  }

  /** Also run after deleteAll(), which drops the table while this instance stays alive. */
  private createTables(): void {
    this.sql.exec('CREATE TABLE IF NOT EXISTS log (seq INTEGER PRIMARY KEY AUTOINCREMENT, data TEXT NOT NULL)')
  }

  async append(entry: NewLogEntry): Promise<void> {
    const row = this.sql.exec<{ seq: number }>('INSERT INTO log (data) VALUES (?) RETURNING seq', JSON.stringify(entry)).one()
    this.sql.exec('DELETE FROM log WHERE seq <= ?', row.seq - LIMITS.mockLogEntries)
    this.broadcast({ type: 'log', entry: { ...entry, seq: row.seq } })
    // The log disappears a little after the mock itself would expire.
    const want = Date.now() + (LIMITS.mockTtlDays + 1) * DAY_MS
    const current = await this.ctx.storage.getAlarm()
    if (!current || current < want - DAY_MS) await this.ctx.storage.setAlarm(want)
  }

  async list(): Promise<MockLogEntry[]> {
    return this.sql
      .exec<{ seq: number; data: string }>('SELECT seq, data FROM log ORDER BY seq DESC')
      .toArray()
      .map((r) => ({ ...(JSON.parse(r.data) as NewLogEntry), seq: r.seq }))
  }

  async clear(): Promise<void> {
    this.sql.exec('DELETE FROM log')
    this.broadcast({ type: 'log-cleared' })
  }

  async destroy(): Promise<void> {
    for (const ws of this.ctx.getWebSockets()) ws.close(4404, 'Mock deleted')
    await this.ctx.storage.deleteAlarm()
    await this.ctx.storage.deleteAll()
    this.createTables()
  }

  /** WebSocket upgrade; the Worker has already checked the edit token. */
  async fetch(req: Request): Promise<Response> {
    if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket') return new Response('Expected WebSocket', { status: 426 })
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
    await this.destroy()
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
