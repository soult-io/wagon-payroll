/**
 * PAY-317: why a W-2 can't be printed as it was filed, and what to do instead.
 * The W-2/W-3 page and the email to the owner use the same sentences. Plain
 * text: names, years and states only. Pure.
 */

import { stateName } from "./states.js";
import type { AsFiledRefusal } from "./w2-as-filed.js";

export interface RefusalContext {
  name: string;
  year: number;
  /** Only with "w2_state_number_not_stored". */
  state?: string | undefined;
}

export interface RefusalText {
  reason: string;
  next: string;
  /** `next` is to give the employee the owner's own copies. */
  ownCopies: boolean;
}

/** `state` is missing: said without it, as something that can't be read. */
function reasonOf(code: AsFiledRefusal | "form_not_available", c: RefusalContext): string {
  const { name, year, state } = c;
  switch (code) {
    case "w2_identity_not_recorded":
      return `We didn't record the name, Social Security number or EIN that was on ${name}'s W-2 when you filed it. We won't guess.`;
    case "w2_identity_missing":
      return `When you filed, there was no Social Security number for ${name} or no EIN on file here. We don't know what you sent instead.`;
    case "w2_filed_unreadable":
      return `We can't read our record of the W-2 you filed for ${name}. This is a problem in the app, not something you entered.`;
    case "w2_revisions_differ":
      return `Our record of the W-2 you filed for ${name} was changed later, and the details are different. One of our records may be wrong or may leave them out, or you filed a Form W-2c (a corrected W-2). We can't tell which.`;
    case "w2_changed_after_filing":
      return `${name} got a different W-2 from this app after you filed.`;
    case "w2_employer_not_known":
      return `We can't tell which business name and address was on the W-2 you filed for ${name}.`;
    case "w2_not_in_filing":
      return `${name} isn't in our record of the W-2s you filed.`;
    case "w2_matches_filing":
      return `The amounts and state boxes on ${name}'s W-2 here now match the ones you filed, so this print isn't available.`;
    case "w2_already_given":
      return `${name}'s ${year} W-2 is already marked as given.`;
    case "w2_filed_changed":
      return "Our record of the filing changed while this window was open. Nothing was printed.";
    case "w2_year_not_filed":
      return `The ${year} W-2s aren't marked as filed here, so we have no filed W-2 to print.`;
    case "form_not_available":
      return `The official ${year} W-2 form isn't in the app yet.`;
    case "w2_state_number_not_stored":
      return state === undefined
        ? reasonOf("w2_not_ready", c)
        : `You told us that the W-2s you filed had a ${stateName(state)} number we don't have on record.`;
    case "w2_not_ready":
      return `We can't read something we need for this print, such as an earlier W-2 or the address of ${name}.`;
  }
}

/** The next step, where it isn't to give out the owner's own copies. */
const NEXT: Partial<Record<AsFiledRefusal, string>> = {
  w2_revisions_differ: "Contact support before you give them a W-2.",
  w2_changed_after_filing: "Don't give them another one from this app. Contact support.",
  w2_not_in_filing: "Reload this page and follow the steps for them.",
  w2_matches_filing:
    "Reload this page to see what to do next. Before you give out a W-2, check the name, Social Security number and business name and address.",
  w2_already_given: "Reload this page to see the date.",
  w2_filed_changed:
    "Close this window and select Print W-2 as filed again to check the new details.",
  w2_year_not_filed: "Reload this page.",
};

const REFUSALS: ReadonlySet<string> = new Set<AsFiledRefusal | "form_not_available">([
  "w2_year_not_filed",
  "w2_not_in_filing",
  "w2_already_given",
  "w2_matches_filing",
  "w2_filed_changed",
  "w2_revisions_differ",
  "w2_filed_unreadable",
  "w2_state_number_not_stored",
  "w2_identity_not_recorded",
  "w2_identity_missing",
  "w2_employer_not_known",
  "w2_changed_after_filing",
  "w2_not_ready",
  "form_not_available",
]);

export function isAsFiledRefusal(code: string): code is AsFiledRefusal | "form_not_available" {
  return REFUSALS.has(code);
}

export function asFiledRefusalText(
  code: AsFiledRefusal | "form_not_available",
  context: RefusalContext,
): RefusalText {
  const other = code === "form_not_available" ? undefined : NEXT[code];
  return {
    reason: reasonOf(code, context),
    next: other ?? `Give ${context.name} copies B, C and 2 of the W-2 you filed instead.`,
    ownCopies: other === undefined,
  };
}

/** Outside the print window, in one paragraph. */
export function asFiledRefusalLine(code: AsFiledRefusal, context: RefusalContext): string {
  const { reason, next, ownCopies } = asFiledRefusalText(code, context);
  return `${reason} ${next}${ownCopies ? " If you don't have your own copy, contact support." : ""}`;
}

/** A hold on the whole year doesn't touch the W-2s that were filed. `when`: where the button shows. */
export function asFiledException(when: string): string {
  return `One exception: if ${when}, you can give them that W-2 now. It uses the figures we recorded as filed, not today's.`;
}
