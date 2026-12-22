/**
 * PAY-222 part 2: which states' account numbers the owner chose to leave blank
 * on the year's W-2s, and whether that choice still applies. Read-only;
 * imports nothing from annual.ts, which applies the result to the figures.
 */

import { and, eq, inArray, sql } from "drizzle-orm";
import { auditEvents, w2StateIdReleases } from "@payroll/db";
import { STATE_ID_MIN_YEAR, type StateIdBlockCode } from "@payroll/shared";
import type { StateIdFact } from "../company/state-ids.js";
import type { Db } from "../db.js";

type ReadDb = Pick<Db, "select">;

export const RELEASE_ACTION = "w2.state_id_release";
export const releaseEntityId = (year: number, state: string) => `${year}:${state}`;

/** Every state with a release row for the year, applying or not; the newest row's digest and reason. */
async function newestReleases(
  db: ReadDb,
  year: number,
): Promise<Map<string, { digest: string | null; reason: StateIdBlockCode }>> {
  const rows = await db
    .select()
    .from(w2StateIdReleases)
    .where(eq(w2StateIdReleases.taxYear, year))
    .orderBy(w2StateIdReleases.id);
  return new Map(
    rows.map((r) => [
      r.stateCode,
      { digest: r.stateIdDigest, reason: r.reason as StateIdBlockCode },
    ]),
  );
}

/** The states with any release row for the year. */
export async function statesEverReleased(db: ReadDb, year: number): Promise<Set<string>> {
  return new Set((await newestReleases(db, year)).keys());
}

/** The highest audit id per entity id of `actions`; ids are in true order (all written under FILING_CLOSE_LOCK). */
async function newestEvents(
  db: ReadDb,
  actions: string[],
  entityIds: string[],
): Promise<Map<string, bigint>> {
  const rows = await db
    .select({ entityId: auditEvents.entityId, id: sql<string>`max(${auditEvents.id})::text` })
    .from(auditEvents)
    .where(and(inArray(auditEvents.action, actions), inArray(auditEvents.entityId, entityIds)))
    .groupBy(auditEvents.entityId);
  return new Map(rows.map((r) => [r.entityId, BigInt(r.id)]));
}

/**
 * The states whose release applies to the year's W-2s, with its reason. It
 * applies while (1) the number on file is the one it was made for, (2) box 15
 * does not fall back to the EIN, and (3) no number that the year uses was
 * saved or removed since: a digest alone would let an old release come back
 * after a number is added and removed. When unsure the W-2 is held.
 */
export async function activeReleases(
  db: ReadDb,
  year: number,
  facts: Readonly<Record<string, StateIdFact>>,
): Promise<Map<string, StateIdBlockCode>> {
  const active = new Map<string, StateIdBlockCode>();
  // Read before audit_events: a year without a release never reads the log.
  for (const [state, release] of await newestReleases(db, year)) {
    const fact = facts[state];
    if (fact === undefined || fact.source === "ein_default") continue;
    if (fact.digest === release.digest) active.set(state, release.reason);
  }
  if (active.size === 0) return active;
  const states = [...active.keys()];
  const fromYears = Array.from(
    { length: year - STATE_ID_MIN_YEAR + 1 },
    (_, i) => STATE_ID_MIN_YEAR + i,
  );
  const released = await newestEvents(
    db,
    [RELEASE_ACTION],
    states.map((s) => releaseEntityId(year, s)),
  );
  const numbers = await newestEvents(
    db,
    ["company.state_id.set", "company.state_id.delete"],
    states.flatMap((s) => fromYears.map((y) => `${s}:${y}`)),
  );
  for (const state of states) {
    const at = released.get(releaseEntityId(year, state));
    const changed = fromYears.some((y) => (numbers.get(`${state}:${y}`) ?? 0n) > (at ?? 0n));
    if (at === undefined || changed) active.delete(state);
  }
  return active;
}
