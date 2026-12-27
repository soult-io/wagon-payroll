/**
 * PAY-304: the note on the filing page when the business name or address on file
 * is no longer the one the W-2/W-3 was filed with. It tells both cases, because
 * the app doesn't know which one it is. Pure; no name or address.
 */

import type { EmployerAsFiled } from "./api";
import type { FiledEinContent } from "./filed-ein-copy";
import { TELL_IRS_MOVED, TELL_IRS_RENAMED, TELL_STATES, w2cForStates } from "./w2-employer-copy";

export interface FiledEmployerNote {
  heading: string;
  intro: string;
  items: { lead: string; text: string }[];
}

const TEXTS = {
  name: {
    subject: "name here has",
    before: "a different business name was on file here",
    copies: "keep that one",
    changed: "Your business changed its name, or it's only written differently.",
    wrong: "The name was wrong on the W-2s you filed.",
    right: "name",
  },
  address: {
    subject: "address here has",
    before: "the business address on file here was different, incomplete or missing",
    copies: "don't show the new one",
    changed: "Your business moved, or the address is only written differently.",
    wrong: "The address was wrong or missing on the W-2s you filed.",
    right: "address",
  },
  both: {
    subject: "name and address here have",
    before:
      "a different business name was on file here, and the address was different, incomplete or missing",
    copies: "don't show the new ones",
    changed: "Your business moved or changed its name, or they're only written differently.",
    wrong: "The name or address was wrong, or the address was missing, on the W-2s you filed.",
    right: "name and address",
  },
} as const;

const NO_REASON = "That alone isn't a reason to correct the W-2s you filed with SSA.";
const CALL_SSA =
  "If SSA might not recognize your business by the name you filed, call SSA at 800-772-6270.";
const ASK_A_PRO =
  "Ask a tax professional how to fill in the form, and whether anything has to go to SSA.";

/** null: nothing differs, or nobody can tell. `filedOn` as the page writes dates. */
export function filedEmployerNote(
  asFiled: EmployerAsFiled | undefined,
  filing: { year: number; filedOn: string },
  /** The states on the year's W-2s. */
  states: readonly string[],
): FiledEmployerNote | null {
  if (!asFiled || asFiled === "not_known" || !(asFiled.name || asFiled.address)) return null;
  const { name, address } = asFiled;
  const t = TEXTS[name && address ? "both" : name ? "name" : "address"];
  return {
    heading: `Your business ${t.subject} changed since you filed`,
    intro: `On your filing date, ${filing.filedOn}, ${t.before}. The ${filing.year} W-3 and Copy D in this app ${t.copies}. Read both cases below. One or both may be true for you.`,
    items: [
      {
        lead: t.changed,
        text: [
          NO_REASON,
          ...(address ? [TELL_IRS_MOVED] : []),
          ...(name ? [TELL_IRS_RENAMED] : []),
          TELL_STATES,
        ].join(" "),
      },
      {
        lead: t.wrong,
        text: [
          `Give each employee affected a Form W-2c (a corrected W-2) with the right ${t.right}. This app doesn't make Form W-2c. Don't write CORRECTED on a W-2 from this app instead.`,
          ...(name ? [CALL_SSA] : []),
          ASK_A_PRO,
          ...w2cForStates(states),
        ].join(" "),
      },
    ],
  };
}

/** The window about the EIN just recorded, with this note below its own. */
export function withEmployerNote(
  content: FiledEinContent,
  note: FiledEmployerNote | null,
): FiledEinContent {
  if (note === null) return content;
  const { heading, intro, items } = note;
  const paragraphs = [intro, ...items.map(({ lead, text }) => `${lead} ${text}`)];
  return { ...content, notes: [...content.notes, { heading, paragraphs }] };
}
