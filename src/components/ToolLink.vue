<script setup lang="ts">
import { computed } from 'vue'
import { toolHref, type Tool } from '../lib/host'

const props = defineProps<{ tool: Tool; page?: string }>()
const link = computed(() => toolHref(props.tool, props.page ?? ''))
</script>

<template>
  <RouterLink v-if="link.internal" :to="link.href"><slot /></RouterLink>
  <a v-else :href="link.href"><slot /></a>
</template>
