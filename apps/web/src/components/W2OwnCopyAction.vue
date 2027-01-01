<script setup lang="ts">
/**
 * PAY-317: the button that records the owner's own copies of the filed W-2, with
 * the lines above it. One per employee: in the W-2 list, or at the top.
 */
import { computed } from "vue";
import Button from "primevue/button";
import { MARK_OWN_COPIES } from "@payroll/shared";
import type { AsFiledRequest } from "../composables/useAsFiledW2s";
import { asFiledButtonId, type AsFiledPlace } from "../lib/w2-as-filed-rows";
import type { OwnCopyAction } from "../lib/w2-own-copy-rows";

const props = defineProps<{
  action: OwnCopyAction;
  place: AsFiledPlace;
  /** The text above that says why support comes first. */
  reasonId?: string | undefined;
}>();
const emit = defineEmits<{ open: [request: AsFiledRequest] }>();

const entry = computed(() => props.action.entry);
const lineId = (i: number): string => `w2-own-help-${props.place}-${entry.value.employeeId}-${i}`;
const helpIds = computed(() =>
  [
    ...(props.reasonId ? [props.reasonId] : []),
    ...props.action.lines.map((_, i) => lineId(i)),
  ].join(" "),
);
</script>

<template>
  <div class="own-copy" :class="{ top: place === 'top' }" data-testid="w2-own-copy">
    <p v-for="(line, i) in action.lines" :id="lineId(i)" :key="line">{{ line }}</p>
    <Button
      :id="asFiledButtonId('own', place, entry.employeeId)"
      :label="MARK_OWN_COPIES"
      :aria-label="`${MARK_OWN_COPIES}: ${entry.legalName}`"
      :aria-describedby="helpIds"
      icon="pi pi-check"
      size="small"
      :outlined="action.isOnly"
      :text="!action.isOnly"
      @click="emit('open', { kind: 'own', entry, place })"
    />
  </div>
</template>

<style scoped>
.own-copy {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.5rem;
  font-size: 0.85rem;
  color: var(--p-text-color);
  overflow-wrap: anywhere;
}
.own-copy.top {
  font-size: inherit;
}
.own-copy p {
  margin: 0;
}
@media (max-width: 575px) {
  .own-copy :deep(.p-button) {
    width: 100%;
    min-height: 44px;
  }
}
</style>
