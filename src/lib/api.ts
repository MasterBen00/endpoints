import type {
  CapturedRequest,
  HookResponseConfig,
  HookSnapshot,
  MockDefinition,
  MockLogEntry,
  MockView,
  ReplayResult,
} from '../../shared/types'

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message)
  }
}

async function call<T>(method: string, path: string, token?: string | null, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {}
  if (token) headers.Authorization = `Bearer ${token}`
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  let res: Response
  try {
    res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  } catch {
    throw new ApiError('Network error. Check your connection and try again.', 0)
  }
  const data = (await res.json().catch(() => ({}))) as { error?: string }
  if (!res.ok) throw new ApiError(data.error ?? `Request failed (${res.status})`, res.status)
  return data as T
}

export const api = {
  createMock: (def: MockDefinition) => call<{ id: string; token: string; mock: MockView }>('POST', '/api/mocks', null, def),
  getMock: (id: string, token: string) => call<MockView>('GET', `/api/mocks/${id}`, token),
  saveMock: (id: string, token: string, def: MockDefinition) => call<MockView>('PUT', `/api/mocks/${id}`, token, def),
  deleteMock: (id: string, token: string) => call<{ ok: true }>('DELETE', `/api/mocks/${id}`, token),
  mockLog: (id: string, token: string) => call<MockLogEntry[]>('GET', `/api/mocks/${id}/log`, token),
  clearMockLog: (id: string, token: string) => call<{ ok: true }>('DELETE', `/api/mocks/${id}/log`, token),
  resetSequence: (id: string, token: string, endpointId: string) =>
    call<{ ok: true }>('DELETE', `/api/mocks/${id}/sequences/${encodeURIComponent(endpointId)}`, token),

  createHook: () => call<{ id: string; key: string }>('POST', '/api/hooks'),
  getHook: (id: string, key: string) => call<HookSnapshot>('GET', `/api/hooks/${id}`, key),
  getHookRequest: (id: string, key: string, rid: string) => call<CapturedRequest>('GET', `/api/hooks/${id}/requests/${rid}`, key),
  clearHook: (id: string, key: string) => call<true>('DELETE', `/api/hooks/${id}/requests`, key),
  deleteHook: (id: string, key: string) => call<true>('DELETE', `/api/hooks/${id}`, key),
  setHookResponse: (id: string, key: string, cfg: HookResponseConfig) => call<HookResponseConfig>('PUT', `/api/hooks/${id}/response`, key, cfg),
  replay: (id: string, key: string, rid: string, url: string, method?: string) =>
    call<ReplayResult>('POST', `/api/hooks/${id}/requests/${rid}/replay`, key, { url, method }),
}
