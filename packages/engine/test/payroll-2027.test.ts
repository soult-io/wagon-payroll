import { describe, test, expect } from "vitest";

import { calculatePayroll, TAX_CONFIG, TAX_CONFIG_2025, TAX_CONFIG_2027 } from "../src/payroll.js";
import type { PayrollInput } from "../src/payroll.js";

// PAY-183: 2027 federal tables. Every expected value below was computed BY HAND
// (and cross-checked with a standalone decimal script that does not import this
// package) from the published sources, never by running the engine:
//   - Rev. Proc. 2026-35 §3.01 Table 3 (unmarried individuals) brackets and
//     §3.15(1) standard deduction $16,600 (single).
//   - SSA "Cost-of-Living Increase and Other Determinations for 2027"
//     (Federal Register doc 2026-21796): OASDI contribution and benefit base
//     $192,300 for remuneration paid in 2027.
//   - Statutory, unchanged: SS 6.2% each side, Medicare 1.45% each side,
//     Additional Medicare 0.9% over $200,000 (employee only), FUTA 6.0% less a
//     5.4% SUTA credit = 0.6% on the first $7,000.
// Method: Pub 15-T annual percentage method, 2020+ W-4, Step 2 unchecked, no
// adjustments — annualize, subtract the standard deduction, apply Table 3,
// de-annualize, round to cents.

function input(over: Partial<PayrollInput> & { monthlySalary: number }): PayrollInput {
  return { priorYtdGross: 0, taxConfig: TAX_CONFIG_2027, federalExempt: false, ...over };
}

describe("TAX_CONFIG_2027 — published values (Rev. Proc. 2026-35, SSA 2027 notice)", () => {
  test("exported and keyed to 2027", () => {
    expect(TAX_CONFIG_2027).toBeDefined();
    expect(TAX_CONFIG_2027.year).toBe(2027);
  });

  test("every field holds the exact published value", () => {
    expect(TAX_CONFIG_2027).toEqual({
      year: 2027,
      standardDeduction: 16_600,
      federalBrackets: [
        { min: 0, max: 12_800, rate: 0.1 },
        { min: 12_800, max: 52_025, rate: 0.12 },
        { min: 52_025, max: 109_125, rate: 0.22 },
        { min: 109_125, max: 208_325, rate: 0.24 },
        { min: 208_325, max: 264_550, rate: 0.32 },
        { min: 264_550, max: 661_375, rate: 0.35 },
        { min: 661_375, max: Infinity, rate: 0.37 },
      ],
      socialSecurityRate: 0.062,
      socialSecurityWageCap: 192_300,
      medicareRate: 0.0145,
      medicareAdditionalRate: 0.009,
      medicareAdditionalThreshold: 200_000,
      stateWithholdingRate: 0,
      employerSocialSecurityRate: 0.062,
      employerMedicareRate: 0.0145,
      futaRate: 0.006,
      futaWageCap: 7_000,
      sutaCreditRate: 0.054,
    });
  });

  test("brackets reproduce Table 3's published base-tax column", () => {
    // Table 3: "$1,280.00 plus 12%…", "$5,987.00 plus 22%…", … "$199,237.75 plus 37%…".
    // Tax at each bracket floor (cents, integer math) must equal the published base.
    const published = [0, 128_000, 598_700, 1_854_900, 4_235_700, 6_034_900, 19_923_775];
    let cents = 0;
    TAX_CONFIG_2027.federalBrackets.forEach((b, i) => {
      expect(cents).toBe(published[i]);
      if (b.max !== Infinity) cents += Math.round((b.max - b.min) * b.rate * 100);
    });
  });

  test("2025 and 2026 constants are unchanged", () => {
    expect(TAX_CONFIG.year).toBe(2026);
    expect(TAX_CONFIG.standardDeduction).toBe(16_100);
    expect(TAX_CONFIG.socialSecurityWageCap).toBe(184_500);
    expect(TAX_CONFIG.federalBrackets[0]).toEqual({ min: 0, max: 12_400, rate: 0.1 });
    expect(TAX_CONFIG_2025.year).toBe(2025);
    expect(TAX_CONFIG_2025.socialSecurityWageCap).toBe(176_100);
  });
});

describe("2027 withholding — worked examples", () => {
  test("E1 (SME): single, $4,000/mo, no W-4 adjustments → $292.67", () => {
    // 4,000 × 12 = 48,000 − 16,600 = 31,400
    // 1,280 + 0.12 × (31,400 − 12,800 = 18,600) = 1,280 + 2,232 = 3,512.00 / 12 = 292.666… → 292.67
    const r = calculatePayroll(input({ monthlySalary: 4_000 }));
    expect(r.federalWithholding).toBe(292.67);
    expect(r.socialSecurity).toBe(248); // 4,000 × 6.2%
    expect(r.medicare).toBe(58); // 4,000 × 1.45%
    expect(r.employerSocialSecurity).toBe(248);
    expect(r.employerMedicare).toBe(58);
    expect(r.employerFUTA).toBe(24); // 4,000 × 0.6%
    expect(r.netPay).toBe(3_401.33); // 4,000 − 292.67 − 248 − 58
  });

  test("E2: 22% band, $8,000/mo → $1,000.79", () => {
    // 96,000 − 16,600 = 79,400
    // 5,987 + 0.22 × (79,400 − 52,025 = 27,375) = 5,987 + 6,022.50 = 12,009.50 / 12 = 1,000.7916… → 1,000.79
    const r = calculatePayroll(input({ monthlySalary: 8_000 }));
    expect(r.federalWithholding).toBe(1_000.79);
    expect(r.socialSecurity).toBe(496);
    expect(r.medicare).toBe(116);
    expect(r.employerFUTA).toBe(42); // first $7,000 × 0.6%
  });

  test("E3: biweekly $2,500 → $213.54", () => {
    // 2,500 × 26 = 65,000 − 16,600 = 48,400
    // 1,280 + 0.12 × (48,400 − 12,800 = 35,600) = 1,280 + 4,272 = 5,552.00 / 26 = 213.538… → 213.54
    const r = calculatePayroll(input({ monthlySalary: 2_500, periodsPerYear: 26 }));
    expect(r.federalWithholding).toBe(213.54);
    expect(r.socialSecurity).toBe(155);
    expect(r.medicare).toBe(36.25);
    expect(r.employerFUTA).toBe(15);
  });

  test("E8: bracket edge — taxable exactly $12,800 → $106.67", () => {
    // 2,450 × 12 = 29,400 − 16,600 = 12,800 → 10% = 1,280.00 / 12 = 106.666… → 106.67
    // (2026 tables give 112.33 — proves the 2027 table is used)
    expect(calculatePayroll(input({ monthlySalary: 2_450 })).federalWithholding).toBe(106.67);
  });

  test("E9: top bracket, $60,000/mo → $17,898.92", () => {
    // 720,000 − 16,600 = 703,400
    // 199,237.75 + 0.37 × (703,400 − 661,375 = 42,025) = 199,237.75 + 15,549.25 = 214,787.00 / 12 = 17,898.9166… → 17,898.92
    expect(calculatePayroll(input({ monthlySalary: 60_000 })).federalWithholding).toBe(17_898.92);
  });

  test("E11/E12: below the standard deduction and zero wage withhold no income tax", () => {
    // 1,000 × 12 = 12,000 < 16,600 → 0
    expect(calculatePayroll(input({ monthlySalary: 1_000 })).federalWithholding).toBe(0);
    const z = calculatePayroll(input({ monthlySalary: 0 }));
    expect([z.federalWithholding, z.socialSecurity, z.medicare, z.employerFUTA]).toEqual([
      0, 0, 0, 0,
    ]);
  });
});

describe("2027 wage bases — SS $192,300 cap, Additional Medicare $200,000, FUTA $7,000", () => {
  // All $20,000/mo: 240,000 − 16,600 = 223,400 → 42,357 + 0.32 × (223,400 − 208,325 = 15,075)
  // = 42,357 + 4,824 = 47,181.00 / 12 = 3,931.75 federal income tax.
  test("E4: SS cap crossed mid-year (prior YTD $180,000); YTD lands exactly on $200,000", () => {
    const r = calculatePayroll(input({ monthlySalary: 20_000, priorYtdGross: 180_000 }));
    // SS base = min(20,000, 192,300 − 180,000) = 12,300 × 6.2% = 762.60 (2026 cap would give 279.00)
    expect(r.socialSecurity).toBe(762.6);
    expect(r.employerSocialSecurity).toBe(762.6);
    // YTD = 200,000 — not OVER the threshold → no Additional Medicare: 20,000 × 1.45% = 290.00
    expect(r.medicare).toBe(290);
    expect(r.federalWithholding).toBe(3_931.75);
    expect(r.employerFUTA).toBe(0);
  });

  test("E5: Additional Medicare starts above $200,000 (prior YTD $190,000)", () => {
    const r = calculatePayroll(input({ monthlySalary: 20_000, priorYtdGross: 190_000 }));
    // SS base = 192,300 − 190,000 = 2,300 × 6.2% = 142.60
    expect(r.socialSecurity).toBe(142.6);
    // Medicare = 290.00 + 0.9% × (210,000 − 200,000 = 10,000) = 290 + 90 = 380.00
    expect(r.medicare).toBe(380);
    // employer side has no Additional Medicare
    expect(r.employerMedicare).toBe(290);
  });

  test("E6: prior YTD at the 2026 cap ($184,500) still owes 2027 SS", () => {
    const r = calculatePayroll(input({ monthlySalary: 20_000, priorYtdGross: 184_500 }));
    // SS base = 192,300 − 184,500 = 7,800 × 6.2% = 483.60
    expect(r.socialSecurity).toBe(483.6);
    // Medicare = 290 + 0.9% × (204,500 − 200,000 = 4,500) = 290 + 40.50 = 330.50
    expect(r.medicare).toBe(330.5);
  });

  test("E7: prior YTD at the 2027 cap ($192,300) owes no more SS", () => {
    const r = calculatePayroll(input({ monthlySalary: 20_000, priorYtdGross: 192_300 }));
    expect(r.socialSecurity).toBe(0);
    expect(r.employerSocialSecurity).toBe(0);
    // Medicare = 290 + 0.9% × (212,300 − 200,000 = 12,300) = 290 + 110.70 = 400.70
    expect(r.medicare).toBe(400.7);
  });

  test("E10: FUTA base crossed (prior YTD $4,000) → $18.00", () => {
    // min(4,000, 7,000 − 4,000 = 3,000) × 0.6% = 18.00
    expect(
      calculatePayroll(input({ monthlySalary: 4_000, priorYtdGross: 4_000 })).employerFUTA,
    ).toBe(18);
  });
});
