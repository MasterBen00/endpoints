<script setup lang="ts">
import { computed } from 'vue'

// Highlights JSON text with spans (no v-html: everything is rendered as text).
const props = withDefaults(defineProps<{ text: string; wrap?: boolean; maxHeight?: string }>(), { wrap: false, maxHeight: '28rem' })

type Tok = { t: string; c: string }
const RE = /("(?:\\.|[^"\\])*")(\s*:)?|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false|null)\b|([{}[\],:])|(\s+|.)/g

const tokens = computed<Tok[] | null>(() => {
  if (props.text.length > 300_000) return null
  const out: Tok[] = []
  for (const m of props.text.matchAll(RE)) {
    if (m[1] !== undefined) {
      out.push({ t: m[1], c: m[2] !== undefined ? 'j-key' : 'j-string' })
      if (m[2]) out.push({ t: m[2], c: 'j-punct' })
    } else if (m[3] !== undefined) out.push({ t: m[3], c: 'j-number' })
    else if (m[4] !== undefined) out.push({ t: m[4], c: 'j-literal' })
    else if (m[5] !== undefined) out.push({ t: m[5], c: 'j-punct' })
    else out.push({ t: m[0], c: '' })
  }
  return out
})
</script>

<template>
  <pre class="code-box scroll-thin" :class="{ wrap }" :style="{ maxHeight }"><template v-if="tokens"><span v-for="(tk, i) in tokens" :key="i" :class="tk.c">{{ tk.t }}</span></template><template v-else>{{ text }}</template></pre>
</template>
