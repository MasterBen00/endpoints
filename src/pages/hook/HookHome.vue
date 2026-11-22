<script setup lang="ts">
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { LIMITS } from '../../../shared/limits'
import { api } from '../../lib/api'
import { timeAgo } from '../../lib/format'
import { hookUrl, hookViewPath } from '../../lib/host'
import { forgetHook, rememberHook, savedHooks } from '../../lib/saved'
import { notify } from '../../lib/toast'

const router = useRouter()
const creating = ref(false)

async function create() {
  creating.value = true
  try {
    const { id, key } = await api.createHook()
    rememberHook({ id, key, name: `Inspector ${id.slice(0, 4)}`, createdAt: Date.now() })
    await router.push({ path: hookViewPath(id), hash: `#key=${key}` })
  } catch (e) {
    notify((e as Error).message, 'error')
  } finally {
    creating.value = false
  }
}

function open(id: string, key: string) {
  void router.push({ path: hookViewPath(id), hash: `#key=${key}` })
}

const STEPS = [
  { n: '01', title: 'Get a URL', text: 'One click gives you a unique endpoint. Any method, any sub-path, any body.' },
  { n: '02', title: 'Point a webhook at it', text: 'Stripe, GitHub, Slack, your own service, or plain curl.' },
  { n: '03', title: 'Watch it arrive', text: 'Requests stream into the page live. Inspect, replay, copy as curl, check signatures.' },
]
</script>

<template>
  <section class="rise grid items-center gap-10 pt-4 sm:pt-8 lg:grid-cols-[1.1fr_1fr]">
    <div>
      <p class="eyebrow">Webhook Inspector</p>
      <h1 class="mt-3 font-display text-4xl leading-[1.05] font-semibold tracking-tight sm:text-5xl">
        See every webhook, <span class="text-gradient">the moment it lands.</span>
      </h1>
      <p class="mt-4 max-w-xl text-muted sm:text-lg">
        A throwaway endpoint that records method, headers, query and body, streams them to your browser live, and lets you replay them anywhere. No account.
      </p>
      <div class="mt-7 flex flex-wrap items-center gap-3">
        <button type="button" class="btn btn-primary" :disabled="creating" @click="create">
          {{ creating ? 'Creating…' : 'Create an inspector' }}
          <span aria-hidden="true">→</span>
        </button>
        <span class="text-sm text-faint">Free · deleted after {{ LIMITS.hookIdleDays }} days without activity</span>
      </div>
    </div>

    <div class="card card-glow p-5 sm:p-6" aria-hidden="true">
      <div class="flex items-center justify-between">
        <span class="eyebrow">Incoming</span>
        <span class="inline-flex items-center gap-2 font-mono text-[0.6875rem] tracking-[0.14em] text-ok uppercase">
          <span class="pulse-dot size-2 rounded-full bg-up" /> Live
        </span>
      </div>
      <ul class="mt-4 space-y-2">
        <li v-for="(r, i) in [
          { m: 'POST', p: '/stripe', c: 'application/json', t: 'just now' },
          { m: 'POST', p: '/github', c: 'application/json', t: '12s ago' },
          { m: 'GET', p: '/health?probe=1', c: '—', t: '1m ago' },
          { m: 'PUT', p: '/orders/42', c: 'x-www-form-urlencoded', t: '3m ago' },
        ]" :key="i" class="flex items-center gap-3 rounded-2xl border border-line bg-surface-2 px-3 py-2.5" :class="{ 'flash-in': i === 0 }">
          <span class="method" :style="{ '--mc': r.m === 'GET' ? 'var(--m-get)' : r.m === 'POST' ? 'var(--m-post)' : 'var(--m-put)' }">{{ r.m }}</span>
          <span class="min-w-0 flex-1 truncate font-mono text-sm">{{ r.p }}</span>
          <span class="hidden font-mono text-xs text-faint sm:inline">{{ r.c }}</span>
          <span class="font-mono text-xs text-faint">{{ r.t }}</span>
        </li>
      </ul>
    </div>
  </section>

  <section class="mt-14 grid gap-4 md:grid-cols-3">
    <div v-for="s in STEPS" :key="s.n" class="card rise !rounded-3xl p-5">
      <span class="font-mono text-sm text-gradient">{{ s.n }}</span>
      <h2 class="mt-2 font-display text-lg font-semibold">{{ s.title }}</h2>
      <p class="mt-1 text-sm text-muted">{{ s.text }}</p>
    </div>
  </section>

  <section v-if="savedHooks.length" class="mt-12">
    <div class="flex items-baseline justify-between">
      <h2 class="font-display text-xl font-semibold">Your inspectors</h2>
      <p class="text-xs text-faint">Remembered in this browser only</p>
    </div>
    <ul class="mt-4 grid gap-3 md:grid-cols-2">
      <li v-for="h in savedHooks" :key="h.id" class="card flex items-center gap-4 !rounded-3xl p-4">
        <button type="button" class="min-w-0 flex-1 text-left" @click="open(h.id, h.key)">
          <span class="block truncate font-semibold">{{ h.name }}</span>
          <span class="block truncate font-mono text-xs text-faint">{{ hookUrl(h.id) }}</span>
          <span class="mt-1 block text-xs text-muted">created {{ timeAgo(h.createdAt) }}</span>
        </button>
        <button type="button" class="btn btn-ghost btn-sm" @click="forgetHook(h.id)">Forget</button>
      </li>
    </ul>
  </section>
</template>
