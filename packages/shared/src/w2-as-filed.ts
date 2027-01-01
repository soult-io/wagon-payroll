/**
 * PAY-317: print a filed year's W-2 as it was filed, and record that it was
 * given. The codes and types the W-2/W-3 page and the server share.
 */

import { STATE_NAMES } from "./states.js";

/** Which wording of the questions was shown; stored with the owner's answers. */
export const W2_AS_FILED_TEXT_VERSION = 1;

/** Why a W-2 isn't printed, or recorded as given, as it was filed. */
export type AsFiledRefusal =
  | "w2_year_not_filed"
  | "w2_not_in_filing"
  | "w2_already_given"
  | "w2_matches_filing"
  | "w2_filed_changed"
  | "w2_revisions_differ"
  | "w2_filed_unreadable"
  | "w2_state_number_not_stored"
  | "w2_identity_not_recorded"
  | "w2_identity_missing"
  | "w2_employer_not_known"
  | "w2_changed_after_filing"
  | "w2_not_ready";

/**
 * What the owner confirms before a print, by comparing with the W-2 they filed.
 * "same_figures": name, last digits of the SSN and EIN, and boxes 1 to 6.
 */
export const AS_FILED_QUESTIONS = [
  "same_figures",
  "state_lines_same",
  "no_other_state",
  "nothing_in_7_to_14",
  "nothing_in_18_to_20",
  "employer_same",
] as const;

/** What the owner confirms when the copies were handed over or mailed. */
export const COPIES_AS_FILED = "copies_as_filed";

const BLANK_NUMBER = "blank_number:";

/** The filed W-2 had no number in box 15 for this state. */
export function blankNumberQuestion(state: string): string {
  return `${BLANK_NUMBER}${state}`;
}

/** The state of a blankNumberQuestion; null: another code. */
export function blankNumberState(code: string): string | null {
  const state = code.startsWith(BLANK_NUMBER) ? code.slice(BLANK_NUMBER.length) : "";
  return Object.hasOwn(STATE_NAMES, state) ? state : null;
}

export function isAsFiledQuestion(code: string): boolean {
  return (
    (AS_FILED_QUESTIONS as readonly string[]).includes(code) || blankNumberState(code) !== null
  );
}

/** The answer in the PDF's tab once its link has ended. */
export const W2_PRINT_ENDED_TEXT =
  "This PDF link has ended. Go back to the W-2/W-3 page and select Print W-2 as filed again.";

export interface AsFiledAddress {
  line1: string;
  line2?: string | undefined;
  city: string;
  state: string;
  zip: string;
  country: string;
}

/** What will print, for the owner to compare with the W-2 they filed. */
export interface AsFiledDetails {
  revision: number;
  corrected: boolean;
  /** The codes to confirm, in the order to ask them. */
  ask: string[];
  legalName: string;
  ssnMasked: string;
  einMasked: string;
  boxes: {
    box1Wages: string;
    box2FederalWithheld: string;
    box3SsWages: string;
    box4SsTax: string;
    box5MedicareWages: string;
    box6MedicareTax: string;
  };
  stateLines: {
    state: string;
    /** null: box 15 has no number. */
    numberMasked: string | null;
    box16: string | null;
    box17: string | null;
    form: number;
  }[];
  formCount: number;
  /** null: no address on file, so box f stays empty. */
  employeeAddress: AsFiledAddress | null;
  employer: { name: string; address: AsFiledAddress | null };
}

/** How the W-2 of now compares with the filing. */
export type AsFiledNow = "matches" | "differs" | "on_hold" | "no_w2_now";

/** An employee who may need the W-2 as it was filed. */
export interface AsFiledEntry {
  employeeId: number;
  legalName: string;
  now: AsFiledNow;
  revision: number;
  canPrint: boolean;
  /** Only when canPrint is false. */
  reason?: AsFiledRefusal;
  /** Only with "w2_state_number_not_stored". */
  state?: string;
  /** Only when canPrint is false: the ordinary print packet is open for them. */
  ordinary?: true;
  /** Only when canPrint is true, like `ask`. */
  corrected?: boolean;
  ask?: string[];
  /** The latest print: it can be recorded as given. ISO dates. */
  print?: { id: number; on: string; earliest: string; corrected: boolean };
}

/** An employee whose W-2 as filed was recorded as given. */
export interface GivenAsFiledEntry {
  employeeId: number;
  legalName: string;
  noW2Now: boolean;
  /** ISO date it was handed over or mailed. */
  on: string;
  corrected: boolean;
  /** The W-2 of now isn't the one they were given, or there is none. */
  differsNow: boolean;
  /** The record of the filing now has other figures for them, or none. */
  recordChanged: boolean;
}

/** How the W-2 an employee has compares with the filing; "unknown": nobody can tell, or it needs a look. */
export type HeldW2 = "filed" | "different_before" | "unknown";

/**
 * PAY-303: the W-2 online differs from the filed one. "to_post": the app posts the
 * filed one. "on_paper": the owner gives it on paper. "support": nobody can tell
 * from here what is right.
 */
export type FiledCorrectionState = "to_post" | "on_paper" | "support";

/** An employee who was given a W-2, and whose W-2 of now differs from the filing, or who is no longer in it. */
export interface GivenDiffersEntry {
  employeeId: number;
  /** null: nothing on record reached them. */
  has: HeldW2 | null;
  /** The email about the last posting failed, and no paper copy was recorded after it. */
  bounced: boolean;
  /** The print packet gives exactly the copy they have. */
  canReprint: boolean;
  /** The latest record of the filing no longer has them: support decides, and nothing is printed. */
  recordChanged?: true;
}
