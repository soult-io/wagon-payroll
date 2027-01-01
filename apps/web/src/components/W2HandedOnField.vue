<script setup lang="ts">
/**
 * PAY-317: the day a W-2 was handed over or mailed. The calendar offers only
 * possible days. A typed date is never dropped for that: `problem` says what is
 * wrong with it.
 */
import { computed, ref } from "vue";
import DatePicker from "primevue/datepicker";
import { useDates } from "../composables/useDates";
import { DATE_HELP, DATE_LABEL, dateFormatHelp } from "../lib/w2-as-filed-given";

const props = defineProps<{
  year: number;
  /** ISO date: the first possible day. */
  earliest: string;
  /** The company's. */
  timeZone: string;
  disabled: boolean;
  problem: string | null;
}>();
const handedOn = defineModel<Date | null>({ required: true });
const { companyToday, fromIso } = useDates();

const calendarOpen = ref(false);
const range = computed(() =>
  calendarOpen.value
    ? {
        minDate: fromIso(props.earliest) ?? undefined,
        maxDate: fromIso(companyToday(props.timeZone)) ?? undefined,
      }
    : {},
);
const input = computed(() => ({
  "aria-describedby": `given-date-help given-date-format${props.problem ? " given-date-error" : ""}`,
  "aria-invalid": props.problem ? "true" : undefined,
  "aria-required": "true",
}));
</script>

<template>
  <div class="date">
    <label for="given-date">{{ DATE_LABEL }}</label>
    <DatePicker
      v-model="handedOn"
      input-id="given-date"
      date-format="yy-mm-dd"
      show-icon
      :show-on-focus="false"
      :disabled="disabled"
      :invalid="problem !== null"
      :pt="{ pcInputText: { root: input } }"
      v-bind="range"
      @show="calendarOpen = true"
      @hide="calendarOpen = false"
    />
    <p id="given-date-help" class="small">{{ DATE_HELP }}</p>
    <p id="given-date-format" class="small">{{ dateFormatHelp(year) }}</p>
    <p v-if="problem" id="given-date-error" class="problem">{{ problem }}</p>
  </div>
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
