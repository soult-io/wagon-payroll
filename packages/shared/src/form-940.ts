/**
 * PAY-287: the money lines of Form 940 as they go on the return, derived from
 * the stored annual FUTA worksheet. The filled PDF (@payroll/documents) and
 * the filing page both read them here, so they cannot disagree.
 *
 * The stored worksheet's line8FutaTax is line 7 × the NET rate, i.e. the
 * total tax. The form defines line 8 as line 7 × 0.006 and puts the rest of
 * the tax on line 9 or 10:
 *   - full 5.4% state credit → neither line;
 *   - no state credit        → line 9 = line 7 × 0.054;
 *   - partial credit         → line 10 = line 12 − line 8.
 * A line with the value zero is left blank (Instructions for Form 940, 2026,
 * p. 7). Line 4 is not tracked; line 13 is line 12 − balance due because the
 * app records no FUTA deposits.
 */

import { formatCents, parseCents } from "./money.js";

/** The stored worksheet figures the form lines derive from. */
export interface Form940Figures {
  line3TotalPayments: string;
  line7FutaTaxableWages: string;
  line12TotalFutaTax: string;
  balanceDue: string;
  /** Absent on worksheets saved before v1.11 (computed at the full credit). */
  sutaCreditRate?: string;
}

/** Form 940 money lines: "1234.56", or null when the line stays blank. */
export interface Form940Lines {
  line3: string | null;
  line5: string | null;
  line6: string | null;
  line7: string | null;
  line8: string | null;
  line9: string | null;
  line10: string | null;
  line12: string | null;
  line13: string | null;
  line14: string | null;
}

const FULL_SUTA_CREDIT = 0.054;
const NET_FUTA_RATE = 0.006;

/**
 * Tax in cents on `wagesCents` at `rate`. Same multiplication order as the
 * engine's round2(wages * rate), so line 8 agrees with the worksheet's
 * line 12 to the cent, half-cent ties included.
 */
function taxCents(wagesCents: number, rate: number): number {
  const tax = (wagesCents / 100) * rate;
  return Math.round(tax * 100);
}

const lineOrBlank = (cents: number): string | null => (cents === 0 ? null : formatCents(cents));

export function form940Lines(w: Form940Figures): Form940Lines {
  const line3 = parseCents(w.line3TotalPayments);
  const line7 = parseCents(w.line7FutaTaxableWages);
  const line12 = parseCents(w.line12TotalFutaTax);
  const line14 = parseCents(w.balanceDue);
  const line5 = line3 - line7;
  const line8 = taxCents(line7, NET_FUTA_RATE);

  const credit = w.sutaCreditRate === undefined ? FULL_SUTA_CREDIT : Number(w.sutaCreditRate);
  const noCredit = credit === 0;
  const partialCredit = !noCredit && Math.abs(credit - FULL_SUTA_CREDIT) > 1e-9;

  return {
    line3: lineOrBlank(line3),
    line5: lineOrBlank(line5),
    line6: lineOrBlank(line5), // line 4 + line 5
    line7: lineOrBlank(line7),
    line8: lineOrBlank(line8),
    line9: noCredit ? lineOrBlank(taxCents(line7, FULL_SUTA_CREDIT)) : null,
    line10: partialCredit ? lineOrBlank(line12 - line8) : null,
    line12: lineOrBlank(line12),
    line13: lineOrBlank(line12 - line14),
    line14: lineOrBlank(line14),
  };
}
