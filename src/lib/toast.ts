import { ref } from 'vue'

export const toast = ref<{ id: number; text: string; kind: 'ok' | 'error' } | null>(null)
let n = 0
let t: ReturnType<typeof setTimeout> | undefined

export function notify(text: string, kind: 'ok' | 'error' = 'ok') {
  toast.value = { id: ++n, text, kind }
  clearTimeout(t)
  t = setTimeout(() => (toast.value = null), kind === 'error' ? 5000 : 2600)
}
