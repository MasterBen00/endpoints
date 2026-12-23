// Hard limits, enforced by the Worker and mirrored in the UI.

export const LIMITS = {
  /** OpenAPI / Swagger text pasted into the importer (parsed in the browser). */
  specBytes: 2 * 1024 * 1024,
  /** Whole mock definition as stored in KV. */
  mockBytes: 768 * 1024,
  endpointsPerMock: 100,
  responsesPerEndpoint: 10,
  sequenceSteps: 20,
  /** One response body template. */
  responseBodyBytes: 64 * 1024,
  headersPerResponse: 30,
  pathLength: 300,
  nameLength: 80,
  maxDelayMs: 10_000,
  /** Mock definitions live this long after their last edit. */
  mockTtlDays: 30,
  /** Mock request log keeps this many entries. */
  mockLogEntries: 100,
  /** Request body bytes kept in a mock log entry. */
  mockLogBodyBytes: 8 * 1024,

  /** Webhook bodies above this are truncated. */
  hookBodyBytes: 1024 * 1024,
  hookRequests: 200,
  /** Total body bytes kept per inspector before the oldest requests are dropped. */
  hookStoredBytes: 5 * 1024 * 1024,
  /** Inspectors are deleted after this many days without a request or a visit. */
  hookIdleDays: 7,
  /** Bodies up to this size are pushed over the WebSocket / included in snapshots. */
  hookInlineBodyBytes: 64 * 1024,
  hookResponseBodyBytes: 64 * 1024,
  /** Replay response bodies shown in the UI are cut at this size. */
  replayBodyBytes: 256 * 1024,
} as const

export const DAY_MS = 24 * 60 * 60 * 1000
