/**
 * PAY-317 M2, page and email — the strings as approved, typed out and never
 * imported from the app: the owner records their own copies of the W-2 they
 * filed, takes that back, and the employee's page says so (T121 to T186, T212 to
 * T214, T218, T220 and O1 to O5). The changed strings of M1 are in
 * pay-317-page-copy.ts. Independent test author; the implementer may not edit
 * this file. Synthetic names only.
 *
 * Published method: 2026 General Instructions for Forms W-2 and W-3,
 * https://www.irs.gov/pub/irs-pdf/iw2w3.pdf. The W-2 for 2026 is due February 1,
 * 2027 (January 31 is a Sunday).
 */

import { doIt, DUE, names, REVISIONS_DIFFER } from "./pay-317-page-copy.js";

type Phase = "before" | "on" | "late";
const BEFORE_FILING = (name: string) =>
  `${name} got a W-2 from this app before you filed, and it may have shown different details.`;
const GOT_ANOTHER = (name: string) => `${name} got a different W-2 from this app after you filed.`;

// ------------------------------------------------------------------ the button, and the lines above it

export const T121 = "Mark own copies as given";
export const T122 = (name: string) => `Mark own copies as given: ${name}`;
export const T123 = (name: string) =>
  `Gave or mailed ${name} your own copies of the W-2 you filed? Record it here.`;
export const T124 = (name: string) =>
  `Did you file a W-2 for ${name}, and give or mail them your own copies of it? Record it here.`;
export const T125 = (name: string) =>
  `${BEFORE_FILING(name)} Write CORRECTED on your own copies B, C and 2 before you give or mail them.`;
export const T126 = (name: string) =>
  `Contact support first. Once you've given or mailed ${name} your own copies of the W-2 you filed, record it here.`;
export const T127 = (name: string, p: Phase) =>
  `Give ${name} copies B, C and 2 of the W-2 you filed, and write CORRECTED on them first. ${doIt(p)} If you don't have them, contact support.`;
export const T218 =
  "If anything except the employee's address is different from the W-2 they already had, write CORRECTED on copies B, C and 2.";
/** The R5 line. */
export const R5 = (name: string) =>
  `${GOT_ANOTHER(name)} Don't give them another one from this app. Contact support.`;
/** `isOver`: more than 30 days after the email failed. */
export const T182 = (name: string, failedOn: string, isOver = false) =>
  `${name} didn't get the email that their 2026 W-2 is ready (email failed ${failedOn}). ${GOT_ANOTHER(name)} Don't give them another one from this app. Contact support right away. If we can't reach ${name} by email, tell them by mail or in person as soon as you can${isOver ? "" : ", and no later than 30 days after the email failed"}.`;

// ------------------------------------------------------------------ former employees

export const T183 =
  "If they need a paper copy, select Print W-2 as filed next to their name in the list below. Give or mail it, then select Mark given on paper there.";
export const T184 =
  "You printed their W-2 as filed, and it isn't marked as given yet. If you gave or mailed them that print, select Mark given on paper next to their name in the list below.";
export const T185 = (name: string) =>
  `If they need a paper copy, find "${name}'s 2026 W-2" further up on this page and select Print W-2 as filed. Give or mail it, then select Mark given on paper there.`;
export const T186 = (name: string) =>
  `You printed their W-2 as filed, and it isn't marked as given yet. If you gave or mailed them that print, find "${name}'s 2026 W-2" further up on this page and select Mark given on paper.`;
export const T212 = (name: string) => `Mark given on paper: ${name}, W-2 printed as filed`;
export const T213 = (name: string) => `Mark given on paper: ${name}, corrected W-2`;

// ------------------------------------------------------------------ the print window

export const T129 =
  "Once you've given or mailed your own copies, close this window and select Mark own copies as given.";
export const T130 = "Write CORRECTED on your own copies before you give or mail them.";

// ------------------------------------------------------------------ somebody with an older, different W-2

/** The heading of the note. */
export const T131 = (list: readonly string[], p: Phase) => {
  const what =
    list.length === 1
      ? `Give ${list[0]} a 2026 W-2 marked CORRECTED`
      : `Give ${list.length} employees 2026 W-2s marked CORRECTED`;
  return `${what} ${{ before: `by ${DUE}`, on: `today, ${DUE}`, late: "now" }[p]}`;
};
export const T132 = (list: readonly string[]) =>
  list.length === 1
    ? `${BEFORE_FILING(list[0] ?? "")} We have no record that we sent them the W-2 you filed marked CORRECTED, or that you marked it as given.`
    : `${names(list)} got W-2s from this app before you filed, and those may have shown different details. We have no record that we sent them the W-2s you filed marked CORRECTED, or that you marked them as given.`;
/** `others`: those without an older W-2; `missing`: one of them isn't in the filing. */
export const T132_MIX = (others: readonly string[], older: readonly string[], missing = false) => {
  const one = others.length === 1;
  const what = missing
    ? one
      ? "their W-2"
      : "their W-2s"
    : one
      ? "the W-2 you filed"
      : "the W-2s you filed";
  return `For ${names(others)}, we have no record that we sent ${what}, or that you marked ${one ? "it" : "them"} as given. ${T132(older)}`;
};
/** `list`: whose copies; [] when it is everybody in the block. */
export const T133 = (list: readonly string[] = []) =>
  `Write CORRECTED on copies B, C and 2 first${list.length === 0 ? "" : ` for ${names(list)}`}.`;
export const T134 = (list: readonly string[] = []) =>
  `${list.length === 0 ? "Did" : `For ${names(list)}: did`} the copies you gave not say CORRECTED? Give a new set with CORRECTED written on it, and record the day you do that.`;
/** How the email starts. */
export const T135 = (list: readonly string[], p: Phase) =>
  `Please give ${names(list)} ${list.length === 1 ? "a 2026 W-2" : "2026 W-2s"} marked CORRECTED ${
    { before: `as soon as you can, and no later than ${DUE}.`, on: `today, ${DUE}.`, late: "now." }[
      p
    ]
  }`;
export const T136 = (one: boolean) =>
  one
    ? "The W-2 marked CORRECTED is still owed until you've given it to them"
    : "These W-2s marked CORRECTED are still owed until you've given them out";

// ------------------------------------------------------------------ the window

export const T137 = (name: string) => `Mark your own copies of ${name}'s 2026 W-2 as given?`;
export const T138 = (name: string) =>
  `Only do this after you've given or mailed ${name} copies B, C and 2 of the W-2 you filed. This is for copies that didn't come from Print W-2 as filed.`;
export const T139 = "Only record this if you sent this W-2 to SSA.";
export const T140 = (name: string) => `${BEFORE_FILING(name)} So write CORRECTED on these copies.`;
export const T141 = (name: string) =>
  `I gave or mailed ${name} my own copies B, C and 2. They have the name, Social Security number, EIN, amounts and state boxes that I filed.`;
export const T142 =
  "Check this box only if it's true. If it isn't, don't mark these copies as given.";
export const T143 = "I wrote CORRECTED on copies B, C and 2 before I gave or mailed them.";
export const T144 = (name: string) =>
  `If you didn't, select Cancel. Give ${name} a new set with CORRECTED written on it, and record the day you do that.`;
export const T145 =
  "Check this box only if the copies you gave say CORRECTED. If they don't, don't record them.";
export const T146 = (name: string) =>
  `After this, we stop reminding you about ${name}'s 2026 W-2, and you can't print copies B, C and 2 for them here.`;
export const T148 = "Made a mistake? You can take this back later.";
export const T149 = "Yes, I gave or mailed them";
export const SAVING = "Saving…";

export const T150 = (day: string) =>
  `That's too early for a 2026 W-2. Check the year. The earliest date you can enter is ${day}.`;
export const T151 = (name: string, day: string) =>
  `We have ${day} as a day when ${name}'s job ended. Enter that date or a later one.`;
export const T152 = (name: string, day: string) =>
  `Our record of ${name}'s earlier W-2 from this app is from ${day}. Your copies replace that W-2, so enter that date or a later one.`;
export const T153 =
  "Check the date. It can't be in the future or too early for this W-2. If the date is right, reload this page and try again.";

export const T154 = "Could not mark your own copies as given";
/** A 409, by its code. */
export const REFUSED: Record<string, (name: string) => string> = {
  w2_already_given: (name) =>
    `We already have a record of a 2026 W-2 for ${name}, so nothing was saved. Reload this page to see the latest list.`,
  w2_matches_filing: (name) =>
    `The amounts and state boxes on ${name}'s W-2 here now match the ones you filed, so you can't record your own copies here. Nothing was saved. Reload this page to see what to do next.`,
  w2_filed_changed: (name) =>
    `Something about ${name}'s W-2 changed after you opened this page. Nothing was saved. Close this window and try again.`,
  w2_year_not_filed: () =>
    "The 2026 W-2s aren't marked as filed here. Nothing was saved. Reload this page.",
  w2_not_in_filing: (name) =>
    `${name} isn't in our record of the W-2s you filed, and there's no 2026 W-2 for them here. Nothing was saved. Contact support.`,
};
export const T155 =
  "You've tried this many times in a short time. Nothing was saved this time. Wait a minute, then try again.";
export const T156 = (name: string) =>
  `We can't tell whether that was saved. Close this window and look at the W-2 part of this page for ${name} before you try again.`;

// ------------------------------------------------------------------ after recording

export const T157 = (name: string) => `Your own copies of ${name}'s 2026 W-2 are marked as given.`;
export const T158 = (date: string) => `Own copies given ${date}`;
export const T159 = (name: string) =>
  `You recorded that you gave ${name} your own copies of the W-2 you filed. We don't have a copy of them, so keep yours. Don't give ${name} another W-2 from this app.`;
export const T160 = "May not match what you filed";
export const T161 = 'For employees marked "May not match what you filed":';
export const T161_BOTH =
  'For employees marked "Different from what you filed" or "May not match what you filed":';
export const T162 = (name: string) =>
  `${REVISIONS_DIFFER(name)} You still need to contact support, even though you recorded your own copies.`;
export const T163 = (name: string) =>
  `${GOT_ANOTHER(name)} Check the W-2 you filed. If it's right, ask ${name} to use that one for their tax return, not the later one from this app. If the name, SSN, EIN, a state number, an amount, or a code or checkbox on the W-2 you filed is wrong, they need a Form W-2c (a corrected W-2), which this app doesn't make. Either way, contact support.`;
export const T164 = (name: string) =>
  `Our record of the filing changed for ${name} after you recorded your own copies. Compare the copies you gave them with the W-2 you filed. If they're the same, and the W-2 you filed was right, you don't need to do anything about this message. If they aren't, if it was wrong, or if you're not sure, contact support.`;
export const T165 = "Contact support";
export const T166 = "Own copies given to employees who aren't in the W-2 list";

// ------------------------------------------------------------------ taking back

export const T167 = "Take back this record";
export const T168 = (name: string) => `Take back this record: ${name}`;
export const T169 = (name: string) => `Take back the record for ${name}?`;
export const T170 = (name: string, day: string) =>
  `You recorded that you gave ${name} your own copies of their 2026 W-2 on ${day}. Only take this back if that isn't right, for example because it was another employee or another date.`;
export const NEXT = "What happens next:";
export const T171 = (name: string) => `We may email you reminders about ${name}'s W-2 again.`;
/** `posts`: also what goes online. */
export const T172 = (name: string, posts = true) =>
  `We may email ${name} about their W-2.${posts ? " If they get W-2s online and the W-2 here matches the one you filed, we may also post it." : ""}`;
export const T173 =
  "You can't record your own copies again while the W-2 here matches the one you filed, not even with another date.";
export const T214 =
  "If you take this back, you can't record your own copies again, not even with another date.";
export const T175 =
  "Is only the date wrong? Take this back, then record the copies again with the right date.";
export const T176 = "Keep the record";
export const T177 = "Take it back";
export const T178 = (name: string) => `The record for ${name} is taken back.`;

// ------------------------------------------------------------------ the employee's page

/** `company`: null when no name is on file. */
export const T180 = (company: string | null, day: string, year = 2026) =>
  `${company ?? "Your employer"} recorded that they gave or mailed you a paper ${year} W-2 on ${day}. If you don't have it, contact ${company ?? "your employer"}.`;
/** Next to a download; T180 is for a year without one. */
export const T220 = (company: string | null, day: string, year = 2026) =>
  `This W-2 was put online here. ${company ?? "Your employer"} also recorded that they gave or mailed you a paper ${year} W-2 on ${day}. If you don't have the paper one, contact ${company ?? "your employer"}. If the amounts or other details on the two are different, ask ${company ?? "your employer"} which one to use.`;
export const T181 = (year = 2026) => `You can't download your ${year} W-2 here.`;

/**
 * What no text for the owner may say: that the employee sees the record, that a
 * copy had no mark, or that it was on time or late.
 */
const NOT_SAID: readonly [string, RegExp][] = [
  [
    "the employee sees it",
    /\b(they|employees?|she|he|[A-Z][a-z]+ [A-Z][a-z]+) (can |will |may |also |now )*(sees?|reads?|finds?|(is|are|gets?) (shown|told|notified|informed))\b|\b(shows?|shown|visible|appears?) (it |this )?(to|for) (them|the employee|employees)\b|on their (own )?(page|account)|their Payslips page/,
  ],
  ["a copy had no mark", /\bunmarked|\bnot marked CORRECTED|without (a mark|CORRECTED)/i],
  ["on time or late", /\bon time\b|\blate\b/i],
];
export const saysWrongly = (shown: string): string[] =>
  NOT_SAID.filter(([, re]) => re.test(shown)).map(([what]) => what);
