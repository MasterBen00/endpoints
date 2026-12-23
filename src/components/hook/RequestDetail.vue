<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { toCurl } from '../../../shared/curl'
import type { CapturedRequest } from '../../../shared/types'
import { api } from '../../lib/api'
import { bytes, countryName, dateTime, flag, fromBase64 } from '../../lib/format'
import { hookUrl } from '../../lib/host'
import CopyButton from '../CopyButton.vue'
import MethodBadge from '../MethodBadge.vue'
import BodyView from './BodyView.vue'
import ComparePanel from './ComparePanel.vue'
import FixturePanel from './FixturePanel.vue'
import HmacPanel from './HmacPanel.vue'
import ReplayPanel from './ReplayPanel.vue'

const props = defineProps<{ hookId: string; hookKey: string; request: CapturedRequest; requests: CapturedRequest[] }>()
const emit = defineEmits<{ back: []; compare: [] }>()

const full = ref<CapturedRequest | null>(null)
const loadingBody = ref(false)
const bodyError = ref('')
const tool = ref<'none' | 'replay' | 'hmac' | 'fixture' | 'compare'>('none')
const retry = ref(0)

watch(
  () => [props.hookId, props.hookKey, props.request.id, retry.value],
  async (_, _previous, onCleanup) => {
    let active = true
    onCleanup(() => { active = false })
    bodyError.value = ''
    full.value = props.request.body !== null ? props.request : null
    loadingBody.value = false
    if (props.request.body === null) {
      loadingBody.value = true
      try {
        const capture = await api.getHookRequest(props.hookId, props.hookKey, props.request.id)
        if (active) full.value = capture
      } catch (error) {
        if (active) bodyError.value = (error as Error).message
      } finally {
        if (active) loadingBody.value = false
      }
    }
  },
  { immediate: true },
)

function toggleCompare() {
  tool.value = tool.value === 'compare' ? 'none' : 'compare'
  if (tool.value === 'compare') emit('compare')
}

const fixtureBody = computed(() => full.value?.body == null ? null : fromBase64(full.value.body))
const body = computed(() => fixtureBody.value ?? new Uint8Array(0))
const url = computed(() => `${hookUrl(props.hookId)}${props.request.path === '/' ? '' : props.request.path}${props.request.query ? `?${props.request.query}` : ''}`)
const queryParams = computed(() => [...new URLSearchParams(props.request.query)])
const curl = () => toCurl({ method: props.request.method, url: url.value, headers: props.request.headers, body: body.value.length ? body.value : null })
</script>

<template>
  <article class="space-y-6">
    <header class="space-y-3">
      <button type="button" class="btn btn-ghost btn-sm lg:hidden" @click="$emit('back')">← All requests</button>
      <div class="flex flex-wrap items-start gap-3">
        <MethodBadge :method="request.method" class="mt-0.5" />
        <p class="min-w-0 flex-1 font-mono text-sm break-all">
          {{ request.path }}<span v-if="request.query" class="text-muted">?{{ request.query }}</span>
        </p>
      </div>
      <dl class="grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-4">
        <div>
          <dt class="label !mb-0.5">Received</dt>
          <dd>{{ dateTime(request.ts) }}</dd>
        </div>
        <div>
          <dt class="label !mb-0.5">From</dt>
          <dd class="truncate font-mono text-[0.8125rem]" :title="request.ip ?? ''">{{ request.ip ?? 'unknown' }}</dd>
        </div>
        <div>
          <dt class="label !mb-0.5">Country</dt>
          <dd>{{ flag(request.country) }} {{ countryName(request.country) }}<span v-if="request.city" class="text-muted"> · {{ request.city }}</span></dd>
        </div>
        <div>
          <dt class="label !mb-0.5">Size</dt>
          <dd>{{ bytes(request.size) }}</dd>
        </div>
      </dl>
      <div class="flex flex-wrap gap-2">
        <CopyButton :text="curl" label="Copy as curl" />
        <button type="button" class="btn btn-ghost btn-sm" :class="{ '!border-signal': tool === 'replay' }" @click="tool = tool === 'replay' ? 'none' : 'replay'">
          ↻ Replay
        </button>
        <button type="button" class="btn btn-ghost btn-sm" :class="{ '!border-signal': tool === 'hmac' }" @click="tool = tool === 'hmac' ? 'none' : 'hmac'">
          🔏 Verify signature
        </button>
        <button type="button" class="btn btn-ghost btn-sm" :aria-expanded="tool === 'fixture'" @click="tool = tool === 'fixture' ? 'none' : 'fixture'">
          Redact &amp; export
        </button>
        <button v-if="requests.length > 1" type="button" class="btn btn-ghost btn-sm" :class="{ '!border-signal': tool === 'compare' }" :aria-expanded="tool === 'compare'" @click="toggleCompare">
          Compare
        </button>
        <CopyButton :text="request.id" label="Copy id" />
      </div>
    </header>

    <section v-if="tool !== 'none'" class="rounded-3xl border border-line bg-surface-2/50 p-4 sm:p-5">
      <ReplayPanel v-if="tool === 'replay'" :hook-id="hookId" :hook-key="hookKey" :request="request" />
      <template v-else-if="tool === 'fixture'">
        <p v-if="loadingBody" class="text-sm text-muted" role="status">Loading body before building the fixture…</p>
        <FixturePanel v-else :request="full ?? request" :body="fixtureBody" />
      </template>
      <ComparePanel v-else-if="tool === 'compare'" :hook-id="hookId" :hook-key="hookKey" :request="request" :requests="requests" />
      <HmacPanel v-else :headers="request.headers" :body="body" />
    </section>

    <section v-if="queryParams.length">
      <p class="label">Query ({{ queryParams.length }})</p>
      <div class="overflow-x-auto rounded-2xl border border-line">
        <table class="kv">
          <tbody>
            <tr v-for="([k, v], i) in queryParams" :key="i">
              <td>{{ k }}</td>
              <td>{{ v }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section>
      <p class="label">Headers ({{ request.headers.length }})</p>
      <div class="overflow-x-auto rounded-2xl border border-line">
        <table class="kv">
          <tbody>
            <tr v-for="([k, v], i) in request.headers" :key="i">
              <td>{{ k }}</td>
              <td>{{ v }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section>
      <p v-if="loadingBody" class="text-sm text-muted">Loading body…</p>
      <div v-else-if="bodyError" class="flex items-center gap-2">
        <p class="text-sm text-danger" role="alert">{{ bodyError }}</p>
        <button type="button" class="btn btn-ghost btn-sm" @click="retry++">Retry body load</button>
      </div>
      <BodyView v-else :body="body" :content-type="request.contentType" :truncated="request.bodyTruncated" :size="request.size" />
    </section>
  </article>
</template>
