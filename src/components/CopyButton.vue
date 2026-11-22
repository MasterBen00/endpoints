<script setup lang="ts">
import { ref } from 'vue'

const props = withDefaults(defineProps<{ text: string | (() => string); label?: string; small?: boolean; iconOnly?: boolean }>(), {
  label: 'Copy',
  small: true,
  iconOnly: false,
})
const copied = ref(false)
let t: ReturnType<typeof setTimeout> | undefined

async function copy() {
  const value = typeof props.text === 'function' ? props.text() : props.text
  try {
    await navigator.clipboard.writeText(value)
  } catch {
    const ta = document.createElement('textarea')
    ta.value = value
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    document.execCommand('copy')
    ta.remove()
  }
  copied.value = true
  clearTimeout(t)
  t = setTimeout(() => (copied.value = false), 1600)
}
</script>

<template>
  <button type="button" class="btn btn-ghost" :class="{ 'btn-sm': small, '!px-2.5': iconOnly }" :title="label" :aria-label="label" @click="copy">
    <svg v-if="!copied" viewBox="0 0 24 24" class="size-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <rect x="9" y="9" width="12" height="12" rx="3" />
      <path d="M5 15V6a3 3 0 0 1 3-3h9" />
    </svg>
    <svg v-else viewBox="0 0 24 24" class="size-4 text-ok" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
      <path d="m5 12 5 5L20 7" />
    </svg>
    <span v-if="!iconOnly">{{ copied ? 'Copied' : label }}</span>
  </button>
</template>
