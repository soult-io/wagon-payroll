/**
 * PAY-317: the rules for printing a filed year's W-2 as it was filed, and for
 * recording that it was given. Pure: facts in, codes out.
 *
 * Sources: 2026 General Instructions for Forms W-2 and W-3, p. 7, 12, 27 and 28
 * (https://www.irs.gov/pub/irs-pdf/iw2w3.pdf); 26 CFR 31.6051-1.
 */

import {
  type AsFiledNow,
  type AsFiledRefusal,
  type AsFiledSupport,
  blankNumberQuestion,
  CORRECTED_WRITTEN,
  type HeldW2,
  OWN_COPIES_AS_FILED,
} from "@payroll/shared";

/** A refusal that carries its code (and, for a state number, the state). Fixed message. */
export class W2AsFiledError extends Error {
  constructor(
    readonly code: AsFiledRefusal,
    readonly state?: string,
  ) {
    super("the W-2 can't be used as it was filed");
    this.name = "W2AsFiledError";
  }
}

/**
 * An earlier copy next to the filed W-2. "before": from the filing day or
 * earlier, so an error on it was found before the W-2 went to SSA.
 */
export type EarlierCopy = "same" | "different_before" | "different_after" | "unreadable";

export interface AsFiledFacts {
  yearFiled: boolean;
  hasFiledRows: boolean;
  inLatestRevision: boolean;
  /** In an earlier revision of the filing and not in the latest one. */
  onlyInEarlierRevision?: boolean;
  /** An earlier revision has other boxes, state lines or EIN for them than the latest one. */
  conflicting: boolean;
  delivered: boolean;
  revisionsAgree: boolean;
  /** The W-2 of now can be given and matches the filing: the ordinary print is right. */
  matchesNow: boolean;
  filedReadable: boolean;
  name: "recorded" | "not_recorded";
  ssn: "recorded" | "missing" | "not_recorded";
  ein: "recorded" | "missing" | "not_recorded";
  employer: "known" | "ask" | "refuse";
  /** `sent`: what the owner said about the number when the year was marked filed. */
  states: readonly { state: string; numberBlank: boolean; sent?: "ein" | "blank" | "other" }[];
  earlier: readonly EarlierCopy[];
}

const byState = (a: { state: string }, b: { state: string }): number =>
  a.state < b.state ? -1 : a.state > b.state ? 1 : 0;

/** The filing itself, before anything on it is read. */
function filingRefusal(f: AsFiledFacts): AsFiledRefusal | null {
  if (!f.yearFiled) return "w2_year_not_filed";
  if (f.delivered) return "w2_already_given";
  if (!f.hasFiledRows) return "w2_filed_unreadable";
  if (f.onlyInEarlierRevision) return "w2_revisions_differ";
  if (!f.inLatestRevision) return "w2_not_in_filing";
  if (!f.revisionsAgree) return "w2_revisions_differ";
  if (f.matchesNow) return "w2_matches_filing";
  return f.filedReadable ? null : "w2_filed_unreadable";
}

/** Who the W-2 was filed for and by. */
function identityRefusal(f: AsFiledFacts): AsFiledRefusal | null {
  const identity = [f.name, f.ssn, f.ein];
  if (identity.includes("not_recorded")) return "w2_identity_not_recorded";
  if (identity.includes("missing")) return "w2_identity_missing";
  return f.employer === "refuse" ? "w2_employer_not_known" : null;
}

/** The copies the employee downloaded. */
function earlierRefusal({ earlier }: AsFiledFacts): AsFiledRefusal | null {
  if (earlier.includes("unreadable")) return "w2_not_ready";
  return earlier.includes("different_after") ? "w2_changed_after_filing" : null;
}

/** null: the W-2 may be printed as filed. The first rule that matches decides. */
export function mayPrint(f: AsFiledFacts): { code: AsFiledRefusal; state?: string } | null {
  const filing = filingRefusal(f);
  if (filing !== null) return { code: filing };
  // The filing had a number here that was never typed into the app.
  const [other] = f.states.filter((s) => s.numberBlank && s.sent === "other").sort(byState);
  if (other) return { code: "w2_state_number_not_stored", state: other.state };
  const code = identityRefusal(f) ?? earlierRefusal(f);
  return code === null ? null : { code };
}

/** The copies say CORRECTED: the employee may have a different W-2 from before the filing. */
export function markFor(earlier: readonly EarlierCopy[]): boolean {
  return earlier.includes("different_before");
}

/** What the owner has to confirm, in the order to ask it. */
export function questionsFor({ states, employer }: Pick<AsFiledFacts, "states" | "employer">) {
  const blank = [...states].filter((s) => s.numberBlank).sort(byState);
  return [
    "same_figures",
    ...(states.length > 0 ? ["state_lines_same"] : []),
    "no_other_state",
    "nothing_in_7_to_14",
    "nothing_in_18_to_20",
    ...new Set(blank.map((s) => blankNumberQuestion(s.state))),
    ...(employer === "ask" ? ["employer_same"] : []),
  ];
}

/** null: a printed copy may be recorded as given. What changed since the print doesn't matter. */
export function mayRecord(f: {
  delivered: boolean;
  printedRowReadable: boolean;
}): "w2_already_given" | "w2_filed_unreadable" | null {
  if (f.delivered) return "w2_already_given";
  return f.printedRowReadable ? null : "w2_filed_unreadable";
}

/** One copy the employee has or had, next to the filed W-2. */
export interface CopyFacts {
  /** Its figures are known. */
  readable: boolean;
  /** Given on the filing day or earlier, by the company's calendar. */
  byFilingDay: boolean;
  /**
   * Boxes 1 to 6, state lines and EIN next to the filed ones; a state number
   * counts only where the filed W-2 has one. "ein": only the EIN differs.
   */
  figures: "same" | "ein" | "different";
  /** Box c. "wrong": called wrong by the filing date. "other": changed for another reason. */
  employer: "filed" | "wrong" | "other" | "not_known";
  /** The name or SSN changed between the copy and the filing, also when it changed back. */
  identityChanged: boolean;
}

/** Address alone, or an employer nobody can tell or that really changed, makes no other W-2. */
export function judgeCopy(c: CopyFacts): EarlierCopy {
  if (!c.readable) return "unreadable";
  if (c.figures === "same" && c.employer !== "wrong" && !c.identityChanged) return "same";
  return c.byFilingDay ? "different_before" : "different_after";
}

/** What the employee has, from the copies that reached them; null: none did. */
export function heldW2(copies: readonly CopyFacts[]): HeldW2 | null {
  if (copies.length === 0) return null;
  const unclear = (c: CopyFacts) =>
    c.figures === "ein" ||
    c.employer === "not_known" ||
    c.employer === "other" ||
    ["unreadable", "different_after"].includes(judgeCopy(c));
  if (copies.some(unclear)) return "unknown";
  return copies.some((c) => judgeCopy(c) === "different_before") ? "different_before" : "filed";
}

// ---------------------------------------------------------------------------
// The owner's own copies of the filed W-2
// ---------------------------------------------------------------------------

/** What decides whether the owner may record that they gave an employee their own copies. */
export interface OwnCopyFacts {
  yearFiled: boolean;
  now: AsFiledNow;
  delivered: boolean;
  /** In some revision of the filing, or there is a W-2 of theirs now. */
  known: boolean;
  /** An own copy, or a copy printed as filed, is on record as given. */
  recorded: boolean;
  /** AsFiledFacts.conflicting. */
  conflicting: boolean;
  /** The email about their posted W-2 failed. */
  noticeFailed: boolean;
  /** The copies that reached them, next to the filed W-2. */
  earlier: readonly EarlierCopy[];
}

/** null: own copies may be recorded. The first rule that matches decides. */
export function mayRecordOwnCopy(f: OwnCopyFacts): AsFiledRefusal | null {
  if (!f.yearFiled) return "w2_year_not_filed";
  if (!f.known) return "w2_not_in_filing";
  if (f.recorded) return "w2_already_given";
  if (f.now === "matches") return "w2_matches_filing";
  const isOpen = f.conflicting || !f.delivered || f.noticeFailed || markFor(f.earlier);
  return isOpen ? null : "w2_already_given";
}

/**
 * What the owner confirms about their own copies, in the order to ask it.
 * `perRevision`: the employee's copies next to each revision that has them, one
 * list per revision; only the latest one's unless the revisions conflict. Nobody
 * can tell which revision SSA has, so CORRECTED is asked when all of them need it.
 */
export function ownCopyQuestions(perRevision: readonly (readonly EarlierCopy[])[]): string[] {
  const isMarked = perRevision.length > 0 && perRevision.every(markFor);
  return [OWN_COPIES_AS_FILED, ...(isMarked ? [CORRECTED_WRITTEN] : [])];
}

/**
 * The revisions conflict and the employee has a W-2, so whether the own copies
 * need CORRECTED depends on what is on it. Not when one of their W-2s is from after
 * the filing and differs from any revision: such an error takes a Form W-2c.
 */
export function needsMarkHint(perRevision: readonly (readonly EarlierCopy[])[]): boolean {
  const copies = perRevision.flat();
  return copies.length > 0 && !copies.includes("different_after") && !perRevision.every(markFor);
}

/** Why support has to look at it, whatever else keeps the W-2 from being printed; null: it needn't. */
export function supportReason(f: AsFiledFacts, gotAnotherAfter: boolean): AsFiledSupport | null {
  if (f.onlyInEarlierRevision || f.conflicting) return "w2_revisions_differ";
  return gotAnotherAfter ? "w2_changed_after_filing" : null;
}

/** When somebody's employment ended. ISO dates. */
export interface EmploymentEnds {
  isTerminated: boolean;
  /** null: still employed, or no date is on file. */
  terminationDate: string | null;
  /** Every end that was ever recorded, also one before they came back. */
  recorded: readonly string[];
}

/**
 * The first day a W-2 of `taxYear` can have been handed over: December 1 to
 * somebody who works there, and from the first day their employment ended in the
 * year to somebody who left in it.
 */
export function firstDayOfOwnCopy(taxYear: number, e: EmploymentEnds): string {
  const { isTerminated, terminationDate } = e;
  const newYear = `${taxYear}-01-01`;
  const lastDay = `${taxYear}-12-31`;
  if (isTerminated && (terminationDate === null || terminationDate < newYear)) return newYear;
  const leftByYearEnd = isTerminated && terminationDate !== null && terminationDate <= lastDay;
  const ends = [...e.recorded, ...(terminationDate === null ? [] : [terminationDate])];
  const days = [
    ...ends.filter((d) => d >= newYear && d <= lastDay),
    ...(leftByYearEnd ? [] : [`${taxYear}-12-01`]),
  ];
  return days.reduce((a, b) => (b < a ? b : a));
}
