/**
 * PAY-304: every string and condition of the window that asks about W-2s
 * already given out when the business name, the address or the EIN changes, and
 * of the messages after that save. The EIN alone keeps its own window and texts
 * (ein-copy.ts); its pieces are used here too. Pure: no Vue, no I/O. Counts and
 * years only, never a name, an address or an EIN.
 */

import { joinLabels } from "@payroll/shared";
import type {
  CompanyAsk,
  CompanyProfile,
  EmployerChangeInput,
  EmployerQuestion,
  EmployerReason,
} from "./api";
import {
  addressDiffers,
  type CompanyPayload,
  EIN_STATUSES,
  EIN_UNSURE_TEXT,
  type EinChoice,
  einDialogContent,
  type EinFailure,
  einFailure,
  type EinPart,
  type EinState,
  type EinToast,
  einSaveToasts,
  FEDERAL_FOLLOW_UP,
  filedQuestion,
  filedYearsToast,
  type Given,
  givenOf,
  isGivenYear,
  nameDiffers,
  ONLINE_MANY,
  paperCopiesText,
  printCopies,
  printIfNeeded,
  SAVE_AND_CORRECT,
  SENT_WITHOUT_EIN,
  SOME_MAY_NEED_ONE,
  STATE_DEFAULTS,
  STATE_FOLLOW_UP,
} from "./ein-copy";
import { TELL_IRS_MOVED, TELL_IRS_RENAMED, TELL_STATES } from "./w2-employer-copy";

type EmployerPart = "name" | "address";
export type ProfilePart = EmployerPart | "ein";
const EMPLOYER_PARTS = ["name", "address"] as const;

/** What the server asks before it saves; `revision` null: only about the EIN. */
export type CompanyQuestions = Omit<CompanyAsk, "revision"> & {
  revision: number | null;
  w2sGiven: EinState["w2sGiven"];
};

export interface CompanyAnswers {
  name?: EmployerReason | "not_sure";
  address?: EmployerReason | "not_sure";
  ein?: EinChoice;
}

interface Choice {
  value: string;
  label: string;
  help?: string;
}

export interface QuestionSection {
  id: ProfilePart;
  /** null: the title of the window is the question. */
  heading: string | null;
  intro: string[];
  /** Empty: nothing to choose, it counts as answered. */
  choices: Choice[];
  /** What to do when this answer can't be saved. */
  guidance: string[];
}

export interface CompanyDialogContent {
  title: string;
  sections: QuestionSection[];
  /** The results, once every question has an answer. */
  parts: EinPart[];
  hint: string | null;
  primary: { action: "save" | "keep"; label: string; warn: boolean } | null;
  cancel: boolean;
  /** For screen readers, after an answer. `shown`: what to do next is below the choices. */
  status: "shown" | { text: string } | null;
}

// ---------------------------------------------------------------- the 409

function isQuestion(value: unknown): value is EmployerQuestion | null {
  if (value === null) return true;
  const q = value as Partial<EmployerQuestion> | undefined;
  if (q?.was !== "readable" && q?.was !== "missing") return false;
  return (
    Array.isArray(q.years) &&
    q.years.every(
      (y) =>
        Number.isInteger(y?.taxYear) &&
        Number.isInteger(y.employees) &&
        Number.isInteger(y.notKnown) &&
        typeof y.stateLines === "boolean",
    )
  );
}

function isAsk(value: unknown): value is CompanyAsk {
  const ask = value as Partial<CompanyAsk> | null | undefined;
  if (!Number.isInteger(ask?.revision)) return false;
  if (!isQuestion(ask?.name) || !isQuestion(ask.address)) return false;
  return ask.ein === null || EIN_STATUSES.includes(ask.ein?.status);
}

/** The questions of a 409 `company_reasons_needed`; null for anything else. */
export function companyRefusal(err: {
  status: number;
  code: string;
  body?: Record<string, unknown> | undefined;
}): CompanyQuestions | null {
  if (err.status !== 409 || err.code !== "company_reasons_needed") return null;
  const ask = err.body?.["ask"];
  const w2sGiven = err.body?.["w2sGiven"];
  if (!isAsk(ask) || !Array.isArray(w2sGiven) || !w2sGiven.every(isGivenYear)) return null;
  const { revision, ein, name, address } = ask;
  return { revision, ein, name, address, w2sGiven };
}

/** The question of a 409 `ein_reason_required`, in the same form. */
export function einQuestions(state: EinState | null): CompanyQuestions | null {
  if (state === null) return null;
  const { einStatus: status, w2sGiven } = state;
  return { revision: null, ein: { status }, name: null, address: null, w2sGiven };
}

export const isEinOnly = (q: CompanyQuestions): boolean =>
  q.ein !== null && q.name === null && q.address === null;

/** The profile changed meanwhile and there is nothing left to ask. */
export const nothingToAsk = (q: CompanyQuestions): boolean =>
  q.ein === null && q.name === null && q.address === null;

// ------------------------------------------------------------- the answers

const sum = (q: EmployerQuestion | null, key: "employees" | "notKnown"): number =>
  (q?.years ?? []).reduce((n, y) => n + y[key], 0);

/** What the answers mean, once every question has one. */
interface Outcome {
  /** Called wrong; a missing address counts too. */
  wrong: EmployerPart[];
  /** Answered "It was right when I gave them out". */
  right: EmployerPart[];
  /** Of `wrong`: at least one W-2 is known to show it. */
  knownWrong: EmployerPart[];
  /** A wrong part, and W-2s that nobody can tell about. */
  toCheck: boolean;
  /** Corrected W-2s are made. */
  fix: boolean;
}

function outcomeOf(q: CompanyQuestions, answers: CompanyAnswers): Outcome {
  const missing = (p: EmployerPart) => q[p]?.was === "missing";
  const asked = EMPLOYER_PARTS.filter((p) => q[p] !== null);
  const wrong = asked.filter((p) => missing(p) || answers[p] === "wrong");
  const knownWrong = wrong.filter((p) => sum(q[p], "employees") > 0);
  return {
    wrong,
    right: asked.filter((p) => !missing(p) && answers[p] === "changed"),
    knownWrong,
    toCheck: wrong.some((p) => sum(q[p], "notKnown") > 0),
    fix: q.ein !== null || knownWrong.length > 0,
  };
}

const needsChoice = (q: CompanyQuestions, part: ProfilePart): boolean =>
  part === "ein" ? q.ein?.status === "readable" : q[part]?.was === "readable";

const PARTS = ["name", "address", "ein"] as const;

/** The changes that can't be saved with these answers. */
export function cannotSave(q: CompanyQuestions, answers: CompanyAnswers): ProfilePart[] {
  return PARTS.filter(
    (p) => needsChoice(q, p) && (answers[p] === "not_sure" || answers[p] === "new_ein"),
  );
}

/** The reasons to send with the save; none when only the EIN was asked about. */
export function employerReasons(
  q: CompanyQuestions,
  answers: CompanyAnswers,
): { employerChange?: EmployerChangeInput } {
  if (q.revision === null) return {};
  const { wrong, right } = outcomeOf(q, answers);
  const change: EmployerChangeInput = { revision: q.revision };
  for (const p of wrong) change[p] = "wrong";
  for (const p of right) change[p] = "changed";
  return { employerChange: change };
}

// --------------------------------------------------------------- the window

const NOT_SURE = "I'm not sure";
const WRONG = "It was wrong on the W-2s";
const RIGHT = "It was right when I gave them out";
const SOME_OF_EACH =
  "If it was right for some employees and wrong for others, contact support before you save.";

const EMPLOYER_TEXTS = {
  name: {
    question: "Was the old business name wrong on the W-2s, or did it change later?",
    shows: "with the old business name",
    cannotTell: "which business name is",
    wrongHelp: "For example, a typo, or your trade name without your legal name.",
    rightHelp: "For example, the name changed later, or you're only changing how it's written.",
    notSure: `Nothing has been saved. Look at the letter the IRS sent when you got your EIN, or at your business registration papers. If you're a sole proprietor, your legal name is your own name, not your trade name. If the old name here was your legal name when you gave out the W-2s, choose "${RIGHT}". If not, choose "${WRONG}". If the papers don't agree, ask a tax professional.`,
  },
  address: {
    question: "Was the old address wrong on the W-2s, or did it change later?",
    shows: "with the old address",
    cannotTell: "which address is",
    wrongHelp: "For example, a typo, or you'd already moved.",
    rightHelp:
      'For example, you moved later, or you\'re only changing how it\'s written, like "St" to "Street".',
    notSure: `Nothing has been saved. Think back to the day you gave out the W-2s. If the old address was your business address then, choose "${RIGHT}". If it never was, or you'd already moved, choose "${WRONG}".`,
  },
} as const;

const people = (n: number) => (n === 1 ? "1 employee" : `${n} employees`);

/** How many employees have such a W-2, and for how many nobody can tell; per open year. */
function countSentences(part: EmployerPart, { was, years }: EmployerQuestion): string[] {
  const { shows, cannotTell } = EMPLOYER_TEXTS[part];
  const what = was === "missing" ? "with no business address" : shows;
  return years.flatMap(({ taxYear, employees, notKnown }) => [
    ...(employees > 0
      ? [`By our records, you gave ${people(employees)} a ${taxYear} W-2 ${what}.`]
      : []),
    ...(notKnown > 0
      ? [`For ${people(notKnown)}, we can't tell ${cannotTell} on their ${taxYear} W-2.`]
      : []),
  ]);
}

function employerSection(
  part: EmployerPart,
  question: EmployerQuestion,
  answer: CompanyAnswers[EmployerPart],
): QuestionSection {
  const texts = EMPLOYER_TEXTS[part];
  const intro = countSentences(part, question);
  if (question.was === "missing") {
    const heading = "Add your address to W-2s already given out?";
    return { id: part, heading, intro, choices: [], guidance: [] };
  }
  return {
    id: part,
    heading: texts.question,
    intro,
    choices: [
      { value: "wrong", label: WRONG, help: texts.wrongHelp },
      { value: "changed", label: RIGHT, help: texts.rightHelp },
      { value: "not_sure", label: NOT_SURE },
    ],
    guidance: answer === "not_sure" ? [texts.notSure, SOME_OF_EACH] : [],
  };
}

const einStateOf = ({ ein, w2sGiven }: CompanyQuestions): EinState => ({
  einStatus: ein?.status ?? "readable",
  w2sGiven,
});

const textsOf = (parts: EinPart[]): string[] =>
  parts.flatMap((p) => (p.kind === "text" ? [p.text] : []));

/** The EIN question next to another one: its own texts, without the results. */
function einSection(q: CompanyQuestions, choice: EinChoice | undefined): QuestionSection {
  const { title, choices, parts } = einDialogContent(einStateOf(q), choice ?? null);
  const section = { id: "ein" as const, heading: title, choices };
  if (choices.length === 0) {
    const box = parts.findIndex((p) => p.kind === "warn");
    return { ...section, intro: textsOf(parts.slice(0, box)), guidance: [] };
  }
  return { ...section, intro: [], guidance: choice === "typed_wrong" ? [] : textsOf(parts) };
}

/** "Did you already file…?": the EIN question has its own. */
function filedBox(q: CompanyQuestions, given: Given): EinPart[] {
  if (q.ein === null) return [filedQuestion(given, null)];
  return einDialogContent(einStateOf(q), "typed_wrong").parts.filter((p) => p.kind === "warn");
}

function correctedText(q: CompanyQuestions, knownWrong: EmployerPart[]): string {
  if (q.ein?.status === "unreadable") {
    return `${SOME_MAY_NEED_ONE} If so, we make one, marked CORRECTED. ${ONLINE_MANY}`;
  }
  const noAddress = q.address?.was === "missing" && knownWrong.includes("address");
  let who = `everyone who was given one with the wrong ${knownWrong.join(" or ")}`;
  if (q.ein !== null) who = "everyone whose W-2 needs one";
  else if (noAddress && knownWrong.includes("name")) {
    who = "everyone who was given one with the wrong name or without your address";
  } else if (noAddress) who = "everyone who was given one without your address";
  return `We make a corrected W-2, marked CORRECTED, for ${who}. ${ONLINE_MANY}`;
}

const CHECK_BY_HAND =
  "Where we can't tell what a W-2 shows, we don't correct it automatically just because the name or address was wrong. After you save, look at the employee's copy. If it's wrong, print their W-2, write CORRECTED on Copies B, C and 2 if it isn't printed there, and give it to them. The W-2 list marks these W-2s \"Check business name and address\". If you already printed a paper Copy A (the SSA's copy) with the wrong details, check the VOID box at the top of it. Don't send it, unless a correct W-2 is on the same page. Then send the whole page.";

const when = (condition: boolean, ...items: string[]): string[] => (condition ? items : []);

function whenYouSave(q: CompanyQuestions, o: Outcome, { filedYears }: Given): string[] {
  const asksEin = q.ein !== null;
  const onlyRight = o.wrong.length === 0;
  const parts = joinLabels(o.right);
  const nextToRight = o.right.length > 0;
  return [
    ...when(o.fix, correctedText(q, o.knownWrong)),
    ...when(nextToRight && o.fix, `Corrected W-2s also show your new ${parts}.`),
    ...when(
      nextToRight && !asksEin && o.knownWrong.length > 0,
      "Other W-2s you already gave out stay as they are.",
    ),
    ...when(
      onlyRight && !asksEin,
      "W-2s you already gave out stay as they are. Nobody gets a corrected W-2 for this change.",
    ),
    ...when(
      onlyRight,
      `New W-2s, and the W-3 for years you haven't marked as filed, show the new ${parts}.`,
    ),
    ...when(o.toCheck, CHECK_BY_HAND),
    ...when(asksEin && q.ein?.status !== "missing", STATE_DEFAULTS),
    ...when(
      filedYears !== "" && (o.fix || o.wrong.length > 0),
      `Your ${filedYears} W-2s are marked as filed, so this doesn't change or correct them.`,
    ),
  ];
}

/** `certain`: some corrected copy is made for sure. */
const waitToFile = ({ one }: Given, certain: boolean): string =>
  `${certain ? `Wait until ${one ? "the employee has the" : "everyone has their"} corrected copy` : "If anyone needs a corrected copy, wait until they have it"} before you mark the W-2s as filed in this app. After that, we don't send any more corrected copies. Your SSA due date stays the same.`;

/** Whom to tell about a move or a new name; one item. */
function whomToTell(q: CompanyQuestions, { wrong, right }: Outcome): string[] {
  const calledWrong = wrong.some((p) => q[p]?.was === "readable");
  const texts = [
    ...when(right.includes("address"), TELL_IRS_MOVED),
    ...when(right.includes("name"), TELL_IRS_RENAMED),
    ...when(right.length > 0 || calledWrong, TELL_STATES),
  ];
  return when(texts.length > 0, texts.join(" "));
}

function whatToDo(q: CompanyQuestions, o: Outcome, given: Given): string[] {
  const stateLines = o.wrong.some((p) => q[p]?.years.some((y) => y.stateLines));
  const certain = o.fix && !maybeNoFix(q, o);
  return [
    ...when(o.fix, certain ? printCopies(given) : printIfNeeded(given)),
    ...when(o.fix || o.toCheck, waitToFile(given, certain)),
    ...when(
      stateLines,
      "If you've already sent these W-2s to a state, ask that state whether it wants a correction.",
    ),
    ...when(
      o.right.includes("name"),
      `When you file your ${given.openYears} W-2s with SSA, use the business name on the Forms 941 (quarterly payroll tax returns) you sent to the IRS for the same year. Check your own copies: the Forms 941 and the W-3 in this app show the name on file now. If the ones you sent show more than one name, ask a tax professional.`,
    ),
    ...whomToTell(q, o),
    ...when(q.ein?.status === "missing", SENT_WITHOUT_EIN),
    ...when(q.ein !== null && q.ein.status !== "missing", STATE_FOLLOW_UP, FEDERAL_FOLLOW_UP),
  ];
}

/** The EIN can't be read, and nothing else needs a correction: there may be none to make. */
const maybeNoFix = (q: CompanyQuestions, { knownWrong }: Outcome): boolean =>
  q.ein?.status === "unreadable" && knownWrong.length === 0;

function results(
  q: CompanyQuestions,
  answers: CompanyAnswers,
): Pick<CompanyDialogContent, "parts" | "primary"> {
  const given = givenOf(q);
  const o = outcomeOf(q, answers);
  const boxed = q.ein !== null || o.wrong.length > 0;
  const corrects = o.fix && !maybeNoFix(q, o);
  return {
    parts: [
      ...(boxed ? filedBox(q, given) : []),
      { kind: "list", heading: "When you save", items: whenYouSave(q, o, given) },
      { kind: "list", heading: "What you need to do", items: whatToDo(q, o, given) },
    ],
    primary: corrects
      ? { ...SAVE_AND_CORRECT, warn: true }
      : { action: "save", label: "Save company profile", warn: false },
  };
}

function einOnlyContent(q: CompanyQuestions, choice: EinChoice | undefined): CompanyDialogContent {
  const { title, intro, choices, parts, primary, cancel } = einDialogContent(
    einStateOf(q),
    choice ?? null,
  );
  return {
    title,
    sections: [
      { id: "ein", heading: null, intro: intro === null ? [] : [intro], choices, guidance: [] },
    ],
    parts,
    hint: null,
    primary: primary && { ...primary, warn: primary.action === "save" },
    cancel,
    status: choice ? "shown" : null,
  };
}

export function companyDialogContent(
  q: CompanyQuestions,
  answers: CompanyAnswers,
): CompanyDialogContent {
  if (isEinOnly(q)) return einOnlyContent(q, answers.ein);
  const window = {
    title: "Before we save: W-2s you already gave out",
    sections: [
      ...(q.name ? [employerSection("name", q.name, answers.name)] : []),
      ...(q.address ? [employerSection("address", q.address, answers.address)] : []),
      ...(q.ein ? [einSection(q, answers.ein)] : []),
    ],
    parts: [],
    hint: null,
    cancel: true,
  };
  if (cannotSave(q, answers).length > 0) {
    return {
      ...window,
      primary: { action: "keep", label: "Keep what's on file", warn: false },
      cancel: false,
      status: { text: "This can't be saved yet. What to do is shown below the choices." },
    };
  }
  const answered = PARTS.filter((p) => needsChoice(q, p) && answers[p] !== undefined);
  if (PARTS.some((p) => needsChoice(q, p) && answers[p] === undefined)) {
    return {
      ...window,
      hint: "Answer each question to see what happens next.",
      primary: null,
      status: answered.length > 0 ? { text: "Answer the next question." } : null,
    };
  }
  return { ...window, ...results(q, answers), status: answered.length > 0 ? "shown" : null };
}

// ------------------------------------------------------- errors and notes

/** The page can't compare EINs, or the profile could not be read again. */
export const COMPANY_UNSURE_TEXT =
  "We can't tell whether your changes were saved. Reload this page, open the Company tab, and check your company profile before you try again.";

/** Under the Save button: the server's text for `company_address_incomplete`. */
export const ADDRESS_INCOMPLETE_TEXT =
  "Nothing was saved. You've already given out W-2s, so your business address can't be left incomplete. Fill in address line 1, city, state, ZIP and country, then save again.";

/** As einFailure; the EIN is not the only thing to check after an unclear answer. */
export function companyFailure(
  q: CompanyQuestions,
  status: number | null,
  code: string | null,
  unsure = false,
): EinFailure | null {
  const failure = einFailure(status, code, unsure);
  return failure?.text === EIN_UNSURE_TEXT && !isEinOnly(q)
    ? { ...failure, text: COMPANY_UNSURE_TEXT }
    : failure;
}

export interface DialogClosed {
  /** `changed`: the profile changed meanwhile and nothing is left to ask. */
  closedWith: "cancel" | "keep" | "changed";
  /** A save got no clear answer, so it may have gone through. */
  unsure: boolean;
  /** Keep: the changes to take out of the form. */
  drop: ProfilePart[];
  einOnly: boolean;
}

/**
 * Under the Save button after the window closed without saving. `onFile`: the
 * profile read again since, null when that failed.
 */
export function companyNotSavedText(
  { closedWith, unsure, drop }: DialogClosed,
  typed: CompanyPayload,
  onFile: Pick<CompanyProfile, "legalName" | "address"> | null,
): string {
  const differs = (without: ProfilePart[]) =>
    onFile === null ||
    (!without.includes("name") && nameDiffers(typed, onFile)) ||
    (!without.includes("address") && addressDiffers(typed, onFile));
  if (closedWith === "changed") {
    // An earlier try whose answer was lost may have gone through: compare first.
    if (onFile === null || typed.ein !== undefined) return COMPANY_UNSURE_TEXT;
    if (!differs([])) {
      return "Your company profile is saved. The name and address on file are the ones you typed.";
    }
    return unsure
      ? COMPANY_UNSURE_TEXT
      : "Nothing was saved. The company profile changed while the window was open. Check what you typed, then select Save company profile again.";
  }
  if (unsure) return COMPANY_UNSURE_TEXT;
  if (closedWith === "cancel") return "Nothing was saved. Everything you typed is still here.";
  const otherEdits = differs(drop) || (typed.ein !== undefined && !drop.includes("ein"));
  return otherEdits
    ? "Nothing was saved. We took out the changes that can't be saved yet. Your other changes are still here. To save them, select Save company profile."
    : "Nothing was saved. The form shows what's on file.";
}

// ----------------------------------------------------------- after a save

const PUT_BACK = `Put the old name or address back and save. If we ask about that, choose "${RIGHT}". Then make your change again and choose the right answer.`;
const WRONG_BY_MISTAKE = `Chose "${WRONG}" by mistake? Fix it now, before corrected W-2s go out overnight. ${PUT_BACK} If corrected W-2s have already gone out, contact support.`;
const WRONG_ANSWER = `Chose the wrong answer? You can fix it until you mark the W-2s as filed. ${PUT_BACK}`;

const SOME_OTHERS =
  'Some other W-2s may need one too, but we can\'t tell. Look for "Check business name and address" in the same list, and check them before you mark the W-2s as filed.';

/** The Tax filings list opens on the current calendar year. */
function toCheckText({ open, openYears }: Given): string {
  const rows =
    open.length > 1
      ? `Open Tax filings. For each of ${openYears}, set the year and select the W-2/W-3 row.`
      : `Open Tax filings, set the year to ${openYears}, and select the W-2/W-3 row.`;
  return `Some W-2s need a check. ${rows} Look for "Check business name and address". Do this before you mark the W-2s as filed.`;
}

function filedText(filedYears: string, several: boolean): string {
  const rows = several
    ? `. For each of ${filedYears}, set the year and select the W-2/W-3 row`
    : `, set the year to ${filedYears}, and select the W-2/W-3 row`;
  return `Your ${filedYears} W-2s are marked as filed, so this didn't change or correct them. If the old name or address was wrong or missing on them, open Tax filings${rows} to see what to do.`;
}

export interface AskedInWindow {
  questions: CompanyQuestions;
  answers: CompanyAnswers;
}

/** Corrected W-2s are made, or may be. */
function correctedTexts({ questions: q, answers }: AskedInWindow, o: Outcome, after: Given) {
  // With a readable or missing EIN, every W-2 given out is corrected anyway.
  const others = o.toCheck && (q.ein === null || q.ein.status === "unreadable");
  let who = "We make a corrected W-2 for everyone whose W-2 needs one.";
  if (maybeNoFix(q, o)) who = SOME_MAY_NEED_ONE;
  else if (others) {
    who = "We make a corrected W-2 for everyone we know was given one with the wrong details.";
  }
  const calledWrong = answers.name === "wrong" || answers.address === "wrong";
  return [
    who,
    ONLINE_MANY,
    ...paperCopiesText(after),
    ...when(others && after.open.length > 0, SOME_OTHERS),
    ...when(calledWrong, WRONG_BY_MISTAKE),
  ];
}

function windowToast(asked: AskedInWindow, after: Given): EinToast {
  const o = outcomeOf(asked.questions, asked.answers);
  const check = o.toCheck && after.open.length > 0;
  const { name, address } = asked.answers;
  const texts = o.fix
    ? correctedTexts(asked, o, after)
    : [
        check ? toCheckText(after) : "W-2s you already gave out stay as they are.",
        // A missing address isn't asked about, so there is no answer to correct.
        ...when(name !== undefined || address !== undefined, WRONG_ANSWER),
      ];
  return { type: "stickyInfo", summary: "Company profile saved", detail: texts.join(" ") };
}

/** What to say after a 200; `asked` null: saved without the window. Two messages at most. */
export function companySaveToasts(save: {
  before: EinState;
  after: EinState;
  einTyped: boolean;
  einChanged: boolean;
  employerChanged: { name: boolean; address: boolean } | undefined;
  asked: AskedInWindow | null;
}): EinToast[] {
  const { asked, before, after, employerChanged } = save;
  const given = givenOf(after);
  const { filedYears } = given;
  const summary = `Your ${filedYears} W-2s`;
  const einDetail = filedYears === "" ? null : filedYearsToast(before.einStatus, filedYears);
  const withWindow = asked !== null && !isEinOnly(asked.questions);
  const toasts = withWindow
    ? [windowToast(asked, given)]
    : einSaveToasts({ ...save, fromDialog: asked !== null });
  if (withWindow && asked.questions.ein !== null && einDetail !== null) {
    toasts.push({ type: "stickyInfo", summary, detail: einDetail });
  }

  const right = withWindow && outcomeOf(asked.questions, asked.answers).right.length > 0;
  const changed = employerChanged?.name || employerChanged?.address;
  if (!changed || filedYears === "" || right) return toasts;
  const detail = filedText(filedYears, after.w2sGiven.filter((g) => g.filed).length > 1);
  if (!toasts.some((t) => t.detail === einDetail)) {
    return [...toasts, { type: "stickyInfo", summary, detail }];
  }
  return toasts.map((t) =>
    t.detail === einDetail ? { ...t, detail: `${einDetail} ${detail}` } : t,
  );
}

/** Above the fields of "Company profile". */
export const COMPANY_PROFILE_HELP =
  "This business name and address go on your W-2s. If you change them after you've given out W-2s, we may ask you about it before we save.";
