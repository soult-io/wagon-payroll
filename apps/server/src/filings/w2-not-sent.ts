/**
 * PAY-316: once a year's W-2/W-3 is marked filed, the year run sends nothing to
 * an employee on electronic delivery whose W-2 doesn't match the filing
 * (legalNoticeKind). This says who they are and why, for the owner. It only
 * reads, and returns names and reasons: never an amount, SSN, EIN or hash.
 */

import { inArray } from "drizzle-orm";
import { employees } from "@payroll/db";
import { hasTemplate } from "@payroll/documents";
import {
  type FiledMismatch,
  W2_CONSENT_GATE_FROM_TAX_YEAR,
  type W2NotSentEmployee,
} from "@payroll/shared";
import type { AppConfig } from "../config.js";
import type { Db } from "../db.js";
import { localDate } from "../payroll/run-dates.js";
import {
  canBeGiven,
  isW2Available,
  MissingTaxConfigError,
  type W2Figures,
  w2FiguresWithYearIssues,
} from "./annual.js";
import { AnnualFiguresDefectError, type W2Issue } from "./w2-boxes.js";
import {
  electronicNotGiven,
  type FiledYear,
  filedMismatches,
  filedYearOf,
  mismatchWithoutFigures,
} from "./w2-furnish-core.js";
import { w2w3Filed } from "./w2-furnish.js";

interface Deps {
  db: Db;
  config: AppConfig;
}

export interface NotSentEmployee extends W2NotSentEmployee {
  employeeId: number;
}

export interface FiledYearView {
  /** Every employee whose W-2 is ready and doesn't match the filing, on paper or given too. */
  mismatches: Map<number, FiledMismatch>;
  /** Those the year run skips for it, by name. */
  notSent: NotSentEmployee[];
  /**
   * "Recompute worksheet" would add the employees who are not in the filing and
   * change nobody else's figures as filed, also not those of an employee who was
   * given the W-2 as filed. False when nobody is missing, and when one of them is
   * on paper or was given a W-2: the owner's note and email don't name them, so
   * nobody asked whether SSA has their W-2.
   */
  recomputeSafe: boolean;
}

const NOTHING: FiledYearView = { mismatches: new Map(), notSent: [], recomputeSafe: false };

/** How the year's W-2s compare with the filing; nothing before 2026, before the filing, or while all are on hold. */
export async function filedYearView(
  deps: Deps,
  year: number,
  { figures, yearIssues }: { figures: readonly W2Figures[]; yearIssues: readonly W2Issue[] },
): Promise<FiledYearView> {
  const { db, config } = deps;
  if (
    year < W2_CONSENT_GATE_FROM_TAX_YEAR ||
    !isW2Available(year, localDate(new Date(), config.appTz))
  )
    return NOTHING;
  if (!hasTemplate(year, "fw2") || yearIssues.length > 0) return NOTHING;
  const filed = await filedYearOf(db, year);
  if (filed === null) return NOTHING;
  const ready = figures.filter(canBeGiven);
  const mismatches = await filedMismatches(db, filed, ready);
  const withW2 = new Set(figures.map((f) => f.employeeId));
  const { employeeIds, onlyEarlier } = filed.revision;
  const lost = [...employeeIds, ...onlyEarlier].filter((id) => !withW2.has(id));
  const notSent = await notSentOf(db, filed, mismatches, lost);
  // A copy given as filed hides that their W-2 of now is another one.
  const linked = ready.filter((f) => f.inForce?.asFiled).map((f) => ({ ...f, inForce: undefined }));
  const replaced = await filedMismatches(db, filed, linked);
  return {
    mismatches,
    notSent,
    recomputeSafe:
      ready.length === figures.length &&
      lost.length === 0 &&
      !filed.einNotRecorded &&
      replaced.size === 0 &&
      mismatches.size > 0 &&
      // Nobody is lost, so every one of `notSent` is a mismatch.
      notSent.length === mismatches.size &&
      [...mismatches.values()].every((reason) => reason === "not_in_filing"),
  };
}

/** Of `mismatches` and `lost` (in a revision of the filing, no W-2 now): on electronic delivery and not given a W-2. */
async function notSentOf(
  db: Db,
  filed: FiledYear,
  mismatches: ReadonlyMap<number, FiledMismatch>,
  lost: readonly number[],
): Promise<NotSentEmployee[]> {
  const { taxYear } = filed;
  const ids = [...mismatches.keys(), ...lost];
  const waiting = await electronicNotGiven(db, ids, taxYear);
  if (waiting.length === 0) return [];
  const names = await db
    .select({ employeeId: employees.id, legalName: employees.legalName })
    .from(employees)
    .where(inArray(employees.id, waiting));
  return names
    .map(({ employeeId, legalName }) => ({
      employeeId,
      legalName,
      reason: mismatches.get(employeeId) ?? mismatchWithoutFigures(filed, employeeId),
      noW2Now: !mismatches.has(employeeId),
    }))
    .sort(byNameThenId);
}

function byNameThenId(a: NotSentEmployee, b: NotSentEmployee): number {
  if (a.legalName !== b.legalName) return a.legalName < b.legalName ? -1 : 1;
  return a.employeeId - b.employeeId;
}

/** filedYearView with the year's own figures, and those figures; [] with nothing to compare. */
export async function currentFiledYearView(
  deps: Deps,
  year: number,
): Promise<FiledYearView & { figures: W2Figures[] }> {
  const nothing = { ...NOTHING, figures: [] };
  // Most days the year isn't filed: then the figures needn't be computed.
  if (year < W2_CONSENT_GATE_FROM_TAX_YEAR || !(await w2w3Filed(deps.db, year))) return nothing;
  try {
    const current = await w2FiguresWithYearIssues(deps.db, year);
    return { ...(await filedYearView(deps, year, current)), figures: current.figures };
  } catch (err) {
    // The whole year is on hold: the hold warning says so.
    if (err instanceof MissingTaxConfigError || err instanceof AnnualFiguresDefectError) {
      return nothing;
    }
    throw err;
  }
}
