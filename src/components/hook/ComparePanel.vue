<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import type { CapturedRequest } from '../../../shared/types'
import { api } from '../../lib/api'
import { diffDeliveries, type Change, type DeliveryDiff } from '../../lib/delivery-diff'
import { clockTime, fromBase64 } from '../../lib/format'
import Toggle from '../Toggle.vue'

const props = defineProps<{ hookId: string; hookKey: string; request: CapturedRequest; requests: CapturedRequest[] }>()

/** Rows drawn per section, so a huge body cannot freeze the page. */
const MAX_ROWS = 300

const others = computed(() => props.requests.filter((r) => r.id !== props.request.id))

/** Start with the previous delivery to the same method and path, when there is one. */
function suggest(): string {
  const older = others.value.filter((r) => r.seq < props.request.seq)
  const same = (r: CapturedRequest) => r.method === props.request.method && r.path === props.request.path
  return (older.find(same) ?? others.value.find(same) ?? older[0] ?? others.value[0])?.id ?? ''
}
const otherId = ref(suggest())
const other = computed(() => others.value.find((r) => r.id === otherId.value) ?? null)

const diff = shallowRef<DeliveryDiff | null>(null)
const loading = ref(false)
const error = ref('')
const retry = ref(0)
const hideVolatile = ref(false)

/** The earlier delivery is always "before". */
const pair = computed(() => {
  if (!other.value) return null
  return other.value.seq < props.request.seq ? { before: other.value, after: props.request } : { before: props.request, after: other.value }
})

async function loadBody(r: CapturedRequest): Promise<Uint8Array> {
  const body = r.body ?? (await api.getHookRequest(props.hookId, props.hookKey, r.id)).body
  if (body === null) throw new Error('The request body could not be loaded.')
  return fromBase64(body)
}

watch(
  () => [pair.value?.before.id, pair.value?.after.id, retry.value],
  async (_, _previous, onCleanup) => {
    let active = true
    onCleanup(() => { active = false })
    diff.value = null
    error.value = ''
    loading.value = false
    const current = pair.value
    if (!current) return
    loading.value = true
    try {
      const [before, after] = await Promise.all([loadBody(current.before), loadBody(current.after)])
      if (active) diff.value = diffDeliveries(current.before, current.after, before, after)
    } catch (e) {
      if (active) error.value = (e as Error).message
    } finally {
      if (active) loading.value = false
    }
  },
  { immediate: true },
)

const sections = computed(() => {
  const d = diff.value
  if (!d) return []
  return [
    { title: 'Method and path', rows: d.request, note: '' },
    { title: 'Query', rows: d.query, note: '' },
    { title: 'Headers', rows: d.headers, note: '' },
    { title: 'Body', rows: d.body, note: d.bodyNote },
  ].map((s) => ({ ...s, rows: hideVolatile.value ? s.rows.filter((r) => !r.volatile) : s.rows }))
})
const total = computed(() => (diff.value ? [...diff.value.request, ...diff.value.query, ...diff.value.headers, ...diff.value.body] : []))
const shown = computed(() => sections.value.reduce((n, s) => n + s.rows.length, 0))
const hidden = computed(() => total.value.length - shown.value)

const TONE: Record<Change, string> = { added: '!text-ok', removed: '!text-danger', changed: '!text-warn' }
const label = (r: CapturedRequest) => `#${r.seq} · ${clockTime(r.ts)} · ${r.method} ${r.path}`
</script>

<template>
  <div class="space-y-4">
    <label class="block">
      <span class="label">Compare with</span>
      <select v-model="otherId" class="field field-sm">
        <option v-if="!other" :value="otherId" disabled>Choose a request</option>
        <option v-for="r in others" :key="r.id" :value="r.id">{{ label(r) }}</option>
      </select>
    </label>
    <label class="flex items-center gap-3 text-sm">
      <Toggle v-model="hideVolatile" label="Hide timestamps, ids and signatures" />
      Hide timestamps, ids and signatures
    </label>

    <p v-if="loading" class="text-sm text-muted" role="status">Loading bodies…</p>
    <div v-else-if="error" class="flex flex-wrap items-center gap-2">
      <p class="text-sm text-danger" role="alert">{{ error }}</p>
      <button type="button" class="btn btn-ghost btn-sm" @click="retry++">Retry</button>
    </div>
    <template v-else-if="diff && pair">
      <div class="text-xs text-muted">
        <p class="break-all">Before: {{ label(pair.before) }}</p>
        <p class="break-all">After: {{ label(pair.after) }}</p>
      </div>
      <p class="text-sm" role="status">
        {{ shown === 0 ? 'No differences' : shown === 1 ? '1 difference' : `${shown} differences` }}<template v-if="hidden"> · {{ hidden }} hidden</template>
      </p>
      <template v-for="s in sections" :key="s.title">
        <section v-if="s.rows.length || s.note">
          <p class="label">{{ s.title }}<template v-if="s.rows.length"> ({{ s.rows.length }})</template></p>
          <p v-if="s.note" class="mb-2 text-xs text-muted">{{ s.note }}</p>
          <ul v-if="s.rows.length" class="divide-y divide-line overflow-hidden rounded-2xl border border-line">
            <li v-for="r in s.rows.slice(0, MAX_ROWS)" :key="r.field" class="space-y-2 p-3">
              <div class="flex items-start justify-between gap-3">
                <span class="min-w-0 font-mono text-[0.8125rem] break-all">{{ r.field }}</span>
                <span class="chip shrink-0 !py-0.5" :class="TONE[r.change]">{{ r.change }}</span>
              </div>
              <dl class="grid gap-2 text-[0.8125rem] sm:grid-cols-2">
                <div v-if="r.before !== undefined" class="min-w-0">
                  <dt class="text-xs text-faint">Before</dt>
                  <dd class="scroll-thin max-h-40 overflow-auto font-mono break-all whitespace-pre-wrap">{{ r.before || '(empty)' }}</dd>
                </div>
                <div v-if="r.after !== undefined" class="min-w-0">
                  <dt class="text-xs text-faint">After</dt>
                  <dd class="scroll-thin max-h-40 overflow-auto font-mono break-all whitespace-pre-wrap">{{ r.after || '(empty)' }}</dd>
                </div>
              </dl>
            </li>
          </ul>
          <p v-if="s.rows.length > MAX_ROWS" class="mt-2 text-xs text-muted">Showing the first {{ MAX_ROWS }} of {{ s.rows.length }}.</p>
        </section>
      </template>
    </template>
  </div>
</template>
