<script setup lang="ts">
import { computed } from 'vue'
import { statusColor } from '../lib/format'

const props = defineProps<{ status: number }>()
const color = computed(() => statusColor(props.status))
</script>

<template>
  <span class="method !min-w-0" :style="{ '--mc': color }">{{ status }}</span>
</template>
