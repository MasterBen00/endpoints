<script setup lang="ts">
import { ref, watch } from 'vue'
import { PRESETS, checkSignature, type CustomHmac, type HmacCheck, type HmacPreset } from '../../../shared/hmac'
import type { Header } from '../../../shared/types'

const props = defineProps<{ headers: Header[]; body: Uint8Array }>()

function guess(): HmacPreset {
  const names = props.headers.map(([k]) => k.toLowerCase())
  if (names.includes('stripe-signature')) return 'stripe'
  if (names.includes('x-hub-signature-256')) return 'github'
  if (names.includes('x-slack-signature')) return 'slack'
  if (names.includes('x-shopify-hmac-sha256')) return 'shopify'
  return 'github'
}

const preset = ref<HmacPreset>(guess())
const secret = ref('')
const custom = ref<CustomHmac>({ header: 'X-Signature', algo: 'SHA-256', encoding: 'hex', prefix: 'sha256=' })
const result = ref<HmacCheck | null>(null)
const error = ref('')

async function run() {
  error.value = ''
  if (!secret.value) {
    result.value = null
    return
  }
  try {
    result.value = await checkSignature(preset.value, secret.value, props.headers, props.body, custom.value)
  } catch (e) {
    error.value = (e as Error).message
  }
}

watch([preset, secret, custom, () => props.body], run, { deep: true })
watch(
  () => props.headers,
  () => (preset.value = guess()),
)
</script>

<template>
  <div class="space-y-4">
    <div class="flex flex-wrap gap-2">
      <button
        v-for="(p, k) in PRESETS"
        :key="k"
        type="button"
        class="rounded-full border px-3 py-1.5 text-sm transition-colors"
        :class="preset === k ? 'border-signal bg-surface-2' : 'border-line hover:border-line-strong'"
        @click="preset = k"
      >
        {{ p.label }}
      </button>
      <button
        type="button"
        class="rounded-full border px-3 py-1.5 text-sm transition-colors"
        :class="preset === 'custom' ? 'border-signal bg-surface-2' : 'border-line hover:border-line-strong'"
        @click="preset = 'custom'"
      >
        Custom
      </button>
    </div>
    <p v-if="preset !== 'custom'" class="text-xs text-muted">
      <span class="font-mono text-fg">{{ PRESETS[preset].header }}</span> · {{ PRESETS[preset].hint }}
    </p>
    <div v-else class="grid gap-3 sm:grid-cols-4">
      <div class="sm:col-span-2">
        <label class="label" for="hm-h">Header</label>
        <input id="hm-h" v-model="custom.header" class="field field-sm mono" />
      </div>
      <div>
        <label class="label" for="hm-a">Algorithm</label>
        <select id="hm-a" v-model="custom.algo" class="field field-sm">
          <option>SHA-256</option>
          <option>SHA-1</option>
          <option>SHA-512</option>
        </select>
      </div>
      <div>
        <label class="label" for="hm-e">Encoding</label>
        <select id="hm-e" v-model="custom.encoding" class="field field-sm">
          <option value="hex">hex</option>
          <option value="base64">base64</option>
        </select>
      </div>
      <div class="sm:col-span-2">
        <label class="label" for="hm-p">Prefix to strip</label>
        <input id="hm-p" v-model="custom.prefix" class="field field-sm mono" placeholder="sha256=" />
      </div>
    </div>
    <div>
      <label class="label" for="hm-secret">Signing secret</label>
      <input id="hm-secret" v-model="secret" type="password" autocomplete="off" class="field field-sm mono" placeholder="whsec_… (stays in your browser)" />
    </div>
    <p v-if="error" class="text-sm text-danger">{{ error }}</p>
    <div v-if="result" class="space-y-2 rounded-2xl border p-4 text-sm" :class="result.valid ? 'border-[rgb(163_230_53/0.4)]' : 'border-[rgb(251_113_133/0.4)]'">
      <p class="font-semibold" :class="result.valid ? 'text-ok' : 'text-danger'">
        {{ result.valid ? '✓ Signature matches' : result.received.length ? '✗ Signature does not match' : '✗ No signature header found' }}
      </p>
      <p v-if="result.note" class="text-xs text-muted">{{ result.note }}</p>
      <div class="grid gap-1 font-mono text-xs break-all">
        <span><span class="text-faint">expected </span>{{ result.expected }}</span>
        <span v-for="(r, i) in result.received" :key="i"><span class="text-faint">received </span>{{ r }}</span>
      </div>
    </div>
    <p class="text-xs text-faint">Computed locally with WebCrypto; the secret is never sent anywhere.</p>
  </div>
</template>
