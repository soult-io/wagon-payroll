<script setup lang="ts">
/**
 * PAY-317: employees of a filed year whose W-2 was filed, who have no W-2 here
 * now and whom no other message at the top names.
 */
import { computed } from "vue";
import Message from "primevue/message";
import type { DuePhase } from "@payroll/shared";
import type { AsFiledRequest } from "../composables/useAsFiledW2s";
import { NOT_IN_LIST_HEADING, NOT_IN_LIST_ID } from "../lib/w2-as-filed-rows";
import { type NotInListPerson, notInListTexts } from "../lib/w2-own-copy-rows";
import W2TopPerson from "./W2TopPerson.vue";

const props = defineProps<{
  people: NotInListPerson[];
  due: { year: number; dueDate: string; phase: DuePhase };
}>();
const emit = defineEmits<{ open: [request: AsFiledRequest] }>();

const texts = computed(() => notInListTexts(props.people, props.due));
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
    <W2TopPerson
      v-for="p in people"
      :key="p.employeeId"
      class="person"
      :legal-name="p.legalName"
      :employee-id="p.employeeId"
      :year="due.year"
      :actions="p.actions"
      :own="p.own"
      :text="p.text"
      @open="(request) => emit('open', request)"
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
