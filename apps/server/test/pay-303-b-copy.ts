/**
 * PAY-303, part B, page — the strings as approved, typed out and never imported
 * from the app (T190, T192 to T197, T211, T219, T221). Test-only; the implementer may not
 * edit this file. Synthetic names only. Published method: 2026 General
 * Instructions for Forms W-2 and W-3, https://www.irs.gov/pub/irs-pdf/iw2w3.pdf,
 * and 26 CFR 31.6051-1(j)(5). The W-2 for 2026 is due February 1, 2027.
 */

// ------------------------------------------------------------------ above the list

export const T192 =
  "Some employees got a 2026 W-2 online that's different from the one you filed. We'll post a corrected one that matches what you filed, and email them. We usually do that by the next morning. Their rows below say that we'll post it.";
export const T193 =
  "If the W-2s you filed with Social Security (SSA) were wrong, contact support right away, before the corrected W-2s go out. The employees need a Form W-2c instead, which this app doesn't make.";
export const T211 =
  "If W-2s or tax returns you sent to a state show the old details, ask that state how to correct them.";
export const NOTE = [T192, T193, T211];
/** The banner about corrected paper W-2s, and what follows it for somebody marked "electronic". */
export const BANNER = (n: number) =>
  n === 1
    ? '1 employee needs a corrected paper W-2 for 2026. Print it, give or mail it to them, then choose "Mark given on paper".'
    : `${n} employees need a corrected paper W-2 for 2026. Print each one, give or mail it to them, then choose "Mark given on paper".`;
export const T196 =
  'Anyone counted here who is marked "electronic" needs it on paper because our email about their W-2 failed.';
/** The note about the business name or address. */
export const NAME_NOTE =
  "Some employees will get a corrected W-2 online with the right business name or address. We usually post it by the next morning and email them.";

// ------------------------------------------------------------------ in a row

export const T194 = "Corrected W-2 will be posted";
export const NEEDED = "Corrected copy needed";
export const CHANGED = "W-2 changed: contact support";
export const T195 = (name: string) =>
  `${name} no longer works here, so they need the corrected W-2 on paper too. Select Print corrected W-2, give or mail it, then select Mark given on paper. We'll also post it online and email them.`;
export const T197 = (name: string) =>
  `The W-2 ${name} got online may be different from the one you filed, and we can't correct it from here. Don't print a new copy. Contact support.`;
export const DONT_PRINT = "Don't print a new copy. Contact support.";
export const PRINT = "Print corrected W-2";
export const MARK = "Mark given on paper";
export const COPY_D = "Download Copy D";

// ------------------------------------------------------------------ the message about failed emails

/** `when`: a date = give paper by then; "today"; after the due date "in time"; after 30 days "over". */
export function T219(name: string, failedOn: string, when: string): string {
  const post = `${name} didn't get the email that their 2026 W-2 is ready (email failed ${failedOn}). We'll post a corrected W-2 and email them again, usually by the next morning.`;
  const still = "If this message is still here after that, give them the corrected W-2 on paper";
  switch (when) {
    case "today":
      return `${post} Don't wait for that. Give them the corrected W-2 on paper today.`;
    case "in time":
      return `${post} ${still} as soon as you can, and no later than 30 days after the email failed.`;
    case "over":
      return `${post} ${still} as soon as you can.`;
    default:
      return `${post} ${still} by ${when}.`;
  }
}
/** Support has to look at it. `isOver`: after the 30th day. */
export const T221 = (name: string, failedOn: string, isOver: boolean): string =>
  `${name} didn't get the email that their 2026 W-2 is ready (email failed ${failedOn}). The W-2 ${name} got online may be different from the one you filed, and we can't correct it from here. Don't print a new copy. Contact support right away. If we can't reach ${name} by email, tell them by mail or in person as soon as you can${isOver ? "." : ", and no later than 30 days after the email failed."}`;
/** Everybody else whose email failed. */
export const GIVE_PAPER = (name: string, failedOn: string) =>
  `1 employee didn't get the email that their 2026 W-2 is ready: ${name} (email failed ${failedOn}). Give them a paper copy within 30 days.`;

// ------------------------------------------------------------------ next to the owner's own copies

/** The two paragraphs of the note about the business name or address. */
export const NAME_NOTES = [
  NAME_NOTE,
  "If the W-2s you filed with Social Security (SSA) had the wrong name or address too, contact support right away, before the corrected W-2s go out. The employees need a Form W-2c instead, which this app doesn't make.",
];
export const T190 = (name: string) =>
  `${name} also got a different W-2 online, so the corrected one has to go online too. We'll post it and email them, usually by the next morning. You don't need to do anything for that.`;
/** The banner about rows for support while the EIN as filed isn't recorded; it counts them. */
export const EIN_BANNER =
  "1 employee's 2026 W-2 changed after they got it. Don't give them a new copy from this app. We didn't record which EIN you filed with, so the EIN on it could be wrong. Contact support.";
