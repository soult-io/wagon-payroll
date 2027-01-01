/**
 * PAY-317: the owner's own copies of a filed W-2 on the W-2/W-3 page: for whom
 * they can be recorded, and what the page says once they are. Every string of
 * the rows and messages. Pure. The windows: w2-own-copy-window.ts.
 */

import {
  type AsFiledEntry,
  asFiledRefusalText,
  CORRECTED_WRITTEN,
  type DuePhase,
  type FiledCorrectionState,
  type GivenDiffersEntry,
  joinLabels,
  MARK_OWN_COPIES,
  noRecordForText,
  olderCopyRecordText,
  type OwnCopyEntry,
  type OwnCopyGivenEntry,
} from "@payroll/shared";
import type { UndeliveredNotice } from "./api";
import { CONTACT_SUPPORT_TEXT } from "./ein-not-recorded-copy";
import {
  type AsFiledActions,
  changedAfterFilingText,
  DIFFERENT_LEAD,
  DIFFERENT_TAG,
  doThis,
  givenRecordChangedText,
} from "./w2-as-filed-rows";
import { onlineForSupportText } from "./w2-employer-copy";

interface Person {
  employeeId: number;
  legalName: string;
}

// ------------------------------------------------------------------ before recording

export const needsCorrected = ({ ask }: Pick<OwnCopyEntry, "ask">): boolean =>
  ask.includes(CORRECTED_WRITTEN);

/** The button for the owner's own copies, with the lines above it. */
export interface OwnCopyAction {
  entry: OwnCopyEntry;
  lines: string[];
  /** The only button there; else another one comes first. */
  isOnly: boolean;
}

/** An older W-2 of this app isn't the filed one. */
export const gotOlderW2Text = (name: string): string =>
  `${name} got a W-2 from this app before you filed, and it may have shown different details.`;
const writeCorrectedText = (name: string): string =>
  `${gotOlderW2Text(name)} Write CORRECTED on your own copies B, C and 2 before you give or mail them.`;
/** Our records of the filing differ, so the owner has to compare. */
export const MARK_HINT =
  "If anything except the employee's address is different from the W-2 they already had, write CORRECTED on copies B, C and 2.";

function recordItText({ legalName: name, support }: OwnCopyEntry, notInFiling: boolean): string {
  if (support) {
    return `Contact support first. Once you've given or mailed ${name} your own copies of the W-2 you filed, record it here.`;
  }
  return notInFiling
    ? `Did you file a W-2 for ${name}, and give or mail them your own copies of it? Record it here.`
    : `Gave or mailed ${name} your own copies of the W-2 you filed? Record it here.`;
}

/** `saysCorrected`: a text above it says to write CORRECTED already. */
export function ownCopyAction(
  entry: OwnCopyEntry,
  o: { notInFiling: boolean; saysCorrected: boolean; isOnly: boolean },
): OwnCopyAction {
  const corrected =
    needsCorrected(entry) && !o.saysCorrected ? [writeCorrectedText(entry.legalName)] : [];
  const hint = entry.markHint ? [MARK_HINT] : [];
  return {
    entry,
    lines: [...corrected, ...hint, recordItText(entry, o.notInFiling)],
    isOnly: o.isOnly,
  };
}

/** The text about a W-2 they have says to write CORRECTED on the next copies. */
export const saysCorrected = (e: GivenDiffersEntry | undefined): boolean =>
  e?.has === "different_before" && e.recordChanged !== true && e.changedAfter !== true;

/** They got another W-2 after the filing, and the text that says so is part of what the button is about. */
export const isAfterAnother = ({ entry }: OwnCopyAction): boolean =>
  entry.support === "w2_changed_after_filing";

// ------------------------------------------------------------------ not in the W-2 list

/** An employee without a row whom neither the note nor the message about failed emails names. */
export interface NotInListPerson extends Person {
  /** What the server says about a print; undefined: they have a W-2. */
  actions: AsFiledActions | undefined;
  own: OwnCopyAction | undefined;
  /** In the place of the row's text. */
  text: string | null;
}

interface Due {
  year: number;
  dueDate: string;
  phase: DuePhase;
}

/** Somebody who has a W-2 and no row: what to do stands where the row would say it. */
export function personWithoutRow(
  own: OwnCopyAction,
  { year, dueDate, phase }: Due,
): NotInListPerson {
  const { employeeId, legalName: name, support } = own.entry;
  const person = { employeeId, legalName: name, actions: undefined, own };
  if (support === "w2_revisions_differ") {
    return { ...person, text: givenRecordChangedText(name, year) };
  }
  if (support === "w2_changed_after_filing") {
    return { ...person, text: changedAfterFilingText(name, year) };
  }
  if (!needsCorrected(own.entry)) return { ...person, text: null };
  return {
    ...person,
    // This says to write CORRECTED, so the line about it above the button goes.
    own: { ...own, lines: own.lines.slice(-1) },
    text: `Give ${name} copies B, C and 2 of the W-2 you filed, and write CORRECTED on them first. ${doThis(phase, dueDate)} If you don't have them, contact support.`,
  };
}

/** Somebody who was given a W-2 and whose record changed; []: another entry, or one with a row. */
export function personWithChangedRecord(
  { employeeId, legalName, recordChanged }: GivenDiffersEntry,
  year: number,
): NotInListPerson[] {
  if (!recordChanged || legalName === undefined) return [];
  const text = givenRecordChangedText(legalName, year);
  return [{ employeeId, legalName, actions: undefined, own: undefined, text }];
}

const hasOlderCopy = ({ actions, own }: NotInListPerson): boolean =>
  actions?.entry.olderCopy === true || (own !== undefined && needsCorrected(own.entry));

/** What is on record about them; nothing about somebody who did get a W-2, unless it is an older one. */
function recordTexts(people: readonly NotInListPerson[]): string[] {
  const older = people.filter(hasOlderCopy).map((p) => p.legalName);
  const none = people.filter((p) => p.actions && !hasOlderCopy(p)).map((p) => p.legalName);
  const ofNone =
    none.length === 1
      ? "We have no record that we sent them the W-2 you filed, or that you marked it as given."
      : "We have no record that we sent them the W-2s you filed, or that you marked them as given.";
  const isEverybody = none.length === people.length;
  return [
    ...(none.length === 0 ? [] : [isEverybody ? ofNone : noRecordForText(none, false)]),
    ...(older.length === 0 ? [] : [olderCopyRecordText(older)]),
  ];
}

export function notInListTexts(
  people: readonly NotInListPerson[],
  { year, dueDate, phase }: Due,
): string[] {
  const names = joinLabels(people.map((p) => p.legalName));
  const one = people.length === 1;
  const who = one
    ? `${names} was in our record of the W-2s you filed, but this app has no ${year} W-2 for them now.`
    : `${names} were in our record of the W-2s you filed, but this app has no ${year} W-2s for them now.`;
  const lead = [who, ...recordTexts(people)].join(" ");
  const printable = people.filter((p) => p.actions?.canPrint).map((p) => p.legalName);
  if (printable.length === 0) return [lead];
  const select = one ? "Select" : `For ${joinLabels(printable)}, select`;
  return [
    lead,
    `${select} Print W-2 as filed, give or mail the copies, then select Mark given on paper. ${doThis(phase, dueDate)}`,
  ];
}

// ------------------------------------------------------------------ the message about failed emails

/** How to record it; null: it can't be recorded for any of them. `hasRow`: in the W-2 list. */
export function recordUndeliveredText(
  notices: readonly UndeliveredNotice[],
  isOpen: (employeeId: number) => boolean,
  hasRow: (employeeId: number) => boolean,
): string | null {
  const open = notices.filter((n) => isOpen(n.employeeId));
  if (open.length === 0) return null;
  const next = open.length === 1 ? "next to their name" : "next to each name";
  const where = open.some((n) => hasRow(n.employeeId))
    ? `${next} in the list below`
    : "below this text";
  return `Once you've given or mailed them, select ${MARK_OWN_COPIES} ${where}.`;
}

// ------------------------------------------------------------------ former employees, "Paper copy"

interface FormerPaper {
  name: string;
  year: number;
  hasRow: boolean;
  entry: AsFiledEntry | undefined;
  own: OwnCopyEntry | undefined;
  /** The ordinary "Mark handed on paper" isn't open. */
  isClosed: boolean;
}

/** In place of "Mark handed on paper"; null: the button. */
export function formerPaperText(f: FormerPaper): string | null {
  const { name, year, hasRow, entry, own } = f;
  const heading = `"${name}'s ${year} W-2" further up on this page`;
  const nextToName = "next to their name in the list below";
  if (entry?.print) {
    const printed =
      "You printed their W-2 as filed, and it isn't marked as given yet. If you gave or mailed them that print,";
    return hasRow
      ? `${printed} select Mark given on paper ${nextToName}.`
      : `${printed} find ${heading} and select Mark given on paper.`;
  }
  if (entry?.canPrint) {
    const then = "Give or mail it, then select Mark given on paper there.";
    return hasRow
      ? `If they need a paper copy, select Print W-2 as filed ${nextToName}. ${then}`
      : `If they need a paper copy, find ${heading} and select Print W-2 as filed. ${then}`;
  }
  if (!f.isClosed) return null;
  const give = "If they need a paper copy, give them copies B, C and 2 of the W-2 you filed.";
  if (!own) return give;
  const mark = needsCorrected(own) ? " Write CORRECTED on them first." : "";
  return `${give}${mark} Then select ${MARK_OWN_COPIES} ${hasRow ? nextToName : `under ${heading}`}.`;
}

// ------------------------------------------------------------------ after recording

/** Checks, when the W-2 here isn't the filed one, or nobody can tell. */
export const MAY_NOT_MATCH_TAG = "May not match what you filed";
/** Delivery. `on`: as the page writes dates. */
export const ownCopiesGivenText = (on: string): string => `Own copies given ${on}`;
/** The id of the heading of the section about employees without a row. */
export const OWN_NOT_IN_LIST_ID = "w2-own-copies-not-in-list";
export const OWN_NOT_IN_LIST_HEADING = "Own copies given to employees who aren't in the W-2 list";
export const TAKE_BACK = "Take back this record";

/** What the page shows for an employee with own copies on record. */
export interface OwnCopyRecord {
  entry: OwnCopyGivenEntry;
  text: string;
  messages: string[];
  /** What is still to do, as a tag; null: nothing. */
  todo: string | null;
  /** The W-2 here may be another one. */
  differs: boolean;
  /** The W-2 here matches the filing, but a message asks the owner to look, so Checks can't say there is no problem. */
  checkFirst: boolean;
}

function recordMessages(
  { legalName: name, support, recordChanged }: OwnCopyGivenEntry,
  year: number,
  isOnlineForSupport: boolean,
): string[] {
  if (support === "w2_revisions_differ") {
    const { reason } = asFiledRefusalText(support, { name, year });
    return [
      `${reason} You still need to contact support, even though you recorded your own copies.`,
    ];
  }
  const gotAnother = `${name} got a different W-2 from this app after you filed. Check the W-2 you filed. If it's right, ask ${name} to use that one for their tax return, not the later one from this app. If the name, SSN, EIN, a state number, an amount, or a code or checkbox on the W-2 you filed is wrong, they need a Form W-2c (a corrected W-2), which this app doesn't make. Either way, contact support.`;
  const changed = `Our record of the filing changed for ${name} after you recorded your own copies. Compare the copies you gave them with the W-2 you filed. If they're the same, and the W-2 you filed was right, you don't need to do anything about this message. If they aren't, if it was wrong, or if you're not sure, contact support.`;
  return [
    ...(support === "w2_changed_after_filing" ? [gotAnother] : []),
    ...(isOnlineForSupport ? [onlineForSupportText(name)] : []),
    ...(recordChanged ? [changed] : []),
  ];
}

/** PAY-303: the app posts the corrected W-2 in place of the one that went online. */
const postedTooText = (name: string): string =>
  `${name} also got a different W-2 online, so the corrected one has to go online too. We'll post it and email them, usually by the next morning. You don't need to do anything for that.`;

/** `online`: what corrects the W-2 that went online. */
export function ownCopyRecord(
  entry: OwnCopyGivenEntry,
  { year, online }: { year: number; online: FiledCorrectionState | undefined },
): OwnCopyRecord {
  const { legalName: name } = entry;
  // The entry's own reason says more.
  const isOnlineForSupport = online === "support" && !entry.support;
  const toCheck = recordMessages(entry, year, isOnlineForSupport);
  return {
    entry,
    text: `You recorded that you gave ${name} your own copies of the W-2 you filed. We don't have a copy of them, so keep yours. Don't give ${name} another W-2 from this app.`,
    messages: online === "to_post" ? [...toCheck, postedTooText(name)] : toCheck,
    todo: entry.support || isOnlineForSupport ? CONTACT_SUPPORT_TEXT : null,
    differs: entry.now === "differs",
    checkFirst: entry.now === "matches" && toCheck.length > 0,
  };
}

/** Above the list: which rows the text about Form W-2c is for; null: none. */
export function differentLead(rows: { differing: boolean; own: boolean }): string | null {
  if (rows.differing && rows.own) {
    return `For employees marked "${DIFFERENT_TAG}" or "${MAY_NOT_MATCH_TAG}":`;
  }
  if (rows.own) return `For employees marked "${MAY_NOT_MATCH_TAG}":`;
  return rows.differing ? DIFFERENT_LEAD : null;
}
