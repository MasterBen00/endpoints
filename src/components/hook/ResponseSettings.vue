<script setup lang="ts">
import { ref, watch } from 'vue'
import { DEFAULT_HOOK_RESPONSE } from '../../../shared/defaults'
import { LIMITS } from '../../../shared/limits'
import type { HookResponseConfig } from '../../../shared/types'
import { api } from '../../lib/api'
import { notify } from '../../lib/toast'
import HeadersEditor from '../HeadersEditor.vue'

const props = defineProps<{ hookId: string; hookKey: string; response: HookResponseConfig }>()
const emit = defineEmits<{ saved: [HookResponseConfig]; close: [] }>()

const draft = ref<HookResponseConfig>(JSON.parse(JSON.stringify(props.response)) as HookResponseConfig)
watch(
  () => props.response,
  (r) => (draft.value = JSON.parse(JSON.stringify(r)) as HookResponseConfig),
)
const saving = ref(false)

const PRESETS: { label: string; cfg: Partial<HookResponseConfig> }[] = [
  { label: '200 JSON', cfg: { status: 200, contentType: 'application/json', body: '{"ok":true}' } },
  { label: '204 empty', cfg: { status: 204, contentType: 'text/plain', body: '' } },
  { label: '200 text', cfg: { status: 200, contentType: 'text/plain', body: 'OK' } },
  { label: '500 error', cfg: { status: 500, contentType: 'application/json', body: '{"error":"internal"}' } },
  { label: '429 retry', cfg: { status: 429, contentType: 'application/json', body: '{"error":"slow down"}', headers: [['Retry-After', '30']] } },
]

async function save() {
  saving.value = true
  try {
    const cfg = await api.setHookResponse(props.hookId, props.hookKey, draft.value)
    emit('saved', cfg)
    notify('Response saved. New requests get it right away.')
  } catch (e) {
    notify((e as Error).message, 'error')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div class="space-y-4">
    <div class="flex flex-wrap gap-2">
      <button v-for="p in PRESETS" :key="p.label" type="button" class="chip hover:text-fg" @click="draft = { ...draft, headers: [], ...p.cfg }">
        {{ p.label }}
      </button>
    </div>
    <div class="grid gap-3 sm:grid-cols-[6rem_1fr_8rem]">
      <div>
        <label class="label" for="hr-status">Status</label>
        <input id="hr-status" v-model.number="draft.status" type="number" min="100" max="599" class="field field-sm mono" />
      </div>
      <div>
        <label class="label" for="hr-ct">Content type</label>
        <input id="hr-ct" v-model="draft.contentType" class="field field-sm mono" spellcheck="false" />
      </div>
      <div>
        <label class="label" for="hr-delay">Delay (ms)</label>
        <input id="hr-delay" v-model.number="draft.delayMs" type="number" min="0" :max="LIMITS.maxDelayMs" step="100" class="field field-sm mono" />
      </div>
    </div>
    <div>
      <label class="label" for="hr-body">Body</label>
      <textarea id="hr-body" v-model="draft.body" class="field scroll-thin h-32 resize-y" spellcheck="false" />
    </div>
    <div>
      <p class="label">Headers</p>
      <HeadersEditor v-model="draft.headers" />
    </div>
    <p class="text-xs text-faint">
      Served as an API response only (with <code class="font-mono">Content-Security-Policy: sandbox</code>), never as a page on this site. Set-Cookie and CSP headers are ignored.
    </p>
    <div class="flex flex-wrap justify-end gap-2">
      <button type="button" class="btn btn-ghost btn-sm" @click="draft = JSON.parse(JSON.stringify(DEFAULT_HOOK_RESPONSE))">Reset to default</button>
      <button type="button" class="btn btn-ghost btn-sm" @click="emit('close')">Close</button>
      <button type="button" class="btn btn-primary btn-sm" :disabled="saving" @click="save">{{ saving ? 'Saving…' : 'Save response' }}</button>
    </div>
  </div>
</template>
