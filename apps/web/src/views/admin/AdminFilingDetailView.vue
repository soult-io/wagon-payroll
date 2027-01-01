<script setup lang="ts">
/**
 * Admin filing detail (PAY-10): the frozen Form 941 worksheet (line-by-line,
 * with the per-month liability breakdown and snapshot hash), the
 * adjustment/notice records for the quarter (D3 — add/edit/delete), the
 * admin-editable line-7 fractions-of-cents (D4), the mark-as-filed action
 * (D2 track-only — date + method + reference), and the "How to file" help
 * dialog with self-filing instructions.
 *
 * PAY-206: the W-2 list shows which W-2s were corrected after the employee
 * got them, how each latest copy was given, and — for paper employees still
 * owed a corrected copy — a banner, "Print corrected W-2" and "Mark given
 * on paper". Recording the SSA filing is never held by them (warning only).
 *
 * Spec 24 (PAY-116) PR-4: W-2 state lines (boxes 15–17), W-3 box c and
 * boxes 15–17, the State tax check card, the notice-hold line, the W-3 as a
 * records copy, the two-up and more-than-one-W-2 help, the Business Services
 * Online copy (E1/E2) and the state filing checklist. Display logic and copy
 * live in lib/w2-filing.ts.
 *
 * PAY-317: printing a filed year's W-2 as it was filed, and recording it as
 * given: composables/useAsFiledW2s.ts and the W2AsFiled* components.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import {
  APP_TIMEZONE,
  hasFiledTexts,
  type FilingAsk,
  type SentAnswers,
  STATE_ID_MIN_YEAR,
  type StateNumberGiven,
  w2NotSentNote,
} from "@payroll/shared";
import { useRoute } from "vue-router";
import Button from "primevue/button";
import DataTable from "primevue/datatable";
import Column from "primevue/column";
import Dialog from "primevue/dialog";
import InputText from "primevue/inputtext";
import DatePicker from "primevue/datepicker";
import Select from "primevue/select";
import Textarea from "primevue/textarea";
import Skeleton from "primevue/skeleton";
import Tag from "primevue/tag";
import Message from "primevue/message";
import PageHeader from "../../components/PageHeader.vue";
import BackButton from "../../components/BackButton.vue";
import StatusChip from "../../components/StatusChip.vue";
import MissingTaxConfigBanner from "../../components/MissingTaxConfigBanner.vue";
import FiledEinDialog from "../../components/FiledEinDialog.vue";
import FiledEmployerNote from "../../components/FiledEmployerNote.vue";
// biome-ignore lint/style/useImportType: the template renders <FilingQuestions>; a type-only import would leave it out without an error.
import FilingQuestions from "../../components/FilingQuestions.vue";
import RecomputeW2Warning from "../../components/RecomputeW2Warning.vue";
import StateIdReleaseDialog from "../../components/StateIdReleaseDialog.vue";
import W2Delivery from "../../components/W2Delivery.vue";
import W2AsFiledWindows from "../../components/W2AsFiledWindows.vue";
import W2Documents from "../../components/W2Documents.vue";
import W2NotInList from "../../components/W2NotInList.vue";
import W2NotSentNote from "../../components/W2NotSentNote.vue";
import W2OwnCopiesNotInList from "../../components/W2OwnCopiesNotInList.vue";
import W2UndeliveredNotices from "../../components/W2UndeliveredNotices.vue";
import {
  adminFilingsApi,
  ApiError,
  type AdjustmentInput,
  type EmployerAsFiled,
  type FilingAttachment,
  type FilingCorrection,
  type FormerEmployeeW2Access,
  type TaxAdjustmentRow,
  type TaxFilingRow,
  type UndeliveredNotice,
  type W2FiguresRow,
  type W2Issue,
  type W2NotSentRow,
  type W2ReleaseResult,
  type W2StateCheck,
  type Worksheet940,
  type Worksheet941,
  type WorksheetRecomputePreview,
  type WorksheetW3,
} from "../../lib/api";
import {
  fieldRow as row,
  filingName,
  form940Rows,
  formLabel,
  periodLabel as periodText,
  recomputeDiffRows,
  WORKSHEET_940_FIELDS as F940,
  WORKSHEET_941_FIELDS as F941,
  type WorksheetLine,
} from "../../lib/worksheet-labels";
import { useAsFiledW2s } from "../../composables/useAsFiledW2s";
import { useDates } from "../../composables/useDates";
import { useMoney } from "../../composables/useMoney";
import { useConfirm } from "primevue/useconfirm";
import { useMarkFiledSteps } from "../../composables/useMarkFiledSteps";
import { useNotify } from "../../composables/useNotify";
import {
  formNotAvailableText,
  hasUnreadableTotals,
  holdsFiling,
  mustWaitForAll,
  RECONCILIATION_POINTER_TEXT,
  markFiledRefusalText,
  STALE_TOTALS_TEXT,
  yearIssueStatesText,
  w2BlockedText,
  w2IssueKey,
  w2IssueLabel,
  w2IssueText,
  w2LoadErrorText,
  w2WarningsOnlyText,
} from "../../lib/w2-issues";
import { type FiledEinContent, filedEinContent } from "../../lib/filed-ein-copy";
import { filedEmployerNote, withEmployerNote } from "../../lib/filed-employer-copy";
import {
  CANT_TELL_LEFT,
  DATE_CHANGED,
  FILE_TITLES,
  NOT_RECORDED,
} from "../../lib/filing-questions";
import {
  CHANGED_W2_TAG,
  CONTACT_SUPPORT_TEXT,
  changedW2Banner,
  DONT_PRINT_TEXT,
} from "../../lib/ein-not-recorded-copy";
import {
  CHECK_BEFORE_GIVING_TAG,
  needsCheckBeforeGiving,
  NOT_AS_FILED_TITLE,
  NOT_SENT_CHECKS,
  NOT_SENT_TAG,
  notAsFiledText,
  notSentStatus,
  printWarning,
  W2_NOT_AS_FILED,
} from "../../lib/w2-not-sent-rows";
import { differentLead, MAY_NOT_MATCH_TAG, ownCopiesGivenText } from "../../lib/w2-own-copy-rows";
import {
  changedAfterFilingText,
  DIFFERENT_TAG,
  DIFFERENT_W2C_TEXT,
  formerIntroText,
  givenAsFiledText,
  NEEDS_FILED_TAG,
  printedAsFiledText,
  undeliveredTexts,
} from "../../lib/w2-as-filed-rows";
import {
  blockedCorrectionText,
  ELECTRONIC_ON_PAPER_TEXT,
  EMPLOYER_CHECK_TAG,
  employerNote,
  FILED_CORRECTION_ONLINE_TEXT,
  FILED_CORRECTION_TEXT,
  filedW2OnlineTexts,
  MARK_FILED_EMPLOYER_TEXT,
  onlineForSupportText,
  paperTooText,
  w3EmployerNotKnownText,
  WILL_BE_POSTED_TAG,
} from "../../lib/w2-employer-copy";
import {
  box15MissingIdState,
  box15MissingIdText,
  box15MissingKept,
  bsoMultiFormText,
  contactMissingText,
  lineStates,
  markFiledLeadText,
  multiW2Text,
  type PaperPrint,
  paperDeliveryText,
  recomputeText,
  recomputeW2Warning,
  STATE_CHECK_INTRO,
  STATE_CHECK_WITHHELD,
  stateCheckText,
  stateFilingChecklist,
  stateIdSourceTag,
  stateLineText,
  reconsentBannerText,
  twoUpHelpText,
  unrecordedPayText,
  W2_DOWNLOAD_STEP,
  W3_ON_HOLD_TEXT,
  W3_RECORDS_NOTE,
  W3_STATE_CHECK_HOLD_TEXT,
  w3WorksheetLines,
} from "../../lib/w2-filing";
import {
  keepsGivenW2,
  type ReleaseDialogContent,
  releasedCardTexts,
  releasedMarkFiledTexts,
  releaseDialogContent,
  releaseToast,
  type StateHoldItem,
  sendWithoutLabel,
  stateHoldItems,
} from "../../lib/w2-state-release";

const route = useRoute();
const { date, longDate, companyToday, toIso, fromIso } = useDates();
const { money } = useMoney();
const notify = useNotify();
const confirm = useConfirm();

const filingId = Number(route.params.id);

const loading = ref(true);
const filing = ref<TaxFilingRow | null>(null);
/** The company's, from the server. */
const timeZone = ref<string>(APP_TIMEZONE);
const adjustments = ref<TaxAdjustmentRow[]>([]);
/** PAY-11: per-employee W-2 figures for the W-2/W-3 detail (no PII). */
const w2Rows = ref<W2FiguresRow[]>([]);
/** Spec 24 (PAY-116): year-level issues (a state's W-2 tax vs its pay runs). */
const w2YearIssues = ref<W2Issue[]>([]);
/** Spec 24 (PAY-116) PR-4: the year's "your W-2 is ready" email already went out. */
const w2Notified = ref(false);
/** Spec 24 (PAY-116) PR-4 (I3): per-state tax check. */
const stateChecks = ref<W2StateCheck[]>([]);
/** PAY-222 part 2: held or released W-2s whose given copy shows the state's number. */
const stateNumberGiven = ref<StateNumberGiven[]>([]);
/** PAY-208 (2.2d): employees on earlier online-W-2 terms for this year. */
const w2ReconsentNeeded = ref(0);
/** PAY-208 (A6): the W-2 contact is complete. */
const w2ContactReady = ref(true);
/** PAY-208 ((j)(5)(ii)): consented notices of this year that bounced. */
const w2Undelivered = ref<UndeliveredNotice[]>([]);
/** PAY-217: former employees who can still get this W-2 online ((j)(6)). */
const w2Former = ref<FormerEmployeeW2Access[]>([]);
/** PAY-316: not sent their W-2, because it doesn't match the filing. */
const w2NotSent = ref<W2NotSentRow[]>([]);
const recomputeSafe = ref(false);
const SIGN_IN_TEXT: Record<FormerEmployeeW2Access["signIn"], string> = {
  can_sign_in: "Can sign in",
  locked: "Locked out",
  setting_up: "Setting up",
  no_sign_in: "Can't sign in",
};

/** PAY-316: a W-2 that doesn't match the filing gets steps that stay until closed. */
function markPaperFailed(err: unknown, name: string, year: number, summary: string): void {
  if (err instanceof ApiError && err.code === W2_NOT_AS_FILED) {
    notify.stickyError(NOT_AS_FILED_TITLE, notAsFiledText(name, year));
  } else notify.error(err, summary);
}

/** PAY-217: record that a former employee got the current W-2 on paper (confirmed first, C3). */
function markFormerHanded(row: FormerEmployeeW2Access): void {
  const year = filing.value?.year;
  if (year === undefined) return;
  confirm.require({
    message: `Only do this after you have handed or mailed ${row.legalName} their ${year} W-2 on paper. This can't be undone.`,
    header: `Mark ${row.legalName}'s W-2 as handed on paper?`,
    icon: "pi pi-exclamation-triangle",
    rejectProps: { label: "Cancel", severity: "secondary", text: true },
    acceptProps: { label: "Yes, mark it handed" },
    accept: async () => {
      markPaperBusy.value = row.employeeId;
      try {
        await adminFilingsApi.w2MarkGivenOnPaper(row.employeeId, year);
        await loadW2List(year);
        notify.success(`${row.legalName}'s W-2 is marked as handed on paper.`);
      } catch (err) {
        markPaperFailed(err, row.legalName, year, "Could not mark the W-2 as handed");
      } finally {
        markPaperBusy.value = null;
      }
    },
  });
}
/** PAY-24: uploaded confirmation/evidence documents (metadata only). */
const attachments = ref<FilingAttachment[]>([]);
/** PAY-25: past worksheet corrections (audit trail on the detail page). */
const corrections = ref<FilingCorrection[]>([]);

const filed = computed(() => filing.value?.status === "filed");
/** PAY-316: filed, and a tax year from 2026. */
const filedTexts = computed(() => hasFiledTexts(filing.value?.year ?? 0, filed.value));
/** PAY-162: the year whose federal tax settings are missing (409 on load). */
const missingConfigYear = ref<number | null>(null);
/** Spec 24 (PAY-116) PR-4 round 4: a W-2 itself is on hold, and the W-3 with it. */
const rowHold = computed(() => w2Rows.value.some(holdsFiling));
/** PAY-162: any W-2 of the year blocked → the W-3 is held too. */
const anyW2Blocked = computed(
  () => rowHold.value || w2YearIssues.value.some((i) => i.severity === "block"),
);
/** PAY-316: in a filed year the banner is about giving W-2s out, so any hold counts. */
const showBlockedBanner = computed(
  () => anyW2Blocked.value || (filedTexts.value && w2Rows.value.some((r) => r.blocked)),
);
/** Round 4: the year's block issues (a state's W-2 tax vs its issued pay runs). */
const yearBlockIssues = computed(() => w2YearIssues.value.filter((i) => i.severity === "block"));
/** Round 4: only the year-level state tax check holds the W-3 (every W-2 can be downloaded). */
const yearOnly = computed(() => !rowHold.value && yearBlockIssues.value.length > 0);
/** Round 4: states of the year's holds; "*" when an issue names no state. */
const heldStates = computed(() => new Set(yearBlockIssues.value.map((i) => i.state ?? "*")));
/** PAY-162: the W-2 list failed to load — hold everything that depends on it. */
const w2LoadError = ref(false);
/** PAY-162 (D3): the official W-2/W-3 form is bundled for the year. */
const w2FormAvailable = ref(true);
/**
 * PAY-162: W-2s with a block or warn issue, for the "need attention" list.
 * Info issues (e.g. period_spans_move) are notes, not something to fix.
 */
const attentionRows = computed(() =>
  w2Rows.value.filter((r) => r.issues.some((i) => i.severity === "block" || i.severity === "warn")),
);
/** Spec 24 (PAY-116) PR-4: year-level holds and warnings, listed under "W-2s that need attention". */
const yearAttention = computed(() =>
  w2YearIssues.value.filter((i) => i.severity === "block" || i.severity === "warn"),
);
const anyUnreadableTotals = computed(() => w2Rows.value.some(hasUnreadableTotals));
/** PAY-222: the W-2s that are not on hold must wait too. */
const waitAll = computed(() =>
  mustWaitForAll({
    w2s: w2Rows.value,
    yearIssues: w2YearIssues.value,
    formAvailable: w2FormAvailable.value,
    year: filing.value?.year,
    notified: w2Notified.value,
  }),
);
/** Spec 24 (PAY-116): the year has W-2 state lines (boxes 15–17). */
const hasStateBoxes = computed(() => (filing.value?.year ?? 0) >= STATE_ID_MIN_YEAR);
/** PAY-222 part 2: the SSA due date has passed. */
const pastDue = computed(() => asFiled.today.value > (filing.value?.dueDate ?? ""));
/** PAY-222 part 2: W-3 card text while a state's number is left blank; [] when none is. */
const releasedTexts = computed(() =>
  releasedCardTexts({
    rows: w2Rows.value,
    given: stateNumberGiven.value,
    dueDate: filing.value?.dueDate ?? "",
    late: pastDue.value,
    held: anyW2Blocked.value,
    filed: filed.value,
    canMarkFiled: !markFiledHeld.value,
  }),
);
/**
 * PR-4 (carry-over e): the one box 15 state printed without an account number.
 * PAY-222 part 2: not once filed (the app then refuses a number), nor when
 * the number was left blank on purpose (releasedTexts).
 */
const box15MissingState = computed(() =>
  filed.value || releasedTexts.value.length > 0 ? null : box15MissingIdState(w2Rows.value),
);
/** A W-2 already given still shows a number for that state. */
const box15NumberKept = computed(() =>
  box15MissingKept(stateNumberGiven.value, box15MissingState.value),
);
/** PAY-222 part 2: the same in the "Mark as filed" dialog. */
const releasedMarkFiled = computed(() =>
  releasedMarkFiledTexts(w2Rows.value, stateNumberGiven.value),
);
/** PAY-222 part 2: states whose account number holds W-2s. */
const stateHolds = computed(() =>
  stateHoldItems({
    rows: w2Rows.value,
    given: stateNumberGiven.value,
    year: filing.value?.year ?? 0,
    loaded: !w2LoadError.value,
    formAvailable: w2FormAvailable.value,
    filed: filed.value,
    yearOnHold: yearBlockIssues.value.length > 0,
  }),
);
/** PR-4 (U7): Business Services Online copy when some employee has more than one W-2. */
const bsoText = computed(() => bsoMultiFormText(w2Rows.value));
/** PR-4 (U8): the "How to file" state lines. */
const stateChecklist = computed(() => stateFilingChecklist(w2Rows.value));
/** PR-4 (U6): employees with more than one W-2. */
const multiFormRows = computed(() => w2Rows.value.filter((r) => r.formCount > 1));

/** Apply one admin W-2 list response. */
function applyW2List(list: Awaited<ReturnType<typeof adminFilingsApi.w2List>>): void {
  w2Rows.value = list.w2s;
  w2YearIssues.value = list.yearIssues;
  w2FormAvailable.value = list.formAvailable;
  w2Notified.value = list.notified;
  stateChecks.value = list.stateChecks;
  stateNumberGiven.value = list.stateNumberGiven ?? [];
  w2ReconsentNeeded.value = list.reconsentNeeded ?? 0;
  w2ContactReady.value = list.contactReady ?? true;
  w2Undelivered.value = list.undeliveredNotices ?? [];
  w2Former.value = list.formerEmployeeAccess ?? [];
  einNotRecorded.value = list.einNotRecorded ?? false;
  w2NotSent.value = list.notSent ?? [];
  recomputeSafe.value = list.recomputeSafe ?? false;
  asFiled.apply(list);
}

let lastListRequest = 0;
/** Only the answer to the latest request counts, also when it is an error. */
async function loadW2List(year: number): Promise<void> {
  lastListRequest += 1;
  const request = lastListRequest;
  try {
    const list = await adminFilingsApi.w2List(year);
    if (request !== lastListRequest) return;
    applyW2List(list);
    w2LoadError.value = false;
  } catch (err) {
    if (request === lastListRequest) throw err;
  }
}

/** PAY-317: after a print, or once one was recorded as given. */
async function reloadW2List(): Promise<void> {
  const year = filing.value?.year;
  if (year === undefined) return;
  try {
    await loadW2List(year);
  } catch {
    w2LoadError.value = true;
    clearFiledW2s();
  }
}
/** Nothing is known about them without the list. */
function clearFiledW2s(): void {
  w2NotSent.value = [];
  asFiled.apply(null);
}

/** Round 4: the row has a state line in a state whose year-level tax check holds the W-3. */
function inHeldState(row: W2FiguresRow): boolean {
  const held = heldStates.value;
  if (held.size === 0) return false;
  return row.stateLines.some((l) => held.has("*") || held.has(l.state));
}

/** PR-4 (B3): a reconciliation_mismatch line points to the State tax check when it shows that state. */
function yearIssueText(issue: W2Issue, year: number): string {
  const text = w2IssueText(issue, { legalName: "", year });
  const shown =
    issue.code === "reconciliation_mismatch" &&
    stateChecks.value.some((c) => c.state === issue.state);
  return shown ? `${text} ${RECONCILIATION_POINTER_TEXT}` : text;
}
/** PAY-206: any W-2 corrected after the employee got it (SSA note). */
const anyW2Corrected = computed(() => w2Rows.value.some((r) => r.corrected));
/** PAY-304: filed, and nobody can say with which EIN. */
const einNotRecorded = ref(false);
/** PAY-304: filed, and nobody can say with which business name and address. */
const employerNotKnown = ref(false);
const employerAsFiled = ref<EmployerAsFiled>(null);
function employerNoteFor(asFiled: EmployerAsFiled | undefined, year: number, on: string) {
  return filedEmployerNote(asFiled, { year, filedOn: longDate(on) }, lineStates(w2Rows.value));
}
const employerFiledNote = computed(() => {
  const { year, filedOn: on } = filing.value ?? {};
  return year !== undefined && on ? employerNoteFor(employerAsFiled.value, year, on) : null;
});
/** The rows for which the business name and address still have to be checked. */
const isEmployerInQuestion = (row: W2FiguresRow): boolean =>
  row.employerNotKnown === true && !ownRecordOf(row);
const w2EmployerNote = computed(() =>
  w2Rows.value.some(isEmployerInQuestion) ? employerNote(w2Rows.value, filed.value) : null,
);
/** PAY-316: the note under the "Filed" message; null when it names nobody. */
const notSentNote = computed(() => {
  if (!filing.value || !filed.value || w2NotSent.value.length === 0) return null;
  const { year, dueDate, phase } = asFiled.due.value;
  return w2NotSentNote({
    employees: asFiled.notSentEmployees.value,
    year,
    dueDate,
    phase,
    recomputeSafe: recomputeSafe.value,
  });
});
const notSentIds = computed(() => new Set(w2NotSent.value.map((e) => e.employeeId)));
/** PAY-316: the note says that we have no record they got their W-2, so no other text says they did. */
const isNotSent = (row: Pick<W2FiguresRow, "employeeId">): boolean =>
  notSentIds.value.has(row.employeeId);
/** The rows that the banners about changed and corrected W-2s are for. */
const otherRows = computed(() => w2Rows.value.filter((r) => !isNotSent(r)));
const asFiled = useAsFiledW2s({
  filing,
  timeZone,
  rows: w2Rows,
  notSent: w2NotSent,
  undelivered: w2Undelivered,
  isForSupport,
  reload: reloadW2List,
});
const {
  task: asFiledTask,
  due: asFiledDue,
  ownCopies,
  anyDiffering,
  differingIds,
  changedIds,
  changedAfterIds,
} = asFiled;
const { own: ownCopyActions, records: ownRecords, notInList, recordsWithoutRow } = ownCopies;
/** The page's part of a row, for the W-2 as filed (PAY-317). */
const actionsOf = (row: W2FiguresRow) => asFiled.actions.value.get(row.employeeId);
const givenOf = (row: W2FiguresRow) => asFiled.given.value.get(row.employeeId);
const ownRecordOf = (row: Pick<W2FiguresRow, "employeeId">) => ownRecords.value.get(row.employeeId);
/** When a former employee got the paper copy; the W-2 given as filed and the owner's own copies count too, also while the W-2 is on hold. */
const paperHandedOn = (row: FormerEmployeeW2Access): string | null =>
  row.paperHandedOn ??
  asFiled.givenAsFiled.value.get(row.employeeId)?.on ??
  ownRecordOf(row)?.entry.on ??
  null;
/** In the "Paper copy" cell; null: "Mark handed on paper". */
function formerPaperTextOf(row: FormerEmployeeW2Access): string | null {
  const { employeeId, legalName } = row;
  if (supportIds.value.has(employeeId)) return CONTACT_SUPPORT_TEXT;
  const changed = asFiled.recordChangedTextOf(row);
  if (changed !== null) return changed;
  if (changedAfterIds.value.has(employeeId)) {
    return changedAfterFilingText(legalName, filing.value?.year ?? 0);
  }
  const isClosed =
    filedTexts.value && (row.canMarkPaper === false || differingIds.value.has(employeeId));
  return ownCopies.formerText(row, isClosed);
}
const undeliveredMessage = computed(() =>
  undeliveredTexts(w2Undelivered.value, {
    ...asFiledDue.value,
    filed: filedTexts.value,
    differing: differingIds.value,
    changed: changedIds.value,
    changedAfter: changedAfterIds.value,
    reposted: repostedIds.value,
    onlineForSupport: onlineForSupportIds.value,
    recordText: ownCopies.recordUndelivered,
  }),
);
const differentFromFiledLead = computed(() =>
  differentLead({ differing: anyDiffering.value, own: ownCopies.anyRowMayNotMatch.value }),
);
const needsCheck = (row: W2FiguresRow): boolean =>
  needsCheckBeforeGiving(row) ||
  givenOf(row)?.checkFirst === true ||
  ownRecordOf(row)?.checkFirst === true;
/** The filed W-2 can't be printed, and neither can the one of now: the row gives the reason. */
function isRefused(row: W2FiguresRow): boolean {
  const entry = actionsOf(row)?.entry;
  return entry !== undefined && !entry.canPrint && !entry.ordinary;
}
/**
 * The print packet and "Mark given on paper" of the W-2 of now. Not when it
 * differs from the filing, unless a correction of the business name or address
 * is owed: that one has the filed figures.
 */
function canPrintNow(row: W2FiguresRow): boolean {
  if (givenOf(row) || ownRecordOf(row)) return false;
  if (asFiled.isOrdinary(row)) return true;
  if (row.employerCorrectionBlocked) return false;
  if (row.filedMismatch === "ein_not_recorded") return !isRefused(row);
  return (
    row.filedMismatch !== "differs" ||
    (row.employerCorrectionOwed === true && row.correctionToFurnish)
  );
}
/** The warning above a W-2's buttons, as paragraphs; [] when it has none. */
function warningOf(row: W2FiguresRow): string[] {
  if (isNotSent(row) || isForSupport(row) || givenOf(row) || ownRecordOf(row)) return [];
  if (row.filedCorrection === "to_post" && isOwedOnPaper(row)) return [paperTooText(row.legalName)];
  if (row.filedMismatch === "ein_not_recorded" && isRefused(row)) return [];
  const actions = actionsOf(row);
  const otherwise = isRefused(row) ? "refused" : "unknown";
  return printWarning(row, {
    year: filing.value?.year ?? 0,
    einNotRecorded: einNotRecorded.value,
    asFiled: actions?.canPrint ? "print" : otherwise,
  });
}
/** The texts are long for a table cell. */
const documentsWidth = computed(() =>
  asFiled.actions.value.size > 0 ||
  asFiled.given.value.size > 0 ||
  ownCopyActions.value.size > 0 ||
  ownRecords.value.size > 0 ||
  otherRows.value.some(
    (r) => !r.blocked && (warningOf(r).length > 0 || r.filedCorrection === "support"),
  )
    ? "min(24rem, 75vw)"
    : "11rem",
);
/** In a filed year, the button next to a name says which W-2 to print. */
const paperPrint = computed<PaperPrint>(() => {
  if (!filedTexts.value) return "packet";
  return waitAll.value ? "wait" : "as_filed";
});
/** PAY-304: this W-2 changed, but a new copy could show another EIN, or other details, than the one sent. */
function isForSupport(
  row: Pick<
    W2FiguresRow,
    | "employeeId"
    | "correctionToFurnish"
    | "employerCorrectionOwed"
    | "employerCorrectionBlocked"
    | "filedCorrection"
  >,
): boolean {
  // Their own text says it.
  if (ownRecordOf(row)) return false;
  // The W-2 as filed is no new copy of the W-2 here, so none of this is about it.
  if (asFiled.actions.value.get(row.employeeId)?.canPrint) return false;
  return (
    (einNotRecorded.value && (row.correctionToFurnish || row.employerCorrectionOwed === true)) ||
    row.employerCorrectionBlocked === true ||
    row.filedCorrection === "support"
  );
}
const supportIds = computed(
  () => new Set(otherRows.value.filter(isForSupport).map((r) => r.employeeId)),
);
/** PAY-206: still owed the corrected copy on paper; PAY-303: also when we can't reach them online. */
const isOwedOnPaper = (r: W2FiguresRow): boolean =>
  r.correctionToFurnish &&
  (!r.consented || r.filedCorrection === "on_paper") &&
  !isForSupport(r) &&
  canPrintNow(r);
const paperCorrectionRows = computed(() => w2Rows.value.filter(isOwedOnPaper));
/** PAY-304: some of them for the business name or address, in a filed year. */
const filedCorrectionOwed = computed(() =>
  paperCorrectionRows.value.some((r) => r.employerCorrectionOwed),
);
/** PAY-304: the same, owed online and not posted yet. */
const filedCorrectionOnline = computed(() =>
  otherRows.value.some(
    (r) =>
      r.employerCorrectionToPost ||
      (r.employerCorrectionOwed &&
        r.correctionToFurnish &&
        r.consented &&
        !r.employerCorrectionBlocked &&
        !isForSupport(r)),
  ),
);
/** PAY-303: the app posts the W-2 as filed for them. */
const toPostRows = computed(() => w2Rows.value.filter((r) => r.filedCorrection === "to_post"));
/** Of these, those who don't need it on paper as well. */
const repostedIds = computed(
  () => new Set(toPostRows.value.filter((r) => !isOwedOnPaper(r)).map((r) => r.employeeId)),
);
/** PAY-303: whose W-2 online only support can correct. */
const onlineForSupportIds = computed(
  () =>
    new Set(w2Rows.value.filter((r) => r.filedCorrection === "support").map((r) => r.employeeId)),
);
const filedCorrectionBlocked = computed(() =>
  blockedCorrectionText(
    otherRows.value.filter((r) => r.employerCorrectionBlocked && isForSupport(r)).length,
    filing.value?.year ?? 0,
  ),
);
const markPaperBusy = ref<number | null>(null);
/**
 * The rows that the paper-correction banner counts. Those owed for the name or
 * address have their own note above the list, and one that doesn't match the
 * filing has its own warning (PAY-316): "print it" would be wrong.
 */
const bannerRows = computed(() =>
  paperCorrectionRows.value.filter((r) => !r.employerCorrectionOwed && !r.filedMismatch),
);
const isElectronicOnPaper = computed(() => bannerRows.value.some((r) => r.consented));
/** PAY-206: the paper-correction banner, singular or plural. */
const paperCorrectionBanner = computed(() => {
  const y = filing.value?.year ?? 0;
  // Its text is about the EIN; the other rows for support have their own note above the list.
  if (einNotRecorded.value && supportIds.value.size > 0)
    return changedW2Banner(supportIds.value.size, y);
  const n = bannerRows.value.length;
  if (n === 0) return null;
  return n === 1
    ? `1 employee needs a corrected paper W-2 for ${y}. Print it, give or mail it to them, then choose "Mark given on paper".`
    : `${n} employees need a corrected paper W-2 for ${y}. Print each one, give or mail it to them, then choose "Mark given on paper".`;
});
/** PAY-206: the mark-filed warning, singular or plural. */
const paperCorrectionWarning = computed(() => {
  const n = paperCorrectionRows.value.length;
  return n === 1
    ? "1 corrected W-2 hasn't been given to the employee yet. You can still record the filing."
    : `${n} corrected W-2s haven't been given to employees yet. You can still record the filing.`;
});

const NOT_YET_GIVEN = "Not yet given";
/**
 * PAY-206: the furnished column — how and when the latest copy was given.
 * A backfilled row (furnished before this record existed) is "Not recorded".
 */
function furnishedText(row: W2FiguresRow): string {
  const ownRecord = ownRecordOf(row);
  if (ownRecord) return ownCopiesGivenText(date(ownRecord.entry.on));
  const givenAsFiled = asFiled.givenAsFiled.value.get(row.employeeId);
  if (givenAsFiled) return givenAsFiledText(date(givenAsFiled.on));
  const print = actionsOf(row)?.entry.print;
  if (print) return printedAsFiledText(date(print.on));
  if (isNotSent(row)) return notSentStatus(row.furnished, date(row.furnishedOn));
  const on = row.furnishedOn ? ` ${date(row.furnishedOn)}` : "";
  if (row.furnished === "online") return `Online since${on}`;
  if (row.furnished === "printed") return `Printed${on}`;
  if (row.furnished === "paper") return `Given on paper${on}`;
  if (row.furnished === "unknown") return "Not recorded";
  return NOT_YET_GIVEN;
}

/** What is still to do about a W-2, as a tag in Delivery. */
function todoOf(row: W2FiguresRow): string | null {
  const ownRecord = ownRecordOf(row);
  if (ownRecord) return ownRecord.todo;
  if (isNotSent(row)) return NOT_SENT_TAG;
  if (isForSupport(row)) return CHANGED_W2_TAG;
  if (givenOf(row)?.needsFiled) return NEEDS_FILED_TAG;
  if (isOwedOnPaper(row)) return "Corrected copy needed";
  return row.filedCorrection === "to_post" ? WILL_BE_POSTED_TAG : null;
}
/** The delivery channel, as a tag. PAY-208 (S9): consentOutdated = paper until they agree again. */
function channelOf(row: W2FiguresRow) {
  if (row.consentOutdated) return { value: "paper — needs to agree again", severity: "warn" };
  if (!row.consented) return { value: "paper", severity: "secondary" };
  return { value: "electronic", severity: isNotSent(row) ? "secondary" : "success" };
}
/** What the Delivery and Documents cells show; on a phone they are under the name. */
function deliveryOf(row: W2FiguresRow) {
  const text = furnishedText(row);
  const isMuted = text === NOT_YET_GIVEN;
  return { channel: channelOf(row), text, isMuted, todo: todoOf(row) };
}
function documentsOf(row: W2FiguresRow) {
  return {
    row,
    year: filing.value?.year ?? 0,
    formAvailable: w2FormAvailable.value,
    isNamed: isNotSent(row),
    isForSupport: isForSupport(row),
    canPrintNow: canPrintNow(row),
    isOwedOnPaper: isOwedOnPaper(row),
    supportText:
      row.filedCorrection === "support" ? onlineForSupportText(row.legalName) : DONT_PRINT_TEXT,
    warning: warningOf(row),
    actions: actionsOf(row),
    given: givenOf(row),
    ownCopy: ownCopyActions.value.get(row.employeeId),
    ownRecord: ownRecordOf(row),
    busy: markPaperBusy.value === row.employeeId,
  };
}

/** PAY-206: record that the corrected W-2 was handed over on paper. */
function markGivenOnPaper(row: W2FiguresRow): void {
  const year = filing.value?.year;
  if (year === undefined) return;
  confirm.require({
    message: `Only do this after you have handed or mailed ${row.legalName} their corrected ${year} W-2. This removes it from your to-do list and can't be undone.`,
    header: `Mark ${row.legalName}'s W-2 as given?`,
    icon: "pi pi-check",
    rejectProps: { label: "Cancel", severity: "secondary", text: true },
    acceptProps: { label: "Yes, it's been given" },
    accept: async () => {
      markPaperBusy.value = row.employeeId;
      try {
        await adminFilingsApi.w2MarkGivenOnPaper(row.employeeId, year);
        await loadW2List(year);
        notify.success(`${row.legalName}'s corrected W-2 is marked as given.`);
      } catch (err) {
        markPaperFailed(err, row.legalName, year, "Could not mark the W-2 as given");
      } finally {
        markPaperBusy.value = null;
      }
    },
  });
}
/** PAY-162: warnings stand but nothing is on hold. */
const warnOnlyCount = computed(() =>
  anyW2Blocked.value
    ? 0
    : attentionRows.value.filter((r) => !r.blocked).length +
      yearAttention.value.filter((i) => i.severity === "warn").length,
);
/** PAY-162 (D1): a W-2/W-3 filing cannot be recorded while held. */
/**
 * PAY-162 (D1): why a W-2/W-3 filing cannot be recorded yet, or null. The
 * list load failing comes first (holds are unknown), then held W-2s, then a
 * W-3 worksheet that has not been calculated.
 */
const markFiledHeldReason = computed<string | null>(() => {
  if (filing.value?.formType !== "w2_w3") return null;
  if (w2LoadError.value) {
    return "Reload the page to check whether any W-2 is on hold before recording this filing.";
  }
  if (yearOnly.value) {
    return "You can record this filing once the state tax on your W-2s matches your issued pay runs.";
  }
  if (anyW2Blocked.value) return "You can record this filing once no W-2s are on hold.";
  if (!filing.value.worksheet) {
    return "You can record this filing once the W-3 has been calculated. Open this page again after the next daily update.";
  }
  return null;
});
const markFiledHeld = computed(() => markFiledHeldReason.value !== null);

// PAY-11: the worksheet shape depends on the form type.
const worksheet941 = computed<Worksheet941 | null>(() =>
  filing.value?.worksheet?.form === "941" ? filing.value.worksheet : null,
);
const worksheet940 = computed<Worksheet940 | null>(() =>
  filing.value?.worksheet?.form === "940" ? filing.value.worksheet : null,
);
const worksheetW3 = computed<WorksheetW3 | null>(() =>
  filing.value?.worksheet?.form === "w2_w3" ? filing.value.worksheet : null,
);

function periodLabel(): string {
  const f = filing.value;
  return f ? periodText(f.year, f.quarter) : "";
}

/** "Form 941, Q3 2026" — named in the recompute dialog so it runs on the right filing. */
const thisFilingName = computed(() => {
  const f = filing.value;
  return f ? filingName(f.formType, f.year, f.quarter) : "";
});

/** The last load() read the filing and, for a W-2/W-3, its W-2 list. */
let loadedAll = false;

async function load() {
  loadedAll = false;
  loading.value = true;
  missingConfigYear.value = null;
  w2Rows.value = [];
  w2YearIssues.value = [];
  w2Notified.value = false;
  stateChecks.value = [];
  stateNumberGiven.value = [];
  w2LoadError.value = false;
  w2FormAvailable.value = true;
  clearFiledW2s();
  try {
    const res = await adminFilingsApi.detail(filingId);
    timeZone.value = res.timeZone ?? APP_TIMEZONE;
    filing.value = res.filing;
    employerNotKnown.value = res.employerNotKnown ?? false;
    employerAsFiled.value = res.employerAsFiled ?? null;
    adjustments.value = res.adjustments;
    corrections.value = res.corrections;
    attachments.value = (await adminFilingsApi.listAttachments(filingId)).attachments;
    if (res.filing.formType === "w2_w3") {
      try {
        await loadW2List(res.filing.year);
      } catch {
        w2LoadError.value = true;
      }
    }
    loadedAll = !w2LoadError.value;
  } catch (err) {
    // PAY-162: a fixed 409 code → the block banner, built from the code + year.
    const year = err instanceof ApiError ? err.body?.year : undefined;
    if (err instanceof ApiError && err.code === "missing_tax_config" && typeof year === "number") {
      missingConfigYear.value = year;
    } else {
      notify.error(err, "Could not load the filing");
    }
  } finally {
    loading.value = false;
  }
}

// ------------------------------- send W-2s without a state's number (PAY-222)
const releaseVisible = ref(false);
/** The open dialog: the hold and rows as the owner saw them. */
const release = ref<{ item: StateHoldItem; content: ReleaseDialogContent } | null>(null);

function releaseButtonId(state: string): string {
  return `w2-release-${state}`;
}

function openRelease(item: StateHoldItem): void {
  const f = filing.value;
  if (!f) return;
  release.value = {
    item,
    content: releaseDialogContent({
      hold: item.hold,
      rows: w2Rows.value,
      given: stateNumberGiven.value,
      year: f.year,
      dueDate: f.dueDate,
      late: pastDue.value,
    }),
  };
  releaseVisible.value = true;
}

/** Reload the filing too: a release changes the worksheet hash "Mark as filed" sends. */
async function reloadAfterRelease(): Promise<void> {
  await load();
  await nextTick();
  const heading =
    document.getElementById("w2-attention") ?? document.getElementById("w2-employees");
  heading?.focus();
}

async function onReleased(result: W2ReleaseResult): Promise<void> {
  const hold = release.value?.item.hold;
  const before = w2Rows.value;
  await reloadAfterRelease();
  if (!hold) return;
  const toast = releaseToast({
    hold,
    rows: loadedAll ? w2Rows.value : before,
    dueDate: filing.value?.dueDate ?? "",
    late: pastDue.value,
    stillHeld: result.stillHeld,
  });
  if (toast.sticky) notify.stickyInfo(toast.summary, toast.detail);
  else notify.success(toast.summary, toast.detail);
}

function onReleaseCancelled(): void {
  const state = release.value?.item.hold.state;
  if (state) document.getElementById(releaseButtonId(state))?.focus();
}

// ------------------------------------------------------------- attachments (PAY-24)
const attachFile = ref<File | null>(null);
const attachBusy = ref(false);
/** Bump to reset the native file inputs after a successful upload. */
const attachInputKey = ref(0);

function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function onAttachPick(event: Event) {
  attachFile.value = (event.target as HTMLInputElement).files?.[0] ?? null;
}

async function submitAttachment() {
  const file = attachFile.value;
  if (!file) return;
  attachBusy.value = true;
  try {
    await adminFilingsApi.uploadAttachment(filingId, file);
    notify.success("Attachment uploaded", file.name);
    attachFile.value = null;
    attachInputKey.value += 1;
    await load();
  } catch (err) {
    notify.error(err, "Could not upload the attachment");
  } finally {
    attachBusy.value = false;
  }
}

// ------------------------------------------------- recompute worksheet (PAY-25)
const recomputeDialog = ref(false);
const recomputePreviewData = ref<WorksheetRecomputePreview | null>(null);
const recomputeReason = ref("");
const recomputeBusy = ref(false);
const recomputeLoading = ref(false);

const RECOMPUTE_WARNING_ID = "recompute-w2-warning";
/** PAY-303: saving can stop an employee's W-2; null for the other forms and for years before 2026. */
const recomputeWarning = computed(() =>
  filing.value?.formType === "w2_w3" && filedTexts.value
    ? recomputeW2Warning(filing.value.year)
    : null,
);

/** PAY-251: lines whose value changes under recomputation, labelled as on the form. */
const recomputeDiff = computed(() => {
  const p = recomputePreviewData.value;
  return p?.afterWorksheet ? recomputeDiffRows(p.beforeWorksheet, p.afterWorksheet) : [];
});

function shortHash(hash: string | null | undefined): string {
  return hash ? hash.slice(0, 8) : "—";
}

async function openRecompute() {
  recomputeReason.value = "";
  recomputePreviewData.value = null;
  recomputeDialog.value = true;
  recomputeLoading.value = true;
  try {
    recomputePreviewData.value = await adminFilingsApi.recomputePreview(filingId);
  } catch (err) {
    notify.error(err, "Could not compute the preview");
    recomputeDialog.value = false;
  } finally {
    recomputeLoading.value = false;
  }
}

async function submitRecompute() {
  const reason = recomputeReason.value.trim();
  const preview = recomputePreviewData.value;
  if (!reason || !preview) return;
  recomputeBusy.value = true;
  try {
    // PAY-248: store exactly the figures the admin checked in the preview.
    await adminFilingsApi.recompute(filingId, reason, preview.afterHash);
    notify.success("Worksheet recomputed", "The correction is recorded in the audit log.");
    recomputeDialog.value = false;
    await load();
  } catch (err) {
    const changed = err instanceof ApiError && err.code === "worksheet_changed";
    notify.error(err, changed ? "Figures changed. Not saved" : "Could not recompute the worksheet");
    // Show the new figures; the reason stays filled in. No preview → close.
    if (changed) {
      recomputePreviewData.value = await adminFilingsApi
        .recomputePreview(filingId)
        .catch(() => null);
      if (!recomputePreviewData.value) recomputeDialog.value = false;
    }
  } finally {
    recomputeBusy.value = false;
  }
}

// ------------------------------------------------------------- worksheet rows

const worksheetLines = computed<WorksheetLine[]>(() => {
  const w = worksheet941.value;
  if (!w) return [];
  return [
    row(F941.line1Employees, String(w.line1Employees)),
    row(F941.line2Wages, money(w.line2Wages)),
    row(F941.line3FederalWithheld, money(w.line3FederalWithheld)),
    row(
      F941.line5aTax,
      money(w.line5aTax),
      `${F941.line5aTaxableSsWages.label} (${money(w.line5aTaxableSsWages)} × 12.4%)`,
    ),
    row(
      F941.line5cTax,
      money(w.line5cTax),
      `${F941.line5cTaxableMedicareWages.label} (${money(w.line5cTaxableMedicareWages)} × 2.9%)`,
    ),
    row(
      F941.line5dAdditionalMedicare,
      money(w.line5dAdditionalMedicare),
      w.line5dAdditionalMedicareWages === undefined
        ? undefined
        : `${F941.line5dAdditionalMedicareWages.label} (${money(w.line5dAdditionalMedicareWages)} × 0.9%)`,
    ),
    row(F941.line5eTotal, money(w.line5eTotal)),
    row(F941.line6TotalTaxes, money(w.line6TotalTaxes)),
    row(
      F941.line7FractionsOfCents,
      money(w.line7FractionsOfCents),
      `${F941.line7FractionsOfCents.label} (admin-editable below)`,
    ),
    row(F941.line10TotalAfterAdjustments, money(w.line10TotalAfterAdjustments)),
    row(F941.line11ResearchCredit, money(w.line11ResearchCredit)),
    row(F941.line12TotalAfterCredits, money(w.line12TotalAfterCredits)),
    row(F941.line13Deposits, money(w.line13Deposits)),
    row(F941.line14BalanceDue, money(w.line14BalanceDue)),
    row(F941.line15Overpayment, money(w.line15Overpayment)),
  ];
});

// PAY-11: Form 940 (FUTA) worksheet lines.
const worksheet940Lines = computed<WorksheetLine[]>(() => {
  const w = worksheet940.value;
  if (!w) return [];
  const depositRule =
    w.depositThresholdCrossedQuarter === null
      ? "Cumulative FUTA liability never exceeded $500 — pay with the return"
      : `Liability crossed $500 in Q${w.depositThresholdCrossedQuarter} — deposit was due by ${date(
          w.depositDueBy,
        )} (EFTPS)`;
  // PAY-18: the rate assumption is never silent. Worksheets frozen before
  // v1.11 lack the rate fields — they were computed at the full 5.4% credit.
  const netRate = Number(w.futaRate ?? "0.006") * 100;
  const rateAssumption =
    w.sutaCreditRate !== undefined
      ? `6.0% statutory − ${Number(w.sutaCreditRate) * 100}% SUTA credit = ${netRate}% net (tax_config, ${w.year})`
      : "6.0% statutory − 5.4% SUTA credit = 0.6% net (assumed — worksheet predates the rate fields)";
  return [
    ...form940Rows(w), // PAY-287: the same lines as the filled PDF
    { line: "—", label: "FUTA rate assumption", value: rateAssumption },
    row(F940.futaTaxPerFrozenEntries, money(w.futaTaxPerFrozenEntries)),
    row(F940.roundingDelta, money(w.roundingDelta)),
    { line: "—", label: "Deposit rule", value: depositRule },
  ];
});

// PAY-11: W-3 aggregate lines. Spec 24 (PAY-116) PR-4: box c and 15–17 from 2026.
const worksheetW3Lines = computed<WorksheetLine[]>(() =>
  worksheetW3.value ? w3WorksheetLines(worksheetW3.value) : [],
);

// ------------------------------------------------------ fractions of cents (D4)
const fractionsText = ref("");
const fractionsBusy = ref(false);
const fractionsValid = computed(() => /^-?\d{1,10}(\.\d{1,2})?$/.test(fractionsText.value.trim()));

async function saveFractions() {
  if (!fractionsValid.value) return;
  fractionsBusy.value = true;
  try {
    await adminFilingsApi.setFractionsOfCents(filingId, fractionsText.value.trim());
    notify.success("Line 7 saved", "The worksheet totals were re-rendered with the new value.");
    await load();
  } catch (err) {
    notify.error(err, "Could not save line 7");
  } finally {
    fractionsBusy.value = false;
  }
}

// ------------------------------------------------------------ mark as filed (D2)
const fileDialog = ref(false);
const fileBusy = ref(false);
/** PAY-291: what to fix before the form can be marked as filed. */
const fileRefusal = ref<string | null>(null);
const filedOn = ref<Date | null>(null);
/** The owner set the date, so it no longer follows the company's day. */
const filedOnPicked = ref(false);
/** Only while the calendar is open: a typed date is never dropped, and the server refuses a later one. */
const filedOnCalendarOpen = ref(false);
const lastFilingDay = computed(() =>
  filedOnCalendarOpen.value ? (fromIso(companyToday(timeZone.value)) ?? undefined) : undefined,
);
const filingMethod = ref<string>("letterstream");
const filingReference = ref("");
/** PAY-24: optional confirmation PDF uploaded alongside the filing record. */
const filedAttachment = ref<File | null>(null);
const methodOptions = [
  { label: "Mail (Letterstream)", value: "letterstream" },
  { label: "E-file (IRS authorized provider)", value: "efile" },
  { label: "Other", value: "other" },
];

// PAY-304: destructured, so that the template refs bind.
const {
  step: fileStep,
  titleRef: fileTitle,
  refusalRef: fileRefusalBox,
  questionsRef,
  ask,
  askedFor,
  answers,
  questionsError,
  cantTell,
  dateChanged,
  notSure,
  clearQuestions,
  startOnForm,
  goToStep,
  recordFromForm,
  continueToCheck,
  recordAnswers,
  refuseOnForm,
  onAnswersNeeded,
  onNoClearAnswer,
} = useMarkFiledSteps({
  filedOn: computed(() => toIso(filedOn.value) ?? ""),
  refusal: fileRefusal,
  submit: (sent) => submitFiled(sent),
});
const filingMethodOption = computed(
  () => methodOptions.find((m) => m.value === filingMethod.value) ?? { label: "", value: "" },
);
const copyDUrl = computed(() => {
  const row = w2FormAvailable.value ? w2Rows.value.find((r) => !r.blocked) : undefined;
  return row && filing.value ? adminFilingsApi.w2PdfUrl(row.employeeId, filing.value.year) : null;
});

function openFileDialog() {
  fileRefusal.value = null;
  startOnForm();
  if (!filedOnPicked.value) filedOn.value = fromIso(companyToday(timeZone.value));
  fileDialog.value = true;
}

function closeFileDialog(): void {
  if (fileBusy.value) return;
  if (fileStep.value !== "form" && !cantTell.value) {
    notify.info(NOT_RECORDED.summary, NOT_RECORDED.detail);
  }
  fileDialog.value = false;
}

function onFileDialogHidden(): void {
  clearQuestions();
  const button = document.getElementById("mark-filed-button");
  if (button) button.focus();
  // The message about the EIN can be open by now and keeps the focus.
  else if (!filedEinVisible.value) focusFiled();
}

function onFiledAttachmentPick(event: Event) {
  filedAttachment.value = (event.target as HTMLInputElement).files?.[0] ?? null;
}

/** A refusal that the open window explains; false: the caller says it. */
async function explainRefusal(err: ApiError): Promise<boolean> {
  if (err.code === "filing_answers_needed") {
    await onAnswersNeeded((err.body?.["ask"] ?? null) as FilingAsk | null);
    return true;
  }
  if (err.code !== "w2_not_ready") return false;
  fileRefusal.value = markFiledRefusalText(err.body?.["issues"], filing.value?.year ?? 0);
  if (fileRefusal.value && fileStep.value !== "form") await refuseOnForm(fileRefusal.value);
  return fileRefusal.value !== null;
}

/** PAY-304: the page was left, so no window can say it. */
function tellAfterLeaving(err: unknown, refusal: ApiError | null): void {
  // The server's text for this one is about a page loaded before the questions existed.
  if (refusal?.code === "filing_answers_needed") {
    notify.stickyInfo(NOT_RECORDED.summary, NOT_RECORDED.detail);
  } else if (refusal || fileStep.value !== "check") {
    notify.error(err, "Could not record the filing");
  } else {
    notify.stickyInfo(CANT_TELL_LEFT.summary, CANT_TELL_LEFT.detail);
  }
}

/** Why the form was not marked as filed: what to fix, refreshed figures, or a plain error. */
async function onMarkFiledError(err: unknown) {
  const refusal = err instanceof ApiError && err.status < 500 ? err : null;
  if (left) return tellAfterLeaving(err, refusal);
  if (!refusal && fileStep.value === "check") return onNoClearAnswer();
  if (refusal && (await explainRefusal(refusal))) return;
  const changed = refusal?.code === "worksheet_changed";
  notify.error(
    err,
    changed ? "Figures changed. Not marked as filed" : "Could not record the filing",
  );
  // Recorded meanwhile, in another tab or by another admin.
  const alreadyFiled = refusal?.code === "invalid_transition";
  // PAY-193: show the refreshed figures so the admin can review them.
  if (changed || alreadyFiled) {
    fileDialog.value = false;
    clearQuestions();
    await load();
  }
  if (alreadyFiled) {
    await nextTick();
    focusFiled();
  }
}

/** PAY-304: the message about the EIN just recorded; only from the answer, never on a visit. */
const filedEin = ref<FiledEinContent | null>(null);
const filedEinVisible = ref(false);
/** The page was left (browser Back) before the answer: no dialog can open. */
let left = false;
onBeforeUnmount(() => {
  left = true;
});

function focusFiled(): void {
  (document.getElementById("filing-filed") ?? document.getElementById("filing-page"))?.focus();
}

function onFiledEinHidden() {
  filedEin.value = null;
  focusFiled();
}

/** `sent`: the owner's answers about the W-2s as sent (PAY-304); null on the first try. */
async function submitFiled(sent: SentAnswers | null) {
  const iso = toIso(filedOn.value);
  if (!iso) return;
  fileBusy.value = true;
  fileRefusal.value = null;
  try {
    const shownHash = filing.value?.worksheetHash;
    const {
      filing: recorded,
      einAsFiled,
      employerAsFiled: recordedEmployer,
    } = await adminFilingsApi.markFiled(filingId, {
      filedOn: iso,
      filingMethod: filingMethod.value,
      filingReference: filingReference.value.trim(),
      // PAY-193: refuse when the figures changed since this page loaded them.
      ...(shownHash ? { expectedWorksheetHash: shownHash } : {}),
      ...(sent ? { sent } : {}),
    });
    // PAY-24: upload the confirmation document right after recording.
    const file = filedAttachment.value;
    let uploadError: unknown = null;
    if (file) {
      try {
        await adminFilingsApi.uploadAttachment(filingId, file);
      } catch (err) {
        uploadError = err ?? new Error("upload failed");
      }
    }
    const message = filedEinContent(
      einAsFiled,
      { year: recorded.year, filedOn: iso },
      uploadError !== null,
      sent,
    );
    // The dialog says both; toasts would cover its button on a phone.
    if (!message || left) {
      if (uploadError) {
        notify.error(uploadError, "Filing recorded — but the confirmation PDF upload failed");
      }
      notify.success("Filing recorded", `${periodLabel()} marked as filed.`);
    }
    filedAttachment.value = null;
    attachInputKey.value += 1;
    fileDialog.value = false;
    clearQuestions();
    if (left) return;
    await load();
    // After load(), which reads the states on the W-2s.
    const note = employerNoteFor(recordedEmployer, recorded.year, iso);
    filedEin.value = message && withEmployerNote(message, note);
    filedEinVisible.value = message !== null;
  } catch (err) {
    await onMarkFiledError(err);
  } finally {
    fileBusy.value = false;
  }
}

// ---------------------------------------------------------- "How to file" (D2)
const helpDialog = ref(false);

// ------------------------------------------------------------------ adjustments
const adjDialog = ref(false);
const adjBusy = ref(false);
const adjTarget = ref<TaxAdjustmentRow | null>(null);
const adjKind = ref("");
const adjNoticeDate = ref<Date | null>(null);
const adjAmountDue = ref("");
const adjAbated = ref("");
const adjAmountPaid = ref("");
const adjPaidOn = ref<Date | null>(null);
const adjEftps = ref("");
const adjNote = ref("");

const KIND_SUGGESTIONS = ["CP220", "CP161", "penalty", "interest", "other"];

function openAdjDialog(row: TaxAdjustmentRow | null) {
  adjTarget.value = row;
  adjKind.value = row?.kind ?? "";
  adjNoticeDate.value = row?.noticeDate ? new Date(`${row.noticeDate}T00:00:00`) : null;
  adjAmountDue.value = row?.amountDue ?? "";
  adjAbated.value = row?.abatedAmount ?? "";
  adjAmountPaid.value = row?.amountPaid ?? "";
  adjPaidOn.value = row?.paidOn ? new Date(`${row.paidOn}T00:00:00`) : null;
  adjEftps.value = row?.eftpsConfirmation ?? "";
  adjNote.value = row?.note ?? "";
  adjDialog.value = true;
}

const adjValid = computed(
  () => adjKind.value.trim() !== "" && /^\d{1,10}(\.\d{1,2})?$/.test(adjAmountDue.value.trim()),
);

async function submitAdjustment() {
  if (!adjValid.value) return;
  adjBusy.value = true;
  const input: AdjustmentInput = {
    kind: adjKind.value.trim(),
    amountDue: adjAmountDue.value.trim(),
  };
  const noticeIso = toIso(adjNoticeDate.value);
  if (noticeIso) input.noticeDate = noticeIso;
  if (adjAbated.value.trim()) input.abatedAmount = adjAbated.value.trim();
  if (adjAmountPaid.value.trim()) input.amountPaid = adjAmountPaid.value.trim();
  const paidIso = toIso(adjPaidOn.value);
  if (paidIso) input.paidOn = paidIso;
  if (adjEftps.value.trim()) input.eftpsConfirmation = adjEftps.value.trim();
  if (adjNote.value.trim()) input.note = adjNote.value.trim();
  try {
    if (adjTarget.value) {
      await adminFilingsApi.updateAdjustment(filingId, adjTarget.value.id, input);
      notify.success("Adjustment updated");
    } else {
      await adminFilingsApi.addAdjustment(filingId, input);
      notify.success("Adjustment added", "The worksheet's line 13 now includes the payment.");
    }
    adjDialog.value = false;
    await load();
  } catch (err) {
    notify.error(err, "Could not save the adjustment");
  } finally {
    adjBusy.value = false;
  }
}

async function removeAdjustment(row: TaxAdjustmentRow) {
  try {
    await adminFilingsApi.deleteAdjustment(filingId, row.id);
    notify.success("Adjustment removed");
    await load();
  } catch (err) {
    notify.error(err, "Could not remove the adjustment");
  }
}

onMounted(async () => {
  await load();
  fractionsText.value = filing.value?.fractionsOfCents ?? "";
});
</script>

<template>
  <div id="filing-page" class="page stack" tabindex="-1">
    <!-- Outside the branches below: load() removes everything in them. -->
    <FiledEinDialog
      v-if="filedEin"
      v-model:visible="filedEinVisible"
      :content="filedEin"
      @hidden="onFiledEinHidden"
    />
    <W2AsFiledWindows
      v-if="asFiledTask"
      :key="`${asFiledTask.kind}-${asFiledTask.entry.employeeId}`"
      :task="asFiledTask"
      :due="asFiledDue"
      :time-zone="timeZone"
      :own-copies="ownCopyActions"
      @closed="asFiled.onClosed"
    />
    <Skeleton v-if="loading" height="16rem" />
    <template v-else-if="missingConfigYear !== null">
      <PageHeader :title="`Forms W-2/W-3 — ${missingConfigYear}`">
        <BackButton to="admin-filings" label="Back to filings" />
      </PageHeader>
      <MissingTaxConfigBanner :year="missingConfigYear" />
    </template>
    <template v-else-if="filing">
      <PageHeader
        :title="`${formLabel(filing.formType)} — ${periodLabel()}`"
        :subtitle="`Due ${date(filing.dueDate)} · worksheet hash ${filing.worksheetHash?.slice(0, 12) ?? '—'}`"
      >
        <BackButton to="admin-filings" label="Back to filings" />
        <Button label="How to file" icon="pi pi-question-circle" text size="small" @click="helpDialog = true" />
        <!-- PAY-16: filled official 941 PDF — unsigned, wet/e-sign after download -->
        <a
          v-if="filing.formType === '941' && filing.worksheet"
          :href="adminFilingsApi.f941PdfUrl(filing.id)"
          target="_blank"
          rel="noopener"
        >
          <Button label="Filled 941 PDF" icon="pi pi-download" text size="small" />
        </a>
        <!-- PAY-33: filled official 940 PDF — unsigned, wet/e-sign after download -->
        <a
          v-if="filing.formType === '940' && filing.worksheet"
          :href="adminFilingsApi.f940PdfUrl(filing.id)"
          target="_blank"
          rel="noopener"
        >
          <Button label="Filled 940 PDF" icon="pi pi-download" text size="small" />
        </a>
        <Button
          v-if="filed"
          label="Recompute worksheet"
          icon="pi pi-refresh"
          text
          size="small"
          @click="openRecompute"
        />
        <Button
          v-if="!filed"
          id="mark-filed-button"
          label="Mark as filed"
          icon="pi pi-check"
          size="small"
          :disabled="markFiledHeld"
          @click="openFileDialog"
        />
      </PageHeader>

      <p v-if="!filed && markFiledHeld" class="muted small" style="margin: 0" data-testid="mark-filed-held">
        {{ markFiledHeldReason }}
      </p>

      <div v-if="filed" id="filing-filed" tabindex="-1">
        <Message severity="success" :closable="false">
          Filed {{ date(filing.filedOn) }}<template v-if="filing.filingMethod"> via {{ filing.filingMethod }}</template><template v-if="filing.filingReference"> · ref {{ filing.filingReference }}</template>.
          The worksheet is frozen.
        </Message>
      </div>
      <W2NotSentNote
        v-if="notSentNote"
        :note="notSentNote"
        :actions="asFiled.actions.value"
        :own-copies="ownCopyActions"
        :year="filing.year"
        @open="asFiled.open"
      />
      <W2NotInList
        v-if="notInList.length"
        :people="notInList"
        :due="asFiledDue"
        @open="asFiled.open"
      />

      <section v-if="corrections.length" class="card table-scroll stack">
        <h3 style="margin: 0">Worksheet corrections</h3>
        <p class="muted small" style="margin: 0">
          Audited recomputes of the frozen worksheet (PAY-25) — filing status, date, method, and
          reference were not changed.
        </p>
        <DataTable :value="corrections" data-key="id" striped-rows>
          <Column header="When" style="width: 9rem">
            <template #body="{ data }">{{ date(data.createdAt) }}</template>
          </Column>
          <Column header="Reason">
            <template #body="{ data }">{{ data.after?.reason ?? "—" }}</template>
          </Column>
          <Column header="Hash" style="width: 14rem">
            <template #body="{ data }">
              <span class="mono small">
                {{ shortHash(data.before?.worksheetHash) }} → {{ shortHash(data.after?.worksheetHash) }}
              </span>
            </template>
          </Column>
        </DataTable>
      </section>

      <section v-if="worksheet941" class="card table-scroll">
        <h3>Worksheet <StatusChip :status="filing.status" style="margin-left: 0.5rem" /></h3>
        <DataTable :value="worksheetLines" data-key="line" striped-rows>
          <Column field="line" header="Line" style="width: 4rem" />
          <Column field="label" header="Description" />
          <Column field="value" header="Amount" style="width: 10rem; text-align: right" />
        </DataTable>

        <h4 style="margin-top: 1rem">Line 16 — monthly liability</h4>
        <p class="muted small">
          Liability by pay month (not deposits made).
          <template v-if="worksheet941.line16.deMinimis">
            Line 12 is under $2,500 — the de minimis rule applies (no monthly breakdown owed on the form).
          </template>
        </p>
        <DataTable
          :value="[
            { month: 'Month 1', amount: worksheet941.line16.month1 },
            { month: 'Month 2', amount: worksheet941.line16.month2 },
            { month: 'Month 3', amount: worksheet941.line16.month3 },
          ]"
          data-key="month"
        >
          <Column field="month" header="Month" style="width: 8rem" />
          <Column header="Liability">
            <template #body="{ data }">{{ money(data.amount) }}</template>
          </Column>
        </DataTable>

        <form v-if="!filed" class="row" style="margin-top: 1rem" @submit.prevent="saveFractions">
          <label for="fractions" class="muted small" style="align-self: center">
            Line 7 — fractions of cents (default is the computed rounding delta):
          </label>
          <InputText
            id="fractions"
            v-model="fractionsText"
            size="small"
            style="width: 7rem"
            :invalid="!fractionsValid"
          />
          <Button
            type="submit"
            label="Save"
            icon="pi pi-check"
            size="small"
            :loading="fractionsBusy"
            :disabled="!fractionsValid"
          />
        </form>
      </section>

      <section v-if="worksheet940" class="card table-scroll">
        <h3>Worksheet <StatusChip :status="filing.status" style="margin-left: 0.5rem" /></h3>
        <p class="muted small">
          Annual FUTA return. The numbered lines are the amounts printed on the Filled 940 PDF. Zero
          amounts are left blank. The app does not fill in lines 1a, 1b, 2, 4, 11 or Part 5 (required
          when line 12 is more than $500). Check whether they apply to you before you sign.
        </p>
        <DataTable :value="worksheet940Lines" data-key="line" striped-rows>
          <Column field="line" header="Line" style="width: 4rem" />
          <Column field="label" header="Description" />
          <Column field="value" header="Amount" style="width: 16rem; text-align: right" />
        </DataTable>
      </section>

      <!-- PAY-162: the W-2/W-3 section renders even when the W-3 worksheet is
           null (W-2s blocked from the start), so the holds stay visible. -->
      <section v-if="filing.formType === 'w2_w3'" class="card table-scroll stack">
        <div class="row" style="justify-content: space-between; align-items: center">
          <h3 style="margin: 0">
            W-3 totals (for your records) <StatusChip :status="filing.status" style="margin-left: 0.5rem" />
          </h3>
          <!-- PAY-23: the W-3 action belongs with the W-3 card, not the W-2 list. -->
          <template v-if="!w2LoadError">
            <span v-if="anyW2Blocked" class="muted small">{{
              yearOnly ? W3_STATE_CHECK_HOLD_TEXT : W3_ON_HOLD_TEXT
            }}</span>
            <a
              v-else-if="w2FormAvailable && worksheetW3"
              :href="adminFilingsApi.w3PdfUrl(filing.year)"
              target="_blank"
              rel="noopener"
            >
              <Button label="Download W-3 (records copy)" icon="pi pi-download" size="small" text />
            </a>
          </template>
        </div>

        <Message v-if="w2LoadError" severity="error" :closable="false" data-testid="w2-load-error">
          {{ w2LoadErrorText(filing.year, filed) }}
        </Message>
        <Message v-else-if="showBlockedBanner" class="dark-text" severity="error" :closable="false" data-testid="w2-blocked-banner">
          <div class="stack">
            <span>{{
              w2BlockedText(
                filing.year,
                w2Notified,
                yearOnly ? yearIssueStatesText(yearBlockIssues) : undefined,
                { filed, dueDate: filing.dueDate, today: asFiledDue.today, waitAll },
              )
            }}</span>
            <span v-if="anyUnreadableTotals">{{ STALE_TOTALS_TEXT }}</span>
          </div>
        </Message>
        <Message v-else-if="warnOnlyCount > 0" severity="info" :closable="false" data-testid="w2-warn-banner">
          {{ w2WarningsOnlyText(warnOnlyCount, filing.year) }}
        </Message>
        <Message
          v-if="!w2LoadError && !w2FormAvailable"
          severity="warn"
          :closable="false"
          data-testid="w2-form-unavailable"
        >
          {{ formNotAvailableText(filing.year) }}
        </Message>
        <!-- PAY-206: paper employees still owed a corrected W-2. -->
        <Message
          v-if="!w2LoadError && paperCorrectionBanner"
          class="dark-text"
          severity="warn"
          :closable="false"
          data-testid="w2-paper-correction-banner"
        >
          <p class="undelivered">{{ paperCorrectionBanner }}</p>
          <p v-if="isElectronicOnPaper" class="undelivered">{{ ELECTRONIC_ON_PAPER_TEXT }}</p>
        </Message>
        <Message
          v-if="!w2LoadError && anyW2Corrected && !filed"
          class="dark-text"
          severity="info"
          :closable="false"
          data-testid="w2-corrected-ssa-note"
        >
          Some W-2s were corrected after employees got them. File the corrected information with the
          SSA as normal W-2s. Don't mark them CORRECTED. If you already printed a paper Copy A (the
          SSA's copy) with the old information, check the VOID box at the top of it. Don't send it, unless a correct
          W-2 is on the same page. Then send the whole page.
        </Message>

        <!-- PAY-210 (S18): always shown from 2026 — not tied to data. -->
        <Message
          v-if="unrecordedPayText(filing.year)"
          severity="info"
          :closable="false"
          data-testid="w2-unrecorded-pay"
        >
          {{ unrecordedPayText(filing.year) }}
        </Message>
        <!-- PAY-208 (S12, A6): no W-2 contact — online W-2s are off. -->
        <Message
          v-if="!w2LoadError && !w2ContactReady && filing.year >= 2026"
          class="dark-text"
          severity="warn"
          :closable="false"
          data-testid="w2-contact-missing"
        >
          {{ contactMissingText(paperPrint) }}
        </Message>
        <!-- PAY-208 (S8): reconsentNeeded employees agreed to earlier terms. -->
        <Message
          v-if="!w2LoadError && reconsentBannerText(w2ReconsentNeeded, filing.year, paperPrint)"
          class="dark-text"
          severity="warn"
          :closable="false"
          data-testid="w2-reconsent-banner"
        >
          {{ reconsentBannerText(w2ReconsentNeeded, filing.year, paperPrint) }}
        </Message>
        <W2UndeliveredNotices
          v-if="!w2LoadError && w2Undelivered.length > 0"
          :texts="undeliveredMessage"
          :people="ownCopies.underUndelivered.value"
          :year="filing.year"
          @open="asFiled.open"
        />

        <!-- PAY-217 step (b): former employees who can still get this W-2 online. -->
        <section
          v-if="!w2LoadError && w2Former.length > 0"
          class="former-access"
          data-testid="w2-former-access"
        >
          <h4 style="margin: 0">Former employees who can still get this W-2 online</h4>
          <p class="muted small" style="margin: 0">{{ formerIntroText(filedTexts) }}</p>
          <div class="former-list" role="list">
            <div v-for="row in w2Former" :key="row.employeeId" class="former-row" role="listitem">
              <div class="former-cell">
                <span class="muted small block">Name</span>
                <strong>{{ row.legalName }}</strong>
              </div>
              <div class="former-cell">
                <span class="muted small block">Job ended</span>
                {{ row.terminationDate ? longDate(row.terminationDate) : "—" }}
              </div>
              <div class="former-cell">
                <span class="muted small block">Online through</span>
                {{ longDate(row.accessThrough) }}
              </div>
              <div class="former-cell">
                <span class="muted small block">Sign-in</span>
                {{ SIGN_IN_TEXT[row.signIn] }}
              </div>
              <div class="former-cell">
                <span class="muted small block">Paper copy</span>
                <span v-if="paperHandedOn(row)">Handed {{ longDate(paperHandedOn(row)) }}</span>
                <span v-else-if="formerPaperTextOf(row)">{{ formerPaperTextOf(row) }}</span>
                <Button
                  v-else
                  label="Mark handed on paper"
                  :aria-label="`Mark handed on paper: ${row.legalName}`"
                  icon="pi pi-check"
                  size="small"
                  text
                  :loading="markPaperBusy === row.employeeId"
                  @click="markFormerHanded(row)"
                />
              </div>
            </div>
          </div>
        </section>

        <!-- PAY-222 part 2: a state's number was left blank on purpose. -->
        <Message
          v-if="!w2LoadError && releasedTexts.length > 0"
          severity="warn"
          :closable="false"
          data-testid="w3-state-id-released"
        >
          <div class="stack released-texts">
            <p v-for="text in releasedTexts" :key="text">{{ text }}</p>
          </div>
        </Message>
        <!-- Spec 24 (PAY-116) PR-4 (carry-over e): warning only, never a hold. -->
        <Message
          v-if="!w2LoadError && box15MissingState"
          severity="warn"
          :closable="false"
          data-testid="w3-box15-missing-id"
        >
          {{ box15MissingIdText(box15MissingState, box15NumberKept) }}
        </Message>

        <DataTable
          v-if="worksheetW3"
          :value="worksheetW3Lines"
          data-key="line"
          striped-rows
          class="w3-table"
        >
          <Column field="line" header="Box" style="width: 3rem" />
          <Column field="label" header="Description" />
          <Column field="value" header="Amount" style="text-align: right; white-space: nowrap" />
        </DataTable>
        <p v-else class="muted" style="margin: 0">
          {{ rowHold ? "W-3 not calculated: W-2s on hold" : "W-3 not calculated yet." }}
        </p>
        <!-- Spec 24 (PAY-116) PR-4 (D-PL1): the W-3 is a records copy. -->
        <p class="muted small" style="margin: 0" data-testid="w3-records-note">{{ W3_RECORDS_NOTE }}</p>
        <p
          v-if="employerNotKnown && filing.filedOn"
          class="muted small"
          style="margin: 0"
          data-testid="w3-employer-not-known"
        >
          {{ w3EmployerNotKnownText(longDate(filing.filedOn)) }}
        </p>
        <FiledEmployerNote v-if="employerFiledNote" :note="employerFiledNote" />

        <template v-if="!w2LoadError">
          <!-- Spec 24 (PAY-116) PR-4 (I3): the state tax check. -->
          <div
            v-if="hasStateBoxes && (stateChecks.length > 0 || anyUnreadableTotals)"
            class="stack state-check"
            data-testid="w2-state-check"
          >
            <h4 style="margin: 0">State tax check</h4>
            <p v-if="stateChecks.length === 0" class="muted small" style="margin: 0">
              {{ STATE_CHECK_WITHHELD }}
            </p>
            <template v-else>
              <p class="muted small" style="margin: 0">{{ STATE_CHECK_INTRO }}</p>
              <ul class="stack" style="margin: 0; padding-left: 1.25rem">
                <li v-for="check in stateChecks" :key="check.state">
                  <span>{{ stateCheckText(check) }}</span>
                  <span v-if="check.reconciled" class="small" style="margin-left: 0.5rem; white-space: nowrap">
                    <i class="pi pi-check" aria-hidden="true" /> Matches
                  </span>
                  <Tag v-else value="Doesn't match" severity="danger" style="margin-left: 0.5rem" />
                </li>
              </ul>
            </template>
          </div>
          <template v-if="attentionRows.length || yearAttention.length">
            <h4 id="w2-attention" tabindex="-1" style="margin: 0">W-2s that need attention</h4>
            <ul class="stack" style="margin: 0; padding-left: 1.25rem" aria-labelledby="w2-attention">
              <!-- Spec 24 (PAY-116) PR-4: year-level holds and warnings (all W-2s). -->
              <li v-if="yearAttention.length">
                <div class="row" style="gap: 0.5rem; align-items: center">
                  <strong>{{ yearIssueStatesText(yearAttention, true) }} tax on your {{ filing.year }} W-2s</strong>
                  <Tag
                    v-if="yearAttention.some((i) => i.severity === 'block')"
                    value="Holds the W-3"
                    icon="pi pi-lock"
                    severity="danger"
                  />
                  <Tag v-else value="Please check" icon="pi pi-exclamation-triangle" severity="warn" />
                </div>
                <p
                  v-for="issue in yearAttention"
                  :key="w2IssueKey(issue)"
                  class="small"
                  style="margin: 0.25rem 0 0"
                  data-testid="w2-year-issue"
                >
                  {{ yearIssueText(issue, filing.year) }}
                </p>
              </li>
              <!-- PAY-222 part 2: one item per state whose account number holds W-2s. -->
              <li v-for="item in stateHolds" :key="item.hold.state" data-testid="w2-state-hold">
                <div class="row" style="gap: 0.5rem; align-items: center">
                  <strong>{{ item.heading }}</strong>
                  <Tag :value="item.tag" icon="pi pi-lock" severity="danger" />
                </div>
                <p class="small" style="margin: 0.25rem 0 0">{{ item.fix }}</p>
                <template v-if="item.offer">
                  <p class="small" style="margin: 0.25rem 0 0">{{ item.offer }}</p>
                  <Button
                    :id="releaseButtonId(item.hold.state)"
                    :label="sendWithoutLabel(item.hold.state)"
                    icon="pi pi-send"
                    size="small"
                    outlined
                    class="release-button"
                    @click="openRelease(item)"
                  />
                </template>
              </li>
              <li v-for="row in attentionRows" :key="row.employeeId">
                <div class="row" style="gap: 0.5rem; align-items: center">
                  <strong>{{ row.legalName }}</strong>
                  <Tag
                    v-if="row.blocked"
                    value="On hold"
                    icon="pi pi-lock"
                    severity="danger"
                  />
                  <Tag v-else value="Please check" icon="pi pi-exclamation-triangle" severity="warn" />
                </div>
                <template v-for="issue in row.issues" :key="w2IssueKey(issue)">
                  <p class="small" style="margin: 0.25rem 0 0">
                    {{
                      w2IssueText(issue, {
                        legalName: row.legalName,
                        year: filing.year,
                        filed,
                        kept: keepsGivenW2(stateNumberGiven, issue.state, row.employeeId),
                      })
                    }}
                  </p>
                  <!-- Spec 24 (PAY-116) PR-4 (B2): the runs, outside the issue sentence. -->
                  <ul v-if="issue.runs?.length" class="small" style="margin: 0.25rem 0 0; padding-left: 1.25rem">
                    <li v-for="run in issue.runs" :key="run.runPublicId">
                      Paid {{ date(run.payDate) }} · {{ money(run.stateTax) }} state tax
                    </li>
                  </ul>
                </template>
              </li>
            </ul>
          </template>

          <W2OwnCopiesNotInList
            v-if="recordsWithoutRow.length"
            :records="recordsWithoutRow"
            @open="asFiled.open"
          />
          <h4 id="w2-employees" tabindex="-1" style="margin: 0">Employee W-2s</h4>
          <Message
            v-if="filedCorrectionOwed"
            class="dark-text"
            severity="warn"
            :closable="false"
            role="note"
            aria-live="off"
            data-testid="w2-filed-correction-owed"
          >
            <p v-for="text in FILED_CORRECTION_TEXT" :key="text" class="identity-note">{{ text }}</p>
          </Message>
          <Message
            v-if="filedCorrectionOnline"
            class="dark-text"
            severity="info"
            :closable="false"
            role="note"
            aria-live="off"
            data-testid="w2-filed-correction-online"
          >
            <p v-for="text in FILED_CORRECTION_ONLINE_TEXT" :key="text" class="identity-note">
              {{ text }}
            </p>
          </Message>
          <Message
            v-if="toPostRows.length > 0"
            class="dark-text"
            severity="info"
            :closable="false"
            role="note"
            aria-live="off"
            data-testid="w2-filed-w2-online"
          >
            <p v-for="text in filedW2OnlineTexts(filing.year)" :key="text" class="identity-note">
              {{ text }}
            </p>
          </Message>
          <Message
            v-if="filedCorrectionBlocked"
            class="dark-text"
            severity="warn"
            :closable="false"
            role="note"
            aria-live="off"
            data-testid="w2-filed-correction-blocked"
          >
            <p class="identity-note">{{ filedCorrectionBlocked }}</p>
          </Message>
          <!-- PAY-317: once for all rows with one of the two tags it names. -->
          <Message
            v-if="differentFromFiledLead"
            class="dark-text"
            severity="info"
            :closable="false"
            role="note"
            aria-live="off"
            data-testid="w2-different-from-filed"
          >
            <p class="identity-note"><strong>{{ differentFromFiledLead }}</strong> {{ DIFFERENT_W2C_TEXT }}</p>
          </Message>
          <Message
            v-if="w2EmployerNote"
            class="dark-text"
            severity="info"
            :closable="false"
            role="note"
            aria-live="off"
            data-testid="w2-employer-not-known"
          >
            <p class="identity-note">{{ w2EmployerNote.intro }}</p>
            <p v-if="w2EmployerNote.alreadyFiled" class="identity-note">
              {{ w2EmployerNote.alreadyFiled }}
            </p>
            <ul class="stack" style="margin: 0.5rem 0 0; padding-left: 1.25rem">
              <li v-for="item in w2EmployerNote.items" :key="item.lead">
                <p v-for="(text, i) in item.text" :key="text" class="identity-note">
                  <strong v-if="i === 0">{{ item.lead }}</strong> {{ text }}
                </p>
              </li>
            </ul>
          </Message>
          <!-- PAY-23: full column titles; the card scrolls horizontally instead
               of abbreviating or double-wrapping headers. Spec 24 (PAY-116)
               PR-4: what the owner acts on first (Checks, Delivery, Documents),
               then the boxes. -->
          <DataTable :value="w2Rows" data-key="employeeId" striped-rows class="w2-table">
            <template #empty><p class="muted">No W-2 employees were paid in {{ filing.year }}.</p></template>
            <Column header="Employee">
              <template #body="{ data }">
                {{ data.legalName }}
                <Tag
                  v-if="data.corrected && !asFiled.isDiffering(data)"
                  value="Corrected"
                  severity="info"
                  style="margin-left: 0.25rem"
                />
                <!-- PAY-317: on a phone the other columns are out of sight. -->
                <div class="under-name">
                  <W2Delivery v-bind="deliveryOf(data)" />
                  <Tag v-if="givenOf(data)?.differs" :value="DIFFERENT_TAG" severity="warn" />
                  <Tag v-if="ownRecordOf(data)?.differs" :value="MAY_NOT_MATCH_TAG" severity="warn" />
                  <W2Documents
                    v-bind="documentsOf(data)"
                    place="name"
                    @open="asFiled.open"
                    @mark-given="markGivenOnPaper(data)"
                  />
                </div>
              </template>
            </Column>
            <!-- PAY-162: check results — codes rendered as fixed copy, never amounts. -->
            <Column header="Checks" style="min-width: 10rem">
              <template #body="{ data }">
                <div
                  v-if="data.issues.length || inHeldState(data) || isEmployerInQuestion(data) || needsCheck(data) || givenOf(data)?.differs || ownRecordOf(data)?.differs"
                  class="row"
                  style="gap: 0.25rem; flex-wrap: wrap"
                >
                  <Tag
                    v-for="issue in data.issues"
                    :key="w2IssueKey(issue)"
                    :value="w2IssueLabel(issue)"
                    :severity="
                      issue.severity === 'block' ? 'danger' : issue.severity === 'info' ? 'info' : 'warn'
                    "
                  />
                  <!-- Round 4: the year's state tax check for a state on this W-2. -->
                  <Tag v-if="inHeldState(data)" value="State tax doesn't match" severity="warn" />
                  <Tag
                    v-if="givenOf(data)?.differs"
                    class="not-on-phone"
                    :value="DIFFERENT_TAG"
                    severity="warn"
                  />
                  <Tag
                    v-else-if="ownRecordOf(data)?.differs"
                    class="not-on-phone"
                    :value="MAY_NOT_MATCH_TAG"
                    severity="warn"
                  />
                  <Tag
                    v-else-if="needsCheck(data)"
                    :value="CHECK_BEFORE_GIVING_TAG"
                    severity="warn"
                  />
                  <Tag
                    v-if="isEmployerInQuestion(data)"
                    :id="`w2-employer-${data.employeeId}`"
                    :value="EMPLOYER_CHECK_TAG"
                    severity="secondary"
                  />
                </div>
                <span v-else class="muted">{{ isNotSent(data) ? NOT_SENT_CHECKS : "No problems found" }}</span>
              </template>
            </Column>
            <!-- PAY-23: status (Delivery) and actions (Documents) stay separate
                 columns. PAY-206: the delivery channel, then how and when the
                 latest copy reached the employee. -->
            <Column header="Delivery" class="not-on-phone" style="min-width: 10rem">
              <template #body="{ data }"><W2Delivery v-bind="deliveryOf(data)" /></template>
            </Column>
            <!-- PAY-23: actions live in their own Documents column. -->
            <Column header="Documents" class="not-on-phone" :style="{ minWidth: documentsWidth }">
              <template #body="{ data }">
                <W2Documents
                  v-bind="documentsOf(data)"
                  place="documents"
                  @open="asFiled.open"
                  @mark-given="markGivenOnPaper(data)"
                />
              </template>
            </Column>
            <Column header="Wages, tips, other compensation" style="text-align: right">
              <template #body="{ data }">{{ money(data.box1Wages) }}</template>
            </Column>
            <Column header="Federal income tax withheld" style="text-align: right">
              <template #body="{ data }">{{ money(data.box2FederalWithheld) }}</template>
            </Column>
            <Column header="Social Security tax" style="text-align: right">
              <template #body="{ data }">{{ money(data.box4SsTax) }}</template>
            </Column>
            <Column header="Medicare tax" style="text-align: right">
              <template #body="{ data }">{{ money(data.box6MedicareTax) }}</template>
            </Column>
            <!-- Spec 24 (PAY-116) PR-4: boxes 15–17, never the state number or its mask. -->
            <Column v-if="hasStateBoxes" header="State (boxes 15–17)" style="min-width: 14rem">
              <template #body="{ data }">
                <span v-if="!data.stateLines.length" class="muted">No state lines</span>
                <div v-else class="stack" style="gap: 0.25rem">
                  <div v-for="line in data.stateLines" :key="`${line.form}:${line.row}`">
                    <template v-if="data.formCount > 1">W-2 #{{ line.form }} · </template>{{ stateLineText(line) }}
                    <Tag
                      v-if="stateIdSourceTag(line.stateIdSource)"
                      :value="stateIdSourceTag(line.stateIdSource) ?? ''"
                      :severity="line.stateIdSource === null ? 'warn' : 'secondary'"
                      style="margin-left: 0.25rem"
                    />
                  </div>
                </div>
              </template>
            </Column>
          </DataTable>
          <p class="muted small" style="margin: 0">
            PDFs are made when you open them and aren't stored. Social Security numbers are stored encrypted.
            {{ paperDeliveryText(paperPrint) }}
          </p>
          <!-- Spec 24 (PAY-116) PR-4 (U6): two-up pages. -->
          <p v-if="twoUpHelpText(filing.year, 'admin')" class="muted small" style="margin: 0">
            {{ twoUpHelpText(filing.year, "admin") }}
          </p>
          <!-- Spec 24 (PAY-116) PR-4 (U6, U7): more than one W-2 per employee. -->
          <div v-if="bsoText" class="stack" data-testid="w2-multi-form">
            <h4 style="margin: 0">Employees with more than one W-2</h4>
            <ul class="stack small" style="margin: 0; padding-left: 1.25rem">
              <li v-for="row in multiFormRows" :key="row.employeeId">
                {{ multiW2Text(row.formCount, row.legalName) }}
              </li>
            </ul>
            <p class="small" style="margin: 0">{{ bsoText.e1 }}</p>
            <ul class="small" style="margin: 0; padding-left: 1.25rem">
              <li v-for="line in bsoText.e2" :key="line">{{ line }}</li>
            </ul>
          </div>
        </template>
      </section>

      <section class="card table-scroll stack">
        <div class="row" style="justify-content: space-between; align-items: center">
          <h3 style="margin: 0">Attachments</h3>
          <div class="row" style="gap: 0.5rem; align-items: center">
            <input
              :key="attachInputKey"
              type="file"
              accept="application/pdf,.pdf"
              aria-label="Confirmation PDF"
              @change="onAttachPick"
            />
            <Button
              label="Upload"
              icon="pi pi-upload"
              size="small"
              :loading="attachBusy"
              :disabled="!attachFile"
              @click="submitAttachment"
            />
          </div>
        </div>
        <p class="muted small" style="margin: 0">
          Confirmation documents from the filing authority — e.g. the SSA BSO receipt for the
          W-2/W-3 submission or an IRS e-file acknowledgment. Stored encrypted; every download is
          audit-logged.
        </p>
        <DataTable :value="attachments" data-key="id" striped-rows>
          <template #empty>
            <p class="muted">No attachments yet — upload the confirmation PDF after filing.</p>
          </template>
          <Column field="filename" header="File" />
          <Column header="Size" style="width: 6rem; text-align: right">
            <template #body="{ data }">{{ fileSize(data.sizeBytes) }}</template>
          </Column>
          <Column header="Uploaded" style="width: 9rem">
            <template #body="{ data }">{{ date(data.createdAt) }}</template>
          </Column>
          <Column header="" style="width: 7rem">
            <template #body="{ data }">
              <a
                :href="adminFilingsApi.attachmentDownloadUrl(filing.id, data.id)"
                target="_blank"
                rel="noopener"
              >
                <Button label="View" icon="pi pi-download" size="small" text />
              </a>
            </template>
          </Column>
        </DataTable>
      </section>

      <section v-if="worksheet941" class="card stack">
        <div class="row" style="justify-content: space-between">
          <h3 style="margin: 0">Adjustments &amp; notices</h3>
          <Button
            v-if="!filed"
            label="Add adjustment"
            icon="pi pi-plus"
            size="small"
            text
            @click="openAdjDialog(null)"
          />
        </div>
        <p class="muted small">
          IRS notices, penalties, and interest for this quarter (e.g. a CP220). Payments recorded
          here count toward line 13 so the quarter reconciles to your IRS account.
        </p>
        <DataTable :value="adjustments" data-key="id" striped-rows>
          <template #empty><p class="muted">No adjustments recorded for this quarter.</p></template>
          <Column field="kind" header="Kind" style="width: 7rem" />
          <Column header="Notice date" style="width: 8rem">
            <template #body="{ data }">{{ data.noticeDate ? date(data.noticeDate) : "—" }}</template>
          </Column>
          <Column header="Amount due" style="width: 8rem">
            <template #body="{ data }">{{ money(data.amountDue) }}</template>
          </Column>
          <Column header="Abated" style="width: 8rem">
            <template #body="{ data }">{{ money(data.abatedAmount) }}</template>
          </Column>
          <Column header="Paid" style="width: 12rem">
            <template #body="{ data }">
              <template v-if="Number(data.amountPaid) > 0">
                {{ money(data.amountPaid) }}<template v-if="data.paidOn"> · {{ date(data.paidOn) }}</template>
              </template>
              <span v-else class="muted">—</span>
            </template>
          </Column>
          <Column field="note" header="Note" />
          <Column v-if="!filed" header="" style="width: 8rem">
            <template #body="{ data }">
              <Button icon="pi pi-pencil" text size="small" aria-label="Edit" @click="openAdjDialog(data)" />
              <Button icon="pi pi-trash" text size="small" severity="danger" aria-label="Delete" @click="removeAdjustment(data)" />
            </template>
          </Column>
        </DataTable>
      </section>

      <Dialog
        v-model:visible="recomputeDialog"
        modal
        :header="`Recompute worksheet — ${thisFilingName}`"
        :style="{ width: '36rem' }"
        :breakpoints="{ '640px': '95vw' }"
      >
        <div class="stack">
          <p class="muted small" style="margin: 0">
            Recalculates the worksheet from issued pay runs and current settings, and records the
            correction in the audit log. Filing status, date, method, and reference are not
            changed.
          </p>
          <RecomputeW2Warning
            v-if="recomputeWarning"
            :id="RECOMPUTE_WARNING_ID"
            :warning="recomputeWarning"
          />
          <p v-else class="small" style="margin: 0">{{ recomputeText(filing.formType) }}</p>
          <Skeleton v-if="recomputeLoading" height="6rem" />
          <template v-else>
            <p v-if="!recomputeDiff.length" class="muted small" style="margin: 0">
              No figures change. You can still save to record a review in the audit log.
            </p>
            <DataTable v-else :value="recomputeDiff" striped-rows class="recompute-table">
              <Column field="title" header="Figure" />
              <Column field="before" header="Current" class="recompute-amount" />
              <Column field="after" header="Recomputed" class="recompute-amount" />
            </DataTable>
            <div class="field">
              <label for="recomputeReason">Reason (required — written to the audit log)</label>
              <Textarea
                id="recomputeReason"
                v-model="recomputeReason"
                rows="3"
                maxlength="500"
                auto-resize
                placeholder="e.g. corrected to match filed return, Letterstream 10000000"
              />
            </div>
          </template>
          <p class="small" style="margin: 0">
            <strong>This rewrites the saved worksheet for {{ thisFilingName }}.</strong>
          </p>
          <div class="row dialog-actions">
            <Button label="Cancel" text severity="secondary" @click="recomputeDialog = false" />
            <Button
              :label="`Recompute ${thisFilingName}`"
              icon="pi pi-check"
              severity="warn"
              :aria-describedby="recomputeWarning ? RECOMPUTE_WARNING_ID : undefined"
              :loading="recomputeBusy"
              :disabled="!recomputeReason.trim() || recomputeLoading || !recomputePreviewData"
              @click="submitRecompute"
            />
          </div>
        </div>
      </Dialog>

      <StateIdReleaseDialog
        v-if="release"
        v-model:visible="releaseVisible"
        :content="release.content"
        :state="release.item.hold.state"
        :year="filing.year"
        @released="onReleased"
        @closed-after-error="reloadAfterRelease"
        @cancelled="onReleaseCancelled"
      />

      <Dialog
        :visible="fileDialog"
        modal
        :closable="!fileBusy"
        :close-on-escape="!fileBusy"
        :style="{ width: 'min(36rem, 95vw)' }"
        :pt="{ root: { 'aria-labelledby': 'mark-filed-title' } }"
        @update:visible="closeFileDialog"
        @after-hide="onFileDialogHidden"
      >
        <template #header>
          <h2 id="mark-filed-title" ref="fileTitle" tabindex="-1" autofocus class="mark-filed-title">{{ FILE_TITLES[fileStep] }}</h2>
        </template>
        <FilingQuestions
          v-if="fileStep !== 'form' && ask"
          ref="questionsRef"
          v-model:answers="answers"
          :step="fileStep"
          :ask="ask"
          :year="filing.year"
          :filed-on="askedFor"
          :method="filingMethodOption"
          :reference="filingReference"
          :copy-d-url="copyDUrl"
          :error="questionsError"
        />
        <!-- Kept while a later step shows: a file input can't be filled again. -->
        <div v-show="fileStep === 'form'" class="stack">
          <p class="muted small">
            {{ markFiledLeadText(filing.formType, formLabel(filing.formType), periodLabel()) }}
          </p>
          <!-- PAY-222 part 2: a warning only. -->
          <Message
            v-if="filing.formType === 'w2_w3' && releasedMarkFiled.length > 0"
            severity="warn"
            :closable="false"
            data-testid="mark-filed-state-id-released"
          >
            <div class="stack released-texts">
              <p v-for="text in releasedMarkFiled" :key="text">{{ text }}</p>
            </div>
          </Message>
          <!-- Spec 24 (PAY-116) PR-4 (carry-over e): a warning only. -->
          <Message
            v-if="filing.formType === 'w2_w3' && box15MissingState"
            severity="warn"
            :closable="false"
          >
            {{ box15MissingIdText(box15MissingState, box15NumberKept) }}
          </Message>
          <!-- PAY-206: a warning only; the SSA filing uses the current figures. -->
          <Message
            v-if="filing.formType === 'w2_w3' && paperCorrectionRows.length > 0"
            severity="warn"
            :closable="false"
            data-testid="mark-filed-paper-warning"
          >
            {{ paperCorrectionWarning }}
          </Message>
          <div class="field">
            <label for="filedOn">Filing date</label>
            <DatePicker id="filedOn" v-model="filedOn" :disabled="fileBusy" date-format="yy-mm-dd" show-icon :show-on-focus="false" :max-date="lastFilingDay" @show="filedOnCalendarOpen = true" @hide="filedOnCalendarOpen = false" @update:model-value="filedOnPicked = true" />
            <small class="muted">The day you sent it, even if that was earlier than today.</small>
            <small role="status">{{ dateChanged ? DATE_CHANGED : "" }}</small>
          </div>
          <Message
            v-if="filing.formType === 'w2_w3'"
            severity="info"
            :closable="false"
            role="note"
            aria-live="off"
            data-testid="mark-filed-identity-note"
          >
            <p class="identity-note">Before you record this, check that each name, each Social Security number, and your EIN match what you sent. You can see them on each W-2: select Download Copy D on this page. The app keeps a copy of them as filed. If anything is different, don't record the filing yet. Contact support. One exception: you changed or added your EIN here after the filing date, and only the EIN is different (in box b, and in box 15 if we use your EIN there). Then read on.</p>
            <p class="identity-note">{{ MARK_FILED_EMPLOYER_TEXT }}</p>
            <!-- PAY-299: the EIN as filed is the one in force on the filing date. -->
            <p class="identity-note">Was there an EIN here on the filing date, and did you change it later? Copy D shows the new EIN, but we record the one that was here on the filing date. If that's the EIN you sent, you can record the filing. If that EIN was wrong, you still need to correct it with SSA. If you sent the new EIN, any other one, or none, don't record the filing. Contact support.</p>
            <!-- PAY-304: with no EIN on that date, the server asks what was sent. -->
            <p class="identity-note">Was there no EIN here on the filing date, and did you add one later? Copy D shows the EIN on file now, even if you sent none or a different one. You can still select Record filing. If we need to know what you sent, we'll ask before we record anything.</p>
          </Message>
          <div class="field">
            <label for="filingMethod">Method</label>
            <Select id="filingMethod" v-model="filingMethod" :options="methodOptions" option-label="label" option-value="value" />
          </div>
          <div class="field">
            <label for="filingReference">Reference (e.g. Letterstream Job ID)</label>
            <InputText id="filingReference" v-model="filingReference" maxlength="100" />
          </div>
          <div class="field">
            <label for="filedAttachment">Confirmation PDF (optional)</label>
            <input
              id="filedAttachment"
              :key="`filed-${attachInputKey}`"
              type="file"
              accept="application/pdf,.pdf"
              @change="onFiledAttachmentPick"
            />
            <small class="muted">e.g. the SSA BSO receipt or the e-file acknowledgment.</small>
          </div>
          <div v-if="fileRefusal" ref="fileRefusalBox" class="dark-message" tabindex="-1" data-testid="mark-filed-refusal">
            <Message severity="error" :closable="false">{{ fileRefusal }}</Message>
          </div>
        </div>
        <template #footer>
          <div class="mark-filed-actions">
            <template v-if="fileStep === 'form'">
              <Button label="Cancel" text severity="secondary" :disabled="fileBusy" @click="closeFileDialog" />
              <Button
                label="Record filing"
                icon="pi pi-check"
                :loading="fileBusy"
                :disabled="!filedOn"
                @click="recordFromForm"
              />
            </template>
            <Button v-else-if="cantTell" label="Close" @click="closeFileDialog" />
            <template v-else-if="fileStep === 'questions'">
              <Button label="Back" text severity="secondary" @click="goToStep('form')" />
              <Button v-if="notSure" label="Close" @click="closeFileDialog" />
              <Button v-else label="Continue" @click="continueToCheck" />
            </template>
            <template v-else>
              <Button label="Back" text severity="secondary" :disabled="fileBusy" @click="goToStep('questions')" />
              <Button label="Record filing" icon="pi pi-check" :loading="fileBusy" @click="recordAnswers" />
            </template>
          </div>
        </template>
      </Dialog>

      <Dialog
        v-model:visible="helpDialog"
        modal
        :header="`How to file — ${formLabel(filing.formType)}`"
        :style="{ width: '30rem' }"
      >
        <div v-if="filing.formType === '941'" class="stack">
          <ol style="margin: 0; padding-left: 1.25rem" class="stack">
            <li>Copy the worksheet figures above onto the official <strong>Form 941</strong> (Rev. March 2026) — the IRS fillable PDF at irs.gov/forms-pubs works well.</li>
            <li><strong>Sign</strong> the form in Part 5 — a paper return needs a handwritten signature.</li>
            <li>
              File it:
              <ul style="padding-left: 1.25rem">
                <li><strong>By mail</strong> — upload the signed PDF to Letterstream; note the Job ID.</li>
                <li><strong>E-file</strong> — through an IRS-authorized e-file provider (irs.gov/e-file-providers).</li>
              </ul>
            </li>
            <li>Come back and choose <strong>Mark as filed</strong> with the date and reference.</li>
          </ol>
          <p class="muted small">
            Deposits are separate from the filing — pay those monthly on eftps.gov (see Tax deposits).
          </p>
        </div>
        <div v-else-if="filing.formType === '940'" class="stack">
          <ol style="margin: 0; padding-left: 1.25rem" class="stack">
            <li>Download the <strong>Filled 940 PDF</strong> (button at the top of this page) and check it against the worksheet.</li>
            <li><strong>Sign</strong> the form in Part 7 — a paper return needs a handwritten signature.</li>
            <li>
              File it:
              <ul style="padding-left: 1.25rem">
                <li><strong>By mail</strong> — upload the signed PDF to Letterstream; note the Job ID.</li>
                <li><strong>E-file</strong> — through an IRS-authorized e-file provider (irs.gov/e-file-providers).</li>
              </ul>
            </li>
            <li>Come back and choose <strong>Mark as filed</strong> with the date and reference.</li>
          </ol>
          <p class="muted small">
            FUTA deposits are separate from the filing — when cumulative liability crosses $500 in a
            quarter, deposit by the end of the following month on eftps.gov (see the deposit rule
            line in the worksheet).
          </p>
        </div>
        <div v-else class="stack">
          <ol style="margin: 0; padding-left: 1.25rem" class="stack">
            <li>{{ W2_DOWNLOAD_STEP }}</li>
            <li>
              File electronically via the SSA's <strong>Business Services Online</strong> portal at
              <strong>ssa.gov/bso</strong> — register for a BSO account, then upload the W-2 data
              (BSO also accepts manual entry for small counts). W-2s with more than 10 information
              returns in total <em>must</em> be e-filed.
            </li>
            <!-- Spec 24 (PAY-116) PR-4 (S24-D9): one line per state on the W-2s. -->
            <li v-for="line in stateChecklist" :key="line">{{ line }}</li>
            <li>
              Employees can also download their own W-2 from their payslips page starting in
              January — the amounts above are what they will see.
            </li>
            <li>Come back and choose <strong>Mark as filed</strong> with the date and BSO confirmation.</li>
          </ol>
          <p class="muted small">
            W-2s are due to employees and the SSA by January 31. PDFs are made when you
            open them and aren't stored. Social Security numbers are stored encrypted.
          </p>
        </div>
      </Dialog>

      <Dialog
        v-model:visible="adjDialog"
        modal
        :header="adjTarget ? 'Edit adjustment' : 'Add adjustment'"
        :style="{ width: '30rem' }"
      >
        <div class="stack">
          <div class="field">
            <label for="adjKind">Kind (notice type)</label>
            <InputText id="adjKind" v-model="adjKind" list="adj-kinds" maxlength="50" required />
            <datalist id="adj-kinds">
              <option v-for="k in KIND_SUGGESTIONS" :key="k" :value="k" />
            </datalist>
          </div>
          <div class="field">
            <label for="adjNoticeDate">Notice date</label>
            <DatePicker id="adjNoticeDate" v-model="adjNoticeDate" date-format="yy-mm-dd" show-icon />
          </div>
          <div class="field">
            <label for="adjAmountDue">Amount due</label>
            <InputText id="adjAmountDue" v-model="adjAmountDue" required :invalid="!adjValid" />
          </div>
          <div class="field">
            <label for="adjAbated">Abated amount</label>
            <InputText id="adjAbated" v-model="adjAbated" />
          </div>
          <div class="field">
            <label for="adjAmountPaid">Amount paid</label>
            <InputText id="adjAmountPaid" v-model="adjAmountPaid" />
          </div>
          <div class="field">
            <label for="adjPaidOn">Paid on</label>
            <DatePicker id="adjPaidOn" v-model="adjPaidOn" date-format="yy-mm-dd" show-icon />
          </div>
          <div class="field">
            <label for="adjEftps">EFTPS confirmation</label>
            <InputText id="adjEftps" v-model="adjEftps" maxlength="100" />
          </div>
          <div class="field">
            <label for="adjNote">Note</label>
            <Textarea id="adjNote" v-model="adjNote" rows="2" auto-resize maxlength="2000" />
          </div>
          <div class="row dialog-actions">
            <Button label="Cancel" text severity="secondary" @click="adjDialog = false" />
            <Button
              label="Save"
              icon="pi pi-check"
              :loading="adjBusy"
              :disabled="!adjValid"
              @click="submitAdjustment"
            />
          </div>
        </div>
      </Dialog>
    </template>
  </div>
</template>

<style scoped>
#filing-page:focus {
  outline: none;
}
.mark-filed-title {
  margin: 0;
  font-size: 1.15rem;
}
.mark-filed-title:focus {
  outline: none;
}
.mark-filed-actions {
  display: flex;
  justify-content: flex-end;
  gap: 0.5rem;
  width: 100%;
  padding-top: 1rem;
  border-top: 1px solid var(--p-content-border-color);
}
/* Phones: full-width buttons, the main one on top. */
@media (max-width: 575px) {
  .mark-filed-actions {
    flex-direction: column-reverse;
  }
  .mark-filed-actions :deep(.p-button) {
    width: 100%;
    min-height: 44px;
  }
}
/* The theme's message colours are too pale for text this long. */
.dark-text,
.dark-message :deep(.p-message) {
  color: var(--p-text-color);
}
.identity-note {
  color: var(--p-text-color);
  margin: 0;
}
/* PAY-317: Delivery and Documents; on a wider screen they are columns. */
.under-name {
  display: none;
}
@media (max-width: 575px) {
  .w2-table :deep(.not-on-phone) {
    display: none;
  }
  .under-name {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.5rem;
    width: min(18rem, 70vw);
    margin-top: 0.5rem;
  }
}
.identity-note + .identity-note {
  margin-top: 0.5rem;
}
/* PAY-217: former-employee W-2 access — a row per person, cards on small screens. */
.former-access {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  margin: 0.75rem 0;
}
.former-list {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}
.former-row {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 0.5rem;
  align-items: start;
  padding: 0.5rem 0.75rem;
  border: 1px solid var(--p-surface-border, #e4e4e7);
  border-radius: 6px;
}
.former-cell {
  min-width: 0;
  overflow-wrap: anywhere;
}
.former-cell .block {
  display: block;
}
@media (max-width: 640px) {
  .former-row {
    grid-template-columns: 1fr;
  }
}
/* PAY-222 part 2: sending W-2s without a state's number. */
/* Several paragraphs: the warn message's orange on pale yellow is about 2.3:1. */
.released-texts {
  gap: 0.6rem;
  color: var(--p-text-color);
}
.released-texts p {
  margin: 0;
}
.release-button {
  margin-top: 0.5rem;
  min-height: 44px;
}
@media (max-width: 575px) {
  .release-button {
    width: 100%;
  }
}
.dialog-actions {
  justify-content: flex-end;
}
/* Spec 24 (PAY-116) PR-4: amounts wrap as a unit at phone width. */
.state-check li {
  overflow-wrap: anywhere;
}
/* Spec 24 (PAY-116) PR-4: the W-3 totals fit a phone without side scrolling. */
@media (max-width: 480px) {
  .w3-table :deep(th),
  .w3-table :deep(td) {
    padding-inline: 0.5rem;
  }
}
/* PAY-303: the three columns fit a phone, and amounts stay on one line. */
.recompute-table :deep(.recompute-amount) {
  width: 8rem;
  text-align: right;
}
@media (max-width: 575px) {
  .recompute-table :deep(th),
  .recompute-table :deep(td) {
    padding-inline: 0.375rem;
    font-size: 0.8125rem;
    overflow-wrap: anywhere;
  }
  .recompute-table :deep(.recompute-amount) {
    width: 1%;
    white-space: nowrap;
  }
}
/* Spec 24 (PAY-116) PR-4: stacked document buttons keep each label on one line. */
.w2-table :deep(.p-button-label) {
  white-space: nowrap;
}
/* PAY-23: full headers never wrap — the card scrolls horizontally instead. */
.w2-table :deep(th) {
  white-space: nowrap;
}
</style>
