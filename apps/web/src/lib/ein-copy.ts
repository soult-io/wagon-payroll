/**
 * PAY-299 part 2: every string and condition of the company EIN field, the
 * "Why are you changing your EIN?" dialog and the messages after a save. When
 * the name or address is asked about too, company-change-copy.ts uses its parts.
 * Pure: no Vue, no I/O. Counts and years only; the masked EIN appears in the
 * help under the field and nowhere else.
 */

import { joinLabels } from "@payroll/shared";
import type { Address, CompanyProfile, EinChangeReason, EinStatus, W2sGivenYear } from "./api";

export type EinState = Pick<CompanyProfile, "einStatus" | "w2sGiven">;
export type EinChoice = "typed_wrong" | "new_ein" | "not_sure";

export interface CompanyPayload {
  legalName: string;
  address: Address;
  ein?: string;
}

export type EinPart =
  | { kind: "text"; text: string }
  | { kind: "warn"; text: string }
  | { kind: "list"; heading: string; items: string[] };

export interface EinDialogContent {
  title: string;
  /** null when the EIN is missing or unreadable: `parts` holds the counts then. */
  intro: string | null;
  choices: { value: EinChoice; label: string }[];
  parts: EinPart[];
  primary: { action: "save" | "keep"; label: string } | null;
  cancel: boolean;
}

/** The W-2s given out, as the copy needs them. */
export interface Given {
  open: W2sGivenYear[];
  openYears: string;
  filedYears: string;
  /** Exactly one open year with one employee. */
  one: boolean;
}

export function givenOf(state: Pick<EinState, "w2sGiven">): Given {
  const sorted = [...state.w2sGiven].sort((a, b) => a.taxYear - b.taxYear);
  const years = (entries: W2sGivenYear[]) => joinLabels(entries.map((e) => String(e.taxYear)));
  const open = sorted.filter((g) => !g.filed && g.employees > 0);
  return {
    open,
    openYears: years(open),
    filedYears: years(sorted.filter((g) => g.filed)),
    one: open.length === 1 && open[0]?.employees === 1,
  };
}

const text = (t: string): EinPart => ({ kind: "text", text: t });

// ------------------------------------------------------------ help (field)

const NEW_EIN_ENTER =
  "If your business got a new EIN, talk to a tax professional before you enter it here. W-2s for wages paid under the old EIN usually keep it.";

/** The two paragraphs under the EIN field. */
export function einHelp(status: EinStatus, einMasked: string | null): [string, string] {
  if (status === "missing") {
    return [
      "No EIN saved yet. It's the 9-digit number the IRS gave your business. We store it encrypted.",
      NEW_EIN_ENTER,
    ];
  }
  if (status === "unreadable") {
    return [
      "We can't read the EIN we have on file, so please type it again. We store it encrypted.",
      NEW_EIN_ENTER,
    ];
  }
  return [
    `Current EIN: ${einMasked}. Leave this blank to keep it. We store it encrypted.`,
    "Change this only to fix a wrong number. If your business got a new EIN, talk to a tax professional before you change it here. W-2s for wages paid under the old EIN usually keep it.",
  ];
}

// ------------------------------------------------------------------ dialog

const ONLINE_ONE =
  "If they get their W-2 online, they usually have the corrected one by the next morning, and we email them.";
export const ONLINE_MANY =
  "Employees who get their W-2 online usually have the corrected one by the next morning, and we email them.";
export const SOME_MAY_NEED_ONE = "Some employees may need a corrected W-2.";
export const SENT_WITHOUT_EIN =
  "If you already sent W-2s to a state without an EIN, ask that state how to correct them.";
const CORRECT_ALL = "We make a corrected W-2 for everyone whose W-2 shows a different EIN.";
const NO_PAPER_MAIL = "We don't mail paper W-2s.";
const SSA_DATE = "Your SSA due date stays the same.";

const OLD_EIN_WAGES =
  "Use the EIN your business had when it paid these wages. If you've gotten a new EIN since then, don't enter the new one here yet.";

export const STATE_DEFAULTS =
  "If you left your New York or Illinois account number blank, we use your EIN there. Corrected W-2s will show the EIN you just typed there too. A state number you typed in yourself stays as it is.";

export const STATE_FOLLOW_UP =
  "If you typed in a state number that includes the wrong EIN, change it under State tax account numbers right after you save. If you sent W-2s, payroll tax returns or unemployment reports to a state with the wrong EIN, ask the state agency you sent them to how to correct them.";

export const FEDERAL_FOLLOW_UP =
  'If you filed Forms 941 (your quarterly payroll tax returns) or other federal tax forms with a wrong EIN, ask the IRS or a tax professional how to fix them. If a Form 941 for the same year has a wrong EIN, also enter that EIN in box h of your Form W-3, "Other EIN used this year".';

/** "3 employees already have their 2026 W-2", one sentence per open year. */
function countSentences(given: Given, ending = ""): string {
  return given.open
    .map(({ employees, taxYear }) => {
      const who =
        employees === 1 ? "1 employee already has" : `${employees} employees already have`;
      return `${who} their ${taxYear} W-2${ending}.`;
    })
    .join(" ");
}

/** "Did you already file…?": once SSA has the W-2s, this app's corrected copies are the wrong form. */
export function filedQuestion(
  { open, openYears }: Given,
  /** What can be wrong about the EIN; null: the EIN isn't asked about. */
  problem: string | null = "under a wrong EIN",
): EinPart {
  const several = open.length > 1;
  const which = several ? `any of your ${openYears}` : `your ${openYears}`;
  const mark = several ? "those years" : "them";
  const whose = several ? "Those" : "Your";
  const unable = several ? "a year" : "them";
  return {
    kind: "warn",
    text: `Did you already file ${which} W-2s with Social Security (SSA)${problem === null ? "" : ` ${problem}`}? If so, select Cancel and mark ${mark} as filed first. ${whose} employees need Form W-2c, not the corrected W-2s this app makes. If you can't mark ${unable} as filed, or if SSA got the right ${problem === null ? "name and address" : "EIN"}, contact support before you save.`,
  };
}

function filedYearsNote({ filedYears }: Given): string[] {
  if (!filedYears) return [];
  return [
    `Your ${filedYears} W-2s are marked as filed, so this doesn't correct them. After you save, we'll tell you what to do if their EIN is wrong too.`,
  ];
}

export const printCopies = ({ one }: Given): string =>
  one
    ? `If the employee gets their W-2 on paper, print the corrected copy and give or mail it to them. ${NO_PAPER_MAIL}`
    : `Print the corrected copies for employees who get their W-2 on paper, and give or mail them. ${NO_PAPER_MAIL}`;

/** When nobody can say yet whether a corrected copy is needed. */
export const printIfNeeded = ({ one }: Given): string =>
  `If ${one ? "the employee" : "anyone"} needs a corrected copy on paper, print it and give or mail it to them. ${NO_PAPER_MAIL}`;

const waitToFile = ({ one }: Given): string =>
  `Wait until ${one ? "the employee has the" : "everyone has their"} corrected copy before you mark the W-2s as filed in this app. ${SSA_DATE}`;

function typedWrongParts(given: Given): EinPart[] {
  return [
    filedQuestion(given),
    {
      kind: "list",
      heading: "When you save",
      items: [
        given.one
          ? `If the employee's W-2 shows a different EIN, we make a corrected one. ${ONLINE_ONE}`
          : `${CORRECT_ALL} ${ONLINE_MANY}`,
        STATE_DEFAULTS,
        ...filedYearsNote(given),
      ],
    },
    {
      kind: "list",
      heading: "What you need to do",
      items: [printCopies(given), waitToFile(given), STATE_FOLLOW_UP, FEDERAL_FOLLOW_UP],
    },
  ];
}

const NEW_EIN_PARTS: EinPart[] = [
  "Don't change it here yet. W-2s for wages you paid under your old EIN usually keep the old EIN, so a new EIN isn't a reason to correct the ones you gave out.",
  "This app puts one EIN on all of a year's W-2s. If you paid wages under both EINs in the same year, talk to a tax professional before you give out more W-2s or file more tax forms.",
  "Before you change the EIN here, finish and file the forms for what you paid under the old EIN: W-2s, Forms 941 and 940, and any Forms 1099-NEC. Save a copy of each. If you print Forms 941, 940 or 1099-NEC again after the change, they'll show the new EIN. Mark the W-2s as filed so they keep the old EIN.",
].map(text);

const NOT_SURE_PARTS: EinPart[] = [
  "Nothing has changed. Look for the letter the IRS sent when you got your EIN. If you can't find it, call the IRS and ask for Letter 147C, which confirms your EIN.",
  'If the number you just typed is the only EIN the IRS has given your business, come back and choose "The old number was typed wrong". If you have letters with two different EINs, talk to a tax professional first.',
].map(text);

export const SAVE_AND_CORRECT = { action: "save", label: "Save and correct W-2s" } as const;
const KEEP = { action: "keep", label: "Keep the current EIN" } as const;

type FollowUp = Pick<EinDialogContent, "parts" | "primary" | "cancel">;

function followUp(given: Given, choice: EinChoice | null): FollowUp {
  switch (choice) {
    case "typed_wrong":
      return { parts: typedWrongParts(given), primary: SAVE_AND_CORRECT, cancel: true };
    case "new_ein":
      return { parts: NEW_EIN_PARTS, primary: KEEP, cancel: false };
    case "not_sure":
      return { parts: NOT_SURE_PARTS, primary: KEEP, cancel: false };
    default:
      return { parts: [], primary: null, cancel: true };
  }
}

function missingParts(given: Given): EinPart[] {
  return [
    text(countSentences(given, " with the EIN left blank")),
    text(OLD_EIN_WAGES),
    filedQuestion(given, "with no EIN or a wrong one"),
    text(
      given.one
        ? `If you save, we make a corrected W-2 for the employee. ${ONLINE_ONE}`
        : `If you save, we make a corrected W-2 for each of these employees. ${ONLINE_MANY}`,
    ),
    ...filedYearsNote(given).map(text),
    text(printCopies(given)),
    text(waitToFile(given)),
    text(SENT_WITHOUT_EIN),
  ];
}

function unreadableParts(given: Given): EinPart[] {
  return [
    text("We can't read the EIN we have on file, so we can't tell if this is the same number."),
    text(countSentences(given)),
    text(OLD_EIN_WAGES),
    filedQuestion(given),
    text(
      given.one
        ? `If you save, the employee may need a corrected W-2. ${ONLINE_ONE}`
        : `If you save, these employees may need a corrected W-2. ${ONLINE_MANY}`,
    ),
    text(STATE_DEFAULTS),
    ...filedYearsNote(given).map(text),
    text(printIfNeeded(given)),
    text(
      `Check the W-2 list the next day. If anyone needs a corrected copy, wait until they have it before you mark the W-2s as filed in this app. ${SSA_DATE}`,
    ),
    text(STATE_FOLLOW_UP),
    text(FEDERAL_FOLLOW_UP),
  ];
}

export function einDialogContent(state: EinState, choice: EinChoice | null): EinDialogContent {
  const given = givenOf(state);
  if (state.einStatus === "missing") {
    return {
      title: "Add your EIN to W-2s already given out?",
      intro: null,
      choices: [],
      parts: missingParts(given),
      primary: SAVE_AND_CORRECT,
      cancel: true,
    };
  }
  if (state.einStatus === "unreadable") {
    return {
      title: "Save this EIN?",
      intro: null,
      choices: [],
      parts: unreadableParts(given),
      primary: { action: "save", label: "Save EIN" },
      cancel: true,
    };
  }
  return {
    title: "Why are you changing your EIN?",
    intro: countSentences(given),
    choices: [
      { value: "typed_wrong", label: "The old number was typed wrong" },
      { value: "new_ein", label: "We got a new EIN, or the business changed" },
      { value: "not_sure", label: "I'm not sure" },
    ],
    ...followUp(given, choice),
  };
}

export function einReason(status: EinStatus): EinChangeReason {
  return status === "readable" ? "typed_wrong" : "not_on_file";
}

// ------------------------------------------------------------------ errors

export const EIN_STATUSES: readonly unknown[] = ["readable", "missing", "unreadable"];

export function isGivenYear(value: unknown): value is W2sGivenYear {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    Number.isInteger(v["taxYear"]) &&
    Number.isInteger(v["employees"]) &&
    typeof v["filed"] === "boolean"
  );
}

/** The 409 body; null when the error is anything else or the body is not as expected. */
export function einRefusal(err: {
  status: number;
  code: string;
  body?: Record<string, unknown> | undefined;
}): EinState | null {
  if (err.status !== 409 || err.code !== "ein_reason_required") return null;
  const status = err.body?.["einStatus"];
  const given = err.body?.["w2sGiven"];
  if (!EIN_STATUSES.includes(status) || !Array.isArray(given) || !given.every(isGivenYear)) {
    return null;
  }
  return { einStatus: status as EinStatus, w2sGiven: given };
}

export interface EinFailure {
  kind: "changed" | "retry" | "stop";
  text: string;
}

/**
 * `status` null: no answer arrived. `unsure`: an earlier try got no answer, so
 * a refusal now doesn't mean that nothing was saved. null: a 401, which goes to
 * the login page (lib/api.ts).
 */
export function einFailure(
  status: number | null,
  code: string | null,
  unsure = false,
): EinFailure | null {
  if (status === 401) return null;
  if (status === null || status >= 500) {
    return {
      kind: "retry",
      text: "We can't tell whether that was saved. Check your connection and try again. Trying again is safe.",
    };
  }
  if (status === 409 && (code === "ein_reason_required" || code === "company_reasons_needed")) {
    return {
      kind: "changed",
      text: "Nothing was saved. Something changed while this window was open. Read this again, then choose what to do.",
    };
  }
  if (unsure) return { kind: "stop", text: EIN_UNSURE_TEXT };
  return {
    kind: "stop",
    text:
      status === 400
        ? "Nothing was saved. Close this window, check the company profile, and try again."
        : "Nothing was saved. Close this window and try again. If this keeps happening, contact support.",
  };
}

export const EIN_UNSURE_TEXT =
  "We can't tell whether your changes were saved. Check the current EIN under the EIN field before you try again.";

/** The same, when the profile could not be read again either. */
export const EIN_UNSURE_RELOAD_TEXT =
  "We can't tell whether your changes were saved. Reload this page, open the Company tab, then check the current EIN under the EIN field before you try again.";

// ------------------------------------------------------- after a save or not

export interface EinToast {
  type: "success" | "info" | "stickyInfo";
  summary: string;
  detail?: string;
}

const W2C_SETS =
  "two sets of Forms W-2c and W-3c, and each employee needs copies of their Forms W-2c. This app doesn't make those forms. See the IRS instructions for Forms W-2 and W-3, or ask a tax professional.";
const toState = (problem: string) =>
  `If you also sent W-2s, payroll tax returns or unemployment reports to a state with ${problem}, ask the state agency you sent them to how to correct them.`;

/** What to do about W-2s filed with a wrong EIN; also used by filed-ein-copy.ts. */
export const WRONG_EIN_AT_SSA = `You'll need ${W2C_SETS}`;
export const WRONG_EIN_AT_STATE = toState("the wrong EIN");
export const WRONG_EIN_AT_IRS =
  "If your Forms 941 also had the wrong EIN, ask the IRS or a tax professional how to fix them.";

export function filedYearsToast(before: EinStatus, years: string): string {
  const lead = `Your ${years} W-2s are marked as filed, so this didn't correct them.`;
  return before === "missing"
    ? `${lead} If you filed them with no EIN or a wrong one, ask SSA (800-772-6270) or a tax professional how to correct them. This app doesn't make the forms for that. ${toState("no EIN or a wrong one")}`
    : `${lead} If you filed them with a wrong EIN, you'll need ${W2C_SETS} ${WRONG_EIN_AT_STATE} ${WRONG_EIN_AT_IRS} If your business got a new EIN, that alone isn't a reason to correct them.`;
}

/** Where to see who needs a paper copy; nothing when no year is open any more. */
export function paperCopiesText({ open, openYears }: Given): string[] {
  if (!openYears) return [];
  // The Tax filings list opens on the current calendar year.
  const rows =
    open.length > 1
      ? `. For each of ${openYears}, set the year and select the W-2/W-3 row`
      : `, set the year to ${openYears}, and select the W-2/W-3 row`;
  return [
    `To see who needs a paper copy, open Tax filings${rows}. Wait until everyone has their corrected copy before you mark the W-2s as filed.`,
  ];
}

function correctionsToast(before: EinStatus, given: Given): EinToast {
  const who = before === "unreadable" ? SOME_MAY_NEED_ONE : CORRECT_ALL;
  const detail = [who, ONLINE_MANY, ...paperCopiesText(given)].join(" ");
  return { type: "stickyInfo", summary: "EIN saved", detail };
}

/**
 * What to say after a 200. A save from the dialog always counts as a changed
 * EIN: the dialog opens only for a different number, so `einChanged: false`
 * there means an earlier try, whose answer was lost, did go through.
 */
export function einSaveToasts(save: {
  before: EinState;
  after: EinState;
  einTyped: boolean;
  einChanged: boolean;
  fromDialog: boolean;
}): EinToast[] {
  const saved = "Company profile saved";
  if (!save.einTyped) return [{ type: "success", summary: saved }];
  const status = save.before.einStatus;
  const given = givenOf(save.after);
  const filedDetail = given.filedYears ? filedYearsToast(status, given.filedYears) : null;

  if (save.fromDialog) {
    const toasts = [correctionsToast(status, given)];
    if (filedDetail) {
      toasts.push({
        type: "stickyInfo",
        summary: `Your ${given.filedYears} W-2s`,
        detail: filedDetail,
      });
    }
    return toasts;
  }
  if (!save.einChanged && status === "readable") {
    return [
      {
        type: "info",
        summary: saved,
        detail: "That's the EIN we already have. No W-2s were corrected.",
      },
    ];
  }
  if (save.einChanged && filedDetail) {
    return [{ type: "stickyInfo", summary: "EIN saved", detail: filedDetail }];
  }
  return [{ type: "success", summary: saved, detail: "Your EIN is saved." }];
}

const ADDRESS_LINES = ["line1", "line2", "city", "state", "zip"] as const;

type OnFile = Pick<CompanyProfile, "legalName" | "address">;

export const nameDiffers = (payload: CompanyPayload, saved: OnFile): boolean =>
  payload.legalName !== saved.legalName.trim();

export function addressDiffers(payload: CompanyPayload, { address }: OnFile): boolean {
  if (ADDRESS_LINES.some((k) => (payload.address[k] ?? "") !== (address?.[k] ?? "").trim())) {
    return true;
  }
  // With no address saved, the form fills in a country by itself.
  return address !== null && payload.address.country !== address.country.trim().toUpperCase();
}

/** Whether the name or address in the form differs from the saved profile. */
export function hasOtherEdits(payload: CompanyPayload, saved: OnFile): boolean {
  return nameDiffers(payload, saved) || addressDiffers(payload, saved);
}

/** Under the Save button after the dialog closed without saving. */
export function einNotSavedText(closedWith: "cancel" | "keep", otherEdits: boolean): string {
  if (closedWith === "keep") {
    return otherEdits
      ? "Your EIN hasn't changed. Your other changes aren't saved yet. To save them, select Save company profile."
      : "Your EIN hasn't changed.";
  }
  return otherEdits
    ? "Nothing was saved. Everything you typed is still here. To save only your other changes, clear the EIN field and select Save company profile."
    : "Nothing was saved. The EIN you typed is still in the EIN field.";
}
