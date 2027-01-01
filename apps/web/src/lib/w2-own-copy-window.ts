/**
 * PAY-317: the windows that record the owner's own copies of a filed W-2 and
 * take such a record back. Every string. Pure: no Vue, no I/O.
 */

import {
  type OwnCopyEntry,
  type OwnCopyGivenEntry,
  W2_OWN_COPY_TEXT_VERSION,
} from "@payroll/shared";
import { ApiError } from "./api";
import { missingOrFuture, unknownResultText } from "./w2-as-filed-given";
import { OUT_OF_DATE_TEXT } from "./w2-as-filed-print";
import { needsCorrected } from "./w2-own-copy-rows";

export const ownCopyTitle = (name: string, year: number): string =>
  `Mark your own copies of ${name}'s ${year} W-2 as given?`;
export const ownCopyLead = (name: string): string =>
  `Only do this after you've given or mailed ${name} copies B, C and 2 of the W-2 you filed. This is for copies that didn't come from Print W-2 as filed.`;
export const ONLY_IF_SENT = "Only record this if you sent this W-2 to SSA.";
export const SAVE_OWN_LABEL = "Yes, I gave or mailed them";
export const ownCopyEffect = (name: string, year: number): string =>
  `After this, we stop reminding you about ${name}'s ${year} W-2, and you can't print copies B, C and 2 for them here.`;
export const CAN_TAKE_BACK = "Made a mistake? You can take this back later.";
export const ownCopyToast = (name: string, year: number): string =>
  `Your own copies of ${name}'s ${year} W-2 are marked as given.`;

export const ownCopiesConfirm = (name: string): string =>
  `I gave or mailed ${name} my own copies B, C and 2. They have the name, Social Security number, EIN, amounts and state boxes that I filed.`;
export const OWN_COPIES_MISSING =
  "Check this box only if it's true. If it isn't, don't mark these copies as given.";
export const correctedLead = (name: string): string =>
  `${name} got a W-2 from this app before you filed, and it may have shown different details. So write CORRECTED on these copies.`;
export const CORRECTED_CONFIRM =
  "I wrote CORRECTED on copies B, C and 2 before I gave or mailed them.";
export const correctedHelp = (name: string): string =>
  `If you didn't, select Cancel. Give ${name} a new set with CORRECTED written on it, and record the day you do that.`;
export const CORRECTED_MISSING =
  "Check this box only if the copies you gave say CORRECTED. If they don't, don't record them.";

/** What is wrong with the date, or null. ISO dates; `longDate` writes one. */
export function ownDateError(
  handedOn: string | undefined,
  entry: Pick<OwnCopyEntry, "legalName" | "ask" | "earliest">,
  { today, year }: { today: string; year: number },
  longDate: (iso: string) => string,
): string | null {
  const wrong = missingOrFuture(handedOn, today);
  if (wrong !== null || handedOn === undefined || handedOn >= entry.earliest) return wrong;
  const { legalName: name, earliest } = entry;
  const day = longDate(earliest);
  // An older copy of this app is from after the tax year, so it is what decides.
  if (needsCorrected(entry)) {
    return `Our record of ${name}'s earlier W-2 from this app is from ${day}. Your copies replace that W-2, so enter that date or a later one.`;
  }
  return [`${year}-01-01`, `${year}-12-01`].includes(earliest)
    ? `That's too early for a ${year} W-2. Check the year. The earliest date you can enter is ${day}.`
    : `We have ${day} as a day when ${name}'s job ended. Enter that date or a later one.`;
}

/** The body of the request. */
export const ownCopyInput = (entry: OwnCopyEntry, handedOn: string) => ({
  handedOn,
  confirmed: entry.ask,
  textVersion: W2_OWN_COPY_TEXT_VERSION,
});

// ------------------------------------------------------------------ refused or failed

const REFUSED_TITLE = "Could not mark your own copies as given";

/** "retry": the form stays, with this above it. "final": the window shows only this. */
export interface WindowFailure {
  kind: "retry" | "final";
  /** Another title than the window's own. */
  title: string | null;
  text: string;
}
export type OwnCopyFailure = WindowFailure | { kind: "date"; text: string };

interface Whose {
  name: string;
  year: number;
  /** The employee is in the W-2 list. */
  hasRow: boolean;
}

function refusalText(code: string, { name, year }: Whose): string | null {
  switch (code) {
    case "w2_already_given":
      return `We already have a record of a ${year} W-2 for ${name}, so nothing was saved. Reload this page to see the latest list.`;
    case "w2_matches_filing":
      return `The amounts and state boxes on ${name}'s W-2 here now match the ones you filed, so you can't record your own copies here. Nothing was saved. Reload this page to see what to do next.`;
    case "w2_filed_changed":
      return `Something about ${name}'s W-2 changed after you opened this page. Nothing was saved. Close this window and try again.`;
    case "w2_year_not_filed":
      return `The ${year} W-2s aren't marked as filed here. Nothing was saved. Reload this page.`;
    case "w2_not_in_filing":
      return `${name} isn't in our record of the W-2s you filed, and there's no ${year} W-2 for them here. Nothing was saved. Contact support.`;
    default:
      return null;
  }
}

/** Taking back: no refusal has words of its own. */
export function takeBackFailure(err: unknown, { name, hasRow }: Whose): WindowFailure {
  const status = err instanceof ApiError ? err.status : 0;
  if (status === 429) {
    return {
      kind: "retry",
      title: null,
      text: "You've tried this many times in a short time. Nothing was saved this time. Wait a minute, then try again.",
    };
  }
  const look = hasRow
    ? `look at Delivery for ${name}`
    : `look at the W-2 part of this page for ${name}`;
  const isOutdated = status === 400 || status === 404;
  return {
    kind: "final",
    title: null,
    text: isOutdated ? OUT_OF_DATE_TEXT : unknownResultText(look),
  };
}

export function ownCopyFailure(err: unknown, whose: Whose): OwnCopyFailure {
  const code = err instanceof ApiError ? err.code : "";
  if (code === "invalid_date") {
    return {
      kind: "date",
      text: "Check the date. It can't be in the future or too early for this W-2. If the date is right, reload this page and try again.",
    };
  }
  const text = refusalText(code, whose);
  return text === null
    ? takeBackFailure(err, whose)
    : { kind: "final", title: REFUSED_TITLE, text };
}

// ------------------------------------------------------------------ taking back

export const takeBackTitle = (name: string): string => `Take back the record for ${name}?`;
/** `on`: a long date. */
export const takeBackLead = (name: string, year: number, on: string): string =>
  `You recorded that you gave ${name} your own copies of their ${year} W-2 on ${on}. Only take this back if that isn't right, for example because it was another employee or another date.`;
export const WHAT_HAPPENS_NEXT = "What happens next:";
export function takeBackEffects({
  legalName: name,
  support,
}: Pick<OwnCopyGivenEntry, "legalName" | "support">): string[] {
  const mail = `We may email ${name} about their W-2.`;
  const post =
    "If they get W-2s online and the W-2 here matches the one you filed, we may also post it.";
  return [
    `We may email you reminders about ${name}'s W-2 again.`,
    support === "w2_revisions_differ" ? mail : `${mail} ${post}`,
  ];
}
/** Whether it can be recorded again. */
export function againText({
  canRecordAgain,
  now,
}: Pick<OwnCopyGivenEntry, "canRecordAgain" | "now">): string {
  if (canRecordAgain) {
    return "Is only the date wrong? Take this back, then record the copies again with the right date.";
  }
  return now === "matches"
    ? "You can't record your own copies again while the W-2 here matches the one you filed, not even with another date."
    : "If you take this back, you can't record your own copies again, not even with another date.";
}
export const KEEP_RECORD = "Keep the record";
export const TAKE_IT_BACK = "Take it back";
export const takenBackToast = (name: string): string => `The record for ${name} is taken back.`;
