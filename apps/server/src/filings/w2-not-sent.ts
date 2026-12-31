/**
 * PAY-316: once a year's W-2/W-3 is marked filed, the year run sends nothing to
 * an employee on electronic delivery whose W-2 doesn't match the filing
 * (legalNoticeKind). This says who they are and why, for the owner. It only
 * reads, and returns names and reasons: never an amount, SSN, EIN or hash.
 */

import { inArray } from "drizzle-orm";
import { employees } from "@payroll/db";
import { hasTemplate } from "@payroll/documents";
import { W2_CONSENT_GATE_FROM_TAX_YEAR } from "@payroll/shared";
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
import { electronicW2Channel } from "./w2-consent.js";
import {
  type FiledMismatch,
  type FiledYear,
  filedMismatches,
  filedYearOf,
  furnishingRowsByEmployee,
  mismatchWithoutFigures,
  wasGiven,
} from "./w2-furnish-core.js";

interface Deps {
  db: Db;
  config: AppConfig;
}

export interface NotSentEmployee {
  employeeId: number;
  legalName: string;
  reason: FiledMismatch;
  /** In the filing, but every payroll of the year was voided since: the app has no W-2 for them. */
  noW2Now: boolean;
}

export interface FiledYearView {
  /** Every employee whose W-2 is ready and doesn't match the filing, on paper or given too. */
  mismatches: Map<number, FiledMismatch>;
  /** Those the year run skips for it, by name. */
  notSent: NotSentEmployee[];
  /**
   * "Recompute worksheet" would add the employees who are not in the filing and
   * change nobody else's figures as filed. False when nobody is missing.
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
  const lost = [...filed.revision.employeeIds].filter((id) => !withW2.has(id));
  return {
    mismatches,
    notSent: await notSentOf(db, filed, mismatches, lost),
    recomputeSafe:
      ready.length === figures.length &&
      lost.length === 0 &&
      !filed.einNotRecorded &&
      mismatches.size > 0 &&
      [...mismatches.values()].every((reason) => reason === "not_in_filing"),
  };
}

/** Of `mismatches` and `lost` (in the filing, no W-2 now): on electronic delivery and not given a W-2. */
async function notSentOf(
  db: Db,
  filed: FiledYear,
  mismatches: ReadonlyMap<number, FiledMismatch>,
  lost: readonly number[],
): Promise<NotSentEmployee[]> {
  const { taxYear } = filed;
  const ids = [...mismatches.keys(), ...lost];
  const electronic = await electronicW2Channel(db, ids, taxYear);
  const rows = await furnishingRowsByEmployee(db, [...electronic], taxYear);
  const waiting = [...electronic].filter((id) => !wasGiven(rows.get(id) ?? [], taxYear, true));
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

/** The employees of a filed year whom the year run doesn't send their W-2 (FiledYearView.notSent). */
export async function notSentEmployees(deps: Deps, year: number): Promise<NotSentEmployee[]> {
  if (year < W2_CONSENT_GATE_FROM_TAX_YEAR) return [];
  try {
    return (await filedYearView(deps, year, await w2FiguresWithYearIssues(deps.db, year))).notSent;
  } catch (err) {
    // The whole year is on hold: the hold warning says so.
    if (err instanceof MissingTaxConfigError || err instanceof AnnualFiguresDefectError) return [];
    throw err;
  }
}
