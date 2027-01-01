<script setup lang="ts">
/** PAY-317: the one window that is open about a filed W-2, or none. */
import { computed } from "vue";
import type { DuePhase } from "@payroll/shared";
import type { AsFiledOutcome, AsFiledTask } from "../composables/useAsFiledW2s";
import { needsCorrected, type OwnCopyAction } from "../lib/w2-own-copy-rows";
import W2AsFiledGivenDialog from "./W2AsFiledGivenDialog.vue";
import W2AsFiledPrintDialog from "./W2AsFiledPrintDialog.vue";
import W2OwnCopyDialog from "./W2OwnCopyDialog.vue";
import W2TakeBackDialog from "./W2TakeBackDialog.vue";

const props = defineProps<{
  task: AsFiledTask;
  due: { year: number; dueDate: string; phase: DuePhase };
  /** The company's. */
  timeZone: string;
  /** For whom the owner's own copies can be recorded. */
  ownCopies: ReadonlyMap<number, OwnCopyAction>;
}>();
const emit = defineEmits<{ closed: [outcome: AsFiledOutcome] }>();

const own = computed(() => {
  const action = props.ownCopies.get(props.task.entry.employeeId);
  if (!action) return undefined;
  return needsCorrected(action.entry) ? "corrected" : "plain";
});
</script>

<template>
  <W2AsFiledPrintDialog
    v-if="task.kind === 'print'"
    :entry="task.entry"
    :due="due"
    :own="own"
    @closed="(outcome) => emit('closed', outcome)"
  />
  <W2OwnCopyDialog
    v-else-if="task.kind === 'own'"
    :entry="task.entry"
    :year="due.year"
    :time-zone="timeZone"
    :has-row="task.hasRow"
    @closed="(outcome) => emit('closed', outcome)"
  />
  <W2TakeBackDialog
    v-else-if="task.kind === 'back'"
    :entry="task.entry"
    :year="due.year"
    :has-row="task.hasRow"
    @closed="(outcome) => emit('closed', outcome)"
  />
  <W2AsFiledGivenDialog
    v-else-if="task.entry.print"
    :entry="task.entry"
    :print="task.entry.print"
    :year="due.year"
    :time-zone="timeZone"
    :has-row="task.hasRow"
    @closed="(outcome) => emit('closed', outcome)"
  />
</template>
