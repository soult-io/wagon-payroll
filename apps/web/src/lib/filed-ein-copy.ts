/**
 * PAY-304: the message after a W-2/W-3 was recorded with an EIN that is not the
 * one on file now. Every string and condition. Pure: no Vue, no I/O. EINs come
 * masked from the server.
 */

import { useDates } from "../composables/useDates";
import type { EinAsFiled } from "./api";
import { WRONG_EIN_AT_IRS, WRONG_EIN_AT_SSA, WRONG_EIN_AT_STATE } from "./ein-copy";

/** Text, or a mask with what a screen reader says instead of the dots. */
export type Piece = string | { mask: string; spoken: string };

export interface FiledEinContent {
  title: string;
  /** One entry per paragraph. */
  lead: Piece[][];
  subheading: string;
  items: { bold: string; text: string }[];
  /** Shown when the confirmation PDF did not upload. */
  uploadFailed: string | null;
}

type Body = Omit<FiledEinContent, "uploadFailed" | "lead"> & { lead: string[] };

/** Splits a text at its masks ("••••1234"). */
export function pieces(text: string): Piece[] {
  return text
    .split(/(••••\S{4})/)
    .filter((part) => part !== "")
    .map((part, i, all) => {
      if (!part.startsWith("••••")) return part;
      const before = all[i - 1] ?? "";
      const digits = [...part.slice(4)].join(" ");
      return { mask: part, spoken: before.endsWith("end in ") ? digits : `ending in ${digits}` };
    });
}

export function plainText(parts: Piece[]): string {
  return parts.map((p) => (typeof p === "string" ? p : p.mask)).join("");
}

const NOT_SURE = "You're not sure.";
const SAVED_COPY = "Look at the copy you saved when you filed. The EIN is in box b of each W-2.";
const NO_COPY = "No copy? Ask SSA (800-772-6270) if they can tell you which EIN they received.";
const noDownload = (why: string) => `Don't use a new download from this app, because ${why}.`;

const SENT_WRONG = `${WRONG_EIN_AT_SSA} ${WRONG_EIN_AT_STATE} ${WRONG_EIN_AT_IRS}`;
const SENT_NONE =
  "Ask SSA (800-772-6270) or a tax professional whether you need to correct the W-2s, and how. This app doesn't make the forms for that. If you also sent W-2s, payroll tax returns or unemployment reports to a state without an EIN, ask that state agency too.";
const NO_MATCH =
  "Our record doesn't match what you sent. Contact support. If the EIN you sent was wrong, you'll also need to correct it with SSA.";
const NO_MATCH_OR_NONE = `${NO_MATCH} If you sent none, or "Applied For", ask SSA (800-772-6270) whether you need to correct the W-2s.`;

function different(filed: string, current: string, year: number, on: string): Body {
  const same = filed === current;
  return {
    title: "Filing recorded. Check which EIN you sent.",
    lead: same
      ? [
          `If you sent your ${year} W-2s to Social Security (SSA) with the EIN that was on file here on ${on}, your filing date, and it was the right EIN for those wages, there's nothing to fix.`,
          `That's the EIN we recorded. It isn't the one on file now, but both end in ${filed}. To see the whole number we recorded, close this window and select Download Copy D next to an employee. It's in box b.`,
        ]
      : [
          `If you sent your ${year} W-2s to Social Security (SSA) with EIN ${filed}, and that was the right EIN for those wages, there's nothing to fix.`,
          `We recorded ${filed} because it was on file here on ${on}, your filing date. The EIN on file now is ${current}.`,
        ],
    subheading: "If that's not what happened",
    items: [
      {
        bold: `You sent ${same ? "the EIN we recorded" : filed}, but it was wrong.`,
        text: SENT_WRONG,
      },
      {
        bold: same
          ? "You sent the EIN on file now, another one, or none."
          : `You sent ${current}, another EIN, or none.`,
        text: NO_MATCH_OR_NONE,
      },
      {
        bold: NOT_SURE,
        text: `${SAVED_COPY} ${same ? "Compare every digit with Copy D here." : noDownload("it shows the EIN we recorded")} ${NO_COPY}`,
      },
    ],
  };
}

function missing(current: string, year: number, on: string): Body {
  return {
    title: "Filing recorded without an EIN",
    lead: [
      "There's one more thing to do. It depends on what you sent to Social Security (SSA).",
      `We had no EIN on file on ${on}, your filing date, so we recorded your ${year} W-2s as filed without one. The EIN on file now, ${current}, was added later.`,
    ],
    subheading: "What did you send?",
    items: [
      { bold: 'No EIN, or "Applied For".', text: SENT_NONE },
      { bold: "An EIN.", text: NO_MATCH },
      { bold: NOT_SURE, text: `${SAVED_COPY} ${noDownload("box b is blank there")} ${NO_COPY}` },
    ],
  };
}

function notRecorded(current: string, year: number, on: string): Body {
  return {
    title: "Filing recorded. Keep a copy of what you sent.",
    lead: [
      `Keep your own copy of the ${year} W-2s and W-3 you sent to Social Security (SSA). If they had the right EIN for those wages, there's nothing to fix.`,
      `We don't know which EIN was on file here on ${on}, your filing date, so we didn't record one. The ${year} W-2s in this app show the EIN on file now, ${current}, which may not be the one you sent.`,
    ],
    subheading: "If the EIN wasn't right, or you're not sure",
    items: [
      { bold: "You sent a wrong EIN.", text: SENT_WRONG },
      { bold: 'You sent no EIN, or "Applied For".', text: SENT_NONE },
      {
        bold: NOT_SURE,
        text: `${SAVED_COPY} ${noDownload("it shows the EIN on file now")} ${NO_COPY}`,
      },
    ],
  };
}

function bodyOf(notice: EinAsFiled, year: number, on: string): Body {
  const current = notice.currentMasked ?? "";
  if (notice.status === "missing") return missing(current, year, on);
  if (notice.status === "not_recorded") return notRecorded(current, year, on);
  return different(notice.filedMasked ?? "", current, year, on);
}

/** null: nothing to tell. `filedOn` is YYYY-MM-DD. */
export function filedEinContent(
  notice: EinAsFiled | null | undefined,
  filing: { year: number; filedOn: string },
  uploadFailed: boolean,
): FiledEinContent | null {
  if (!notice) return null;
  const body = bodyOf(notice, filing.year, useDates().longDate(filing.filedOn));
  return {
    ...body,
    lead: body.lead.map(pieces),
    uploadFailed: uploadFailed
      ? "Your confirmation PDF didn't upload. After you close this window, add it under Attachments on this page."
      : null,
  };
}
