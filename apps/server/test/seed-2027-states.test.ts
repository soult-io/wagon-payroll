/**
 * PAY-187 (fail-first, payroll-calc-auditor): the 2027 state withholding seeds.
 *
 * Every expected value is typed in by hand from the agency document (read
 * 2026-12-04), never copied from the seed files:
 *   CA  EDD 2027 Method B (27methb.pdf): Tables 1, 2, 3, 4, 5–7; Example F.
 *   CO  DR 1098 (11/17/26) 2027 Withholding Worksheet: line 1d $5,500 single/MFS,
 *       $8,500 HoH, $11,000 MFJ; table 3.7/4.2/4.4/7.4/7.9/8.4 %.
 *   IA  Iowa Withholding Formula eff. 2027-01-01: 3.80 %; $13,400 / $20,125 /
 *       $26,800; $40 per allowance; Example 4.
 *   MO  2027 Missouri Withholding Tax Formula: $16,600 / $33,200 / $24,925;
 *       0 % to $1,392 then 2.0–4.5 % per $1,392, 4.7 % over $9,744; worked example.
 *   NE  2027 Circular EN: allowance $2,510/yr; Table 7 (annual) single and married.
 *   NY  NYS-50-T-NYS (1/27): Table B $7,400 / $7,950; Table C $1,000; Method II
 *       annual schedules (single lines 1–10, married lines 1–12).
 *   PA  72 P.S. § 7302: 3.07 % flat.
 *   SC  WH-1603F (Rev. 10/28/26): $2,250 per allowance; SCIAD up to $3,750;
 *       1.99 % to $19,000, 5.21 % above; weekly example.
 *   VA  Withholding table for wages paid in 2027: T = annual − [$9,200 + E1 ×
 *       $930 + E2 × $800]; 2 / 3 / 5 / 5.75 %; one deduction for every status.
 *   AK FL NH NV SD TN TX WA WY: no wage income tax (kind 'none').
 * Not bundled for 2027 (not published): IL, MD, OR, NC and the rest.
 *
 * Engine method (computeStateWithholding): annualize, apply the annual
 * formula, divide by periods, round to cents. Where an agency figure differs
 * by design, the engine's value is asserted and the gap is stated.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, asc, eq } from "drizzle-orm";
import {
  company,
  compensation,
  employees,
  employeeWorkStates,
  seedDatabase,
  stateDepositSchedules,
  stateTaxBrackets,
  stateTaxConfigs,
  stateWithholdingElections,
  type SeedDb,
} from "@payroll/db";
import { computeStateWithholding, type StateTaxConfig } from "@payroll/engine";
import { round2 } from "@payroll/engine/money";
import { resolveStateTaxConfig } from "../src/payroll/resolve.js";
import { taxTableCoverage } from "../src/payroll/tax-coverage.js";
import { createTestApp, type TestContext } from "./helpers.js";
import {
  createEmployee,
  entriesOf,
  gen,
  insertWorkState,
  monthPeriod,
  runRow,
  settle,
  snap,
} from "./pay-date-helpers.js";

type Br = [min: string, max: string | null, rate: string];
interface Expected {
  kind: "none" | "flat" | "progressive";
  flatRate?: string;
  standardDeduction?: string;
  standardDeductionAlt?: string;
  altMinAllowances?: number;
  lowIncomeExemption?: string;
  lowIncomeExemptionAlt?: string;
  allowanceDeduction?: string;
  allowanceCredit?: string;
  additionalAllowanceDeduction?: string;
  brackets?: Br[];
}

const NONE: Expected = { kind: "none" };

// CA Method B Tables 5 / 6 / 7 (annual).
const CA_SINGLE: Br[] = [
  ["0.00", "11456.00", "0.01100"],
  ["11456.00", "27157.00", "0.02200"],
  ["27157.00", "42861.00", "0.04400"],
  ["42861.00", "59498.00", "0.06600"],
  ["59498.00", "75197.00", "0.08800"],
  ["75197.00", "384109.00", "0.10230"],
  ["384109.00", "460927.00", "0.11330"],
  ["460927.00", "768213.00", "0.12430"],
  ["768213.00", "1000000.00", "0.13530"],
  ["1000000.00", null, "0.14630"],
];
const CA_MARRIED: Br[] = [
  ["0.00", "22912.00", "0.01100"],
  ["22912.00", "54314.00", "0.02200"],
  ["54314.00", "85722.00", "0.04400"],
  ["85722.00", "118996.00", "0.06600"],
  ["118996.00", "150394.00", "0.08800"],
  ["150394.00", "768218.00", "0.10230"],
  ["768218.00", "921854.00", "0.11330"],
  ["921854.00", "1000000.00", "0.12430"],
  ["1000000.00", "1536426.00", "0.13530"],
  ["1536426.00", null, "0.14630"],
];
const CA_HOH: Br[] = [
  ["0.00", "22927.00", "0.01100"],
  ["22927.00", "54316.00", "0.02200"],
  ["54316.00", "70018.00", "0.04400"],
  ["70018.00", "86654.00", "0.06600"],
  ["86654.00", "102356.00", "0.08800"],
  ["102356.00", "522385.00", "0.10230"],
  ["522385.00", "626864.00", "0.11330"],
  ["626864.00", "1000000.00", "0.12430"],
  ["1000000.00", "1034000.00", "0.13530"],
  ["1034000.00", null, "0.14630"],
];
// CO DR 1098 table (contiguous bounds; the form's "at least $25,001" lower bounds
// are the SME's documented closest fit — at most $0.084/yr difference).
const CO_BR: Br[] = [
  ["0.00", "25000.00", "0.03700"],
  ["25000.00", "100000.00", "0.04200"],
  ["100000.00", "500000.00", "0.04400"],
  ["500000.00", "750000.00", "0.07400"],
  ["750000.00", "1000000.00", "0.07900"],
  ["1000000.00", null, "0.08400"],
];
const MO_BR: Br[] = [
  ["0.00", "1392.00", "0.00000"],
  ["1392.00", "2784.00", "0.02000"],
  ["2784.00", "4176.00", "0.02500"],
  ["4176.00", "5568.00", "0.03000"],
  ["5568.00", "6960.00", "0.03500"],
  ["6960.00", "8352.00", "0.04000"],
  ["8352.00", "9744.00", "0.04500"],
  ["9744.00", null, "0.04700"],
];
// NE Circular EN Table 7 (annual).
const NE_SINGLE: Br[] = [
  ["0.00", "3530.00", "0.00000"],
  ["3530.00", "6910.00", "0.02260"],
  ["6910.00", "22450.00", "0.03220"],
  ["22450.00", "32540.00", "0.03690"],
  ["32540.00", "41310.00", "0.03810"],
  ["41310.00", "77590.00", "0.03930"],
  ["77590.00", null, "0.04030"],
];
const NE_MARRIED: Br[] = [
  ["0.00", "8430.00", "0.00000"],
  ["8430.00", "13390.00", "0.02260"],
  ["13390.00", "33360.00", "0.03220"],
  ["33360.00", "51890.00", "0.03690"],
  ["51890.00", "64370.00", "0.03810"],
  ["64370.00", "85370.00", "0.03930"],
  ["85370.00", null, "0.04030"],
];
// NYS-50-T-NYS (1/27) Method II, lines as published. The rows above the last
// Method II line (Method III) are the SME's closest fit and are not asserted.
const NY_SINGLE_METHOD2: Br[] = [
  ["0.00", "8500.00", "0.03800"],
  ["8500.00", "11700.00", "0.04300"],
  ["11700.00", "13900.00", "0.05050"],
  ["13900.00", "80650.00", "0.05300"],
  ["80650.00", "96800.00", "0.05800"],
  ["96800.00", "107650.00", "0.06940"],
  ["107650.00", "157650.00", "0.07440"],
  ["157650.00", "215400.00", "0.06300"],
  ["215400.00", "265400.00", "0.11870"],
  ["265400.00", "1077550.00", "0.07350"],
];
const NY_MARRIED_METHOD2: Br[] = [
  ["0.00", "8500.00", "0.03800"],
  ["8500.00", "11700.00", "0.04300"],
  ["11700.00", "13900.00", "0.05050"],
  ["13900.00", "80650.00", "0.05300"],
  ["80650.00", "96800.00", "0.05800"],
  ["96800.00", "107650.00", "0.06470"],
  ["107650.00", "157650.00", "0.06970"],
  ["157650.00", "211550.00", "0.07920"],
  ["211550.00", "323200.00", "0.06300"],
  ["323200.00", "373200.00", "0.14140"],
  ["373200.00", "1077550.00", "0.07350"],
  ["1077550.00", "2155350.00", "0.07650"],
];
const SC_BR: Br[] = [
  ["0.00", "19000.00", "0.01990"],
  ["19000.00", null, "0.05210"],
];
const VA_BR: Br[] = [
  ["0.00", "3000.00", "0.02000"],
  ["3000.00", "5000.00", "0.03000"],
  ["5000.00", "17000.00", "0.05000"],
  ["17000.00", null, "0.05750"],
];

/** Jurisdiction → expected 2027 row (agency values). */
const EXPECTED: Record<string, Expected> = {
  AK: NONE,
  FL: NONE,
  NH: NONE,
  NV: NONE,
  SD: NONE,
  TN: NONE,
  TX: NONE,
  WA: NONE,
  WY: NONE,
  "CA:single": {
    kind: "progressive",
    standardDeduction: "5900.00",
    lowIncomeExemption: "19528.00",
    allowanceCredit: "173.80",
    additionalAllowanceDeduction: "1000.00",
    brackets: CA_SINGLE,
  },
  "CA:married_joint": {
    kind: "progressive",
    standardDeduction: "5900.00",
    standardDeductionAlt: "11800.00",
    altMinAllowances: 2,
    lowIncomeExemption: "19528.00",
    lowIncomeExemptionAlt: "39056.00",
    allowanceCredit: "173.80",
    additionalAllowanceDeduction: "1000.00",
    brackets: CA_MARRIED,
  },
  "CA:head_of_household": {
    kind: "progressive",
    standardDeduction: "11800.00",
    lowIncomeExemption: "39056.00",
    allowanceCredit: "173.80",
    additionalAllowanceDeduction: "1000.00",
    brackets: CA_HOH,
  },
  CO: { kind: "progressive", standardDeduction: "5500.00", brackets: CO_BR },
  "CO:married_joint": { kind: "progressive", standardDeduction: "11000.00", brackets: CO_BR },
  "CO:head_of_household": { kind: "progressive", standardDeduction: "8500.00", brackets: CO_BR },
  IA: {
    kind: "flat",
    flatRate: "0.03800",
    standardDeduction: "13400.00",
    allowanceCredit: "40.00",
  },
  "IA:married_joint": {
    kind: "flat",
    flatRate: "0.03800",
    standardDeduction: "26800.00",
    allowanceCredit: "40.00",
  },
  "IA:head_of_household": {
    kind: "flat",
    flatRate: "0.03800",
    standardDeduction: "20125.00",
    allowanceCredit: "40.00",
  },
  MO: { kind: "progressive", standardDeduction: "16600.00", brackets: MO_BR },
  "MO:married_joint": { kind: "progressive", standardDeduction: "33200.00", brackets: MO_BR },
  "MO:head_of_household": { kind: "progressive", standardDeduction: "24925.00", brackets: MO_BR },
  NE: { kind: "progressive", allowanceDeduction: "2510.00", brackets: NE_SINGLE },
  "NE:married_joint": { kind: "progressive", allowanceDeduction: "2510.00", brackets: NE_MARRIED },
  PA: { kind: "flat", flatRate: "0.03070" },
  SC: {
    kind: "progressive",
    standardDeduction: "3750.00",
    allowanceDeduction: "2250.00",
    brackets: SC_BR,
  },
  VA: {
    kind: "progressive",
    standardDeduction: "9200.00",
    allowanceDeduction: "930.00",
    additionalAllowanceDeduction: "800.00",
    brackets: VA_BR,
  },
};

const FIELDS = [
  "flatRate",
  "standardDeduction",
  "standardDeductionAlt",
  "altMinAllowances",
  "lowIncomeExemption",
  "lowIncomeExemptionAlt",
  "allowanceDeduction",
  "allowanceCredit",
  "additionalAllowanceDeduction",
] as const;

let t: TestContext;

beforeAll(async () => {
  t = await createTestApp();
  await seedDatabase(t.db as unknown as SeedDb);
}, 120_000);

afterAll(async () => t.close());

async function configRow(jurisdiction: string) {
  const rows = await t.db
    .select()
    .from(stateTaxConfigs)
    .where(and(eq(stateTaxConfigs.jurisdiction, jurisdiction), eq(stateTaxConfigs.taxYear, 2027)));
  return rows[0] ?? null;
}

async function bracketRows(jurisdiction: string): Promise<Br[]> {
  const rows = await t.db
    .select()
    .from(stateTaxBrackets)
    .where(and(eq(stateTaxBrackets.jurisdiction, jurisdiction), eq(stateTaxBrackets.taxYear, 2027)))
    .orderBy(asc(stateTaxBrackets.ordinal));
  return rows.map((b) => [b.minAmount, b.maxAmount, b.rate]);
}

/** A seeded row as the engine reads it (same field mapping as runs.ts stateEngineInput). */
async function engineConfig(
  state: string,
  status: "single" | "married_joint" | "head_of_household",
): Promise<StateTaxConfig> {
  const r = await resolveStateTaxConfig(t.db, state, 2027, status);
  if (!r) throw new Error(`no ${state} 2027 config for ${status}`);
  const c = r.config;
  const n = (v: string | null) => (v === null ? undefined : Number(v));
  const cfg: Record<string, unknown> = { state, year: c.taxYear, kind: c.kind };
  for (const [k, v] of [
    ["flatRate", n(c.flatRate)],
    ["standardDeduction", n(c.standardDeduction)],
    ["standardDeductionAlt", n(c.standardDeductionAlt)],
    ["altMinAllowances", c.altMinAllowances ?? undefined],
    ["lowIncomeExemption", n(c.lowIncomeExemption)],
    ["lowIncomeExemptionAlt", n(c.lowIncomeExemptionAlt)],
    ["allowanceDeduction", n(c.allowanceDeduction)],
    ["allowanceCredit", n(c.allowanceCredit)],
    ["additionalAllowanceDeduction", n(c.additionalAllowanceDeduction)],
  ] as const) {
    if (v !== undefined) cfg[k] = v;
  }
  if (r.brackets.length > 0) {
    cfg.brackets = r.brackets.map((b) => ({
      min: Number(b.minAmount),
      max: b.maxAmount === null ? Infinity : Number(b.maxAmount),
      rate: Number(b.rate),
    }));
  }
  return cfg as unknown as StateTaxConfig;
}

async function withhold(
  state: string,
  status: "single" | "married_joint" | "head_of_household",
  annualGross: number,
  periods: number,
  election: { allowances?: number; additionalAllowances?: number } = {},
): Promise<number> {
  return round2(
    computeStateWithholding(annualGross, periods, await engineConfig(state, status), election),
  );
}

describe("(1) seeded 2027 rows hold the agency values", () => {
  it("the 2027 state jurisdictions are exactly the bundled list (IL, MD, OR, NC absent)", async () => {
    const rows = await t.db
      .select({ j: stateTaxConfigs.jurisdiction })
      .from(stateTaxConfigs)
      .where(eq(stateTaxConfigs.taxYear, 2027));
    expect(rows.map((r) => r.j).sort()).toEqual(
      [...Object.keys(EXPECTED), "NY", "NY:married_joint"].sort(),
    );
  });

  it.each(Object.entries(EXPECTED))("%s 2027", async (jurisdiction, exp) => {
    const row = await configRow(jurisdiction);
    expect(row).not.toBeNull();
    const got: Record<string, unknown> = { kind: row!.kind };
    const want: Record<string, unknown> = { kind: exp.kind };
    for (const f of FIELDS) {
      got[f] = row![f];
      want[f] = exp[f] ?? null;
    }
    expect(got).toEqual(want);
    expect(await bracketRows(jurisdiction)).toEqual(exp.brackets ?? []);
  });

  it("NY 2027: Table B / Table C and every Method II line as published", async () => {
    expect(await configRow("NY")).toMatchObject({
      kind: "progressive",
      standardDeduction: "7400.00",
      allowanceDeduction: "1000.00",
    });
    expect(await configRow("NY:married_joint")).toMatchObject({
      kind: "progressive",
      standardDeduction: "7950.00",
      allowanceDeduction: "1000.00",
    });
    const single = await bracketRows("NY");
    const married = await bracketRows("NY:married_joint");
    expect(single.slice(0, NY_SINGLE_METHOD2.length)).toEqual(NY_SINGLE_METHOD2);
    expect(married.slice(0, NY_MARRIED_METHOD2.length)).toEqual(NY_MARRIED_METHOD2);
  });

  it("VA 2027 has no VA:married_joint row (one deduction for every status)", async () => {
    expect(await configRow("VA:married_joint")).toBeNull();
  });

  it("NY has a 2027 deposit schedule; CA has none (2027 DE 44 not published)", async () => {
    const sched = async (code: string) =>
      t.db
        .select({
          frequency: stateDepositSchedules.frequency,
          dueDay: stateDepositSchedules.dueDay,
        })
        .from(stateDepositSchedules)
        .where(
          and(eq(stateDepositSchedules.stateCode, code), eq(stateDepositSchedules.taxYear, 2027)),
        );
    expect(await sched("NY")).toEqual([{ frequency: "quarterly", dueDay: null }]);
    expect(await sched("CA")).toEqual([]);
  });
});

describe("(2) one withholding example per 2027 rate state (engine on the seeded rows)", () => {
  it("CA EDD Example F: married, 4 allowances, $4,750/mo → $3.93 (matches EDD)", async () => {
    // 57,000 > 39,056 (married 2+); − 11,800 = 45,200; 252.032 + 2.2 % × 22,288 = 742.368;
    // − 4 × 173.80 = 47.168 / 12 = 3.9307 → 3.93.
    expect(await withhold("CA", "married_joint", 57_000, 12, { allowances: 4 })).toBe(3.93);
  });

  it("IA Example 4: 'Other', $40 allowances, $5,000/mo → $144.23 (matches IA DOR)", async () => {
    // (60,000 − 13,400) × 3.8 % = 1,770.80 − 40 = 1,730.80 / 12 = 144.2333 → 144.23.
    expect(await withhold("IA", "single", 60_000, 12, { allowances: 1 })).toBe(144.23);
  });

  it("SC DOR example: weekly $1,000, 3 allowances → $29.81 (matches WH-1603F)", async () => {
    // 52,000 − 6,750 − 3,750 = 41,500 → 378.10 + 5.21 % × 22,500 = 1,550.35 / 52 = 29.814 → 29.81.
    expect(await withhold("SC", "single", 52_000, 52, { allowances: 3 })).toBe(29.81);
  });

  it("MO DOR example: $35,000/yr, spouse works ($16,600) → engine $56.52; DOR $57.00", async () => {
    // Engine: 18,400 taxable; exact accumulation 27.84 + 34.80 + 41.76 + 48.72 + 55.68
    // + 62.64 = 271.44, + 4.7 % × 8,656 = 406.832 → 678.272 / 12 = 56.5227 → 56.52.
    // DOR example: rounds each bracket line (28, 35, 42, 49, 56, 63 = 273.00) → 679.83 / 12
    // = 56.65, then rounds the withholding to the nearest whole dollar → $57.00. The engine
    // rounds to cents (documented closest fit in MO-2027 source).
    expect(await withhold("MO", "single", 35_000, 12)).toBe(56.52);
  });

  it("NE: single, 1 allowance, $5,000/mo → engine $159.93; Circular EN monthly Table 4 $159.92", async () => {
    // Engine (annual Table 7): 60,000 − 2,510 = 57,490 → 1,283.234 + 3.93 % × 16,180
    // = 1,919.108 / 12 = 159.926 → 159.93. Table 4 (monthly, rounded bounds):
    // 5,000 − 209.17 = 4,790.83 → 106.95 + 3.93 % × 1,347.83 = 159.92. Gap: 1 cent.
    expect(await withhold("NE", "single", 60_000, 12, { allowances: 1 })).toBe(159.93);
  });

  it("NY NYS-50-T example: single, semimonthly $5,000, 1 exemption → engine $253.88; NYS $253.91", async () => {
    // Engine: 120,000 − 7,400 − 1,000 = 111,600; marginal walk to line 7 = 6,093.02 / 24
    // = 253.876 → 253.88. NYS (per-period Table A and the rounded Column 5 amounts):
    // 165.00 × 7.44 % + 241.63 = 253.91. Gap: 3 cents (Column 5 rounding).
    expect(await withhold("NY", "single", 120_000, 24, { allowances: 1 })).toBe(253.88);
  });

  it("VA example: semimonthly $2,649, 5 exemptions → engine $108.41; VA $108.42", async () => {
    // T = 63,576 − (9,200 + 5 × 930) = 49,726; W = 720 + 5.75 % × 32,726 = 2,601.745
    // / 24 = 108.406 → 108.41. VA rounds W to whole dollars (2,602) → 108.42. Gap: 1 cent.
    expect(await withhold("VA", "single", 63_576, 24, { allowances: 5 })).toBe(108.41);
  });

  it("CO: single (W-4 only), $5,000/mo → $180.33 (DR 1098 gives the same cents)", async () => {
    // 60,000 − 5,500 = 54,500 → 925 + 4.2 % × 29,500 = 2,164.00 / 12 = 180.333 → 180.33.
    // DR 1098 (subtract $25,001): 925 + 4.2 % × 29,499 = 2,163.958 / 12 = 180.33.
    expect(await withhold("CO", "single", 60_000, 12)).toBe(180.33);
  });

  it("PA: $5,000/mo × 3.07 % → $153.50", async () => {
    expect(await withhold("PA", "single", 60_000, 12)).toBe(153.5);
  });

  it("no-income-tax states withhold $0", async () => {
    for (const s of ["AK", "FL", "NH", "NV", "SD", "TN", "TX", "WA", "WY"]) {
      expect(await withhold(s, "single", 60_000, 12, { allowances: 1 })).toBe(0);
    }
  });
});

describe("(3) VA married_joint resolves to the single VA row", () => {
  it("resolveStateTaxConfig('VA', 2027, 'married_joint') → jurisdiction 'VA'", async () => {
    const r = await resolveStateTaxConfig(t.db, "VA", 2027, "married_joint");
    expect(r?.config.jurisdiction).toBe("VA");
    expect(r?.brackets.map((b) => b.jurisdiction)).toEqual(["VA", "VA", "VA", "VA"]);
  });

  it("married_joint, 1 exemption, $5,000/mo → $217.50 (same as single)", async () => {
    // 60,000 − 9,200 − 930 = 49,870 → 720 + 5.75 % × 32,870 = 2,610.025 / 12 = 217.502 → 217.50.
    expect(await withhold("VA", "married_joint", 60_000, 12, { allowances: 1 })).toBe(217.5);
  });
});

describe("(4) coverage and runs in 2027", () => {
  async function addWorker(name: string, state: string): Promise<number> {
    const c = await t.db.select({ id: company.id }).from(company).limit(1);
    const [row] = await t.db
      .insert(employees)
      .values({
        companyId: c[0]!.id,
        employmentType: "w2",
        legalName: name,
        hireDate: "2024-01-01",
        status: "active",
      })
      .returning({ id: employees.id });
    await t.db.insert(compensation).values({
      employeeId: row!.id,
      periodAmount: "5000.00",
      frequency: "monthly",
      effectiveFrom: "2024-01-01",
      effectiveTo: null,
    });
    await t.db.insert(employeeWorkStates).values({
      employeeId: row!.id,
      stateCode: state,
      effectiveFrom: "2024-01-01",
      effectiveTo: null,
    });
    return row!.id;
  }

  it("TX and WA work states are covered in 2027; IL is missing", async () => {
    await addWorker("Synthetic Coverage TX", "TX");
    await addWorker("Synthetic Coverage WA", "WA");
    await addWorker("Synthetic Coverage IL", "IL");
    expect((await resolveStateTaxConfig(t.db, "TX", 2027, "single"))?.config.kind).toBe("none");
    expect((await resolveStateTaxConfig(t.db, "WA", 2027, "single"))?.config.kind).toBe("none");
    expect(await resolveStateTaxConfig(t.db, "IL", 2027, "single")).toBeNull();
    // Order-independent: the other workers in this file work in IA (covered) or IL.
    expect(await taxTableCoverage(t.db, 2027)).toEqual({
      year: 2027,
      federal: true,
      missingStates: ["IL"],
    });
  });

  it("an IA run paid 2027-01-15 withholds IA 2027 ($144.23) from the seeded row", async () => {
    const emp = await createEmployee(t, 500_000, "Synthetic Iowa");
    await insertWorkState(t, emp, "IA", "2024-01-01");
    await t.db.insert(stateWithholdingElections).values({
      employeeId: emp,
      stateCode: "IA",
      filingStatus: "single",
      allowances: 1,
      effectiveFrom: "2026-12-01",
      filedDate: "2026-12-01",
    });
    const { run } = await gen(t, emp, monthPeriod("2027-01", "2027-01-15"));
    const s = snap(await runRow(t, run.id));
    expect({
      state: (await entriesOf(t, run.id)).state_withholding,
      stateTaxYear: s.inputs.state?.taxYear,
    }).toEqual({ state: 14_423, stateTaxYear: 2027 });
  });

  it("an IL run paid 2027-01-15 is refused: no_state_tax_config naming IL and 2027", async () => {
    const emp = await createEmployee(t, 500_000, "Synthetic Illinois");
    await insertWorkState(t, emp, "IL", "2024-01-01");
    const res = await settle(gen(t, emp, monthPeriod("2027-01", "2027-01-15")));
    expect({
      ok: res.ok,
      code: res.ok ? null : res.code,
      namesIl: res.ok ? false : res.message.includes("IL"),
      names2027: res.ok ? false : res.message.includes("2027"),
    }).toEqual({ ok: false, code: "no_state_tax_config", namesIl: true, names2027: true });
  });
});
