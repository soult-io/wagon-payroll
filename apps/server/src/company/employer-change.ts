/**
 * PAY-304: what a save of the company name or address means for the W-2s
 * already given out, and what the owner has to be asked before it is saved.
 *
 * Only the owner knows whether the old value was wrong on those W-2s or right
 * when they were given. The reasons go into the `company.update` audit event,
 * from which company/w2-employer.ts tells who gets a corrected W-2. The
 * questions carry codes, years and counts only, never a name or an address.
 */

import { and, eq, sql } from "drizzle-orm";
import { w2FurnishedFigures, w2Furnishings } from "@payroll/db";
import type { Db } from "../db.js";
import {
  furnishingRowsByEmployee,
  givenAt,
  latestGivenCopies,
  latestRow,
} from "../filings/w2-furnish-core.js";
import type { W2sGiven } from "../filings/w2-furnish.js";
import {
  type Employer,
  employerOfCopy,
  employerOnW2s,
  type Part,
  PARTS,
  samePart,
} from "./w2-employer.js";

export const EMPLOYER_CHANGE_REASONS = ["wrong", "changed"] as const;
type Reason = (typeof EMPLOYER_CHANGE_REASONS)[number];
export type EmployerReasons = Partial<Record<Part, Reason | undefined>>;

interface QuestionYear {
  taxYear: number;
  /** Employees whose latest W-2 shows the old value. */
  employees: number;
  /** Employees whose latest W-2 may show it: nobody can tell. */
  notKnown: number;
  /** A W-2 given out for the year has a state line. */
  stateLines: boolean;
}

export interface EmployerQuestion {
  /** missing: there was no complete address, which can only have been wrong. */
  was: "readable" | "missing";
  /** The years not filed with such an employee, oldest first; never empty. */
  years: QuestionYear[];
}

export interface EmployerChange {
  /** The parts that really change, not only their formatting. */
  changed: Record<Part, boolean>;
  /** null: nothing to ask about this part. */
  ask: Record<Part, EmployerQuestion | null>;
  /** The save is recorded as a marked one (company/w2-employer.ts). */
  marked: boolean;
}

/**
 * Box c of the latest W-2 given to each employee; null when nobody can tell. When
 * that is only a print, also of the W-2 they have otherwise: it is the one judged.
 */
async function employersGiven(db: Pick<Db, "select">, taxYear: number) {
  const ids = await db
    .select({ id: w2Furnishings.employeeId })
    .from(w2Furnishings)
    .where(eq(w2Furnishings.taxYear, taxYear))
    .groupBy(w2Furnishings.employeeId);
  const employeeIds = ids.map((r) => r.id);
  const year = await employerOnW2s(db, taxYear);
  const copies = await latestGivenCopies(db, taxYear, employeeIds, year);
  const given: (Employer | null)[][] = [];
  for (const [id, rows] of await furnishingRowsByEmployee(db, employeeIds, taxYear)) {
    const latest = latestRow(rows);
    if (latest === null) continue;
    // A copy that was never frozen was given by a release that knew no box c in the figures.
    const copy = copies.has(id)
      ? copies.get(id)?.employer
      : employerOfCopy(year, {}, givenAt(rows, taxYear, latest));
    const otherwise = copies.get(id)?.otherwise;
    const both = otherwise ? [copy, otherwise.employer] : [copy];
    given.push(both.map((c) => (c?.known ? c.shown : null)));
  }
  return given;
}

async function hasStateLines(db: Pick<Db, "select">, taxYear: number): Promise<boolean> {
  const rows = await db
    .select({ id: w2FurnishedFigures.id })
    .from(w2FurnishedFigures)
    .where(
      and(
        eq(w2FurnishedFigures.taxYear, taxYear),
        sql`${w2FurnishedFigures.figures} -> 'stateLines' <> '[]'::jsonb`,
      ),
    )
    .limit(1);
  return rows.length > 0;
}

/** A W-2 of a year that is not filed was given out. */
export function anyOpen(given: readonly W2sGiven[]): boolean {
  return given.some((g) => !g.filed && g.employees > 0);
}

/**
 * Compares box c before and after a save. The caller holds FILING_CLOSE_LOCK and
 * the company row, and `before` is what is still on file.
 */
export async function employerChange(
  db: Pick<Db, "select">,
  before: Employer,
  after: Employer,
  w2sGiven: readonly W2sGiven[],
): Promise<EmployerChange> {
  const changed = {
    name: !samePart("name", before, after),
    address: !samePart("address", before, after),
  };
  const years: Record<Part, QuestionYear[]> = { name: [], address: [] };
  const parts = PARTS.filter((p) => changed[p]);
  for (const { taxYear, filed } of parts.length > 0 ? w2sGiven : []) {
    if (filed) continue;
    const given = await employersGiven(db, taxYear);
    const stateLines = await hasStateLines(db, taxYear);
    for (const part of parts) {
      const shows = (e: Employer | null) => e !== null && samePart(part, e, before);
      const employees = given.filter((g) => g.some(shows)).length;
      const notKnown = given.filter((g) => !g.some(shows) && g.includes(null)).length;
      if (employees + notKnown > 0) years[part].push({ taxYear, employees, notKnown, stateLines });
    }
  }
  const question = (part: Part, was: EmployerQuestion["was"]): EmployerQuestion | null =>
    years[part].length > 0 ? { was, years: years[part] } : null;
  return {
    changed,
    ask: {
      name: question("name", "readable"),
      address: question("address", before.address === null ? "missing" : "readable"),
    },
    // Also a change of formatting: the W-2s given before it keep the old spelling.
    marked: w2sGiven.length > 0 && JSON.stringify(before) !== JSON.stringify(after),
  };
}

/** The reasons to record; null when one is missing or can't be right. */
export function neededReasons(
  ask: EmployerChange["ask"],
  given: EmployerReasons,
): EmployerReasons | null {
  const reasons: EmployerReasons = {};
  for (const part of PARTS) {
    const question = ask[part];
    if (question === null) continue;
    const reason = given[part];
    if (reason === undefined || (reason === "changed" && question.was === "missing")) return null;
    reasons[part] = reason;
  }
  return reasons;
}
