<script setup lang="ts">
import ToolLink from '../components/ToolLink.vue'
</script>

<template>
  <section class="rise mx-auto max-w-3xl pt-8 text-center sm:pt-14">
    <p class="eyebrow">Endpoints · two tools, no account</p>
    <h1 class="mt-4 font-display text-4xl leading-[1.05] font-semibold tracking-tight sm:text-6xl">
      Fake the API. <span class="text-gradient">Catch the webhook.</span>
    </h1>
    <p class="mx-auto mt-5 max-w-xl text-base text-muted sm:text-lg">
      Spin up a mock API from an OpenAPI spec in seconds, or get a URL that shows every webhook that hits it, live.
    </p>
  </section>

  <section class="mx-auto mt-12 grid max-w-4xl gap-5 md:grid-cols-2">
    <ToolLink tool="mock" class="card card-glow rise group block p-7 transition-transform hover:-translate-y-0.5">
      <p class="eyebrow">mock.baniamin.com</p>
      <h2 class="mt-3 font-display text-2xl font-semibold">API Mock Server</h2>
      <p class="mt-2 text-muted">Paste OpenAPI or Swagger, or define endpoints by hand. Delays, failures, templating, CORS and a live request log.</p>
      <span class="btn btn-primary btn-sm mt-6">Create a mock →</span>
    </ToolLink>
    <ToolLink tool="hook" class="card card-glow rise group block p-7 transition-transform hover:-translate-y-0.5" style="animation-delay: 80ms">
      <p class="eyebrow">hook.baniamin.com</p>
      <h2 class="mt-3 font-display text-2xl font-semibold">Webhook Inspector</h2>
      <p class="mt-2 text-muted">A unique URL that records every request. See headers and bodies live, replay them, check signatures.</p>
      <span class="btn btn-primary btn-sm mt-6">Create an inspector →</span>
    </ToolLink>
  </section>
</template>
