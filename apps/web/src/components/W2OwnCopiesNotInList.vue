<script setup lang="ts">
/**
 * PAY-317: employees with the owner's own copies on record who have no row in
 * the W-2 list, so that a record of theirs can be taken back too.
 */
import Tag from "primevue/tag";
import type { AsFiledRequest } from "../composables/useAsFiledW2s";
import { useDates } from "../composables/useDates";
import {
  OWN_NOT_IN_LIST_HEADING,
  OWN_NOT_IN_LIST_ID,
  ownCopiesGivenText,
  type OwnCopyRecord,
} from "../lib/w2-own-copy-rows";
import W2OwnCopyRecord from "./W2OwnCopyRecord.vue";

defineProps<{ records: OwnCopyRecord[] }>();
const emit = defineEmits<{ open: [request: AsFiledRequest] }>();
const { date } = useDates();
</script>

<template>
  <section class="own-copies" :aria-labelledby="OWN_NOT_IN_LIST_ID" data-testid="w2-own-not-in-list">
    <h4 :id="OWN_NOT_IN_LIST_ID" tabindex="-1">{{ OWN_NOT_IN_LIST_HEADING }}</h4>
    <div v-for="record in records" :key="record.entry.employeeId" class="person">
      <p><strong>{{ record.entry.legalName }}</strong></p>
      <p>{{ ownCopiesGivenText(date(record.entry.on)) }}</p>
      <Tag v-if="record.todo" :value="record.todo" severity="warn" />
      <W2OwnCopyRecord :record="record" place="top" part="text" />
      <W2OwnCopyRecord
        :record="record"
        place="top"
        part="button"
        @open="(request) => emit('open', request)"
      />
    </div>
  </section>
</template>

<style scoped>
.own-copies,
.person {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.5rem;
  overflow-wrap: anywhere;
}
.own-copies h4,
.person > p {
  margin: 0;
}
.person + .person {
  margin-top: 0.5rem;
}
</style>
