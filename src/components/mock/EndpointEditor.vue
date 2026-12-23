<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { newResponse } from '../../../shared/defaults'
import { LIMITS } from '../../../shared/limits'
import { HTTP_METHODS, type MockEndpoint } from '../../../shared/types'
import HeadersEditor from '../HeadersEditor.vue'
import StatusBadge from '../StatusBadge.vue'
import SequenceEditor from './SequenceEditor.vue'
import TryIt from './TryIt.vue'

const ep = defineModel<MockEndpoint>({ required: true })
defineProps<{ baseUrl: string; mockId: string; token: string | null; saved: boolean }>()
defineEmits<{ remove: []; duplicate: [] }>()

const METHODS = ['ANY', ...HTTP_METHODS.filter((m) => m !== 'OPTIONS')]
const CONTENT_TYPES = ['application/json', 'text/plain', 'text/csv', 'application/xml', 'application/problem+json', 'application/octet-stream']

const activeId = ref(ep.value.responses[0]?.id ?? '')
watch(
  () => ep.value.id,
  () => (activeId.value = ep.value.responses[0]?.id ?? ''),
)
const active = computed(() => ep.value.responses.find((r) => r.id === activeId.value) ?? ep.value.responses[0]!)

function addResponse() {
  if (ep.value.responses.length >= LIMITS.responsesPerEndpoint) return
  const used = new Set(ep.value.responses.map((r) => r.status))
  const status = [404, 400, 500, 401, 403, 422, 201, 204].find((s) => !used.has(s)) ?? 418
  const r = newResponse({ status, name: String(status), body: status === 204 ? '' : `{\n  "error": "${status}"\n}` })
  ep.value.responses.push(r)
  activeId.value = r.id
}

function removeResponse(id: string) {
  if (ep.value.responses.length <= 1) return
  ep.value.responses = ep.value.responses.filter((r) => r.id !== id)
  activeId.value = ep.value.responses[0]!.id
  if (ep.value.sequence) {
    ep.value.sequence.steps = ep.value.sequence.steps.filter((step) => step !== id)
    if (!ep.value.sequence.steps.length) delete ep.value.sequence
  }
}

function makeDefault(id: string) {
  const i = ep.value.responses.findIndex((r) => r.id === id)
  if (i > 0) ep.value.responses.unshift(...ep.value.responses.splice(i, 1))
}

/** JSON check that ignores {{templates}}. */
const jsonState = computed<'ok' | 'bad' | 'na'>(() => {
  const r = active.value
  if (!/json/i.test(r.contentType) || !r.body.trim()) return 'na'
  try {
    JSON.parse(r.body.replace(/\{\{[^{}]*\}\}/g, '0'))
    return 'ok'
  } catch {
    return 'bad'
  }
})

function formatJson() {
  try {
    active.value.body = JSON.stringify(JSON.parse(active.value.body), null, 2)
  } catch {
    /* templates outside strings: leave as is */
  }
}

const bodySize = computed(() => new Blob([active.value.body]).size)
</script>

<template>
  <div class="space-y-6">
    <!-- Route -->
    <div class="grid gap-3 sm:grid-cols-[9rem_1fr]">
      <div>
        <label class="label" :for="`m-${ep.id}`">Method</label>
        <select :id="`m-${ep.id}`" v-model="ep.method" class="field field-sm font-mono font-semibold">
          <option v-for="m in METHODS" :key="m" :value="m">{{ m }}</option>
        </select>
      </div>
      <div class="min-w-0">
        <label class="label" :for="`p-${ep.id}`">Path</label>
        <input
          :id="`p-${ep.id}`"
          v-model="ep.path"
          class="field field-sm mono"
          spellcheck="false"
          placeholder="/users/:id"
          :maxlength="LIMITS.pathLength"
        />
      </div>
    </div>
    <div>
      <label class="label" :for="`d-${ep.id}`">Description</label>
      <input :id="`d-${ep.id}`" v-model="ep.description" class="field field-sm" maxlength="300" placeholder="What this endpoint does (optional)" />
    </div>

    <!-- Responses -->
    <div>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <p class="label !mb-0">Responses</p>
        <p class="text-xs text-faint">First = default · pick others with <code class="font-mono">?__status=</code> or <code class="font-mono">?__response=</code></p>
      </div>
      <div class="mt-2 flex flex-wrap gap-2">
        <button
          v-for="(r, i) in ep.responses"
          :key="r.id"
          type="button"
          class="flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm transition-colors"
          :class="r.id === active.id ? 'border-signal bg-surface-2' : 'border-line hover:border-line-strong'"
          @click="activeId = r.id"
        >
          <StatusBadge :status="r.status" />
          <span class="max-w-32 truncate">{{ r.name }}</span>
          <span v-if="i === 0" class="font-mono text-[0.625rem] tracking-wider text-faint uppercase">default</span>
        </button>
        <button v-if="ep.responses.length < LIMITS.responsesPerEndpoint" type="button" class="btn btn-ghost btn-sm" @click="addResponse">+ Response</button>
      </div>

      <div class="mt-4 space-y-4 rounded-3xl border border-line bg-surface-2/50 p-4 sm:p-5">
        <div class="grid gap-3 sm:grid-cols-[6rem_1fr_1fr]">
          <div>
            <label class="label" :for="`s-${active.id}`">Status</label>
            <input :id="`s-${active.id}`" v-model.number="active.status" type="number" min="200" max="599" class="field field-sm mono" />
          </div>
          <div>
            <label class="label" :for="`n-${active.id}`">Name</label>
            <input :id="`n-${active.id}`" v-model="active.name" class="field field-sm" maxlength="60" />
          </div>
          <div>
            <label class="label" :for="`ct-${active.id}`">Content type</label>
            <input :id="`ct-${active.id}`" v-model="active.contentType" class="field field-sm mono" list="ct-list" spellcheck="false" />
            <datalist id="ct-list">
              <option v-for="c in CONTENT_TYPES" :key="c" :value="c" />
            </datalist>
          </div>
        </div>

        <div>
          <div class="mb-2 flex flex-wrap items-center justify-between gap-2">
            <label class="label !mb-0" :for="`b-${active.id}`">Body</label>
            <div class="flex items-center gap-2">
              <span v-if="jsonState === 'ok'" class="font-mono text-[0.6875rem] text-ok">✓ valid JSON</span>
              <span v-else-if="jsonState === 'bad'" class="font-mono text-[0.6875rem] text-warn">not valid JSON</span>
              <span class="font-mono text-[0.6875rem] text-faint">{{ (bodySize / 1024).toFixed(1) }} / {{ LIMITS.responseBodyBytes / 1024 }} KB</span>
              <button v-if="jsonState === 'ok'" type="button" class="btn btn-ghost btn-sm" @click="formatJson">Format</button>
            </div>
          </div>
          <textarea :id="`b-${active.id}`" v-model="active.body" class="field scroll-thin h-56 resize-y" spellcheck="false" />
          <p class="mt-2 text-xs text-faint" v-pre>
            Templates: {{params.id}} {{query.page || 1}} {{headers.user-agent}} {{body.name}} {{uuid}} {{now}} {{timestamp}} {{randomInt 1 100}}
          </p>
        </div>

        <div>
          <p class="label">Headers</p>
          <HeadersEditor v-model="active.headers" :max="LIMITS.headersPerResponse" />
        </div>

        <div class="flex flex-wrap justify-end gap-2 border-t border-line pt-4">
          <button v-if="ep.responses[0]?.id !== active.id" type="button" class="btn btn-ghost btn-sm" @click="makeDefault(active.id)">Make default</button>
          <button v-if="ep.responses.length > 1" type="button" class="btn btn-danger btn-sm" @click="removeResponse(active.id)">Remove response</button>
        </div>
      </div>
    </div>

    <SequenceEditor v-model="ep" :mock-id="mockId" :token="token" :saved="saved" />

    <!-- Behaviour -->
    <div class="grid gap-4 md:grid-cols-2">
      <div class="rounded-3xl border border-line p-4 sm:p-5">
        <p class="label">Delay</p>
        <div class="seg">
          <button type="button" :class="{ on: ep.delay.mode === 'none' }" @click="ep.delay.mode = 'none'">None</button>
          <button type="button" :class="{ on: ep.delay.mode === 'fixed' }" @click="ep.delay.mode = 'fixed'">Fixed</button>
          <button type="button" :class="{ on: ep.delay.mode === 'random' }" @click="ep.delay.mode = 'random'">Random</button>
        </div>
        <div v-if="ep.delay.mode === 'fixed'" class="mt-3 flex items-center gap-2">
          <input v-model.number="ep.delay.ms" type="number" min="0" :max="LIMITS.maxDelayMs" step="50" class="field field-sm mono w-32" aria-label="Delay in ms" />
          <span class="text-sm text-muted">ms</span>
        </div>
        <div v-else-if="ep.delay.mode === 'random'" class="mt-3 flex items-center gap-2">
          <input v-model.number="ep.delay.min" type="number" min="0" :max="LIMITS.maxDelayMs" step="50" class="field field-sm mono w-28" aria-label="Minimum delay" />
          <span class="text-sm text-muted">to</span>
          <input v-model.number="ep.delay.max" type="number" min="0" :max="LIMITS.maxDelayMs" step="50" class="field field-sm mono w-28" aria-label="Maximum delay" />
          <span class="text-sm text-muted">ms</span>
        </div>
        <p class="mt-3 text-xs text-faint">Max {{ LIMITS.maxDelayMs / 1000 }} s. Override per call with <code class="font-mono">?__delay=ms</code>.</p>
      </div>

      <div class="rounded-3xl border border-line p-4 sm:p-5">
        <div class="flex items-center justify-between">
          <p class="label !mb-0">Error injection</p>
          <span class="font-mono text-sm" :class="ep.error.rate > 0 ? 'text-danger' : 'text-faint'">{{ ep.error.rate }}%</span>
        </div>
        <input v-model.number="ep.error.rate" type="range" min="0" max="100" step="5" class="mt-3 w-full accent-[#fb7185]" aria-label="Error rate" />
        <div class="mt-2 flex items-center gap-2">
          <span class="text-sm text-muted">fail with</span>
          <input v-model.number="ep.error.status" type="number" min="200" max="599" class="field field-sm mono w-24" aria-label="Error status" />
        </div>
        <p class="mt-3 text-xs text-faint">Never applied when a response is picked explicitly with <code class="font-mono">?__status</code>.</p>
      </div>
    </div>

    <TryIt :endpoint="ep" :base-url="baseUrl" />

    <div class="flex flex-wrap justify-end gap-2">
      <button type="button" class="btn btn-ghost btn-sm" @click="$emit('duplicate')">Duplicate endpoint</button>
      <button type="button" class="btn btn-danger btn-sm" @click="$emit('remove')">Delete endpoint</button>
    </div>
  </div>
</template>
