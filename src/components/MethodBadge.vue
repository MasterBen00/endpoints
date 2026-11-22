<script setup lang="ts">
import { computed } from 'vue'
import { methodColor } from '../lib/format'

const props = defineProps<{ method: string }>()
const color = computed(() => methodColor(props.method))
</script>

<template>
  <span class="method" :style="{ '--mc': color }">{{ method === 'DELETE' ? 'DEL' : method }}</span>
</template>
