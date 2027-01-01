/**
 * PAY-304: what the pages say when nobody can tell which business name and
 * address a W-2 or W-3 shows (`employerNotKnown`), and about the corrected W-2s of
 * a filed year. Pure.
 */

import type { W2FiguresRow } from "./api";

type Row = Pick<W2FiguresRow, "stateLines" | "employerNotKnown">;

/** One case: a bold lead and its paragraphs, the first on the same line as the lead. */
interface EmployerNoteItem {
  lead: string;
  text: string[];
}

interface EmployerNote {
  intro: string;
  /** Directly after the intro; only while the year is not marked as filed. */
  alreadyFiled: string | null;
  items: EmployerNoteItem[];
}

/** Whom to tell about a move or a new name; also used by the company window and the filing page. */
export const TELL_IRS_MOVED = "If your business moved, tell the IRS on Form 8822-B.";
export const TELL_IRS_RENAMED =
  "If your business changed its legal name, write to the IRS to tell them.";
export const TELL_STATES =
  "If your business moved or changed its legal name, also update it with each state agency where you have a payroll tax or unemployment account. This app doesn't do that for you.";

const INTRO =
  "Some W-2s below are marked \"Check business name and address\". Your business name or address may have changed here, and we can't tell which one those W-2s show. Look at the employee's copy, or at a copy you kept.";
const RIGHT: EmployerNoteItem = {
  lead: "It was right when you gave out the W-2.",
  text: [
    "For example, you moved or changed the name later, or it's only written differently. You don't have to do anything here about the name and address on that W-2. If you print it again, don't write CORRECTED on it.",
    TELL_STATES,
  ],
};
const WRONG_LEAD = "It was wrong.";
const WRONG_TEXT = [
  "The employee needs a corrected W-2. For the W-2s marked here, we don't make one automatically just because the name or address was wrong.",
  "First check that the name and address under Config → Company are right. Then print the employee's W-2 from the list below. If CORRECTED isn't printed on it, write it on Copies B, C and 2. Give it to the employee before you mark the W-2s as filed.",
  "If you already printed a paper Copy A (the SSA's copy) with the wrong details, check the VOID box at the top of it. Don't send it, unless a correct W-2 is on the same page. Then send the whole page.",
];
const SENT_TO_STATE =
  "If you've already sent these W-2s to a state, ask that state whether it wants a correction.";
const ALREADY_FILED =
  "Already filed these W-2s with Social Security (SSA)? Mark them as filed first, then check this page again. If this note is still here, its steps are different. It can stay here even after you've given out a corrected copy.";
const WRONG_FILED_LEAD = "It was wrong, and the employee hasn't been given a corrected copy yet.";
const WRONG_FILED_TEXT = [
  "Give the employee a Form W-2c (a corrected W-2) with the right name and address. This app doesn't make Form W-2c. Don't write CORRECTED on a W-2 from this app instead.",
  "Ask a tax professional how to fill in the form, and whether anything has to go to SSA. If SSA might not recognize your business by the name you filed, call SSA at 800-772-6270.",
];
const W2C_FOR_STATES =
  "If you give employees a Form W-2c, ask each state on their W-2s whether it wants one too.";

/** For W-2s with these states; California doesn't take a copy: it gets the wages with Form DE 9C. */
export const w2cForStates = (states: readonly string[]): string[] =>
  states.some((s) => s !== "CA") ? [W2C_FOR_STATES] : [];

/** The note above the year's W-2s; null when no W-2 has the flag. */
export function employerNote(rows: readonly Row[], filed: boolean): EmployerNote | null {
  if (!rows.some((r) => r.employerNotKnown)) return null;
  const states = rows.flatMap((r) => r.stateLines.map((l) => l.state));
  const wrong = filed
    ? {
        lead: WRONG_FILED_LEAD,
        text: [...WRONG_FILED_TEXT, ...w2cForStates(states)],
      }
    : { lead: WRONG_LEAD, text: [...WRONG_TEXT, ...(states.length > 0 ? [SENT_TO_STATE] : [])] };
  return { intro: INTRO, alreadyFiled: filed ? null : ALREADY_FILED, items: [RIGHT, wrong] };
}

/** Above the W-2s of a filed year when a row has `employerCorrectionOwed` on paper and isn't blocked. */
export const FILED_CORRECTION_TEXT = [
  'Some employees still need a paper copy of a corrected W-2 with the right business name or address. They\'re marked "Corrected copy needed" below. Print it, give it to the employee now, and select Mark given on paper.',
  "If the W-2s you filed with Social Security (SSA) had the wrong name or address too, don't use this copy. The employee needs a Form W-2c instead, which this app doesn't make.",
];

/** The same for the rows owed online: the daily job posts the corrected W-2. */
export const FILED_CORRECTION_ONLINE_TEXT = [
  "Some employees will get a corrected W-2 online with the right business name or address. We usually post it by the next morning and email them.",
  "If the W-2s you filed with Social Security (SSA) had the wrong name or address too, contact support right away, before the corrected W-2s go out. The employees need a Form W-2c instead, which this app doesn't make.",
];

/** PAY-303: above the list, for the rows whose W-2 online is corrected by a posting ("to_post"). */
export const filedW2OnlineTexts = (year: number): string[] => [
  `Some employees got a ${year} W-2 online that's different from the one you filed. We'll post a corrected one that matches what you filed, and email them. We usually do that by the next morning. Their rows below say that we'll post it.`,
  "If the W-2s you filed with Social Security (SSA) were wrong, contact support right away, before the corrected W-2s go out. The employees need a Form W-2c instead, which this app doesn't make.",
  "If W-2s or tax returns you sent to a state show the old details, ask that state how to correct them.",
];
/** In Delivery of such a row, unless paper is still owed too. */
export const WILL_BE_POSTED_TAG = "Corrected W-2 will be posted";
/** Above the buttons of such a row, while paper is owed too. */
export const paperTooText = (name: string): string =>
  `${name} no longer works here, so they need the corrected W-2 on paper too. Select Print corrected W-2, give or mail it, then select Mark given on paper. We'll also post it online and email them.`;
/** After the banner that counts the corrected paper W-2s. */
export const ELECTRONIC_ON_PAPER_TEXT =
  'Anyone counted here who is marked "electronic" needs it on paper because our email about their W-2 failed.';
/** Only support can correct their W-2 online; the next sentence sends the owner there. */
export const onlineForSupportReason = (name: string): string =>
  `The W-2 ${name} got online may be different from the one you filed, and we can't correct it from here. Don't print a new copy.`;
/** On the row. */
export const onlineForSupportText = (name: string): string =>
  `${onlineForSupportReason(name)} Contact support.`;

/** The same for the rows with `employerCorrectionBlocked`; null when there is none. */
export function blockedCorrectionText(count: number, year: number): string | null {
  if (count === 0) return null;
  return count === 1
    ? `1 employee still needs a corrected ${year} W-2 with the right business name or address. But other details on their W-2 may have changed here after you marked the W-2s as filed. Don't give them a new copy from this app, because it may not match what you filed. If what you filed was wrong, they need a Form W-2c, which this app doesn't make. Contact support.`
    : `${count} employees still need a corrected ${year} W-2 with the right business name or address. But other details on their W-2s may have changed here after you marked the W-2s as filed. Don't give them new copies from this app, because they may not match what you filed. If what you filed was wrong, they need a Form W-2c, which this app doesn't make. Contact support.`;
}

/** On each W-2 with the flag. */
export const EMPLOYER_CHECK_TAG = "Check business name and address";

/** Under the W-3 of a filed year; `filedOn` as the page writes dates. */
export function w3EmployerNotKnownText(filedOn: string): string {
  return `We can't tell which business name and address were on file here on your filing date, ${filedOn}. The W-3 on this page shows the ones on file now. To see what you sent, use the copy you saved when you filed.`;
}

/** Under the employee's own W-2. */
export const MY_W2_EMPLOYER_TEXT =
  "The employer's name or address on this copy may be different from an earlier copy, for example if the employer has moved.";

/** The second paragraph of the "Mark as filed" note: another exception to the first. */
export const MARK_FILED_EMPLOYER_TEXT =
  "Another exception: is only your business name or address different from what you sent? You can still record the filing. If they changed here after the filing date, Copy D shows the new ones. We record the ones that were here on the filing date, if we can tell. Keep your own copy of what you sent. If you also changed or added your EIN here after the filing date, the next two paragraphs tell you whether you can record the filing.";
