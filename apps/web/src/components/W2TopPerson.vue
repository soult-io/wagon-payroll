<script setup lang="ts">
/**
 * PAY-317: one employee without a row in the W-2 list, in a message at the top:
 * whose W-2, the text in the place of the row's, and the buttons.
 */
import type { AsFiledRequest } from "../composables/useAsFiledW2s";
import { useDates } from "../composables/useDates";
import { type AsFiledActions, printedAsFiledText, w2Label } from "../lib/w2-as-filed-rows";
import { isAfterAnother, type OwnCopyAction } from "../lib/w2-own-copy-rows";
import W2AsFiledActions from "./W2AsFiledActions.vue";
import W2OwnCopyAction from "./W2OwnCopyAction.vue";

defineProps<{
  legalName: string;
  employeeId: number;
  year: number;
  actions: AsFiledActions | undefined;
  own: OwnCopyAction | undefined;
  text?: string | null;
}>();
const emit = defineEmits<{ open: [request: AsFiledRequest] }>();
const { date } = useDates();
</script>

<template>
  <div class="top-person">
    <p><strong>{{ w2Label(legalName, year) }}</strong></p>
    <p v-if="actions?.entry.print">{{ printedAsFiledText(date(actions.entry.print.on)) }}</p>
    <p v-if="text" :id="`w2-top-text-${employeeId}`">{{ text }}</p>
    <W2AsFiledActions
      v-if="actions"
      :actions="actions"
      place="top"
      @open="(request) => emit('open', request)"
    />
    <W2OwnCopyAction
      v-if="own"
      :action="own"
      place="top"
      :reason-id="text && isAfterAnother(own) ? `w2-top-text-${employeeId}` : undefined"
      @open="(request) => emit('open', request)"
    />
  </div>
</template>

<style scoped>
.top-person {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  color: var(--p-text-color);
  overflow-wrap: anywhere;
}
.top-person p {
  margin: 0;
}
</style>
