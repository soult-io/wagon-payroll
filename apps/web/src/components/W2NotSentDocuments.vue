<script setup lang="ts">
/**
 * PAY-316: the Documents cell of an employee who was not sent their W-2. Copy D
 * is for comparing; the print packet only for a W-2 that was left out of the
 * filing. The steps are in the note above the list (W2NotSentNote.vue).
 */
import { computed } from "vue";
import Button from "primevue/button";
import { adminFilingsApi, type W2FiguresRow } from "../lib/api";
import { notSentDocuments, SEE_WHAT_TO_DO, W2_NOT_SENT_ID } from "../lib/w2-not-sent-rows";

const props = defineProps<{
  row: W2FiguresRow;
  place: "documents" | "name";
  year: number;
  /** PAY-317: said about Copy D while the W-2 as filed can be given. */
  copyDHelp: string | null;
}>();

const documents = computed(() => {
  const shown = notSentDocuments(props.row);
  return props.copyDHelp && !shown.canPrint ? { ...shown, help: props.copyDHelp } : shown;
});
const helpId = computed(() => `w2-not-sent-help-${props.place}-${props.row.employeeId}`);

function goToNote(): void {
  document.getElementById(W2_NOT_SENT_ID)?.focus();
}
</script>

<template>
  <div class="stack not-sent-documents">
    <p v-if="documents.helpFirst" :id="helpId" class="small help">{{ documents.help }}</p>
    <a
      :aria-describedby="helpId"
      :href="adminFilingsApi.w2PdfUrl(row.employeeId, year)"
      target="_blank"
      rel="noopener"
    >
      <Button
        label="Download Copy D"
        :aria-describedby="helpId"
        icon="pi pi-download"
        size="small"
        text
      />
    </a>
    <p v-if="!documents.helpFirst" :id="helpId" class="small help">{{ documents.help }}</p>
    <a
      v-if="documents.canPrint"
      :aria-describedby="helpId"
      :href="adminFilingsApi.w2PrintPacketUrl(row.employeeId, year)"
      target="_blank"
      rel="noopener"
    >
      <Button
        label="Print packet"
        :aria-describedby="helpId"
        icon="pi pi-print"
        size="small"
        text
      />
    </a>
    <a
      :href="`#${W2_NOT_SENT_ID}`"
      :aria-label="`${SEE_WHAT_TO_DO} about ${row.legalName}'s W-2`"
      class="note-link"
      @click.prevent="goToNote"
    >{{ SEE_WHAT_TO_DO }}</a>
  </div>
</template>

<style scoped>
.not-sent-documents {
  gap: 0.25rem;
}
.help {
  margin: 0;
}
@media (max-width: 575px) {
  .not-sent-documents :deep(.p-button),
  .note-link {
    min-height: 44px;
  }
  .note-link {
    display: flex;
    align-items: center;
  }
}
</style>
