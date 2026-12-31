<script setup lang="ts">
/**
 * The Documents cell of the W-2 list: what a W-2 is for, and its PDFs. PAY-23:
 * "Download Copy D" reads as an action, not a label; buttons stack. PAY-317: on
 * a phone the buttons for the W-2 as filed are under the name instead.
 */
import { computed } from "vue";
import Button from "primevue/button";
import type { AsFiledEntry } from "@payroll/shared";
import { adminFilingsApi, type W2FiguresRow } from "../lib/api";
import { DONT_PRINT_TEXT } from "../lib/ein-not-recorded-copy";
import {
  type AsFiledActions,
  type AsFiledPlace,
  COPY_D_IS_TODAYS,
  type GivenCopy,
  isCopyDOther,
  MARK_GIVEN,
} from "../lib/w2-as-filed-rows";
import { onlyCopyHeld } from "../lib/w2-issues";
import { ONLY_TO_COMPARE } from "../lib/w2-not-sent-rows";
import W2AsFiledActions from "./W2AsFiledActions.vue";
import W2GivenCopy from "./W2GivenCopy.vue";
import W2NotSentDocuments from "./W2NotSentDocuments.vue";

const props = defineProps<{
  row: W2FiguresRow;
  year: number;
  formAvailable: boolean;
  /** The note at the top names the employee. */
  isNamed: boolean;
  isForSupport: boolean;
  /** The print packet of the W-2 of now, or its correction, may go out. */
  canPrintNow: boolean;
  isOwedOnPaper: boolean;
  /** The warning above the buttons, as paragraphs. */
  warning: string[];
  actions: AsFiledActions | undefined;
  given: GivenCopy | undefined;
  busy: boolean;
}>();
const emit = defineEmits<{
  open: [kind: "print" | "given", entry: AsFiledEntry, place: AsFiledPlace];
  markGiven: [];
}>();

const id = computed(() => props.row.employeeId);
const hasWarning = computed(() => !props.row.blocked && props.warning.length > 0);
/** The warning then comes after the reason. */
const isWarningAfter = computed(() => props.actions !== undefined && !props.actions.canPrint);
const hasCopyD = computed(
  () => props.formAvailable && (!props.row.blocked || onlyCopyHeld(props.row)),
);
/** Under Copy D, when it isn't the W-2 to give out. */
const copyDHelp = computed(() => {
  if (props.actions && isCopyDOther(props.actions)) return COPY_D_IS_TODAYS;
  return !props.row.blocked &&
    props.row.filedMismatch !== undefined &&
    !props.canPrintNow &&
    !props.isForSupport
    ? ONLY_TO_COMPARE
    : null;
});
const copyDHelpIds = computed(
  () =>
    [
      props.given?.text ? `w2-given-documents-${id.value}` : "",
      copyDHelp.value ? `w2-copy-d-${id.value}` : "",
    ]
      .filter(Boolean)
      .join(" ") || undefined,
);
/** What a screen reader says with the print button. */
const printHelpIds = computed(
  () =>
    [
      props.warning.length > 0 ? `w2-compare-${id.value}` : "",
      props.row.employerNotKnown ? `w2-employer-${id.value}` : "",
    ]
      .filter(Boolean)
      .join(" ") || undefined,
);
</script>

<template>
  <span v-if="!formAvailable && !row.blocked" class="muted">—</span>
  <div v-else class="stack documents">
    <span v-if="row.blocked" class="muted small">On hold – see above</span>
    <div v-if="hasWarning && !isWarningAfter" :id="`w2-compare-${id}`" class="small print-warning">
      <p v-for="text in warning" :key="text">{{ text }}</p>
    </div>
    <W2AsFiledActions
      v-if="actions"
      class="not-on-phone"
      :actions="actions"
      place="documents"
      :year="year"
      @open="(...task) => emit('open', ...task)"
    />
    <div v-if="hasWarning && isWarningAfter" :id="`w2-compare-${id}`" class="small print-warning">
      <p v-for="text in warning" :key="text">{{ text }}</p>
    </div>
    <W2GivenCopy
      v-if="given"
      class="not-on-phone"
      :copy="given"
      :year="year"
      place="documents"
      part="text"
    />
    <W2NotSentDocuments
      v-if="isNamed && !row.blocked"
      :row="row"
      :year="year"
      :copy-d-help="actions && isCopyDOther(actions) ? COPY_D_IS_TODAYS : null"
    />
    <template v-else>
      <a
        v-if="hasCopyD"
        :aria-describedby="copyDHelpIds"
        :href="adminFilingsApi.w2PdfUrl(id, year)"
        target="_blank"
        rel="noopener"
      >
        <Button
          label="Download Copy D"
          :aria-describedby="copyDHelpIds"
          icon="pi pi-download"
          size="small"
          text
        />
      </a>
      <p v-if="hasCopyD && copyDHelp" :id="`w2-copy-d-${id}`" class="small copy-d-help">{{ copyDHelp }}</p>
      <W2GivenCopy
        v-if="given"
        class="not-on-phone"
        :copy="given"
        :year="year"
        place="documents"
        part="reprint"
      />
      <span v-if="isForSupport && !row.blocked" class="small">{{ DONT_PRINT_TEXT }}</span>
      <template v-else-if="canPrintNow && !row.blocked">
        <a
          :aria-describedby="printHelpIds"
          :href="adminFilingsApi.w2PrintPacketUrl(id, year)"
          target="_blank"
          rel="noopener"
        >
          <Button
            :label="row.corrected ? 'Print corrected W-2' : 'Print packet'"
            :aria-describedby="printHelpIds"
            icon="pi pi-print"
            size="small"
            text
          />
        </a>
        <!-- PAY-206: only employees still owed the corrected copy on paper. -->
        <Button
          v-if="isOwedOnPaper"
          :label="MARK_GIVEN"
          :aria-label="`Mark ${row.legalName}'s corrected W-2 as given on paper`"
          icon="pi pi-check"
          size="small"
          text
          :loading="busy"
          @click="emit('markGiven')"
        />
      </template>
    </template>
  </div>
</template>

<style scoped>
.documents {
  gap: 0.25rem;
}
.print-warning + .not-on-phone,
.not-on-phone + .print-warning {
  margin-top: 0.5rem;
}
.print-warning p,
.copy-d-help {
  margin: 0;
}
.print-warning p + p {
  margin-top: 0.5rem;
}
@media (max-width: 575px) {
  .documents .not-on-phone {
    display: none;
  }
}
</style>
