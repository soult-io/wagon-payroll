<script setup lang="ts">
/**
 * PAY-317: employees of a filed year whose W-2 was filed, who have no W-2 here
 * now and whom the note about W-2s that aren't sent doesn't name.
 */
import { computed } from "vue";
import Message from "primevue/message";
import type { AsFiledEntry, DuePhase } from "@payroll/shared";
import {
  type AsFiledActions,
  type AsFiledPlace,
  NOT_IN_LIST_HEADING,
  NOT_IN_LIST_ID,
  notInListTexts,
} from "../lib/w2-as-filed-rows";
import W2AsFiledActions from "./W2AsFiledActions.vue";

const props = defineProps<{
  people: AsFiledActions[];
  due: { year: number; dueDate: string; phase: DuePhase };
}>();
const emit = defineEmits<{
  open: [kind: "print" | "given", entry: AsFiledEntry, place: AsFiledPlace];
}>();

const texts = computed(() =>
  notInListTexts(
    props.people.map((p) => p.entry),
    props.due,
  ),
);
</script>

<template>
  <Message
    class="not-in-list"
    severity="warn"
    :closable="false"
    role="note"
    aria-live="off"
    :aria-labelledby="NOT_IN_LIST_ID"
    data-testid="w2-not-in-list"
  >
    <h3 :id="NOT_IN_LIST_ID" tabindex="-1">{{ NOT_IN_LIST_HEADING }}</h3>
    <p v-for="text in texts" :key="text">{{ text }}</p>
    <W2AsFiledActions
      v-for="p in people"
      :key="p.entry.employeeId"
      class="person"
      :actions="p"
      place="top"
      :year="due.year"
      @open="(...task) => emit('open', ...task)"
    />
  </Message>
</template>

<style scoped>
/* The theme's warn orange on pale yellow is too pale for text this long. */
.not-in-list {
  color: var(--p-text-color);
  overflow-wrap: anywhere;
}
.not-in-list h3,
.not-in-list p {
  margin: 0 0 0.5rem;
}
.person + .person {
  margin-top: 1rem;
}
</style>
