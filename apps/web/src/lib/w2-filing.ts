/**
 * Spec 24 (PAY-116) PR-4: display logic and copy for the W-2/W-3 filing page,
 * the employee W-2 card and the state tax account numbers screen. Pure — no
 * Vue, no I/O — so the server suite can test it. Final copy:
 * product-ux-designer and state-local-payroll-sme, 2026-10-04.
 */

import { stateName, W2_TWO_UP_FROM_YEAR, W2_UNRECORDED_PAY_FROM_YEAR } from "@payroll/shared";
import { useMoney } from "../composables/useMoney";
import {
  box15Text,
  fieldRow as row,
  WORKSHEET_W3_FIELDS as W3,
  type WorksheetLine,
} from "./worksheet-labels";
import { MY_W2_EMPLOYER_TEXT } from "./w2-employer-copy";
import type {
  MyW2Year,
  StateIdFurnished,
  StateIdRow,
  W2StateCheck,
  W2StateLineRow,
  WorksheetW3,
} from "./api";

const { money } = useMoney();

/**
 * The W-3 totals table. Tax years before 2026 (no box15State key) keep the
 * PAY-11 rows. From 2026: box c is the number of W-2 forms (S24-D12), plus
 * boxes 15–17.
 */
export function w3WorksheetLines(w: WorksheetW3): WorksheetLine[] {
  // PAY-251: line numbers and labels come from the shared worksheet map.
  const federal: WorksheetLine[] = [
    row(W3.box1Wages, money(w.box1Wages)),
    row(W3.box2FederalWithheld, money(w.box2FederalWithheld)),
    row(W3.box3SsWages, money(w.box3SsWages)),
    row(W3.box4SsTax, money(w.box4SsTax)),
    row(W3.box5MedicareWages, money(w.box5MedicareWages)),
    row(W3.box6MedicareTax, money(w.box6MedicareTax)),
  ];
  if (w.box15State === undefined) {
    return [row(W3.employeeCount, String(w.employeeCount)), ...federal];
  }
  return [
    row(W3.w2FormCount, String(w.w2FormCount ?? w.employeeCount)),
    ...federal,
    row(W3.box15State, box15Text(w.box15State)),
    row(W3.box16StateWages, money(w.box16StateWages)),
    row(W3.box17StateTax, money(w.box17StateTax)),
  ];
}

type RowLines = { stateLines: readonly Pick<W2StateLineRow, "state" | "stateIdSource">[] };

/** Distinct states of the rows' W-2 lines, in code-point order (localeCompare is banned). */
export function lineStates(rows: readonly RowLines[]): string[] {
  const states = new Set(rows.flatMap((r) => r.stateLines.map((l) => l.state)));
  return [...states].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** For a state whose number is blank now but shows on a W-2 already given. */
export const KEPT_W2S_STAY = "W-2s you already gave out with the number on them stay as they are.";

/**
 * Carry-over e: the state W-3 box 15 prints without an account number — every
 * W-2 line of the year has that one state, and some line of it has no ID.
 * Null otherwise (no lines, several states, or the ID is there).
 */
export function box15MissingIdState(rows: readonly RowLines[]): string | null {
  const states = lineStates(rows);
  if (states.length !== 1) return null;
  const missing = rows.some((r) => r.stateLines.some((l) => l.stateIdSource === null));
  return missing ? (states[0] ?? null) : null;
}

/**
 * Warning in the W-3 card and the Mark as filed dialog (carry-over e). `kept`:
 * a W-2 already given still shows a number for the state.
 */
export function box15MissingIdText(state: string, kept = false): string {
  const name = stateName(state);
  const stay = kept ? ` ${KEPT_W2S_STAY}` : "";
  return `Your W-2s and W-3 show ${name} in box 15 with no ${name} account number, because we don't have one on file.${stay} Some states require the number on the W-2. If ${name} gave you one, add it under Config → Company → State tax account numbers before you file. If you don't have one, ask ${name} whether you need it.`;
}

/** Some W-2 already given still shows a number for `state`, and nothing else on it changed. */
export function box15MissingKept(
  given: readonly { state: string; otherChange: boolean }[],
  state: string | null,
): boolean {
  return given.some((g) => g.state === state && !g.otherChange);
}

/** A saved (or about to be saved) state ID row: its state and first tax year. */
export type StateIdTarget = Pick<StateIdRow, "stateCode" | "fromTaxYear">;

/**
 * The first tax year of the state's next saved row after `target`, or null
 * when no later row exists (the row at `target` then covers every later year).
 */
export function nextRowYear(rows: readonly StateIdTarget[], target: StateIdTarget): number | null {
  const later = rows
    .filter((r) => r.stateCode === target.stateCode && r.fromTaxYear > target.fromTaxYear)
    .map((r) => r.fromTaxYear);
  return later.length === 0 ? null : Math.min(...later);
}

/** The furnished entries a row at `target` covers: its state, from its year up to the next row's. */
function coveredEntries(
  furnished: readonly StateIdFurnished[],
  rows: readonly StateIdTarget[],
  target: StateIdTarget,
): StateIdFurnished[] {
  const next = nextRowYear(rows, target) ?? Number.POSITIVE_INFINITY;
  return furnished.filter(
    (f) =>
      f.stateCode === target.stateCode &&
      f.taxYear >= target.fromTaxYear &&
      f.taxYear < next &&
      f.employees > 0,
  );
}

/**
 * Carry-over f: how many employees already hold a W-2 with the number a
 * change at `target` would replace (the years the row covers, up to the next
 * row's fromTaxYear).
 */
export function affectedEmployees(
  furnished: readonly StateIdFurnished[],
  rows: readonly StateIdTarget[],
  target: StateIdTarget,
): number {
  return coveredEntries(furnished, rows, target).reduce((n, f) => n + f.employees, 0);
}

/** The affected tax years, ascending ("2026", "2026 and 2027"). */
export function affectedYearsText(
  furnished: readonly StateIdFurnished[],
  rows: readonly StateIdTarget[],
  target: StateIdTarget,
): string {
  const years = [...new Set(coveredEntries(furnished, rows, target).map((f) => f.taxYear))];
  return years
    .sort((a, b) => a - b)
    .map(String)
    .join(" and ");
}

/** Header of the confirm shown before saving over a number already on W-2s. */
export const STATE_ID_CHANGE_HEADER = "Change the number on W-2s already given out?";

/** Body of that confirm (n ≥ 1). */
export function stateIdChangeText(n: number, years: string, state: string): string {
  const name = stateName(state);
  const same =
    "If you're typing the same number again, nothing changes and no one gets a corrected W-2.";
  if (n === 1) {
    return `1 employee already has their ${years} W-2 with your ${name} account number on it. If you save a different number, they get a corrected W-2: if they get their W-2 online, we email them; if they get it on paper, you'll need to print and hand them a corrected copy. ${same}`;
  }
  return `${n} employees already have their ${years} W-2 with your ${name} account number on it. If you save a different number, each of them gets a corrected W-2: employees who get their W-2 online are emailed, and you'll need to print and hand out corrected copies for the others. ${same}`;
}

/** Toast body after a save that matched the stored number (`unchanged: true`). */
export function stateIdUnchangedText(state: string): string {
  return `That's the ${stateName(state)} number we already have. Nothing changed, and no W-2s were corrected.`;
}

/** Admin, per W-2 with more than one form (carry-over d). */
export function multiW2Text(formCount: number, legalName: string): string | null {
  if (formCount <= 1) return null;
  return `${legalName} has ${formCount} W-2s because they worked in more than two states. Federal amounts are on W-2 #1 only. The other W-2s show the remaining state lines. Give all of them to the employee together. They're in the same PDF.`;
}

/** Employee W-2 card, per year with more than one form (count only, S3). */
export function myMultiW2Text(formCount: number | null, year: number): string | null {
  if (formCount === null || formCount <= 1) return null;
  return `You have ${formCount} W-2s for ${year} because you worked in more than two states. Your federal amounts are on W-2 #1. The others show your other states only. They're all in the same PDF. Keep them together for your tax return.`;
}

/** Two-up page help (S24-D4), from W2_TWO_UP_FROM_YEAR; null before. */
export function twoUpHelpText(year: number, audience: "admin" | "employee"): string | null {
  if (year < W2_TWO_UP_FROM_YEAR) return null;
  return audience === "admin"
    ? "On each W-2 page, the W-2 is the top form. The bottom form is left blank on purpose. You can cut the page along the middle or hand out the whole page."
    : "On each W-2 page, your W-2 is the top form. The bottom form is left blank on purpose, so you don't need to fill it in.";
}

/** Under a downloadable W-2 on both employee pages: more than one form, two-up pages, another box c. */
export function myW2HelpLines(
  w2: Pick<MyW2Year, "ready" | "formCount" | "year" | "employerNotKnown">,
): string[] {
  if (!w2.ready) return [];
  return [
    myMultiW2Text(w2.formCount, w2.year),
    twoUpHelpText(w2.year, "employee"),
    w2.employerNotKnown ? MY_W2_EMPLOYER_TEXT : null,
  ].filter((t): t is string => t !== null);
}

type BsoRow = {
  legalName: string;
  formCount: number;
  stateLines: readonly Pick<W2StateLineRow, "state" | "form">[];
};

/**
 * S24-D12 Business Services Online copy (Spec 24 §9 E1/E2), shown when any
 * employee has more than one W-2. E2 names the extra forms' states by
 * two-letter code (BSO entry uses codes).
 */
export function bsoMultiFormText(rows: readonly BsoRow[]): { e1: string; e2: string[] } | null {
  const multi = rows.filter((r) => r.formCount > 1);
  if (multi.length === 0) return null;
  const total = rows.reduce((n, r) => n + r.formCount, 0);
  const e1 = `Some employees get more than one W-2 this year because they worked in more than two states. When you enter W-2s in Business Services Online, enter each extra W-2 as its own W-2: same employee and employer details (boxes a–f), boxes 1–14 left blank, and the next state lines. Then the W-3 that Business Services Online makes will show ${total} W-2s, the same as ours.`;
  const e2 = multi.map((r) => {
    const forms: string[] = [];
    for (let k = 2; k <= r.formCount; k++) {
      const states = r.stateLines.filter((l) => l.form === k).map((l) => l.state);
      forms.push(`W-2 #${k}: ${states.join(", ")}`);
    }
    return `${r.legalName}: ${r.formCount} W-2s. ${forms.join(". ")}`;
  });
  return { e1, e2 };
}

const NEXT_BUSINESS_DAY =
  "by January 31, or the next business day if January 31 falls on a weekend or holiday";

/** S24-D9 checklist lines C1–C5 (state SME final strings, 2026-10-04). */
const STATE_STEPS: Readonly<Record<string, string>> = {
  CA: "California: no W-2s to send. Your wages go on the DE 9C each quarter.",
  IL: `Illinois: send your W-2s to the Illinois Department of Revenue electronically ${NEXT_BUSINESS_DAY}.`,
  MD: `Maryland: file Form MW508 with your W-2s ${NEXT_BUSINESS_DAY}. If you have 25 or more W-2s, file electronically.`,
  NC: `North Carolina: file Form NC-3 with your W-2s electronically (eNC3) ${NEXT_BUSINESS_DAY}.`,
  NY: "New York: no W-2s to send. Your wages go on the NYS-45 each quarter.",
};

/** C6: any other state with a W-2 state line. */
function otherStateStep(state: string): string {
  const name = stateName(state);
  return `${name}: check with ${name}'s tax department whether you need to send them your W-2s or a yearly withholding report, and when it's due. This app doesn't list ${name}'s steps yet.`;
}

/** "How to file" state lines: one per distinct state on the year's W-2 lines, by code. */
export function stateFilingChecklist(rows: readonly RowLines[]): string[] {
  return lineStates(rows).map((s) => STATE_STEPS[s] ?? otherStateStep(s));
}

/** "How to file" step 1 for W-2/W-3 (D-PL4). */
export const W2_DOWNLOAD_STEP =
  "Download the W-2 PDFs and the W-3 records copy on this page. An employee can have more than one W-2.";

/** Under the W-3 totals table (D-PL1): the W-3 is a records copy. */
export const W3_RECORDS_NOTE =
  "This W-3 is for your records. Don't mail it. When you file your W-2s online through Business Services Online (BSO), BSO makes the W-3 for you from the W-2s you enter. Use this copy to check that BSO's totals match ours. A paper W-3 is only sent with paper Copy A of each W-2, and this app doesn't make Copy A.";

/** The W-3 card header while any W-2 is on hold. */
export const W3_ON_HOLD_TEXT = "Your W-3 can be made once every W-2 below is ready.";

/** Round 4: the W-3 card header when only the year's state tax check holds it. */
export const W3_STATE_CHECK_HOLD_TEXT =
  "Your W-3 can be made once the state tax check below matches.";

/** The "Mark as filed" dialog lead sentence. */
export function markFiledLeadText(formType: string, formLabel: string, period: string): string {
  if (formType === "w2_w3") {
    return "File your W-2s through Business Services Online (BSO) first, then record it here.";
  }
  return `File ${formLabel} for ${period} first — by mail or e-file — then record it here.`;
}

/** One W-2 state line in the W-2 table: "IL: wages $1.00 · tax $0.10". */
export function stateLineText(line: Pick<W2StateLineRow, "state" | "box16" | "box17">): string {
  return `${line.state}: wages ${money(line.box16)} · tax ${money(line.box17)}`;
}

/** Tag next to a state line: where its box 15 number comes from (never the number). */
export function stateIdSourceTag(source: W2StateLineRow["stateIdSource"]): string | null {
  if (source === "ein_default") return "Uses your EIN";
  if (source === null) return "No state number";
  return null;
}

/** State tax check card (I3). */
export const STATE_CHECK_INTRO =
  "For each state, the tax on your W-2s should match the tax withheld on your issued pay runs. \"Marked as deposited\" is what you've marked as deposited on Tax deposits. It's shown for comparison and can be lower if a deposit isn't due yet or you haven't marked it.";

/** The card when the check can't run because some W-2 boxes are withheld. */
export const STATE_CHECK_WITHHELD =
  'The state tax check will show once the W-2s marked "Totals unreadable" or "Negative total" are fixed.';

/** One state's line on the State tax check card. */
export function stateCheckText(c: W2StateCheck): string {
  return `${stateName(c.state)}: W-2s ${money(c.box17)} · issued pay runs ${money(c.runWithholding)} · marked as deposited ${money(c.deposited)}`;
}

// ---------------------------------------------------------------------------
// PAY-208 / PAY-210 — online-W-2 terms and the review-page lines
// ---------------------------------------------------------------------------

/**
 * PAY-210 (S18): the W-2/W-3 review page line, from
 * W2_UNRECORDED_PAY_FROM_YEAR — always shown, not tied to data. No support
 * promise (OD7). Null for earlier years.
 */
export function unrecordedPayText(year: number): string | null {
  if (year < W2_UNRECORDED_PAY_FROM_YEAR) return null;
  return `This app doesn't record overtime pay, tips, or employer contributions to a Trump account for an employee or an employee's dependent. If you paid any of these in ${year} outside this app, they must be reported on the W-2, and this app can't add them. Get help from a tax professional before you give out your ${year} W-2s.`;
}

/**
 * How a paper W-2 is printed. "as_filed" (PAY-317): the year is filed, so each
 * employee has the button that fits; "wait": as_filed, and the whole year is on hold.
 */
export type PaperPrint = "packet" | "as_filed" | "wait";

/** S8: employees on earlier online-W-2 terms (paper for `year` until they agree again). */
export function reconsentBannerText(
  n: number,
  year: number,
  print: PaperPrint = "packet",
): string | null {
  if (n <= 0) return null;
  const who = n === 1 ? "1 employee needs" : `${n} employees need`;
  const paper = {
    packet: ` Until they do, give them a paper ${year} W-2 with "Print packet".`,
    as_filed: ` Until they do, give them a paper ${year} W-2 with the print button next to their name: "Print W-2 as filed" or "Print packet". If there is none, follow the text there.`,
    wait: "",
  }[print];
  return `${who} to agree to the new online-W-2 terms.${paper} They'll see a prompt on their Payslips page.`;
}

/** 26 CFR 31.6051-1(j)(5)(ii): consented notices of `year` that did not arrive. */
export function undeliveredNoticesText(names: readonly string[], year: number): string | null {
  if (names.length === 0) return null;
  const who = names.length === 1 ? "1 employee" : `${names.length} employees`;
  return `${who} didn't get the email that their ${year} W-2 is ready: ${names.join(", ")}. Give them a paper copy within 30 days.`;
}

/** PAY-317: the same once the year is filed. */
export function contactMissingText(print: PaperPrint): string {
  if (print === "packet") return W2_CONTACT_MISSING_ADMIN_TEXT;
  const paper =
    print === "wait"
      ? ""
      : ' Until then, every employee gets a paper W-2: use "Print W-2 as filed" or "Print packet", whichever shows next to their name. If neither shows, follow the text there.';
  return `Online W-2s are off until you add a W-2 contact.${paper} Add it under Config → Company → W-2 contact.`;
}

/** The window "Recompute worksheet" of a filed W-2/W-3 from 2026: the first paragraph is its heading. */
export function recomputeW2Warning(year: number): { heading: string; texts: string[] } {
  return {
    heading: "Only save this if every W-2 here is the same as the one you filed.",
    texts: [
      `If saving changes an employee's amounts, state boxes or EIN in our record, or removes an employee from it, we stop giving out ${year} W-2s for them. We won't post one online, and you can't print a new one here. If their details were changed, saving the old ones again doesn't undo this.`,
      "This window shows totals, not each employee. Before you save, select Cancel and compare each employee's W-2 with the one you filed: select Download Copy D in the W-2 list. Also check that nobody you filed a W-2 for is missing from the list.",
      "Was a W-2 you filed wrong? Don't fix it here. In most cases the employee needs a Form W-2c (a corrected W-2), and SSA needs it too. This app doesn't make that form. If you're not sure, contact support.",
      "Is an employee you filed a W-2 for missing from our record? Saving can add them, and that doesn't stop their W-2. If they were in our record before, or you're not sure about anything, select Cancel and contact support.",
    ],
  };
}

const ONLY_IF_AS_FILED = "Only save this if every recomputed figure matches the return you filed.";
const RETURN_STAYS = "Changing this record does not change the return you filed.";

/** The same window where no W-2 is held back for it: the other forms, and the W-2/W-3 of earlier years. */
export function recomputeText(formType: string): string {
  const mistake =
    formType === "w2_w3"
      ? "If a W-2 you filed has a mistake, don't fix it here. In most cases, you correct it with Social Security (SSA) on Forms W-2c and W-3c."
      : "If the return you filed has a mistake, correct it with the IRS (for Form 941, that is Form 941-X).";
  return `${ONLY_IF_AS_FILED} ${mistake} ${RETURN_STAYS}`;
}

/** Under the W-2 list. */
export function paperDeliveryText(print: PaperPrint): string {
  return print === "packet"
    ? "Print the packet (Copies B/C/2 + instructions) for employees on paper delivery; employees who get W-2s online download their own."
    : "For employees on paper delivery, use the button next to their name: Print W-2 as filed, or Print packet (Copies B, C and 2, and instructions). If there's no print button, follow the text there. Employees who get W-2s online download their own once it's been sent or given to them.";
}

/** S12: no W-2 contact — online W-2s are off (A6). */
export const W2_CONTACT_MISSING_ADMIN_TEXT =
  'Online W-2s are off until you add a W-2 contact. Until then, every employee gets a paper W-2: use "Print packet" for each one. Add it under Config → Company → W-2 contact.';

/** S9: the Delivery tag for a row whose agreement is on earlier terms. */
export const RECONSENT_TAG = "paper — needs to agree again";

/**
 * One online-W-2 terms bullet split for display: the lead phrase before the
 * first ": " (shown bold), the rest, and — for the "How to withdraw"
 * bullet — the contact details line after the line break (shown with
 * tel:/mailto: links). A bullet without a lead (the SME sentence) has lead "".
 */
export function disclosureParts(text: string): { lead: string; body: string; details: string } {
  const [first, ...more] = text.split("\n");
  const head = first ?? "";
  const at = head.indexOf(": ");
  const lead = at > 0 && at < 40 ? head.slice(0, at + 1) : "";
  const body = lead ? head.slice(at + 2) : head;
  return { lead, body, details: more.join(" ").trim() };
}
