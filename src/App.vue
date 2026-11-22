<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import LogoMark from './components/LogoMark.vue'
import ThemeToggle from './components/ThemeToggle.vue'
import ToolLink from './components/ToolLink.vue'
import type { Tool } from './lib/host'
import { toast } from './lib/toast'

const route = useRoute()
const tool = computed(() => (route.meta.tool as Tool | null | undefined) ?? null)
const brand = computed(() => (tool.value === 'mock' ? 'Mock' : tool.value === 'hook' ? 'Hook' : 'Endpoints'))
const wide = computed(() => route.params.id !== undefined)
</script>

<template>
  <div class="mx-auto flex min-h-dvh w-full flex-col px-4 sm:px-6" :class="wide ? 'max-w-7xl' : 'max-w-6xl'">
    <header class="flex flex-wrap items-center justify-between gap-3 py-5 sm:py-6">
      <RouterLink to="/" class="group flex items-center gap-3">
        <LogoMark class="size-9 shrink-0 transition-transform group-hover:-rotate-6" />
        <span class="leading-tight">
          <span class="block font-display text-lg font-semibold tracking-tight">{{ brand }}</span>
          <span class="block font-mono text-[0.6875rem] tracking-[0.14em] text-faint uppercase">baniamin.com</span>
        </span>
      </RouterLink>

      <nav class="seg order-3 w-full justify-center sm:order-none sm:w-auto" aria-label="Tools">
        <ToolLink tool="mock" :class="{ on: tool === 'mock' }" class="flex-1 text-center sm:flex-none">
          <span class="mr-1.5 inline-block size-1.5 rounded-full bg-m-get align-middle" />API Mock Server
        </ToolLink>
        <ToolLink tool="hook" :class="{ on: tool === 'hook' }" class="flex-1 text-center sm:flex-none">
          <span class="mr-1.5 inline-block size-1.5 rounded-full bg-m-post align-middle" />Webhook Inspector
        </ToolLink>
      </nav>

      <div class="flex items-center gap-2">
        <a href="https://tools.baniamin.com" class="btn btn-ghost btn-sm hidden md:inline-flex">DevTools ↗</a>
        <ThemeToggle />
      </div>
    </header>

    <main class="flex-1 pb-16">
      <RouterView />
    </main>

    <footer class="flex flex-col items-center justify-between gap-2 border-t border-line py-6 text-sm text-muted sm:flex-row">
      <span>
        Made by
        <a href="https://baniamin.com" class="font-medium text-fg underline-offset-4 hover:underline">Baniamin Shams</a>
      </span>
      <a href="https://tools.baniamin.com" class="font-mono text-[0.6875rem] tracking-[0.14em] text-faint uppercase hover:text-muted">
        More developer tools at tools.baniamin.com ↗
      </a>
    </footer>

    <Transition
      enter-from-class="opacity-0 translate-y-3"
      leave-to-class="opacity-0 translate-y-3"
      enter-active-class="transition duration-200"
      leave-active-class="transition duration-200"
    >
      <div
        v-if="toast"
        :key="toast.id"
        role="status"
        class="card fixed bottom-5 left-1/2 z-50 -translate-x-1/2 !rounded-full px-5 py-3 text-sm font-medium"
        :class="toast.kind === 'error' ? 'text-danger' : 'text-fg'"
      >
        {{ toast.text }}
      </div>
    </Transition>
  </div>
</template>
