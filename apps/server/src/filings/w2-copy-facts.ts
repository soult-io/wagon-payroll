/**
 * PAY-317: how a copy the employee has compares with the W-2 that was filed.
 * It reads and compares; what follows from it is in w2-as-filed-policy.ts. No
 * amount, name, number or hash leaves here, and nothing is logged.
 */

import {
  employerOfCopy,
  employerOnW2s,
  sameEmployer,
  type YearEmployer,
} from "../company/w2-employer.js";
import type { Db } from "../db.js";
import { appTz, localDate } from "../payroll/run-dates.js";
import { type CopyFacts, judgeCopy } from "./w2-as-filed-policy.js";
import { type IdentityChange, identityChanges } from "./w2-filed-identity.js";
import {
  blankStates,
  type FrozenFigures,
  type FrozenRow,
  frozenOf,
  frozenOfYear,
  type FurnishingRow,
  filedYearOf,
  furnishingRows,
  givenAt,
  hashVersionFor,
  latestRow,
  ONLINE_METHODS,
  sameButEmployer,
  type W2HashFigures,
  w2FiguresHash,
} from "./w2-furnish-core.js";

/** What every copy of the year is compared with. */
export interface CopyContext {
  year: number;
  /** ISO date the W-2/W-3 was filed. */
  filedOn: string;
  employer: YearEmployer;
  frozen: readonly FrozenRow[];
  changes: readonly IdentityChange[];
}

/**
 * For the employees of `copies`. Their name and SSN are followed from their first
 * copy or the filing day on, whichever is earlier: a copy from after the filing
 * already shows what changed in between.
 */
export async function copyContext(
  db: Pick<Db, "select">,
  year: number,
  employer: YearEmployer,
  filedOn: string,
  copies: readonly FurnishingRow[],
): Promise<CopyContext> {
  const ids = [...new Set(copies.map((c) => c.employeeId))];
  // A later local day is always past this instant, in every time zone.
  const filingDay = Date.parse(`${filedOn}T00:00:00Z`);
  const from = Math.min(filingDay, ...copies.map((c) => c.furnishedAt.getTime()));
  return {
    year,
    filedOn,
    employer,
    frozen: await frozenOfYear(db, year, ids),
    changes: ids.length === 0 ? [] : await identityChanges(db, ids, new Date(from)),
  };
}

/** The name or SSN changed after this copy was given. */
export function identityChangedSince(ctx: CopyContext, copy: FurnishingRow): boolean {
  return ctx.changes.some((c) => c.employeeId === copy.employeeId && c.at > copy.furnishedAt);
}

/**
 * The copy and the filing name another person or SSN. From before the filing: a
 * change up to the filing day, which counts as made before it. From after: a
 * change on a later day that the copy already shows.
 */
function identityDiffers(ctx: CopyContext, copy: FurnishingRow, byFilingDay: boolean): boolean {
  const { changes, filedOn } = ctx;
  return changes.some(({ employeeId, at }) => {
    if (employeeId !== copy.employeeId) return false;
    const changedByThen = localDate(at, appTz()) <= filedOn;
    return byFilingDay
      ? changedByThen && at > copy.furnishedAt
      : !changedByThen && at <= copy.furnishedAt;
  });
}

const withoutEin = (f: W2HashFigures): W2HashFigures => ({ ...f, einDigest: null });

/** Without box c, and without a state number that the filed W-2 leaves blank. */
function comparedFigures(
  { employeeId, taxYear }: FurnishingRow,
  shown: FrozenFigures,
  filed: FrozenFigures,
): CopyFacts["figures"] {
  const blank = blankStates(filed);
  if (sameButEmployer(employeeId, taxYear, shown, filed, blank)) return "same";
  return sameButEmployer(employeeId, taxYear, withoutEin(shown), withoutEin(filed), blank)
    ? "ein"
    : "different";
}

function comparedEmployer(
  ctx: CopyContext,
  copy: FurnishingRow,
  rows: readonly FurnishingRow[],
  shown: FrozenFigures,
): CopyFacts["employer"] {
  const { employer, year } = ctx;
  const box = employerOfCopy(employer, shown, givenAt(rows, year, copy));
  if (!box.known) return "not_known";
  if (!box.stands) return "wrong";
  return sameEmployer(box.shown, employer.shown) ? "filed" : "other";
}

/**
 * One copy next to the filed figures; null: those can't be read. `rows`: every
 * one of the employee. A copy with the hash of the filed W-2 has its figures,
 * also when they were not frozen.
 */
export function copyFactsOf(
  ctx: CopyContext,
  copy: FurnishingRow,
  rows: readonly FurnishingRow[],
  filed: FrozenFigures | null,
): CopyFacts {
  const { year, filedOn, frozen } = ctx;
  const byFilingDay = localDate(copy.furnishedAt, appTz()) <= filedOn;
  const sameHash =
    filed !== null &&
    copy.hashVersion === hashVersionFor(year) &&
    copy.boxesHash === w2FiguresHash(copy.employeeId, year, filed);
  const shown = sameHash ? filed : frozenOf(year, copy, frozen);
  const identityChanged = identityDiffers(ctx, copy, byFilingDay);
  if (filed === null || shown === null) {
    return {
      readable: false,
      byFilingDay,
      figures: "different",
      employer: "not_known",
      identityChanged,
    };
  }
  return {
    readable: true,
    byFilingDay,
    figures: comparedFigures(copy, shown, filed),
    employer: comparedEmployer(ctx, copy, rows, shown),
    identityChanged,
  };
}

/**
 * The last W-2 of a filed year that went online for the employee and stays there;
 * null: none did, or it differs from the filed one and is from before the filing.
 */
export async function onlineCopyKept(
  db: Pick<Db, "select">,
  year: number,
  employeeId: number,
): Promise<Pick<FurnishingRow, "boxesHash" | "corrected"> | null> {
  const rows = await furnishingRows(db, employeeId, year);
  const copy = latestRow(rows.filter((r) => ONLINE_METHODS.has(r.method)));
  const filed = await filedYearOf(db, year);
  const employer = await employerOnW2s(db, year);
  const { filing } = employer.history;
  if (copy === null || filed === null || filing === null) return null;
  const ctx = await copyContext(db, year, employer, filing.filedOn, [copy]);
  const asFiled = filed.revision.figures.get(employeeId) ?? null;
  if (judgeCopy(copyFactsOf(ctx, copy, rows, asFiled)) === "different_before") return null;
  return { boxesHash: copy.boxesHash, corrected: copy.corrected };
}
