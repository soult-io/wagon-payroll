/**
 * PAY-316 PR 2 — the strings as approved, typed out and never imported from the
 * app. Test-only; the implementer may not edit this file. Synthetic names only.
 *
 * Source: pay-316-copy.md, with the later rulings of pay-316-filed-w2-not-sent.md
 * on top (T, U, X, Y, Z, F-1 to F-7, then G-1 to G-6; the last one wins). The strings a reviewer or a
 * fact check may still change are all in PENDING, and only there.
 * PAY-317 (pay-317-m1-ux.md, section 5) replaced some of them: its strings come
 * from pay-317-page-copy.ts.
 * Published method: 2026 General Instructions for Forms W-2 and W-3,
 * https://www.irs.gov/pub/irs-pdf/iw2w3.pdf. The W-2 for 2026 is due February 1,
 * 2027 (January 31 is a Sunday).
 */

import {
  type Code,
  onlySupport,
  ownWhere,
  printSteps,
  refusal,
  T1,
  T5,
  T10,
  T86,
  T87,
  T88,
  T89,
  T90,
  T91,
  T93,
  T128,
} from "./pay-317-page-copy.js";

import { T121, T123, T124, T126 } from "./pay-317-o-page-copy.js";
import { T207, T208, T209, T216, T217 } from "./pay-303-a-copy.js";

export type Reason = "not_in_filing" | "ein_not_recorded" | "differs";
export type Phase = "before" | "on" | "late";
export interface Who {
  name: string;
  reason: Reason;
  noW2Now?: boolean;
  /** PAY-317: "print": the W-2 can be printed as it was filed; a code: why not. */
  asFiled?: "print" | Code;
  /** PAY-317: they have a different W-2 from before the filing. */
  olderCopy?: true;
}
/** Everybody a page or an email names, sorted by name, and what the server says about Recompute. */
export interface Situation {
  people: readonly Who[];
  safe?: boolean;
  /** PAY-317: the list offers to record the own copies of everybody in it. */
  own?: boolean;
}

export const DUE = "February 1, 2027";
export const YEAR = 2026;
export const PHASES: readonly Phase[] = ["before", "on", "late"];

// ------------------------------------------------------------------ PENDING

const W2C = "They also need a Form W-2c (a corrected W-2).";
const W2C_NOT_HERE =
  "If the name, SSN, EIN, an amount, or a code or checkbox on what you sent was wrong, they also need a Form W-2c (a corrected W-2), which this app doesn't make.";
const NO_W3 =
  "If you file on paper, send a Form W-3 with it. If you file online, you don't need to send one.";
const RIGHT = "the name, SSN, amounts and EIN";
const fileBy = { before: `by ${DUE}`, on: "today", late: "as soon as you can" };

/**
 * One edit here changes a string in every test. Fact-checked, final wording of
 * 2026-12-31 (Y1, Y2, Z6, F-1 to F-7): F3, HF, PAPER-F, D3, PAPER-D, EW, HM, W-H, W2.
 * X1 and X2: EIN-ONLINE and the end of w2BlockedText. 3.4 and 3.5: the hold
 * warning without the EIN as filed, and the damaged saved copy.
 */
export const PENDING = {
  F3: (p: Phase, start: string, others: string) =>
    `${start} If ${RIGHT} are right, file it with SSA as a new Form W-2 ${fileBy[p]}. ${NO_W3} Don't use a Form W-2c, and don't send SSA ${others} again. Then select Print packet and give it to them. If the name, SSN, amounts or EIN aren't right, contact support before you file it or give it out.`,
  HF: (p: Phase) => {
    const give = { before: `by ${DUE}`, on: "today", late: "right away" }[p];
    return `If you didn't send SSA a W-2 for an employee, check the W-2 here once it's off hold. If ${RIGHT} are right, file it with SSA as a new Form W-2 ${fileBy[p]}. ${NO_W3} Don't use a Form W-2c, and don't send SSA the other employees' W-2s again. Then print it and give it to them ${give}. Also check any state or local wage and tax reports you filed for 2026. If this employee is missing there too, ask that agency how to add them.`;
  },
  PAPER_F: `This employee isn't in our record of the W-2s you filed. Check what you sent to Social Security (SSA). If they're in it, give them the employee copies with the amounts and EIN you sent. If they aren't, and ${RIGHT} here are right, file a new Form W-2 with these figures with SSA, not a Form W-2c. ${NO_W3} Then print this W-2 and give it to them.`,
  D3: {
    one: `Was the name, SSN, EIN, an amount, or a code or checkbox wrong on the one you sent? Still give it to them. ${W2C} See below.`,
    several: `Was a name, SSN, EIN, amount, code or checkbox wrong on one you sent? Still give it to the employee. ${W2C} See below.`,
  },
  /** On paper, and the W-2 can be printed as it was filed (T88). */
  PAPER_D: `${T88} ${W2C_NOT_HERE} Send it to SSA too, with a Form W-3c, unless only the state or local boxes (15 to 20) were wrong. A wrong EIN needs two sets.`,
  /** G-5. */
  F5_NOT_SAFE: (one: boolean) =>
    `Don't use Recompute worksheet, even to add them to our record of the filing. It could replace what we recorded as filed, also for other employees, with figures you didn't file. Once SSA has a W-2 for ${one ? "them" : "each of them"}, contact support.`,
  EW: (p: Phase) =>
    `Was a name, SSN, EIN, amount, code or checkbox wrong on a W-2 you sent? Still give it to the employee ${p === "late" ? "now" : "on time"}. They also need a Form W-2c (a corrected W-2), which this app doesn't make. The W-2/W-3 page tells you what to do, also about your state.`,
  HM: (p: Phase) => {
    const by = { before: `by ${DUE}`, on: "today", late: "now" }[p];
    return `${T91(by)} ${W2C_NOT_HERE} Send it to SSA too, with a Form W-3c, unless only the state or local boxes (15 to 20) were wrong. A wrong EIN needs two sets of both forms. What you sent to your state or local tax offices may be wrong too. Check it, and ask each office how to correct it. If you're not sure, ask a tax professional.`;
  },
  W_H: "If a name, SSN, EIN, amount, code or checkbox was wrong on a W-2 you sent",
  W2: "Wrong name, SSN, amount, code or checkbox: send SSA the Form W-2c with a Form W-3c, unless only the state or local boxes (15 to 20) were wrong. If you create it on SSA's website, SSA makes the Form W-3c for you. Wrong EIN: SSA needs two sets of Forms W-2c and W-3c. Give the employee both W-2cs, and check box 15 too.",

  EIN_ONLINE:
    "We didn't record which EIN you filed with, so for now we won't email W-2s to employees whose Delivery shows electronic. If you sent SSA a W-2 for them, don't print theirs from this app. Give them the employee copies of what you sent, as described below. If you didn't send one, follow the steps for that below.",
  BLOCKED_END: `A hold doesn't change the due date. ${T90}`,
  EIN_CLEARS: (p: Phase) => {
    const compare =
      "compare the W-2 here with your own copy of what you sent to Social Security (SSA). If they match, print it and";
    if (p === "late")
      return `Fix the hold today. If the employee's Delivery shows paper on the W-2/W-3 page, ${compare} give or mail it right away.`;
    const end = p === "on" ? "give it to them today" : `give or mail it by ${DUE}`;
    return `When a hold clears and the employee's Delivery shows paper on the W-2/W-3 page, ${compare} ${end}.`;
  },
  EIN_STEPS:
    "We don't mail paper W-2s. If an employee's Delivery shows paper, and their W-2 isn't on hold and matches what you sent to SSA, you can print it now, and give or mail it yourself.",
  EIN_NOTICE:
    "Employees with a login whose Delivery shows paper get a notice that a paper W-2 is coming.",
  EIN_LATE_NAMES: (names: string) =>
    `${names} should already have a W-2. ${T93} If their Delivery shows paper and the W-2 then matches what you sent, print it and give it to them.`,

  HOLD_TAG: "Saved W-2 unreadable",
  HOLD_TEXT: (name: string) =>
    `We can't read the copy we saved of ${name}'s 2026 W-2, so their W-2 is on hold. This is a problem in the app, not something you entered, and you can't fix it here. Contact support.`,
};

// ------------------------------------------------------------------ the note and the email

/** "A", "A and B", "A, B and C". */
export const join = (names: readonly string[]): string =>
  names.length < 2
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

type Where = "page" | "email";
const STATES = "Some states set an earlier date, especially for someone who has left.";

/** Not in the filing first; those whose W-2 can be printed as filed before those whose W-2 can't. */
const BLOCKS: readonly ((p: Who) => boolean)[] = [
  (p) => p.reason === "not_in_filing",
  (p) => p.reason === "ein_not_recorded",
  (p) => p.reason === "differs" && p.asFiled === "print",
  (p) => p.reason === "differs" && p.asFiled !== "print" && !onlySupport(p.asFiled),
  (p) => p.reason === "differs" && onlySupport(p.asFiled),
];
/** P5: the block of those who get the reason and its next step only. */
const forSupport = (block: readonly Who[]): boolean =>
  block[0]?.reason === "differs" && onlySupport(block[0].asFiled);
export const blocksOf = ({ people }: Situation): Who[][] =>
  BLOCKS.map((is) => people.filter(is)).filter((b) => b.length > 0);
/** Why each of them can't be printed as filed. */
const refusals = (block: readonly Who[]): string[] =>
  block.flatMap((p) =>
    p.reason !== "differs" || p.asFiled === undefined || p.asFiled === "print"
      ? []
      : [refusal(p.asFiled, p.name)],
  );

/** WHY of a block whose people have a W-2 here, for one and for several. */
function whyTexts(here: string): Record<Reason, [string, string]> {
  const ein = "We didn't record which EIN you filed with, and other details may be different too.";
  return {
    differs: [
      `We won't send it while the W-2 ${here} is different from the one you filed, or while we can't match the two.`,
      `We won't send them while the W-2s ${here} are different from the ones you filed, or while we can't match them.`,
    ],
    ein_not_recorded: [
      `We won't send it while we can't match it to the one you filed. ${ein}`,
      `We won't send them while we can't match them to the ones you filed. ${ein}`,
    ],
    not_in_filing: [
      "We won't send it while they're not in our record of the W-2s you filed.",
      "We won't send them while these employees aren't in our record of the W-2s you filed.",
    ],
  };
}

function why(block: readonly Who[], where: Where): string[] {
  if (forSupport(block)) return [];
  const one = block.length === 1;
  const lost = block.filter((p) => p.noW2Now);
  const list = where === "page" ? "in the list below" : "on the W-2/W-3 page";
  const app = where === "page" ? "this app" : "the app";
  if (lost.length === block.length) {
    return [
      one
        ? `We can't send it, because ${app} has no 2026 W-2 for them now. That's also why they aren't ${list}. Check whether the one you sent was right.`
        : `We can't send them, because ${app} has no 2026 W-2s for these employees now. That's also why they aren't ${list}. Check whether the ones you sent were right.`,
    ];
  }
  const names = join(lost.map((p) => p.name));
  const noRow =
    lost.length === 1
      ? `${names} isn't ${list}, because ${app} has no 2026 W-2 for them now. Check whether the one you sent was right.`
      : `${names} aren't ${list}, because ${app} has no 2026 W-2s for them now. Check whether the ones you sent were right.`;
  const texts = whyTexts(where === "page" ? "here" : "in the app");
  return [texts[block[0]?.reason as Reason][one ? 0 : 1], ...(lost.length > 0 ? [noRow] : [])];
}

const nameOf = (p: Who) => p.name;
/** Where the button for the own copies of these people is. */
const ownAt = (people: readonly Who[], where: Where): string =>
  ownWhere(people.map(nameOf), people.filter((p) => p.noW2Now).map(nameOf), where);
/** D1, D2, T128 (PAY-317) and D3. */
function stepsD(block: readonly Who[], page: boolean): string[] {
  const one = block.length === 1;
  const compare = block.some((p) => !p.noW2Now)
    ? ` To compare, select Download Copy D ${page ? "in the list below" : "on the W-2/W-3 page"}.`
    : "";
  return [
    one
      ? `Find your own copy of the W-2 you sent to Social Security (SSA) for them. Check that it's right.${compare} If you don't have your own copy, contact support.`
      : `Find your own copies of the W-2s you sent to Social Security (SSA) for them. Check that they're right.${compare} If you don't have your own copies, contact support.`,
    one
      ? "Give them the employee copies (B, C and 2) with the same amounts and EIN you sent to SSA. Don't use a W-2 from this app, because it may not match."
      : "Give each of them the employee copies (B, C and 2) with the same amounts and EIN you sent to SSA. Don't use W-2s from this app, because they may not match.",
    T128(ownAt(block, page ? "page" : "email"), page ? "page" : "email"),
    ...(page ? [PENDING.D3[one ? "one" : "several"]] : []),
  ];
}
/** PAY-317: T82 to T85, and D3 last on the page. */
function stepsPrint(block: readonly Who[], where: Where): string[] {
  const noRow = block.filter((p) => p.noW2Now);
  const name = (p: Who) => p.name;
  return [
    ...printSteps(block.map(name), noRow.map(name), where),
    ...(where === "page" ? [PENDING.D3[block.length === 1 ? "one" : "several"]] : []),
  ];
}
/** F1 to F5. */
function stepsF(block: readonly Who[], phase: Phase, safe: boolean, page: boolean): string[] {
  const one = block.length === 1;
  const nobody = one ? "If there isn't," : "For anyone who doesn't,";
  const check = page
    ? "check their W-2 here: select Download Copy D in the list below."
    : "check their W-2 in the app: open the W-2/W-3 page and select Download Copy D.";
  const [at, there] = page ? ["this page", "here"] : ["the W-2/W-3 page", "there"];
  return [
    `Look at your own copy of what you sent to Social Security (SSA), or contact support if you don't have one. Is there a W-2 for ${one ? "them" : "each of them"}?`,
    `${one ? "If there is," : "For anyone who has one,"} give them the employee copies (B, C and 2) with the same amounts and EIN you sent. Don't print one from this app. Then select Mark own copies as given ${ownAt(block, page ? "page" : "email")}.`,
    PENDING.F3(
      phase,
      `${nobody} ${check}`,
      one ? "the other employees' W-2s" : "the W-2s you already sent",
    ),
    `${nobody} also check any state or local wage and tax reports you filed for 2026. If they're missing there too, ask that agency how to add them.`,
    safe
      ? `Once SSA has a W-2 for every employee named here, select Recompute worksheet on ${at}. First compare each employee's W-2 ${there} with what you sent, not only the totals. Save only if they all match.`
      : PENDING.F5_NOT_SAFE(one),
  ];
}
function steps(block: readonly Who[], phase: Phase, safe: boolean, where: Where): string[] {
  const [first] = block;
  if (forSupport(block)) return [];
  if (first?.reason === "not_in_filing") return stepsF(block, phase, safe, where === "page");
  return first?.reason === "differs" && first.asFiled === "print"
    ? stepsPrint(block, where)
    : stepsD(block, where === "page");
}

const record = (one: boolean): string =>
  one
    ? "We have no record that we sent it or that you marked it as given."
    : "We have no record that we sent them or that you marked them as given.";
const paper = (one: boolean): string =>
  `Paper is fine, even though ${one ? "they" : "these employees"} agreed to get W-2s online.`;
const wasDue = (one: boolean): string =>
  `${one ? "It was" : "They were"} due by ${DUE} at the latest.`;

/** PAY-303: everybody is for support, so the note and the email ask for that first. */
const allForSupport = ({ people }: Situation): boolean => people.every((p) => forSupport([p]));
const namesOf = ({ people }: Situation): string[] => people.map((p) => p.name);
/** The record line of such a note or email. */
function supportRecord({ people }: Situation): string {
  const one = people.length === 1;
  return people.some((p) => p.asFiled === "w2_changed_after_filing") ? T217(one) : record(one);
}

export function heading(s: Situation, phase: Phase): string {
  if (allForSupport(s)) return T207(namesOf(s));
  const { people } = s;
  const what =
    people.length === 1
      ? `Give ${people[0]?.name} their 2026 W-2`
      : `Give ${people.length} employees their 2026 W-2s`;
  return `${what} ${{ before: `by ${DUE}`, on: `today, ${DUE}`, late: "now" }[phase]}`;
}

export const wList = (phase: Phase): string[] => [
  {
    before: `Give the employee the Form W-2c together with the W-2 if you can. If it isn't ready by ${DUE}, give them the W-2 on time and tell them a correction is coming. Then give them the W-2c as soon as you can.`,
    on: "Give the employee the Form W-2c together with the W-2 if you can. If it isn't ready today, give them the W-2 today and tell them a correction is coming. Then give them the W-2c as soon as you can.",
    late: "Give the employee the W-2 now, together with the Form W-2c if it's ready. If it isn't, tell them a correction is coming. Then give them the W-2c as soon as you can.",
  }[phase],
  PENDING.W2,
  "A wrong amount or EIN may also be in what you sent to your state or local tax offices. Check those reports, and ask each office how to correct them.",
  "If only the state or local boxes (15 to 20) were wrong, don't send the Form W-2c to SSA. Give it to the employee, and ask each state or local tax office in those boxes whether it wants one too, and whether reports you sent it need correcting.",
  "This app doesn't make Form W-2c. If you're not sure, ask a tax professional.",
];

/** What the note offers for somebody who isn't in the list. */
function buttonsOf(p: Who, own: boolean): string[] {
  const print = p.reason === "differs" && p.asFiled === "print" ? [T5, T1] : [];
  const line = forSupport([p]) ? T126 : p.reason === "not_in_filing" ? T124 : T123;
  const record = own ? [line(p.name), T121] : [];
  const shown = [...print, ...record];
  return shown.length === 0 ? [] : [[T10(p.name), ...shown].join(" ")];
}
/** The parts of the page's note, in order. */
export function note(s: Situation, phase: Phase) {
  const one = s.people.length === 1;
  const blocks = blocksOf(s);
  return {
    heading: heading(s, phase),
    names: one ? [] : [join(s.people.map((p) => p.name))],
    when: {
      before: `Do it as soon as you can, and no later than ${DUE}. ${STATES}`,
      on: `Do it today. ${STATES}`,
      late: `${wasDue(one)} ${one ? "Give it to them" : "Give them out"} as soon as you can.`,
    }[phase],
    paper: paper(one),
    record: record(one),
    blocks: blocks.map((b) => ({
      heading: blocks.length > 1 ? join(b.map((p) => p.name)) : null,
      why: [...why(b, "page"), ...refusals(b)],
      steps: steps(b, phase, s.safe === true, "page"),
      /** Under the steps: the print of somebody who isn't in the list. */
      buttons: b.filter((p) => p.noW2Now).flatMap((p) => buttonsOf(p, s.own === true)),
    })),
    wList: wList(phase),
    already: T86(ownAt(s.people, "page")),
  };
}
/** Everything a reader sees in the note, in order. */
export function noteText(s: Situation, phase: Phase): string {
  const n = note(s, phase);
  if (allForSupport(s)) {
    const reasons = n.blocks.flatMap((b) => [...b.why, ...b.buttons]);
    const when = T208(s.people.length === 1, phase);
    return [n.heading, ...n.names, when, supportRecord(s), ...reasons, T216].join(" ");
  }
  return [
    n.heading,
    ...n.names,
    n.when,
    n.paper,
    n.record,
    ...n.blocks.flatMap((b) => [
      ...(b.heading === null ? [] : [b.heading]),
      ...b.why,
      ...b.steps,
      ...b.buttons,
    ]),
    PENDING.W_H,
    ...n.wList,
    n.already,
  ].join(" ");
}

export const EMAIL_LINK = "Open Tax filings and select the W-2/W-3 row for 2026.";
/** The parts of the email's body, in order. */
export function emailParts(s: Situation, phase: Phase): string[] {
  const one = s.people.length === 1;
  const names = join(s.people.map((p) => p.name));
  const give = `Please give ${names} their 2026 ${one ? "W-2" : "W-2s"}`;
  const blocks = blocksOf(s);
  const owed = one
    ? "The W-2 is still owed until you've given it to them"
    : "These W-2s are still owed until you've given them out";
  const last = `We don't plan to email you about this again unless something changes. ${owed}, and the W-2/W-3 page keeps showing who needs one.`;
  if (allForSupport(s)) {
    return [
      T209(namesOf(s), phase),
      supportRecord(s),
      ...blocks.flatMap((b) => refusals(b)),
      T216,
      ...(phase === "late" ? [last] : []),
      EMAIL_LINK,
    ];
  }
  return [
    {
      before: `${give} as soon as you can, and no later than ${DUE}. ${STATES}`,
      on: `${give} today, ${DUE}. ${STATES}`,
      late: `${give} now. ${wasDue(one)}`,
    }[phase],
    record(one),
    paper(one),
    ...blocks.flatMap((b) => [
      ...(blocks.length > 1 ? [join(b.map((p) => p.name))] : []),
      ...why(b, "email"),
      ...refusals(b),
      ...steps(b, phase, s.safe === true, "email"),
    ]),
    PENDING.EW(phase),
    T87(phase, ownAt(s.people, "email")),
    ...(phase === "late" ? [last] : []),
    EMAIL_LINK,
  ];
}
/** `when` = "due in 7 days", "due tomorrow", "due today", "1 day late". */
export const subject = (n: number, when: string, reminder = false): string =>
  `Example Corp — ${reminder ? "Reminder: give" : "Give"} ${
    n === 1 ? "1 employee their 2026 W-2" : `${n} employees their 2026 W-2s`
  }, ${when}`;

/** What no text may say (rulings R and S5), by what is wrong with it. */
const NOT_SAID: readonly [string, RegExp][] = [
  ["print it from this app", /(?<!Don't )\bprint (?:it|one|them|theirs) from this app/i],
  ["they never got or opened it", /\bnever\b|n't (?:get|got|received?|opened?)\b/i],
  ["what SSA received", /SSA (?:received|got|accepted)/i],
  ["the filing is wrong", /(?:the filing|you filed) (?:is|was|are|were) wrong/i],
  ["a W-2c is optional", /W-2c (?:is|isn't) (?:optional|needed|required)/i],
  ["the duty ends", /October 15|30 days|no longer (?:owed|due)/i],
  ["penalties or more time", /penalt|extension|more time/i],
  ["one date for every state", /every state|all states/i],
  [
    "send it to the state",
    /send (?:the |a )?(?:Form )?W-2c? (?:or (?:Form )?W-2c )?to your state/i,
  ],
];
export const saysWrongly = (body: string): string[] =>
  NOT_SAID.filter(([, re]) => re.test(body)).map(([what]) => what);

// ------------------------------------------------------------------ rows, errors, employee

/** G-4: where the second paragraph of a paper text starts. */
export const PAPER_BREAK = {
  D: "If the name, SSN, EIN,",
  F: "If they aren't,",
};
/** G-3: in the Checks column of a paper row that doesn't match the filing. */
export const PAPER_TAG = "Check before giving out";
export const ROW = {
  tag: "Not sent: see note above",
  checks: "See the note above",
  nothing: "Not recorded as given",
  printed: (date: string) => `Printed ${date}. Not recorded as given`,
  downloaded: (date: string) => `Downloaded ${date}. Not recorded as given`,
  unknown: "Not recorded",
  D: "Only for comparing. Don't print it or give it out.",
  F: "Before you file or print this W-2, read the note above.",
  corrected: "Don't print this W-2. Contact support.",
  link: "See what to do",
  linkName: (name: string) => `See what to do about ${name}'s W-2`,
};
/** W3: a filed year before 2026 keeps this text. */
export const COMPARE_BEFORE_2026 =
  "We didn't record which EIN you filed with. Before you give this W-2 out, compare it with what you sent. If box b shows a different EIN, don't give it out. Contact support.";
/** T6, from 2026. */
export const COMPARE =
  "We didn't record which EIN you filed with. Before you give this W-2 out, compare it with what you sent. If box b or any amount is different, don't give it out. Contact support.";
export const REFUSED = {
  summary: "Could not mark the W-2 as given",
  detail: T89,
};
export const LOAD_ERROR =
  "We couldn't load the 2026 W-2 list. Reload the page to try again. Until it loads, this page can't show whether any W-2 is on hold or whether an employee still needs one from you.";
export const BLOCKED = `Some 2026 W-2s are on hold. You'll find them under "W-2s that need attention" below. Before you print any other 2026 W-2, compare it with what you sent to Social Security (SSA). If it doesn't match, don't give it out. ${PENDING.BLOCKED_END}`;

export const notReady = (year: number): string =>
  `You can't download your ${year} W-2 here right now. Please ask your employer about it.`;
export const EMPLOYEE = {
  saved: "Your agreement is saved",
  several: (years: string) =>
    `You can't download your ${years} W-2s here right now. Please ask your employer about them.`,
  others: "You can download your other W-2s below.",
  paper: (company: string) =>
    `${company} will give you this W-2 on paper. To get your W-2s online, read the terms below.`,
};

// ------------------------------------------------------------------ the situations

export const DANA = "Dana Reyes";
export const LEE = "Lee Park";
export const SAM = "Sam Ortiz";
/** A W-2 that differs from the filing can be printed as it was filed (PAY-317). */
export const who = (reason: Reason, ...names: string[]): Who[] =>
  names.map((name) => ({
    name,
    reason,
    ...(reason === "differs" ? { asFiled: "print" as const } : {}),
  }));
export const lost = (reason: Reason, ...names: string[]): Who[] =>
  who(reason, ...names).map((w) => ({ ...w, noW2Now: true }));

/** Each reason, one and several, somebody without a W-2 now, two reasons, Recompute both ways. */
export const SITUATIONS: [string, Situation][] = [
  ["one, differs", { people: who("differs", DANA) }],
  ["several, differ", { people: who("differs", DANA, LEE, SAM) }],
  ["one, EIN not recorded", { people: who("ein_not_recorded", DANA) }],
  ["several, EIN not recorded", { people: who("ein_not_recorded", DANA, SAM) }],
  ["one, not in the filing, Recompute is safe", { people: who("not_in_filing", LEE), safe: true }],
  ["one, not in the filing, Recompute isn't safe", { people: who("not_in_filing", LEE) }],
  [
    "several, not in the filing, Recompute is safe",
    { people: who("not_in_filing", DANA, LEE), safe: true },
  ],
  ["several, not in the filing, Recompute isn't safe", { people: who("not_in_filing", DANA, LEE) }],
  ["one, no W-2 now", { people: lost("differs", SAM) }],
  ["several, no W-2 now", { people: lost("differs", DANA, SAM) }],
  ["one, no W-2 now, EIN not recorded", { people: lost("ein_not_recorded", SAM) }],
  [
    "some without a W-2 now: one of two",
    { people: [...who("differs", DANA), ...lost("differs", SAM)] },
  ],
  [
    "some without a W-2 now: two of three, EIN not recorded",
    { people: [...who("ein_not_recorded", DANA), ...lost("ein_not_recorded", LEE, SAM)] },
  ],
  [
    "two reasons: not in the filing goes first, whatever the names",
    { people: [...who("differs", DANA), ...who("not_in_filing", LEE)] },
  ],
  [
    "two reasons, one without a W-2 now (copy 1.5)",
    {
      people: [
        ...who("ein_not_recorded", DANA),
        ...who("not_in_filing", LEE),
        ...lost("ein_not_recorded", SAM),
      ],
    },
  ],
];
