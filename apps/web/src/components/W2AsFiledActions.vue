<script setup lang="ts">
/**
 * PAY-317: the buttons for a W-2 as it was filed, with the text above them: in
 * the W-2 list, and for an employee without a row in a message at the top.
 */
import { computed } from "vue";
import Button from "primevue/button";
import type { AsFiledEntry } from "@payroll/shared";
import { useDates } from "../composables/useDates";
import {
  type AsFiledActions,
  asFiledButtonId,
  type AsFiledPlace,
  MARK_GIVEN,
  PRINT_AS_FILED,
  printedAsFiledText,
  w2Label,
} from "../lib/w2-as-filed-rows";

const props = defineProps<{ actions: AsFiledActions; place: AsFiledPlace; year: number }>();
const emit = defineEmits<{
  open: [kind: "print" | "given", entry: AsFiledEntry, place: AsFiledPlace];
}>();
const { date } = useDates();

const entry = computed(() => props.actions.entry);
const helpId = computed(() => `w2-as-filed-help-${props.place}-${entry.value.employeeId}`);
const buttonId = (action: "print" | "given") =>
  asFiledButtonId(action, props.place, entry.value.employeeId);
</script>

<template>
  <div class="as-filed-actions" :class="{ top: place === 'top' }" data-testid="w2-as-filed-actions">
    <template v-if="place === 'top'">
      <p><strong>{{ w2Label(entry.legalName, year) }}</strong></p>
      <p v-if="entry.print">{{ printedAsFiledText(date(entry.print.on)) }}</p>
    </template>
    <p v-if="actions.refusal">{{ actions.refusal }}</p>
    <p v-if="actions.help" :id="helpId">{{ actions.help }}</p>
    <Button
      v-if="actions.canPrint"
      :id="buttonId('print')"
      :label="PRINT_AS_FILED"
      :aria-label="`${PRINT_AS_FILED}: ${entry.legalName}`"
      :aria-describedby="helpId"
      icon="pi pi-print"
      size="small"
      :outlined="!actions.canMark"
      :text="actions.canMark"
      @click="emit('open', 'print', entry, place)"
    />
    <Button
      v-if="actions.canMark"
      :id="buttonId('given')"
      :label="MARK_GIVEN"
      :aria-label="`${MARK_GIVEN}: ${entry.legalName}`"
      :aria-describedby="actions.canPrint ? undefined : helpId"
      icon="pi pi-check"
      size="small"
      outlined
      @click="emit('open', 'given', entry, place)"
    />
  </div>
</template>

<style scoped>
.as-filed-actions {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.5rem;
  font-size: 0.85rem;
  color: var(--p-text-color);
  overflow-wrap: anywhere;
}
.as-filed-actions.top {
  font-size: inherit;
}
.as-filed-actions p {
  margin: 0;
}
@media (max-width: 575px) {
  .as-filed-actions :deep(.p-button) {
    width: 100%;
    min-height: 44px;
  }
}
</style>
