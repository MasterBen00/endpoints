<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { shellQuote } from '../../../shared/curl'
import { LIMITS } from '../../../shared/limits'
import type { CapturedRequest, HookSnapshot } from '../../../shared/types'
import CopyButton from '../../components/CopyButton.vue'
import MethodBadge from '../../components/MethodBadge.vue'
import RequestDetail from '../../components/hook/RequestDetail.vue'
import ResponseSettings from '../../components/hook/ResponseSettings.vue'
import { ApiError, api } from '../../lib/api'
import { bytes, clockTime, daysLeft, flag, timeAgo } from '../../lib/format'
import { hookUrl, hookViewUrl, toolHref } from '../../lib/host'
import { useLive } from '../../lib/live'
import { forgetHook, fragmentParam, rememberHook, savedHooks } from '../../lib/saved'
import { notify } from '../../lib/toast'
import { captureSearch } from '../../lib/webhook-fixture'

const route = useRoute()
const router = useRouter()
const id = computed(() => String(route.params.id))
const key = ref<string | null>(null)
const snap = ref<HookSnapshot | null>(null)
const requests = ref<CapturedRequest[]>([])
const state = ref<'loading' | 'ready' | 'locked' | 'missing'>('loading')
const selectedId = ref<string | null>(null)
const showDetailOnMobile = ref(false)
const panel = ref<'none' | 'response' | 'help'>('none')
const fresh = ref(new Set<string>())
const now = ref(Date.now())
const clock = setInterval(() => (now.value = Date.now()), 15_000)
onBeforeUnmount(() => clearInterval(clock))

const url = computed(() => hookUrl(id.value))
const viewUrl = computed(() => (key.value ? hookViewUrl(id.value, key.value) : ''))

async function load() {
  key.value = fragmentParam('key') ?? savedHooks.value.find((h) => h.id === id.value)?.key ?? null
  if (!key.value) {
    state.value = 'locked'
    return
  }
  try {
    const s = await api.getHook(id.value, key.value)
    snap.value = s
    requests.value = s.requests
    if (!selectedId.value || !requests.value.some((r) => r.id === selectedId.value)) selectedId.value = requests.value[0]?.id ?? null
    rememberHook({ id: id.value, key: key.value, name: savedHooks.value.find((h) => h.id === id.value)?.name ?? `Inspector ${id.value.slice(0, 4)}`, createdAt: s.createdAt })
    if (!route.hash) void router.replace({ hash: `#key=${key.value}` })
    state.value = 'ready'
    live.start()
  } catch (e) {
    state.value = e instanceof ApiError && e.status === 401 ? 'locked' : 'missing'
    if (e instanceof ApiError && e.status === 404) forgetHook(id.value)
  }
}

const live = useLive(
  () => `/api/hooks/${id.value}/live`,
  () => key.value,
  (m) => {
    if (m.type === 'request') {
      requests.value = [m.request, ...requests.value.filter((r) => r.id !== m.request.id)].slice(0, LIMITS.hookRequests)
      fresh.value.add(m.request.id)
      if ((!selectedId.value || follow.value) && filtered.value.some((request) => request.id === m.request.id)) {
        selectedId.value = m.request.id
      } else if (selectedId.value && !requests.value.some((request) => request.id === selectedId.value)) {
        selectedId.value = filtered.value[0]?.id ?? null
      }
      document.title = `(${requests.value.length}) Webhook Inspector`
    } else if (m.type === 'cleared') {
      requests.value = []
      selectedId.value = null
    } else if (m.type === 'response' && snap.value) {
      snap.value.response = m.response
    }
  },
  () => void load(),
)

// ---- filter ---------------------------------------------------------------------------
const search = ref('')
const methodFilter = ref<string>('ALL')
const pathFilter = ref('')
const follow = ref(true)
const methodsSeen = computed(() => [...new Set([
  ...requests.value.map((request) => request.method),
  ...(methodFilter.value === 'ALL' ? [] : [methodFilter.value]),
])])
const paths = computed(() => [...new Set([
  ...requests.value.map((request) => request.path),
  ...(pathFilter.value ? [pathFilter.value] : []),
])].sort())

const routeRequests = computed(() => requests.value.filter(request =>
  (methodFilter.value === 'ALL' || request.method === methodFilter.value)
  && (!pathFilter.value || request.path === pathFilter.value),
))
const indexedRequests = computed(() => routeRequests.value.map(request => ({ request, ...captureSearch(request) })))
const searchCoverage = computed(() => {
  const incomplete = indexedRequests.value.filter(item => item.coverage !== 'complete').length
  return incomplete ? `Body search coverage is partial for ${incomplete} of ${routeRequests.value.length} requests. Large bodies loaded separately and binary bodies are excluded. Truncated bodies may only match their stored text.` : ''
})
const filtered = computed(() => {
  const q = search.value.trim().toLowerCase()
  return q ? indexedRequests.value.filter(item => item.text.includes(q)).map(item => item.request) : routeRequests.value
})

function clearFilters() {
  search.value = ''
  methodFilter.value = 'ALL'
  pathFilter.value = ''
}

const selected = computed(() => requests.value.find((r) => r.id === selectedId.value) ?? null)

function select(r: CapturedRequest) {
  selectedId.value = r.id
  showDetailOnMobile.value = true
  follow.value = r.id === filtered.value[0]?.id
  // On phones the detail replaces the list: bring it into view.
  if (window.innerWidth < 1024) void nextTick(() => detailEl.value?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
}

const detailEl = ref<HTMLElement | null>(null)
function backToList() {
  showDetailOnMobile.value = false
  void nextTick(() => listEl.value?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
}
const listEl = ref<HTMLElement | null>(null)

async function clear() {
  if (!key.value || !confirm('Delete all captured requests?')) return
  try {
    await api.clearHook(id.value, key.value)
    requests.value = []
    selectedId.value = null
  } catch (e) {
    notify((e as Error).message, 'error')
  }
}

async function destroy() {
  if (!key.value || !confirm('Delete this inspector? Its URL stops accepting requests immediately.')) return
  try {
    await api.deleteHook(id.value, key.value)
    forgetHook(id.value)
    notify('Inspector deleted')
    const home = toolHref('hook')
    if (home.internal) void router.push(home.href)
    else window.location.href = home.href
  } catch (e) {
    notify((e as Error).message, 'error')
  }
}

const examples = computed(() => [
  { label: 'GET', cmd: `curl ${shellQuote(`${url.value}/status?source=curl`)}` },
  {
    label: 'POST JSON',
    cmd: `curl -X POST ${shellQuote(`${url.value}/orders`)} \\\n  -H 'Content-Type: application/json' \\\n  -d '{"id":42,"status":"paid","amount":19.99}'`,
  },
  { label: 'POST form', cmd: `curl -X POST ${shellQuote(`${url.value}/form`)} \\\n  -d 'name=Ada' -d 'plan=pro'` },
  { label: 'Binary', cmd: `head -c 64 /dev/urandom | curl -X PUT ${shellQuote(`${url.value}/upload`)} \\\n  -H 'Content-Type: application/octet-stream' --data-binary @-` },
])

onMounted(() => {
  if (requests.value.length) document.title = `(${requests.value.length}) Webhook Inspector`
})
watch(id, load, { immediate: true })
</script>

<template>
  <div v-if="state === 'loading'" class="py-24 text-center text-muted">Loading inspector…</div>

  <div v-else-if="state === 'locked' || state === 'missing'" class="card mx-auto mt-10 max-w-xl p-8 text-center">
    <p class="eyebrow">{{ state === 'locked' ? 'Private link needed' : 'Not found' }}</p>
    <h1 class="mt-3 font-display text-2xl font-semibold">
      {{ state === 'locked' ? 'This inspector needs its private link' : 'This inspector does not exist' }}
    </h1>
    <p class="mt-3 text-muted">
      <template v-if="state === 'locked'">Open the full link ending in <code class="font-mono">#key=…</code> to see captured requests.</template>
      <template v-else>Inspectors are deleted after {{ LIMITS.hookIdleDays }} days without activity, or when their owner deletes them.</template>
    </p>
    <RouterLink :to="toolHref('hook').href" class="btn btn-primary mt-6">Create a new inspector</RouterLink>
  </div>

  <div v-else-if="snap" class="space-y-5">
    <!-- URL card -->
    <section class="card card-glow rise p-5 sm:p-6">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <p class="eyebrow">Your webhook URL · any method, any sub-path</p>
        <span
          class="inline-flex items-center gap-2 font-mono text-[0.6875rem] tracking-[0.14em] uppercase"
          :class="live.state.value === 'live' ? 'text-ok' : 'text-warn'"
          :title="live.state.value === 'live' ? 'New requests appear instantly' : 'Reconnecting…'"
        >
          <span class="size-2 rounded-full" :class="live.state.value === 'live' ? 'pulse-dot bg-up' : 'bg-degraded'" />
          {{ live.state.value === 'live' ? 'Live' : live.state.value === 'connecting' ? 'Connecting' : 'Reconnecting' }}
        </span>
      </div>
      <div class="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
        <code class="min-w-0 flex-1 truncate rounded-full border border-line bg-surface-2 px-4 py-2.5 font-mono text-sm sm:text-base">{{ url }}</code>
        <CopyButton :text="url" label="Copy URL" :small="false" />
      </div>
      <div class="mt-4 flex flex-wrap items-center gap-2">
        <button type="button" class="btn btn-ghost btn-sm" :class="{ '!border-signal': panel === 'response' }" @click="panel = panel === 'response' ? 'none' : 'response'">
          Response · <span class="font-mono">{{ snap.response.status }}</span><span v-if="snap.response.delayMs" class="font-mono text-faint"> +{{ snap.response.delayMs }}ms</span>
        </button>
        <button type="button" class="btn btn-ghost btn-sm" :class="{ '!border-signal': panel === 'help' }" @click="panel = panel === 'help' ? 'none' : 'help'">
          Send a test
        </button>
        <CopyButton :text="viewUrl" label="Copy private link" />
        <span class="flex-1" />
        <button type="button" class="btn btn-ghost btn-sm" :disabled="!requests.length" @click="clear">Clear history</button>
        <button type="button" class="btn btn-danger btn-sm" @click="destroy">Delete</button>
      </div>
      <p class="mt-3 text-xs text-faint">
        🔑 The private link (#key) shows these requests; the webhook URL alone does not. Keeps the last {{ LIMITS.hookRequests }} requests, bodies up to 1 MB.
        Deleted after {{ LIMITS.hookIdleDays }} days without activity ({{ daysLeft(snap.expiresAt) }} left).
      </p>

      <div v-if="panel === 'response'" class="mt-5 border-t border-line pt-5">
        <ResponseSettings
          v-if="key"
          :hook-id="id"
          :hook-key="key"
          :response="snap.response"
          @saved="(r) => (snap!.response = r)"
          @close="panel = 'none'"
        />
      </div>
      <div v-else-if="panel === 'help'" class="mt-5 grid gap-3 border-t border-line pt-5 md:grid-cols-2">
        <div v-for="ex in examples" :key="ex.label" class="min-w-0">
          <div class="mb-1.5 flex items-center justify-between">
            <span class="label !mb-0">{{ ex.label }}</span>
            <CopyButton :text="ex.cmd" icon-only :label="`Copy ${ex.label} example`" />
          </div>
          <pre class="code-box scroll-thin text-xs">{{ ex.cmd }}</pre>
        </div>
      </div>
    </section>

    <!-- Empty -->
    <section v-if="!requests.length" class="card rise !rounded-3xl px-5 py-12 text-center sm:px-10">
      <div class="mx-auto flex size-14 items-center justify-center rounded-full border border-line bg-surface-2">
        <span class="pulse-dot size-3 rounded-full bg-cyan text-cyan" />
      </div>
      <h2 class="mt-5 font-display text-xl font-semibold">Waiting for the first request…</h2>
      <p class="mx-auto mt-2 max-w-md text-sm text-muted">Send anything to your URL. It appears here instantly, no refresh needed.</p>
      <div class="mx-auto mt-6 max-w-2xl text-left">
        <div class="mb-1.5 flex items-center justify-between">
          <span class="label !mb-0">Try it</span>
          <CopyButton :text="examples[1]!.cmd" label="Copy" />
        </div>
        <pre class="code-box scroll-thin text-xs">{{ examples[1]!.cmd }}</pre>
      </div>
    </section>

    <!-- List + detail -->
    <div v-else class="grid gap-5 lg:grid-cols-[22rem_1fr]">
      <aside ref="listEl" class="card scroll-mt-4 self-start !rounded-3xl p-3 lg:sticky lg:top-4" :class="{ 'hidden lg:block': showDetailOnMobile }">
        <div class="space-y-2 p-1">
          <input v-model="search" type="search" class="field field-sm" placeholder="Search path, headers, body…" aria-label="Search requests" />
          <select v-model="pathFilter" class="field field-sm" aria-label="Filter requests by path">
            <option value="">All paths</option>
            <option v-for="path in paths" :key="path" :value="path">{{ path }}</option>
          </select>
          <div class="flex flex-wrap items-center gap-1.5">
            <button
              v-for="m in ['ALL', ...methodsSeen]"
              :key="m"
              type="button"
              class="rounded-full border px-2.5 py-1 font-mono text-[0.6875rem] font-semibold transition-colors"
              :class="methodFilter === m ? 'border-signal bg-surface-2 text-fg' : 'border-line text-muted hover:text-fg'"
              :aria-pressed="methodFilter === m"
              @click="methodFilter = m"
            >
              {{ m }}
            </button>
          </div>
        </div>
        <p class="px-2 pt-2 pb-1 text-xs text-faint">
          {{ filtered.length }} of {{ requests.length }} requests
          <label class="float-right inline-flex items-center gap-1.5">
            <input v-model="follow" type="checkbox" class="accent-[#5b8cff]" /> follow new
          </label>
        </p>
        <p v-if="search.trim() && searchCoverage" class="clear-both px-2 py-1 text-xs text-muted" role="status">{{ searchCoverage }}</p>
        <ul class="scroll-thin max-h-[26rem] overflow-auto lg:max-h-[calc(100dvh-15rem)]">
          <li v-for="r in filtered" :key="r.id" :class="{ 'flash-in': fresh.has(r.id) }" class="rounded-2xl">
            <button
              type="button"
              class="flex w-full items-center gap-2.5 rounded-2xl px-3 py-2.5 text-left transition-colors"
              :class="selectedId === r.id ? 'bg-raised' : 'hover:bg-surface-2'"
              @click="select(r)"
            >
              <MethodBadge :method="r.method" class="!min-w-[3.1rem] shrink-0" />
              <span class="min-w-0 flex-1">
                <span class="block truncate font-mono text-[0.8125rem]">{{ r.path }}<span v-if="r.query" class="text-faint">?{{ r.query }}</span></span>
                <span class="block truncate text-xs text-faint">
                  {{ clockTime(r.ts) }} · {{ bytes(r.size) }}<template v-if="r.country"> · {{ flag(r.country) }} {{ r.country }}</template>
                </span>
              </span>
              <span class="shrink-0 font-mono text-[0.6875rem] text-faint">{{ timeAgo(r.ts, now) }}</span>
            </button>
          </li>
        </ul>
        <p v-if="!filtered.length" class="p-4 text-center text-sm text-muted">
          No requests match.
          <button type="button" class="underline" @click="clearFilters">Clear filters</button>
        </p>
      </aside>

      <section ref="detailEl" class="card min-w-0 scroll-mt-4 !rounded-3xl p-4 sm:p-6" :class="{ 'hidden lg:block': !showDetailOnMobile }">
        <RequestDetail v-if="selected && key" :key="selected.id" :hook-id="id" :hook-key="key" :request="selected" :requests="requests" @back="backToList" @compare="follow = false" />
        <p v-else class="py-16 text-center text-muted">Select a request.</p>
      </section>
    </div>
  </div>
</template>
