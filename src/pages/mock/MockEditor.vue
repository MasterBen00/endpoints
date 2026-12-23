<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import { newEndpoint, shortId } from '../../../shared/defaults'
import { LIMITS } from '../../../shared/limits'
import type { MockDefinition, MockView } from '../../../shared/types'
import CopyButton from '../../components/CopyButton.vue'
import MethodBadge from '../../components/MethodBadge.vue'
import Toggle from '../../components/Toggle.vue'
import EndpointEditor from '../../components/mock/EndpointEditor.vue'
import MockLogPanel from '../../components/mock/MockLogPanel.vue'
import { ApiError, api } from '../../lib/api'
import { daysLeft } from '../../lib/format'
import { mockBaseUrl, mockEditUrl, toolHref } from '../../lib/host'
import { forgetMock, fragmentParam, rememberMock, savedMocks } from '../../lib/saved'
import { notify } from '../../lib/toast'

const route = useRoute()
const router = useRouter()
const id = computed(() => String(route.params.id))
const token = ref<string | null>(null)
const mock = ref<MockView | null>(null)
const draft = ref<MockDefinition | null>(null)
const state = ref<'loading' | 'ready' | 'locked' | 'missing'>('loading')
const tab = ref<'endpoints' | 'log' | 'settings'>('endpoints')
const selectedId = ref<string>('')
const saving = ref(false)
const saveError = ref('')

const baseUrl = computed(() => mockBaseUrl(id.value))
const editUrl = computed(() => (token.value ? mockEditUrl(id.value, token.value) : ''))

function toDef(m: MockView): MockDefinition {
  return JSON.parse(JSON.stringify({ name: m.name, source: m.source, cors: m.cors, endpoints: m.endpoints, strictValidation: m.strictValidation })) as MockDefinition
}
const savedJson = ref('')
const dirty = computed(() => !!draft.value && JSON.stringify(draft.value) !== savedJson.value)

async function load() {
  state.value = 'loading'
  token.value = fragmentParam('edit') ?? savedMocks.value.find((m) => m.id === id.value)?.token ?? null
  if (!token.value) {
    state.value = 'locked'
    return
  }
  try {
    const m = await api.getMock(id.value, token.value)
    mock.value = m
    draft.value = toDef(m)
    savedJson.value = JSON.stringify(draft.value)
    selectedId.value = m.endpoints[0]?.id ?? ''
    rememberMock({ id: m.id, token: token.value, name: m.name, endpoints: m.endpoints.length, createdAt: m.createdAt })
    if (!route.hash) void router.replace({ hash: `#edit=${token.value}` })
    state.value = 'ready'
  } catch (e) {
    state.value = e instanceof ApiError && e.status === 401 ? 'locked' : 'missing'
    if (e instanceof ApiError && e.status === 404) forgetMock(id.value)
  }
}

async function save() {
  if (!draft.value || !token.value || saving.value) return
  saving.value = true
  saveError.value = ''
  try {
    const m = await api.saveMock(id.value, token.value, draft.value)
    mock.value = m
    // keep local ids/order; adopt server-normalised values (paths etc.)
    draft.value = toDef(m)
    savedJson.value = JSON.stringify(draft.value)
    rememberMock({ id: m.id, token: token.value, name: m.name, endpoints: m.endpoints.length, createdAt: m.createdAt })
    notify('Saved. Changes are live.')
  } catch (e) {
    saveError.value = (e as Error).message
    notify((e as Error).message, 'error')
  } finally {
    saving.value = false
  }
}

function revert() {
  if (mock.value) draft.value = toDef(mock.value)
}

const selected = computed({
  get: () => draft.value?.endpoints.find((e) => e.id === selectedId.value) ?? draft.value?.endpoints[0] ?? null,
  set: (v) => {
    if (!draft.value || !v) return
    const i = draft.value.endpoints.findIndex((e) => e.id === v.id)
    if (i >= 0) draft.value.endpoints[i] = v
  },
})

/** The live mock already uses the selected endpoint's sequence, so it can be reset. */
const sequenceSaved = computed(() => {
  const live = mock.value?.endpoints.find((e) => e.id === selected.value?.id)
  return !!live?.sequence && JSON.stringify(live.sequence) === JSON.stringify(selected.value?.sequence)
})

function addEndpoint() {
  if (!draft.value || draft.value.endpoints.length >= LIMITS.endpointsPerMock) return
  const ep = newEndpoint({ path: `/resource-${draft.value.endpoints.length + 1}` })
  draft.value.endpoints.push(ep)
  selectedId.value = ep.id
}

function removeEndpoint() {
  if (!draft.value || !selected.value) return
  const i = draft.value.endpoints.findIndex((e) => e.id === selected.value!.id)
  draft.value.endpoints.splice(i, 1)
  selectedId.value = draft.value.endpoints[Math.max(0, i - 1)]?.id ?? ''
}

function duplicateEndpoint() {
  if (!draft.value || !selected.value || draft.value.endpoints.length >= LIMITS.endpointsPerMock) return
  const copy = JSON.parse(JSON.stringify(selected.value)) as typeof selected.value
  copy.id = shortId()
  const newIds = new Map(copy.responses.map((r) => [r.id, shortId()]))
  copy.responses.forEach((r) => (r.id = newIds.get(r.id)!))
  if (copy.sequence) copy.sequence.steps = copy.sequence.steps.map((step) => newIds.get(step) ?? copy.responses[0]!.id)
  const i = draft.value.endpoints.findIndex((e) => e.id === selected.value!.id)
  draft.value.endpoints.splice(i + 1, 0, copy)
  selectedId.value = copy.id
}

const editorEl = ref<HTMLElement | null>(null)
function pick(id: string) {
  selectedId.value = id
  if (window.innerWidth < 1024) void nextTick(() => editorEl.value?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
}

const filter = ref('')
const visibleEndpoints = computed(() => {
  const q = filter.value.trim().toLowerCase()
  const list = draft.value?.endpoints ?? []
  return q ? list.filter((e) => `${e.method} ${e.path} ${e.description}`.toLowerCase().includes(q)) : list
})

async function deleteMock() {
  if (!token.value || !confirm('Delete this mock for everyone? Its URL stops working immediately.')) return
  try {
    await api.deleteMock(id.value, token.value)
    forgetMock(id.value)
    savedJson.value = JSON.stringify(draft.value)
    notify('Mock deleted')
    const home = toolHref('mock')
    if (home.internal) void router.push(home.href)
    else window.location.href = home.href
  } catch (e) {
    notify((e as Error).message, 'error')
  }
}

// Ctrl/Cmd+S saves; warn before leaving with unsaved changes.
function onKey(e: KeyboardEvent) {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && state.value === 'ready') {
    e.preventDefault()
    void save()
  }
}
function onBeforeUnload(e: BeforeUnloadEvent) {
  if (dirty.value) e.preventDefault()
}
onMounted(() => {
  window.addEventListener('keydown', onKey)
  window.addEventListener('beforeunload', onBeforeUnload)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  window.removeEventListener('beforeunload', onBeforeUnload)
})
onBeforeRouteLeave(() => !dirty.value || confirm('You have unsaved changes. Leave anyway?'))

watch(id, load, { immediate: true })
</script>

<template>
  <div v-if="state === 'loading'" class="py-24 text-center text-muted">Loading mock…</div>

  <div v-else-if="state === 'locked' || state === 'missing'" class="card mx-auto mt-10 max-w-xl p-8 text-center">
    <p class="eyebrow">{{ state === 'locked' ? 'Edit link needed' : 'Not found' }}</p>
    <h1 class="mt-3 font-display text-2xl font-semibold">{{ state === 'locked' ? 'This page needs the secret edit link' : 'This mock does not exist' }}</h1>
    <p class="mt-3 text-muted">
      <template v-if="state === 'locked'">
        Open the full edit link (the one ending in <code class="font-mono">#edit=…</code>). The mock itself still answers at
        <span class="font-mono break-all text-fg">{{ baseUrl }}</span>
      </template>
      <template v-else>It may have expired ({{ LIMITS.mockTtlDays }} days after the last edit) or been deleted.</template>
    </p>
    <RouterLink :to="toolHref('mock').href" class="btn btn-primary mt-6">Create a new mock</RouterLink>
  </div>

  <div v-else-if="draft && mock" class="space-y-5">
    <!-- Header card -->
    <section class="card card-glow rise p-5 sm:p-6">
      <div class="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
        <div class="min-w-0 flex-1">
          <p class="eyebrow">Mock · {{ draft.endpoints.length }} endpoints · expires in {{ daysLeft(mock.expiresAt) }}</p>
          <input
            v-model="draft.name"
            class="mt-2 w-full bg-transparent font-display text-2xl font-semibold tracking-tight outline-none focus:underline focus:decoration-line-strong sm:text-3xl"
            :maxlength="LIMITS.nameLength"
            aria-label="Mock name"
          />
          <div class="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center">
            <span class="label !mb-0 shrink-0">Base URL</span>
            <code class="min-w-0 flex-1 truncate rounded-full border border-line bg-surface-2 px-4 py-2 font-mono text-sm">{{ baseUrl }}</code>
            <CopyButton :text="baseUrl" label="Copy URL" />
          </div>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <CopyButton :text="editUrl" label="Copy edit link" />
          <button v-if="dirty" type="button" class="btn btn-ghost btn-sm" @click="revert">Discard</button>
          <button type="button" class="btn btn-primary btn-sm" :disabled="!dirty || saving" @click="save">
            {{ saving ? 'Saving…' : dirty ? 'Save changes' : 'Saved' }}
          </button>
        </div>
      </div>
      <p class="mt-4 text-xs text-faint">
        🔑 Anyone with the edit link can change this mock. Keep it private; share the base URL instead.
        <span v-if="saveError" class="text-danger"> {{ saveError }}</span>
      </p>
    </section>

    <div class="seg" role="tablist">
      <button type="button" role="tab" :aria-selected="tab === 'endpoints'" :class="{ on: tab === 'endpoints' }" @click="tab = 'endpoints'">Endpoints</button>
      <button type="button" role="tab" :aria-selected="tab === 'log'" :class="{ on: tab === 'log' }" @click="tab = 'log'">Request log</button>
      <button type="button" role="tab" :aria-selected="tab === 'settings'" :class="{ on: tab === 'settings' }" @click="tab = 'settings'">Settings</button>
    </div>

    <!-- Endpoints -->
    <div v-show="tab === 'endpoints'" class="grid gap-5 lg:grid-cols-[20rem_1fr]">
      <aside class="card self-start !rounded-3xl p-3 lg:sticky lg:top-4">
        <div class="flex gap-2 p-1">
          <input v-model="filter" class="field field-sm min-w-0 flex-1" placeholder="Filter endpoints" aria-label="Filter endpoints" />
          <button type="button" class="btn btn-primary btn-sm !px-3" title="Add endpoint" aria-label="Add endpoint" @click="addEndpoint">+</button>
        </div>
        <ul class="scroll-thin mt-1 max-h-[22rem] overflow-auto lg:max-h-[calc(100dvh-14rem)]">
          <li v-for="ep in visibleEndpoints" :key="ep.id">
            <button
              type="button"
              class="flex w-full items-center gap-2.5 rounded-2xl px-3 py-2.5 text-left transition-colors"
              :class="selected?.id === ep.id ? 'bg-raised' : 'hover:bg-surface-2'"
              @click="pick(ep.id)"
            >
              <MethodBadge :method="ep.method" class="!min-w-[3.1rem] shrink-0" />
              <span class="min-w-0 flex-1">
                <span class="block truncate font-mono text-[0.8125rem]">{{ ep.path }}</span>
                <span v-if="ep.description" class="block truncate text-xs text-faint">{{ ep.description }}</span>
              </span>
              <span v-if="ep.error.rate" class="font-mono text-[0.625rem] text-danger" title="Error injection">{{ ep.error.rate }}%</span>
              <span v-if="ep.delay.mode !== 'none'" class="text-faint" title="Delayed">⏱</span>
            </button>
          </li>
        </ul>
        <p v-if="!draft.endpoints.length" class="p-4 text-sm text-muted">No endpoints. Add one with +.</p>
      </aside>

      <section ref="editorEl" class="card min-w-0 scroll-mt-4 !rounded-3xl p-4 sm:p-6">
        <EndpointEditor
          v-if="selected"
          :key="selected.id"
          v-model="selected"
          :base-url="baseUrl"
          :mock-id="id"
          :token="token"
          :saved="sequenceSaved"
          @remove="removeEndpoint"
          @duplicate="duplicateEndpoint"
        />
        <p v-else class="py-16 text-center text-muted">Select or add an endpoint.</p>
      </section>
    </div>

    <!-- Log -->
    <section v-if="tab === 'log' && token" class="card !rounded-3xl p-4 sm:p-6">
      <MockLogPanel :mock-id="id" :token="token" :endpoints="draft.endpoints" />
    </section>

    <!-- Settings -->
    <section v-if="tab === 'settings'" class="grid gap-5 lg:grid-cols-2">
      <div class="card !rounded-3xl p-5 sm:p-6">
        <div class="flex items-center justify-between gap-4">
          <div>
            <h2 class="font-display text-lg font-semibold">CORS</h2>
            <p class="text-sm text-muted">Let browsers on other origins call this mock. Preflight OPTIONS requests are answered automatically.</p>
          </div>
          <Toggle v-model="draft.cors.enabled" label="Enable CORS" />
        </div>
        <div class="mt-5 space-y-4" :class="{ 'pointer-events-none opacity-50': !draft.cors.enabled }">
          <div>
            <label class="label" for="cors-origins">Allowed origins</label>
            <input id="cors-origins" v-model="draft.cors.origins" class="field field-sm mono" placeholder="* or https://app.example.com, http://localhost:3000" />
          </div>
          <div>
            <label class="label" for="cors-headers">Allowed request headers</label>
            <input id="cors-headers" v-model="draft.cors.allowHeaders" class="field field-sm mono" placeholder="* (echo what the browser asks for)" />
          </div>
          <div class="flex flex-wrap items-center gap-6">
            <label class="flex items-center gap-3 text-sm">
              <Toggle v-model="draft.cors.credentials" label="Allow credentials" />
              Allow credentials
            </label>
            <label class="flex items-center gap-2 text-sm">
              Max age
              <input v-model.number="draft.cors.maxAge" type="number" min="0" max="86400" class="field field-sm mono w-28" />
              s
            </label>
          </div>
        </div>
      </div>
      <div class="card !rounded-3xl p-5 sm:p-6">
        <h2 class="font-display text-lg font-semibold">Limits &amp; lifetime</h2>
        <div v-if="draft.endpoints.some(endpoint => endpoint.contract)" class="mt-4 space-y-1">
          <div class="flex items-center justify-between gap-4">
            <p class="font-semibold">Strict request validation</p>
            <Toggle :model-value="draft.strictValidation === true" label="Reject request contract mismatches" @update:model-value="draft.strictValidation = $event" />
          </div>
          <p class="text-sm text-muted">Imported checks report mismatches in the request log. Enable strict validation to reject mismatched requests.</p>
        </div>
        <ul class="mt-3 space-y-1.5 text-sm text-muted">
          <li>Lives {{ LIMITS.mockTtlDays }} days after the last save (now: {{ daysLeft(mock.expiresAt) }} left)</li>
          <li>Up to {{ LIMITS.endpointsPerMock }} endpoints, {{ LIMITS.responsesPerEndpoint }} responses each, {{ LIMITS.responseBodyBytes / 1024 }} KB per body</li>
          <li>About 120 calls per minute; delays up to {{ LIMITS.maxDelayMs / 1000 }} s</li>
          <li>Edits can take up to a minute to reach every Cloudflare location</li>
        </ul>
        <div class="mt-6 rounded-3xl border border-[rgb(251_113_133/0.3)] p-4">
          <p class="font-semibold text-danger">Delete mock</p>
          <p class="mt-1 text-sm text-muted">The URL stops working and the log is erased. This cannot be undone.</p>
          <button type="button" class="btn btn-danger btn-sm mt-3" @click="deleteMock">Delete this mock</button>
        </div>
      </div>
    </section>

    <!-- Sticky save bar when there are changes -->
    <Transition enter-from-class="opacity-0 translate-y-4" leave-to-class="opacity-0 translate-y-4" enter-active-class="transition" leave-active-class="transition">
      <div v-if="dirty" class="fixed inset-x-0 bottom-4 z-40 flex justify-center px-4">
        <div class="card flex items-center gap-3 !rounded-full py-2 pr-2 pl-5">
          <span class="text-sm text-muted">Unsaved changes</span>
          <button type="button" class="btn btn-ghost btn-sm" @click="revert">Discard</button>
          <button type="button" class="btn btn-primary btn-sm" :disabled="saving" @click="save">{{ saving ? 'Saving…' : 'Save' }}</button>
        </div>
      </div>
    </Transition>
  </div>
</template>
