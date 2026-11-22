<script setup lang="ts">
import { computed, ref } from 'vue'
import { HTTP_METHODS, type CapturedRequest, type ReplayResult } from '../../../shared/types'
import { api } from '../../lib/api'
import JsonView from '../JsonView.vue'
import StatusBadge from '../StatusBadge.vue'

const props = defineProps<{ hookId: string; hookKey: string; request: CapturedRequest }>()

let lastUrl = ''
try {
  lastUrl = localStorage.getItem('endpoints:replay-url') ?? ''
} catch {
  /* private mode */
}
const url = ref(lastUrl)
const method = ref(props.request.method)
const sending = ref(false)
const result = ref<ReplayResult | null>(null)
const error = ref('')

async function replay() {
  sending.value = true
  error.value = ''
  result.value = null
  try {
    localStorage.setItem('endpoints:replay-url', url.value)
  } catch {
    /* ignore */
  }
  try {
    result.value = await api.replay(props.hookId, props.hookKey, props.request.id, url.value.trim(), method.value)
    if (!result.value.ok) error.value = result.value.error ?? 'Request failed'
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    sending.value = false
  }
}

const pretty = computed(() => {
  const b = result.value?.body ?? ''
  try {
    return JSON.stringify(JSON.parse(b), null, 2)
  } catch {
    return null
  }
})
</script>

<template>
  <div class="space-y-3">
    <p class="text-sm text-muted">Sends this request (method, headers and body) to another URL from our server, and shows what it answered.</p>
    <div class="flex flex-col gap-2 sm:flex-row">
      <select v-model="method" class="field field-sm font-mono font-semibold sm:w-32" aria-label="Method">
        <option v-for="m in HTTP_METHODS" :key="m">{{ m }}</option>
      </select>
      <input
        v-model="url"
        class="field field-sm mono min-w-0 flex-1"
        placeholder="https://your-app.example.com/webhooks/stripe"
        spellcheck="false"
        aria-label="Target URL"
        @keydown.enter="url && replay()"
      />
      <button type="button" class="btn btn-primary btn-sm" :disabled="!url.trim() || sending" @click="replay">{{ sending ? 'Sending…' : 'Replay' }}</button>
    </div>
    <p class="text-xs text-faint">Private and internal addresses are blocked. 15 s timeout; redirects are not followed.</p>
    <p v-if="error" class="text-sm text-danger">{{ error }}</p>
    <div v-if="result?.ok" class="space-y-3">
      <div class="flex flex-wrap items-center gap-3 text-sm">
        <StatusBadge :status="result.status" />
        <span class="text-muted">{{ result.statusText }}</span>
        <span class="font-mono text-faint">{{ result.durationMs }} ms</span>
      </div>
      <JsonView v-if="pretty" :text="pretty" max-height="16rem" />
      <pre v-else-if="result.body" class="code-box wrap scroll-thin max-h-64">{{ result.body }}</pre>
      <details class="text-sm">
        <summary class="cursor-pointer text-muted">Response headers ({{ result.headers.length }})</summary>
        <div class="mt-2 overflow-x-auto rounded-2xl border border-line">
          <table class="kv">
            <tbody>
              <tr v-for="([k, v], i) in result.headers" :key="i">
                <td>{{ k }}</td>
                <td>{{ v }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </details>
    </div>
  </div>
</template>
