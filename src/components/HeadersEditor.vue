<script setup lang="ts">
import type { Header } from '../../shared/types'

const model = defineModel<Header[]>({ required: true })
withDefaults(defineProps<{ max?: number }>(), { max: 30 })

function add() {
  model.value = [...model.value, ['', '']]
}
function remove(i: number) {
  model.value = model.value.filter((_, j) => j !== i)
}
function update(i: number, k: 0 | 1, v: string) {
  const next = model.value.map((h) => [...h] as Header)
  next[i]![k] = v
  model.value = next
}
</script>

<template>
  <div class="space-y-2">
    <div v-for="(h, i) in model" :key="i" class="flex items-center gap-2">
      <input
        class="field field-sm mono min-w-0 flex-[2]"
        :value="h[0]"
        placeholder="Header-Name"
        aria-label="Header name"
        spellcheck="false"
        @input="update(i, 0, ($event.target as HTMLInputElement).value)"
      />
      <input
        class="field field-sm mono min-w-0 flex-[3]"
        :value="h[1]"
        placeholder="value"
        aria-label="Header value"
        spellcheck="false"
        @input="update(i, 1, ($event.target as HTMLInputElement).value)"
      />
      <button type="button" class="btn btn-ghost btn-sm !px-2.5" aria-label="Remove header" title="Remove" @click="remove(i)">
        <svg viewBox="0 0 24 24" class="size-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
      </button>
    </div>
    <button v-if="model.length < max" type="button" class="btn btn-ghost btn-sm" @click="add">+ Add header</button>
  </div>
</template>
