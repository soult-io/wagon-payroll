/**
 * PAY-317: the W-2 list of a filed year: whose W-2 can be printed as it was
 * filed or recorded as given, who was given it, and who has a W-2 while the one
 * here differs from the filing. Every string of the rows and of the messages
 * around the list. Pure. The windows: w2-as-filed-print.ts, w2-as-filed-given.ts.
 */

import {
  type AsFiledEntry,
  asFiledRefusalLine,
  asFiledRefusalText,
  daysUntil,
  type DuePhase,
  duePhase,
  fileByText,
  type GivenAsFiledEntry,
  type GivenDiffersEntry,
  joinLabels,
  longIsoDate,
} from "@payroll/shared";
import type { UndeliveredNotice, W2FiguresRow } from "./api";
import { onlineForSupportReason } from "./w2-employer-copy";
import { undeliveredNoticesText } from "./w2-filing";

export const PRINT_AS_FILED = "Print W-2 as filed";
export const MARK_GIVEN = "Mark given on paper";
export const PRINT_AGAIN = "Print this copy again";

/** Where the buttons of a W-2 are: a table cell, under the name on a phone, or a message at the top. */
export type AsFiledPlace = "documents" | "name" | "top";
export const asFiledButtonId = (
  action: "print" | "given",
  place: AsFiledPlace,
  employeeId: number,
): string => `w2-as-filed-${action}-${place}-${employeeId}`;

// ------------------------------------------------------------------ who may need one

/** What a row, or a message at the top, shows for an employee who may need the W-2 as filed. */
export interface AsFiledActions {
  entry: AsFiledEntry;
  /** Why it isn't printed; null when it can be, or when the note says it. */
  refusal: string | null;
  /** Above the buttons. */
  help: string | null;
  canPrint: boolean;
  /** A print can be recorded as given. */
  canMark: boolean;
}

const PRINTS_FILED = "This prints the details we recorded as filed, not today's.";
const PRINTS_FILED_ON_HOLD =
  "The W-2 here is on hold, but you can print the one we recorded as filed.";
const RECORD_CHANGED_AFTER_PRINT =
  "Our record of the filing changed after you printed this W-2. If you already gave them that print, select Mark given on paper. If you didn't, don't give it out. Contact support.";
const IF_GIVEN =
  "If you already gave them the copy from Print W-2 as filed, select Mark given on paper.";

/** `named`: the note at the top names them, with the reason. null: nothing to show. */
export function asFiledActions(
  entry: AsFiledEntry,
  { named, year }: { named: boolean; year: number },
): AsFiledActions | null {
  const { legalName: name, reason, state } = entry;
  const canMark = entry.print !== undefined;
  if (entry.canPrint) {
    const help = entry.now === "on_hold" ? PRINTS_FILED_ON_HOLD : PRINTS_FILED;
    return { entry, refusal: null, help, canPrint: true, canMark };
  }
  const changed = reason === "w2_revisions_differ" || reason === "w2_not_in_filing";
  if (canMark && changed) {
    return {
      entry,
      refusal: null,
      help: RECORD_CHANGED_AFTER_PRINT,
      canPrint: false,
      canMark,
    };
  }
  // With the ordinary print open, the row says what to compare first.
  const isSaid =
    named ||
    entry.ordinary === true ||
    reason === undefined ||
    (canMark && reason === "w2_matches_filing");
  const refusal = isSaid ? null : asFiledRefusalLine(reason, { name, year, state });
  if (refusal === null && !canMark) return null;
  return { entry, refusal, help: canMark ? IF_GIVEN : null, canPrint: false, canMark };
}

/** Delivery after a print. `on`: as the page writes dates. */
export const printedAsFiledText = (on: string): string =>
  `Printed as filed ${on}. Not marked as given yet`;
/** Delivery once it is recorded. */
export const givenAsFiledText = (on: string): string => `Given on paper ${on}, as filed`;

/** Under Copy D while the W-2 as filed is what the employee gets. */
export const COPY_D_IS_TODAYS =
  "Copy D shows today's details, not the ones you filed. Don't use it to check the print, and don't give it out.";
export const isCopyDOther = ({ canPrint, canMark, entry }: AsFiledActions): boolean =>
  canPrint || (canMark && entry.now !== "matches");

export const w2Label = (name: string, year: number): string => `${name}'s ${year} W-2`;

// ------------------------------------------------------------------ who has one

/** Checks, when the W-2 here isn't the one that was filed or given. */
export const DIFFERENT_TAG = "Different from what you filed";
/** Delivery, when the employee needs the owner's own copies. */
export const NEEDS_FILED_TAG = "Needs the W-2 you filed";

/** What a row shows for an employee who has a W-2 that this app may not replace. */
export interface GivenCopy {
  employeeId: number;
  legalName: string;
  text: string | null;
  /** The text is about the copy to print again, so a screen reader says it with that button. */
  isAboutReprint: boolean;
  /** The copy they have can be printed again. */
  canReprint: boolean;
  /** They were given it on paper, so a second one takes a mark by hand. */
  reissued: boolean;
  /** The W-2 here is another one. */
  differs: boolean;
  /** Checks says not to give out a W-2 yet, on either channel. */
  checkFirst: boolean;
  needsFiled: boolean;
}

export const reissuedText = (name: string): string =>
  `Did ${name} lose the copy you gave them? Write REISSUED STATEMENT on the new copies B, C and 2 before you hand them over.`;

const RECORD_CHANGED =
  "Our record of the filing changed after you gave them this W-2. One of our records may be wrong, or you filed a Form W-2c (a corrected W-2) for them. Don't give them another W-2 from this app. Contact support.";
const NOT_WHAT_THEY_HAVE =
  "The W-2 here is different from the one you filed and gave them. If the name, SSN, EIN, a state number, an amount, or a code or checkbox on what you filed was wrong, they need a Form W-2c (a corrected W-2), which this app doesn't make.";

/** An employee who was given the W-2 as filed. */
export function givenAsFiledCopy(e: GivenAsFiledEntry): GivenCopy {
  const differing = e.differsNow ? NOT_WHAT_THEY_HAVE : null;
  return {
    employeeId: e.employeeId,
    legalName: e.legalName,
    text: e.recordChanged ? RECORD_CHANGED : differing,
    isAboutReprint: false,
    canReprint: !e.recordChanged,
    reissued: true,
    differs: e.differsNow,
    checkFirst: false,
    needsFiled: false,
  };
}

/** The last day, ISO, of the 30 after our email failed. */
function lastDayAfter(failedOn: string): string {
  const d = new Date(`${failedOn.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 30);
  return d.toISOString().slice(0, 10);
}

/** Ends "as soon as you can"; empty once those 30 days are over. */
const thirtyDayLimit = (failedOn: string, today: string): string =>
  lastDayAfter(failedOn) < today ? "" : ", and no later than 30 days after the email failed";

/** The earliest of these ISO dates: the W-2's due date and the last days after failed emails. */
const actBy = (dueDate: string, ...lastDays: readonly string[]): string =>
  lastDays.reduce((a, b) => (b < a ? b : a), dueDate);

/**
 * By when to act: the W-2's due date, or 30 days after our email failed if that
 * is earlier. Once those 30 days are over, only "as soon as you can".
 */
function bouncedBy(
  dueDate: string,
  failedOn: readonly (string | undefined)[],
  today: string,
): string {
  const days = failedOn.flatMap((on) => (on === undefined ? [] : [lastDayAfter(on)]));
  const by = actBy(dueDate, ...days);
  const isOver = days.some((day) => day < today);
  return {
    before: `by ${longIsoDate(by)}`,
    on: "today",
    late: isOver
      ? "as soon as you can"
      : "as soon as you can, and no later than 30 days after our email failed",
  }[duePhase(daysUntil(by, today))];
}

/**
 * PAY-303: their email failed, and we post the corrected W-2 with a new email. When
 * to give it on paper if that doesn't help: the limit is the W-2's due date, then
 * the 30th day after the email failed.
 */
function willBePostedText(
  { legalName: name, failedOn }: UndeliveredNotice,
  { year, dueDate, today }: DueContext & { year: number },
): string {
  const post = `${name} didn't get the email that their ${year} W-2 is ready (email failed ${longIsoDate(failedOn)}). We'll post a corrected W-2 and email them again, usually by the next morning.`;
  const lastDay = lastDayAfter(failedOn);
  const by = actBy(dueDate, lastDay);
  if (today === by || today === lastDay) {
    return `${post} Don't wait for that. Give them the corrected W-2 on paper today.`;
  }
  const when =
    today < by ? `by ${longIsoDate(by)}` : `as soon as you can${thirtyDayLimit(failedOn, today)}`;
  return `${post} If this message is still here after that, give them the corrected W-2 on paper ${when}.`;
}

const doThis = (phase: DuePhase, dueDate: string): string =>
  `Do this ${fileByText(phase, dueDate)}.`;

const CANT_RECORD = "We can't record that here yet, so this message stays.";
const OLDER_W2 =
  "They also have an older W-2 with different details, so write CORRECTED on the copies first.";
const DIFFERENT_HERE = "The W-2 here is different from the one you filed, so don't give it out.";

interface DueContext {
  /** ISO dates. */
  dueDate: string;
  today: string;
}

function givenDiffersText(
  { has, bounced }: GivenDiffersEntry,
  name: string,
  { dueDate, today, failedOn }: DueContext & { failedOn: string | undefined },
): string {
  if (bounced) {
    const by = bouncedBy(dueDate, [failedOn], today);
    const text = `Our email telling ${name} that their W-2 is ready didn't arrive, so they may not have it. The W-2 here is different from the one you filed, so we can't print it. Give ${name} copies B, C and 2 of the W-2 you filed ${by}. If you don't have them, contact support. ${CANT_RECORD}`;
    return has === "different_before" ? `${text} ${OLDER_W2}` : text;
  }
  switch (has) {
    case "filed":
      return `${DIFFERENT_HERE} The amounts and state boxes on the W-2 ${name} already has are the ones you filed. If the name and Social Security number on it are too, you don't need to give them another copy. If they aren't, contact support.`;
    case "different_before":
      return `The W-2 ${name} has is different from the one you filed. The W-2 here is different too, so we can't print it. Give ${name} copies B, C and 2 of the W-2 you filed, and write CORRECTED on them first. ${doThis(duePhase(daysUntil(dueDate, today)), dueDate)} If you don't have them, contact support. ${CANT_RECORD}`;
    default:
      return `${DIFFERENT_HERE} The W-2 ${name} has may be different too. Compare it with the one you filed. If they're the same, you don't need to give them another copy. If not, or if you can't compare them, contact support.`;
  }
}

/**
 * Our record of their filed W-2 was changed later, or no longer has them, and
 * the W-2 here can't be printed for them: only support can say what is right.
 */
export function isRecordChanged(e: GivenDiffersEntry | AsFiledEntry): boolean {
  if ("legalName" in e) return e.reason === "w2_revisions_differ" && e.ordinary !== true;
  return e.recordChanged === true;
}

const NO_NEW_W2 = "Don't give them a new W-2 from this app.";
const recordChangedReason = (name: string, year: number): string =>
  asFiledRefusalText("w2_revisions_differ", { name, year }).reason;

/** isRecordChanged, for somebody who was given a W-2: the reason and the next step. */
const givenRecordChangedText = (name: string, year: number): string =>
  `${recordChangedReason(name, year)} ${NO_NEW_W2} Contact support.`;

/** The text for isRecordChanged; an entry with a name is about somebody who was given nothing. */
export const recordChangedText = (
  e: GivenDiffersEntry | AsFiledEntry,
  name: string,
  year: number,
): string =>
  "legalName" in e
    ? asFiledRefusalLine("w2_revisions_differ", { name, year })
    : givenRecordChangedText(name, year);

/** Somebody for support whose email about the W-2 failed. `reason`: why, and what not to do. */
function failedForSupportText(
  { legalName: name, failedOn }: UndeliveredNotice,
  reason: string,
  { year, today }: { year: number; today: string },
): string {
  return `${name} didn't get the email that their ${year} W-2 is ready (email failed ${longIsoDate(failedOn)}). ${reason} Contact support right away. If we can't reach ${name} by email, tell them by mail or in person as soon as you can${thirtyDayLimit(failedOn, today)}.`;
}

/** They downloaded another W-2 after the filing, and no W-2 can be printed for them: support decides. */
export const isChangedAfterFiling = (e: AsFiledEntry): boolean =>
  !e.canPrint && e.reason === "w2_changed_after_filing" && e.ordinary !== true;

/** The text for isChangedAfterFiling. */
export const changedAfterFilingText = (name: string, year: number): string =>
  asFiledRefusalLine("w2_changed_after_filing", { name, year });

/** An employee who has another W-2, while the one here differs from the filing. */
export function givenDiffersCopy(
  e: GivenDiffersEntry,
  row: Pick<W2FiguresRow, "legalName" | "furnished">,
  due: DueContext & { year: number; failedOn: string | undefined },
): GivenCopy {
  const { legalName } = row;
  const changed = isRecordChanged(e);
  return {
    employeeId: e.employeeId,
    legalName,
    text: changed
      ? givenRecordChangedText(legalName, due.year)
      : givenDiffersText(e, legalName, due),
    isAboutReprint: !changed,
    canReprint: !changed && e.has === "filed" && e.canReprint && !e.bounced,
    reissued: row.furnished === "paper",
    differs: !changed,
    checkFirst: changed,
    needsFiled: !changed && (e.bounced || e.has === "different_before"),
  };
}

/** Above the list, while a row has another W-2 than the filing. */
export const DIFFERENT_LEAD = 'For employees marked "Different from what you filed":';
export const DIFFERENT_W2C_TEXT =
  "If the name, SSN, EIN, a state number, an amount, or a code or checkbox on what you filed was wrong, they also need a Form W-2c (a corrected W-2), which this app doesn't make. Send it to SSA too, with a Form W-3c. If only the state or local boxes (15 to 20) were wrong, don't send it to SSA. Ask the state or local tax agency whether it wants one. If the EIN was wrong, SSA needs two sets of Forms W-2c and W-3c. If you have questions, call SSA at 800-772-6270.";

// ------------------------------------------------------------------ messages around the list

/** The id of the heading of the message about employees without a row. */
export const NOT_IN_LIST_ID = "w2-not-in-list";
export const NOT_IN_LIST_HEADING = "Not in the W-2 list below";

export function notInListTexts(
  entries: readonly AsFiledEntry[],
  { year, dueDate, phase }: { year: number; dueDate: string; phase: DuePhase },
): string[] {
  const names = joinLabels(entries.map((e) => e.legalName));
  const who =
    entries.length === 1
      ? `${names} was in our record of the W-2s you filed, but this app has no ${year} W-2 for them now. We have no record that we sent them one or that you marked one as given.`
      : `${names} were in our record of the W-2s you filed, but this app has no ${year} W-2s for them now. We have no record that we sent them one or that you marked one as given.`;
  const printable = entries.filter((e) => e.canPrint);
  if (printable.length === 0) return [who];
  const select =
    entries.length === 1
      ? "Select"
      : `For ${joinLabels(printable.map((e) => e.legalName))}, select`;
  return [
    who,
    `${select} Print W-2 as filed, give or mail the copies, then select Mark given on paper. ${doThis(phase, dueDate)}`,
  ];
}

function cantPrintUndelivered(
  notices: readonly UndeliveredNotice[],
  { year, by }: { year: number; by: string },
): string {
  const n = notices.length;
  const names = failedNames(notices).join(", ");
  const rest = `${by}. If you don't have them, contact support. ${CANT_RECORD}`;
  return n === 1
    ? `1 employee didn't get the email that their ${year} W-2 is ready: ${names}. We can't print the W-2 you filed for them here. Give them copies B, C and 2 of the W-2 you filed ${rest}`
    : `${n} employees didn't get the email that their ${year} W-2 is ready: ${names}. We can't print the W-2s you filed for them here. Give each of them copies B, C and 2 of the W-2 you filed ${rest}`;
}
const failedNames = (notices: readonly UndeliveredNotice[]): string[] =>
  notices.map((u) => `${u.legalName} (email failed ${longIsoDate(u.failedOn)})`);

/**
 * The employees whose "your W-2 is ready" email failed. In a filed year (from
 * 2026) those whose W-2 can't be printed here have their own paragraph, and so
 * have the `differing`: their packet could be a copy other than the filed one.
 * The `changed` are for support, each with the reason. The `reposted` get a
 * corrected W-2 online with a new email, so paper comes second. The
 * `onlineForSupport` have a W-2 online that only support can correct.
 */
export function undeliveredTexts(
  notices: readonly UndeliveredNotice[],
  {
    year,
    filed,
    differing,
    changed,
    reposted,
    onlineForSupport,
    dueDate,
    today,
  }: DueContext & {
    year: number;
    filed: boolean;
    differing: ReadonlySet<number>;
    changed: ReadonlySet<number>;
    reposted: ReadonlySet<number>;
    onlineForSupport: ReadonlySet<number>;
  },
): string[] {
  const rest: UndeliveredNotice[] = [];
  const own: string[] = [];
  for (const u of notices) {
    const { employeeId: id, legalName: name } = u;
    if (changed.has(id)) {
      const reason = `${recordChangedReason(name, year)} ${NO_NEW_W2}`;
      own.push(failedForSupportText(u, reason, { year, today }));
    } else if (onlineForSupport.has(id)) {
      own.push(failedForSupportText(u, onlineForSupportReason(name), { year, today }));
    } else if (reposted.has(id)) {
      own.push(willBePostedText(u, { year, dueDate, today }));
    } else rest.push(u);
  }
  const refused = filed
    ? rest.filter((u) => u.canPrint === false || differing.has(u.employeeId))
    : [];
  const others = undeliveredNoticesText(
    failedNames(rest.filter((u) => !refused.includes(u))),
    year,
  );
  const failedOn = refused.map((u) => u.failedOn);
  return [
    ...(others === null ? [] : [others]),
    ...(refused.length === 0
      ? []
      : [cantPrintUndelivered(refused, { year, by: bouncedBy(dueDate, failedOn, today) })]),
    ...own,
  ];
}

/** The introduction of the former employees who can still get the W-2 online. */
export function formerIntroText(filed: boolean): string {
  const paper = filed
    ? "If someone can't sign in, give them a paper copy, then select Mark handed on paper. If that button isn't there, follow the text in its place."
    : "If someone can't sign in, give them a paper copy and select Mark handed on paper.";
  return `These people no longer work here. A W-2 you gave them online must stay online through the date shown, so they can still sign in to download it. If someone shows Locked out, unlock them under Settings → Users. ${paper}`;
}
/** In place of "Mark handed on paper". */
export const FORMER_GIVE_FILED =
  "If they need a paper copy, give them copies B, C and 2 of the W-2 you filed. We can't record that here yet.";
