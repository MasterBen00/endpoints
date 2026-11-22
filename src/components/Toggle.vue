<script setup lang="ts">
const model = defineModel<boolean>({ required: true })
defineProps<{ label?: string }>()
</script>

<template>
  <button type="button" role="switch" class="switch" :aria-checked="model" :aria-label="label" @click="model = !model" />
</template>
