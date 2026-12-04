/**
 * SYNTHETIC — NOT PUBLISHED 2028 VALUES — TEST ONLY.
 *
 * Spec 26 (PAY-173) §8 fixtures, moved from 2027 to 2028 by PAY-183 (2027
 * federal tables are now bundled). 2028 federal and state withholding tables
 * are not published. These rows exist so tests can prove WHICH year's table a
 * run used; they are not forecasts.
 *
 * - SYN-2028 federal: a copy of the seeded 2027 `federal` / `federal:single`
 *   rows with two marker changes: social_security_wage_cap = 199,000.00 and
 *   standard_deduction = 2027 value + 1,000.00 (= 17,600.00). Brackets, rates,
 *   futa_rate, futa_wage_cap and suta_credit_rate are copied unchanged.
 * - SYN-IL-2028: IL flat 0.0500; allowance amounts copied from the latest
 *   IL row before 2028 (bundled or synthetic).
 * - SYN IL 2028 deposit schedule: monthly, due day 15.
 * - ensureIlTables(db, year): when the bundle has no IL row for `year`, a
 *   SYNTHETIC copy of the latest earlier IL row (rate unchanged) plus a monthly
 *   deposit schedule, so a test can treat `year` as covered for an IL worker
 *   whether or not PAY-187 bundles IL for that year. No-op when bundled.
 *
 * No CA 2028 row and no TX 2028 row exist in any fixture (S-1 / S-1b).
 */

import { and, desc, eq, lt } from "drizzle-orm";
import { stateDepositSchedules, stateTaxConfigs, taxBrackets, taxConfig } from "@payroll/db";
import type { Db } from "../../src/db.js";

/** The year with no published tables in this test suite. */
export const SYN_YEAR = 2028;

export const SYNTHETIC_NOTE = "SYNTHETIC — NOT PUBLISHED 2028 VALUES — TEST ONLY";

/** SYN-2028 marker values (dollars, as stored in NUMERIC(12,2)). */
export const SYN_MARKERS = {
  socialSecurityWageCap: "199000.00",
  standardDeductionDelta: 1000,
} as const;

/** Copy the latest bundled federal rows (SYN_YEAR - 1) to SYN_YEAR with the two SYN markers. */
export async function seedSyntheticFederal(db: Db): Promise<void> {
  const base = await db
    .select()
    .from(taxConfig)
    .where(and(eq(taxConfig.jurisdiction, "federal"), eq(taxConfig.taxYear, SYN_YEAR - 1)));
  const row = base[0];
  if (!row) throw new Error(`seed the ${SYN_YEAR - 1} federal tax_config row first (seedDatabase)`);
  const { id: _id, ...rest } = row;
  // SYNTHETIC — NOT PUBLISHED 2028 VALUES — TEST ONLY
  await db.insert(taxConfig).values({
    ...rest,
    taxYear: SYN_YEAR,
    socialSecurityWageCap: SYN_MARKERS.socialSecurityWageCap,
    standardDeduction: (Number(row.standardDeduction) + SYN_MARKERS.standardDeductionDelta).toFixed(
      2,
    ),
  });
  for (const jurisdiction of ["federal", "federal:single"]) {
    const brackets = await db
      .select()
      .from(taxBrackets)
      .where(
        and(eq(taxBrackets.jurisdiction, jurisdiction), eq(taxBrackets.taxYear, SYN_YEAR - 1)),
      );
    if (brackets.length === 0)
      throw new Error(`no ${SYN_YEAR - 1} ${jurisdiction} brackets seeded`);
    // SYNTHETIC — NOT PUBLISHED 2028 VALUES — TEST ONLY (brackets copied from 2027)
    await db
      .insert(taxBrackets)
      .values(brackets.map(({ id: _b, ...b }) => ({ ...b, taxYear: SYN_YEAR })));
  }
}

/** The latest IL state_tax_configs row strictly before `year`. */
async function latestIlBefore(db: Db, year: number) {
  const rows = await db
    .select()
    .from(stateTaxConfigs)
    .where(and(eq(stateTaxConfigs.jurisdiction, "IL"), lt(stateTaxConfigs.taxYear, year)))
    .orderBy(desc(stateTaxConfigs.taxYear))
    .limit(1);
  const row = rows[0];
  if (!row) throw new Error(`no IL state_tax_configs row before ${year} (seedDatabase first)`);
  return row;
}

/** SYN-IL-2028: flat 5.00 %, allowances as the latest earlier IL row. */
export async function seedSyntheticIl2028(db: Db): Promise<void> {
  const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = await latestIlBefore(db, SYN_YEAR);
  // SYNTHETIC — NOT PUBLISHED 2028 VALUES — TEST ONLY
  await db.insert(stateTaxConfigs).values({
    ...rest,
    taxYear: SYN_YEAR,
    flatRate: "0.0500",
    note: SYNTHETIC_NOTE,
  });
}

/** SYN IL 2028 deposit schedule (monthly, due day 15). */
export async function seedSyntheticIlDepositSchedule2028(db: Db): Promise<void> {
  // SYNTHETIC — NOT PUBLISHED 2028 VALUES — TEST ONLY
  await db.insert(stateDepositSchedules).values({
    stateCode: "IL",
    taxYear: SYN_YEAR,
    frequency: "monthly",
    dueDay: 15,
    note: SYNTHETIC_NOTE,
    source: SYNTHETIC_NOTE,
  });
}

/**
 * Make `year` covered for an IL worker: when no IL row exists for `year`,
 * insert a SYNTHETIC copy of the latest earlier IL row (rate unchanged) and,
 * when missing, a monthly IL deposit schedule. Leaves bundled rows untouched.
 */
export async function ensureIlTables(db: Db, year: number): Promise<void> {
  const have = await db
    .select({ id: stateTaxConfigs.id })
    .from(stateTaxConfigs)
    .where(and(eq(stateTaxConfigs.jurisdiction, "IL"), eq(stateTaxConfigs.taxYear, year)));
  if (have.length === 0) {
    const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = await latestIlBefore(db, year);
    // SYNTHETIC — TEST ONLY (IL table for a year the bundle does not cover)
    await db.insert(stateTaxConfigs).values({
      ...rest,
      taxYear: year,
      note: `SYNTHETIC — TEST ONLY (IL ${year} not bundled)`,
    });
  }
  const schedule = await db
    .select({ id: stateDepositSchedules.id })
    .from(stateDepositSchedules)
    .where(and(eq(stateDepositSchedules.stateCode, "IL"), eq(stateDepositSchedules.taxYear, year)));
  if (schedule.length === 0) {
    await db.insert(stateDepositSchedules).values({
      stateCode: "IL",
      taxYear: year,
      frequency: "monthly",
      dueDay: 15,
      note: `SYNTHETIC — TEST ONLY (IL ${year} not bundled)`,
      source: `SYNTHETIC — TEST ONLY (IL ${year} not bundled)`,
    });
  }
}
