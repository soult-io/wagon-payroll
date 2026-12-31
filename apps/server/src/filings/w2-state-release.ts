/**
 * PAY-222 part 2: the owner sends the year's W-2s without one state's account
 * number. Box 15 then shows the state with the number blank; every amount
 * stays. Also what the filing page, the settings page and the hold warning
 * read about it. Employee ids, state codes and counts only: no number, digest
 * or mask is returned or logged.
 */

import { auditEvents, w2StateIdReleases } from "@payroll/db";
import { hasTemplate } from "@payroll/documents";
import {
  isStateIdBlock,
  isStateIdBlockCode,
  STATE_ID_MIN_YEAR,
  type StateIdBlockCode,
  stateIdHolds,
  type StateNumberGiven,
} from "@payroll/shared";
import { stateIdFacts } from "../company/state-ids.js";
import { employerOnW2s } from "../company/w2-employer.js";
import type { Db } from "../db.js";
import { localDate } from "../payroll/run-dates.js";
import {
  blankNumberStates,
  isW2Available,
  isW2Blocked,
  MissingTaxConfigError,
  sendW2AvailableNotices,
  type W2Figures,
  w2FiguresWithYearIssues,
  withCopyHolds,
} from "./annual.js";
import { type Deps, errorClass, FILING_CLOSE_LOCK } from "./shared.js";
import { AnnualFiguresDefectError } from "./w2-boxes.js";
import {
  type GivenW2,
  givenCopyCheck,
  latestGivenCopies,
  notGivenOf,
  showsStateNumber,
  withGivenEmployer,
} from "./w2-furnish-core.js";
import { w2w3Filed } from "./w2-furnish.js";
import { RELEASE_ACTION, releaseEntityId } from "./w2-state-release-core.js";

type ReadDb = Pick<Db, "select">;

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

/** The states whose number holds this W-2 or is blank on it. */
function stateNumberStates(f: Pick<W2Figures, "issues">): Set<string> {
  const states = new Set<string>();
  for (const { code, state } of f.issues) {
    const blank = code === "state_id_released" || code === "missing_state_id_zero_tax";
    if (state !== undefined && (blank || isStateIdBlockCode(code))) states.add(state);
  }
  return states;
}

/** The latest given copies of the W-2s that have such a state. */
export async function givenCopiesOf(
  db: ReadDb,
  year: number,
  figures: readonly W2Figures[],
): Promise<Map<number, GivenW2>> {
  const ids = figures.filter((f) => stateNumberStates(f).size > 0).map((f) => f.employeeId);
  return latestGivenCopies(db, year, ids, await employerOnW2s(db, year));
}

/** One entry per such W-2 and state whose given copy shows the number, by state, then employee. Pure. */
export function stateNumbersGiven(
  year: number,
  figures: readonly W2Figures[],
  given: ReadonlyMap<number, GivenW2>,
): StateNumberGiven[] {
  const out: StateNumberGiven[] = [];
  for (const f of figures) {
    const latest = given.get(f.employeeId);
    if (latest === undefined || f.box1Cents === null) continue;
    const states = stateNumberStates(f);
    // Every number that is blank now, as withCopiesInForce compares them.
    const without = new Set([...states, ...blankNumberStates(f)]);
    // PAY-304: another box c alone is not another change, unless it was called wrong.
    const checked = (c: GivenW2) =>
      givenCopyCheck(f.employeeId, year, c, withGivenEmployer(c, f), without);
    const { otherwise } = latest;
    const copy = otherwise && checked(otherwise) === "kept" ? otherwise : latest;
    const check = checked(copy);
    if (check === "blank") continue;
    // inForce naming this copy means it differs only in the EIN (PAY-299): nothing to correct.
    const otherChange = check === "changed" && f.inForce?.boxesHash !== copy.boxesHash;
    for (const state of states) {
      if (showsStateNumber(copy, state)) out.push({ state, employeeId: f.employeeId, otherChange });
    }
  }
  return out.sort(
    (a, b) => (a.state < b.state ? -1 : a.state > b.state ? 1 : 0) || a.employeeId - b.employeeId,
  );
}

/**
 * Per released state, how many W-2s with its number left blank are not on
 * hold and not on record as given, by the hold warning's rule (wasGiven). A
 * count only.
 */
export async function releasedWithoutRecord(
  db: ReadDb,
  year: number,
): Promise<Map<string, number>> {
  const { figures } = await w2FiguresWithYearIssues(db, year);
  const released = withCopyHolds(year, figures).filter(
    (f) => !isW2Blocked(f) && f.issues.some((i) => i.code === "state_id_released"),
  );
  const ids = released.map((f) => f.employeeId);
  const owed = await notGivenOf(db, ids, year);
  const counts = new Map<string, number>();
  for (const f of released) {
    if (!owed.has(f.employeeId)) continue;
    for (const { code, state } of f.issues) {
      if (code !== "state_id_released" || state === undefined) continue;
      counts.set(state, (counts.get(state) ?? 0) + 1);
    }
  }
  return counts;
}

// ---------------------------------------------------------------------------
// The release
// ---------------------------------------------------------------------------

type ReleaseRefusal =
  | "w2_year_filed"
  | "w2_year_on_hold"
  | "state_id_not_held"
  | "w2_not_available";

/** `released`: W-2s taken off hold. `stillHeld`: every W-2 of the year still on hold. */
interface ReleaseCounts {
  released: number;
  stillHeld: number;
}

export type ReleaseResult = ({ ok: true } & ReleaseCounts) | { ok: false; error: ReleaseRefusal };

/** The year's W-2s, or null when something holds every one of them. */
async function releasableFigures(db: ReadDb, year: number): Promise<W2Figures[] | null> {
  if (!hasTemplate(year, "fw2")) return null;
  try {
    const { figures, yearIssues } = await w2FiguresWithYearIssues(db, year);
    return yearIssues.length > 0 ? null : figures;
  } catch (err) {
    if (err instanceof MissingTaxConfigError || err instanceof AnnualFiguresDefectError) {
      return null;
    }
    throw err;
  }
}

/** What releasing `state` does to these W-2s, or null when its number holds none. */
async function releasePlan(
  db: ReadDb,
  year: number,
  state: string,
  figures: readonly W2Figures[],
): Promise<{ reason: StateIdBlockCode; counts: ReleaseCounts } | null> {
  const given = stateNumbersGiven(year, figures, await givenCopiesOf(db, year, figures));
  const hold = stateIdHolds(figures, given).find((h) => h.state === state);
  if (hold === undefined) return null;
  const stillHeld = figures.filter((f) =>
    f.issues.some((i) => i.severity === "block" && !isStateIdBlock(i, state)),
  ).length;
  return { reason: hold.reason, counts: { released: hold.ready.length, stillHeld } };
}

/**
 * The insert failed. Fixed message: a drizzle query error carries its
 * parameters (the digest) in its message, which would reach the 500 body and
 * the log.
 */
class ReleaseWriteError extends Error {
  constructor() {
    super("the choice to leave the number blank could not be saved");
    this.name = "ReleaseWriteError";
  }
}

async function insertRelease(
  tx: Pick<Db, "insert">,
  row: typeof w2StateIdReleases.$inferInsert,
): Promise<void> {
  try {
    await tx.insert(w2StateIdReleases).values(row);
  } catch {
    throw new ReleaseWriteError();
  }
}

/**
 * Leave `state`'s account number blank on the year's W-2s. The checks, the
 * release row and the audit event share one transaction under
 * FILING_CLOSE_LOCK (as do "mark filed" and every number write), so a repeat
 * finds nothing on hold. After the commit the year's notices run (lock order:
 * they take the employee locks); a failure there is logged by class only and
 * the daily job sends what is missing.
 */
export async function releaseW2StateId(
  deps: Deps,
  year: number,
  state: string,
  actorId: string,
): Promise<ReleaseResult> {
  const refuse = (error: ReleaseRefusal) => ({ ok: false, error }) as const;
  if (year < STATE_ID_MIN_YEAR) return refuse("state_id_not_held");
  if (!isW2Available(year, localDate(new Date(), deps.config.appTz))) {
    return refuse("w2_not_available");
  }
  const result = await deps.db.transaction(async (tx): Promise<ReleaseResult> => {
    await tx.execute(FILING_CLOSE_LOCK);
    if (await w2w3Filed(tx, year)) return refuse("w2_year_filed");
    const figures = await releasableFigures(tx, year);
    if (figures === null) return refuse("w2_year_on_hold");
    const plan = await releasePlan(tx, year, state, figures);
    if (plan === null) return refuse("state_id_not_held");
    const { reason, counts } = plan;
    const facts = await stateIdFacts(tx, year, [state]);
    await insertRelease(tx, {
      taxYear: year,
      stateCode: state,
      stateIdDigest: facts[state]?.digest ?? null,
      reason,
      actorId,
    });
    await tx.insert(auditEvents).values({
      actorId,
      action: RELEASE_ACTION,
      entity: "w2_year",
      entityId: releaseEntityId(year, state),
      before: null,
      after: { reason, ...counts },
    });
    return { ok: true, ...counts };
  });
  if (result.ok) await noticesAfterRelease(deps);
  return result;
}

async function noticesAfterRelease(deps: Deps): Promise<void> {
  try {
    await sendW2AvailableNotices(deps);
  } catch (err) {
    console.error(`[filings] W-2 notices after a release failed (${errorClass(err)})`);
  }
}
