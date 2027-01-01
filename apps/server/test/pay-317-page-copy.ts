/**
 * PAY-317 M1, page and email — the strings as approved, typed out and never
 * imported from the app. Independent test author; the implementer may not edit
 * this file. Synthetic names only.
 *
 * Source: pay-317-m1-ux.md, sections 2 and 5 (the IDs are T1 to T120 and R1 to
 * R14), and the note on {when} at its top. Published method: 2026 General
 * Instructions for Forms W-2 and W-3, https://www.irs.gov/pub/irs-pdf/iw2w3.pdf.
 * The W-2 for 2026 is due February 1, 2027 (January 31 is a Sunday).
 */

type Phase = "before" | "on" | "late";
export const DUE = "February 1, 2027";

/** "A", "A and B", "A, B and C". */
export const names = (list: readonly string[]): string =>
  list.length < 2
    ? (list[0] ?? "")
    : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
/** T104's sentence of the phase. */
export const doIt = (p: Phase): string =>
  ({ before: `Do this by ${DUE}.`, on: "Do this today.", late: "Do this as soon as you can." })[p];

// ------------------------------------------------------------------ 2.1 rows and note

export const T1 = "Print W-2 as filed";
export const T2 = (name: string) => `Print W-2 as filed: ${name}`;
export const T3 = "Mark given on paper";
export const T4 = (name: string) => `Mark given on paper: ${name}`;
export const T5 = "This prints the details we recorded as filed, not today's.";
export const T6 =
  "Copy D shows today's details, not the ones you filed. Don't use it to check the print, and don't give it out.";
export const T7 = "The W-2 here is on hold, but you can print the one we recorded as filed.";
export const T8 = (date: string) => `Printed as filed ${date}. Not marked as given yet`;
export const T9 =
  "Our record of the filing changed after you printed this W-2. If you already gave them that print, select Mark given on paper. If you didn't, don't give it out. Contact support.";
export const T98 =
  "If you already gave them the copy from Print W-2 as filed, select Mark given on paper.";
export const T10 = (name: string) => `${name}'s 2026 W-2`;
export const T102 = "Not in the W-2 list below";
export const T103 = (list: readonly string[]) =>
  list.length === 1
    ? `${list[0]} was in our record of the W-2s you filed, but this app has no 2026 W-2 for them now. We have no record that we sent them the W-2 you filed, or that you marked it as given.`
    : `${names(list)} were in our record of the W-2s you filed, but this app has no 2026 W-2s for them now. We have no record that we sent them the W-2s you filed, or that you marked them as given.`;
export const T104 = (p: Phase) =>
  `Select Print W-2 as filed, give or mail the copies, then select Mark given on paper. ${doIt(p)}`;

// ------------------------------------------------------------------ 2.2 compare and confirm

export const T11 = (name: string) => `Print ${name}'s 2026 W-2 as filed`;
export const T12 = (name: string) =>
  `Get the W-2 you filed for ${name}: your own copy, not a new download from this app. Compare it with the details below. We'll use these details for the employee copies (B, C and 2).`;
export const T13 = {
  name: "Employee",
  ssn: "Social Security number",
  ein: "Your EIN",
  employer: "Business name and address",
};
export const T15 = [
  "Box 1, wages, tips, other compensation",
  "Box 2, federal income tax withheld",
  "Box 3, Social Security wages",
  "Box 4, Social Security tax withheld",
  "Box 5, Medicare wages and tips",
  "Box 6, Medicare tax withheld",
];
export const T16 = {
  label: "Boxes 15 to 17",
  line: (state: string, number: string | null, wages: string, tax: string) =>
    `${state}: ${number === null ? "no number" : `number ${number}`}, wages ${wages}, tax ${tax}`,
  none: "No state",
};
export const T17 = {
  label: "Employee's address (the one on file now)",
  none: "No address on file, so this print won't show one. Close this window and add their address first, above all if you'll mail it.",
};
export const T18 =
  "This app doesn't record boxes 7 to 14 or 18 to 20, so they'll be empty on this print.";
export const T19 = (name: string) =>
  `This print will say CORRECTED. ${name} got a W-2 from this app before you filed, and it may have shown different details. This one replaces it.`;
export const T20 = "Does the W-2 you filed show the same?";
export const T21 = {
  figures:
    "The name, the last 4 digits of the Social Security number and EIN, and the amounts in boxes 1 to 6 are the same.",
  lines: "Every state line is the same: state, number, wages and tax.",
  noOther: "No other state is listed.",
  noState: "No state is listed.",
};
export const T22 = "Yes, all of it is the same";
export const T23 = "No, something is different";
export const T24 = "I'm not sure";
export const T25 =
  "Were boxes 7 to 14 and boxes 18 to 20 empty on the W-2 you filed, with nothing checked in box 13?";
export const T26 = "Yes, they were empty";
export const T27 = "No, something was filled in or checked";
export const T28 =
  "For Maryland, local tax goes in box 17, so it's normal that boxes 18 to 20 are empty.";
export const T29 = (state: string, name: string) =>
  `Our record has no ${state} account number in box 15 for ${name}. Look at the W-2 you filed, not a new download. Was box 15 empty there too?`;
export const T30 = (state: string) =>
  `If you also sent this W-2 to ${state}, check that copy too. If either one had a number, choose "No".`;
export const T31 = `Yes, there was no number (or it said "Applied for")`;
export const T32 = "No, it had a number";
export const T33 = (state: string, name: string) =>
  `This copy will show no ${state} number, like the W-2 you filed. Some states require the number on the employee's copy. Once you have it, give ${name} a Form W-2c (a corrected W-2) and ask ${state} whether it wants one too. If the number is the only change, don't send the W-2c to SSA. This app doesn't make Form W-2c.`;
export const T34 = (state: string) =>
  `This copy will show no ${state} number, like the W-2 you filed. If you have a ${state} withholding account, ask ${state} whether the number should be added.`;
export const T35 = "Is this the business name and address on the W-2 you filed?";
export const T36 =
  "We're not sure which one was on it. Compare every line with the W-2 you filed. If you can't, use your own copy of a Form 941 or 944 you sent to the IRS for 2026. Don't use a new download from this app: it shows the name and address on file now.";
export const T37 = "Yes, it's the same";
export const T38 = "No, it's different";
const GIVE = (name: string) => `Give ${name} copies B, C and 2 of the W-2 you filed instead.`;
export const T39 = (name: string) =>
  `We can't print this copy, because it would be different from the W-2 you filed. ${GIVE(name)}`;
export const T40 = (state: string, name: string) =>
  `We can't print this copy. The W-2 you filed had a ${state} number, and we don't have it on record. ${GIVE(name)}`;
export const T41 =
  "Nothing was printed. Find the W-2 you filed, compare it with the details here, then come back.";
export const T42 = (state: string) =>
  `Nothing was printed. Find the W-2 you filed and check box 15 for ${state}, then come back.`;
export const T43 = (name: string) =>
  `We can't print this copy, because the business name or address on it could be wrong. ${GIVE(name)}`;
export const T44 =
  "Can't find the W-2 you filed? If you made it in W-2 Online on Social Security's website (Business Services Online), look there for the PDF of your report. SSA keeps it only for a limited time. Still nothing? Contact support.";
export const T45 = (name: string) =>
  `If you can't give ${name} their W-2 by ${DUE}, you can ask the IRS for more time with Form 15397. Send it by that date. Approval isn't automatic.`;
export const T46 = "Cancel";
export const T47 = "Confirm and make the PDF";
export const T48 = "Making the PDF…";
export const T49 = "Choose an answer.";

// ------------------------------------------------------------------ 2.3 open and print

export const T50 = (name: string) => `${name}'s W-2 is ready to print`;
export const T51 =
  "We haven't recorded it as given yet. You do that after you've handed it over or mailed it.";
export const T52 = (name: string, p: Phase): string[] => [
  "Open the PDF and print every page.",
  "Compare the full Social Security number, EIN and state numbers with the W-2 you filed. If one is different, don't give it out. Contact support.",
  {
    before: `Give it to ${name} or mail it by ${DUE}.`,
    on: `Give it to ${name} or mail it today.`,
    late: `Give it to ${name} or mail it as soon as you can.`,
  }[p],
  "Come back to this page and select Mark given on paper.",
];
export const T53 = "Open the PDF";
export const T53_SPOKEN = "(opens in a new tab)";
export const T54 =
  "You can open this PDF until the end of today. After that, select Print W-2 as filed again.";
export const T99 = "If the PDF doesn't open, wait a minute, then select Open the PDF again.";
export const T55 = "Close";

// ------------------------------------------------------------------ 2.4 mark given on paper

export const T56 = (name: string) => `Mark ${name}'s 2026 W-2 as given?`;
export const T57 = (name: string) =>
  `Only do this after you've handed ${name} the W-2 you printed here, or mailed it.`;
export const T58 = "Date you handed it over or mailed it";
export const T59 = "If you mailed it, use the day you mailed it, not the day it arrives.";
export const T60 = "Year-month-day, for example 2027-01-20";
export const T61 = "Enter the date you handed it over or mailed it.";
export const T62 = "This date is in the future. Enter the day you handed it over or mailed it.";
export const T63 = (day: string) =>
  `You printed this W-2 here on ${day}. Enter that date or a later one.`;
export const T64 =
  "Check the date. It can't be in the future or before the day you printed this W-2.";
export const T65 = (name: string) =>
  `I gave or mailed ${name} copies B, C and 2. They have the name, Social Security number, EIN, amounts and state boxes that I filed.`;
export const T66 = "Check this box only if it's true. If it isn't, don't mark this W-2 as given.";
export const T67 = "You can't undo this.";
export const T68 = "Yes, it's been given";
export const T68_BUSY = "Saving…";
export const T69 = (name: string) => `${name}'s 2026 W-2 is marked as given.`;

// ------------------------------------------------------------------ 2.5 after recording

export const T70 = (date: string) => `Given on paper ${date}, as filed`;
export const T71 =
  "The W-2 here is different from the one you filed and gave them. If the name, SSN, EIN, a state number, an amount, or a code or checkbox on what you filed was wrong, they need a Form W-2c (a corrected W-2), which this app doesn't make.";
export const T106 = (name: string) =>
  `Did ${name} lose the copy you gave them? Write REISSUED STATEMENT on the new copies B, C and 2 before you hand them over.`;
export const T72 = "Print this copy again";
export const T72_NAME = (name: string) => `Print this copy again: ${name}`;
export const T73 = "Different from what you filed";
export const T74 =
  "Our record of the filing changed after you gave them this W-2. One of our records may be wrong, or you filed a Form W-2c (a corrected W-2) for them. Don't give them another W-2 from this app. Contact support.";

// ------------------------------------------------------------------ 2.6 refusals

export const T75 = "We can't print this W-2 as filed";
export const T75_MARK = "Could not mark the W-2 as given";
export const T76 = GIVE;
const NO_OWN_COPY = "If you don't have your own copy, contact support.";

export type Code =
  | "w2_identity_not_recorded"
  | "w2_identity_missing"
  | "w2_filed_unreadable"
  | "w2_revisions_differ"
  | "w2_changed_after_filing"
  | "w2_employer_not_known"
  | "w2_not_in_filing"
  | "w2_matches_filing"
  | "w2_already_given"
  | "w2_filed_changed"
  | "w2_year_not_filed"
  | "form_not_available"
  | "w2_not_ready"
  | "w2_state_number_not_stored";
/** PAY-303: also when there are three records, or one leaves them out. */
export const REVISIONS_DIFFER = (name: string): string =>
  `Our record of the W-2 you filed for ${name} was changed later, and the details are different. One of our records may be wrong or may leave them out, or you filed a Form W-2c (a corrected W-2). We can't tell which.`;
/** Reason and next step; null: T76 is the next step. */
const REFUSALS: Record<Code, (name: string, state: string) => [string, string | null]> = {
  w2_identity_not_recorded: (n) => [
    `We didn't record the name, Social Security number or EIN that was on ${n}'s W-2 when you filed it. We won't guess.`,
    null,
  ],
  w2_identity_missing: (n) => [
    `When you filed, there was no Social Security number for ${n} or no EIN on file here. We don't know what you sent instead.`,
    null,
  ],
  w2_filed_unreadable: (n) => [
    `We can't read our record of the W-2 you filed for ${n}. This is a problem in the app, not something you entered.`,
    null,
  ],
  w2_revisions_differ: (n) => [REVISIONS_DIFFER(n), "Contact support before you give them a W-2."],
  w2_changed_after_filing: (n) => [
    `${n} got a different W-2 from this app after you filed.`,
    "Don't give them another one from this app. Contact support.",
  ],
  w2_employer_not_known: (n) => [
    `We can't tell which business name and address was on the W-2 you filed for ${n}.`,
    null,
  ],
  w2_not_in_filing: (n) => [
    `${n} isn't in our record of the W-2s you filed.`,
    "Reload this page and follow the steps for them.",
  ],
  w2_matches_filing: (n) => [
    `The amounts and state boxes on ${n}'s W-2 here now match the ones you filed, so this print isn't available.`,
    "Reload this page to see what to do next. Before you give out a W-2, check the name, Social Security number and business name and address.",
  ],
  w2_already_given: (n) => [
    `${n}'s 2026 W-2 is already marked as given.`,
    "Reload this page to see the date.",
  ],
  w2_filed_changed: () => [
    "Our record of the filing changed while this window was open. Nothing was printed.",
    "Close this window and select Print W-2 as filed again to check the new details.",
  ],
  w2_year_not_filed: () => [
    "The 2026 W-2s aren't marked as filed here, so we have no filed W-2 to print.",
    "Reload this page.",
  ],
  form_not_available: () => ["The official 2026 W-2 form isn't in the app yet.", null],
  w2_not_ready: (n) => [
    `We can't read something we need for this print, such as an earlier W-2 or the address of ${n}.`,
    null,
  ],
  w2_state_number_not_stored: (_n, state) => [
    `You told us that the W-2s you filed had a ${state} number we don't have on record.`,
    null,
  ],
};
/** In a row, the note, the email and the message of 1.7. */
export function refusal(code: Code, name: string, state = ""): string {
  const [reason, next] = REFUSALS[code](name, state);
  return `${reason} ${next ?? `${T76(name)} ${NO_OWN_COPY}`}`;
}
/** P5: they get no steps to give out copies, only the reason and its next step. */
export const onlySupport = (code: string | undefined): boolean =>
  code === "w2_revisions_differ" || code === "w2_changed_after_filing";
/** In the window: T44 follows T76, and T45 until the due date. */
export function refusalInWindow(code: Code, name: string, p: Phase, state = ""): string {
  const [reason, next] = REFUSALS[code](name, state);
  if (next !== null) return `${reason} ${next}`;
  return [reason, T76(name), T44, ...(p === "late" ? [] : [T45(name)])].join(" ");
}
/** When marking (T68), only these two. */
export const MARK_REFUSED = {
  w2_already_given: (name: string) => refusal("w2_already_given", name),
  w2_filed_unreadable: (name: string) =>
    `${REFUSALS.w2_filed_unreadable(name, "")[0]} Contact support.`,
};

// ------------------------------------------------------------------ 2.7 errors

export const T77 =
  "We couldn't load the details we recorded as filed. Check your connection and try again.";
export const TRY_AGAIN = "Try again";
export const T78 =
  "We couldn't make the PDF. Nothing is recorded as given. Check your connection and try again.";
export const T79 = {
  row: (name: string) =>
    `We can't tell whether that was saved. Close this window and look at Delivery for ${name} before you try again.`,
  noRow:
    "We can't tell whether that was saved. Close this window and look at the top of the page before you try again.",
};
export const T80 = "You've made many PDFs in a short time. Wait a minute, then try again.";
export const T81 =
  "This PDF link has ended. Go back to the W-2/W-3 page and select Print W-2 as filed again.";
export const T105 = "This page is out of date. Reload it, then try again.";

// ------------------------------------------------------------------ 2.8 note and email

/** T82 to T85 for the people of one block; `noRow`: those of them without a W-2 now. */
export function printSteps(
  list: readonly string[],
  noRow: readonly string[],
  where: "page" | "email",
): string[] {
  const one = list.length === 1;
  const compare = one
    ? "Compare the details we show with your own copy of the W-2 you filed."
    : "Compare the details we show with your own copies of the W-2s you filed.";
  let select = one
    ? "Select Print W-2 as filed next to their name in the list below."
    : "Select Print W-2 as filed next to each name in the list below.";
  let more = "";
  if (where === "email")
    select = `On the W-2/W-3 page, select Print W-2 as filed for ${one ? "them" : "each of them"}.`;
  else if (noRow.length === list.length) select = "Select Print W-2 as filed under these steps.";
  else if (noRow.length > 0) more = ` For ${names(noRow)}, the button is under these steps.`;
  const leave = where === "page" ? "They leave this list" : "They leave the list on that page";
  return [
    `${select} ${compare}${more}`,
    one
      ? `Print copies B, C and 2, and give or mail them to ${list[0]}. Don't give them any other W-2 from this app.`
      : "Print copies B, C and 2 for each of them, and give or mail them out. Don't give out any other W-2s from this app.",
    `Then select Mark given on paper${one ? "" : " for each one"}. ${leave}, and we stop emailing you about them.`,
    one
      ? "If the details don't match the W-2 you filed, or you're not sure, don't print it. Give them your own copies (B, C and 2) of the W-2 you filed, then select Mark own copies as given. If you don't have any, contact support."
      : "If someone's details don't match the W-2 you filed, or you're not sure, don't print that W-2. Give them your own copies (B, C and 2) of the W-2 you filed, then select Mark own copies as given. If you don't have any, contact support.",
  ];
}
const OWN_COPY = "Already gave them your own copy?";
/** Where "Mark own copies as given" is for these people; `noRow`: those without a W-2 now. */
export function ownWhere(
  list: readonly string[],
  noRow: readonly string[],
  where: "page" | "email",
): string {
  const one = list.length === 1;
  if (where === "email") return `on the W-2/W-3 page${one ? "" : " for each of them"}`;
  if (noRow.length === list.length)
    return one ? `under "${list[0]}'s 2026 W-2" in this note` : "under each name in this note";
  const below = `next to ${one ? "their name" : "each name"} in the list below`;
  return noRow.length === 0 ? below : `${below}. For ${names(noRow)}, the button is in this note`;
}
/** The step after the own copies were given. */
export const T128 = (at: string, where: "page" | "email") =>
  `Then select Mark own copies as given ${at}. ${where === "page" ? "They leave this list" : "They leave the list on that page"}, and we stop emailing you about them.`;
export const T86 = (at: string) =>
  `${OWN_COPY} If it matches the one you filed, select Mark own copies as given ${at}. They leave this list, and we stop emailing you about them.`;
export const T86_BOLD = OWN_COPY;
export const T87 = (p: Phase, at: string) =>
  `${OWN_COPY} If it matches the one you filed, select Mark own copies as given ${at}. ${p === "late" ? "They then leave the list on that page." : "Until you do, you may get this email again."}`;

// ------------------------------------------------------------------ 2.10 employees who have a W-2

export const T107 = (name: string) =>
  `The W-2 here is different from the one you filed, so don't give it out. The amounts and state boxes on the W-2 ${name} already has are the ones you filed. If the name and Social Security number on it are too, you don't need to give them another copy. If they aren't, contact support.`;
export const T108 = (name: string, p: Phase) =>
  `The W-2 ${name} has is different from the one you filed. The W-2 here is different too, so we can't print it. Give ${name} copies B, C and 2 of the W-2 you filed, and write CORRECTED on them first. ${doIt(p)} If you don't have them, contact support.`;
export const T110 = (name: string) =>
  `The W-2 here is different from the one you filed, so don't give it out. The W-2 ${name} has may be different too. Compare it with the one you filed. If they're the same, you don't need to give them another copy. If not, or if you can't compare them, contact support.`;
/** {when} of T112 and T115: `by`, "today", or once that day is over. */
export const WHEN = {
  by: (day: string) => `by ${day}`,
  today: "today",
  late: "as soon as you can, and no later than 30 days after our email failed",
  /** P8: late, and the 30 days are over. */
  over: "as soon as you can",
};
export const T112 = (name: string, when: string) =>
  `Our email telling ${name} that their W-2 is ready didn't arrive, so they may not have it. The W-2 here is different from the one you filed, so we can't print it. Give ${name} copies B, C and 2 of the W-2 you filed ${when}. If you don't have them, contact support.`;
export const T113 =
  "They also have an older W-2 with different details, so write CORRECTED on the copies first.";
export const T114 = "Needs the W-2 you filed";
/** `list`: "Ann One (email failed January 13, 2027)", as the page names them. */
/** `mark`: where "Mark own copies as given" is, when somebody in it can be recorded. */
export const T115 = (list: readonly string[], when: string, mark?: string) =>
  `${cantPrint(list, when)}${mark === undefined ? "" : ` Once you've given or mailed them, select Mark own copies as given ${mark}.`}`;
const cantPrint = (list: readonly string[], when: string) =>
  list.length === 1
    ? `1 employee didn't get the email that their 2026 W-2 is ready: ${list[0]}. We can't print the W-2 you filed for them here. Give them copies B, C and 2 of the W-2 you filed ${when}. If you don't have them, contact support.`
    : `${list.length} employees didn't get the email that their 2026 W-2 is ready: ${list.join(", ")}. We can't print the W-2s you filed for them here. Give each of them copies B, C and 2 of the W-2 you filed ${when}. If you don't have them, contact support.`;
/** The text of today, for the others. */
export const NOTICE_FAILED = (list: readonly string[], year = 2026) =>
  `${list.length === 1 ? "1 employee" : `${list.length} employees`} didn't get the email that their ${year} W-2 is ready: ${list.join(", ")}. Give them a paper copy within 30 days.`;
/** `mark`: where the button is, when they can be recorded; `corrected`: they have an older W-2. */
export const T116_WITH = (mark?: string, corrected = false) =>
  [
    "If they need a paper copy, give them copies B, C and 2 of the W-2 you filed.",
    ...(corrected ? ["Write CORRECTED on them first."] : []),
    ...(mark === undefined ? [] : [`Then select Mark own copies as given ${mark}.`]),
  ].join(" ");
export const T116 = T116_WITH();
export const T117 =
  "If someone can't sign in, give them a paper copy, then select Mark handed on paper. If that button isn't there, follow the text in its place.";
export const T117_BEFORE =
  "If someone can't sign in, give them a paper copy and select Mark handed on paper.";
export const T120 = 'For employees marked "Different from what you filed":';
export const T118 =
  "If the name, SSN, EIN, a state number, an amount, or a code or checkbox on what you filed was wrong, they also need a Form W-2c (a corrected W-2), which this app doesn't make. Send it to SSA too, with a Form W-3c. If only the state or local boxes (15 to 20) were wrong, don't send it to SSA. Ask the state or local tax agency whether it wants one. If the EIN was wrong, SSA needs two sets of Forms W-2c and W-3c. If you have questions, call SSA at 800-772-6270.";

// ------------------------------------------------------------------ 5 replaced texts

export const T88 =
  "The W-2 here may not match the one you filed, so don't give it out. Give them the one from Print W-2 as filed instead.";
export const T89 = (name: string) =>
  `${name}'s 2026 W-2 here may not match the one you filed, so marking it could record the wrong figures. Reload the page. Then follow the note at the top, or the text next to their name.`;
export const T90 =
  "If an employee on hold doesn't have their W-2 yet and you sent SSA one, look for Print W-2 as filed next to their name. If it isn't there, follow the text next to their name. If there is none, give them the employee copies (B, C and 2) with the same amounts and EIN you sent.";
export const T91 = (by: string) =>
  `If the W-2 here is still on hold or doesn't match what you sent, don't give it out. Look for Print W-2 as filed next to the employee's name on the W-2/W-3 page. If it's there, use it, and give or mail them that W-2 ${by}. If it isn't, follow what the page says for them. If it says nothing, give them the employee copies (B, C and 2) with the same amounts and EIN you sent to SSA ${by}.`;
export const T92 =
  "Print packet doesn't work for a W-2 on hold, so fix the hold first, or use Print W-2 as filed if the W-2/W-3 page shows it for them.";
export const T93 =
  "Print packet doesn't work for a W-2 on hold, so fix the hold today, or use Print W-2 as filed if the W-2/W-3 page shows it for them.";
export const T94 =
  "For employees on paper delivery, use the button next to their name: Print W-2 as filed, or Print packet (Copies B, C and 2, and instructions). If there's no print button, follow the text there. Employees who get W-2s online download their own once it's been sent or given to them.";
export const T94_BEFORE =
  "Print the packet (Copies B/C/2 + instructions) for employees on paper delivery; employees who get W-2s online download their own.";
const RECONSENT = (n: number, middle: string) =>
  `${n === 1 ? "1 employee needs" : `${n} employees need`} to agree to the new online-W-2 terms.${middle} They'll see a prompt on their Payslips page.`;
export const T95 = (n: number) =>
  RECONSENT(
    n,
    ' Until they do, give them a paper 2026 W-2 with the print button next to their name: "Print W-2 as filed" or "Print packet". If there is none, follow the text there.',
  );
export const T95_HOLD = (n: number) => RECONSENT(n, "");
export const T95_BEFORE = (n: number, year: number) =>
  RECONSENT(n, ` Until they do, give them a paper ${year} W-2 with "Print packet".`);
const CONTACT = (middle: string) =>
  `Online W-2s are off until you add a W-2 contact.${middle} Add it under Config → Company → W-2 contact.`;
export const T96 = CONTACT(
  ' Until then, every employee gets a paper W-2: use "Print W-2 as filed" or "Print packet", whichever shows next to their name. If neither shows, follow the text there.',
);
export const T96_HOLD = CONTACT("");
export const T96_BEFORE = CONTACT(
  ' Until then, every employee gets a paper W-2: use "Print packet" for each one.',
);
export const T97 = (state: string) =>
  `Some states require the number on the W-2. If ${state} gave you one, add it under Config → Company → State tax account numbers before you file. If you don't have one, ask ${state} whether you need it.`;
export const T100 =
  "One exception: if Print W-2 as filed shows for someone below, you can give them that W-2 now. It uses the figures we recorded as filed, not today's.";
export const T101 =
  "One exception: if the W-2/W-3 page shows Print W-2 as filed for someone, you can give them that W-2 now. It uses the figures we recorded as filed, not today's.";
