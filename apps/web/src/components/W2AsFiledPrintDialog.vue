<script setup lang="ts">
/**
 * PAY-317: print a filed year's W-2 as it was filed. The owner compares our
 * details with the W-2 they filed; only when all of it is the same does the
 * server record a print, and the window then links to the PDF. "No" and "not
 * sure" are never sent. Every string: lib/w2-as-filed-print.ts.
 */
import { computed, nextTick, onMounted, ref } from "vue";
import Button from "primevue/button";
import Message from "primevue/message";
import Skeleton from "primevue/skeleton";
import type { AsFiledDetails, AsFiledEntry, DuePhase } from "@payroll/shared";
import type { AsFiledOutcome } from "../composables/useAsFiledW2s";
import { adminFilingsApi, ApiError } from "../lib/api";
import { statusText } from "../lib/filing-questions";
import {
  type Answer,
  type Answers,
  CANT_PRINT_TITLE,
  cantConfirm,
  compareLead,
  CONFIRM_BUSY_LABEL,
  CONFIRM_LABEL,
  correctedText,
  detailRows,
  findFiledTexts,
  openPrintQuestions,
  OUT_OF_DATE_TEXT,
  type PrintFailure,
  printFailure,
  printQuestions,
  printTitle,
  READY_LEAD,
  READY_NOTES,
  readySteps,
  readyTitle,
} from "../lib/w2-as-filed-print";
import MaskedText from "./MaskedText.vue";
import W2AsFiledQuestion from "./W2AsFiledQuestion.vue";
// biome-ignore lint/style/useImportType: the template renders <W2AsFiledWindow>; a type-only import would leave it out without an error.
import W2AsFiledWindow from "./W2AsFiledWindow.vue";

const props = defineProps<{
  entry: AsFiledEntry;
  due: { year: number; dueDate: string; phase: DuePhase };
  /** The owner's own copies can be recorded instead; "corrected": they need the mark. */
  own: "plain" | "corrected" | undefined;
}>();
const emit = defineEmits<{ closed: [outcome: AsFiledOutcome] }>();

const visible = ref(true);
const details = ref<AsFiledDetails | null>(null);
const print = ref<{ printId: number; corrected: boolean } | null>(null);
const failure = ref<PrintFailure | null>(null);
const answers = ref<Answers>({});
const missed = ref<string[]>([]);
const busy = ref(false);
/** Said to a screen reader, because the focus stays on the choice. */
const status = ref("");
const frame = ref<InstanceType<typeof W2AsFiledWindow> | null>(null);
const messageBox = ref<HTMLElement | null>(null);

const context = computed(() => ({
  name: props.entry.legalName,
  ...props.due,
  own: props.own,
}));
const questions = computed(() =>
  details.value ? printQuestions(details.value, context.value) : null,
);
const isStopped = computed(() => cantConfirm(questions.value ?? [], answers.value));
/** The window shows nothing but the reason. */
const isFinal = computed(() => failure.value !== null && failure.value.kind !== "retry");
const heading = computed(() => {
  if (print.value) return readyTitle(props.entry.legalName);
  return failure.value?.kind === "refused" ? CANT_PRINT_TITLE : printTitle(context.value);
});
const hasQuestions = computed(() => !print.value && !isFinal.value && questions.value !== null);
const canClose = computed(() => print.value !== null || isFinal.value || isStopped.value);

async function fail(next: PrintFailure): Promise<void> {
  failure.value = next;
  await nextTick();
  messageBox.value?.focus();
}

/** A 401 goes to the login page (lib/api.ts). */
const isSignedOut = (err: unknown): boolean => err instanceof ApiError && err.status === 401;

async function load(): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  failure.value = null;
  try {
    const loaded = await adminFilingsApi.w2AsFiled(props.entry.employeeId, props.due.year);
    if (printQuestions(loaded, context.value) === null) {
      await fail({ kind: "outdated", texts: [OUT_OF_DATE_TEXT] });
    } else details.value = loaded;
  } catch (err) {
    if (!isSignedOut(err)) await fail(printFailure(err, true, context.value));
  } finally {
    busy.value = false;
  }
}
onMounted(load);
/** Its button goes, so the title takes the focus. */
function retry(): void {
  void load();
  frame.value?.focusTitle();
}
/** The answer can be there before the window has opened. */
function onEntered(): void {
  if (failure.value) messageBox.value?.focus();
}

async function answer(id: string, value: Answer | undefined): Promise<void> {
  answers.value = { ...answers.value, [id]: value };
  missed.value = missed.value.filter((x) => x !== id);
  const question = questions.value?.find((q) => q.id === id);
  // Emptied first: the same sentence again would not be read out.
  status.value = "";
  await nextTick();
  const guided = value !== undefined && question?.guidance[value] !== undefined;
  if (!guided) return;
  const mayGoOn = value === "yes";
  status.value = statusText({ question: false, guidance: !mayGoOn, warning: mayGoOn });
  document.getElementById(`as-filed-guidance-${id}`)?.scrollIntoView({ block: "nearest" });
}

/** Goes to the first open question; true when there is none. */
async function checkAnswered(): Promise<boolean> {
  missed.value = openPrintQuestions(questions.value ?? [], answers.value);
  const [first] = missed.value;
  if (first === undefined) return true;
  await nextTick();
  const choice = questions.value?.find((q) => q.id === first)?.choices[0];
  if (choice) document.getElementById(`as-filed-${choice.value}-${first}`)?.focus();
  return false;
}

async function submit(): Promise<void> {
  const d = details.value;
  if (busy.value || !d || isStopped.value || !(await checkAnswered())) return;
  busy.value = true;
  failure.value = null;
  try {
    print.value = await adminFilingsApi.w2AsFiledPrint(props.entry.employeeId, props.due.year, {
      revision: d.revision,
      confirmed: d.ask,
    });
    await nextTick();
    frame.value?.focusTitle();
  } catch (err) {
    if (!isSignedOut(err)) await fail(printFailure(err, false, context.value));
  } finally {
    busy.value = false;
  }
}

const isSubmitting = computed(() => busy.value && details.value !== null);
const onHidden = (): void =>
  emit("closed", print.value !== null || isFinal.value ? "reload" : "cancelled");
</script>

<template>
  <W2AsFiledWindow
    ref="frame"
    v-model:visible="visible"
    :heading="heading"
    :locked="isSubmitting"
    :status="isSubmitting ? CONFIRM_BUSY_LABEL : status"
    @entered="onEntered"
    @hidden="onHidden"
  >
    <div class="stack" data-testid="w2-as-filed-print">
      <div v-if="failure" ref="messageBox" tabindex="-1" data-testid="as-filed-error">
        <Message :severity="failure.kind === 'refused' ? 'warn' : 'error'" :closable="false">
          <p v-for="text in failure.texts" :key="text">{{ text }}</p>
        </Message>
      </div>

      <template v-if="print">
        <p>{{ READY_LEAD }}</p>
        <Message
          v-if="print.corrected"
          severity="warn"
          :closable="false"
          role="note"
          aria-live="off"
        >
          {{ correctedText(entry.legalName) }}
        </Message>
        <ol>
          <li v-for="step in readySteps(context)" :key="step">{{ step }}</li>
        </ol>
        <p v-for="text in READY_NOTES" :key="text">{{ text }}</p>
      </template>

      <template v-else-if="hasQuestions && details">
        <p>{{ compareLead(entry.legalName) }}</p>
        <Message
          v-if="details.corrected"
          severity="warn"
          :closable="false"
          role="note"
          aria-live="off"
        >
          {{ correctedText(entry.legalName) }}
        </Message>
        <dl>
          <div v-for="detail in detailRows(details)" :key="detail.label">
            <dt>{{ detail.label }}</dt>
            <dd>
              <div v-for="(line, i) in detail.lines" :key="i" class="line"><MaskedText :text="line" /></div>
            </dd>
          </div>
        </dl>
        <W2AsFiledQuestion
          v-for="q in questions"
          :key="q.id"
          :question="q"
          :answer="answers[q.id]"
          :is-missed="!isStopped && missed.includes(q.id)"
          :disabled="busy"
          @update:answer="(value) => answer(q.id, value)"
        />
        <template v-if="isStopped">
          <p v-for="text in findFiledTexts(context)" :key="text">{{ text }}</p>
        </template>
      </template>

      <template v-else-if="!failure">
        <Skeleton height="1.5rem" />
        <Skeleton height="12rem" />
      </template>
    </div>

    <template #buttons>
        <Button
          :label="canClose ? 'Close' : 'Cancel'"
          text
          severity="secondary"
          :disabled="isSubmitting"
          @click="visible = false"
        />
        <a
          v-if="print"
          class="p-button p-component pdf-link"
          :href="adminFilingsApi.w2AsFiledPdfUrl(entry.employeeId, due.year, print.printId)"
          target="_blank"
          rel="noopener"
        >
          <span class="p-button-icon p-button-icon-left pi pi-file-pdf" aria-hidden="true" />
          <span class="p-button-label">Open the PDF<span class="only-spoken"> (opens in a new tab)</span></span>
        </a>
        <Button
          v-else-if="hasQuestions && !isStopped"
          :label="busy ? CONFIRM_BUSY_LABEL : CONFIRM_LABEL"
          icon="pi pi-print"
          :loading="busy"
          @click="submit"
        />
        <Button
          v-else-if="!details && failure?.kind === 'retry'"
          label="Try again"
          icon="pi pi-refresh"
          @click="retry"
        />
    </template>
  </W2AsFiledWindow>
</template>

<style scoped>
dl > div {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 0.25rem 1rem;
  padding: 0.35rem 0;
  border-bottom: 1px solid var(--p-content-border-color);
}
dt {
  font-weight: 600;
}
.line {
  /* The hidden text of a mask stays inside its line. */
  position: relative;
}
.pdf-link {
  text-decoration: none;
}
.only-spoken {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
@media (max-width: 575px) {
  dl > div {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
