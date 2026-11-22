// "Your mocks" / "Your inspectors": remembered in this browser only.

import { ref, watch, type Ref } from 'vue'

export interface SavedMock {
  id: string
  token: string
  name: string
  endpoints: number
  createdAt: number
}

export interface SavedHook {
  id: string
  key: string
  name: string
  createdAt: number
}

function persisted<T>(key: string): Ref<T[]> {
  let initial: T[] = []
  try {
    const raw = localStorage.getItem(key)
    if (raw) initial = JSON.parse(raw) as T[]
  } catch {
    /* private mode / bad JSON */
  }
  const r = ref(initial) as Ref<T[]>
  watch(
    r,
    (v) => {
      try {
        localStorage.setItem(key, JSON.stringify(v))
      } catch {
        /* quota / private mode */
      }
    },
    { deep: true },
  )
  return r
}

export const savedMocks = persisted<SavedMock>('endpoints:mocks')
export const savedHooks = persisted<SavedHook>('endpoints:hooks')

export function rememberMock(m: SavedMock): void {
  const i = savedMocks.value.findIndex((x) => x.id === m.id)
  if (i >= 0) savedMocks.value[i] = { ...savedMocks.value[i]!, ...m }
  else savedMocks.value.unshift(m)
}

export function forgetMock(id: string): void {
  savedMocks.value = savedMocks.value.filter((m) => m.id !== id)
}

export function rememberHook(h: SavedHook): void {
  const i = savedHooks.value.findIndex((x) => x.id === h.id)
  if (i >= 0) savedHooks.value[i] = { ...savedHooks.value[i]!, ...h }
  else savedHooks.value.unshift(h)
}

export function forgetHook(id: string): void {
  savedHooks.value = savedHooks.value.filter((h) => h.id !== id)
}

/** Reads `#edit=…` / `#key=…` from the URL fragment. */
export function fragmentParam(name: string): string | null {
  const params = new URLSearchParams(window.location.hash.slice(1))
  const v = params.get(name)
  return v && /^[A-Za-z0-9_-]{20,100}$/.test(v) ? v : null
}
