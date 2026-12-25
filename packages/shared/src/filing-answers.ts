/**
 * PAY-304: what the owner says was on the W-2s they sent to SSA. Asked by
 * "Mark as filed" (409 filing_answers_needed, `ask`) and sent back with the
 * filing (`sent`). The EIN only as its mask.
 */

/** Box b: the EIN on file now, none (or "Applied For"), or another one. */
export type SentEin = "on_file" | "none" | "other";
/** Box 15 of one state: the EIN of box b, no number, or a number the app doesn't get. */
export type SentStateNumber = "ein" | "blank" | "other";

export interface SentAnswers {
  /** The EIN the owner compared with, as it was shown to them. */
  einMasked: string;
  ein: SentEin;
  box15: Partial<Record<string, SentStateNumber>>;
}

/** What to ask: the masked EIN on file and the states whose number needs an answer. */
export interface FilingAsk {
  einMasked: string;
  states: string[];
}
