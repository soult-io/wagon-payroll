/**
 * PAY-304: the steps of the "Mark as filed" window: the form, the questions
 * about what was sent (only when the server asks), and the answers once more.
 * It keeps the answers in memory only; the page sends the filing.
 */

import type { FilingAsk, SentAnswers } from "@payroll/shared";
import { computed, nextTick, type Ref, ref, watch } from "vue";
import type FilingQuestions from "../components/FilingQuestions.vue";
import {
  ANSWER_AGAIN,
  CANT_TELL,
  type FileStep,
  type FilingAnswers,
  NO_ANSWERS,
  NOT_NEEDED,
  notSure as isNotSure,
  sentAnswers,
} from "../lib/filing-questions";

export function useMarkFiledSteps(page: {
  /** The filing date in the form, YYYY-MM-DD. */
  filedOn: Ref<string>;
  /** Why the form was refused; shown on the form. */
  refusal: Ref<string | null>;
  submit: (sent: SentAnswers | null) => Promise<void>;
}) {
  const step = ref<FileStep>("form");
  const titleRef = ref<HTMLElement | null>(null);
  const refusalRef = ref<HTMLElement | null>(null);
  const questionsRef = ref<InstanceType<typeof FilingQuestions> | null>(null);
  /** What the server asked for, for the filing date `askedFor`. */
  const ask = ref<FilingAsk | null>(null);
  const askedFor = ref("");
  const answers = ref<FilingAnswers>(NO_ANSWERS);
  const questionsError = ref<string | null>(null);
  /** The last request got no clear answer: only Close is left. */
  const cantTell = ref(false);
  const dateChanged = ref(false);
  const notSure = computed(() => ask.value !== null && isNotSure(answers.value, ask.value));

  function clearQuestions(): void {
    ask.value = null;
    answers.value = NO_ANSWERS;
    questionsError.value = null;
    cantTell.value = false;
  }

  function startOnForm(): void {
    clearQuestions();
    dateChanged.value = false;
    step.value = "form";
  }

  /** Shows a step from its top. The focus goes to the title, so a second Enter does nothing. */
  async function goToStep(next: FileStep): Promise<void> {
    step.value = next;
    await nextTick();
    const title = titleRef.value;
    title?.focus();
    title?.closest(".p-dialog")?.querySelector(".p-dialog-content")?.scrollTo(0, 0);
  }

  // The answers are about what was on file on the filing date.
  watch(page.filedOn, (date) => {
    if (!ask.value || date === askedFor.value) return;
    clearQuestions();
    dateChanged.value = true;
  });

  /** From the form: the questions when they were asked for this date, else a try without answers. */
  async function recordFromForm(): Promise<void> {
    dateChanged.value = false;
    if (!ask.value) return page.submit(null);
    page.refusal.value = null;
    await goToStep("questions");
  }

  async function continueToCheck(): Promise<void> {
    if (!(await questionsRef.value?.checkAnswered())) return;
    questionsError.value = null;
    await goToStep("check");
  }

  async function recordAnswers(): Promise<void> {
    const sent = ask.value ? sentAnswers(answers.value, ask.value) : null;
    if (sent) await page.submit(sent);
  }

  /** Back on the form with `text`, which gets the focus. */
  async function refuseOnForm(text: string): Promise<void> {
    page.refusal.value = text;
    step.value = "form";
    await nextTick();
    refusalRef.value?.focus();
  }

  /** 409 filing_answers_needed: the first questions, other ones than those answered, or none any more. */
  async function onAnswersNeeded(next: FilingAsk | null): Promise<void> {
    const first = step.value === "form";
    clearQuestions();
    if (next === null) return refuseOnForm(NOT_NEEDED);
    ask.value = next;
    askedFor.value = page.filedOn.value;
    if (!first) questionsError.value = ANSWER_AGAIN;
    await goToStep("questions");
    if (!first) await questionsRef.value?.focusError();
  }

  /** The answers were sent and nobody knows what became of them. */
  async function onNoClearAnswer(): Promise<void> {
    questionsError.value = CANT_TELL;
    cantTell.value = true;
    await questionsRef.value?.focusError();
  }

  return {
    step,
    titleRef,
    refusalRef,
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
  };
}
