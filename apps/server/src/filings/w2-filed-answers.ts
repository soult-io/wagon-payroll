/**
 * PAY-304 item 2: what the owner says was on the W-2s they sent to SSA, asked
 * when the app had no EIN on the filing date and has one now. State codes and
 * the owner's words only: no EIN or state number, except the EIN's mask.
 */

import { EIN_DEFAULT_STATES } from "@payroll/shared";
import { stateIdFacts } from "../company/state-ids.js";
import type { Db } from "../db.js";
import { blankNumberStates, w3WithFigures } from "./annual.js";

/** Box b: the EIN on file now, none (or "Applied For"), or another one. */
export type SentEin = "on_file" | "none" | "other";
/** Box 15 of one state: the EIN of box b, no number, or a number the app doesn't get. */
export type SentStateNumber = "ein" | "blank" | "other";

export interface SentAnswers {
  /** The EIN the owner compared with, as it was shown to them. */
  einMasked: string;
  ein: SentEin;
  box15: Readonly<Partial<Record<string, SentStateNumber>>>;
}

/** What to ask: the masked EIN on file and the states whose number needs an answer. */
export interface FilingAsk {
  einMasked: string;
  states: string[];
}

/** 409: nothing was recorded. `ask` null: answers were sent, but none are needed. */
export class FilingAnswersError extends Error {
  constructor(readonly ask: FilingAsk | null) {
    // Shown by a page loaded before the questions existed.
    super(
      "Nothing was recorded. This page is out of date. Reload it, then mark the form as filed again.",
    );
    this.name = "FilingAnswersError";
  }
}

/**
 * The states that have no number when box b is blank: Illinois and New York
 * without an entered one, zero-tax lines and released states included. The EIN
 * on file would fill them without asking.
 */
export async function statesToAsk(tx: Pick<Db, "select">, year: number): Promise<string[]> {
  const noEin = { digest: null, stored: null };
  const { figures } = await w3WithFigures(tx, year, noEin);
  const blank = new Set(figures.flatMap(blankNumberStates));
  const states = EIN_DEFAULT_STATES.filter((s) => blank.has(s));
  const facts = await stateIdFacts(tx, year, states, noEin);
  return states.filter((s) => facts[s]?.source === null);
}

/** The answers when they fit exactly what is asked; else FilingAnswersError. */
export function fittingAnswers(ask: FilingAsk, sent: SentAnswers | undefined): SentAnswers {
  const answered = Object.keys(sent?.box15 ?? {}).sort();
  const fits =
    sent?.einMasked === ask.einMasked &&
    answered.length === ask.states.length &&
    ask.states.every((s, i) => s === answered[i]);
  if (!sent || !fits) throw new FilingAnswersError(ask);
  return sent;
}

/** The states recorded without a number. */
export function statesLeftBlank(sent: SentAnswers): string[] {
  return Object.keys(sent.box15).filter((s) => sent.box15[s] !== "ein");
}
