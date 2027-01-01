<script setup lang="ts">
/**
 * The Documents cell of the W-2 list: what a W-2 is for, and its PDFs. PAY-23:
 * "Download Copy D" reads as an action, not a label; buttons stack. PAY-317: on
 * a phone all of it is under the name instead, so the page has two of these.
 */
import { computed } from "vue";
import Button from "primevue/button";
import type { AsFiledRequest } from "../composables/useAsFiledW2s";
import { adminFilingsApi, type W2FiguresRow } from "../lib/api";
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
import { isAfterAnother, type OwnCopyAction, type OwnCopyRecord } from "../lib/w2-own-copy-rows";
import W2AsFiledActions from "./W2AsFiledActions.vue";
import W2GivenCopy from "./W2GivenCopy.vue";
import W2NotSentDocuments from "./W2NotSentDocuments.vue";
import W2OwnCopyAction from "./W2OwnCopyAction.vue";
import W2OwnCopyRecord from "./W2OwnCopyRecord.vue";

const props = defineProps<{
  row: W2FiguresRow;
  place: "documents" | "name";
  year: number;
  formAvailable: boolean;
  /** The note at the top names the employee. */
  isNamed: boolean;
  isForSupport: boolean;
  /** The print packet of the W-2 of now, or its correction, may go out. */
  canPrintNow: boolean;
  isOwedOnPaper: boolean;
  /** Instead of the print button of a row for support. */
  supportText: string;
  /** The warning above the buttons, as paragraphs. */
  warning: string[];
  actions: AsFiledActions | undefined;
  given: GivenCopy | undefined;
  /** The owner's own copies can be recorded. */
  ownCopy: OwnCopyAction | undefined;
  /** They are on record, so nothing else is given out. */
  ownRecord: OwnCopyRecord | undefined;
  busy: boolean;
}>();
const emit = defineEmits<{
  open: [request: AsFiledRequest];
  markGiven: [];
}>();

const id = computed(() => props.row.employeeId);
const ownId = computed(() => (props.place === "name" ? `name-${id.value}` : String(id.value)));
const warningId = computed(() => `w2-compare-${ownId.value}`);
const copyDHelpId = computed(() => `w2-copy-d-${ownId.value}`);
const supportId = computed(() => `w2-support-${ownId.value}`);
const hasSupportText = computed(() => props.isForSupport && !props.row.blocked);
const hasWarning = computed(() => !props.row.blocked && props.warning.length > 0);
/** The warning then comes after the reason. */
const isWarningAfter = computed(() => props.actions !== undefined && !props.actions.canPrint);
const hasCopyD = computed(
  () => props.formAvailable && (!props.row.blocked || onlyCopyHeld(props.row)),
);
/** Under Copy D, when it isn't the W-2 to give out. */
const copyDHelp = computed(() => {
  if (props.ownRecord) return ONLY_TO_COMPARE;
  if (props.actions && isCopyDOther(props.actions)) return COPY_D_IS_TODAYS;
  return !props.row.blocked &&
    props.row.filedMismatch !== undefined &&
    !props.canPrintNow &&
    !props.isForSupport
    ? ONLY_TO_COMPARE
    : null;
});
const givenTextId = computed(() => `w2-given-${props.place}-${id.value}`);
const copyDHelpIds = computed(
  () =>
    [
      props.given?.text ? givenTextId.value : "",
      copyDHelp.value ? copyDHelpId.value : "",
      hasSupportText.value ? supportId.value : "",
    ]
      .filter(Boolean)
      .join(" ") || undefined,
);
const hasOrdinaryMark = computed(
  () =>
    props.isOwedOnPaper &&
    props.canPrintNow &&
    !props.row.blocked &&
    !props.isNamed &&
    !props.isForSupport,
);
/** With two buttons that mark a W-2 as given, each names its own. */
const hasBothMarks = computed(() => hasOrdinaryMark.value && props.actions?.canMark === true);
const ordinaryMarkName = computed(() =>
  hasBothMarks.value
    ? `${MARK_GIVEN}: ${props.row.legalName}, corrected W-2`
    : `Mark ${props.row.legalName}'s corrected W-2 as given on paper`,
);
/** What a screen reader says with the print button. */
const printHelpIds = computed(
  () =>
    [
      props.warning.length > 0 ? warningId.value : "",
      props.row.employerNotKnown ? `w2-employer-${id.value}` : "",
    ]
      .filter(Boolean)
      .join(" ") || undefined,
);
</script>

<template>
  <span v-if="!formAvailable && !row.blocked && !ownCopy && !ownRecord" class="muted">—</span>
  <div v-else class="stack documents">
    <span v-if="row.blocked" class="muted small">On hold – see above</span>
    <div v-if="hasWarning && !isWarningAfter" :id="warningId" class="small print-warning">
      <p v-for="text in warning" :key="text">{{ text }}</p>
    </div>
    <W2AsFiledActions
      v-if="actions"
      class="as-filed"
      :actions="actions"
      :place="place"
      :has-other-mark="hasBothMarks"
      @open="(request) => emit('open', request)"
    />
    <div v-if="hasWarning && isWarningAfter" :id="warningId" class="small print-warning">
      <p v-for="text in warning" :key="text">{{ text }}</p>
    </div>
    <W2GivenCopy
      v-if="given"
      :copy="given"
      :year="year"
      :place="place"
      part="text"
    />
    <W2OwnCopyAction
      v-if="ownCopy"
      class="own-copy-place"
      :action="ownCopy"
      :place="place"
      :reason-id="given?.text && isAfterAnother(ownCopy) ? givenTextId : undefined"
      @open="(request) => emit('open', request)"
    />
    <W2OwnCopyRecord v-if="ownRecord" :record="ownRecord" :place="place" part="text" />
    <W2NotSentDocuments
      v-if="isNamed && !row.blocked"
      :row="row"
      :place="place"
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
      <p v-if="hasCopyD && copyDHelp" :id="copyDHelpId" class="small copy-d-help">{{ copyDHelp }}</p>
      <W2GivenCopy
        v-if="given"
        :copy="given"
        :year="year"
        :place="place"
        part="reprint"
      />
      <span v-if="hasSupportText" :id="supportId" class="small">{{ supportText }}</span>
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
          class="mark-given"
          :label="MARK_GIVEN"
          :aria-label="ordinaryMarkName"
          :aria-describedby="row.filedCorrection ? printHelpIds : undefined"
          icon="pi pi-check"
          size="small"
          text
          :loading="busy"
          @click="emit('markGiven')"
        />
      </template>
    </template>
    <W2OwnCopyRecord
      v-if="ownRecord"
      :record="ownRecord"
      :place="place"
      part="button"
      @open="(request) => emit('open', request)"
    />
  </div>
</template>

<style scoped>
.documents {
  gap: 0.25rem;
}
/* As wide as its text, so it starts where the links above it do. */
.mark-given {
  align-self: flex-start;
}
.print-warning + .as-filed,
.as-filed + .print-warning,
.own-copy-place:not(:first-child) {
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
  .documents :deep(.p-button) {
    min-height: 44px;
  }
}
</style>
