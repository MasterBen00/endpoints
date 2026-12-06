<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { LIMITS } from '../../../shared/limits'
import type { MockEndpoint, MockLogEntry } from '../../../shared/types'
import { api } from '../../lib/api'
import { clockTime, flag, timeAgo } from '../../lib/format'
import { useLive } from '../../lib/live'
import { notify } from '../../lib/toast'
import MethodBadge from '../MethodBadge.vue'
import StatusBadge from '../StatusBadge.vue'

const props = defineProps<{ mockId: string; token: string; endpoints: MockEndpoint[] }>()

const entries = ref<MockLogEntry[]>([])
const filter = ref<'all' | 'errors' | 'contract'>('all')
const visibleEntries = computed(() => {
  if (filter.value === 'errors') return entries.value.filter((entry) => entry.status >= 400)
  if (filter.value === 'contract') return entries.value.filter((entry) => entry.validationIssues?.length)
  return entries.value
})
const loading = ref(true)
const open = ref<number | null>(null)
const fresh = ref(new Set<number>())

async function load() {
  try {
    entries.value = await api.mockLog(props.mockId, props.token)
  } catch (e) {
    notify((e as Error).message, 'error')
  } finally {
    loading.value = false
  }
}

const live = useLive(
  () => `/api/mocks/${props.mockId}/live`,
  () => props.token,
  (m) => {
    if (m.type === 'log') {
      entries.value = [m.entry, ...entries.value.filter((e) => e.seq !== m.entry.seq)].slice(0, LIMITS.mockLogEntries)
      fresh.value.add(m.entry.seq)
    } else if (m.type === 'log-cleared') entries.value = []
  },
  load,
)

onMounted(() => {
  void load()
  live.start()
})

async function clear() {
  await api.clearMockLog(props.mockId, props.token)
  entries.value = []
}

function endpointLabel(id: string | null): string {
  const ep = props.endpoints.find((e) => e.id === id)
  return ep ? `${ep.method} ${ep.path}` : 'no match'
}
</script>

<template>
  <div>
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="flex items-center gap-3">
        <span
          class="inline-flex items-center gap-2 font-mono text-[0.6875rem] tracking-[0.14em] uppercase"
          :class="live.state.value === 'live' ? 'text-ok' : 'text-faint'"
        >
          <span class="size-2 rounded-full" :class="live.state.value === 'live' ? 'pulse-dot bg-up' : 'bg-faint'" />
          {{ live.state.value === 'live' ? 'Live' : live.state.value === 'connecting' ? 'Connecting' : 'Offline' }}
        </span>
        <span class="text-sm text-muted">Last {{ LIMITS.mockLogEntries }} calls</span>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <select v-model="filter" class="field field-sm" aria-label="Filter request log">
          <option value="all">All calls</option>
          <option value="errors">HTTP errors (4xx and 5xx)</option>
          <option value="contract">Contract mismatches</option>
        </select>
        <button type="button" class="btn btn-ghost btn-sm" :disabled="!entries.length" @click="clear">Clear log</button>
      </div>
    </div>

    <p v-if="entries.length && filter !== 'all'" class="mt-2 text-xs text-muted" role="status">
      {{ visibleEntries.length }} of {{ entries.length }} calls
    </p>
    <p v-if="loading" class="mt-8 text-center text-muted">Loading…</p>
    <div v-else-if="!entries.length" class="mt-6 rounded-3xl border border-dashed border-line-strong p-10 text-center">
      <p class="font-display text-lg font-semibold">No calls yet</p>
      <p class="mt-2 text-sm text-muted">Call any endpoint and it shows up here instantly.</p>
    </div>
    <p v-else-if="!visibleEntries.length" class="mt-6 rounded-3xl border border-dashed border-line-strong p-6 text-center text-sm text-muted">
      No calls match this filter. <button type="button" class="underline" @click="filter = 'all'">Show all calls</button>
    </p>
    <ul v-else class="mt-4 divide-y divide-line overflow-hidden rounded-3xl border border-line">
      <li v-for="e in visibleEntries" :key="e.seq" :class="{ 'flash-in': fresh.has(e.seq) }">
        <button
          type="button"
          class="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-surface-2"
          :aria-expanded="open === e.seq"
          @click="open = open === e.seq ? null : e.seq"
        >
          <MethodBadge :method="e.method" />
          <span class="min-w-0 flex-1">
            <span class="block truncate font-mono text-sm">{{ e.path }}<span v-if="e.query" class="text-faint">?{{ e.query }}</span></span>
            <span class="block truncate text-xs text-faint">
              {{ e.preflight ? 'CORS preflight' : e.limited ? 'rate limited' : endpointLabel(e.endpointId) }}
              <template v-if="e.responseName && !e.preflight && !e.limited"> · {{ e.responseName }}</template>
              <template v-if="e.validationIssues?.length"> · <span class="text-danger">Contract mismatch</span></template>
            </span>
          </span>
          <span class="hidden items-center gap-1.5 sm:flex">
            <span v-if="e.injected" class="chip !py-0.5 !text-danger">injected</span>
            <span v-if="e.delayMs" class="chip !py-0.5">+{{ e.delayMs }} ms</span>
          </span>
          <StatusBadge :status="e.status" />
          <span class="w-20 text-right font-mono text-xs text-faint" :title="clockTime(e.ts)">{{ timeAgo(e.ts) }}</span>
        </button>
        <div v-if="open === e.seq" class="space-y-3 bg-surface-2/60 px-4 py-4 text-sm">
          <div class="flex flex-wrap gap-x-6 gap-y-1 text-xs text-muted">
            <span>{{ clockTime(e.ts) }}</span>
            <span>{{ e.durationMs }} ms total</span>
            <span v-if="e.delayMs">{{ e.delayMs }} ms delay</span>
            <span v-if="e.country">{{ flag(e.country) }} {{ e.country }}</span>
          </div>
          <div v-if="e.validationIssues?.length">
            <p class="font-semibold text-danger">Request contract mismatch</p>
            <ul class="list-disc pl-5">
              <li v-for="(issue, index) in e.validationIssues" :key="index" class="break-all">{{ issue }}</li>
            </ul>
          </div>
          <div class="overflow-x-auto rounded-2xl border border-line">
            <table class="kv">
              <tbody>
                <tr v-for="([k, v], i) in e.headers" :key="i">
                  <td>{{ k }}</td>
                  <td>{{ v }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <pre v-if="e.body" class="code-box wrap scroll-thin max-h-60">{{ e.body }}<template v-if="e.bodyTruncated">…</template></pre>
        </div>
      </li>
    </ul>
  </div>
</template>
