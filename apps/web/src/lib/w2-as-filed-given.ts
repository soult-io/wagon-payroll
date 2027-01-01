/**
 * PAY-317: the "Mark given on paper" window for a W-2 that was printed as
 * filed. Pure: no Vue, no I/O.
 */

import { asFiledRefusalText } from "@payroll/shared";
import { ApiError } from "./api";
import { OUT_OF_DATE_TEXT, refusalOf } from "./w2-as-filed-print";

export const givenTitle = (name: string, year: number): string =>
  `Mark ${name}'s ${year} W-2 as given?`;
export const givenLead = (name: string): string =>
  `Only do this after you've handed ${name} the W-2 you printed here, or mailed it.`;
export const DATE_LABEL = "Date you handed it over or mailed it";
export const DATE_HELP = "If you mailed it, use the day you mailed it, not the day it arrives.";
export const dateFormatHelp = (year: number): string =>
  `Year-month-day, for example ${year + 1}-01-20`;
export const confirmText = (name: string): string =>
  `I gave or mailed ${name} copies B, C and 2. They have the name, Social Security number, EIN, amounts and state boxes that I filed.`;
export const CONFIRM_MISSING_TEXT =
  "Check this box only if it's true. If it isn't, don't mark this W-2 as given.";
export const NO_UNDO_TEXT = "You can't undo this.";
export const GIVEN_LABEL = "Yes, it's been given";
export const givenToast = (name: string, year: number): string =>
  `${name}'s ${year} W-2 is marked as given.`;

/** No date, or one after `today`; null: neither. ISO dates. */
export function missingOrFuture(handedOn: string | undefined, today: string): string | null {
  if (handedOn === undefined) return "Enter the date you handed it over or mailed it.";
  return handedOn > today
    ? "This date is in the future. Enter the day you handed it over or mailed it."
    : null;
}

/** No answer came. `look`: where the owner sees whether it was saved. */
export const unknownResultText = (look: string): string =>
  `We can't tell whether that was saved. Close this window and ${look} before you try again.`;

/** What is wrong with the date, or null. ISO dates; `earliest`: the day of the print, `longDate` writes it. */
export function dateError(
  handedOn: string | undefined,
  { today, earliest }: { today: string; earliest: string },
  longDate: (iso: string) => string,
): string | null {
  const wrong = missingOrFuture(handedOn, today);
  if (wrong !== null || handedOn === undefined) return wrong;
  return handedOn < earliest
    ? `You printed this W-2 here on ${longDate(earliest)}. Enter that date or a later one.`
    : null;
}

export type GivenFailure =
  | { kind: "date"; text: string }
  /** The window shows only these; `title`: another one than its own. */
  | { kind: "final"; title: string | null; texts: string[] };

export function givenFailure(
  err: unknown,
  { name, year, hasRow }: { name: string; year: number; hasRow: boolean },
): GivenFailure {
  const refusal = refusalOf(err);
  if (refusal) {
    const { reason, next } = asFiledRefusalText(refusal.code, {
      name,
      year,
      state: refusal.state,
    });
    const nextStep = refusal.code === "w2_already_given" ? next : "Contact support.";
    return {
      kind: "final",
      title: "Could not mark the W-2 as given",
      texts: [reason, nextStep],
    };
  }
  if (err instanceof ApiError && err.code === "invalid_date") {
    return {
      kind: "date",
      text: "Check the date. It can't be in the future or before the day you printed this W-2.",
    };
  }
  if (err instanceof ApiError && (err.code === "invalid_body" || err.status === 404)) {
    return { kind: "final", title: null, texts: [OUT_OF_DATE_TEXT] };
  }
  const where = hasRow ? `look at Delivery for ${name}` : "look at the top of the page";
  return {
    kind: "final",
    title: null,
    texts: [unknownResultText(where)],
  };
}
