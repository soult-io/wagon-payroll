/**
 * PAY-316: the W-2 list of a filed year: the rows of the employees who were not
 * sent their W-2, the warnings on the rows of paper employees, and the refusal
 * of "Mark given on paper". Pure. The note above the list: W2NotSentNote.vue.
 */

import { paperMismatchText } from "@payroll/shared";
import type { W2FiguresRow } from "./api";
import { compareBeforeGivingText } from "./ein-not-recorded-copy";

/** The id of the note's heading; the rows link to it. */
export const W2_NOT_SENT_ID = "w2-not-sent";

export const NOT_SENT_TAG = "Not sent: see note above";
export const NOT_SENT_CHECKS = "See the note above";
export const SEE_WHAT_TO_DO = "See what to do";

/** Delivery of a named row: what happened, and that it doesn't count as given. `on`: as the page writes dates. */
export function notSentStatus(furnished: W2FiguresRow["furnished"], on: string): string {
  if (furnished === "unknown") return "Not recorded";
  if (furnished === "printed") return `Printed ${on}. Not recorded as given`;
  if (furnished === "online") return `Downloaded ${on}. Not recorded as given`;
  return "Not recorded as given";
}

/** Under Copy D of a W-2 that isn't the one that was filed. */
export const ONLY_TO_COMPARE = "Only for comparing. Don't print it or give it out.";

/** What a named row's documents are for, and whether its print packet is offered. */
export interface NotSentDocuments {
  help: string;
  /** The help is read before the buttons. */
  helpFirst: boolean;
  canPrint: boolean;
}

/** Only a W-2 that was left out of the filing may be printed, and never as a corrected one. */
export function notSentDocuments(
  row: Pick<W2FiguresRow, "filedMismatch" | "corrected" | "employerCorrectionBlocked">,
): NotSentDocuments {
  if (row.filedMismatch !== "not_in_filing") {
    return { help: ONLY_TO_COMPARE, helpFirst: false, canPrint: false };
  }
  return row.corrected || row.employerCorrectionBlocked
    ? { help: "Don't print this W-2. Contact support.", helpFirst: true, canPrint: false }
    : {
        help: "Before you file or print this W-2, read the note above.",
        helpFirst: true,
        canPrint: true,
      };
}

/** In Checks on the row of a paper employee whose W-2 doesn't match the filing. */
export const CHECK_BEFORE_GIVING_TAG = "Check before giving out";
export const needsCheckBeforeGiving = (
  row: Pick<W2FiguresRow, "filedMismatch" | "consented">,
): boolean => row.filedMismatch !== undefined && !row.consented;

/** The warning above the buttons of a W-2 that can be printed, as paragraphs; []: none. */
export function printWarning(
  row: Pick<W2FiguresRow, "filedMismatch" | "consented">,
  {
    year,
    einNotRecorded,
    asFiled,
  }: { year: number; einNotRecorded: boolean; asFiled?: "print" | "refused" | "unknown" },
): string[] {
  const mismatch =
    row.filedMismatch && !row.consented ? paperMismatchText(row.filedMismatch, asFiled) : null;
  return mismatch ?? (einNotRecorded ? [compareBeforeGivingText(year)] : []);
}

/** 409 w2_not_as_filed: the page is older than the change that made the W-2 differ. */
export const W2_NOT_AS_FILED = "w2_not_as_filed";
export const NOT_AS_FILED_TITLE = "Could not mark the W-2 as given";
export function notAsFiledText(name: string, year: number): string {
  return `${name}'s ${year} W-2 here may not match the one you filed, so marking it could record the wrong figures. Reload the page. Then follow the note at the top, or the text next to their name.`;
}
