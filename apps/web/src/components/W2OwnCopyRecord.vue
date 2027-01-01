<script setup lang="ts">
/**
 * PAY-317: what the page says about an employee with the owner's own copies on
 * record, and the button that takes the record back.
 */
import { computed } from "vue";
import Button from "primevue/button";
import type { AsFiledRequest } from "../composables/useAsFiledW2s";
import { asFiledButtonId, type AsFiledPlace } from "../lib/w2-as-filed-rows";
import { type OwnCopyRecord, TAKE_BACK } from "../lib/w2-own-copy-rows";

const props = defineProps<{
  record: OwnCopyRecord;
  place: AsFiledPlace;
  /** In Documents, "Download Copy D" is between the two. */
  part: "text" | "button";
}>();
const emit = defineEmits<{ open: [request: AsFiledRequest] }>();

const entry = computed(() => props.record.entry);
const textId = computed(() => `w2-own-copy-${props.place}-${entry.value.employeeId}`);
</script>

<template>
  <div v-if="part === 'text'" class="own-record" :class="{ top: place === 'top' }">
    <p :id="textId">{{ record.text }}</p>
    <p v-for="message in record.messages" :key="message" role="note" aria-live="off">{{ message }}</p>
  </div>
  <Button
    v-else
    :id="asFiledButtonId('back', place, entry.employeeId)"
    class="take-back"
    :label="TAKE_BACK"
    :aria-label="`${TAKE_BACK}: ${entry.legalName}`"
    :aria-describedby="textId"
    icon="pi pi-undo"
    size="small"
    text
    @click="emit('open', { kind: 'back', entry, place })"
  />
</template>

<style scoped>
.own-record {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  font-size: 0.85rem;
  color: var(--p-text-color);
  overflow-wrap: anywhere;
}
.own-record.top {
  font-size: inherit;
}
.own-record p {
  margin: 0;
}
/* Its label starts where the links above it do. */
.take-back {
  align-self: flex-start;
  justify-content: flex-start;
}
@media (max-width: 575px) {
  .take-back {
    width: 100%;
    min-height: 44px;
  }
}
</style>
