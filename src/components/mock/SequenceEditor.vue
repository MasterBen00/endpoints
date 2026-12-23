<script setup lang="ts">
import { computed, ref } from 'vue'
import { LIMITS } from '../../../shared/limits'
import type { MockEndpoint } from '../../../shared/types'
import { api } from '../../lib/api'
import { notify } from '../../lib/toast'
import Toggle from '../Toggle.vue'

const ep = defineModel<MockEndpoint>({ required: true })
const props = defineProps<{ mockId: string; token: string | null; saved: boolean }>()

const enabled = computed({
  get: () => !!ep.value.sequence,
  set: (on) => {
    if (on) ep.value.sequence = { steps: ep.value.responses.map((r) => r.id), mode: 'hold' }
    else delete ep.value.sequence
  },
})

function addStep() {
  const steps = ep.value.sequence?.steps
  if (steps && steps.length < LIMITS.sequenceSteps) steps.push(steps.at(-1) ?? ep.value.responses[0]!.id)
}
function moveUp(i: number) {
  const steps = ep.value.sequence?.steps
  if (steps && i > 0) steps.splice(i - 1, 0, ...steps.splice(i, 1))
}

const resetting = ref(false)
async function reset() {
  if (!props.token || resetting.value) return
  resetting.value = true
  try {
    await api.resetSequence(props.mockId, props.token, ep.value.id)
    notify('Sequence reset. The next call gets step 1.')
  } catch (e) {
    notify((e as Error).message, 'error')
  } finally {
    resetting.value = false
  }
}
</script>

<template>
  <div class="rounded-3xl border border-line p-4 sm:p-5">
    <div class="flex items-center justify-between gap-4">
      <div>
        <p class="label !mb-0">Response sequence</p>
        <p class="mt-1 text-xs text-faint">Answer calls with these responses in order, for example 503, 503, 200.</p>
      </div>
      <Toggle v-model="enabled" label="Use a response sequence" />
    </div>

    <template v-if="ep.sequence">
      <ol class="mt-4 space-y-2">
        <li v-for="(_, i) in ep.sequence.steps" :key="i" class="flex items-center gap-2">
          <span class="w-5 shrink-0 text-right font-mono text-xs text-faint">{{ i + 1 }}</span>
          <select v-model="ep.sequence.steps[i]" class="field field-sm min-w-0 flex-1" :aria-label="`Step ${i + 1} response`">
            <option v-for="r in ep.responses" :key="r.id" :value="r.id">{{ r.status }} · {{ r.name }}</option>
          </select>
          <button type="button" class="btn btn-ghost btn-sm !px-3" :disabled="i === 0" :aria-label="`Move step ${i + 1} up`" title="Move up" @click="moveUp(i)">↑</button>
          <button
            type="button"
            class="btn btn-ghost btn-sm !px-3"
            :disabled="ep.sequence.steps.length === 1"
            :aria-label="`Remove step ${i + 1}`"
            title="Remove"
            @click="ep.sequence.steps.splice(i, 1)"
          >
            ×
          </button>
        </li>
      </ol>
      <div class="mt-3 flex flex-wrap items-center gap-3">
        <button v-if="ep.sequence.steps.length < LIMITS.sequenceSteps" type="button" class="btn btn-ghost btn-sm" @click="addStep">+ Step</button>
        <div class="seg" role="group" aria-label="After the last step">
          <button type="button" :class="{ on: ep.sequence.mode === 'hold' }" :aria-pressed="ep.sequence.mode === 'hold'" @click="ep.sequence.mode = 'hold'">Repeat last</button>
          <button type="button" :class="{ on: ep.sequence.mode === 'loop' }" :aria-pressed="ep.sequence.mode === 'loop'" @click="ep.sequence.mode = 'loop'">Loop</button>
        </div>
        <span class="flex-1" />
        <button type="button" class="btn btn-ghost btn-sm" :disabled="!saved || resetting" :title="saved ? undefined : 'Save your changes first'" @click="reset">Reset to step 1</button>
      </div>
      <p class="mt-3 text-xs text-faint">
        All callers share one position. Calls that pick a response with <code class="font-mono">?__status</code> or <code class="font-mono">?__response</code>, and injected errors, do not use up a
        step. Saving a changed sequence also starts it again.
      </p>
    </template>
  </div>
</template>
