/**
 * Quarterly Form 941 filings (PAY-10) — computed worksheet, filing-status
 * tracking, due-date reminders, and per-filing adjustment/notice records.
 * Record-only (D2): the app computes and tracks; the admin files by mail
 * (Letterstream) or e-file and marks the filing here.
 *
 * Determinism: every figure on the worksheet derives from frozen issued-run
 * entry snapshots (pay dates in the quarter), deposited tax_deposits rows,
 * and the pay year's federal tax_config row (the SS wage base for line 5a;
 * the same row the runs were computed with). A missing row means the
 * worksheet is not refreshed. The worksheet JSON + SHA-256 hash make the figures
 * provably frozen; recomputation with the same inputs reproduces the same
 * hash. Once a filing is marked filed, the worksheet is never rewritten.
 *
 * Line 7 (fractions of cents, D4): per-paycheck rounding means the form's
 * tax lines 5a/5c (column 1 wages × combined rate) can differ from the exact entry sums by a
 * cent or two. The default line 7 is that computed delta so line 12 equals
 * the true liability to the cent; the value is admin-editable while unfiled.
 *
 * All business logic lives here and is integration-tested WITHOUT pg-boss
 * (which needs a real Postgres) — payroll/scheduler.ts only wires the queue.
 */

import { and, asc, desc, eq, ne, sql } from "drizzle-orm";
import {
  appSettings,
  auditEvents,
  emailOutbox,
  employees,
  payrollEntries,
  payrollRuns,
  taxAdjustments,
  taxConfig,
  taxDeposits,
  taxFilings,
} from "@payroll/db";
import { round2 } from "@payroll/engine/money";
import { EVENT_TYPE, taxFilingDue as tplTaxFilingDue } from "@payroll/notifications";
import type { SentAnswers } from "@payroll/shared";
import {
  type EmployerAsFiled,
  employerInForceOn,
  type EmployerSinceFiled,
  employerSinceFiled,
} from "../company/w2-employer.js";
import type { AppConfig } from "../config.js";
import type { Db } from "../db.js";
import { templateContext } from "../notify/outbox.js";
import { localDate } from "../payroll/run-dates.js";
import { adminUserIds } from "../notify/admins.js";
import { computeDepositAmount, periodStartFor } from "../deposits/service.js";
import {
  assertFederalTaxConfig,
  blockCodes,
  compute940Worksheet,
  federalConfigRow,
  MissingTaxConfigError,
  type ReadableW2Figures,
  refreshAnnualWorksheet,
  W2BlockedError,
  w3WithFigures,
  yearW2BlockCodes,
} from "./annual.js";
import { closingFilings } from "./closing-filings.js";
import { AnnualFiguresDefectError, applyRate, parseRate5, sumCents } from "./w2-boxes.js";
import { freezeFiledFigures } from "./w2-filed.js";
import {
  FilingAnswersError,
  fittingAnswers,
  statesLeftBlank,
  statesToAsk,
} from "./w2-filed-answers.js";
import {
  type EinAsFiledNotice,
  type IdentityCounts,
  identitiesAsFiled,
  identityCounts,
} from "./w2-filed-identity.js";
import { FrozenFiguresRaceError } from "./w2-furnish-core.js";
import {
  addDays,
  DATE_RE,
  filingDueDate,
  type Deps,
  FILING_CLOSE_LOCK,
  FilingServiceError,
  MONEY_RE,
  sumCategory,
  type TaxAdjustmentRow,
  type TaxFilingRow,
  toMoney,
  todayIso,
  worksheetHash,
} from "./shared.js";

// Re-exported: existing tests + routes import these from service.js.
export {
  DATE_RE,
  filingDueDate,
  FilingServiceError,
  MONEY_RE,
  type TaxAdjustmentRow,
  type TaxFilingRow,
  worksheetHash,
} from "./shared.js";

/** D1 (filings): default reminder offsets — 2 weeks, 1 week, due day. */
export const DEFAULT_FILING_REMINDER_OFFSETS: readonly number[] = [14, 7, 0];
export const FILING_REMINDER_OFFSETS_SETTING_KEY = "tax_filing_reminder_offsets";
export const FILING_REMINDER_OFFSET_MAX = 30;
export const FILING_REMINDER_OFFSET_MAX_ENTRIES = 10;

// Form 941 line 5a / 5c column 2 rates (12.4% / 2.9%) as per-mille integers,
// so column 2 is computed in integer cents.
const SS_COMBINED_PER_MILLE = 124;
const MEDICARE_COMBINED_PER_MILLE = 29;
/** Line 12 under this → the line-16 de minimis box (no monthly breakdown owed). */
const DE_MINIMIS_THRESHOLD = 2500;

// ---------------------------------------------------------------------------
// Quarter math (pure)
// ---------------------------------------------------------------------------

/** [year, month] pairs for a quarter (month is 1-based). */
export function quarterMonths(year: number, quarter: number): [number, number][] {
  const first = (quarter - 1) * 3 + 1;
  return [
    [year, first],
    [year, first + 1],
    [year, first + 2],
  ];
}

/** Last day of the quarter ("2026-03-31"). */
export function quarterEnd(year: number, quarter: number): string {
  const d = new Date(Date.UTC(year, quarter * 3, 0)); // day 0 of the following month
  return d.toISOString().slice(0, 10);
}

/** "Q1 2026" — display label for a filing period. */
export function filingPeriodLabel(year: number, quarter: number): string {
  return quarter === 0 ? String(year) : `Q${quarter} ${year}`;
}

export function formLabel(formType: string): string {
  return formType === "941" ? "Form 941" : formType === "940" ? "Form 940" : "Forms W-2/W-3";
}

// ---------------------------------------------------------------------------
// The 941 worksheet — deterministic line-by-line computation
// ---------------------------------------------------------------------------

/**
 * The frozen worksheet shape. Fixed key order + no timestamps → the SHA-256
 * of JSON.stringify(worksheet) is stable across recomputation with the same
 * inputs (the spec's snapshot-hash stability rule).
 */
export interface Worksheet941 {
  form: "941";
  year: number;
  quarter: number;
  /**
   * Employees paid for the pay period including the 12th of the quarter's
   * last month (Mar/Jun/Sep/Dec 12) — i941 line 1, PAY-254.
   */
  line1Employees: number;
  line2Wages: string;
  line3FederalWithheld: string;
  line5aTaxableSsWages: string;
  line5aTax: string;
  line5cTaxableMedicareWages: string;
  line5cTax: string;
  /** Line 5d column 1: Medicare wages paid over the $200,000 threshold (PAY-98). */
  line5dAdditionalMedicareWages: string;
  /** Line 5d column 2: column 1 × 0.9%, the employee-only tax required to be withheld. */
  line5dAdditionalMedicare: string;
  line5eTotal: string;
  line6TotalTaxes: string;
  line7FractionsOfCents: string;
  /**
   * The computed rounding delta (what line 7 would be without an admin
   * override). Stored alongside the effective value so refreshWorksheet can
   * tell "admin overrode line 7" apart from "still tracking the default".
   */
  line7Computed: string;
  line10TotalAfterAdjustments: string;
  line11ResearchCredit: string;
  line12TotalAfterCredits: string;
  /** Deposits for the quarter + adjustment payments linked to the filing. */
  line13Deposits: string;
  line14BalanceDue: string;
  line15Overpayment: string;
  line16: { month1: string; month2: string; month3: string; deMinimis: boolean };
}

/** Gross pay per employee (integer cents) over issued runs paid in [from, to). */
async function grossCentsByEmployee(
  db: Db,
  fromInclusive: string,
  toExclusive: string,
): Promise<Map<number, number>> {
  const rows = await db
    .select({
      employeeId: payrollRuns.employeeId,
      total: sql<string>`coalesce(sum(${payrollEntries.amount}), 0)::numeric(14,2)::text`,
    })
    .from(payrollEntries)
    .innerJoin(payrollRuns, eq(payrollEntries.runId, payrollRuns.id))
    .where(
      and(
        eq(payrollRuns.status, "issued"),
        eq(payrollEntries.category, "gross_pay"),
        sql`${payrollRuns.payDate} >= ${fromInclusive}`,
        sql`${payrollRuns.payDate} < ${toExclusive}`,
      ),
    )
    .groupBy(payrollRuns.employeeId);
  return new Map(rows.map((r) => [r.employeeId, sumCents(r.total)]));
}

/**
 * Lines 5a/5c/5d column 1 in integer cents. Medicare wages = quarter gross.
 * SS wages = per employee, quarter gross limited to what remains of the
 * year's wage base after issued runs paid earlier in the calendar year.
 * Additional Medicare wages (line 5d, i941 03/2026; Pub 15 §9) = per
 * employee, the part of the quarter's Medicare wages that takes calendar-
 * year-to-date pay over the year's threshold (wages at exactly the
 * threshold are not "in excess").
 */
async function quarterFicaWagesCents(
  db: Db,
  year: number,
  firstDay: string,
  lastDay: string,
): Promise<{ ssWagesCents: number; medWagesCents: number; addlMedWagesCents: number }> {
  const quarterGross = await grossCentsByEmployee(db, firstDay, addDays(lastDay, 1));
  if (quarterGross.size === 0) return { ssWagesCents: 0, medWagesCents: 0, addlMedWagesCents: 0 };
  const config = await federalConfigRow(db, year);
  const capCents = sumCents(config.socialSecurityWageCap);
  const thresholdCents = sumCents(config.medicareAdditionalThreshold);
  const priorGross = await grossCentsByEmployee(db, `${year}-01-01`, firstDay);
  let ssWagesCents = 0;
  let medWagesCents = 0;
  let addlMedWagesCents = 0;
  for (const [emp, gross] of quarterGross) {
    const prior = priorGross.get(emp) ?? 0;
    medWagesCents += gross;
    ssWagesCents += Math.min(gross, Math.max(0, capCents - prior));
    addlMedWagesCents +=
      Math.max(0, prior + gross - thresholdCents) - Math.max(0, prior - thresholdCents);
  }
  return { ssWagesCents, medWagesCents, addlMedWagesCents };
}

/**
 * Refresh an unfiled 941's worksheet; false (and a fixed-message warning)
 * when the year's figures cannot be computed, so sync never stops on one
 * bad year (same rule as the W-3 path).
 */
async function refreshWorksheetOrSkip(db: Db, row: TaxFilingRow): Promise<boolean> {
  try {
    return await refreshWorksheet(db, row);
  } catch (err) {
    if (err instanceof MissingTaxConfigError || err instanceof AnnualFiguresDefectError) {
      console.warn(`[filings] 941 worksheet not refreshed: ${err.message}`);
      return false;
    }
    throw err;
  }
}

/**
 * Form 941 line 1 (i941 03/2026, PAY-254): W-2 employees on payroll for the
 * pay period including the 12th of the quarter's last month. Runs are picked
 * by pay period, not pay date — a period covering Jun 12 that is paid in July
 * still counts on Q2. Employees in nonpay status for that period (covering
 * gross pay summing to 0 or less) are not counted.
 */
async function line1EmployeeCount(db: Db, year: number, quarter: number): Promise<number> {
  const keyDay = `${year}-${String(quarter * 3).padStart(2, "0")}-12`; // Mar/Jun/Sep/Dec 12
  const rows = await db
    .select({ employeeId: payrollRuns.employeeId })
    .from(payrollRuns)
    .innerJoin(employees, eq(payrollRuns.employeeId, employees.id))
    .innerJoin(
      payrollEntries,
      and(eq(payrollEntries.runId, payrollRuns.id), eq(payrollEntries.category, "gross_pay")),
    )
    .where(
      and(
        eq(payrollRuns.status, "issued"),
        eq(employees.employmentType, "w2"),
        sql`${payrollRuns.periodStart} <= ${keyDay}`,
        sql`${payrollRuns.periodEnd} >= ${keyDay}`,
      ),
    )
    .groupBy(payrollRuns.employeeId)
    .having(sql`sum(${payrollEntries.amount}) > 0`);
  return rows.length;
}

/**
 * Compute the quarterly 941 worksheet from issued-run entry snapshots with
 * pay dates in the quarter (line 1 uses the pay-period basis instead; see
 * line1EmployeeCount). fractionsOfCents defaults to the computed delta
 * (D4); pass an override to re-render the totals chain with an admin-set
 * value (the override lives on the tax_filings row).
 */
export async function computeWorksheet(
  db: Db,
  year: number,
  quarter: number,
  opts: { filingId?: number; fractionsOfCents?: string } = {},
): Promise<Worksheet941> {
  const months = quarterMonths(year, quarter);
  const firstDay = periodStartFor(...months[0]!);
  const lastDay = quarterEnd(year, quarter);

  const runs = await db
    .select({ id: payrollRuns.id })
    .from(payrollRuns)
    .where(
      and(
        eq(payrollRuns.status, "issued"),
        sql`${payrollRuns.payDate} >= ${firstDay}`,
        sql`${payrollRuns.payDate} <= ${lastDay}`,
      ),
    );
  const runIds = runs.map((r) => r.id);

  const line1 = await line1EmployeeCount(db, year, quarter);

  const [gross, fed, ssEE, ssER, medEE, medER] = await Promise.all([
    sumCategory(db, runIds, "gross_pay"),
    sumCategory(db, runIds, "federal_withholding"),
    sumCategory(db, runIds, "social_security"),
    sumCategory(db, runIds, "employer_social_security"),
    sumCategory(db, runIds, "medicare"),
    sumCategory(db, runIds, "employer_medicare"),
  ]);

  // Lines 5a/5c/5d — column 1 is the taxable wages actually paid (2026 Form
  // 941 instructions, lines 5a-5d): Medicare wages = gross, uncapped; SS
  // wages = gross capped per employee at the year's wage base by year-to-date
  // pay; Additional Medicare wages = the part over the year's threshold.
  // Column 2 = column 1 × the combined rate (5d: 0.9%, employee only). Per-
  // paycheck rounding of the tax withheld vs that product lands in line 7
  // (fractions of cents), never in the wages.
  const ssTotal = round2(ssEE + ssER);
  const medTotal = round2(medEE + medER);
  const { ssWagesCents, medWagesCents, addlMedWagesCents } = await quarterFicaWagesCents(
    db,
    year,
    firstDay,
    lastDay,
  );
  const ssWages = ssWagesCents / 100;
  const medWages = medWagesCents / 100;
  const line5aTax = Math.round((ssWagesCents * SS_COMBINED_PER_MILLE) / 1000) / 100;
  const line5cTax = Math.round((medWagesCents * MEDICARE_COMBINED_PER_MILLE) / 1000) / 100;
  // No Additional Medicare wages → no config read (a quarter with no runs
  // must not fail on a missing tax_config row).
  const line5d =
    addlMedWagesCents === 0
      ? 0
      : applyRate(
          addlMedWagesCents,
          parseRate5((await federalConfigRow(db, year)).medicareAdditionalRate),
        ) / 100;
  const line5e = round2(line5aTax + line5cTax + line5d);
  const line6 = round2(fed + line5e);

  // D4: default line 7 reconciles line 6 to the exact entry-derived
  // liability (fed + ss + med) to the cent; admin-editable while unfiled.
  const computedFractions = round2(fed + ssTotal + medTotal - line6);
  const line7 =
    opts.fractionsOfCents !== undefined ? Number(opts.fractionsOfCents) : computedFractions;

  const line10 = round2(line6 + line7); // lines 8/9 (other adjustments) = 0
  const line11 = 0; // R&D credit (no Form 8974)
  const line12 = round2(line10 - line11);

  // Line 13 — deposits for the quarter's months + adjustment payments.
  const depositRows = await db
    .select()
    .from(taxDeposits)
    .where(
      and(
        eq(taxDeposits.jurisdiction, "federal"),
        eq(taxDeposits.status, "deposited"),
        sql`${taxDeposits.periodStart} >= ${firstDay}`,
        sql`${taxDeposits.periodStart} <= ${lastDay}`,
      ),
    );
  let line13Total = depositRows.reduce((acc, d) => acc + Number(d.amount), 0);
  if (opts.filingId !== undefined) {
    const adjs = await db
      .select()
      .from(taxAdjustments)
      .where(eq(taxAdjustments.filingId, opts.filingId));
    line13Total += adjs.reduce((acc, a) => acc + Number(a.amountPaid), 0);
  }
  const line13 = round2(line13Total);

  const diff = round2(line12 - line13);
  const line14 = diff > 0 ? diff : 0;
  const line15 = diff < 0 ? -diff : 0;

  // Line 16 — monthly liability breakdown (same figures as the deposit
  // computation — liability by pay month, NOT deposits made).
  const [m1 = "0.00", m2 = "0.00", m3 = "0.00"] = await Promise.all(
    months.map(([y, m]) => computeDepositAmount(db, y, m)),
  );
  const line16 = {
    month1: m1,
    month2: m2,
    month3: m3,
    deMinimis: line12 < DE_MINIMIS_THRESHOLD,
  };

  return {
    form: "941",
    year,
    quarter,
    line1Employees: line1,
    line2Wages: toMoney(gross),
    line3FederalWithheld: toMoney(fed),
    line5aTaxableSsWages: toMoney(ssWages),
    line5aTax: toMoney(line5aTax),
    line5cTaxableMedicareWages: toMoney(medWages),
    line5cTax: toMoney(line5cTax),
    line5dAdditionalMedicareWages: toMoney(addlMedWagesCents / 100),
    line5dAdditionalMedicare: toMoney(line5d),
    line5eTotal: toMoney(line5e),
    line6TotalTaxes: toMoney(line6),
    line7FractionsOfCents: toMoney(line7),
    line7Computed: toMoney(computedFractions),
    line10TotalAfterAdjustments: toMoney(line10),
    line11ResearchCredit: toMoney(line11),
    line12TotalAfterCredits: toMoney(line12),
    line13Deposits: toMoney(line13),
    line14BalanceDue: toMoney(line14),
    line15Overpayment: toMoney(line15),
    line16,
  };
}

// ---------------------------------------------------------------------------
// Reminder-offsets setting (D1 — admin-editable, app_settings key/value row)
// ---------------------------------------------------------------------------

function isValidOffsets(value: unknown): value is number[] {
  return (
    Array.isArray(value) &&
    value.length >= 1 &&
    value.length <= FILING_REMINDER_OFFSET_MAX_ENTRIES &&
    value.every((n) => Number.isInteger(n) && n >= 0 && n <= FILING_REMINDER_OFFSET_MAX)
  );
}

/** Stored offsets, or the default [14, 7, 0] when no row exists yet. */
export async function getFilingReminderOffsets(db: Db): Promise<number[]> {
  const rows = await db
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(eq(appSettings.key, FILING_REMINDER_OFFSETS_SETTING_KEY))
    .limit(1);
  const value = rows[0]?.value;
  return isValidOffsets(value)
    ? [...value].sort((a, b) => b - a)
    : [...DEFAULT_FILING_REMINDER_OFFSETS];
}

/** Persist a new reminder schedule (audit-logged like every admin mutation). */
export async function setFilingReminderOffsets(
  deps: Deps,
  offsets: number[],
  actorId: string,
): Promise<number[]> {
  const { db } = deps;
  if (!isValidOffsets(offsets)) {
    throw new FilingServiceError(
      "invalid_input",
      `offsets must be 1-${FILING_REMINDER_OFFSET_MAX_ENTRIES} integers between 0 and ${FILING_REMINDER_OFFSET_MAX}`,
    );
  }
  const normalized = [...new Set(offsets)].sort((a, b) => b - a);
  const before = await getFilingReminderOffsets(db);
  await db.transaction(async (tx) => {
    await tx
      .insert(appSettings)
      .values({
        key: FILING_REMINDER_OFFSETS_SETTING_KEY,
        value: normalized,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [appSettings.key],
        set: { value: normalized, updatedAt: new Date() },
      });
    await tx.insert(auditEvents).values({
      actorId,
      action: "settings.tax_filing_reminders",
      entity: "app_settings",
      entityId: FILING_REMINDER_OFFSETS_SETTING_KEY,
      before: { offsets: before },
      after: { offsets: normalized },
    });
  });
  return normalized;
}

// ---------------------------------------------------------------------------
// Filing sync (daily tick) — create ready rows for ended quarters + refresh
// ---------------------------------------------------------------------------

export interface FilingSyncResult {
  created: number;
  refreshed: number;
}

interface FreshWorksheet {
  worksheet: unknown;
  hash: string;
  /** 941 only: the fractions_of_cents value to persist alongside. */
  fractionsOfCents?: string;
  /** W-2/W-3 only (PAY-236): the per-employee figures the worksheet adds up. */
  w2Figures?: ReadableW2Figures[];
}

/**
 * Compute the worksheet as it would look if recomputed NOW from frozen
 * issued-run entries + current config — read-only (no writes). Shared by the
 * unfiled-row refresh and the PAY-25 filed-row correction path. 941 line 7
 * stays admin-controlled: if the row's fractions_of_cents differs from the
 * last computed default, a human set it — preserve it.
 */
async function computeFreshWorksheet(db: Db, filing: TaxFilingRow): Promise<FreshWorksheet> {
  // PAY-11: annual forms (940 / W-2-W-3) compute through their own module.
  if (filing.formType === "940") {
    const worksheet = await compute940Worksheet(db, filing.year);
    return { worksheet, hash: worksheetHash(worksheet) };
  }
  if (filing.formType === "w2_w3") {
    const { worksheet, figures } = await w3WithFigures(db, filing.year);
    return { worksheet, hash: worksheetHash(worksheet), w2Figures: figures };
  }
  const base = await computeWorksheet(db, filing.year, filing.quarter, { filingId: filing.id });
  const previous = filing.worksheet as Worksheet941 | null;
  const adminOverride = previous !== null && filing.fractionsOfCents !== previous.line7Computed;
  const fractions = adminOverride ? filing.fractionsOfCents : base.line7FractionsOfCents;
  const worksheet =
    fractions === base.line7FractionsOfCents
      ? base
      : await computeWorksheet(db, filing.year, filing.quarter, {
          filingId: filing.id,
          fractionsOfCents: fractions,
        });
  return { worksheet, hash: worksheetHash(worksheet), fractionsOfCents: fractions };
}

/**
 * Recompute and persist the worksheet for an UNFILED filing. Line 7 stays
 * admin-controlled: if the row's fractions_of_cents still equals the
 * previously computed default it tracks the new computation; an overridden
 * value is preserved.
 */
async function refreshWorksheet(db: Db | Tx, filing: TaxFilingRow): Promise<boolean> {
  // PAY-11: annual forms (940 / W-2-W-3) refresh through their own module.
  if (filing.formType !== "941") return refreshAnnualWorksheet(db, filing);
  const fresh = await computeFreshWorksheet(db, filing);
  const fractions = fresh.fractionsOfCents ?? filing.fractionsOfCents;
  if (fresh.hash === filing.worksheetHash && filing.fractionsOfCents === fractions) return false;
  const updated = await db
    .update(taxFilings)
    .set({
      worksheet: fresh.worksheet,
      worksheetHash: fresh.hash,
      ...(fresh.fractionsOfCents !== undefined ? { fractionsOfCents: fresh.fractionsOfCents } : {}),
      updatedAt: new Date(),
    })
    // PAY-193 (G-10): `filing` may be a stale read — a mark-filed that
    // committed since then must never have its frozen worksheet overwritten.
    .where(and(eq(taxFilings.id, filing.id), ne(taxFilings.status, "filed")))
    .returning({ id: taxFilings.id });
  return updated.length > 0;
}

/**
 * PAY-193 L4 (L4.5 step 6): inside a late issue's transaction, refresh every
 * existing, unfiled member of closingFilings(payDate) — the 941 of the
 * pay-date quarter, the 940 and the W-2/W-3 of its year — so the worksheets
 * include the issued run before it commits. Missing rows are left to the
 * daily syncFilings / syncAnnualFilings. A W-3 that cannot be computed
 * (W2BlockedError) keeps its stored worksheet and does not fail the issue.
 */
export async function refreshFilingsForPayDate(tx: Tx, payDate: string): Promise<void> {
  for (const f of closingFilings(payDate)) {
    const rows = await tx
      .select()
      .from(taxFilings)
      .where(
        and(
          eq(taxFilings.formType, f.formType),
          eq(taxFilings.year, f.year),
          eq(taxFilings.quarter, f.quarter),
        ),
      )
      .limit(1);
    const row = rows[0];
    if (!row || row.status === "filed") continue;
    await refreshWorksheet(tx, row);
  }
}

/**
 * Upsert a tax_filings row for every ENDED quarter with issued payroll
 * history (status not_started → ready with the computed worksheet), then
 * refresh worksheets for unfiled rows so late-issued runs and new deposits /
 * adjustments keep line 13 current. Filed rows are frozen forever.
 * Idempotent: the (form_type, year, quarter) unique constraint is the belt.
 */
export async function syncFilings(
  deps: Deps,
  opts: { today?: string } = {},
): Promise<FilingSyncResult> {
  const { db } = deps;
  const today = opts.today ?? todayIso();

  const quarters = await db
    .selectDistinct({
      year: sql<number>`extract(year from ${payrollRuns.payDate})::int`,
      quarter: sql<number>`extract(quarter from ${payrollRuns.payDate})::int`,
    })
    .from(payrollRuns)
    .where(eq(payrollRuns.status, "issued"));

  const result: FilingSyncResult = { created: 0, refreshed: 0 };

  for (const { year, quarter } of quarters) {
    if (quarterEnd(year, quarter) >= today) continue; // quarter not ended yet
    const dueDate = filingDueDate(year, quarter);

    const existing = await db
      .select()
      .from(taxFilings)
      .where(
        and(
          eq(taxFilings.formType, "941"),
          eq(taxFilings.year, year),
          eq(taxFilings.quarter, quarter),
        ),
      )
      .limit(1);
    let row = existing[0];

    if (!row) {
      const inserted = await db
        .insert(taxFilings)
        .values({
          formType: "941",
          year,
          quarter,
          dueDate,
          status: "ready",
          createdBy: "scheduler",
        })
        .returning();
      row = inserted[0]!;
      result.created += 1;
    }
    if (row.status !== "filed" && (await refreshWorksheetOrSkip(db, row))) result.refreshed += 1;
  }

  return result;
}

// ---------------------------------------------------------------------------
// Admin queries + mutations
// ---------------------------------------------------------------------------

/** PAY-162: a filing-level block issue — code, severity and year only. */
export interface FilingIssue {
  code: "missing_tax_config" | "w2_blocked";
  severity: "block";
  year: number;
}

export type FilingListRow = TaxFilingRow & { issues: FilingIssue[] };

/**
 * Filings, newest period first (admin list). Optional year/status/form
 * filters. PAY-162: a w2_w3 row whose year has no federal tax_config row
 * carries worksheet null and the missing_tax_config block issue (the list
 * itself stays 200 so every other filing remains visible); a w2_w3 row
 * with any blocked W-2 carries the w2_blocked issue (code only).
 */
export async function listFilings(
  db: Db,
  filter: {
    year?: number | undefined;
    status?: "not_started" | "ready" | "filed" | undefined;
    formType?: "941" | "940" | "w2_w3" | undefined;
  } = {},
): Promise<FilingListRow[]> {
  const conditions = [];
  if (filter.year) conditions.push(eq(taxFilings.year, filter.year));
  if (filter.status) conditions.push(eq(taxFilings.status, filter.status));
  if (filter.formType) conditions.push(eq(taxFilings.formType, filter.formType));
  const rows = await db
    .select()
    .from(taxFilings)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(taxFilings.year), desc(taxFilings.quarter), desc(taxFilings.id));
  const configured = new Set(
    (
      await db
        .select({ year: taxConfig.taxYear })
        .from(taxConfig)
        .where(eq(taxConfig.jurisdiction, "federal"))
    ).map((r) => r.year),
  );
  const out: FilingListRow[] = [];
  for (const row of rows) {
    if (row.formType !== "w2_w3") {
      out.push({ ...row, issues: [] });
    } else if (!configured.has(row.year)) {
      out.push({
        ...row,
        worksheet: null,
        issues: [{ code: "missing_tax_config", severity: "block", year: row.year }],
      });
    } else {
      out.push(await w2w3ListRow(db, row));
    }
  }
  return out;
}

/**
 * PAY-162: one w2_w3 list row whose year has a tax_config row. A filed row
 * is never tagged (its W-2s went out; a later block is a W-2c question). A
 * config row deleted since the list query still yields missing_tax_config,
 * never a 500.
 */
async function w2w3ListRow(db: Db, row: TaxFilingRow): Promise<FilingListRow> {
  if (row.status === "filed") return { ...row, issues: [] };
  try {
    const blocked = (await yearW2BlockCodes(db, row.year)).length > 0;
    return {
      ...row,
      issues: blocked ? [{ code: "w2_blocked", severity: "block", year: row.year }] : [],
    };
  } catch (err) {
    if (!(err instanceof MissingTaxConfigError)) throw err;
    return {
      ...row,
      worksheet: null,
      issues: [{ code: "missing_tax_config", severity: "block", year: row.year }],
    };
  }
}

/** Filing + its adjustment records (admin detail view). */
export async function getFilingDetail(
  db: Db,
  filingId: number,
): Promise<{
  filing: TaxFilingRow;
  adjustments: TaxAdjustmentRow[];
  corrections: CorrectionRow[];
  /** PAY-304: filed W-2/W-3: nobody can tell which name and address were on file then. */
  employerNotKnown?: true;
  /** PAY-304: whether the ones on file now differ from those as filed; null for the other forms. */
  employerAsFiled: EmployerSinceFiled;
}> {
  const rows = await db.select().from(taxFilings).where(eq(taxFilings.id, filingId)).limit(1);
  let filing = rows[0];
  if (!filing) throw new FilingServiceError("not_found", `tax filing ${filingId} not found`);
  // PAY-162: no stored or fresh W-3 figure is readable while the year's
  // federal tax_config row is missing (filed rows included).
  if (filing.formType === "w2_w3") await assertFederalTaxConfig(db, filing.year);
  // Reads refresh the worksheet while unfiled: line 13 tracks deposits and
  // adjustment payments recorded since the last daily sync, so the page the
  // admin looks at is never stale. Filed rows are frozen forever.
  if (filing.status !== "filed" && (await refreshWorksheet(db, filing))) {
    filing = (await db.select().from(taxFilings).where(eq(taxFilings.id, filingId)).limit(1))[0]!;
  }
  const adjustments = await db
    .select()
    .from(taxAdjustments)
    .where(eq(taxAdjustments.filingId, filingId))
    .orderBy(asc(taxAdjustments.noticeDate), asc(taxAdjustments.id));
  // PAY-25: past worksheet corrections surface on the detail page — a
  // corrected filing is never silently different from what was filed.
  const corrections = await db
    .select({
      id: sql<string>`${auditEvents.id}::text`,
      actorId: auditEvents.actorId,
      before: auditEvents.before,
      after: auditEvents.after,
      createdAt: auditEvents.createdAt,
    })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.entity, "tax_filing"),
        eq(auditEvents.entityId, String(filingId)),
        eq(auditEvents.action, "tax_filing.correct_worksheet"),
      ),
    )
    .orderBy(desc(auditEvents.id));
  const employerAsFiled =
    filing.formType === "w2_w3" ? await employerSinceFiled(db, filing.year) : null;
  return {
    filing,
    adjustments,
    corrections,
    ...(employerAsFiled === "not_known" ? { employerNotKnown: true } : {}),
    employerAsFiled,
  };
}

/** One worksheet-correction audit row, as shown on the filing detail page. */
export interface CorrectionRow {
  id: string;
  actorId: string;
  before: unknown;
  after: unknown;
  createdAt: Date | null;
}

export interface MarkFiledInput {
  filedOn: string;
  filingMethod: string;
  filingReference: string;
  /**
   * PAY-193 (D9.5): the worksheet hash the admin saw. The worksheet is
   * always refreshed under FILING_CLOSE_LOCK; a fresh hash different from
   * this one (or, when omitted, from the hash stored before the refresh) is
   * refused with worksheet_changed (the refreshed figures are kept).
   */
  expectedWorksheetHash?: string | undefined;
  /** PAY-304: what the W-2s showed; asked with FilingAnswersError. */
  sent?: SentAnswers | undefined;
}

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** 409 worksheet_changed: markFiled refused because the figures moved. */
const WORKSHEET_CHANGED_MESSAGE =
  "Not recorded yet. The figures on this page changed since you opened it, usually because a payroll was issued or changed. Check the updated figures. If they match what you filed, mark it as filed again. If you already filed different figures, the filed return may need a correction.";

export interface FilingRecorded {
  filing: TaxFilingRow;
  /** PAY-304, W-2/W-3 only: null when the EIN as filed is the one on file. */
  einAsFiled?: EinAsFiledNotice | null;
  employerAsFiled: EmployerSinceFiled;
}

/**
 * Record a filing (D2 track-only). Filing is idempotent per row: an
 * already-filed row rejects with invalid_transition. Audit-logged in the
 * same transaction. PAY-193 (D9.5): takes FILING_CLOSE_LOCK for every form
 * type (never an employee lock or SYNC_LOCK), so an issue with a past pay
 * date either commits first or sees this filing as filed.
 */
export async function markFiled(
  deps: Deps,
  filingId: number,
  input: MarkFiledInput,
  actorId: string,
): Promise<FilingRecorded> {
  const { db } = deps;
  if (!DATE_RE.test(input.filedOn)) {
    throw new FilingServiceError("invalid_input", "filedOn must be YYYY-MM-DD");
  }
  // PAY-291: a mistyped later date would make every change since the real
  // filing date count as made before it.
  if (input.filedOn > localDate(new Date(), deps.config.appTz)) {
    throw new FilingServiceError("invalid_input", "The filing date can't be in the future.");
  }
  const method = input.filingMethod.trim();
  if (!method || method.length > 50) {
    throw new FilingServiceError("invalid_input", "filingMethod is required (max 50 characters)");
  }
  const reference = input.filingReference.trim();
  if (reference.length > 100) {
    throw new FilingServiceError("invalid_input", "filingReference max 100 characters");
  }

  const rows = await db.select().from(taxFilings).where(eq(taxFilings.id, filingId)).limit(1);
  const before = rows[0];
  if (!before) throw new FilingServiceError("not_found", `tax filing ${filingId} not found`);
  if (before.status === "filed") {
    throw new FilingServiceError("invalid_transition", "filing is already recorded");
  }

  const result = await db.transaction(async (tx) => {
    const locked = await fileableRowUnderLock(tx, filingId, input.expectedWorksheetHash);
    if (locked === "worksheet_changed") return locked;
    // PAY-236: before the status change, in the same transaction — a filed
    // W-3 never exists without its employees' figures.
    const frozen =
      locked.formType === "w2_w3" ? await freezeAsFiled(tx, deps.config, locked, input) : undefined;
    if (!frozen && input.sent) throw new FilingAnswersError(null);
    if (frozen === "worksheet_changed") return frozen;
    const updated = await tx
      .update(taxFilings)
      .set({
        status: "filed",
        filedOn: input.filedOn,
        filingMethod: method,
        filingReference: reference || null,
        updatedAt: new Date(),
      })
      .where(and(eq(taxFilings.id, filingId), ne(taxFilings.status, "filed")))
      .returning();
    const filed = updated[0];
    if (!filed) throw new FilingServiceError("invalid_transition", "filing is already recorded");

    await tx.insert(auditEvents).values({
      actorId,
      action: "tax_filing.file",
      entity: "tax_filing",
      entityId: String(filingId),
      before: { status: locked.status, dueDate: locked.dueDate },
      after: {
        status: "filed",
        filedOn: input.filedOn,
        filingMethod: method,
        filingReference: reference || null,
        ...filedAudit(frozen, input.sent),
      },
      // The time after the lock: a W-2 given while this waited was given before the filing.
      createdAt: sql`clock_timestamp()`,
    });
    return recordedFiling(filed, frozen);
  });
  // Outside the transaction: the refreshed worksheet is committed, so the
  // admin sees the new figures on reload.
  if (result === "worksheet_changed") {
    throw new FilingServiceError("worksheet_changed", WORKSHEET_CHANGED_MESSAGE);
  }
  return result;
}

/** What freezeAsFiled recorded. */
interface RecordedW2s {
  counts: IdentityCounts;
  notice: EinAsFiledNotice | null;
  employerAsFiled: EmployerAsFiled;
  employerSinceFiled: EmployerSinceFiled;
}

function recordedFiling(filing: TaxFilingRow, frozen: RecordedW2s | undefined): FilingRecorded {
  if (!frozen) return { filing, employerAsFiled: null };
  return { filing, einAsFiled: frozen.notice, employerAsFiled: frozen.employerSinceFiled };
}

/**
 * What the audit event says about a W-2/W-3. PAY-291: counts only, never a
 * name or an id. PAY-304: the owner's words and codes; no EIN, number or mask.
 */
function filedAudit(frozen: RecordedW2s | undefined, sent: SentAnswers | undefined) {
  return {
    ...(frozen ? { w2Identities: frozen.counts } : {}),
    // Absent: the name and address as filed are the ones on file.
    ...(frozen && frozen.employerAsFiled !== "on_file"
      ? { w2EmployerAsFiled: frozen.employerAsFiled }
      : {}),
    ...(sent ? { w2OwnerAnswers: { ein: sent.ein, box15: sent.box15 } } : {}),
  };
}

/**
 * markFiled's checks under FILING_CLOSE_LOCK (D9.5, PAY-162): the row re-read
 * after the lock, the W-3 refusals, and a refresh of the unfiled worksheet
 * compared with the hash the admin saw — or, when the client sent none, the
 * hash stored before the refresh (G-9). The returned row is the locked
 * re-read (status and dueDate as they stood under the lock).
 */
async function fileableRowUnderLock(
  tx: Tx,
  filingId: number,
  expectedWorksheetHash: string | undefined,
): Promise<TaxFilingRow | "worksheet_changed"> {
  await tx.execute(FILING_CLOSE_LOCK);
  // Re-read under the lock (row-locked): a concurrent mark-filed that won
  // the race is refused here, not recorded twice.
  let current = await lockedFilingRow(tx, filingId);
  if (!current || current.status === "filed") {
    throw new FilingServiceError("invalid_transition", "filing is already recorded");
  }
  // PAY-162: no W-3 figure is computed or recorded without the year's
  // federal tax_config row, nor with a blocked W-2.
  if (current.formType === "w2_w3") {
    await assertFederalTaxConfig(tx, current.year);
    const codes = await yearW2BlockCodes(tx, current.year);
    if (codes.length > 0) throw new W2BlockedError(codes);
  }
  const expected = expectedWorksheetHash ?? current.worksheetHash;
  if (await refreshWorksheet(tx, current)) {
    current = (await lockedFilingRow(tx, filingId)) ?? current;
  }
  if (current.worksheetHash !== expected) return "worksheet_changed";
  // PAY-162: a W-3 whose worksheet was never computed cannot be recorded filed.
  if (current.formType === "w2_w3" && !current.worksheet) throw new W2BlockedError([]);
  return current;
}

/**
 * PAY-236: freeze the per-employee figures behind the worksheet being
 * recorded. The figures are read once and must add up to exactly that
 * worksheet; worksheet_changed (nothing written) when they, or a state ID,
 * changed since it was refreshed. PAY-291: each employee's name, SSN and the
 * EIN as filed on `filedOn` are kept with them; returns the audit counts and the PAY-304 notice.
 * PAY-304: FilingAnswersError when the owner has to say what was sent, or said
 * something that was not asked.
 */
async function freezeAsFiled(
  tx: Tx,
  config: AppConfig,
  filing: TaxFilingRow,
  { filedOn, sent }: Pick<MarkFiledInput, "filedOn" | "sent">,
): Promise<RecordedW2s | "worksheet_changed"> {
  const { worksheet, figures } = await w3WithFigures(tx, filing.year);
  const hash = worksheetHash(worksheet);
  if (hash !== filing.worksheetHash) return "worksheet_changed";
  const ids = figures.map((f) => f.employeeId);
  const asFiled = await identitiesAsFiled(tx, config, ids, filedOn, sent?.ein);
  const { identities, notice, askedMask } = asFiled;
  let { ein } = asFiled;
  if (askedMask !== null) {
    const states = await statesToAsk(tx, filing.year);
    const blank = statesLeftBlank(fittingAnswers({ einMasked: askedMask, states }, sent));
    if (ein && blank.length > 0) ein = { ...ein, filedBlankStates: blank };
  } else if (sent) {
    throw new FilingAnswersError(null);
  }
  // PAY-299: the figures name the EIN in force on the filing date. This read is
  // the one that is kept, so it must add up to the same W-3 too.
  const filed = ein === null ? { worksheet, figures } : await w3WithFigures(tx, filing.year, ein);
  // PAY-304: and the name and address in force then. Read after the company row
  // was locked by identitiesAsFiled; they are no part of the W-3 worksheet.
  const employer = await employerInForceOn(tx, filedOn, config.appTz);
  // With that EIN a New York or Illinois W-2 can lack its state number.
  const blocked = blockCodes(filed.figures);
  if (blocked.length > 0) throw new W2BlockedError(blocked);
  if (worksheetHash(filed.worksheet) !== hash) return "worksheet_changed";
  try {
    await freezeFiledFigures(tx, {
      filing,
      figures: filed.figures.map((f) => ({ ...f, employer: employer.mark })),
      worksheetHash: hash,
      source: "filed",
      identities,
    });
  } catch (err) {
    if (err instanceof FrozenFiguresRaceError) return "worksheet_changed";
    throw err;
  }
  return {
    counts: identityCounts(identities.values()),
    notice,
    employerAsFiled: employer.status,
    employerSinceFiled: employer.sinceFiled,
  };
}

async function lockedFilingRow(tx: Tx, filingId: number): Promise<TaxFilingRow | undefined> {
  return (
    await tx.select().from(taxFilings).where(eq(taxFilings.id, filingId)).limit(1).for("update")
  )[0];
}

// ---------------------------------------------------------------------------
// PAY-25: audited worksheet correction for FILED filings
// ---------------------------------------------------------------------------

export interface WorksheetRecomputePreview {
  beforeWorksheet: unknown;
  afterWorksheet: unknown;
  beforeHash: string | null;
  afterHash: string;
}

/** 409 worksheet_changed: a correction refused because the figures moved since the preview. */
const RECOMPUTE_CHANGED_MESSAGE =
  "Not saved. The recomputed figures changed since you opened the preview. The preview now shows the new figures. Check them against the return you filed.";

async function filedFilingForRecompute(db: Db, filingId: number): Promise<TaxFilingRow> {
  const rows = await db.select().from(taxFilings).where(eq(taxFilings.id, filingId)).limit(1);
  const filing = rows[0];
  if (!filing) throw new FilingServiceError("not_found", `tax filing ${filingId} not found`);
  // PAY-162: fail closed before any W-3 recompute when the config is missing.
  if (filing.formType === "w2_w3") await assertFederalTaxConfig(db, filing.year);
  if (filing.status !== "filed") {
    throw new FilingServiceError(
      "invalid_transition",
      "only filed filings can be recomputed — unfiled worksheets refresh automatically",
    );
  }
  return filing;
}

/**
 * Read-only preview for the correction dialog: what the worksheet would look
 * like recomputed from frozen issued-run entries + current config. Filed
 * rows only (the unfiled worksheet already tracks the data on every read).
 */
export async function previewWorksheetRecompute(
  db: Db,
  filingId: number,
): Promise<WorksheetRecomputePreview> {
  const filing = await filedFilingForRecompute(db, filingId);
  const fresh = await computeFreshWorksheet(db, filing);
  return {
    beforeWorksheet: filing.worksheet,
    afterWorksheet: fresh.worksheet,
    beforeHash: filing.worksheetHash,
    afterHash: fresh.hash,
  };
}

/**
 * Recompute a FILED filing's worksheet in place — the supported correction
 * path for a worksheet that froze with figures that never matched the actual
 * filing (precedent: the 2025 940 corrected out-of-band on 2026-09-03 with
 * the same tax_filing.correct_worksheet audit action). Requires a mandatory
 * free-text reason; writes the audit row (old hash → new hash + reason +
 * actor) in the same transaction as the update. Filing metadata — status,
 * filed_on, method, reference — is deliberately untouched: the correction
 * changes the worksheet record, never the fact or manner of the filing.
 *
 * PAY-248: a filed record must equal the return as filed. The admin checks
 * the preview against the paper return, so the commit stores exactly that
 * preview: `expectedWorksheetHash` is the preview's afterHash, and a fresh
 * recompute with a different hash (the data moved since the preview) is
 * refused with worksheet_changed and writes nothing.
 */
export async function recomputeFiledWorksheet(
  deps: Deps,
  filingId: number,
  reason: string,
  expectedWorksheetHash: string,
  actorId: string,
): Promise<TaxFilingRow> {
  const { db } = deps;
  const trimmed = reason.trim();
  if (!trimmed || trimmed.length > 500) {
    throw new FilingServiceError(
      "invalid_input",
      "a reason is required for a worksheet correction (max 500 characters)",
    );
  }
  await filedFilingForRecompute(db, filingId);

  return db.transaction(async (tx) => {
    // FILING_CLOSE_LOCK (same order as markFiled: close lock, then row) keeps
    // late issues out while the worksheet is recomputed; the row lock makes
    // the hash check and the write see the same row.
    await tx.execute(FILING_CLOSE_LOCK);
    const filing = await lockedFilingRow(tx, filingId);
    if (filing?.status !== "filed") {
      throw new FilingServiceError("invalid_transition", "only filed filings can be recomputed");
    }
    const fresh = await computeFreshWorksheet(tx, filing);
    if (fresh.hash !== expectedWorksheetHash) {
      throw new FilingServiceError("worksheet_changed", RECOMPUTE_CHANGED_MESSAGE);
    }
    if (fresh.w2Figures) await freezeCorrection(tx, filing, fresh.hash, fresh.w2Figures);
    const updated = await tx
      .update(taxFilings)
      .set({
        worksheet: fresh.worksheet,
        worksheetHash: fresh.hash,
        ...(fresh.fractionsOfCents !== undefined
          ? { fractionsOfCents: fresh.fractionsOfCents }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(taxFilings.id, filingId))
      .returning();
    await tx.insert(auditEvents).values({
      actorId,
      action: "tax_filing.correct_worksheet",
      entity: "tax_filing",
      entityId: String(filingId),
      before: { worksheetHash: filing.worksheetHash },
      after: { worksheetHash: fresh.hash, reason: trimmed },
    });
    return updated[0]!;
  });
}

/** PAY-236: the corrected W-3's per-employee figures, as the filing's next revision. */
async function freezeCorrection(
  tx: Tx,
  filing: TaxFilingRow,
  hash: string,
  figures: readonly ReadableW2Figures[],
): Promise<void> {
  try {
    await freezeFiledFigures(tx, { filing, figures, worksheetHash: hash, source: "corrected" });
  } catch (err) {
    if (err instanceof FrozenFiguresRaceError) {
      throw new FilingServiceError("worksheet_changed", RECOMPUTE_CHANGED_MESSAGE);
    }
    throw err;
  }
}

/**
 * D4: set Form 941 line 7 (fractions of cents). Allowed while unfiled; the
 * worksheet's totals chain is re-rendered with the value (new hash). Once
 * filed the worksheet is frozen.
 */
export async function setFractionsOfCents(
  deps: Deps,
  filingId: number,
  amount: string,
  actorId: string,
): Promise<TaxFilingRow> {
  const { db } = deps;
  if (!MONEY_RE.test(amount)) {
    throw new FilingServiceError("invalid_input", "amount must be a decimal, e.g. 0.01 or -0.02");
  }
  const normalized = round2(Number(amount)).toFixed(2);

  const { filing } = await getFilingDetail(db, filingId);
  if (filing.status === "filed") {
    throw new FilingServiceError(
      "invalid_transition",
      "filing is already recorded — worksheet frozen",
    );
  }

  const worksheet = await computeWorksheet(db, filing.year, filing.quarter, {
    filingId: filing.id,
    fractionsOfCents: normalized,
  });
  const hash = worksheetHash(worksheet);

  return db.transaction(async (tx) => {
    const updated = await tx
      .update(taxFilings)
      .set({
        fractionsOfCents: normalized,
        worksheet,
        worksheetHash: hash,
        updatedAt: new Date(),
      })
      .where(eq(taxFilings.id, filingId))
      .returning();
    await tx.insert(auditEvents).values({
      actorId,
      action: "tax_filing.fractions_of_cents",
      entity: "tax_filing",
      entityId: String(filingId),
      before: { fractionsOfCents: filing.fractionsOfCents },
      after: { fractionsOfCents: normalized },
    });
    return updated[0]!;
  });
}

// ---------------------------------------------------------------------------
// Adjustments (D3 — first-class notice/penalty records)
// ---------------------------------------------------------------------------

export interface AdjustmentInput {
  kind: string;
  noticeDate?: string | undefined;
  amountDue: string;
  abatedAmount?: string | undefined;
  amountPaid?: string | undefined;
  paidOn?: string | undefined;
  eftpsConfirmation?: string | undefined;
  note?: string | undefined;
}

interface NormalizedAdjustment {
  kind: string;
  noticeDate?: string | undefined;
  amountDue: string;
  abatedAmount: string;
  amountPaid: string;
  paidOn?: string | undefined;
  eftpsConfirmation?: string | undefined;
  note: string;
}

function checkNonNegMoney(field: string, value: string): void {
  if (!MONEY_RE.test(value) || value.startsWith("-")) {
    throw new FilingServiceError("invalid_input", `${field} must be a non-negative decimal`);
  }
}

function checkIsoDate(field: string, value: string | undefined): void {
  if (value !== undefined && value !== "" && !DATE_RE.test(value)) {
    throw new FilingServiceError("invalid_input", `${field} must be YYYY-MM-DD`);
  }
}

function moneyField(value: string | undefined): string {
  return round2(Number(value ?? "0")).toFixed(2);
}

function validateAdjustment(input: AdjustmentInput): NormalizedAdjustment {
  const kind = input.kind.trim();
  if (!kind || kind.length > 50) {
    throw new FilingServiceError("invalid_input", "kind is required (max 50 characters)");
  }
  checkNonNegMoney("amountDue", input.amountDue);
  checkNonNegMoney("abatedAmount", input.abatedAmount ?? "0");
  checkNonNegMoney("amountPaid", input.amountPaid ?? "0");
  checkIsoDate("noticeDate", input.noticeDate);
  checkIsoDate("paidOn", input.paidOn);
  return {
    kind,
    amountDue: moneyField(input.amountDue),
    abatedAmount: moneyField(input.abatedAmount),
    amountPaid: moneyField(input.amountPaid),
    noticeDate: input.noticeDate || undefined,
    paidOn: input.paidOn || undefined,
    eftpsConfirmation: input.eftpsConfirmation?.trim() || undefined,
    note: input.note ?? "",
  };
}

/** Add a notice/adjustment to a filing; the worksheet's line 13 refreshes. */
export async function addAdjustment(
  deps: Deps,
  filingId: number,
  input: AdjustmentInput,
  actorId: string,
): Promise<TaxAdjustmentRow> {
  const { db } = deps;
  const { filing } = await getFilingDetail(db, filingId);
  if (filing.status === "filed") {
    throw new FilingServiceError("invalid_transition", "filing is already recorded");
  }
  const v = validateAdjustment(input);
  const created = await db.transaction(async (tx) => {
    const rows = await tx
      .insert(taxAdjustments)
      .values({
        filingId,
        kind: v.kind,
        noticeDate: v.noticeDate ?? null,
        amountDue: v.amountDue,
        abatedAmount: v.abatedAmount,
        amountPaid: v.amountPaid,
        paidOn: v.paidOn ?? null,
        eftpsConfirmation: v.eftpsConfirmation ?? null,
        note: v.note ?? "",
        createdBy: actorId,
      })
      .returning();
    await tx.insert(auditEvents).values({
      actorId,
      action: "tax_adjustment.create",
      entity: "tax_adjustment",
      entityId: String(rows[0]!.id),
      before: null,
      after: { filingId, kind: v.kind, amountDue: v.amountDue, amountPaid: v.amountPaid },
    });
    return rows[0]!;
  });
  await refreshWorksheet(db, filing);
  return created;
}

/** Update an adjustment (e.g. record an abatement or a payment later). */
export async function updateAdjustment(
  deps: Deps,
  filingId: number,
  adjustmentId: number,
  input: AdjustmentInput,
  actorId: string,
): Promise<TaxAdjustmentRow> {
  const { db } = deps;
  const { filing } = await getFilingDetail(db, filingId);
  if (filing.status === "filed") {
    throw new FilingServiceError("invalid_transition", "filing is already recorded");
  }
  const existing = await db
    .select()
    .from(taxAdjustments)
    .where(and(eq(taxAdjustments.id, adjustmentId), eq(taxAdjustments.filingId, filingId)))
    .limit(1);
  const before = existing[0];
  if (!before) throw new FilingServiceError("not_found", `adjustment ${adjustmentId} not found`);
  const v = validateAdjustment(input);
  const updated = await db.transaction(async (tx) => {
    const rows = await tx
      .update(taxAdjustments)
      .set({
        kind: v.kind,
        noticeDate: v.noticeDate ?? null,
        amountDue: v.amountDue,
        abatedAmount: v.abatedAmount,
        amountPaid: v.amountPaid,
        paidOn: v.paidOn ?? null,
        eftpsConfirmation: v.eftpsConfirmation ?? null,
        note: v.note ?? "",
        updatedAt: new Date(),
      })
      .where(eq(taxAdjustments.id, adjustmentId))
      .returning();
    await tx.insert(auditEvents).values({
      actorId,
      action: "tax_adjustment.update",
      entity: "tax_adjustment",
      entityId: String(adjustmentId),
      before: {
        kind: before.kind,
        amountDue: before.amountDue,
        abatedAmount: before.abatedAmount,
        amountPaid: before.amountPaid,
      },
      after: {
        kind: v.kind,
        amountDue: v.amountDue,
        abatedAmount: v.abatedAmount,
        amountPaid: v.amountPaid,
      },
    });
    return rows[0]!;
  });
  await refreshWorksheet(db, filing);
  return updated;
}

/** Remove an adjustment recorded in error. */
export async function deleteAdjustment(
  deps: Deps,
  filingId: number,
  adjustmentId: number,
  actorId: string,
): Promise<void> {
  const { db } = deps;
  const { filing } = await getFilingDetail(db, filingId);
  if (filing.status === "filed") {
    throw new FilingServiceError("invalid_transition", "filing is already recorded");
  }
  const existing = await db
    .select()
    .from(taxAdjustments)
    .where(and(eq(taxAdjustments.id, adjustmentId), eq(taxAdjustments.filingId, filingId)))
    .limit(1);
  const before = existing[0];
  if (!before) throw new FilingServiceError("not_found", `adjustment ${adjustmentId} not found`);
  await db.transaction(async (tx) => {
    await tx.delete(taxAdjustments).where(eq(taxAdjustments.id, adjustmentId));
    await tx.insert(auditEvents).values({
      actorId,
      action: "tax_adjustment.delete",
      entity: "tax_adjustment",
      entityId: String(adjustmentId),
      before: {
        filingId,
        kind: before.kind,
        amountDue: before.amountDue,
        amountPaid: before.amountPaid,
      },
      after: null,
    });
  });
  await refreshWorksheet(db, filing);
}

// ---------------------------------------------------------------------------
// Due-date reminders (D1) — each configured offset fires at most once
// ---------------------------------------------------------------------------

/**
 * Send due-date reminders: for every unfiled filing and every configured
 * offset, mail all admins when today == due_date − offset and that offset has
 * not fired yet. reminders_sent is the dedupe record — re-ticks never
 * double-mail, and each offset fires at most once per filing.
 */
export async function sendFilingReminders(
  deps: Deps,
  opts: { today?: string } = {},
): Promise<{ sent: number }> {
  const { db, config } = deps;
  const today = opts.today ?? todayIso();
  const offsets = await getFilingReminderOffsets(db);

  const filings = await db
    .select()
    .from(taxFilings)
    .where(ne(taxFilings.status, "filed"))
    .orderBy(taxFilings.year, taxFilings.quarter);
  if (filings.length === 0) return { sent: 0 };

  const ctx = await templateContext(db, config);
  const admins = await adminUserIds(db);
  let sent = 0;

  for (const filing of filings) {
    const fired = new Set((filing.remindersSent as number[] | null) ?? []);
    for (const offset of offsets) {
      if (fired.has(offset)) continue;
      if (addDays(filing.dueDate, -offset) !== today) continue;

      const rendered = tplTaxFilingDue(ctx, {
        formLabel: formLabel(filing.formType),
        periodLabel: filingPeriodLabel(filing.year, filing.quarter),
        dueDate: filing.dueDate,
      });
      const marker = `filing-reminder:${filing.id}:${offset}`;
      for (const adminId of admins) {
        await db.insert(emailOutbox).values({
          userId: adminId,
          eventType: EVENT_TYPE.taxFilingDue,
          subject: rendered.subject,
          bodyHtml: `${rendered.html}<!-- ${marker} -->`,
        });
      }
      await db
        .update(taxFilings)
        .set({ remindersSent: [...fired, offset], updatedAt: new Date() })
        .where(eq(taxFilings.id, filing.id));
      fired.add(offset);
      sent += 1;
    }
  }
  return { sent };
}
