/**
 * PAY-183 (fail-first, payroll-calc-auditor): the bundled seed installs the
 * 2027 federal tables and the 2027 1099-NEC threshold.
 *
 * Expected values are typed in by hand from the published sources, never
 * read from @payroll/engine:
 *   - Rev. Proc. 2026-35 §3.01 Table 3 (unmarried individuals): 10 % to
 *     12,800; 12 % to 52,025; 22 % to 109,125; 24 % to 208,325; 32 % to
 *     264,550; 35 % to 661,375; 37 % over. §3.15(1): standard deduction
 *     16,600 (unmarried). §3.52: §6041(a) reporting threshold for payments
 *     made in calendar year 2027 = $2,100.
 *   - SSA, Cost-of-Living Increase and Other Determinations for 2027 (FR doc
 *     2026-21796): OASDI contribution and benefit base 192,300 for 2027.
 *   - Statutory, unchanged: SS 6.2 % each side, Medicare 1.45 % each side,
 *     Additional Medicare 0.9 % over 200,000 (employee), FUTA 6.0 % less the
 *     5.4 % credit = 0.6 % on the first 7,000.
 * Stored as NUMERIC(12,2) (money) and NUMERIC(6,5) (rates).
 *
 * Scenario classes (GUARDRAILS "Scenario coverage"):
 *   (b) data written by the previous release: S2 — a DB holding exactly what
 *       the 2025+2026 release wrote is seeded again: 2027 is added, the 2025
 *       and 2026 rows keep their ids and values, nothing is duplicated.
 *   (c) re-running the job: S3 — seedDatabase twice, identical row counts.
 *   (a)/(e) live in pay-date-basis.test.ts (Dec 2026 / Jan 2027 pay dates,
 *       SS cap 192,300) and packages/engine/test/payroll-2027.test.ts.
 */

import { readdirSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, asc, eq, sql } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import {
  BUNDLED_FEDERAL_TAX_YEARS,
  contractorReportingConfig,
  seedDatabase,
  stateDepositSchedules,
  stateTaxBrackets,
  stateTaxConfigs,
  taxBrackets,
  taxConfig,
  type SeedDb,
} from "@payroll/db";
import { BUNDLED_FEDERAL_YEARS, BUNDLED_STATES_2027 } from "./fixtures/bundled-tables.js";
import { createTestApp, type TestContext } from "./helpers.js";

/** The federal tax_config row for 2027, as stored. */
const FEDERAL_2027 = {
  jurisdiction: "federal",
  taxYear: 2027,
  standardDeduction: "16600.00",
  socialSecurityRate: "0.06200",
  socialSecurityWageCap: "192300.00",
  medicareRate: "0.01450",
  medicareAdditionalRate: "0.00900",
  medicareAdditionalThreshold: "200000.00",
  stateWithholdingRate: "0.00000",
  employerSocialSecurityRate: "0.06200",
  employerMedicareRate: "0.01450",
  futaRate: "0.00600",
  futaWageCap: "7000.00",
  sutaCreditRate: "0.05400",
};

/** Rev. Proc. 2026-35 Table 3, as stored (ordinal, min, max, rate). */
const BRACKETS_2027 = [
  { ordinal: 1, minAmount: "0.00", maxAmount: "12800.00", rate: "0.10000" },
  { ordinal: 2, minAmount: "12800.00", maxAmount: "52025.00", rate: "0.12000" },
  { ordinal: 3, minAmount: "52025.00", maxAmount: "109125.00", rate: "0.22000" },
  { ordinal: 4, minAmount: "109125.00", maxAmount: "208325.00", rate: "0.24000" },
  { ordinal: 5, minAmount: "208325.00", maxAmount: "264550.00", rate: "0.32000" },
  { ordinal: 6, minAmount: "264550.00", maxAmount: "661375.00", rate: "0.35000" },
  { ordinal: 7, minAmount: "661375.00", maxAmount: null, rate: "0.37000" },
];

/** 2026 rows the previous release wrote (Rev. Proc. 2025-32; SSA 2026 base 184,500). */
const FEDERAL_2026 = {
  ...FEDERAL_2027,
  taxYear: 2026,
  standardDeduction: "16100.00",
  socialSecurityWageCap: "184500.00",
};
const BRACKETS_2026 = [
  { ordinal: 1, minAmount: "0.00", maxAmount: "12400.00", rate: "0.10000" },
  { ordinal: 2, minAmount: "12400.00", maxAmount: "50400.00", rate: "0.12000" },
  { ordinal: 3, minAmount: "50400.00", maxAmount: "105700.00", rate: "0.22000" },
  { ordinal: 4, minAmount: "105700.00", maxAmount: "201775.00", rate: "0.24000" },
  { ordinal: 5, minAmount: "201775.00", maxAmount: "256225.00", rate: "0.32000" },
  { ordinal: 6, minAmount: "256225.00", maxAmount: "640600.00", rate: "0.35000" },
  { ordinal: 7, minAmount: "640600.00", maxAmount: null, rate: "0.37000" },
];

async function federalRow(t: TestContext, year: number) {
  const rows = await t.db
    .select()
    .from(taxConfig)
    .where(and(eq(taxConfig.jurisdiction, "federal"), eq(taxConfig.taxYear, year)));
  return rows.map(({ id: _id, ...rest }) => rest);
}

async function brackets(t: TestContext, jurisdiction: string, year: number) {
  const rows = await t.db
    .select({
      ordinal: taxBrackets.ordinal,
      minAmount: taxBrackets.minAmount,
      maxAmount: taxBrackets.maxAmount,
      rate: taxBrackets.rate,
    })
    .from(taxBrackets)
    .where(and(eq(taxBrackets.jurisdiction, jurisdiction), eq(taxBrackets.taxYear, year)))
    .orderBy(asc(taxBrackets.ordinal));
  return rows;
}

async function necThresholds(t: TestContext) {
  return t.db
    .select({
      taxYear: contractorReportingConfig.taxYear,
      nec: contractorReportingConfig.necThreshold,
    })
    .from(contractorReportingConfig)
    .orderBy(asc(contractorReportingConfig.taxYear));
}

async function counts(t: TestContext): Promise<Record<string, number>> {
  const n = async (table: PgTable): Promise<number> => {
    const [row] = await t.db.select({ n: sql<number>`count(*)::int` }).from(table);
    return row?.n ?? 0;
  };
  return {
    taxConfig: await n(taxConfig),
    taxBrackets: await n(taxBrackets),
    contractorReportingConfig: await n(contractorReportingConfig),
    stateTaxConfigs: await n(stateTaxConfigs),
    stateTaxBrackets: await n(stateTaxBrackets),
    stateDepositSchedules: await n(stateDepositSchedules),
  };
}

/** Every row of the federal/threshold tables with its id, for "untouched" checks. */
async function snapshot(t: TestContext, years: number[]) {
  const cfg = await t.db.select().from(taxConfig).orderBy(asc(taxConfig.id));
  const br = await t.db.select().from(taxBrackets).orderBy(asc(taxBrackets.id));
  const nec = await t.db
    .select({
      id: contractorReportingConfig.id,
      taxYear: contractorReportingConfig.taxYear,
      nec: contractorReportingConfig.necThreshold,
      note: contractorReportingConfig.note,
    })
    .from(contractorReportingConfig)
    .orderBy(asc(contractorReportingConfig.id));
  // State tables: every column except updatedAt (the state seed upsert rewrites it).
  const stCfg = (await t.db.select().from(stateTaxConfigs).orderBy(asc(stateTaxConfigs.id))).map(
    ({ updatedAt: _u, ...rest }) => rest,
  );
  // state_tax_brackets ids are not compared: the existing state seed deletes and
  // re-inserts a jurisdiction's brackets on every run (replaceBrackets), so ids
  // change by design; the values must not.
  const stBr = (
    await t.db
      .select()
      .from(stateTaxBrackets)
      .orderBy(
        asc(stateTaxBrackets.jurisdiction),
        asc(stateTaxBrackets.taxYear),
        asc(stateTaxBrackets.ordinal),
      )
  ).map(({ id: _id, ...rest }) => rest);
  const stDep = (
    await t.db.select().from(stateDepositSchedules).orderBy(asc(stateDepositSchedules.id))
  ).map(({ updatedAt: _u, ...rest }) => rest);
  return {
    cfg: cfg.filter((r) => years.includes(r.taxYear)),
    br: br.filter((r) => years.includes(r.taxYear)),
    nec: nec.filter((r) => years.includes(r.taxYear)),
    stateCfg: stCfg.filter((r) => years.includes(r.taxYear)),
    stateBr: stBr.filter((r) => years.includes(r.taxYear)),
    stateDep: stDep.filter((r) => years.includes(r.taxYear)),
  };
}

describe("S0 bundled year list", () => {
  it("BUNDLED_FEDERAL_TAX_YEARS = [2025, 2026, 2027]", () => {
    expect([...BUNDLED_FEDERAL_TAX_YEARS]).toEqual([2025, 2026, 2027]);
    expect([...BUNDLED_FEDERAL_TAX_YEARS]).toEqual([...BUNDLED_FEDERAL_YEARS]);
  });

  it("the test-side 2027 state list matches the <ST>-2027.json seed files (keep fixtures/bundled-tables.ts in step)", () => {
    const dir = new URL("../../../packages/db/src/seeds/state-taxes/", import.meta.url);
    const files = readdirSync(dir)
      .filter((f) => /^[A-Z]{2}-2027\.json$/.test(f))
      .map((f) => f.slice(0, 2))
      .sort();
    expect(files).toEqual([...BUNDLED_STATES_2027].sort());
  });
});

describe("S1 fresh database: seedDatabase installs the published 2027 values", () => {
  let t: TestContext;
  beforeAll(async () => {
    t = await createTestApp();
    await seedDatabase(t.db as unknown as SeedDb);
  }, 120_000);
  afterAll(async () => t.close());

  it("federal tax_config 2027 holds the exact published values", async () => {
    expect(await federalRow(t, 2027)).toEqual([FEDERAL_2027]);
  });

  it("2027 brackets under 'federal' and 'federal:single' are Rev. Proc. 2026-35 Table 3", async () => {
    expect(await brackets(t, "federal", 2027)).toEqual(BRACKETS_2027);
    expect(await brackets(t, "federal:single", 2027)).toEqual(BRACKETS_2027);
  });

  it("no other bracket jurisdiction is written for 2027", async () => {
    const rows = await t.db
      .select({ j: taxBrackets.jurisdiction })
      .from(taxBrackets)
      .where(eq(taxBrackets.taxYear, 2027));
    expect([...new Set(rows.map((r) => r.j))].sort()).toEqual(["federal", "federal:single"]);
  });

  it("federal years in tax_config are exactly 2025, 2026, 2027", async () => {
    const rows = await t.db
      .select({ y: taxConfig.taxYear })
      .from(taxConfig)
      .where(eq(taxConfig.jurisdiction, "federal"))
      .orderBy(asc(taxConfig.taxYear));
    expect(rows.map((r) => r.y)).toEqual([2025, 2026, 2027]);
  });

  it("1099-NEC thresholds: 2025 600.00, 2026 2000.00, 2027 2100.00 (Rev. Proc. 2026-35 §3.52)", async () => {
    expect(await necThresholds(t)).toEqual([
      { taxYear: 2025, nec: "600.00" },
      { taxYear: 2026, nec: "2000.00" },
      { taxYear: 2027, nec: "2100.00" },
    ]);
  });

  it("2026 rows are unchanged (16,100 / 184,500 / Rev. Proc. 2025-32 brackets)", async () => {
    expect(await federalRow(t, 2026)).toEqual([FEDERAL_2026]);
    expect(await brackets(t, "federal", 2026)).toEqual(BRACKETS_2026);
    expect(await brackets(t, "federal:single", 2026)).toEqual(BRACKETS_2026);
  });
});

// One database, steps in order: never shuffled.
describe("S2 (b) database written by the previous release (2025 + 2026), then the new seed", {
  shuffle: false,
}, () => {
  let t: TestContext;
  let before: Awaited<ReturnType<typeof snapshot>>;
  let countsBefore: Record<string, number>;
  beforeAll(async () => {
    t = await createTestApp();
    await seedDatabase(t.db as unknown as SeedDb);
    // Reduce to exactly what the 2025+2026 release wrote: no 2027 rows of any kind.
    await t.pglite.exec(`
      DELETE FROM tax_brackets WHERE tax_year >= 2027;
      DELETE FROM tax_config WHERE tax_year >= 2027;
      DELETE FROM contractor_reporting_config WHERE tax_year >= 2027;
      DELETE FROM state_tax_brackets WHERE tax_year >= 2027;
      DELETE FROM state_tax_configs WHERE tax_year >= 2027;
      DELETE FROM state_deposit_schedules WHERE tax_year >= 2027;
    `);
    before = await snapshot(t, [2025, 2026]);
    countsBefore = await counts(t);
  }, 120_000);
  afterAll(async () => t.close());

  it("precondition: the previous-release database has no 2027 federal row", async () => {
    expect(await federalRow(t, 2027)).toEqual([]);
    expect(countsBefore.taxConfig).toBe(2);
    expect(countsBefore.taxBrackets).toBe(28);
    expect(countsBefore.contractorReportingConfig).toBe(2);
  });

  it("seedDatabase adds 2027 (1 config row, 14 bracket rows, 1 threshold row) and nothing else federal", async () => {
    await seedDatabase(t.db as unknown as SeedDb);
    const after = await counts(t);
    expect({
      taxConfig: after.taxConfig - countsBefore.taxConfig,
      taxBrackets: after.taxBrackets - countsBefore.taxBrackets,
      contractorReportingConfig:
        after.contractorReportingConfig - countsBefore.contractorReportingConfig,
    }).toEqual({ taxConfig: 1, taxBrackets: 14, contractorReportingConfig: 1 });
    expect(await federalRow(t, 2027)).toEqual([FEDERAL_2027]);
    expect(await brackets(t, "federal:single", 2027)).toEqual(BRACKETS_2027);
    expect((await necThresholds(t)).find((r) => r.taxYear === 2027)).toEqual({
      taxYear: 2027,
      nec: "2100.00",
    });
  });

  it("the 2025 and 2026 rows keep their ids and values (federal, 1099-NEC and state tables)", async () => {
    const after = await snapshot(t, [2025, 2026]);
    // Non-empty precondition so the comparison cannot pass on empty sets.
    expect(before.stateCfg.length).toBeGreaterThan(0);
    expect(before.stateBr.length).toBeGreaterThan(0);
    expect(before.stateDep.length).toBeGreaterThan(0);
    expect(after).toEqual(before);
  });
});

describe("S3 (c) seedDatabase re-run is idempotent", () => {
  let t: TestContext;
  beforeAll(async () => {
    t = await createTestApp();
    await seedDatabase(t.db as unknown as SeedDb);
  }, 120_000);
  afterAll(async () => t.close());

  it("a second and third run change no row count and no 2027 value", async () => {
    const first = await counts(t);
    const snap = await snapshot(t, [2025, 2026, 2027]);
    await seedDatabase(t.db as unknown as SeedDb);
    await seedDatabase(t.db as unknown as SeedDb);
    expect(await counts(t)).toEqual(first);
    expect(await snapshot(t, [2025, 2026, 2027])).toEqual(snap);
    expect(first.taxConfig).toBe(3);
    expect(first.taxBrackets).toBe(42);
    expect(first.contractorReportingConfig).toBe(3);
  });
});
