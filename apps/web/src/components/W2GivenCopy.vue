<script setup lang="ts">
/**
 * PAY-317: what the W-2 list says about an employee who has a W-2 that this app
 * may not replace, and the button to print that copy again.
 */
import { computed } from "vue";
import Button from "primevue/button";
import { adminFilingsApi } from "../lib/api";
import {
  type AsFiledPlace,
  type GivenCopy,
  PRINT_AGAIN,
  reissuedText,
} from "../lib/w2-as-filed-rows";

const props = defineProps<{
  copy: GivenCopy;
  year: number;
  place: AsFiledPlace;
  /** In Documents, "Download Copy D" is between the two. */
  part: "text" | "reprint";
}>();

const textId = computed(() => `w2-given-${props.place}-${props.copy.employeeId}`);
const reissuedId = computed(() => `w2-reissued-${props.place}-${props.copy.employeeId}`);
const helpIds = computed(
  () =>
    [
      props.copy.text && props.copy.isAboutReprint ? textId.value : "",
      props.copy.reissued ? reissuedId.value : "",
    ]
      .filter(Boolean)
      .join(" ") || undefined,
);
</script>

<template>
  <p v-if="part === 'text' && copy.text" :id="textId" class="given-text">{{ copy.text }}</p>
  <div v-else-if="part === 'reprint' && copy.canReprint" class="given-reprint">
    <p v-if="copy.reissued" :id="reissuedId" class="given-text">{{ reissuedText(copy.legalName) }}</p>
    <a
      :aria-label="`${PRINT_AGAIN}: ${copy.legalName}`"
      :aria-describedby="helpIds"
      :href="adminFilingsApi.w2PrintPacketUrl(copy.employeeId, year)"
      target="_blank"
      rel="noopener"
    >
      <Button
        :label="PRINT_AGAIN"
        :aria-label="`${PRINT_AGAIN}: ${copy.legalName}`"
        :aria-describedby="helpIds"
        icon="pi pi-print"
        size="small"
        text
      />
    </a>
  </div>
</template>

<style scoped>
.given-text {
  margin: 0;
  font-size: 0.85rem;
  color: var(--p-text-color);
  overflow-wrap: anywhere;
}
.given-reprint {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.25rem;
  margin-top: 0.5rem;
}
@media (max-width: 575px) {
  .given-reprint :deep(.p-button) {
    min-height: 44px;
  }
}
</style>
