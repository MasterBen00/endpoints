<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { bytes as fmtBytes, decodeText, hexDump } from '../../lib/format'
import CopyButton from '../CopyButton.vue'
import JsonView from '../JsonView.vue'

const props = defineProps<{ body: Uint8Array; contentType: string; truncated: boolean; size: number }>()

type View = 'pretty' | 'form' | 'raw' | 'hex'

const text = computed(() => decodeText(props.body))
const json = computed(() => {
  if (text.value === null || !text.value.trim()) return null
  if (!/json/i.test(props.contentType) && !/^\s*[[{]/.test(text.value)) return null
  try {
    return JSON.stringify(JSON.parse(text.value), null, 2)
  } catch {
    return null
  }
})

interface Part {
  name: string
  filename: string | null
  contentType: string | null
  value: string
}

const form = computed<{ kind: 'urlencoded'; fields: [string, string][] } | { kind: 'multipart'; parts: Part[] } | null>(() => {
  if (text.value === null && !/multipart/i.test(props.contentType)) return null
  if (/application\/x-www-form-urlencoded/i.test(props.contentType) && text.value !== null) {
    return { kind: 'urlencoded', fields: [...new URLSearchParams(text.value)] }
  }
  const m = props.contentType.match(/multipart\/form-data;.*boundary="?([^";]+)"?/i)
  if (m) {
    const raw = new TextDecoder().decode(props.body)
    const parts: Part[] = []
    for (const chunk of raw.split(`--${m[1]}`)) {
      const c = chunk.replace(/^\r?\n/, '')
      if (!c.trim() || c.startsWith('--')) continue
      const split = c.indexOf('\r\n\r\n') >= 0 ? c.indexOf('\r\n\r\n') : c.indexOf('\n\n')
      if (split < 0) continue
      const head = c.slice(0, split)
      const value = c.slice(split).replace(/^\r?\n\r?\n/, '').replace(/\r?\n$/, '')
      const disp = head.match(/content-disposition:[^\r\n]*/i)?.[0] ?? ''
      parts.push({
        name: disp.match(/name="([^"]*)"/i)?.[1] ?? '?',
        filename: disp.match(/filename="([^"]*)"/i)?.[1] ?? null,
        contentType: head.match(/content-type:\s*([^\r\n]*)/i)?.[1] ?? null,
        value: value.length > 2000 ? `${value.slice(0, 2000)}…` : value,
      })
    }
    return { kind: 'multipart', parts }
  }
  return null
})

const views = computed<{ id: View; label: string }[]>(() => {
  const v: { id: View; label: string }[] = []
  if (json.value) v.push({ id: 'pretty', label: 'JSON' })
  if (form.value) v.push({ id: 'form', label: 'Form' })
  if (text.value !== null) v.push({ id: 'raw', label: 'Raw' })
  v.push({ id: 'hex', label: 'Hex' })
  return v
})

const view = ref<View>('raw')
watch(
  views,
  (v) => {
    if (!v.some((x) => x.id === view.value)) view.value = v[0]!.id
  },
  { immediate: true },
)
watch(
  () => props.body,
  () => (view.value = views.value[0]!.id),
  { immediate: true },
)

const copyText = computed(() => (view.value === 'pretty' && json.value ? json.value : view.value === 'hex' ? hexDump(props.body) : (text.value ?? '')))
</script>

<template>
  <div>
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="flex items-center gap-3">
        <p class="label !mb-0">Body</p>
        <span class="font-mono text-xs text-faint">{{ fmtBytes(size) }}<template v-if="contentType"> · {{ contentType.split(';')[0] }}</template></span>
      </div>
      <div v-if="body.length" class="flex items-center gap-2">
        <div class="seg !p-0.5">
          <button v-for="v in views" :key="v.id" type="button" class="!px-3 !py-1 !text-xs" :class="{ on: view === v.id }" @click="view = v.id">
            {{ v.label }}
          </button>
        </div>
        <CopyButton :text="() => copyText" icon-only label="Copy body" />
      </div>
    </div>
    <p v-if="truncated" class="mt-2 text-xs text-warn">Body was larger than 1 MB; only the first 1 MB was kept.</p>
    <p v-if="!body.length" class="mt-2 rounded-2xl border border-dashed border-line px-4 py-3 text-sm text-faint">No body</p>
    <div v-else class="mt-2">
      <JsonView v-if="view === 'pretty' && json" :text="json" />
      <template v-else-if="view === 'form' && form">
        <div class="overflow-x-auto rounded-2xl border border-line">
          <table v-if="form.kind === 'urlencoded'" class="kv">
            <tbody>
              <tr v-for="([k, v], i) in form.fields" :key="i">
                <td>{{ k }}</td>
                <td>{{ v }}</td>
              </tr>
            </tbody>
          </table>
          <table v-else class="kv">
            <tbody>
              <tr v-for="(p, i) in form.parts" :key="i">
                <td>
                  {{ p.name }}
                  <span v-if="p.filename" class="block text-[0.6875rem] text-faint">📎 {{ p.filename }}</span>
                </td>
                <td>
                  <span v-if="p.contentType" class="mb-1 block text-[0.6875rem] text-faint">{{ p.contentType }}</span>
                  <span class="whitespace-pre-wrap">{{ p.value }}</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>
      <pre v-else-if="view === 'raw'" class="code-box wrap scroll-thin max-h-[28rem]">{{ text }}</pre>
      <pre v-else class="code-box scroll-thin max-h-[28rem] text-[0.75rem]">{{ hexDump(body) }}</pre>
    </div>
  </div>
</template>
