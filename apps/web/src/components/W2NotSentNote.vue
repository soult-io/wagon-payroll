<script setup lang="ts">
/**
 * PAY-316: the W-2s of a filed year that aren't sent because they don't match
 * the filing: who, why and what to do. Texts: @payroll/shared (w2-not-sent.ts),
 * the same as in the email. The rows of these employees link to the heading.
 */
import Message from "primevue/message";
import type { W2NotSentNote } from "@payroll/shared";
import type { AsFiledRequest } from "../composables/useAsFiledW2s";
import type { W2NotSentRow } from "../lib/api";
import type { AsFiledActions } from "../lib/w2-as-filed-rows";
import { W2_NOT_SENT_ID } from "../lib/w2-not-sent-rows";
import type { OwnCopyAction } from "../lib/w2-own-copy-rows";
import W2TopPerson from "./W2TopPerson.vue";

const props = defineProps<{
  note: W2NotSentNote<W2NotSentRow>;
  /** PAY-317: the buttons by employee; shown here for those without a row in the list. */
  actions: ReadonlyMap<number, AsFiledActions>;
  ownCopies: ReadonlyMap<number, OwnCopyAction>;
  year: number;
}>();
const emit = defineEmits<{ open: [request: AsFiledRequest] }>();

const withoutRow = (employees: readonly W2NotSentRow[]): W2NotSentRow[] =>
  employees.filter(
    ({ noW2Now, employeeId: id }) => noW2Now && (props.actions.has(id) || props.ownCopies.has(id)),
  );
</script>

<template>
  <Message
    class="w2-not-sent dark-text"
    severity="warn"
    :closable="false"
    role="note"
    aria-live="off"
    :aria-labelledby="W2_NOT_SENT_ID"
    data-testid="w2-not-sent"
  >
    <h3 :id="W2_NOT_SENT_ID" tabindex="-1">{{ note.heading }}</h3>
    <p v-if="note.names"><strong>{{ note.names }}</strong></p>
    <p>{{ note.when }} {{ note.paper }}</p>
    <p>{{ note.record }}</p>
    <template v-for="block in note.blocks" :key="block.employees[0]?.employeeId">
      <h4 v-if="block.heading">{{ block.heading }}</h4>
      <p v-for="text in block.why" :key="text">{{ text }}</p>
      <ol v-if="block.steps.length">
        <li v-for="step in block.steps" :key="step">{{ step }}</li>
      </ol>
      <W2TopPerson
        v-for="p in withoutRow(block.employees)"
        :key="p.employeeId"
        class="person"
        :legal-name="p.legalName"
        :employee-id="p.employeeId"
        :year="year"
        :actions="actions.get(p.employeeId)"
        :own="ownCopies.get(p.employeeId)"
        @open="(request) => emit('open', request)"
      />
    </template>
    <template v-if="note.wrong">
      <h4>{{ note.wrong.heading }}</h4>
      <ul>
        <li v-for="item in note.wrong.items" :key="item">{{ item }}</li>
      </ul>
    </template>
    <p><strong>{{ note.already.question }}</strong> {{ note.already.text }}</p>
  </Message>
</template>

<style scoped>
/* The theme's warn orange on pale yellow is about 2.3:1, too pale for text this long. */
.w2-not-sent {
  color: var(--p-text-color);
  overflow-wrap: anywhere;
}
.w2-not-sent h3,
.w2-not-sent h4,
.w2-not-sent p {
  margin: 0 0 0.5rem;
}
.w2-not-sent h4 {
  margin-top: 1rem;
}
.w2-not-sent ol,
.w2-not-sent ul {
  margin: 0 0 0.75rem;
  padding-left: 1.5rem;
}
.person {
  margin-bottom: 1rem;
}
.w2-not-sent li + li {
  margin-top: 0.5rem;
}
.w2-not-sent p:last-child {
  margin-bottom: 0;
}
</style>
