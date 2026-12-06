<script setup lang="ts">
import { computed, ref } from 'vue'
import type { CapturedRequest } from '../../../shared/types'
import { makeWebhookFixture } from '../../lib/webhook-fixture'

const props = defineProps<{ request: CapturedRequest; body: Uint8Array | null }>()
const fieldNames = ref('')
const includePath = ref(false)
const includeHeaders = ref(true)
const includeQuery = ref(true)
const includeBody = ref(true)
const fixture = computed(() => makeWebhookFixture(props.request, props.body, {
  fieldNames: fieldNames.value, includePath: includePath.value, includeHeaders: includeHeaders.value,
  includeQuery: includeQuery.value, includeBody: includeBody.value,
}))
const preview = computed(() => JSON.stringify(fixture.value, null, 2))
const bodyMessage = computed(() => ({
  'omitted-unavailable': 'Body omitted because it could not be loaded.',
  'omitted-truncated': 'Body omitted because the capture was truncated.',
  'omitted-unsupported': 'Body omitted. This export only includes complete JSON bodies.',
  'omitted-invalid-json': 'Body omitted because it could not be read as JSON.',
  included: '', empty: '', 'omitted-by-choice': '',
})[fixture.value.bodyStatus])

function download() {
  const url = URL.createObjectURL(new Blob([preview.value + '\n'], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'webhook-fixture.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
</script>

<template>
  <div class="space-y-3">
    <h2 class="font-display font-semibold">Redacted JSON fixture</h2>
    <p class="text-sm text-muted">This preview is prepared in your browser. Review it before sharing. Values under ordinary field names may still contain sensitive data.</p>
    <div>
      <label class="label" for="fixture-redaction-fields">Additional field names to redact</label>
      <input id="fixture-redaction-fields" v-model="fieldNames" maxlength="1000" class="field field-sm" placeholder="customer_id, email" />
      <p class="mt-1 text-xs text-muted">Separate names with commas. Applies to headers, query parameters, and JSON keys.</p>
    </div>
    <fieldset class="flex flex-wrap gap-3 text-sm">
      <legend class="label">Include</legend>
      <label class="flex items-center gap-2"><input v-model="includePath" type="checkbox" /> Request path</label>
      <label class="flex items-center gap-2"><input v-model="includeHeaders" type="checkbox" /> Headers</label>
      <label class="flex items-center gap-2"><input v-model="includeQuery" type="checkbox" /> Query parameters</label>
      <label class="flex items-center gap-2"><input v-model="includeBody" type="checkbox" /> JSON body</label>
    </fieldset>
    <p v-if="bodyMessage" class="text-sm text-muted">{{ bodyMessage }}</p>
    <pre class="code-box wrap scroll-thin max-h-72" aria-label="Redacted fixture preview" tabindex="0">{{ preview }}</pre>
    <button type="button" class="btn btn-primary btn-sm" @click="download">Download JSON fixture</button>
  </div>
</template>
