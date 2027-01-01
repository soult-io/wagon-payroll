/**
 * PAY-303, part A, page and email — the strings as approved, typed out and
 * never imported from the app (T200 to T217). R4's reason is in
 * pay-317-page-copy.ts. Test-only; the implementer may not edit this file.
 * Synthetic names only. Published method: 2026 General Instructions for Forms
 * W-2 and W-3, https://www.irs.gov/pub/irs-pdf/iw2w3.pdf. The W-2 for 2026 is
 * due February 1, 2027 (January 31 is a Sunday).
 */

import { DUE, names, REVISIONS_DIFFER } from "./pay-317-page-copy.js";

type Phase = "before" | "on" | "late";

// ------------------------------------------------------------------ the "Recompute worksheet" window

export const T200 = "Only save this if every W-2 here is the same as the one you filed.";
export const T201 =
  "If saving changes an employee's amounts, state boxes or EIN in our record, or removes an employee from it, we stop giving out 2026 W-2s for them. We won't post one online, and you can't print a new one here. If their details were changed, saving the old ones again doesn't undo this.";
export const T202 =
  "This window shows totals, not each employee. Before you save, select Cancel and compare each employee's W-2 with the one you filed: select Download Copy D in the W-2 list. Also check that nobody you filed a W-2 for is missing from the list.";
export const T203 =
  "Was a W-2 you filed wrong? Don't fix it here. In most cases the employee needs a Form W-2c (a corrected W-2), and SSA needs it too. This app doesn't make that form. If you're not sure, contact support.";
export const T204 =
  "Is an employee you filed a W-2 for missing from our record? Saving can add them, and that doesn't stop their W-2. If they were in our record before, or you're not sure about anything, select Cancel and contact support.";
export const T215 =
  "Only save this if every recomputed figure matches the return you filed. If a W-2 you filed has a mistake, don't fix it here. In most cases, you correct it with Social Security (SSA) on Forms W-2c and W-3c. Changing this record does not change the return you filed.";
/** Forms 941 and 940. */
export const RETURN_TEXT =
  "Only save this if every recomputed figure matches the return you filed. If the return you filed has a mistake, correct it with the IRS (for Form 941, that is Form 941-X). Changing this record does not change the return you filed.";

// ------------------------------------------------------------------ somebody who has a W-2

const noNewOne = (name: string) =>
  `${REVISIONS_DIFFER(name)} Don't give them a new W-2 from this app. Contact support`;
export const T206 = (name: string) => `${noNewOne(name)}.`;
/** Their email failed on `failedOn`; `isOver`: more than 30 days ago. */
export const T206_FAILED = (name: string, failedOn: string, isOver = false) =>
  `${name} didn't get the email that their 2026 W-2 is ready (email failed ${failedOn}). ${noNewOne(name)} right away. If we can't reach ${name} by email, tell them by mail or in person as soon as you can${isOver ? "" : ", and no later than 30 days after the email failed"}.`;

// ------------------------------------------------------------------ note and email, everybody for support

const STATES = "Some states set an earlier date, especially for someone who has left.";
const wasDue = (one: boolean) => `${one ? "It was" : "They were"} due by ${DUE} at the latest.`;

export const T207 = (list: readonly string[]) =>
  list.length === 1
    ? `Contact support about ${list[0]}'s 2026 W-2`
    : `Contact support about ${list.length} employees' 2026 W-2s`;
export const T208 = (one: boolean, p: Phase) =>
  ({
    before: `Do it as soon as you can, so there's time to give out the right W-2 by ${DUE}. ${STATES}`,
    on: `Do it now. ${one ? "The W-2 is" : "The W-2s are"} due today, ${DUE}. ${STATES}`,
    late: `Do it now. ${wasDue(one)}`,
  })[p];
export const T209 = (list: readonly string[], p: Phase) => {
  const one = list.length === 1;
  const about = `about the 2026 ${one ? "W-2" : "W-2s"} of ${names(list)}`;
  return {
    before: `Please contact support ${about} as soon as you can, so there's time to give out the right ${one ? "one" : "ones"} by ${DUE}. ${STATES}`,
    on: `Please contact support now ${about}. ${one ? "It's" : "They're"} due today, ${DUE}. ${STATES}`,
    late: `Please contact support now ${about}. ${wasDue(one)}`,
  }[p];
};
/** `when` = "due in 7 days", "due today", "1 day late". */
export const T210 = (n: number, when: string, reminder = false) =>
  `Example Corp — ${reminder ? "Reminder: contact" : "Contact"} support about ${
    n === 1 ? "1 employee's 2026 W-2" : `${n} employees' 2026 W-2s`
  }, ${when}`;
export const T216 = "Already gave them your own copy? Tell support when you contact them.";
/** Somebody got a different W-2 from the app after the filing. */
export const T217 = (one: boolean) =>
  one
    ? "We have no record that we sent the W-2 you filed, or that you marked it as given."
    : "We have no record that we sent the W-2s you filed, or that you marked them as given.";
