/**
 * PAY-304 item 2: what was on the W-2s sent to SSA, asked in "Mark as filed"
 * when the app had no EIN on the filing date and has one now. Every string and
 * rule of the questions; FilingQuestions.vue only shows them. Pure: no Vue, no
 * I/O. EINs come masked from the server.
 */

import {
  type FilingAsk,
  type SentAnswers,
  type SentEin,
  type SentStateNumber,
  stateName,
} from "@payroll/shared";
import { useDates } from "../composables/useDates";
import { askAboutW2c, GIVE_W2C, NO_W2C_FORM, ssaNotForNumber } from "./ein-state-copy";

export type { FilingAsk, SentAnswers };
export type BoxB = SentEin | "unsure";
export type Box15 = SentStateNumber | "unsure";

export interface FilingAnswers {
  ein: BoxB | null;
  box15: Partial<Record<string, Box15>>;
}

export const NO_ANSWERS: FilingAnswers = { ein: null, box15: {} };

export interface Choice<T> {
  value: T;
  label: string;
  /** Second line of the label. */
  detail?: string;
}

export interface Guidance {
  bold: string | null;
  lead: string;
  items: { bold: string; text: string }[];
}

/** The steps of the "Mark as filed" window. */
export type FileStep = "form" | "questions" | "check";
export const FILE_TITLES: Record<FileStep, string> = {
  form: "Mark as filed",
  questions: "What did you send to SSA?",
  check: "Check your answers",
};

export const COPY_D_LINK = "Open a Copy D (new tab)";
export const CHECK_LEAD =
  "Please read this once more. After you select Record filing, you can't change these answers in the app.";
export const DATE_CHANGED =
  "You changed the filing date, so we cleared your answers. If we still need them, we'll ask again.";
export const NOT_RECORDED = {
  summary: "Filing not recorded",
  detail: "When you're ready, select Mark as filed.",
};
export const ANSWER_AGAIN =
  "Nothing was recorded. Something changed while this window was open, so please answer again.";
export const NOT_NEEDED =
  "Nothing was recorded. We don't need those answers any more. Check the details above, then select Record filing again.";
export const CANT_TELL =
  'We can\'t tell whether that was recorded. Close this window and reload the page. If it says "Filed" at the top, it was recorded.';

/** The same when the page was left meanwhile. */
export const CANT_TELL_LEFT = {
  summary: "We can't tell whether that was recorded",
  detail: 'Open the filing again. If it says "Filed" at the top, it was recorded.',
};

/** Said to a screen reader after a choice: what appeared below it. */
export function statusText(a: { question: boolean; guidance: boolean; warning: boolean }): string {
  return [
    a.question ? "The next question is shown below." : "",
    a.guidance
      ? "We can't record this answer yet. What to do next is shown below the choices."
      : "",
    a.warning ? "Please check this answer. The reason is shown below the choices." : "",
  ]
    .filter(Boolean)
    .join(" ");
}

const NOT_YET = "We can't record this yet.";
const NOT_SURE = {
  bold: "You're not sure.",
  text: "Look at the copy you saved when you filed. When you know, come back and select Mark as filed.",
};
const NO_NUMBER: Choice<Box15> = { value: "blank", label: 'No number, or "Applied For"' };

const sameEin = (einMasked: string) =>
  `The same EIN as in box b, ${einMasked}, with nothing after it`;
const inOrder = (ask: FilingAsk) => [...ask.states].sort();

export function questionLead(year: number, filedOn: string): string[] {
  return [
    `Nothing is recorded yet. First, we need to know what was on the ${year} W-2s you sent to Social Security (SSA).`,
    `We're asking because we had no EIN on file on ${useDates().longDate(filedOn)}, your filing date. One was added later.`,
    "Use the copy you saved when you filed, on paper or as a PDF. Don't go by a new download from this app. It may not match what you sent.",
  ];
}

// --------------------------------------------------------------------- box b

export const BOX_B_QUESTION = "Which EIN was in box b of those W-2s?";

/** `copyD`: the page can open one. */
export function boxBHelp(copyD: boolean): string[] {
  const where =
    'Box b is called "Employer identification number (EIN)". If you have the W-3, look at box e too.';
  const compare =
    "To compare all 9 digits, open a Copy D from this app. It shows the EIN on file here now, not what you sent.";
  return copyD ? [where, compare] : [where];
}

export function boxBChoices(einMasked: string): Choice<BoxB>[] {
  return [
    { value: "on_file", label: `EIN ${einMasked}, the one on file here now. All 9 digits match.` },
    { value: "none", label: 'No EIN, or "Applied For"' },
    { value: "other", label: "A different EIN" },
    { value: "unsure", label: "I'm not sure, or my W-2s don't all show the same" },
  ];
}

export function boxBGuidance(ein: BoxB | null): Guidance | null {
  if (ein !== "unsure") return null;
  return {
    bold: "We can't record this yet, and that's OK.",
    lead: "This app doesn't send anything to SSA, so what you filed doesn't change while you look.",
    items: [
      {
        bold: "You have a copy.",
        text: "The EIN is in box b of each W-2. When you know what it shows, come back and select Mark as filed.",
      },
      {
        bold: "You have no copy.",
        text: "Ask SSA (800-772-6270) if they can tell you which EIN they received.",
      },
      { bold: "Your W-2s don't all show the same.", text: "Contact support." },
    ],
  };
}

/** SSA's online filing asks for an EIN, so "none" deserves a second look. */
export function onlineWarning(
  ein: BoxB | null,
  method: { value: string; label: string },
): string | null {
  if (ein !== "none") return null;
  const look =
    "SSA asks for an EIN when W-2s are sent online, so look at your saved copy once more.";
  return method.value === "efile"
    ? `You chose E-file as the method. ${look} If it shows no EIN, or "Applied For", you can go on.`
    : `Did you send these W-2s online? ${look} The method you chose is ${method.label}. If that's not right, select Back and change it.`;
}

// -------------------------------------------------------------------- box 15

export function box15Question(state: string): string {
  return `What was in box 15 for ${stateName(state)}?`;
}

export function box15Help(year: number, state: string): string {
  const s = stateName(state);
  return `Box 15 is called "Employer's state ID number". Look at every ${year} W-2 with ${s} on it, even if it shows no ${s} tax. Your answer covers all of them.`;
}

export function box15Choices(ein: BoxB, einMasked: string): Choice<Box15>[] {
  if (ein === "unsure") return [];
  if (ein === "on_file") {
    return [
      { value: "ein", label: sameEin(einMasked) },
      NO_NUMBER,
      { value: "unsure", label: "Something else, or I'm not sure" },
    ];
  }
  return [
    {
      value: "other",
      label: "It showed a number",
      detail: "Any number: your EIN, an EIN plus extra digits, or another one.",
    },
    NO_NUMBER,
    { value: "unsure", label: "I'm not sure, or these W-2s don't all show the same" },
  ];
}

/**
 * The answers after box b changed: a box 15 answer stays while it is still a
 * choice. "Not sure" stays only between "none" and "different", where it means
 * the same. While box b is "not sure", the box 15 answers are hidden and kept.
 */
export function answerBoxB(answers: FilingAnswers, ein: BoxB, einMasked: string): FilingAnswers {
  if (ein === "unsure") return { ein, box15: answers.box15 };
  const values = box15Choices(ein, einMasked).map((c) => c.value);
  const notOnFile = (b: BoxB | null) => b === "none" || b === "other";
  const sameMeaning = answers.ein === ein || (notOnFile(answers.ein) && notOnFile(ein));
  const kept = Object.entries(answers.box15).filter(
    ([, a]) => a !== undefined && values.includes(a) && (a !== "unsure" || sameMeaning),
  );
  return { ein, box15: Object.fromEntries(kept) };
}

const CONFIG_DIGITS: Record<string, string> = {
  IL: "A number that doesn't have 9 or 12 digits, or W-2s that don't all show the same.",
  NY: "A number that isn't 9 to 12 digits, for example one that starts with TF, or W-2s that don't all show the same.",
};

/** The state number is another one than the EIN on file: Config takes it, as sent, for that year. */
function addNumberText(state: string, year: number): string {
  const s = stateName(state);
  const next = year + 1;
  const temporary =
    state === "IL"
      ? ` If it was a temporary number, ask Illinois which number to use now, and add that one too, with "Use from tax year" set to ${next}.`
      : "";
  return `Close this window. Go to Config → Company → State tax account numbers and add the ${s} number exactly as you sent it, with "Use from tax year" set to ${year}, even if that page says we're using your EIN for ${s}. If a window asks whether you've already filed, select Cancel and contact support. Otherwise, save the number, then mark the form as filed.${temporary} If the number you sent was wrong, also add the right one, with "Use from tax year" set to ${next}. Then ${GIVE_W2C} with the right number, and ${askAboutW2c(state)} ${ssaNotForNumber(state)} ${NO_W2C_FORM}`;
}

export function box15Guidance(a: {
  ein: BoxB;
  answer: Box15 | undefined;
  state: string;
  einMasked: string;
  year: number;
}): Guidance | null {
  if (a.answer !== "unsure" || a.ein === "unsure") return null;
  const s = stateName(a.state);
  if (a.ein !== "on_file") {
    const differ = {
      bold: `The W-2s with ${s} on them don't all show the same.`,
      text: "Contact support.",
    };
    return { bold: null, lead: NOT_YET, items: [NOT_SURE, differ] };
  }
  return {
    bold: null,
    lead: `${NOT_YET} What to do depends on what box 15 shows for ${s}.`,
    items: [
      {
        bold: `EIN ${a.einMasked} plus extra digits, or another number.`,
        text: addNumberText(a.state, a.year),
      },
      { bold: CONFIG_DIGITS[a.state] ?? "", text: "Contact support." },
      NOT_SURE,
    ],
  };
}

export function checkBothText(
  ein: BoxB | null,
  answer: Box15 | undefined,
  state: string,
): string | null {
  if (ein !== "none" || answer !== "other") return null;
  return `Check both boxes again. You said box b had no EIN, but box 15 for ${stateName(state)} showed a number. That can happen. If both answers are right, you can go on. If not, change the wrong one.`;
}

// ------------------------------------------------------------------- sending

/** An answer on screen can't be recorded; its guidance says what to do. */
export function notSure(answers: FilingAnswers, ask: FilingAsk): boolean {
  return answers.ein === "unsure" || ask.states.some((state) => answers.box15[state] === "unsure");
}

/** The questions on screen without an answer: "ein", then state codes. */
export function openQuestions(answers: FilingAnswers, ask: FilingAsk): string[] {
  if (answers.ein === null) return ["ein"];
  if (answers.ein === "unsure") return [];
  return inOrder(ask).filter((state) => answers.box15[state] === undefined);
}

/** The request's answers, only for the states asked; null while one is open or "not sure". */
export function sentAnswers(answers: FilingAnswers, ask: FilingAsk): SentAnswers | null {
  if (answers.ein === null || answers.ein === "unsure") return null;
  const box15: SentAnswers["box15"] = {};
  for (const state of inOrder(ask)) {
    const answer = answers.box15[state];
    if (answer === undefined || answer === "unsure") return null;
    box15[state] = answer;
  }
  return { einMasked: ask.einMasked, ein: answers.ein, box15 };
}

export function canRecord(answers: FilingAnswers, ask: FilingAsk): boolean {
  return sentAnswers(answers, ask) !== null;
}

export function openQuestionError(question: string): string {
  return `Choose an answer for ${question === "ein" ? "box b" : stateName(question)}.`;
}

/** The answers, read once more before the filing is recorded. `method`: its label. */
export function summaryRows(a: {
  filedOn: string;
  method: string;
  reference: string;
  sent: SentAnswers;
}): { label: string; value: string }[] {
  const { sent } = a;
  const boxB = {
    on_file: `EIN ${sent.einMasked}`,
    none: 'No EIN, or "Applied For"',
    other: "A different EIN. We don't record the number.",
  };
  const box15 = {
    ein: sameEin(sent.einMasked),
    blank: "No number",
    other: "A number. We don't record which one.",
  };
  const reference = a.reference.trim();
  return [
    { label: "Filing date", value: useDates().longDate(a.filedOn) },
    { label: "Method", value: a.method },
    ...(reference ? [{ label: "Reference", value: reference }] : []),
    { label: "Box b, EIN", value: boxB[sent.ein] },
    ...Object.keys(sent.box15)
      .sort()
      .flatMap((state) => {
        const answer = sent.box15[state];
        return answer ? [{ label: `Box 15, ${stateName(state)}`, value: box15[answer] }] : [];
      }),
  ];
}
