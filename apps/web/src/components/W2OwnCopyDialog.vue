<script setup lang="ts">
/**
 * PAY-317: record that the owner handed over or mailed their own copies of the
 * W-2 they filed. Every string: lib/w2-own-copy-window.ts.
 */
import { computed, nextTick, ref, watch } from "vue";
import Button from "primevue/button";
import Message from "primevue/message";
import type { OwnCopyEntry } from "@payroll/shared";
import type { AsFiledOutcome } from "../composables/useAsFiledW2s";
import { useDates } from "../composables/useDates";
import { adminFilingsApi, ApiError } from "../lib/api";
import { MARK_HINT, needsCorrected } from "../lib/w2-own-copy-rows";
import {
  CAN_TAKE_BACK,
  CORRECTED_CONFIRM,
  CORRECTED_MISSING,
  correctedHelp,
  correctedLead,
  ONLY_IF_SENT,
  OWN_COPIES_MISSING,
  ownCopiesConfirm,
  ownCopyEffect,
  ownCopyFailure,
  ownCopyInput,
  ownCopyLead,
  ownCopyTitle,
  ownDateError,
  SAVE_OWN_LABEL,
  type WindowFailure,
} from "../lib/w2-own-copy-window";
import W2AsFiledWindow from "./W2AsFiledWindow.vue";
import W2ConfirmCheck from "./W2ConfirmCheck.vue";
import W2HandedOnField from "./W2HandedOnField.vue";

const props = defineProps<{
  entry: OwnCopyEntry;
  year: number;
  /** The company's. */
  timeZone: string;
  /** The employee is in the W-2 list. */
  hasRow: boolean;
}>();
const emit = defineEmits<{ closed: [outcome: AsFiledOutcome] }>();
const { companyToday, toIso, longDate } = useDates();

const visible = ref(true);
const handedOn = ref<Date | null>(null);
const copiesConfirmed = ref(false);
const correctedConfirmed = ref(false);
const dateProblem = ref<string | null>(null);
const copiesMissing = ref(false);
const correctedMissing = ref(false);
watch(handedOn, () => {
  dateProblem.value = null;
});
watch(copiesConfirmed, () => {
  copiesMissing.value = false;
});
watch(correctedConfirmed, () => {
  correctedMissing.value = false;
});

const failure = ref<WindowFailure | null>(null);
const busy = ref(false);
const messageBox = ref<HTMLElement | null>(null);
let recorded = false;

const isMarked = computed(() => needsCorrected(props.entry));
const isFinal = computed(() => failure.value?.kind === "final");
const heading = computed(
  () => failure.value?.title ?? ownCopyTitle(props.entry.legalName, props.year),
);

async function focusOn(id: string): Promise<void> {
  await nextTick();
  document.getElementById(id)?.focus();
}

/** The date to send; null: something is missing, and the first of it has the focus. */
async function checkedDate(): Promise<string | null> {
  const iso = toIso(handedOn.value);
  const on = { today: companyToday(props.timeZone), year: props.year };
  dateProblem.value = ownDateError(iso, props.entry, on, longDate);
  copiesMissing.value = !copiesConfirmed.value;
  correctedMissing.value = isMarked.value && !correctedConfirmed.value;
  if (dateProblem.value !== null) await focusOn("given-date");
  else if (copiesMissing.value) await focusOn("own-copies-confirm");
  else if (correctedMissing.value) await focusOn("own-corrected-confirm");
  else return iso ?? null;
  return null;
}

async function onError(err: unknown): Promise<void> {
  // A 401 goes to the login page (lib/api.ts).
  if (err instanceof ApiError && err.status === 401) return;
  const { entry, year, hasRow } = props;
  const failed = ownCopyFailure(err, { name: entry.legalName, year, hasRow });
  if (failed.kind === "date") {
    dateProblem.value = failed.text;
    // The field can take the focus again once it isn't busy.
    busy.value = false;
    return focusOn("given-date");
  }
  failure.value = failed;
  await nextTick();
  messageBox.value?.focus();
}

async function submit(): Promise<void> {
  if (busy.value) return;
  const iso = await checkedDate();
  if (iso === null || busy.value) return;
  busy.value = true;
  failure.value = null;
  const { entry, year } = props;
  try {
    await adminFilingsApi.w2OwnCopyGiven(entry.employeeId, year, ownCopyInput(entry, iso));
    recorded = true;
    visible.value = false;
  } catch (err) {
    await onError(err);
  } finally {
    busy.value = false;
  }
}

function onHidden(): void {
  if (recorded) emit("closed", "done");
  else emit("closed", isFinal.value ? "reload" : "cancelled");
}
</script>

<template>
  <W2AsFiledWindow
    v-model:visible="visible"
    :heading="heading"
    :locked="busy"
    :status="busy ? 'Saving…' : ''"
    @hidden="onHidden"
  >
    <div class="stack" data-testid="w2-own-copy-window">
      <div v-if="failure" ref="messageBox" tabindex="-1" data-testid="as-filed-error">
        <Message severity="error" :closable="false"><p>{{ failure.text }}</p></Message>
      </div>
      <template v-if="!isFinal">
        <p>{{ ownCopyLead(entry.legalName) }}</p>
        <Message v-if="entry.support" severity="warn" :closable="false" role="note" aria-live="off">
          {{ ONLY_IF_SENT }}
        </Message>
        <W2HandedOnField
          v-model="handedOn"
          :year="year"
          :earliest="entry.earliest"
          :time-zone="timeZone"
          :disabled="busy"
          :problem="dateProblem"
        />
        <W2ConfirmCheck
          id="own-copies-confirm"
          v-model="copiesConfirmed"
          :label="ownCopiesConfirm(entry.legalName)"
          :problem="copiesMissing ? OWN_COPIES_MISSING : null"
          :disabled="busy"
        />
        <template v-if="isMarked">
          <p>{{ correctedLead(entry.legalName) }}</p>
          <W2ConfirmCheck
            id="own-corrected-confirm"
            v-model="correctedConfirmed"
            :label="CORRECTED_CONFIRM"
            :help="correctedHelp(entry.legalName)"
            :problem="correctedMissing ? CORRECTED_MISSING : null"
            :disabled="busy"
          />
        </template>
        <p v-else-if="entry.markHint" id="own-mark-hint">{{ MARK_HINT }}</p>
        <p>{{ ownCopyEffect(entry.legalName, year) }}</p>
        <p>{{ CAN_TAKE_BACK }}</p>
      </template>
    </div>

    <template #buttons>
      <Button
        :label="isFinal ? 'Close' : 'Cancel'"
        text
        severity="secondary"
        :disabled="busy"
        @click="visible = false"
      />
      <Button
        v-if="!isFinal"
        :label="busy ? 'Saving…' : SAVE_OWN_LABEL"
        :aria-describedby="entry.markHint ? 'own-mark-hint' : undefined"
        icon="pi pi-check"
        :loading="busy"
        @click="submit"
      />
    </template>
  </W2AsFiledWindow>
</template>
