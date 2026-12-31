/**
 * PAY-162: admin copy for W-2 check results and W-2/W-3 block states. Text is
 * built from the fixed code (and year) only — never from a server message,
 * never with an amount.
 */

import {
  GIVE_COPIES,
  hasFiledTexts,
  hidesW2Totals,
  joinLabels,
  longIsoDate,
  STATE_ID_MIN_YEAR,
  stateName,
} from "@payroll/shared";
import type { MyW2Year, W2FiguresRow, W2Issue, W2IssueCode } from "./api";

// The sentences are shared with the W-2 hold warning email (PAY-222).
export {
  formNotAvailableText,
  missingTaxConfigText,
  type W2IssueContext,
  w2IssueText,
} from "@payroll/shared";

const ISSUE_LABEL: Record<W2IssueCode, string> = {
  internal_mismatch: "Totals unreadable",
  negative_amount: "Negative total",
  box4_over_max: "Social Security over limit",
  box4_without_box3: "Social Security tax, no wages",
  box6_without_box5: "Medicare tax, no wages",
  box4_off_rate: "Check Social Security",
  box6_off_rate: "Check Medicare",
  missing_state_id: "State number missing",
  legacy_state_runs: "Old pay runs with state tax",
  reconciliation_mismatch: "State tax doesn't match",
  local_boxes_pending: "Local tax not supported",
  missing_state_id_zero_tax: "No state number (no tax)",
  legacy_runs_without_state: "Pay runs without a state",
  local_tax_md: "Maryland local tax",
  local_tax_ny: "NYC / Yonkers tax",
  exempt_reciprocity: "Exempt — check home state",
  ny_all_wages: "New York: all wages",
  period_spans_move: "Moved mid-period",
  state_id_unreadable: "State number unreadable",
  ein_unreadable: "EIN unreadable",
  state_id_too_long: "State number too long",
  ssn_unreadable: "SSN unreadable",
  address_unreadable: "Address unreadable",
  given_copy_unreadable: "Saved W-2 unreadable",
  state_id_released: "State number left blank",
};

/** Short chip label for one issue. */
export function w2IssueLabel(issue: W2Issue): string {
  return ISSUE_LABEL[issue.code];
}

/**
 * PAY-291: why marking the W-2/W-3 filed was refused, from the codes of a 409
 * w2_not_ready. The codes name no employee. null when no code has its own text.
 */
export function markFiledRefusalText(issues: unknown, year: number): string | null {
  if (!Array.isArray(issues)) return null;
  if (issues.includes("ssn_unreadable")) {
    return "Not marked as filed. We can't read the Social Security number saved for at least one employee, and we can't tell which one. Close this window and select Download Copy D for each W-2 on this page. If a Social Security number looks wrong or a copy won't download, go to Employees, open that employee's Profile, and select Correct next to Tax ID. Type the number and select Save. Change only the numbers that need it. Then mark the form as filed. If you sent the form before today, keep your own copy of the Social Security number you sent: the app saves a number you retype after the filing date as not known. If this message comes back, contact support.";
  }
  if (issues.includes("ein_unreadable")) {
    return "Not marked as filed. We can't read the EIN saved for your company. Go to Config → Company → Company profile, type the EIN in the EIN field, and select Save company profile. Then mark the form as filed. If you sent the form before today, keep your own copy of the EIN you sent: the app saves a number you retype after the filing date as not known. If this message comes back, contact support.";
  }
  if (issues.includes("missing_state_id")) {
    return `Not marked as filed. A state account number is missing. Look at the state number in box 15 of the W-2s you filed. If it's your EIN plus extra digits, or a different number, go to Config → Company → State tax account numbers and add it exactly as you filed it, with "Use from tax year" set to ${year}, even if that page says we're using your EIN for New York or Illinois. If a window asks whether you've already filed, select Cancel and contact support. Otherwise, save the number, then mark the form as filed. If it's only your EIN, or there's no number, reload this page and mark the form as filed again. If this message comes back, contact support.`;
  }
  return null;
}

/** Stable list key for an issue (per-state issues repeat a code). */
export function w2IssueKey(issue: W2Issue): string {
  return `${issue.code}:${issue.state ?? ""}:${issue.date ?? ""}`;
}

/** A row whose totals cannot be read or are negative (its boxes are withheld). */
export function hasUnreadableTotals(row: Pick<W2FiguresRow, "issues">): boolean {
  return row.issues.some((i) => hidesW2Totals(i.code));
}

/**
 * PAY-316: the W-2 is on hold and holds the W-3 and "Mark as filed" too. A
 * saved copy that can't be read holds its own employee only: the filing uses
 * the figures of now, not that copy.
 */
export function holdsFiling(row: Pick<W2FiguresRow, "blocked" | "issues">): boolean {
  if (!row.blocked) return false;
  const blocks = row.issues.filter((i) => i.severity === "block");
  return blocks.length === 0 || blocks.some((i) => i.code !== "given_copy_unreadable");
}

/** PAY-316: only its saved copy is on hold: Copy D shows the figures of now, so it can still be made. */
export function onlyCopyHeld(row: Pick<W2FiguresRow, "blocked" | "issues">): boolean {
  return row.blocked && !holdsFiling(row);
}

/**
 * PAY-222: no W-2 of the year may be handed out before support is asked, the
 * ones not on hold included: the form is missing or a state's tax does not
 * match. PAY-222 part 2 (R3): a W-2 with withheld totals holds only itself;
 * the state tax check still covers the others. Before the state-box years
 * (`year` < STATE_ID_MIN_YEAR, the server's STATE_BOXES_FROM_YEAR) a year not
 * yet notified waits for every W-2 while any is blocked, as the server holds
 * the year notice then.
 */
export function mustWaitForAll(list: {
  w2s: readonly Pick<W2FiguresRow, "issues">[];
  yearIssues: readonly Pick<W2Issue, "severity">[];
  formAvailable: boolean;
  year?: number | undefined;
  notified?: boolean | undefined;
}): boolean {
  if (!list.formAvailable || list.yearIssues.some((i) => i.severity === "block")) return true;
  if (list.year === undefined || list.year >= STATE_ID_MIN_YEAR || list.notified) return false;
  return list.w2s.some((w) => w.issues.some((i) => i.severity === "block"));
}

/**
 * Spec 24 (PAY-116) PR-4 (B3): added after a reconciliation_mismatch line
 * when the State tax check card shows that state's amounts.
 */
export const RECONCILIATION_POINTER_TEXT = "You can see both amounts in the State tax check above.";

/**
 * Spec 24 (PAY-116) PR-4 round 4: the state names of year-level issues,
 * sorted by code (code-point) and joined " and "; "state" ("State" with
 * `capital`) when no issue names a state.
 */
export function yearIssueStatesText(issues: readonly W2Issue[], capital = false): string {
  const codes = [...new Set(issues.flatMap((i) => (i.state ? [i.state] : [])))].sort((a, b) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  if (codes.length === 0) return capital ? "State" : "state";
  return codes.map(stateName).join(" and ");
}

/**
 * The year notice is not recorded as sent. From STATE_ID_MIN_YEAR the notice
 * goes out per employee (PAY-222 part 2, R1), so some employees may already
 * have it; before that year nobody was emailed while any W-2 was held.
 */
function notToldText(year: number): string {
  return year >= STATE_ID_MIN_YEAR
    ? `Not every employee has been told their ${year} W-2 is ready. We'll email the rest who have a login once this is fixed.`
    : `Employees haven't been told their ${year} W-2s are ready. We'll email the employees who get their W-2 online once this is fixed.`;
}

/** PAY-317: a hold on the whole year doesn't touch the W-2s that were filed. */
const AS_FILED_EXCEPTION =
  "One exception: if Print W-2 as filed shows for someone below, you can give them that W-2 now. It uses the figures we recorded as filed, not today's.";

/**
 * Banner when any W-2 of the year is blocked (the W-3, filing and notices are
 * held). Spec 24 (PAY-116) PR-4 (I4): the last sentence depends on whether
 * the year's "your W-2 is ready" email already went out (`notified`).
 * Round 4: `yearOnlyStates` given = no W-2 is held itself, only the year's
 * state tax check ({States} text, see yearIssueStatesText).
 * PAY-222: W-2s that are not on hold are still due, so the banner says they
 * can go out. With `waitAll` (the other W-2s are unproven) or without `opts`,
 * it says to contact support first. PAY-316: once the year is filed (from
 * 2026), a W-2 goes out only if it matches what was sent.
 */
export function w2BlockedText(
  year: number,
  notified: boolean,
  yearOnlyStates?: string,
  opts?: { filed?: boolean; dueDate: string; today: string; waitAll: boolean },
): string {
  const exception = hasFiledTexts(year, opts?.filed ?? false) ? ` ${AS_FILED_EXCEPTION}` : "";
  if (yearOnlyStates !== undefined) {
    const body = `The ${yearOnlyStates} tax on your ${year} W-2s doesn't match your issued pay runs. Until that's fixed, you can't download the W-3 or record this filing. Each W-2 can still be downloaded, but don't file or hand out ${year} W-2s yet.${exception} You'll find the details under "W-2s that need attention" below.`;
    const notice = notified
      ? `Employees already got the "your W-2 is ready" email for ${year} and can still download their W-2s, so contact support soon.`
      : notToldText(year);
    return `${body} ${notice}`;
  }
  if (opts && !opts.waitAll && hasFiledTexts(year, opts.filed ?? false)) {
    return `Some ${year} W-2s are on hold. You'll find them under "W-2s that need attention" below. Before you print any other ${year} W-2, compare it with what you sent to Social Security (SSA). If it doesn't match, don't give it out. A hold doesn't change the due date. If an employee on hold doesn't have their W-2 yet and you sent SSA one, look for Print W-2 as filed next to their name. If it isn't there, follow the text next to their name. If there is none, give them ${GIVE_COPIES}.`;
  }
  const held = `Some ${year} W-2s are on hold. You'll find them under "W-2s that need attention" below. Until every one is fixed, you can't download the W-3 or record this filing`;
  let next = `. Don't file yet, and contact support before you hand out any ${year} W-2s.${exception}`;
  if (opts && !opts.waitAll) {
    const due = opts.today > opts.dueDate ? "They were due" : "They're due";
    next = `, so don't file yet. You can still print and hand out any ${year} W-2 that isn't on hold. ${due} to employees by ${longIsoDate(opts.dueDate)}.`;
  }
  const body = `${held}${next}`;
  let notice = notToldText(year);
  // PAY-222 part 2 (R1): only the held employees wait for the email.
  if (opts && !opts.waitAll) {
    notice =
      "Employees whose W-2 is on hold get our email once the hold is fixed. We email the others who have a login. Anyone whose Delivery shows paper needs a printed copy from you.";
  }
  if (notified) {
    notice = `Employees already got the "your W-2 is ready" email for ${year}. Anyone whose W-2 is on hold can't download it until it's fixed, so fix the items below soon.`;
  }
  return `${body} ${notice}`;
}

/** Added to the blocked banner when a W-2's totals cannot be read or are negative. */
export const STALE_TOTALS_TEXT =
  'The W-3 totals on this page may be out of date until the W-2s marked "Totals unreadable" or "Negative total" are fixed. Don\'t copy them onto a form.';

/** Only warnings stand for the year (nothing on hold). */
export function w2WarningsOnlyText(count: number, year: number): string {
  if (count === 1) {
    return `1 W-2 for ${year} has something worth a second look. It isn't on hold.`;
  }
  return `${count} W-2s for ${year} have something worth a second look. None of them are on hold.`;
}

/** The admin W-2 list failed to load. */
export function w2LoadErrorText(year: number, filed: boolean): string {
  const owed = hasFiledTexts(year, filed) ? " or whether an employee still needs one from you" : "";
  return `We couldn't load the ${year} W-2 list. Reload the page to try again. Until it loads, this page can't show whether any W-2 is on hold${owed}.`;
}

/**
 * Employee view: their W-2 for the year is not ready to download (ready = false).
 * One text for every cause, so it doesn't tell the employee which one it is.
 */
export function myW2NotReadyText(year: number): string {
  return `You can't download your ${year} W-2 here right now. Please ask your employer about it.`;
}

/** Employee view: what the message says after they agreed to online W-2s. */
export function agreedText(
  w2s: readonly Pick<MyW2Year, "year" | "ready" | "downloadable">[],
  upcomingYear: number | null,
): { summary: string; detail: string; sticky: boolean } {
  const notReady = w2s.filter((w2) => !w2.ready).map((w2) => w2.year);
  const anyDownloadable = w2s.some((w2) => w2.downloadable);
  const [only] = notReady;
  if (only !== undefined) {
    const years = [...notReady].sort((a, b) => b - a).map(String);
    const text =
      years.length === 1
        ? myW2NotReadyText(only)
        : `You can't download your ${joinLabels(years)} W-2s here right now. Please ask your employer about them.`;
    const others = anyDownloadable ? " You can download your other W-2s below." : "";
    return { summary: "Your agreement is saved", detail: `${text}${others}`, sticky: true };
  }
  return {
    summary: "You'll get your W-2s online",
    detail: anyDownloadable
      ? "Your W-2s are ready to download below."
      : `We'll email you when your ${upcomingYear ?? "next"} W-2 is posted.`,
    sticky: false,
  };
}
