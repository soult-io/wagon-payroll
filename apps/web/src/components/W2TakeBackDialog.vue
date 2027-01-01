<script setup lang="ts">
/**
 * PAY-317: take back the record that the owner gave their own copies. Every
 * string: lib/w2-own-copy-window.ts.
 */
import { computed, nextTick, ref } from "vue";
import Button from "primevue/button";
import Message from "primevue/message";
import type { OwnCopyGivenEntry } from "@payroll/shared";
import type { AsFiledOutcome } from "../composables/useAsFiledW2s";
import { useDates } from "../composables/useDates";
import { adminFilingsApi, ApiError } from "../lib/api";
import {
  againText,
  KEEP_RECORD,
  TAKE_IT_BACK,
  takeBackEffects,
  takeBackFailure,
  takeBackLead,
  takeBackTitle,
  WHAT_HAPPENS_NEXT,
  type WindowFailure,
} from "../lib/w2-own-copy-window";
import W2AsFiledWindow from "./W2AsFiledWindow.vue";

const props = defineProps<{
  entry: OwnCopyGivenEntry;
  year: number;
  /** The employee is in the W-2 list. */
  hasRow: boolean;
}>();
const emit = defineEmits<{ closed: [outcome: AsFiledOutcome] }>();
const { longDate } = useDates();

const visible = ref(true);
const failure = ref<WindowFailure | null>(null);
const busy = ref(false);
const messageBox = ref<HTMLElement | null>(null);
let takenBack = false;

const isFinal = computed(() => failure.value?.kind === "final");
const canRecordAgain = computed(() => props.entry.canRecordAgain);

async function submit(): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  failure.value = null;
  const { entry, year, hasRow } = props;
  try {
    await adminFilingsApi.w2OwnCopyTakeBack(entry.employeeId, year, entry.id);
    takenBack = true;
    visible.value = false;
  } catch (err) {
    // A 401 goes to the login page (lib/api.ts).
    if (err instanceof ApiError && err.status === 401) return;
    failure.value = takeBackFailure(err, { name: entry.legalName, year, hasRow });
    await nextTick();
    messageBox.value?.focus();
  } finally {
    busy.value = false;
  }
}

function onHidden(): void {
  if (takenBack) emit("closed", "done");
  else emit("closed", isFinal.value ? "reload" : "cancelled");
}
</script>

<template>
  <W2AsFiledWindow
    v-model:visible="visible"
    :heading="takeBackTitle(entry.legalName)"
    :locked="busy"
    :status="busy ? 'Saving…' : ''"
    @hidden="onHidden"
  >
    <div class="stack" data-testid="w2-take-back-window">
      <div v-if="failure" ref="messageBox" tabindex="-1" data-testid="as-filed-error">
        <Message severity="error" :closable="false"><p>{{ failure.text }}</p></Message>
      </div>
      <template v-if="!isFinal">
        <p>{{ takeBackLead(entry.legalName, year, longDate(entry.on)) }}</p>
        <div>
          <p>{{ WHAT_HAPPENS_NEXT }}</p>
          <ul>
            <li v-for="effect in takeBackEffects(entry)" :key="effect">{{ effect }}</li>
          </ul>
        </div>
        <p id="take-back-again">
          <template v-if="canRecordAgain">{{ againText(entry) }}</template>
          <strong v-else>{{ againText(entry) }}</strong>
        </p>
      </template>
    </div>

    <template #buttons>
      <Button
        :label="isFinal ? 'Close' : KEEP_RECORD"
        text
        severity="secondary"
        :disabled="busy"
        @click="visible = false"
      />
      <Button
        v-if="!isFinal"
        :label="busy ? 'Saving…' : TAKE_IT_BACK"
        :aria-describedby="canRecordAgain ? undefined : 'take-back-again'"
        severity="danger"
        icon="pi pi-undo"
        :loading="busy"
        @click="submit"
      />
    </template>
  </W2AsFiledWindow>
</template>

<style scoped>
ul {
  margin: 0.5rem 0 0;
  padding-left: 1.5rem;
}
</style>
