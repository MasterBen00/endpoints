<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue'
import { useRouter } from 'vue-router'
import { DEFAULT_CORS, starterEndpoints } from '../../../shared/defaults'
import { LIMITS } from '../../../shared/limits'
import type { GenerateResult } from '../../../shared/openapi'
import type { MockEndpoint } from '../../../shared/types'
import MethodBadge from '../../components/MethodBadge.vue'
import StatusBadge from '../../components/StatusBadge.vue'
import { api } from '../../lib/api'
import { bytes, timeAgo } from '../../lib/format'
import { mockEditPath, mockBaseUrl } from '../../lib/host'
import { forgetMock, rememberMock, savedMocks } from '../../lib/saved'
import { notify } from '../../lib/toast'
import { SAMPLE_SPEC } from './sampleSpec'

const router = useRouter()
const mode = ref<'openapi' | 'manual'>('openapi')

// ---- OpenAPI import ----------------------------------------------------------------
const specText = ref('')
const includeBase = ref(true)
const result = shallowRef<GenerateResult | null>(null)
const parseError = ref('')
const generating = ref(false)
const name = ref('')
const creating = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)

async function generate() {
  parseError.value = ''
  result.value = null
  generating.value = true
  try {
    const [{ load }, { generateFromSpec, parseSpecText }] = await Promise.all([import('js-yaml'), import('../../../shared/openapi')])
    const r = generateFromSpec(parseSpecText(specText.value, load), { includeBasePath: includeBase.value })
    result.value = r
    name.value = r.title
  } catch (e) {
    parseError.value = (e as Error).message
  } finally {
    generating.value = false
  }
}

function useSample() {
  specText.value = SAMPLE_SPEC
  void generate()
}

async function onFile(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0]
  if (!file) return
  if (file.size > LIMITS.specBytes) {
    parseError.value = `That file is ${bytes(file.size)}; the limit is ${bytes(LIMITS.specBytes)}.`
    return
  }
  specText.value = await file.text()
  void generate()
}

const specSize = computed(() => new Blob([specText.value]).size)

// ---- create --------------------------------------------------------------------------
async function create(endpoints: MockEndpoint[], source: 'openapi' | 'manual', title: string) {
  creating.value = true
  try {
    const { id, token, mock } = await api.createMock({ name: title.trim() || 'Untitled mock', source, cors: DEFAULT_CORS, endpoints })
    rememberMock({ id, token, name: mock.name, endpoints: mock.endpoints.length, createdAt: mock.createdAt })
    await router.push({ path: mockEditPath(id), hash: `#edit=${token}` })
  } catch (e) {
    notify((e as Error).message, 'error')
  } finally {
    creating.value = false
  }
}

const manualName = ref('My API')
const manualStart = ref<'starter' | 'blank'>('starter')

function createManual() {
  const eps = manualStart.value === 'starter' ? starterEndpoints() : starterEndpoints().slice(0, 1)
  void create(eps, 'manual', manualName.value)
}

function open(id: string, token: string) {
  void router.push({ path: mockEditPath(id), hash: `#edit=${token}` })
}
</script>

<template>
  <section class="rise pt-4 sm:pt-8">
    <p class="eyebrow">API Mock Server</p>
    <h1 class="mt-3 max-w-3xl font-display text-4xl leading-[1.05] font-semibold tracking-tight sm:text-5xl">
      Mock any API <span class="text-gradient">in seconds.</span>
    </h1>
    <p class="mt-4 max-w-2xl text-muted sm:text-lg">
      Paste an OpenAPI or Swagger spec, or sketch endpoints by hand. You get a live base URL with realistic data, delays, failure injection and a request log.
      No account: a secret edit link is all you need.
    </p>
    <div class="mt-5 flex flex-wrap gap-2">
      <span class="chip">OpenAPI 3 · Swagger 2</span>
      <span class="chip">:params &amp; templating</span>
      <span class="chip">Delays &amp; error rates</span>
      <span class="chip">CORS ready</span>
      <span class="chip">Live request log</span>
    </div>
  </section>

  <section class="card card-glow rise mt-8 p-4 sm:p-7" style="animation-delay: 60ms">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="seg" role="tablist">
        <button type="button" role="tab" :aria-selected="mode === 'openapi'" :class="{ on: mode === 'openapi' }" @click="mode = 'openapi'">
          Import OpenAPI
        </button>
        <button type="button" role="tab" :aria-selected="mode === 'manual'" :class="{ on: mode === 'manual' }" @click="mode = 'manual'">
          Build manually
        </button>
      </div>
      <p class="text-xs text-faint">Mocks last {{ LIMITS.mockTtlDays }} days after the last edit.</p>
    </div>

    <!-- OpenAPI -->
    <div v-if="mode === 'openapi'" class="mt-5 grid gap-5 lg:grid-cols-2">
      <div class="min-w-0">
        <div class="mb-2 flex flex-wrap items-center justify-between gap-2">
          <label for="spec" class="label !mb-0">OpenAPI / Swagger (YAML or JSON)</label>
          <div class="flex gap-2">
            <button type="button" class="btn btn-ghost btn-sm" @click="useSample">Use sample</button>
            <button type="button" class="btn btn-ghost btn-sm" @click="fileInput?.click()">Upload file</button>
            <input ref="fileInput" type="file" accept=".yaml,.yml,.json,application/json,text/yaml" class="hidden" @change="onFile" />
          </div>
        </div>
        <textarea
          id="spec"
          v-model="specText"
          class="field scroll-thin h-80 resize-y lg:h-[26rem]"
          spellcheck="false"
          placeholder="openapi: 3.0.3&#10;info:&#10;  title: My API&#10;paths:&#10;  /users/{id}:&#10;    get: …"
        />
        <div class="mt-3 flex flex-wrap items-center justify-between gap-3">
          <label class="flex items-center gap-2 text-sm text-muted">
            <input v-model="includeBase" type="checkbox" class="accent-[#5b8cff]" />
            Keep the server base path (e.g. /v1)
          </label>
          <span class="font-mono text-xs text-faint">{{ bytes(specSize) }} / {{ bytes(LIMITS.specBytes) }}</span>
        </div>
        <button type="button" class="btn btn-primary mt-4 w-full sm:w-auto" :disabled="!specText.trim() || generating" @click="generate">
          {{ generating ? 'Reading spec…' : 'Generate endpoints' }}
        </button>
        <p v-if="parseError" class="mt-3 rounded-2xl border border-[rgb(251_113_133/0.3)] bg-[rgb(251_113_133/0.08)] px-4 py-3 text-sm text-danger">
          {{ parseError }}
        </p>
      </div>

      <div class="min-w-0">
        <div v-if="!result" class="flex h-full min-h-56 flex-col items-center justify-center rounded-3xl border border-dashed border-line-strong p-8 text-center">
          <p class="font-display text-lg font-semibold">Preview appears here</p>
          <p class="mt-2 max-w-xs text-sm text-muted">
            Every operation becomes an endpoint. Examples from the spec are used as-is; anything else gets realistic fake data from the schema.
          </p>
          <button type="button" class="btn btn-ghost btn-sm mt-5" @click="useSample">Try the Bookshop sample</button>
        </div>
        <div v-else>
          <div class="flex flex-wrap items-baseline justify-between gap-2">
            <p class="label !mb-0">{{ result.endpoints.length }} endpoints · {{ result.flavor }}</p>
            <p v-if="result.basePath" class="font-mono text-xs text-faint">base {{ result.basePath }}</p>
          </div>
          <ul class="scroll-thin mt-2 max-h-72 divide-y divide-line overflow-auto rounded-3xl border border-line bg-surface-2">
            <li v-for="ep in result.endpoints" :key="ep.id" class="flex items-center gap-3 px-4 py-2.5">
              <MethodBadge :method="ep.method" />
              <span class="min-w-0 flex-1 truncate font-mono text-sm">{{ ep.path }}</span>
              <span class="hidden gap-1 sm:flex">
                <StatusBadge v-for="r in ep.responses.slice(0, 3)" :key="r.id" :status="r.status" />
              </span>
            </li>
          </ul>
          <ul v-if="result.warnings.length" class="mt-3 space-y-1 text-sm text-warn">
            <li v-for="w in result.warnings" :key="w">⚠ {{ w }}</li>
          </ul>
          <label for="mock-name" class="label mt-5">Name</label>
          <input id="mock-name" v-model="name" class="field" :maxlength="LIMITS.nameLength" />
          <button
            type="button"
            class="btn btn-primary mt-4 w-full"
            :disabled="creating || !result.endpoints.length"
            @click="create(result.endpoints, 'openapi', name)"
          >
            {{ creating ? 'Creating…' : `Create mock with ${result.endpoints.length} endpoints` }}
          </button>
        </div>
      </div>
    </div>

    <!-- Manual -->
    <div v-else class="mt-5 grid gap-6 lg:grid-cols-[1fr_1.1fr]">
      <div>
        <label for="manual-name" class="label">Name</label>
        <input id="manual-name" v-model="manualName" class="field" :maxlength="LIMITS.nameLength" />
        <p class="label mt-5">Start with</p>
        <div class="grid gap-2 sm:grid-cols-2">
          <button
            type="button"
            class="rounded-3xl border p-4 text-left transition-colors"
            :class="manualStart === 'starter' ? 'border-signal bg-surface-2' : 'border-line hover:border-line-strong'"
            @click="manualStart = 'starter'"
          >
            <span class="font-semibold">A small users API</span>
            <span class="mt-1 block text-sm text-muted">3 endpoints showing params, templating, a 404 variant, delay and 10% errors.</span>
          </button>
          <button
            type="button"
            class="rounded-3xl border p-4 text-left transition-colors"
            :class="manualStart === 'blank' ? 'border-signal bg-surface-2' : 'border-line hover:border-line-strong'"
            @click="manualStart = 'blank'"
          >
            <span class="font-semibold">One endpoint</span>
            <span class="mt-1 block text-sm text-muted">A single GET /users to edit into whatever you need.</span>
          </button>
        </div>
        <button type="button" class="btn btn-primary mt-5 w-full sm:w-auto" :disabled="creating" @click="createManual">
          {{ creating ? 'Creating…' : 'Create mock and edit endpoints' }}
        </button>
      </div>
      <div class="rounded-3xl border border-line bg-surface-2 p-5 text-sm">
        <p class="label">In the editor you can set, per endpoint</p>
        <ul class="mt-3 space-y-2.5 text-muted">
          <li><span class="text-fg">Method &amp; path</span> with <code class="font-mono text-fg">:params</code> and a trailing <code class="font-mono text-fg">*</code></li>
          <li><span class="text-fg">Responses</span>: status, headers and body. The first is the default; pick others with <code class="font-mono text-fg">?__status=404</code> or <code class="font-mono text-fg">X-Mock-Response</code></li>
          <li><span class="text-fg">Templating</span>: <code class="font-mono text-fg" v-pre>{{params.id}} {{query.q}} {{body.name}} {{uuid}} {{now}}</code></li>
          <li><span class="text-fg">Delay</span>: fixed or random range, up to 10 s</li>
          <li><span class="text-fg">Error injection</span>: fail X% of calls with a status of your choice</li>
        </ul>
      </div>
    </div>
  </section>

  <section v-if="savedMocks.length" class="rise mt-10" style="animation-delay: 120ms">
    <div class="flex items-baseline justify-between">
      <h2 class="font-display text-xl font-semibold">Your mocks</h2>
      <p class="text-xs text-faint">Remembered in this browser only</p>
    </div>
    <ul class="mt-4 grid gap-3 md:grid-cols-2">
      <li v-for="m in savedMocks" :key="m.id" class="card flex items-center gap-4 !rounded-3xl p-4">
        <button type="button" class="min-w-0 flex-1 text-left" @click="open(m.id, m.token)">
          <span class="block truncate font-semibold">{{ m.name }}</span>
          <span class="block truncate font-mono text-xs text-faint">{{ mockBaseUrl(m.id) }}</span>
          <span class="mt-1 block text-xs text-muted">{{ m.endpoints }} endpoints · created {{ timeAgo(m.createdAt) }}</span>
        </button>
        <button type="button" class="btn btn-ghost btn-sm" title="Remove from this list (the mock keeps working)" @click="forgetMock(m.id)">Forget</button>
      </li>
    </ul>
  </section>
</template>
