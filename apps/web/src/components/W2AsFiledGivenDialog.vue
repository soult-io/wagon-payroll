<script setup lang="ts">
/**
 * PAY-317: record that the W-2 printed as filed was handed over or mailed. It
 * can't be undone, so the owner enters the date and confirms what they gave.
 * Every string: lib/w2-as-filed-given.ts.
 */
import { computed, nextTick, ref, watch } from "vue";
import Button from "primevue/button";
import Message from "primevue/message";
import type { AsFiledEntry } from "@payroll/shared";
import type { AsFiledOutcome } from "../composables/useAsFiledW2s";
import { useDates } from "../composables/useDates";
import { adminFilingsApi, ApiError } from "../lib/api";
import {
  CONFIRM_MISSING_TEXT,
  confirmText,
  dateError,
  GIVEN_LABEL,
  type GivenFailure,
  givenFailure,
  givenLead,
  givenTitle,
  NO_UNDO_TEXT,
} from "../lib/w2-as-filed-given";
import W2AsFiledWindow from "./W2AsFiledWindow.vue";
import W2ConfirmCheck from "./W2ConfirmCheck.vue";
import W2HandedOnField from "./W2HandedOnField.vue";

const props = defineProps<{
  entry: AsFiledEntry;
  print: NonNullable<AsFiledEntry["print"]>;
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
const confirmed = ref(false);
const dateProblem = ref<string | null>(null);
const confirmMissing = ref(false);
const failure = ref<Extract<GivenFailure, { kind: "final" }> | null>(null);
const busy = ref(false);
const messageBox = ref<HTMLElement | null>(null);
let recorded = false;

watch(handedOn, () => {
  dateProblem.value = null;
});
watch(confirmed, () => {
  confirmMissing.value = false;
});

const heading = computed(
  () => failure.value?.title ?? givenTitle(props.entry.legalName, props.year),
);

async function focusOn(id: string): Promise<void> {
  await nextTick();
  document.getElementById(id)?.focus();
}

/** The date to send; null: something is missing, and it has the focus. */
async function checkedDate(): Promise<string | null> {
  const iso = toIso(handedOn.value);
  const days = { today: companyToday(props.timeZone), earliest: props.print.earliest };
  dateProblem.value = dateError(iso, days, longDate);
  confirmMissing.value = !confirmed.value;
  if (dateProblem.value === null && confirmed.value) return iso ?? null;
  await focusOn(dateProblem.value ? "given-date" : "given-confirm");
  return null;
}

async function onError(err: unknown): Promise<void> {
  // A 401 goes to the login page (lib/api.ts).
  if (err instanceof ApiError && err.status === 401) return;
  const { entry, year, hasRow } = props;
  const failed = givenFailure(err, { name: entry.legalName, year, hasRow });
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
  try {
    await adminFilingsApi.w2AsFiledGiven(props.entry.employeeId, props.year, {
      printId: props.print.id,
      handedOn: iso,
    });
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
  else emit("closed", failure.value ? "reload" : "cancelled");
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
    <div class="stack" data-testid="w2-as-filed-given">
      <div v-if="failure" ref="messageBox" tabindex="-1" data-testid="as-filed-error">
        <Message severity="error" :closable="false">
          <p v-for="text in failure.texts" :key="text">{{ text }}</p>
        </Message>
      </div>
      <template v-else>
        <p>{{ givenLead(entry.legalName) }}</p>
        <W2HandedOnField
          v-model="handedOn"
          :year="year"
          :earliest="print.earliest"
          :time-zone="timeZone"
          :disabled="busy"
          :problem="dateProblem"
        />
        <W2ConfirmCheck
          id="given-confirm"
          v-model="confirmed"
          :label="confirmText(entry.legalName)"
          :problem="confirmMissing ? CONFIRM_MISSING_TEXT : null"
          :disabled="busy"
        />
        <p><strong>{{ NO_UNDO_TEXT }}</strong></p>
      </template>
    </div>

    <template #buttons>
        <Button
          :label="failure ? 'Close' : 'Cancel'"
          text
          severity="secondary"
          :disabled="busy"
          @click="visible = false"
        />
        <Button
          v-if="!failure"
          :label="busy ? 'Saving…' : GIVEN_LABEL"
          icon="pi pi-check"
          :loading="busy"
          @click="submit"
        />
    </template>
  </W2AsFiledWindow>
</template>
