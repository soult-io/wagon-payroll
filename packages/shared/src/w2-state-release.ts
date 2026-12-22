/**
 * PAY-222 part 2: sending W-2s with a state's account number left blank. The
 * grouping and the sentences the filing page, the admin email and the server
 * share, so they always name the same W-2s. Employee ids and state codes only,
 * never a number.
 */

import { z } from "zod";
import { longIsoDate } from "./w2-access.js";
import type { W2IssueCode } from "./w2-issues.js";

/** The W-2 blocks a release of the state's account number clears. */
export const STATE_ID_BLOCK_CODES = [
  "missing_state_id",
  "state_id_unreadable",
  "state_id_too_long",
] as const;

export type StateIdBlockCode = (typeof STATE_ID_BLOCK_CODES)[number];

export function isStateIdBlockCode(code: string): code is StateIdBlockCode {
  return (STATE_ID_BLOCK_CODES as readonly string[]).includes(code);
}

/** The issue holds the W-2 for `state`'s account number (a release of the state clears it). */
export function isStateIdBlock(
  issue: { code: string; severity: string; state?: string | undefined },
  state: string,
): boolean {
  return issue.severity === "block" && issue.state === state && isStateIdBlockCode(issue.code);
}

/** Body of POST /api/admin/annual-forms/w2/:year/state-id-releases. */
export const stateIdReleaseBody = z.strictObject({ state: z.string().regex(/^[A-Z]{2}$/) });

/**
 * The employee's latest given W-2, next to the current figures with these
 * states' numbers left out: none given; given without a number for them
 * (blank); given with one and otherwise the same (kept) or not (changed).
 */
export type GivenCopy = "none" | "blank" | "kept" | "changed";

/** A W-2 with a problem, a release or a blank number for `state` whose latest given copy shows that state's number. */
export interface StateNumberGiven {
  state: string;
  employeeId: number;
  /** Something besides the number changed since, so a corrected copy is due. */
  otherChange: boolean;
}

/** One W-2 and state in keptKeys. */
export function keptKey(state: string, employeeId: number): string {
  return `${state}:${employeeId}`;
}

/** The W-2s already given with the state's number on them that stay in force. */
export function keptKeys(given: readonly StateNumberGiven[]): Set<string> {
  return new Set(given.filter((g) => !g.otherChange).map((g) => keptKey(g.state, g.employeeId)));
}

/** The W-2s on hold for one state's account number, by what a release does to each. */
export interface StateIdHold {
  state: string;
  reason: StateIdBlockCode;
  /** Employee ids; every block is this state's, so a release sends the W-2. */
  ready: number[];
  /** Every block is a state-ID block, one or more for another state. */
  waiting: number[];
  /** The given copy shows the number and stays in force; only state-ID blocks. */
  kept: number[];
  /** Also has another kind of block. */
  other: number[];
}

interface HoldRow {
  employeeId: number;
  issues: readonly { code: W2IssueCode; severity: string; state?: string | undefined }[];
}

function holdGroup(
  row: HoldRow,
  state: string,
  kept: ReadonlySet<string>,
): "ready" | "waiting" | "kept" | "other" {
  const blocks = row.issues.filter((i) => i.severity === "block");
  if (!blocks.every((i) => isStateIdBlockCode(i.code))) return "other";
  if (kept.has(keptKey(state, row.employeeId))) return "kept";
  return blocks.every((i) => i.state === state) ? "ready" : "waiting";
}

/** The states whose account number holds a W-2, in state-code order; ids in row order. Pure. */
export function stateIdHolds(
  rows: readonly HoldRow[],
  given: readonly StateNumberGiven[],
): StateIdHold[] {
  const kept = keptKeys(given);
  const byState = new Map<string, StateIdHold>();
  for (const row of rows) {
    const seen = new Set<string>();
    for (const { code, severity, state } of row.issues) {
      if (severity !== "block" || !isStateIdBlockCode(code)) continue;
      if (state === undefined || seen.has(state)) continue;
      seen.add(state);
      const hold = byState.get(state) ?? {
        state,
        reason: code,
        ready: [],
        waiting: [],
        kept: [],
        other: [],
      };
      hold[holdGroup(row, state, kept)].push(row.employeeId);
      byState.set(state, hold);
    }
  }
  return [...byState.values()].sort((a, b) => (a.state < b.state ? -1 : 1));
}

/** A state-only correction stays out of the SSA filing. */
export const W2C_NOT_TO_SSA = "If the number is the only change, don't send it to SSA.";
export const W2C_NOT_TO_SSA_OR_HERE = `${W2C_NOT_TO_SSA} This app doesn't make Form W-2c.`;

/** What to do with the number once the year is filed; `state` = its name, or "that state". */
export function w2cWhenNumberArrivesText(state: string): string {
  return `give each employee affected a Form W-2c (a corrected W-2), and ask ${state} whether it wants one too. ${W2C_NOT_TO_SSA_OR_HERE}`;
}

/** Filing with SSA while a state's number is blank. `held`: a W-2 of the year is still on hold. */
export function releasedSsaText(d: { dueDate: string; late: boolean; held: boolean }): string {
  const due = longIsoDate(d.dueDate);
  const noNumber =
    "SSA doesn't use state account numbers. If SSA's online form won't take a blank box, don't make up a number.";
  if (d.late) {
    const file = d.held
      ? "Once no W-2s are on hold, file as soon as you can, even without the number."
      : "File as soon as you can, even without the number.";
    return `Your SSA filing was due by ${due}. ${file} ${noNumber} Contact SSA.`;
  }
  const file = d.held ? "Once no W-2s are on hold, file" : "File";
  return `${file} with SSA by ${due}, even if you don't have the number yet. ${noNumber} Contact SSA by ${due}.`;
}
