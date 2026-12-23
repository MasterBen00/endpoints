<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { shellQuote } from '../../../shared/curl'
import { CONTROL } from '../../../shared/engine'
import type { Header, MockEndpoint } from '../../../shared/types'
import CopyButton from '../CopyButton.vue'
import JsonView from '../JsonView.vue'
import StatusBadge from '../StatusBadge.vue'

const props = defineProps<{ endpoint: MockEndpoint; baseUrl: string }>()

const method = computed(() => (props.endpoint.method === 'ANY' ? 'GET' : props.endpoint.method))
const hasBody = computed(() => ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method.value))

function samplePath(p: string): string {
  return p.replace(/:([A-Za-z0-9_]+)/g, (_, n: string) => (/id$/i.test(n) ? '42' : n)).replace(/\*$/, 'any/path')
}

const url = ref('')
const responseId = ref('')
const body = ref('{\n  "name": "Ada"\n}')
watch(
  () => [props.endpoint.path, props.baseUrl],
  () => (url.value = props.baseUrl + samplePath(props.endpoint.path)),
  { immediate: true },
)
watch(() => props.endpoint.id, () => { responseId.value = ''; result.value = null; error.value = '' })

const selectedResponse = computed(() => props.endpoint.responses.find((response) => response.id === responseId.value))
function requestUrl() {
  if (!selectedResponse.value) return url.value
  const target = new URL(url.value, window.location.href)
  target.searchParams.set(CONTROL.responseParam, selectedResponse.value.id)
  return target.href
}

const curl = computed(() => {
  let target: string
  try { target = requestUrl() } catch { return '' }
  const parts = [`curl -i -X ${method.value} ${shellQuote(target)}`]
  if (hasBody.value && body.value.trim()) parts.push(`-H 'Content-Type: application/json'`, `--data-raw ${shellQuote(body.value)}`)
  return parts.join(' \\\n  ')
})

interface Result {
  status: number
  ms: number
  headers: Header[]
  body: string
}
const result = ref<Result | null>(null)
const error = ref('')
const sending = ref(false)

async function send() {
  sending.value = true
  error.value = ''
  const started = performance.now()
  try {
    const res = await fetch(requestUrl(), {
      method: method.value,
      headers: hasBody.value && body.value.trim() ? { 'Content-Type': 'application/json' } : undefined,
      body: hasBody.value && body.value.trim() ? body.value : undefined,
    })
    const text = await res.text()
    const headers: Header[] = []
    res.headers.forEach((v, k) => headers.push([k, v]))
    result.value = { status: res.status, ms: Math.round(performance.now() - started), headers, body: text }
  } catch (e) {
    result.value = null
    error.value = `Request failed: ${(e as Error).message}. Save first if this endpoint is new.`
  } finally {
    sending.value = false
  }
}

const sequenceStep = computed(() => result.value?.headers.find(([k]) => k === 'x-mock-sequence-step')?.[1])

const pretty = computed(() => {
  if (!result.value) return ''
  try {
    return JSON.stringify(JSON.parse(result.value.body), null, 2)
  } catch {
    return result.value.body
  }
})
</script>

<template>
  <div class="rounded-3xl border border-line bg-surface-2/50 p-4 sm:p-5">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <p class="label !mb-0">Try it</p>
      <CopyButton :text="() => curl" label="Copy curl" />
    </div>
    <label v-if="endpoint.responses.length > 1" class="mt-3 block">
      <span class="label">Response to request</span>
      <select v-model="responseId" class="field field-sm">
        <option value="">Normal behavior</option>
        <option v-for="response in endpoint.responses" :key="response.id" :value="response.id">
          {{ response.status }} · {{ response.name }}
        </option>
      </select>
    </label>
    <div class="mt-3 flex flex-col gap-2 sm:flex-row">
      <input v-model="url" class="field field-sm mono min-w-0 flex-1" spellcheck="false" aria-label="Request URL" />
      <button type="button" class="btn btn-primary btn-sm" :disabled="sending" @click="send">{{ sending ? 'Sending…' : `Send ${method}` }}</button>
    </div>
    <textarea v-if="hasBody" v-model="body" class="field scroll-thin mt-2 h-24 resize-y" spellcheck="false" aria-label="Request body" />
    <p v-if="error" class="mt-3 text-sm text-danger">{{ error }}</p>
    <div v-if="result" class="mt-4 space-y-3">
      <div class="flex flex-wrap items-center gap-3 text-sm">
        <StatusBadge :status="result.status" />
        <span class="font-mono text-muted">{{ result.ms }} ms</span>
        <span v-if="result.headers.some(([k]) => k === 'x-mock-injected-error')" class="chip !text-danger">injected error</span>
        <span v-if="result.headers.some(([k]) => k === 'access-control-allow-origin')" class="chip">CORS ✓</span>
        <span v-if="sequenceStep" class="chip">step {{ sequenceStep }}</span>
      </div>
      <JsonView v-if="pretty" :text="pretty" max-height="18rem" />
      <details class="text-sm">
        <summary class="cursor-pointer text-muted">Response headers ({{ result.headers.length }})</summary>
        <table class="kv mt-2">
          <tbody>
            <tr v-for="[k, v] in result.headers" :key="k">
              <td>{{ k }}</td>
              <td>{{ v }}</td>
            </tr>
          </tbody>
        </table>
      </details>
    </div>
  </div>
</template>
