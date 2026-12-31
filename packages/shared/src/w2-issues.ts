/**
 * What a W-2 check result says to the owner (PAY-162, Spec 24). One source for
 * the filing page and the W-2 hold warning email (PAY-222). Text is built
 * from the fixed code, the employee's name, the year, the state and the date
 * only: never from a server message, never with an amount.
 */

import { usesEin } from "./state-ids.js";
import { stateName } from "./states.js";
import { longIsoDate } from "./w2-access.js";

export type W2IssueCode =
  | "internal_mismatch"
  | "negative_amount"
  | "box4_over_max"
  | "box4_without_box3"
  | "box6_without_box5"
  | "box4_off_rate"
  | "box6_off_rate"
  // Spec 24 (PAY-116): state lines (boxes 15–17).
  | "legacy_state_runs"
  | "missing_state_id"
  | "reconciliation_mismatch"
  | "local_boxes_pending"
  | "missing_state_id_zero_tax"
  | "legacy_runs_without_state"
  | "local_tax_md"
  | "local_tax_ny"
  | "exempt_reciprocity"
  | "ny_all_wages"
  | "period_spans_move"
  // Spec 24 (PAY-116) PR-3 (blocks): the box 15 state ID does not decrypt
  // (state), the company EIN does not decrypt, the box 15 state ID does not
  // fit the form even at 6 pt (state).
  | "state_id_unreadable"
  | "ein_unreadable"
  | "state_id_too_long"
  // Spec 24 (PAY-116) PR-4 (blocks): the employee's SSN or box f address
  // does not decrypt (no state).
  | "ssn_unreadable"
  | "address_unreadable"
  // PAY-316 (block): the saved copy of the W-2 they were given, which stays
  // their W-2, can't be read (no state). It holds that employee's W-2 only.
  | "given_copy_unreadable"
  // PAY-222 part 2 (warn): the owner sent the W-2s without this state's
  // account number, so box 15 shows the state with the number blank (state).
  | "state_id_released";

/**
 * The W-2's boxes are withheld (totals unreadable or negative). The year's
 * state tax check is skipped then, so its other W-2s are unproven too.
 */
export function hidesW2Totals(code: W2IssueCode): boolean {
  return code === "internal_mismatch" || code === "negative_amount";
}

/** What an issue sentence may name: the employee and the tax year. */
export interface W2IssueContext {
  /** The W-2 row's legal name (year-level issues: none). */
  legalName: string;
  year: number;
  /** The year's W-2/W-3 is marked filed: a state number can't be added any more. */
  filed?: boolean;
  /** The employee's given W-2 shows the state's number, blank now, and stays as it is. */
  kept?: boolean;
}

interface TextParts {
  employee: string;
  year: number;
  state: string;
  /** The state uses the company EIN as its number (Illinois, New York). */
  usesEin: boolean;
  date: string;
  filed: boolean;
  kept: boolean;
}

/** A filed year refuses a state number, so its sentences never ask for one. */
function filedStateIdText(p: TextParts): string {
  return `There's a problem with the ${p.state} account number for ${p.employee}'s ${p.year} W-2. This year is marked as filed, so contact support.`;
}

/** The number is blank now, but the W-2 they were given shows it and stays in force. */
function keptGivenW2Text(p: TextParts): string {
  return `${p.employee} already has a ${p.year} W-2 with the ${p.state} number on it, and that W-2 stays as it is. If you print it again, it still shows the number. Your own copy (Copy D) leaves it blank.`;
}

/**
 * Sentences per code. Spec 24 (PAY-116) PR-4: final copy (product-ux-designer
 * and state-local-payroll-sme, 2026-10-04). Settings are named by the labels
 * the owner sees: Config → Company → "Company profile" / "State tax account
 * numbers". No amounts and no tax advice in any string; a hold says when it
 * clears.
 */
const ISSUE_TEXT: Record<W2IssueCode, (p: TextParts) => string> = {
  internal_mismatch: () =>
    "We couldn't read this employee's payroll totals for the year, so their W-2 is on hold. This is a problem in the app, not something you entered. Contact support, and don't fill in or hand out this W-2 by hand.",
  negative_amount: () =>
    "One of this employee's W-2 totals for the year comes out below zero, and a W-2 can't show a negative number. Their W-2 is on hold. Contact support to find and fix the payroll entry that caused it.",
  box4_over_max: () =>
    "More Social Security tax was withheld from this employee than the yearly limit allows. Their W-2 is on hold so it doesn't go out wrong. Contact support to fix it before you hand out this W-2.",
  box4_without_box3: () =>
    "Social Security tax was withheld from this employee, but their W-2 shows no wages for the year. Their W-2 is on hold. Contact support to fix it.",
  box6_without_box5: () =>
    "Medicare tax was withheld from this employee, but their W-2 shows no wages for the year. Their W-2 is on hold. Contact support to fix it.",
  box4_off_rate: () =>
    "The Social Security tax withheld this year doesn't line up with this employee's wages. The gap is more than rounding would explain. This W-2 isn't on hold and shows what was actually withheld. If you don't know why, contact support before you file the W-3.",
  box6_off_rate: () =>
    "The Medicare tax withheld this year doesn't line up with this employee's wages. The gap is more than rounding would explain. This W-2 isn't on hold and shows what was actually withheld. If you don't know why, contact support before you file the W-3.",
  missing_state_id: (p) =>
    p.filed
      ? filedStateIdText(p)
      : `Add your ${p.state} account number. ${p.employee}'s W-2 shows ${p.state} tax withheld, so it needs your ${p.state} employer account number, and we don't have it yet. Add it under Config → Company → State tax account numbers. This hold clears once it's saved.`,
  legacy_state_runs: (p) =>
    `Some of ${p.employee}'s ${p.year} pay runs were made before the app kept track of work states, and they include state tax. We can't tell which state that tax belongs to, and we won't guess. Contact support to finish this W-2.`,
  reconciliation_mismatch: (p) => {
    const s = p.state || "state";
    return `The ${s} tax on your W-2s doesn't match the ${s} tax on your issued pay runs. Don't send these forms yet. Contact support.`;
  },
  local_boxes_pending: (p) =>
    `${p.employee}'s ${p.year} pay runs include local tax, and the app can't put local tax on a W-2 yet, so this W-2 is on hold. Don't fill in or hand out this W-2 by hand. Contact support.`,
  missing_state_id_zero_tax: (p) =>
    p.kept
      ? keptGivenW2Text(p)
      : `${p.employee} earned wages in ${p.state} with no ${p.state} tax withheld, so this W-2 can go out without a ${p.state} account number. It will show the ${p.state} wages with the number left blank.${p.filed ? "" : ` If ${p.state} gave you an account number, add it under Config → Company → State tax account numbers.`}`,
  legacy_runs_without_state: (p) =>
    `Some of ${p.employee}'s ${p.year} pay runs have no work state. They had no state tax withheld, so they are not on any state line. If ${p.employee} worked in a state with income tax during those pay periods, check the state lines before you hand out this W-2.`,
  local_tax_md: (p) =>
    `Maryland expects box 17 to include more than state tax: county tax for people who live in Maryland, and a special nonresident tax for people who live in another state and have Maryland tax withheld. This app didn't withhold either one in ${p.year}, so ${p.employee}'s box 17 shows state tax only. If either applies to ${p.employee} for ${p.year}, check what you need to report.`,
  local_tax_ny: (p) =>
    `New York City and Yonkers have their own income tax. This app didn't withhold it in ${p.year}, so boxes 18–20 (local tax) are blank. If ${p.employee} lived in New York City or Yonkers, or worked in Yonkers, in ${p.year}, check what you need to report.`,
  exempt_reciprocity: (p) =>
    `${p.employee} is marked exempt from ${p.state} tax. If that's because they live in a neighboring state, their home state may need its own line on this W-2. This app doesn't add that line yet.`,
  ny_all_wages: (p) =>
    `New York asks for all of ${p.employee}'s ${p.year} wages in box 16, not only the New York part.`,
  period_spans_move: (p) =>
    `${p.employee} changed work state on ${p.date}, partway through a pay period. That whole pay run counts in ${p.state}, where the pay period started.`,
  state_id_unreadable: (p) =>
    p.filed
      ? filedStateIdText(p)
      : `Re-enter your ${p.state} account number. We have a ${p.state} account number saved for your company, but we can't read it, so ${p.employee}'s W-2 is on hold. Go to Config → Company → State tax account numbers, pick ${p.state} and the same "Use from tax year" as the saved number for ${p.year}, type the number again, and select Replace account number. If this message is still here after you save, contact support.`,
  ein_unreadable: (p) =>
    `Re-enter your company's EIN. We have an EIN saved for your company, but we can't read it, so ${p.employee}'s W-2 is on hold. Go to Config → Company → Company profile, type the EIN in the EIN field, and select Save company profile. If this message is still here after you save, contact support.`,
  state_id_too_long: (p) =>
    p.filed
      ? filedStateIdText(p)
      : `Check your ${p.state} account number. It's too long to fit in box 15 of the W-2, so ${p.employee}'s W-2 is on hold. Compare it with the paperwork ${p.state} sent you. If you find a typo or extra characters, go to Config → Company → State tax account numbers, pick ${p.state} and the same "Use from tax year", enter the number again, and select Replace account number. If it matches the paperwork, contact support.`,
  ssn_unreadable: (p) =>
    `Re-enter ${p.employee}'s Social Security number. We have one saved, but we can't read it, so their W-2 is on hold. Go to Employees → ${p.employee} → Profile, select Correct next to Tax ID, and type the number again. If this message is still here after you save, contact support.`,
  address_unreadable: (p) =>
    `We can't read ${p.employee}'s saved address for ${p.year}, so their W-2 is on hold. This is a problem in the app, not something you entered, and typing the address again won't fix it. Contact support, and don't fill in or hand out this W-2 by hand.`,
  given_copy_unreadable: (p) =>
    `We can't read the copy we saved of ${p.employee}'s ${p.year} W-2, so their W-2 is on hold. This is a problem in the app, not something you entered, and you can't fix it here. Contact support.`,
  state_id_released: (p) => {
    if (p.kept) return keptGivenW2Text(p);
    // PAY-304: what was sent can have had the number.
    if (p.filed && p.usesEin) {
      return `In this app, the ${p.state} account number is left blank in box 15 of ${p.employee}'s W-2. The ${p.state} wages and any tax withheld still show. See the W-3 section above.`;
    }
    return `The ${p.state} account number is left blank in box 15 of ${p.employee}'s W-2. The ${p.state} wages and any tax withheld still show. ${p.state} may still need the number, so get it as soon as you can.`;
  },
};

/** Full sentence for one issue. `date` is an ISO date. */
export function w2IssueText(
  issue: { code: W2IssueCode; state?: string | undefined; date?: string | undefined },
  ctx: W2IssueContext,
): string {
  return ISSUE_TEXT[issue.code]({
    employee: ctx.legalName,
    year: ctx.year,
    state: issue.state ? stateName(issue.state) : "",
    usesEin: usesEin(issue.state ?? ""),
    date: issue.date ? longIsoDate(issue.date) : "",
    filed: ctx.filed ?? false,
    kept: ctx.kept ?? false,
  });
}

/** Banner when the year's federal tax settings are missing (409 missing_tax_config). */
export function missingTaxConfigText(year: number): string {
  return `The ${year} federal tax settings haven't been added yet, so the ${year} W-2s and W-3 can't be prepared. Add them in Config → Tax tables (pick ${year} as the tax year). That page starts with last year's numbers, so change every figure that's different for ${year} before you save. Not sure of a figure? Contact support.`;
}

/** The year has no bundled official W-2/W-3 form (admin W-2 list formAvailable = false). */
export function formNotAvailableText(year: number): string {
  return `The official ${year} W-2 form isn't in the app yet, so the W-2 and W-3 PDFs can't be made. Contact support to get the ${year} form added.`;
}

/** The year's totals cannot be read at all, so no W-2 can be made (PAY-222). */
export function figuresUnreadableText(year: number): string {
  return `We couldn't read your payroll totals for ${year}, so every ${year} W-2 is on hold. This is a problem in the app, not something you entered. Contact support, and don't fill in or hand out ${year} W-2s by hand.`;
}
