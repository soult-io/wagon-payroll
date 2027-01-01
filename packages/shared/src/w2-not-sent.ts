/**
 * PAY-316: a filed year's W-2s that the app doesn't send, because they don't
 * match the filing. What the W-2/W-3 page and the email to the owner say about
 * them, from one source, so the two never disagree. Plain sentences, no HTML:
 * names, the year, dates and reasons only. Pure.
 *
 * Sources: 2026 General Instructions for Forms W-2 and W-3, p. 6 and 27 to 30
 * (https://www.irs.gov/pub/irs-pdf/iw2w3.pdf); 26 CFR 31.6051-1.
 */

import { joinLabels } from "./ui-labels.js";
import type { AsFiledEntry } from "./w2-as-filed.js";
import { asFiledRefusalLine } from "./w2-as-filed-copy.js";
import { longIsoDate, W2_CONSENT_GATE_FROM_TAX_YEAR } from "./w2-access.js";

/**
 * Why the W-2 of an employee can't go out as the one that was filed.
 * "not_in_filing": the filing has W-2s, but none for them. "ein_not_recorded":
 * nobody can say with which EIN it was filed. "differs": anything else, also
 * when nobody can tell (no figures on file, or a row or copy that fails its hash).
 */
export type FiledMismatch = "not_in_filing" | "ein_not_recorded" | "differs";

/** Before, on or after the day the W-2s are due. */
export type DuePhase = "before" | "on" | "late";

/** Calendar days from `today` to `dueDate` (ISO dates); negative when late. */
export function daysUntil(dueDate: string, today: string): number {
  return Math.round((Date.parse(dueDate) - Date.parse(today)) / 86_400_000);
}

export function duePhase(daysLeft: number): DuePhase {
  if (daysLeft > 0) return "before";
  return daysLeft === 0 ? "on" : "late";
}

/** The texts of a filed year apply: from 2026, once the W-2/W-3 is marked filed. */
export function hasFiledTexts(year: number, filed: boolean): boolean {
  return filed && year >= W2_CONSENT_GATE_FROM_TAX_YEAR;
}

export interface W2NotSentEmployee {
  legalName: string;
  reason: FiledMismatch;
  /** In the filing, but the app has no W-2 for them now. */
  noW2Now: boolean;
  /** PAY-317: whether their W-2 can be printed as it was filed, or why not. */
  asFiled?: Pick<AsFiledEntry, "canPrint" | "reason" | "state" | "olderCopy">;
}

export interface W2NotSent<E extends W2NotSentEmployee = W2NotSentEmployee> {
  /** At least one, in the order to name them. */
  employees: readonly E[];
  year: number;
  /** ISO date the W-2s are due. */
  dueDate: string;
  phase: DuePhase;
  /** "Recompute worksheet" would only add the employees who are named here. */
  recomputeSafe: boolean;
}

/** The employees with one reason: why nothing is sent, and the numbered steps. */
export interface W2NotSentBlock<E extends W2NotSentEmployee = W2NotSentEmployee> {
  employees: readonly E[];
  /** Their names; null when everybody has the same reason. */
  heading: string | null;
  why: string[];
  /** []: `why` says what to do. */
  steps: string[];
}

/** The page and the email point to the same things in other words. */
interface Place {
  list: string;
  here: string;
  app: string;
  checkW2: string;
  recomputeOn: string;
  compareAt: string;
  /** The email leaves the W-2c steps to the page. */
  hasW2cSteps: boolean;
  /** How the employees leave the list once they are marked. */
  leaves: string;
  /** Where "Print W-2 as filed" is. */
  printButton: (block: readonly W2NotSentEmployee[]) => string;
  /** Where MARK_OWN_COPIES is, after "select Mark own copies as given". */
  ownButton: (people: readonly W2NotSentEmployee[], year: number) => string;
}

/** The button that records the owner's own copies. */
export const MARK_OWN_COPIES = "Mark own copies as given";

/** An employee without a W-2 now has no row, so their button is in the note. */
function ownButtonOnPage(people: readonly W2NotSentEmployee[], year: number): string {
  const noRow = people.filter((e) => e.noW2Now).map((e) => e.legalName);
  const one = people.length === 1;
  if (noRow.length === people.length) {
    return one ? `under "${noRow[0]}'s ${year} W-2" in this note` : "under each name in this note";
  }
  if (one) return "next to their name in the list below";
  const inNote = noRow.length > 0 ? `. For ${joinLabels(noRow)}, the button is in this note` : "";
  return `next to each name in the list below${inNote}`;
}

/** An employee without a W-2 now has no row, so their button is in the note. */
function printButtonOnPage(block: readonly W2NotSentEmployee[]): string {
  const noRow = block.filter((e) => e.noW2Now).map((e) => e.legalName);
  if (noRow.length === block.length) return "under these steps";
  return block.length === 1
    ? "next to their name in the list below"
    : "next to each name in the list below";
}
const PAGE: Place = {
  list: "in the list below",
  here: "here",
  app: "this app",
  checkW2: "check their W-2 here: select Download Copy D in the list below.",
  recomputeOn: "this page",
  compareAt: "here",
  hasW2cSteps: true,
  leaves: "They leave this list",
  printButton: (block) => `Select Print W-2 as filed ${printButtonOnPage(block)}.`,
  ownButton: ownButtonOnPage,
};
const EMAIL: Place = {
  list: "on the W-2/W-3 page",
  here: "in the app",
  app: "the app",
  checkW2: "check their W-2 in the app: open the W-2/W-3 page and select Download Copy D.",
  recomputeOn: "the W-2/W-3 page",
  compareAt: "there",
  hasW2cSteps: false,
  leaves: "They leave the list on that page",
  printButton: (block) =>
    `On the W-2/W-3 page, select Print W-2 as filed for ${block.length === 1 ? "them" : "each of them"}.`,
  ownButton: (people) => `on the W-2/W-3 page${people.length === 1 ? "" : " for each of them"}`,
};

const SOME_STATES_EARLIER = "Some states set an earlier date, especially for someone who has left.";
const NEEDS_W2C = "They also need a Form W-2c (a corrected W-2)";
/** What an employee gets when the W-2 in the app may not be the one that was filed. */
export const GIVE_COPIES =
  "the employee copies (B, C and 2) with the same amounts and EIN you sent";
const PAPER_NEEDS_W3 =
  "If you file on paper, send a Form W-3 with it. If you file online, you don't need to send one.";

/** Who needs a Form W-2c; the hold warning and the page's paper rows say it too. */
export const W2C_IF_SENT_WRONG =
  "If the name, SSN, EIN, an amount, or a code or checkbox on what you sent was wrong, they also need a Form W-2c (a corrected W-2), which this app doesn't make.";

/** How to file a W-2 that was left out. `by`: "by February 1, 2027", "today", … */
export function fileLeftOutW2Text(by: string, others: string): string {
  return `If the name, SSN, amounts and EIN are right, file it with SSA as a new Form W-2 ${by}. ${PAPER_NEEDS_W3} Don't use a Form W-2c, and don't send SSA ${others} again.`;
}

/** By when to file it: a late one as soon as the owner can. */
export function fileByText(phase: DuePhase, dueDate: string): string {
  return { before: `by ${longIsoDate(dueDate)}`, on: "today", late: "as soon as you can" }[phase];
}

function whyText(reason: FiledMismatch, one: boolean, { here }: Place): string {
  const ein = "We didn't record which EIN you filed with, and other details may be different too.";
  switch (reason) {
    case "not_in_filing":
      return one
        ? "We won't send it while they're not in our record of the W-2s you filed."
        : "We won't send them while these employees aren't in our record of the W-2s you filed.";
    case "ein_not_recorded":
      return one
        ? `We won't send it while we can't match it to the one you filed. ${ein}`
        : `We won't send them while we can't match them to the ones you filed. ${ein}`;
    case "differs":
      return one
        ? `We won't send it while the W-2 ${here} is different from the one you filed, or while we can't match the two.`
        : `We won't send them while the W-2s ${here} are different from the ones you filed, or while we can't match them.`;
  }
}

/** Nobody in the block has a W-2 in the app now. */
function noW2Text(one: boolean, year: number, { app, list }: Place): string {
  return one
    ? `We can't send it, because ${app} has no ${year} W-2 for them now. That's also why they aren't ${list}. Check whether the one you sent was right.`
    : `We can't send them, because ${app} has no ${year} W-2s for these employees now. That's also why they aren't ${list}. Check whether the ones you sent were right.`;
}

/** Only `lost` have none. */
function someWithoutW2Text(lost: readonly string[], year: number, { app, list }: Place): string {
  return lost.length === 1
    ? `${lost[0]} isn't ${list}, because ${app} has no ${year} W-2 for them now. Check whether the one you sent was right.`
    : `${joinLabels(lost)} aren't ${list}, because ${app} has no ${year} W-2s for them now. Check whether the ones you sent were right.`;
}

function whyOf(
  reason: FiledMismatch,
  block: readonly W2NotSentEmployee[],
  year: number,
  place: Place,
): string[] {
  const one = block.length === 1;
  const lost = block.filter((e) => e.noW2Now).map((e) => e.legalName);
  if (lost.length === block.length) return [noW2Text(one, year, place)];
  const why = whyText(reason, one, place);
  return lost.length > 0 ? [why, someWithoutW2Text(lost, year, place)] : [why];
}

/** They have a different W-2 from before the filing, so the next copies need CORRECTED. */
const hasOlderCopy = ({ asFiled }: W2NotSentEmployee): boolean => asFiled?.olderCopy === true;
const isAllOlder = (people: readonly W2NotSentEmployee[]): boolean => people.every(hasOlderCopy);
const olderNames = (people: readonly W2NotSentEmployee[]): string =>
  joinLabels(people.filter(hasOlderCopy).map((e) => e.legalName));

/** Before the copies are given out; []: nobody in the block needs the mark. */
function writeCorrected(block: readonly W2NotSentEmployee[]): string[] {
  if (!block.some(hasOlderCopy)) return [];
  const whose = isAllOlder(block) ? "" : ` for ${olderNames(block)}`;
  return [`Write CORRECTED on copies B, C and 2 first${whose}.`];
}

/** They were in the filing: give them the W-2 that was sent. */
function giveFiledW2Steps(
  block: readonly W2NotSentEmployee[],
  year: number,
  place: Place,
): string[] {
  const one = block.length === 1;
  const compare = block.every((e) => e.noW2Now)
    ? ""
    : ` To compare, select Download Copy D ${place.list}.`;
  const [find = "", give = ""] = one
    ? [
        `Find your own copy of the W-2 you sent to Social Security (SSA) for them. Check that it's right.${compare} If you don't have your own copy, contact support.`,
        `Give them ${GIVE_COPIES} to SSA. Don't use a W-2 from this app, because it may not match.`,
      ]
    : [
        `Find your own copies of the W-2s you sent to Social Security (SSA) for them. Check that they're right.${compare} If you don't have your own copies, contact support.`,
        `Give each of them ${GIVE_COPIES} to SSA. Don't use W-2s from this app, because they may not match.`,
      ];
  return [
    find,
    ...writeCorrected(block),
    give,
    `Then select ${MARK_OWN_COPIES} ${place.ownButton(block, year)}. ${place.leaves}, and we stop emailing you about them.`,
    ...sentWrongStep(one, place),
  ];
}

/** The last step on the page. */
function sentWrongStep(one: boolean, { hasW2cSteps }: Place): string[] {
  if (!hasW2cSteps) return [];
  const wrong = one
    ? "Was the name, SSN, EIN, an amount, or a code or checkbox wrong on the one you sent? Still give it to them."
    : "Was a name, SSN, EIN, amount, code or checkbox wrong on one you sent? Still give it to the employee.";
  return [`${wrong} ${NEEDS_W2C}. See below.`];
}

/** PAY-317: the app can print the W-2s that were filed. */
function printAsFiledSteps(block: readonly W2NotSentEmployee[], place: Place): string[] {
  const one = block.length === 1;
  const noRow = block.filter((e) => e.noW2Now).map((e) => e.legalName);
  const under =
    place.hasW2cSteps && noRow.length > 0 && noRow.length < block.length
      ? ` For ${joinLabels(noRow)}, the button is under these steps.`
      : "";
  const button = place.printButton(block);
  const ownCopies = [
    ...writeCorrected(block),
    `Give them your own copies (B, C and 2) of the W-2 you filed, then select ${MARK_OWN_COPIES}.`,
    "If you don't have any, contact support.",
  ].join(" ");
  const steps = one
    ? [
        `${button} Compare the details we show with your own copy of the W-2 you filed.`,
        `Print copies B, C and 2, and give or mail them to ${block[0]?.legalName}. Don't give them any other W-2 from this app.`,
        `Then select Mark given on paper. ${place.leaves}, and we stop emailing you about them.`,
        `If the details don't match the W-2 you filed, or you're not sure, don't print it. ${ownCopies}`,
      ]
    : [
        `${button} Compare the details we show with your own copies of the W-2s you filed.${under}`,
        "Print copies B, C and 2 for each of them, and give or mail them out. Don't give out any other W-2s from this app.",
        `Then select Mark given on paper for each one. ${place.leaves}, and we stop emailing you about them.`,
        `If someone's details don't match the W-2 you filed, or you're not sure, don't print that W-2. ${ownCopies}`,
      ];
  return [...steps, ...sentWrongStep(one, place)];
}

/** They may not have been in the filing: check that first. */
function leftOutSteps(block: readonly W2NotSentEmployee[], d: W2NotSent, place: Place): string[] {
  const one = block.length === 1;
  const has = one ? "If there is," : "For anyone who has one,";
  const hasNone = one ? "If there isn't," : "For anyone who doesn't,";
  const others = one ? "the other employees' W-2s" : "the W-2s you already sent";
  const file = fileLeftOutW2Text(fileByText(d.phase, d.dueDate), others);
  return [
    `Look at your own copy of what you sent to Social Security (SSA), or contact support if you don't have one. Is there a W-2 for ${one ? "them" : "each of them"}?`,
    `${has} give them ${GIVE_COPIES}. Don't print one from this app. Then select ${MARK_OWN_COPIES} ${place.ownButton(block, d.year)}.`,
    `${hasNone} ${place.checkW2} ${file} Then select Print packet and give it to them. If the name, SSN, amounts or EIN aren't right, contact support before you file it or give it out.`,
    `${hasNone} also check any state or local wage and tax reports you filed for ${d.year}. If they're missing there too, ask that agency how to add them.`,
    d.recomputeSafe
      ? `Once SSA has a W-2 for every employee named here, select Recompute worksheet on ${place.recomputeOn}. First compare each employee's W-2 ${place.compareAt} with what you sent, not only the totals. Save only if they all match.`
      : `Don't use Recompute worksheet, even to add them to our record of the filing. It could replace what we recorded as filed, also for other employees, with figures you didn't file. Once SSA has a W-2 for ${one ? "them" : "each of them"}, contact support.`,
  ];
}

/** Why each of them can't be printed as filed, where the server said so. */
function refusalsOf(block: readonly W2NotSentEmployee[], year: number): string[] {
  return block.flatMap(({ legalName, asFiled }) =>
    asFiled && !asFiled.canPrint && asFiled.reason
      ? [asFiledRefusalLine(asFiled.reason, { name: legalName, year, state: asFiled.state })]
      : [],
  );
}

/**
 * What the employees of one block have in common. "print": as filed, from the
 * app. "support": nobody can tell which W-2 is right, so support comes before
 * any copy is given out.
 */
type BlockKind = "not_in_filing" | "ein_not_recorded" | "print" | "differs" | "support";

/** SSA is waiting for the W-2s that were left out too, so they come first. */
const KIND_ORDER: readonly BlockKind[] = [
  "not_in_filing",
  "ein_not_recorded",
  "print",
  "differs",
  "support",
];

/** The employee is named with the reason and support alone, without steps. */
export function isSupportOnly({ asFiled }: Pick<W2NotSentEmployee, "asFiled">): boolean {
  if (asFiled?.canPrint) return false;
  const why = asFiled?.reason;
  return why === "w2_revisions_differ" || why === "w2_changed_after_filing";
}

function kindOf(employee: W2NotSentEmployee): BlockKind {
  const { reason, asFiled } = employee;
  if (asFiled?.canPrint) return reason === "differs" ? "print" : reason;
  return isSupportOnly(employee) ? "support" : reason;
}

function whyOfKind(
  kind: BlockKind,
  block: readonly W2NotSentEmployee[],
  year: number,
  place: Place,
): string[] {
  if (kind === "support") return refusalsOf(block, year);
  const why = whyOf(kind === "print" ? "differs" : kind, block, year, place);
  return kind === "differs" ? [...why, ...refusalsOf(block, year)] : why;
}

function stepsOf(
  kind: BlockKind,
  block: readonly W2NotSentEmployee[],
  d: W2NotSent,
  place: Place,
): string[] {
  if (kind === "support") return [];
  if (kind === "not_in_filing") return leftOutSteps(block, d, place);
  return kind === "print"
    ? printAsFiledSteps(block, place)
    : giveFiledW2Steps(block, d.year, place);
}

function blocksOf<E extends W2NotSentEmployee>(d: W2NotSent<E>, place: Place): W2NotSentBlock<E>[] {
  const groups = KIND_ORDER.map((kind) => ({
    kind,
    block: d.employees.filter((e) => kindOf(e) === kind),
  })).filter(({ block }) => block.length > 0);
  return groups.map(({ kind, block }) => ({
    employees: block,
    heading: groups.length > 1 ? joinLabels(block.map((e) => e.legalName)) : null,
    why: whyOfKind(kind, block, d.year, place),
    steps: stepsOf(kind, block, d, place),
  }));
}

/** Support comes first for everybody, so no text may say to give a W-2 out now. */
export function isAllForSupport(employees: readonly W2NotSentEmployee[]): boolean {
  return employees.every(isSupportOnly);
}

/** In place of "no record that we sent it": they did get a W-2, an older one. */
export function olderCopyRecordText(names: readonly string[]): string {
  return names.length === 1
    ? `${names[0]} got a W-2 from this app before you filed, and it may have shown different details. We have no record that we sent them the W-2 you filed marked CORRECTED, or that you marked it as given.`
    : `${joinLabels(names)} got W-2s from this app before you filed, and those may have shown different details. We have no record that we sent them the W-2s you filed marked CORRECTED, or that you marked them as given.`;
}

/** The same about the others, next to olderCopyRecordText. */
export function noRecordForText(names: readonly string[], maybeNotFiled: boolean): string {
  const one = names.length === 1;
  const filed = one ? "the W-2 you filed" : "the W-2s you filed";
  const theirs = one ? "their W-2" : "their W-2s";
  return `For ${joinLabels(names)}, we have no record that we sent ${maybeNotFiled ? theirs : filed}, or that you marked ${one ? "it" : "them"} as given.`;
}

function recordText(employees: readonly W2NotSentEmployee[]): string {
  const older = employees.filter(hasOlderCopy);
  if (older.length > 0) {
    const others = employees.filter((e) => !hasOlderCopy(e));
    const maybeNotFiled = others.some((e) => e.reason === "not_in_filing");
    return [
      ...(others.length > 0
        ? [
            noRecordForText(
              others.map((e) => e.legalName),
              maybeNotFiled,
            ),
          ]
        : []),
      olderCopyRecordText(older.map((e) => e.legalName)),
    ].join(" ");
  }
  const one = employees.length === 1;
  const gotAnother = employees.some((e) => e.asFiled?.reason === "w2_changed_after_filing");
  // The reason says "got a different W-2", and "it" would read as that one.
  if (isAllForSupport(employees) && gotAnother) {
    return one
      ? "We have no record that we sent the W-2 you filed, or that you marked it as given."
      : "We have no record that we sent the W-2s you filed, or that you marked them as given.";
  }
  return one
    ? "We have no record that we sent it or that you marked it as given."
    : "We have no record that we sent them or that you marked them as given.";
}
const paperText = (one: boolean): string =>
  `Paper is fine, even though ${one ? "they" : "these employees"} agreed to get W-2s online.`;
const wasDueText = (one: boolean, due: string): string =>
  `${one ? "It was" : "They were"} due by ${due} at the latest.`;

const ALREADY_GAVE = "Already gave them your own copy?";
const TELL_SUPPORT = "Tell support when you contact them.";

/** After ALREADY_GAVE: how to record it. `then`: what that changes. */
function alreadyGaveText({ employees, year }: W2NotSent, place: Place, then: string): string {
  const select = `If it matches the one you filed, select ${MARK_OWN_COPIES} ${place.ownButton(employees, year)}.`;
  if (!employees.some(hasOlderCopy)) return `${select} ${then}`;
  const did = isAllOlder(employees) ? "Did" : `For ${olderNames(employees)}: did`;
  return `${select} ${then} ${did} the copies you gave not say CORRECTED? Give a new set with CORRECTED written on it, and record the day you do that.`;
}

export interface W2NotSentNote<E extends W2NotSentEmployee = W2NotSentEmployee> {
  heading: string;
  /** null with one employee: the heading names them. */
  names: string | null;
  when: string;
  /** null when all of them are for support (isAllForSupport), as `wrong` is. */
  paper: string | null;
  record: string;
  blocks: W2NotSentBlock<E>[];
  /** What to do when a W-2 that was sent was wrong. */
  wrong: { heading: string; items: string[] } | null;
  already: { question: string; text: string };
}

function sentWrongItems(phase: DuePhase, due: string): string[] {
  const together =
    "Give the employee the Form W-2c together with the W-2 if you can. If it isn't ready";
  const then = "tell them a correction is coming. Then give them the W-2c as soon as you can.";
  return [
    {
      before: `${together} by ${due}, give them the W-2 on time and ${then}`,
      on: `${together} today, give them the W-2 today and ${then}`,
      late: `Give the employee the W-2 now, together with the Form W-2c if it's ready. If it isn't, ${then}`,
    }[phase],
    "Wrong name, SSN, amount, code or checkbox: send SSA the Form W-2c with a Form W-3c, unless only the state or local boxes (15 to 20) were wrong. If you create it on SSA's website, SSA makes the Form W-3c for you. Wrong EIN: SSA needs two sets of Forms W-2c and W-3c. Give the employee both W-2cs, and check box 15 too.",
    "A wrong amount or EIN may also be in what you sent to your state or local tax offices. Check those reports, and ask each office how to correct them.",
    "If only the state or local boxes (15 to 20) were wrong, don't send the Form W-2c to SSA. Give it to the employee, and ask each state or local tax office in those boxes whether it wants one too, and whether reports you sent it need correcting.",
    "This app doesn't make Form W-2c. If you're not sure, ask a tax professional.",
  ];
}

type NoteLead = Pick<W2NotSentNote, "heading" | "when">;

const markedW2s = (one: boolean, year: number): string =>
  one ? `a ${year} W-2 marked CORRECTED` : `${year} W-2s marked CORRECTED`;

function giveNoteLead({ employees, year, phase, dueDate }: W2NotSent): NoteLead {
  const due = longIsoDate(dueDate);
  const one = employees.length === 1;
  const isOlder = isAllOlder(employees);
  const who = one ? `Give ${employees[0]?.legalName}` : `Give ${employees.length} employees`;
  const give = `${who} ${isOlder ? markedW2s(one, year) : `their ${year} ${one ? "W-2" : "W-2s"}`}`;
  // They did get a W-2, so nothing says that one was due.
  const wasDue = isOlder ? "" : `${wasDueText(one, due)} `;
  return {
    heading: `${give} ${{ before: `by ${due}`, on: `today, ${due}`, late: "now" }[phase]}`,
    when: {
      before: `Do it as soon as you can, and no later than ${due}. ${SOME_STATES_EARLIER}`,
      on: `Do it today. ${SOME_STATES_EARLIER}`,
      late: `${wasDue}${one ? "Give it to them" : "Give them out"} as soon as you can.`,
    }[phase],
  };
}

function supportNoteLead({ employees, year, phase, dueDate }: W2NotSent): NoteLead {
  const due = longIsoDate(dueDate);
  const one = employees.length === 1;
  const whose = one
    ? `${employees[0]?.legalName}'s ${year} W-2`
    : `${employees.length} employees' ${year} W-2s`;
  return {
    heading: `Contact support about ${whose}`,
    when: {
      before: `Do it as soon as you can, so there's time to give out the right W-2 by ${due}. ${SOME_STATES_EARLIER}`,
      on: `Do it now. ${one ? "The W-2 is" : "The W-2s are"} due today, ${due}. ${SOME_STATES_EARLIER}`,
      late: `Do it now. ${wasDueText(one, due)}`,
    }[phase],
  };
}

/** The note on the W-2/W-3 page. */
export function w2NotSentNote<E extends W2NotSentEmployee>(d: W2NotSent<E>): W2NotSentNote<E> {
  const { employees, phase } = d;
  const one = employees.length === 1;
  const forSupport = isAllForSupport(employees);
  return {
    ...(forSupport ? supportNoteLead(d) : giveNoteLead(d)),
    names: one ? null : joinLabels(employees.map((e) => e.legalName)),
    paper: forSupport ? null : paperText(one),
    record: recordText(employees),
    blocks: blocksOf(d, PAGE),
    wrong: forSupport
      ? null
      : {
          heading: "If a name, SSN, EIN, amount, code or checkbox was wrong on a W-2 you sent",
          items: sentWrongItems(phase, longIsoDate(d.dueDate)),
        },
    already: {
      question: ALREADY_GAVE,
      text: forSupport
        ? TELL_SUPPORT
        : alreadyGaveText(d, PAGE, `${PAGE.leaves}, and we stop emailing you about them.`),
    },
  };
}

export interface W2NotSentEmail {
  /** The paragraphs before and after the blocks. */
  before: string[];
  blocks: W2NotSentBlock[];
  after: string[];
}

function giveEmailLead({ employees, year, phase, dueDate }: W2NotSent): string {
  const due = longIsoDate(dueDate);
  const one = employees.length === 1;
  const isOlder = isAllOlder(employees);
  const what = isOlder ? markedW2s(one, year) : `their ${year} ${one ? "W-2" : "W-2s"}`;
  const give = `Please give ${joinLabels(employees.map((e) => e.legalName))} ${what}`;
  return {
    before: `${give} as soon as you can, and no later than ${due}. ${SOME_STATES_EARLIER}`,
    on: `${give} today, ${due}. ${SOME_STATES_EARLIER}`,
    late: `${give} now.${isOlder ? "" : ` ${wasDueText(one, due)}`}`,
  }[phase];
}

function supportEmailLead({ employees, year, phase, dueDate }: W2NotSent): string {
  const due = longIsoDate(dueDate);
  const one = employees.length === 1;
  const about = `about the ${year} ${one ? "W-2" : "W-2s"} of ${joinLabels(employees.map((e) => e.legalName))}`;
  return {
    before: `Please contact support ${about} as soon as you can, so there's time to give out the right ${one ? "one" : "ones"} by ${due}. ${SOME_STATES_EARLIER}`,
    on: `Please contact support now ${about}. ${one ? "It's" : "They're"} due today, ${due}. ${SOME_STATES_EARLIER}`,
    late: `Please contact support now ${about}. ${wasDueText(one, due)}`,
  }[phase];
}

function noMoreEmailsText(one: boolean, isOlder: boolean): string {
  const marked = isOlder ? " marked CORRECTED" : "";
  const owed = one
    ? `The W-2${marked} is still owed until you've given it to them`
    : `These W-2s${marked} are still owed until you've given them out`;
  return `We don't plan to email you about this again unless something changes. ${owed}, and the W-2/W-3 page keeps showing who needs one.`;
}

/** The body of the email to the owner, without its link. */
export function w2NotSentEmail(d: W2NotSent): W2NotSentEmail {
  const { employees, phase } = d;
  const one = employees.length === 1;
  const late = phase === "late";
  const record = recordText(employees);
  const blocks = blocksOf(d, EMAIL);
  const forSupport = isAllForSupport(employees);
  const last = late ? [noMoreEmailsText(one, !forSupport && isAllOlder(employees))] : [];
  if (forSupport) {
    return {
      before: [supportEmailLead(d), record],
      blocks,
      after: [`${ALREADY_GAVE} ${TELL_SUPPORT}`, ...last],
    };
  }
  return {
    before: [giveEmailLead(d), `${record} ${paperText(one)}`],
    blocks,
    after: [
      `Was a name, SSN, EIN, amount, code or checkbox wrong on a W-2 you sent? Still give it to the employee ${late ? "now" : "on time"}. ${NEEDS_W2C}, which this app doesn't make. The W-2/W-3 page tells you what to do, also about your state.`,
      `${ALREADY_GAVE} ${alreadyGaveText(
        d,
        EMAIL,
        late
          ? "They then leave the list on that page."
          : "Until you do, you may get this email again.",
      )}`,
      ...last,
    ],
  };
}

const DIFFERS_ON_PAPER = {
  print:
    "The W-2 here may not match the one you filed, so don't give it out. Give them the one from Print W-2 as filed instead.",
  unknown:
    "This W-2 may not match the one you filed. Compare it with what you sent to Social Security (SSA). If it's different, don't give it out. Give them the copies with the amounts and EIN you sent.",
};

/**
 * Paragraphs on the row of a paper employee whose W-2 doesn't match the filing;
 * null when another text covers it. `asFiled` (PAY-317): their W-2 can be
 * printed as filed, or it is refused and the row gives the reason itself.
 */
export function paperMismatchText(
  reason: FiledMismatch,
  asFiled: "print" | "refused" | "unknown" = "unknown",
): string[] | null {
  switch (reason) {
    case "differs":
      return [
        ...(asFiled === "refused" ? [] : [DIFFERS_ON_PAPER[asFiled]]),
        `${W2C_IF_SENT_WRONG} Send it to SSA too, with a Form W-3c, unless only the state or local boxes (15 to 20) were wrong. A wrong EIN needs two sets.`,
      ];
    case "not_in_filing":
      return [
        "This employee isn't in our record of the W-2s you filed. Check what you sent to Social Security (SSA). If they're in it, give them the employee copies with the amounts and EIN you sent.",
        `If they aren't, and the name, SSN, amounts and EIN here are right, file a new Form W-2 with these figures with SSA, not a Form W-2c. ${PAPER_NEEDS_W3} Then print this W-2 and give it to them.`,
      ];
    case "ein_not_recorded":
      return null;
  }
}
