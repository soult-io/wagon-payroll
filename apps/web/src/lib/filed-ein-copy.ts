/**
 * PAY-304: the message after a W-2/W-3 was recorded with an EIN that is not the
 * one on file now, or with the owner's own answers about what was sent. Every
 * string and condition. Pure: no Vue, no I/O. EINs come masked from the server.
 */

import { joinLabels, type SentAnswers, stateName } from "@payroll/shared";
import { useDates } from "../composables/useDates";
import type { EinAsFiled } from "./api";
import { WRONG_EIN_AT_IRS, WRONG_EIN_AT_SSA, WRONG_EIN_AT_STATE } from "./ein-copy";
import { askAboutW2c, GIVE_W2C, NO_W2C_FORM, ssaNotForNumber } from "./ein-state-copy";

/** Text, or a mask with what a screen reader says instead of the dots. */
export type Piece = string | { mask: string; spoken: string };

export interface FiledEinContent {
  title: string;
  /** One entry per paragraph. */
  lead: Piece[][];
  subheading: string;
  items: { bold: string; text: string }[];
  /** A paragraph after the list. */
  closing: string | null;
  /** One per state whose number was left blank. */
  notes: { heading: string; paragraphs: string[] }[];
  /** Shown when the confirmation PDF did not upload. */
  uploadFailed: string | null;
}

type Body = Pick<FiledEinContent, "title" | "subheading" | "items"> & {
  lead: string[];
  closing?: string;
};

/** Splits a text at its masks: "••••1234", or with fewer characters for a short number. */
export function pieces(text: string): Piece[] {
  return text
    .split(/(••••[^\s,;.]{0,4})/)
    .filter((part) => part !== "")
    .map((part, i, all) => {
      if (!part.startsWith("••••")) return part;
      const before = all[i - 1] ?? "";
      const digits = [...part.slice(4)].join(" ");
      if (digits === "") return { mask: part, spoken: "on file" };
      return { mask: part, spoken: before.endsWith("end in ") ? digits : `ending in ${digits}` };
    });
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
          `If you sent your ${year} W-2s to Social Security (SSA) with the EIN that was on file here on ${on}, your filing date, and it was the right EIN for those wages, there's nothing to fix about the EIN.`,
          `That's the EIN we recorded. It isn't the one on file now, but both end in ${filed}. To see the whole number we recorded, close this window and select Download Copy D next to an employee. It's in box b.`,
        ]
      : [
          `If you sent your ${year} W-2s to Social Security (SSA) with EIN ${filed}, and that was the right EIN for those wages, there's nothing to fix about the EIN.`,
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

function missing(current: string, year: number): Body {
  return {
    title: "Filing recorded without an EIN",
    lead: [
      "There's one more thing to do.",
      `We recorded your ${year} W-2s as sent to Social Security (SSA) without an EIN, because you told us box b had none, or "Applied For". Box b stays blank on Copy D of the ${year} W-2s in this app, even though EIN ${current} is on file now.`,
    ],
    subheading: "What to do now",
    items: [{ bold: "Ask about the W-2s you sent.", text: SENT_NONE }],
  };
}

/** The owner said that box b showed the EIN on file now. */
function onFile(current: string, year: number, states: readonly string[]): Body {
  const names = joinLabels(states.map(stateName));
  const inBox15 = states.length > 0;
  return {
    title: "Filing recorded",
    lead: [
      `We recorded that you sent your ${year} W-2s to Social Security (SSA) with EIN ${current} in box b, because that's what you told us. We didn't check it with SSA.`,
      ...(inBox15 ? [`We also recorded the same number in box 15 for ${names}.`] : []),
      "If that was the right EIN for those wages, there's nothing to fix about the EIN in box b.",
    ],
    subheading: "If something's not right",
    items: [
      { bold: `You sent ${current}, but it was wrong.`, text: SENT_WRONG },
      { bold: "You sent another EIN, or none.", text: NO_MATCH_OR_NONE },
      ...(inBox15
        ? [
            {
              bold: `Box 15 for ${names} showed something else.`,
              text: "Our record doesn't match what you sent. Contact support.",
            },
          ]
        : []),
    ],
  };
}

/** The owner said that box b showed another EIN. The app doesn't have that number. */
function anotherEin(current: string, year: number): Body {
  return {
    title: "Filing recorded. Keep a copy of what you sent.",
    lead: [
      `We recorded that you sent your ${year} W-2s to Social Security (SSA). You told us box b had a different EIN from the one on file here. We didn't record that number.`,
      `Copy D of the ${year} W-2s and the W-3 in this app show the EIN on file now, ${current}, which isn't the one you sent. Don't use any ${year} W-2 or W-3 from this app as a copy of what you sent, and don't give one to employees.`,
      "Keep your own copy of the W-2s and W-3 you sent for at least 4 years.",
    ],
    subheading: "Was the EIN you sent the right one?",
    items: [
      { bold: "It was wrong.", text: SENT_WRONG },
      {
        bold: "It was right.",
        text: "That means it was your business's own EIN, the one on your Forms 941 for those wages. Then you don't need to correct the EIN with SSA. Your employees' W-2s should show it too. If theirs don't, ask a tax professional.",
      },
      {
        bold: "It was a previous owner's EIN.",
        text: "Treat it as wrong, and ask a tax professional.",
      },
      {
        bold: "It was the EIN of a payroll agent or another company.",
        text: "Ask them or a tax professional whether it was the right one before you correct anything.",
      },
    ],
    closing:
      "Some employees may have a W-2 from this app with no EIN, or with the EIN on file now. Compare them with what you sent.",
  };
}

function notRecorded(current: string, year: number, on: string): Body {
  return {
    title: "Filing recorded. Keep a copy of what you sent.",
    lead: [
      `Keep your own copy of the ${year} W-2s and W-3 you sent to Social Security (SSA). If they had the right EIN for those wages, there's nothing to fix about the EIN.`,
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

function noNumberNote(ein: SentAnswers["ein"], state: string, year: number): string[] {
  const s = stateName(state);
  const right = ein === "other" ? "the EIN that was right for those wages" : "your EIN";
  const start = `Your ${year} W-2s are recorded with no ${s} number in box 15. For ${s}, the number is usually ${right}, plus any extra digits ${s} gave you. Once you're sure of it, ${GIVE_W2C}, and ${askAboutW2c(state)}`;
  switch (ein) {
    case "on_file":
      return [
        `${start} If the number is the only change, don't send the W-2c to SSA. ${NO_W2C_FORM}`,
        `Any ${s} returns or reports you sent without the right number may need correcting too. Ask ${s}.`,
      ];
    case "none":
      return [
        `${start} ${ssaNotForNumber(state)} The missing EIN in box b is a separate question: see "What to do now" above. ${NO_W2C_FORM}`,
      ];
    case "other":
      return [
        `${start} If the EIN in box b was right and the ${s} number is the only change, don't send the W-2c to SSA. ${NO_W2C_FORM}`,
        `If you sent ${s} returns or reports with a wrong number or none, ask ${s} how to correct them.`,
      ];
  }
}

const TEMPORARY_NUMBER: Record<string, string> = {
  IL: "If you used a temporary Illinois number, ask Illinois which number to use now that you have an EIN.",
  NY: "If you used a temporary New York number (it starts with TF), tell New York your EIN on Form DTF-95 and use the EIN from then on.",
};

function someNumberNote(ein: SentAnswers["ein"], state: string): string[] {
  const s = stateName(state);
  const temporary = ein === "none" ? TEMPORARY_NUMBER[state] : undefined;
  return [
    `The ${s} number is blank in our record of this filing because we didn't record the one you sent. Keep your own copy, because the blank isn't a copy of what you sent.`,
    `If the number you sent was right and your employees' copies show it too, you don't need to correct it. If only their copies don't, ask a tax professional how to fix them. If the number you sent was wrong, ${GIVE_W2C} with the right number, and ${askAboutW2c(state)} ${NO_W2C_FORM}`,
    `If you also sent ${s} returns or reports with the wrong number, ask ${s} how to correct them.`,
    ...(temporary ? [temporary] : []),
  ];
}

function stateNotes(sent: SentAnswers, year: number): FiledEinContent["notes"] {
  return Object.keys(sent.box15)
    .sort()
    .flatMap((state) => {
      const answer = sent.box15[state];
      if (answer !== "blank" && answer !== "other") return [];
      const paragraphs =
        answer === "blank" ? noNumberNote(sent.ein, state, year) : someNumberNote(sent.ein, state);
      return [{ heading: `${stateName(state)} number in box 15`, paragraphs }];
    });
}

function answeredBody(sent: SentAnswers, year: number): Body {
  if (sent.ein === "none") return missing(sent.einMasked, year);
  if (sent.ein === "other") return anotherEin(sent.einMasked, year);
  const withEin = Object.keys(sent.box15).filter((state) => sent.box15[state] === "ein");
  return onFile(sent.einMasked, year, withEin.sort());
}

function bodyOf(notice: EinAsFiled, year: number, on: string): Body {
  const current = notice.currentMasked ?? "";
  if (notice.status === "missing") return missing(current, year);
  if (notice.status === "not_recorded") return notRecorded(current, year, on);
  return different(notice.filedMasked ?? "", current, year, on);
}

/**
 * null: nothing to tell. `filedOn` is YYYY-MM-DD. `sent`: what the owner
 * answered about the W-2s; it decides the message, also when the EINs agree.
 */
export function filedEinContent(
  notice: EinAsFiled | null | undefined,
  filing: { year: number; filedOn: string },
  uploadFailed: boolean,
  sent?: SentAnswers | null,
): FiledEinContent | null {
  if (!notice && !sent) return null;
  const { year } = filing;
  const { closing, ...body } = sent
    ? answeredBody(sent, year)
    : bodyOf(notice as EinAsFiled, year, useDates().longDate(filing.filedOn));
  return {
    ...body,
    lead: body.lead.map(pieces),
    closing: closing ?? null,
    notes: sent ? stateNotes(sent, year) : [],
    uploadFailed: uploadFailed
      ? "Your confirmation PDF didn't upload. After you close this window, add it under Attachments on this page."
      : null,
  };
}
