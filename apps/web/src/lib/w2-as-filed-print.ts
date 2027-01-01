/**
 * PAY-317: the "Print W-2 as filed" window. The details the owner compares with
 * the W-2 they filed, the questions about it, what each answer leads to, and
 * the steps after the print. Pure: no Vue, no I/O. Numbers come masked from the
 * server.
 */

import {
  type AsFiledAddress,
  type AsFiledDetails,
  type AsFiledRefusal,
  asFiledRefusalText,
  blankNumberState,
  type DuePhase,
  fileByText,
  isAsFiledRefusal,
  longIsoDate,
  MARK_OWN_COPIES,
  stateName,
} from "@payroll/shared";
import { useMoney } from "../composables/useMoney";
import { ApiError } from "./api";
import { type Piece, pieces } from "./filed-ein-copy";

const { money } = useMoney();

/** Whose W-2, and when it is due. */
export interface PrintContext {
  name: string;
  year: number;
  /** ISO date. */
  dueDate: string;
  phase: DuePhase;
  /** The owner's own copies can be recorded instead; "corrected": they need the mark. */
  own?: "plain" | "corrected" | undefined;
}

export const printTitle = ({ name, year }: PrintContext): string =>
  `Print ${name}'s ${year} W-2 as filed`;
export const compareLead = (name: string): string =>
  `Get the W-2 you filed for ${name}: your own copy, not a new download from this app. Compare it with the details below. We'll use these details for the employee copies (B, C and 2).`;
export const correctedText = (name: string): string =>
  `This print will say CORRECTED. ${name} got a W-2 from this app before you filed, and it may have shown different details. This one replaces it.`;
export const CONFIRM_LABEL = "Confirm and make the PDF";
export const CONFIRM_BUSY_LABEL = "Making the PDF…";
export const CHOOSE_ANSWER_TEXT = "Choose an answer.";

// ------------------------------------------------------------------ the details

export interface DetailRow {
  label: string;
  /** One entry per line. */
  lines: (string | Piece[])[];
}

function addressLines(a: AsFiledAddress): string[] {
  const lines = [a.line1, a.line2 ?? "", `${a.city}, ${a.state} ${a.zip}`];
  return [...lines, a.country === "US" ? "" : a.country].filter((line) => line.trim() !== "");
}

const employerLines = ({ employer }: AsFiledDetails): string[] => [
  employer.name,
  ...(employer.address ? addressLines(employer.address) : []),
];

const NO_ADDRESS =
  "No address on file, so this print won't show one. Close this window and add their address first, above all if you'll mail it.";

function stateLine(line: AsFiledDetails["stateLines"][number], formCount: number): Piece[] {
  const form = formCount > 1 ? `W-2 #${line.form}: ` : "";
  const amounts = `, wages ${money(line.box16)}, tax ${money(line.box17)}`;
  const start = `${form}${stateName(line.state)}: `;
  return line.numberMasked === null
    ? [`${start}no number${amounts}`]
    : [`${start}number `, ...pieces(line.numberMasked), amounts];
}

const isEmployerAsked = (d: AsFiledDetails): boolean => d.ask.includes("employer_same");

/** What will print, in the order of the window. */
export function detailRows(d: AsFiledDetails): DetailRow[] {
  const { boxes, stateLines, formCount } = d;
  return [
    { label: "Employee", lines: [d.legalName] },
    { label: "Social Security number", lines: [pieces(d.ssnMasked)] },
    { label: "Your EIN", lines: [pieces(d.einMasked)] },
    ...(isEmployerAsked(d)
      ? []
      : [{ label: "Business name and address", lines: employerLines(d) }]),
    { label: "Box 1, wages, tips, other compensation", lines: [money(boxes.box1Wages)] },
    { label: "Box 2, federal income tax withheld", lines: [money(boxes.box2FederalWithheld)] },
    { label: "Box 3, Social Security wages", lines: [money(boxes.box3SsWages)] },
    { label: "Box 4, Social Security tax withheld", lines: [money(boxes.box4SsTax)] },
    { label: "Box 5, Medicare wages and tips", lines: [money(boxes.box5MedicareWages)] },
    { label: "Box 6, Medicare tax withheld", lines: [money(boxes.box6MedicareTax)] },
    {
      label: "Boxes 15 to 17",
      lines:
        stateLines.length === 0 ? ["No state"] : stateLines.map((l) => stateLine(l, formCount)),
    },
    {
      label: "Employee's address (the one on file now)",
      lines: d.employeeAddress ? addressLines(d.employeeAddress) : [NO_ADDRESS],
    },
  ];
}

// ------------------------------------------------------------------ the questions

export type Answer = "yes" | "no" | "unsure";
export type Answers = Readonly<Record<string, Answer | undefined>>;

export interface PrintQuestion {
  id: string;
  /** Said before the question. */
  before: string | null;
  title: string;
  /** What exactly is asked about. */
  list: string[];
  /** Lines to compare, one below the other. */
  shown: string[];
  help: string | null;
  choices: { value: Answer; label: string }[];
  /** What an answer leads to; no entry: nothing to say. */
  guidance: Partial<Record<Answer, string>>;
  /** The codes that "yes" confirms. */
  codes: string[];
}

const UNSURE = { value: "unsure", label: "I'm not sure" } as const;
const FIGURES = new Set(["same_figures", "state_lines_same", "no_other_state"]);
const OTHER_BOXES = new Set(["nothing_in_7_to_14", "nothing_in_18_to_20"]);
const FIND_IT =
  "Nothing was printed. Find the W-2 you filed, compare it with the details here, then come back.";
const itWouldDiffer = (name: string): string =>
  `We can't print this copy, because it would be different from the W-2 you filed. Give ${name} copies B, C and 2 of the W-2 you filed instead.`;

function figuresQuestion(d: AsFiledDetails, name: string): PrintQuestion {
  const states = d.ask.includes("state_lines_same")
    ? ["Every state line is the same: state, number, wages and tax.", "No other state is listed."]
    : ["No state is listed."];
  return {
    id: "figures",
    before: null,
    title: "Does the W-2 you filed show the same?",
    list: [
      "The name, the last 4 digits of the Social Security number and EIN, and the amounts in boxes 1 to 6 are the same.",
      ...states,
    ],
    shown: [],
    help: null,
    choices: [
      { value: "yes", label: "Yes, all of it is the same" },
      { value: "no", label: "No, something is different" },
      UNSURE,
    ],
    guidance: { no: itWouldDiffer(name), unsure: FIND_IT },
    codes: d.ask.filter((code) => FIGURES.has(code)),
  };
}

function otherBoxesQuestion(d: AsFiledDetails, name: string): PrintQuestion {
  return {
    id: "other-boxes",
    before: "This app doesn't record boxes 7 to 14 or 18 to 20, so they'll be empty on this print.",
    title:
      "Were boxes 7 to 14 and boxes 18 to 20 empty on the W-2 you filed, with nothing checked in box 13?",
    list: [],
    shown: [],
    help: d.stateLines.some((l) => l.state === "MD")
      ? "For Maryland, local tax goes in box 17, so it's normal that boxes 18 to 20 are empty."
      : null,
    choices: [
      { value: "yes", label: "Yes, they were empty" },
      { value: "no", label: "No, something was filled in or checked" },
      UNSURE,
    ],
    guidance: { no: itWouldDiffer(name), unsure: FIND_IT },
    codes: d.ask.filter((code) => OTHER_BOXES.has(code)),
  };
}

function blankNumberQuestionOf(d: AsFiledDetails, code: string, name: string): PrintQuestion[] {
  const state = blankNumberState(code);
  if (state === null) return [];
  const s = stateName(state);
  const hadTax = d.stateLines.some((l) => l.state === state && Number(l.box17) > 0);
  const blank = `This copy will show no ${s} number, like the W-2 you filed.`;
  return [
    {
      id: state,
      before: null,
      title: `Our record has no ${s} account number in box 15 for ${name}. Look at the W-2 you filed, not a new download. Was box 15 empty there too?`,
      list: [],
      shown: [],
      help: `If you also sent this W-2 to ${s}, check that copy too. If either one had a number, choose "No".`,
      choices: [
        { value: "yes", label: 'Yes, there was no number (or it said "Applied for")' },
        { value: "no", label: "No, it had a number" },
        UNSURE,
      ],
      guidance: {
        yes: hadTax
          ? `${blank} Some states require the number on the employee's copy. Once you have it, give ${name} a Form W-2c (a corrected W-2) and ask ${s} whether it wants one too. If the number is the only change, don't send the W-2c to SSA. This app doesn't make Form W-2c.`
          : `${blank} If you have a ${s} withholding account, ask ${s} whether the number should be added.`,
        no: `We can't print this copy. The W-2 you filed had a ${s} number, and we don't have it on record. Give ${name} copies B, C and 2 of the W-2 you filed instead.`,
        unsure: `Nothing was printed. Find the W-2 you filed and check box 15 for ${s}, then come back.`,
      },
      codes: [code],
    },
  ];
}

function employerQuestion(d: AsFiledDetails, { name, year }: PrintContext): PrintQuestion {
  const wrong = `We can't print this copy, because the business name or address on it could be wrong. Give ${name} copies B, C and 2 of the W-2 you filed instead.`;
  return {
    id: "employer",
    before: null,
    title: "Is this the business name and address on the W-2 you filed?",
    list: [],
    shown: employerLines(d),
    help: `We're not sure which one was on it. Compare every line with the W-2 you filed. If you can't, use your own copy of a Form 941 or 944 you sent to the IRS for ${year}. Don't use a new download from this app: it shows the name and address on file now.`,
    choices: [
      { value: "yes", label: "Yes, it's the same" },
      { value: "no", label: "No, it's different" },
      UNSURE,
    ],
    guidance: { no: wrong, unsure: wrong },
    codes: ["employer_same"],
  };
}

/** null: the server asks something this page has no question for, so the page is out of date. */
export function printQuestions(d: AsFiledDetails, c: PrintContext): PrintQuestion[] | null {
  const questions = [
    figuresQuestion(d, c.name),
    otherBoxesQuestion(d, c.name),
    ...d.ask.flatMap((code) => blankNumberQuestionOf(d, code, c.name)),
    ...(isEmployerAsked(d) ? [employerQuestion(d, c)] : []),
  ];
  const covered = new Set(questions.flatMap((q) => q.codes));
  return d.ask.every((code) => covered.has(code)) ? questions : null;
}

export const openPrintQuestions = (questions: readonly PrintQuestion[], answers: Answers) =>
  questions.filter((q) => answers[q.id] === undefined).map((q) => q.id);

/** Any "no" or "not sure": this W-2 can't be printed from here. */
export const cantConfirm = (questions: readonly PrintQuestion[], answers: Answers): boolean =>
  questions.some((q) => answers[q.id] === "no" || answers[q.id] === "unsure");

/** How to record the owner's own copies. */
function recordOwnTexts(own: PrintContext["own"]): string[] {
  if (own === undefined) return [];
  return [
    ...(own === "corrected"
      ? ["Write CORRECTED on your own copies before you give or mail them."]
      : []),
    `Once you've given or mailed your own copies, close this window and select ${MARK_OWN_COPIES}.`,
  ];
}

/** Recording other copies, where to find the W-2 that was filed, and more time while it can be asked for. */
export function findFiledTexts({ name, dueDate, phase, own }: PrintContext): string[] {
  return [
    ...recordOwnTexts(own),
    "Can't find the W-2 you filed? If you made it in W-2 Online on Social Security's website (Business Services Online), look there for the PDF of your report. SSA keeps it only for a limited time. Still nothing? Contact support.",
    ...(phase === "late"
      ? []
      : [
          `If you can't give ${name} their W-2 by ${longIsoDate(dueDate)}, you can ask the IRS for more time with Form 15397. Send it by that date. Approval isn't automatic.`,
        ]),
  ];
}

// ------------------------------------------------------------------ after the print

export const readyTitle = (name: string): string => `${name}'s W-2 is ready to print`;
export const READY_LEAD =
  "We haven't recorded it as given yet. You do that after you've handed it over or mailed it.";
export function readySteps({ name, dueDate, phase }: PrintContext): string[] {
  return [
    "Open the PDF and print every page.",
    "Compare the full Social Security number, EIN and state numbers with the W-2 you filed. If one is different, don't give it out. Contact support.",
    `Give it to ${name} or mail it ${fileByText(phase, dueDate)}.`,
    "Come back to this page and select Mark given on paper.",
  ];
}
export const READY_NOTES = [
  "You can open this PDF until the end of today. After that, select Print W-2 as filed again.",
  "If the PDF doesn't open, wait a minute, then select Open the PDF again.",
];

// ------------------------------------------------------------------ refusals and errors

export const CANT_PRINT_TITLE = "We can't print this W-2 as filed";
export const OUT_OF_DATE_TEXT = "This page is out of date. Reload it, then try again.";

/**
 * "refused": the window shows only this. "outdated": the same, with the window's
 * own title. "retry": the answers stay, and the owner can try again.
 */
export interface PrintFailure {
  kind: "refused" | "outdated" | "retry";
  texts: string[];
}

/** The refusal in a 409, or null. */
export function refusalOf(
  err: unknown,
): { code: AsFiledRefusal | "form_not_available"; state: string | undefined } | null {
  if (!(err instanceof ApiError) || err.status !== 409 || !isAsFiledRefusal(err.code)) return null;
  const state = err.body?.["state"];
  return { code: err.code, state: typeof state === "string" ? state : undefined };
}

/** `loading`: the details didn't load; else the print failed. */
export function printFailure(err: unknown, loading: boolean, c: PrintContext): PrintFailure {
  const refusal = refusalOf(err);
  if (refusal) {
    const { code, state } = refusal;
    const { reason, next, ownCopies } = asFiledRefusalText(code, { ...c, state });
    return { kind: "refused", texts: [reason, next, ...(ownCopies ? findFiledTexts(c) : [])] };
  }
  const status = err instanceof ApiError ? err.status : 0;
  if (status === 429) {
    return {
      kind: "retry",
      texts: ["You've made many PDFs in a short time. Wait a minute, then try again."],
    };
  }
  if (loading) {
    return {
      kind: "retry",
      texts: [
        "We couldn't load the details we recorded as filed. Check your connection and try again.",
      ],
    };
  }
  if (status === 400) return { kind: "outdated", texts: [OUT_OF_DATE_TEXT] };
  return {
    kind: "retry",
    texts: [
      "We couldn't make the PDF. Nothing is recorded as given. Check your connection and try again.",
    ],
  };
}
