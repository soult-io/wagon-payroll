/**
 * PAY-317: the owner's own copies of a filed W-2 that are on record as given. It
 * only reads; w2-own-copy-given.ts writes them. A record that was taken back is
 * none. What is on that paper isn't known here.
 *
 * Imports nothing from annual.ts or w2-furnish-core.ts, which read it.
 */

import { and, desc, eq, inArray, type SQL } from "drizzle-orm";
import { w2OwnCopiesGiven } from "@payroll/db";
import { W2_CONSENT_GATE_FROM_TAX_YEAR } from "@payroll/shared";
import type { Db } from "../db.js";

type ReadDb = Pick<Db, "select">;

export interface OwnCopy {
  id: number;
  employeeId: number;
  /** The latest revision of the filing when it was recorded; null: the filing had none. */
  filedRevision: number | null;
  /** ISO date. */
  handedOn: string;
  /** The owner confirmed that CORRECTED is on it. */
  corrected: boolean;
}

/** The own copies in force among the rows that match, highest id first. */
async function inForce(
  db: ReadDb,
  where: SQL | undefined,
): Promise<(OwnCopy & { taxYear: number })[]> {
  const rows = await db
    .select()
    .from(w2OwnCopiesGiven)
    .where(where)
    .orderBy(desc(w2OwnCopiesGiven.id));
  const takenBack = new Set(rows.map((r) => r.takesBack));
  return rows.flatMap(({ id, employeeId, taxYear, filedRevision, handedOn, corrected }) =>
    handedOn === null || corrected === null || takenBack.has(id)
      ? []
      : [{ id, employeeId, taxYear, filedRevision, handedOn, corrected }],
  );
}

/** Keeps the first of each key. */
function firstBy<T>(items: readonly T[], key: (item: T) => number): Map<number, T> {
  const out = new Map<number, T>();
  for (const item of items) if (!out.has(key(item))) out.set(key(item), item);
  return out;
}

/** The own copy of each of these employees who has one: the one with the highest id. None before 2026. */
export async function ownCopiesOf(
  db: ReadDb,
  employeeIds: readonly number[],
  taxYear: number,
): Promise<Map<number, OwnCopy>> {
  if (taxYear < W2_CONSENT_GATE_FROM_TAX_YEAR || employeeIds.length === 0) return new Map();
  const copies = await inForce(
    db,
    and(
      inArray(w2OwnCopiesGiven.employeeId, [...employeeIds]),
      eq(w2OwnCopiesGiven.taxYear, taxYear),
    ),
  );
  return firstBy(copies, (c) => c.employeeId);
}

/** The years for which one employee was given the owner's own copies, and the day; newest year first. */
export async function ownCopyYears(
  db: ReadDb,
  employeeId: number,
): Promise<{ year: number; on: string }[]> {
  const copies = await inForce(db, eq(w2OwnCopiesGiven.employeeId, employeeId));
  return [...firstBy(copies, (c) => c.taxYear).values()]
    .map((c) => ({ year: c.taxYear, on: c.handedOn }))
    .sort((a, b) => b.year - a.year);
}
