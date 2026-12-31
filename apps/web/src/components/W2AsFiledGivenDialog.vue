<script setup lang="ts">
/**
 * PAY-317: record that the W-2 printed as filed was handed over or mailed. It
 * can't be undone, so the owner enters the date and confirms what they gave.
 * Every string: lib/w2-as-filed-given.ts.
 */
import { computed, nextTick, ref } from "vue";
import Button from "primevue/button";
import Checkbox from "primevue/checkbox";
import DatePicker from "primevue/datepicker";
import Message from "primevue/message";
import type { AsFiledEntry } from "@payroll/shared";
import type { AsFiledOutcome } from "../composables/useAsFiledW2s";
import { useDates } from "../composables/useDates";
import { adminFilingsApi, ApiError } from "../lib/api";
import {
  CONFIRM_MISSING_TEXT,
  confirmText,
  DATE_HELP,
  DATE_LABEL,
  dateError,
  dateFormatHelp,
  GIVEN_LABEL,
  type GivenFailure,
  givenFailure,
  givenLead,
  givenTitle,
  NO_UNDO_TEXT,
} from "../lib/w2-as-filed-given";
import W2AsFiledWindow from "./W2AsFiledWindow.vue";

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
const { companyToday, toIso, fromIso, longDate } = useDates();

const visible = ref(true);
const handedOn = ref<Date | null>(null);
const confirmed = ref(false);
const dateProblem = ref<string | null>(null);
const confirmMissing = ref(false);
const failure = ref<Extract<GivenFailure, { kind: "final" }> | null>(null);
const busy = ref(false);
const messageBox = ref<HTMLElement | null>(null);
let recorded = false;

/**
 * The calendar offers only possible days. A typed date is never dropped for
 * that: the message says what is wrong with it.
 */
const calendarOpen = ref(false);
const range = computed(() =>
  calendarOpen.value
    ? {
        minDate: fromIso(props.print.earliest) ?? undefined,
        maxDate: fromIso(companyToday(props.timeZone)) ?? undefined,
      }
    : {},
);

const heading = computed(
  () => failure.value?.title ?? givenTitle(props.entry.legalName, props.year),
);
const dateInput = computed(() => ({
  "aria-describedby": `given-date-help given-date-format${dateProblem.value ? " given-date-error" : ""}`,
  "aria-invalid": dateProblem.value ? "true" : undefined,
  "aria-required": "true",
}));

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
  if (recorded) emit("closed", "given");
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
        <div class="date">
          <label for="given-date">{{ DATE_LABEL }}</label>
          <DatePicker
            v-model="handedOn"
            input-id="given-date"
            date-format="yy-mm-dd"
            show-icon
            :show-on-focus="false"
            :disabled="busy"
            :invalid="dateProblem !== null"
            :pt="{ pcInputText: { root: dateInput } }"
            v-bind="range"
            @show="calendarOpen = true"
            @hide="calendarOpen = false"
            @update:model-value="dateProblem = null"
          />
          <p id="given-date-help" class="small">{{ DATE_HELP }}</p>
          <p id="given-date-format" class="small">{{ dateFormatHelp(year) }}</p>
          <p v-if="dateProblem" id="given-date-error" class="problem">{{ dateProblem }}</p>
        </div>
        <div>
          <div class="confirm">
            <Checkbox
              v-model="confirmed"
              binary
              input-id="given-confirm"
              :disabled="busy"
              :invalid="confirmMissing"
              :pt="{
                input: {
                  'aria-describedby': confirmMissing ? 'given-confirm-error' : undefined,
                  'aria-required': 'true',
                },
              }"
              @update:model-value="confirmMissing = false"
            />
            <label for="given-confirm">{{ confirmText(entry.legalName) }}</label>
          </div>
          <p v-if="confirmMissing" id="given-confirm-error" class="problem">{{ CONFIRM_MISSING_TEXT }}</p>
        </div>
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

<style scoped>
.date {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
}
.date > label {
  font-weight: 600;
}
.confirm {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}
.confirm label {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  min-height: 44px;
  cursor: pointer;
}
.problem {
  color: var(--p-red-700);
  font-weight: 600;
}
@media (prefers-color-scheme: dark) {
  .problem {
    color: var(--p-red-300);
  }
}
</style>
