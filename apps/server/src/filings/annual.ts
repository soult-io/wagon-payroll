/**
 * Annual forms (PAY-11) — Form 940 (FUTA) worksheet + W-2/W-3 generation and
 * filing tracking, reusing the tax_filings table from PAY-10 (form_type
 * '940' / 'w2_w3', quarter 0 = annual; the schema's check constraint already
 * allows them, so no migration is needed). Record-only, same doctrine as the
 * 941: the app computes and tracks; the admin e-files (IRS e-file for 940,
 * SSA Business Services Online for W-2/W-3) and marks the filing here.
 *
 * Determinism: every figure derives from frozen issued-run payroll_entries —
 * never live config (wage caps/rates come from the year's tax_config row,
 * the same source the runs were computed with). employer_futa entries are
 * the paid-liability truth; the form-derived FUTA tax (wages × 0.6%) is
 * reconciled against them to the cent via a documented rounding delta.
 *
 * W-2/W-3 PDFs render on demand (packages/documents) and are never stored.
 * PII (employee SSN/address, company EIN) is decrypted server-side at render
 * time ONLY — JSON endpoints never carry it. W-2s for a tax year become
 * available on January 1 of the following year (w2AvailableOn gate).
 */

import { and, eq, inArray, is, like, ne, sql } from "drizzle-orm";
import { PgTransaction } from "drizzle-orm/pg-core";
import {
  appSettings,
  company,
  emailOutbox,
  employees,
  payrollEntries,
  payrollRuns,
  taxConfig,
  taxFilings,
} from "@payroll/db";
import { round2 } from "@payroll/engine/money";
import { effectiveFutaRate } from "@payroll/engine";
import {
  type FormAddress,
  hasTemplate,
  stateIdFitsForm,
  W2FormAmountError,
  W2FormLinesError,
  W2StateIdTooLongError,
  type W2Input,
  type W2LocalLineInput,
  type W2StateLineInput,
  type W3Input,
} from "@payroll/documents";
import {
  EVENT_TYPE,
  type TemplateContext,
  w2Available as tplW2Available,
  w2Changed as tplW2Changed,
} from "@payroll/notifications";
import {
  electronicW2AccessThrough,
  formatCents,
  type StateIdBlockCode,
  type W2Contact,
} from "@payroll/shared";
import type { Db } from "../db.js";
import { stateDepositedByYear, stateWithholdingByYear } from "../deposits/service.js";
import {
  EinUnreadableError,
  einReadable,
  probeStateIds,
  resolveStateIds,
  type StateIdSource,
  StateIdUnreadableError,
  stateIdFacts,
} from "../company/state-ids.js";
import {
  einOfFigures,
  einNotRecorded,
  einOnW2s,
  einsAfterFiling,
  type W2Ein,
  W2EinUnknownError,
} from "../company/w2-ein.js";
import {
  asAddress,
  type Employer,
  employerOnW2s,
  type YearEmployer,
} from "../company/w2-employer.js";
import type { AppConfig } from "../config.js";
import { templateContext } from "../notify/outbox.js";
import {
  AddressUnreadableError,
  w2AddressOn,
  w2EmployeeAddressAt,
} from "../change-requests/address-history.js";
import { decryptField, fieldKey } from "../crypto/field-encryption.js";
import { lockEmployee } from "../payroll/locks.js";
import { appTz, localDate } from "../payroll/run-dates.js";
import {
  copyHash,
  countedRows,
  differsInEinOrBlanks,
  differsOnlyInEin,
  type EinMark,
  type FurnishingRow,
  electronicNotGiven,
  filedMismatches,
  filedYearOf,
  furnishCurrent,
  furnishingRows,
  type GivenW2,
  givenCopyCheck,
  hasCopyWithNewEin,
  hashVersionFor,
  type InForceCopy,
  isCorrected,
  isSettled,
  latestGivenCopies,
  provenCopies,
  type W2HashFigures,
  w2FiguresHash,
  wasGiven,
  withGivenEmployer,
} from "./w2-furnish-core.js";
import { linksInForceOf } from "./w2-as-filed-link.js";
import { type OwnCopy, ownCopiesOf } from "./w2-own-copies.js";
import { electronicW2Channel, readW2Contact, W2_CONSENT_GATE_FROM_TAX_YEAR } from "./w2-consent.js";
import {
  type Deps,
  errorClass,
  FilingServiceError,
  type TaxFilingRow,
  toMoney,
  todayIso,
  worksheetHash,
} from "./shared.js";
import {
  AnnualFiguresDefectError,
  checkW2Boxes,
  type FicaParams,
  parseRate5,
  sumCents,
  type W2BoxesCents,
  type W2Issue,
  type W2IssueCode,
  type W2Sums,
  W2BlockedError,
  w2Boxes,
  w3Totals,
} from "./w2-boxes.js";
import {
  planW2StateLines,
  STATE_BOXES_FROM_YEAR,
  type W2LocalLine,
  type W2StateLine,
  type W2StatePlan,
  type W2StateRun,
} from "./w2-state.js";
import { loadW2StateRuns, loadWorkStateMoves } from "./w2-state-load.js";
import { activeReleases, statesEverReleased } from "./w2-state-release-core.js";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

// ---------------------------------------------------------------------------
// Pure date math
// ---------------------------------------------------------------------------

/** Annual-form due date: Jan 31 of the following year, weekend-rolled. */
export function annualDueDate(year: number): string {
  const d = new Date(Date.UTC(year + 1, 1, 0)); // Jan 31 of year + 1
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6) {
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return d.toISOString().slice(0, 10);
}

/** W-2s for `year` unlock on January 1 of the following year. */
export function w2AvailableOn(year: number): string {
  return `${year + 1}-01-01`;
}

/**
 * PAY-208 (R3-5): `today` is the company-local ISO date
 * (localDate(now, config.appTz)) — every January gate passes it; there is
 * no UTC default.
 */
export function isW2Available(year: number, today: string): boolean {
  return today >= w2AvailableOn(year);
}

/** The year's federal caps/rates — the same source the runs computed with. */
async function federalCaps(
  db: Db,
  year: number,
): Promise<{ futaRate: number; futaWageCap: number; sutaCreditRate: number }> {
  const rows = await db
    .select()
    .from(taxConfig)
    .where(and(eq(taxConfig.jurisdiction, "federal"), eq(taxConfig.taxYear, year)))
    .limit(1);
  const row = rows[0];
  // Fallback = engine defaults; in practice a year with issued runs always
  // has a tax_config row (generation requires it).
  const sutaCreditRate = Number(row?.sutaCreditRate ?? 0.054);
  return {
    // PAY-18: the net FUTA rate derives from the configured SUTA credit
    // (0.06 − credit), never from the legacy mirrored futa_rate column.
    futaRate: effectiveFutaRate(sutaCreditRate),
    futaWageCap: Number(row?.futaWageCap ?? 7_000),
    sutaCreditRate,
  };
}

// ---------------------------------------------------------------------------
// PAY-162: fail-closed federal tax_config lookup + W-2 block errors
// ---------------------------------------------------------------------------

/**
 * PAY-162: no federal tax_config row for a year whose W-2s are requested.
 * Fixed message, year only. Every W-2/W-3 surface maps it to 409
 * { error: "missing_tax_config", year }.
 */
export class MissingTaxConfigError extends Error {
  constructor(public readonly year: number) {
    super(`no federal tax config for ${year}`);
    this.name = "MissingTaxConfigError";
  }
}

export { W2BlockedError };

/**
 * PAY-162: the year has no bundled official W-2/W-3 form, so no PDF can be
 * made. Raised before any PII is read. Maps to 409 form_not_available.
 */
export class FormNotAvailableError extends Error {
  constructor(public readonly year: number) {
    super(`no bundled W-2/W-3 form for ${year}`);
    this.name = "FormNotAvailableError";
  }
}

/**
 * Spec 24 (PAY-116) PR-4: the employee's SSN failed to decrypt at render
 * time (the readiness probe passed, then the render read failed). Fixed
 * message; never carries the value or a cause. Maps to 409 ssn_unreadable.
 */
class SsnUnreadableError extends Error {
  constructor() {
    super("SSN could not be decrypted");
    this.name = "SsnUnreadableError";
  }
}

/** A fixed 409 body for a W-2/W-3 refusal: codes and year only, never amounts or ids. */
export type AnnualBlockBody =
  | { error: "missing_tax_config"; year: number }
  | { error: "w2_not_ready"; issues: readonly W2IssueCode[] }
  | { error: "form_not_available"; year: number };

/**
 * PAY-162: the one classifier for W-2/W-3 refusals. Returns the 409 body for
 * a known refusal, or null for anything else (the caller rethrows). Data
 * defects map to w2_not_ready / internal_mismatch so they never 500 and
 * never echo a value.
 */
export function annualBlockBody(err: unknown): AnnualBlockBody | null {
  if (err instanceof MissingTaxConfigError) return { error: "missing_tax_config", year: err.year };
  if (err instanceof W2BlockedError) return { error: "w2_not_ready", issues: err.issues };
  if (
    err instanceof AnnualFiguresDefectError ||
    err instanceof W2FormAmountError ||
    err instanceof W2FormLinesError
  ) {
    return { error: "w2_not_ready", issues: ["internal_mismatch"] };
  }
  // Spec 24 (PAY-116) PR-3 R1/R4/R5: box 15 or the EIN cannot be printed.
  if (err instanceof StateIdUnreadableError) {
    return { error: "w2_not_ready", issues: ["state_id_unreadable"] };
  }
  if (err instanceof EinUnreadableError || err instanceof W2EinUnknownError)
    return { error: "w2_not_ready", issues: ["ein_unreadable"] };
  if (err instanceof W2StateIdTooLongError) {
    return { error: "w2_not_ready", issues: ["state_id_too_long"] };
  }
  // Spec 24 (PAY-116) PR-4: the SSN or box f address does not decrypt.
  if (err instanceof SsnUnreadableError)
    return { error: "w2_not_ready", issues: ["ssn_unreadable"] };
  if (err instanceof AddressUnreadableError) {
    return { error: "w2_not_ready", issues: ["address_unreadable"] };
  }
  if (err instanceof FormNotAvailableError) return { error: "form_not_available", year: err.year };
  return null;
}

/** The federal tax_config row for `year`, or MissingTaxConfigError. */
export async function federalConfigRow(db: Pick<Db, "select">, year: number) {
  const rows = await db
    .select()
    .from(taxConfig)
    .where(and(eq(taxConfig.jurisdiction, "federal"), eq(taxConfig.taxYear, year)))
    .limit(1);
  const row = rows[0];
  if (!row) throw new MissingTaxConfigError(year);
  return row;
}

/** PAY-162: throw MissingTaxConfigError unless `year` has a federal tax_config row. */
export async function assertFederalTaxConfig(db: Pick<Db, "select">, year: number): Promise<void> {
  await federalConfigRow(db, year);
}

/**
 * PAY-162: the year's FICA rates/limits as exact integers — the pay year's
 * own tax_config row, never a fallback (fails closed when missing).
 */
async function ficaParams(db: Pick<Db, "select">, year: number): Promise<FicaParams> {
  const row = await federalConfigRow(db, year);
  return {
    ssWageCapCents: sumCents(row.socialSecurityWageCap),
    ssRate5: parseRate5(row.socialSecurityRate),
    medicareRate5: parseRate5(row.medicareRate),
    addlMedicareRate5: parseRate5(row.medicareAdditionalRate),
    addlMedicareThresholdCents: sumCents(row.medicareAdditionalThreshold),
  };
}

/** One employee-year: category sums as SQL numeric text + issued-run count. */
interface EmployeeYearSums {
  sums: Record<string, string>;
  runCount: number;
}

/**
 * Per-employee sums of every entry category, issued runs paid in the year,
 * W-2 employees only. Sums stay SQL text (PAY-162: no Number() of money);
 * runCount = distinct issued runs (the box 4/6 check tolerance).
 */
async function perEmployeeSums(
  db: Pick<Db, "select">,
  year: number,
): Promise<Map<number, EmployeeYearSums>> {
  const inYear = and(
    eq(payrollRuns.status, "issued"),
    eq(employees.employmentType, "w2"),
    sql`${payrollRuns.payDate} >= ${`${year}-01-01`}`,
    sql`${payrollRuns.payDate} <= ${`${year}-12-31`}`,
  );
  const rows = await db
    .select({
      employeeId: payrollRuns.employeeId,
      category: payrollEntries.category,
      total: sql<string>`sum(${payrollEntries.amount})::numeric(14,2)::text`,
    })
    .from(payrollEntries)
    .innerJoin(payrollRuns, eq(payrollEntries.runId, payrollRuns.id))
    .innerJoin(employees, eq(payrollRuns.employeeId, employees.id))
    .where(inYear)
    .groupBy(payrollRuns.employeeId, payrollEntries.category);
  const counts = await db
    .select({
      employeeId: payrollRuns.employeeId,
      runCount: sql<number>`count(distinct ${payrollRuns.id})::int`,
    })
    .from(payrollRuns)
    .innerJoin(employees, eq(payrollRuns.employeeId, employees.id))
    .where(inYear)
    .groupBy(payrollRuns.employeeId);
  const runCounts = new Map(counts.map((c) => [c.employeeId, c.runCount]));
  const byEmployee = new Map<number, EmployeeYearSums>();
  for (const row of rows) {
    const entry = byEmployee.get(row.employeeId) ?? {
      sums: {},
      runCount: runCounts.get(row.employeeId) ?? 0,
    };
    entry.sums[row.category] = row.total;
    byEmployee.set(row.employeeId, entry);
  }
  return byEmployee;
}

// ---------------------------------------------------------------------------
// Form 940 (FUTA) worksheet
// ---------------------------------------------------------------------------

export interface Worksheet940 {
  form: "940";
  year: number;
  /** SUTA credit rate configured for the year (PAY-18) — the rate assumption. */
  sutaCreditRate: string;
  /** Net FUTA rate used: statutory 6.0% − sutaCreditRate. */
  futaRate: string;
  /** Line 3 — total payments to all employees (gross). */
  line3TotalPayments: string;
  /** Line 7 — total taxable FUTA wages (first $7,000 per employee). */
  line7FutaTaxableWages: string;
  /** Line 8 — FUTA tax before adjustments (line 7 × net rate). */
  line8FutaTax: string;
  /** Line 12 — total FUTA tax after adjustments (no credit reduction). */
  line12TotalFutaTax: string;
  /** Sum of frozen employer_futa entries — the accrued-liability truth. */
  futaTaxPerFrozenEntries: string;
  /** Cent-level rounding delta: frozen entries minus line 12. */
  roundingDelta: string;
  /**
   * Quarterly deposit rule ($500 threshold): the first quarter whose
   * CUMULATIVE FUTA liability exceeds $500, or null when the annual total
   * stays at or under $500 (then it is paid with the return).
   */
  depositThresholdCrossedQuarter: number | null;
  /** Deposit due date — last day of the month after the crossing quarter. */
  depositDueBy: string | null;
  /** Balance due with the return (no FUTA deposits are tracked in-app). */
  balanceDue: string;
}

/**
 * Compute the annual 940 worksheet from frozen issued-run entries. FUTA
 * taxable wages follow the statutory per-employee $7,000 cap; the resulting
 * tax is reconciled to the cent against the sum of frozen employer_futa
 * entries (per-paycheck rounding delta documented, same doctrine as the
 * 941's line 7). The net FUTA rate is 6.0% − the year's configured SUTA
 * credit (PAY-18): 5.4% credit → 0.6%; no SUTA paid → 6.0%; a partial
 * credit covers credit-reduction states. The assumption is recorded on the
 * worksheet (sutaCreditRate/futaRate) so a wrong assumption is never silent.
 */
export async function compute940Worksheet(db: Db, year: number): Promise<Worksheet940> {
  const caps = await federalCaps(db, year);
  // PAY-162: the 940 keeps its Number arithmetic (cents move is a follow-up),
  // converting the text sums here exactly as before.
  const byEmployee = new Map(
    [...(await perEmployeeSums(db, year))].map(([id, e]) => [
      id,
      Object.fromEntries(Object.entries(e.sums).map(([k, v]) => [k, Number(v)])),
    ]),
  );

  const line3 = round2([...byEmployee.values()].reduce((acc, e) => acc + (e.gross_pay ?? 0), 0));
  const line7 = round2(
    [...byEmployee.values()].reduce(
      (acc, e) => acc + Math.min(e.gross_pay ?? 0, caps.futaWageCap),
      0,
    ),
  );
  const line8 = round2(line7 * caps.futaRate);
  const line12 = line8; // credit already netted in the rate; no further reduction

  // Frozen-entry truth + the quarterly $500 deposit-liability check: sum the
  // employer_futa entries by pay quarter (entries are the validated truth,
  // same doctrine as the 941 worksheet and the export API). W-2 employees
  // only, matching perEmployeeSums — contractors can never hold payroll runs
  // (runs.ts hard-asserts), but the join keeps this module self-consistent.
  const futaRows = await db
    .select({
      quarter: sql<number>`extract(quarter from ${payrollRuns.payDate})::int`,
      total: sql<string>`sum(${payrollEntries.amount})::numeric(14,2)::text`,
    })
    .from(payrollEntries)
    .innerJoin(payrollRuns, eq(payrollEntries.runId, payrollRuns.id))
    .innerJoin(employees, eq(payrollRuns.employeeId, employees.id))
    .where(
      and(
        eq(payrollEntries.category, "employer_futa"),
        eq(payrollRuns.status, "issued"),
        eq(employees.employmentType, "w2"),
        sql`${payrollRuns.payDate} >= ${`${year}-01-01`}`,
        sql`${payrollRuns.payDate} <= ${`${year}-12-31`}`,
      ),
    )
    .groupBy(sql`extract(quarter from ${payrollRuns.payDate})`);
  const futaPerQuarter = [1, 2, 3, 4].map((q) =>
    round2(Number(futaRows.find((r) => r.quarter === q)?.total ?? "0")),
  );
  const futaEntries = round2(futaPerQuarter.reduce((acc, n) => acc + n, 0));

  let crossed: number | null = null;
  let cumulative = 0;
  for (let q = 1; q <= 4; q++) {
    cumulative = round2(cumulative + (futaPerQuarter[q - 1] ?? 0));
    if (cumulative > 500 && crossed === null) crossed = q;
  }
  // Deposit due the last day of the month following the crossing quarter.
  const depositDueBy =
    crossed === null
      ? null
      : new Date(Date.UTC(year, crossed * 3 + 1, 0)).toISOString().slice(0, 10);

  return {
    form: "940",
    year,
    sutaCreditRate: String(caps.sutaCreditRate),
    futaRate: String(caps.futaRate),
    line3TotalPayments: toMoney(line3),
    line7FutaTaxableWages: toMoney(line7),
    line8FutaTax: toMoney(line8),
    line12TotalFutaTax: toMoney(line12),
    futaTaxPerFrozenEntries: toMoney(futaEntries),
    roundingDelta: toMoney(round2(futaEntries - line12)),
    depositThresholdCrossedQuarter: crossed,
    depositDueBy,
    balanceDue: toMoney(futaEntries),
  };
}

// ---------------------------------------------------------------------------
// W-2 figures (per employee) + W-3 aggregate worksheet
// ---------------------------------------------------------------------------

/** Six null boxes: the W-2's figures are unreadable or negative (never printed). */
interface W2BoxesWithheld {
  box1Cents: null;
  box2Cents: null;
  box3Cents: null;
  box4Cents: null;
  box5Cents: null;
  box6Cents: null;
}

const WITHHELD_BOXES: W2BoxesWithheld = {
  box1Cents: null,
  box2Cents: null,
  box3Cents: null,
  box4Cents: null,
  box5Cents: null,
  box6Cents: null,
};

/** One W-2 state line (boxes 15–17) with where its box 15 ID comes from (never the ID). */
export interface W2FigureLine extends W2StateLine {
  stateIdSource: StateIdSource | null;
  /**
   * PR-3 R3: SHA-256 of the entered ID's stored ciphertext (furnishing hash
   * only; never in an API body), null for the EIN default or no ID.
   */
  stateIdDigest: string | null;
  /** PAY-222 part 2: the owner chose to leave this state's number blank. */
  released?: true;
}

/**
 * Spec 24 (PAY-116): the W-2's state and local lines. Tax years before
 * STATE_BOXES_FROM_YEAR, and W-2s whose boxes are withheld: no lines,
 * formCount 1.
 */
export interface W2StateFields {
  stateLines: W2FigureLine[];
  /** Always [] from Spec 24 (PAY-171 fills it). */
  localLines: W2LocalLine[];
  /** Number of W-2 forms for this employee (two state lines per form). */
  formCount: number;
}

const NO_STATE_LINES: W2StateFields = { stateLines: [], localLines: [], formCount: 1 };

/**
 * One employee's annual W-2 box figures in integer cents — NO PII (PII joins
 * at PDF render). PAY-162: boxes are null when an internal_mismatch or
 * negative_amount issue stands; `issues` carry codes only.
 */
export type W2Figures = {
  employeeId: number;
  legalName: string;
  /** Distinct issued runs in the year (box 4/6 check tolerance). */
  runCount: number;
  issues: W2Issue[];
  /**
   * PAY-222 part 2: the W-2 this employee was given shows a number that is
   * blank here, and nothing else changed: it stays their W-2 (CopyFigures).
   * The figures themselves are those of the filing.
   */
  inForce?: InForceCopy;
  /** PAY-304: prints that don't count (CopyFigures). Never in an API body. */
  notGiven?: readonly string[];
  /** PAY-317: the owner's own copies are on record as given (CopyFigures). Never in an API body. */
  ownCopy?: { corrected: boolean };
  /** PAY-299: which EIN this W-2 shows; no key = the original (company/w2-ein.ts). Never in an API body. */
  einDigest?: string;
  /** PAY-304: box c when it is not the original one (company/w2-employer.ts). Never in an API body. */
  employer?: Employer | undefined;
  /** PAY-304: box c as this W-2 prints it, from the read `employer` comes from. Never in an API body. */
  shownEmployer: Employer;
} & (W2BoxesCents | W2BoxesWithheld) &
  W2StateFields;

/** A W-2 whose boxes can be printed. */
export type ReadableW2Figures = W2Figures & W2BoxesCents;

/** True when any block issue stands (the W-2 cannot be issued). */
export function isW2Blocked(f: Pick<W2Figures, "issues">): boolean {
  return f.issues.some((i) => i.severity === "block");
}

/**
 * PAY-316: with a block on each W-2 whose copy in force can't be read
 * (InForceCopy.unverified), for the owner's list and emails. That copy holds
 * its own employee only: the W-3 and "Mark as filed" use the figures of now, so
 * they decide on the figures without it. No change before 2026.
 */
export function withCopyHolds(year: number, figures: readonly W2Figures[]): W2Figures[] {
  if (year < W2_CONSENT_GATE_FROM_TAX_YEAR) return [...figures];
  const hold: W2Issue = { code: "given_copy_unreadable", severity: "block" };
  return figures.map((f) => (f.inForce?.unverified ? { ...f, issues: [...f.issues, hold] } : f));
}

/** The block issue codes of the given W-2s, deduplicated, in first-seen order. */
export function blockCodes(figures: readonly Pick<W2Figures, "issues">[]): W2IssueCode[] {
  const codes: W2IssueCode[] = [];
  for (const f of figures) {
    for (const i of f.issues) {
      if (i.severity === "block" && !codes.includes(i.code)) codes.push(i.code);
    }
  }
  return codes;
}

/** Boxes and issues for one employee-year; a data defect is contained per employee. */
function figuresFor(
  sums: EmployeeYearSums,
  params: FicaParams,
): Pick<W2Figures, "issues"> & (W2BoxesCents | W2BoxesWithheld) {
  let boxes: W2BoxesCents;
  try {
    boxes = w2Boxes(sums.sums as W2Sums, params);
  } catch (err) {
    if (!(err instanceof AnnualFiguresDefectError)) throw err;
    return { ...WITHHELD_BOXES, issues: [{ code: "internal_mismatch", severity: "block" }] };
  }
  const issues = checkW2Boxes(boxes, sums.runCount, params);
  if (issues.some((i) => i.code === "negative_amount")) return { ...WITHHELD_BOXES, issues };
  return { ...boxes, issues };
}

type ReadDb = Pick<Db, "select">;

/**
 * Spec 24 (PAY-116): run one W-2 decision (perEmployeeSums, the planner
 * inputs, and the state-withholding reconciliation) against ONE snapshot.
 * Under READ COMMITTED each statement sees its own snapshot, so a run issued
 * between two of the reads could make box 1, the state lines and the W-3
 * reconciliation disagree (a false internal_mismatch or
 * reconciliation_mismatch, or a decision on mixed data). A root handle opens
 * a read-only REPEATABLE READ transaction. A caller's transaction is used as
 * it is: markFiled (filings/service.ts fileableRowUnderLock) holds
 * FILING_CLOSE_LOCK there, and opening a second transaction would read
 * outside its lock.
 */
export async function inW2Snapshot<T>(db: ReadDb, fn: (r: ReadDb) => Promise<T>): Promise<T> {
  if (is(db, PgTransaction)) return fn(db);
  const root = db as Partial<Pick<Db, "transaction">>;
  if (typeof root.transaction !== "function") return fn(db);
  return root.transaction((tx) => fn(tx), {
    isolationLevel: "repeatable read",
    accessMode: "read only",
  });
}

/** The planner's per-year inputs (Spec 24 PR-2 loader). */
interface StatePlanContext {
  year: number;
  runs: Map<number, W2StateRun[]>;
  moves: Map<number, { effectiveFrom: string }[]>;
  stateIds: Record<string, StateIdSource | null>;
  /** PR-3 R3: per state, the digest of the entered ID's ciphertext (or null). */
  stateIdDigests: Record<string, string | null>;
  /** The states whose number is left blank (PAY-222 part 2, PAY-304), with why; their source and digest are null. */
  released: Map<string, StateIdBlockCode>;
}

/** The states with tax withheld (or refunded) for the year on any one W-2. */
function taxedStates(runs: StatePlanContext["runs"]): Set<string> {
  const taxed = new Set<string>();
  for (const list of runs.values()) {
    const byState = new Map<string, number>();
    for (const { workState, stateTaxCents } of list) {
      if (workState !== null) {
        byState.set(workState, (byState.get(workState) ?? 0) + stateTaxCents);
      }
    }
    for (const [state, cents] of byState) {
      if (Number.isSafeInteger(cents) && cents !== 0) taxed.add(state);
    }
  }
  return taxed;
}

/** Load the planner inputs of a year ≥ STATE_BOXES_FROM_YEAR; null before it. */
async function statePlanContext(
  db: Pick<Db, "select">,
  year: number,
  ein: W2Ein,
): Promise<StatePlanContext | null> {
  if (year < STATE_BOXES_FROM_YEAR) return null;
  const runs = await loadW2StateRuns(db, year);
  const states = new Set<string>();
  for (const list of runs.values()) {
    for (const r of list) if (r.workState !== null) states.add(r.workState);
  }
  const facts = await stateIdFacts(db, year, [...states], ein);
  const stateIds: Record<string, StateIdSource | null> = {};
  const stateIdDigests: Record<string, string | null> = {};
  const released = await activeReleases(db, year, facts);
  // PAY-304: a filed year takes no number any more, so one left blank when it
  // was recorded holds nothing, also when its tax changed since.
  const taxed = taxedStates(runs);
  for (const [state, fact] of Object.entries(facts)) {
    if (fact.filedBlank && taxed.has(state) && !released.has(state)) {
      released.set(state, "missing_state_id");
    }
    stateIds[state] = released.has(state) ? null : fact.source;
    stateIdDigests[state] = released.has(state) ? null : fact.digest;
  }
  return {
    year,
    runs,
    moves: await loadWorkStateMoves(db, [...runs.keys()]),
    stateIds,
    stateIdDigests,
    released,
  };
}

/** One employee's plan (S24-D1); box 1 = the value printed as box 1. */
function planFor(ctx: StatePlanContext, employeeId: number, box1Cents: number): W2StatePlan {
  return planW2StateLines({
    taxYear: ctx.year,
    runs: ctx.runs.get(employeeId) ?? [],
    box1Cents,
    stateIds: ctx.stateIds,
    // PR-5 (S24-D7) feeds attributions; none exist before it.
    attributions: {},
    moves: ctx.moves.get(employeeId) ?? [],
  });
}

/** A planner line with its box 15 source and R3 digest. */
function figureLine(ctx: StatePlanContext, line: W2StateLine): W2FigureLine {
  return {
    ...line,
    stateIdSource: ctx.stateIds[line.state] ?? null,
    stateIdDigest: ctx.stateIdDigests[line.state] ?? null,
    ...(ctx.released.has(line.state) ? { released: true as const } : {}),
  };
}

/**
 * PAY-222 part 2: a released state's missing number is a warning, not a hold.
 * A W-2 with no tax withheld in the state is held only for a saved number that
 * can't be printed, so its own warning is replaced only then. Any other issue
 * of the state stays.
 */
function releasedIssue(issue: W2Issue, released: StatePlanContext["released"]): W2Issue {
  const reason = issue.state === undefined ? undefined : released.get(issue.state);
  if (issue.state === undefined || reason === undefined) return issue;
  const cleared =
    issue.code === "missing_state_id" ||
    (issue.code === "missing_state_id_zero_tax" && reason !== "missing_state_id");
  return cleared ? { code: "state_id_released", severity: "warn", state: issue.state } : issue;
}

/**
 * Add the state lines to one employee's boxes. A planner internal_mismatch
 * withholds the boxes like PAY-162 and is the only issue (Product Lead
 * ruling 2026-10-04). Withheld boxes → no lines.
 */
function withStateLines(
  boxed: Pick<W2Figures, "issues"> & (W2BoxesCents | W2BoxesWithheld),
  ctx: StatePlanContext | null,
  employeeId: number,
): Pick<W2Figures, "issues"> & (W2BoxesCents | W2BoxesWithheld) & W2StateFields {
  if (ctx === null || boxed.box1Cents === null) return { ...boxed, ...NO_STATE_LINES };
  const plan = planFor(ctx, employeeId, boxed.box1Cents);
  if (plan.issues.some((i) => i.code === "internal_mismatch")) {
    return {
      ...WITHHELD_BOXES,
      issues: [{ code: "internal_mismatch", severity: "block" }],
      ...NO_STATE_LINES,
    };
  }
  return {
    ...boxed,
    issues: [...boxed.issues, ...plan.issues.map((i) => releasedIssue(i, ctx.released))],
    stateLines: plan.lines.map((l) => figureLine(ctx, l)),
    localLines: plan.locals,
    formCount: plan.formCount,
  };
}

/**
 * Spec 24 (PAY-116) A3: every employee's state lines for `year`, from the
 * planner alone (no federal config needed). Employees whose box 1 cannot be
 * read or whose plan is internal_mismatch have none.
 */
export async function w2StateLinesForYear(db: ReadDb, year: number): Promise<W2FigureLine[][]> {
  return [...(await w2StateLinesByEmployee(db, year)).values()];
}

/**
 * w2StateLinesForYear keyed by employee id (Spec 24 (PAY-116) PR-4: the
 * state-ID screen's furnished counts).
 */
export async function w2StateLinesByEmployee(
  db: ReadDb,
  year: number,
): Promise<Map<number, W2FigureLine[]>> {
  return inW2Snapshot(db, (r) => stateLinesIn(r, year));
}

async function stateLinesIn(db: ReadDb, year: number): Promise<Map<number, W2FigureLine[]>> {
  const out = new Map<number, W2FigureLine[]>();
  const ctx = await statePlanContext(db, year, await einOnW2s(db, year));
  if (ctx === null) return out;
  for (const [employeeId, sums] of await perEmployeeSums(db, year)) {
    let box1Cents: number;
    try {
      box1Cents = sumCents(sums.sums.gross_pay);
    } catch (err) {
      if (err instanceof AnnualFiguresDefectError) continue;
      throw err;
    }
    const plan = planFor(ctx, employeeId, box1Cents);
    if (plan.issues.some((i) => i.code === "internal_mismatch")) continue;
    out.set(
      employeeId,
      plan.lines.map((l) => figureLine(ctx, l)),
    );
  }
  return out;
}

/**
 * Annual W-2 figures per W-2 employee from frozen issued-run entries.
 * Contractors never appear (employment_type = 'w2' only). Box 3 applies the
 * pay year's Social Security wage base from tax_config; a year with issued
 * runs and no federal tax_config row throws MissingTaxConfigError (PAY-162).
 * Spec 24 (PAY-116): years ≥ STATE_BOXES_FROM_YEAR add the planner's state
 * lines and issues.
 */
export async function w2FiguresForYear(
  db: ReadDb,
  year: number,
  ein?: W2Ein,
): Promise<W2Figures[]> {
  return inW2Snapshot(db, (r) => figuresIn(r, year, ein));
}

async function figuresIn(db: ReadDb, year: number, shown?: W2Ein): Promise<W2Figures[]> {
  const byEmployee = await perEmployeeSums(db, year);
  const employeeIds = [...byEmployee.keys()];
  if (employeeIds.length === 0) return [];
  const params = await ficaParams(db, year);
  const ein = shown ?? (await einOnW2s(db, year));
  const employer = await employerOnW2s(db, year);
  const ctx = await statePlanContext(db, year, ein);
  const rows = await db
    .select({ id: employees.id, legalName: employees.legalName })
    .from(employees)
    .where(
      sql`${employees.id} IN (${sql.join(
        employeeIds.map((id) => sql`${id}`),
        sql`, `,
      )})`,
    );
  const names = new Map(rows.map((r) => [r.id, r.legalName]));

  const figures: W2Figures[] = [];
  for (const [employeeId, sums] of byEmployee) {
    figures.push({
      employeeId,
      legalName: names.get(employeeId) ?? `#${employeeId}`,
      runCount: sums.runCount,
      ...(ein.digest === null ? {} : { einDigest: ein.digest }),
      ...(employer.mark ? { employer: employer.mark } : {}),
      shownEmployer: employer.shown,
      ...withStateLines(figuresFor(sums, params), ctx, employeeId),
    });
  }
  // Deterministic code-point sort (localeCompare is host-dependent).
  return (await withCopiesInForce(db, year, figures, employer)).sort((a, b) =>
    a.legalName < b.legalName ? -1 : a.legalName > b.legalName ? 1 : 0,
  );
}

/** The states whose box 15 number is blank now: released, filed without one, or none on file. [] before STATE_BOXES_FROM_YEAR. */
export function blankNumberStates(f: Pick<W2Figures, "stateLines">): string[] {
  return f.stateLines.filter((l) => l.stateIdSource === null).map((l) => l.state);
}

/**
 * PAY-222 part 2: mark each W-2 whose given copy shows a number that is blank
 * now and is otherwise the same: a corrected copy is never issued only to
 * blank a number (federal SME ruling 2026-12-22). PAY-299: the same for a copy
 * that shows an EIN put on file after the filing date of a filed year. PAY-304:
 * when nobody knows which EIN was filed, any copy that differs only in its EIN
 * and in blank numbers stands: the app can't say that it is wrong. Box c has its
 * own rule (copyInForce). PAY-317: a W-2 given as it was filed comes before all of
 * that, also while the W-2 of now is on hold or has the same figures. The owner's
 * own copies are marked beside it, and change no copy or hash.
 */
async function withCopiesInForce(
  db: ReadDb,
  year: number,
  figures: W2Figures[],
  employer: YearEmployer,
): Promise<W2Figures[]> {
  const eins = await einsSinceFiled(db, year);
  const notKnown = await einNotRecorded(db, year);
  const ids = figures.map((f) => f.employeeId);
  const given = await latestGivenCopies(db, year, ids, employer);
  const asFiled = await copiesAsFiled(db, year, ids, employer);
  const isFiled = employer.history.filing !== null;
  const ownCopies = isFiled ? await ownCopiesOf(db, ids, year) : new Map<number, OwnCopy>();
  const marked = figures.map((f) => {
    const own = ownCopies.get(f.employeeId);
    return own ? { ...f, ownCopy: { corrected: own.corrected } } : f;
  });
  return marked.map((f) => {
    const linked = asFiled.get(f.employeeId);
    if (linked) return { ...f, inForce: linked };
    const copy = given.get(f.employeeId);
    if (copy === undefined || f.box1Cents === null) return f;
    const inForce = copyInForce(year, copy, f, notKnown ? "not_known" : eins);
    const notGiven = printsLeftOut(year, copy, f, inForce);
    return {
      ...f,
      ...(inForce ? { inForce } : {}),
      ...(notGiven.length > 0 ? { notGiven } : {}),
    };
  });
}

/** PAY-317: the W-2s given as they were filed; none while the year is not filed. */
async function copiesAsFiled(
  db: ReadDb,
  year: number,
  ids: readonly number[],
  employer: YearEmployer,
): Promise<Map<number, InForceCopy>> {
  if (employer.history.filing === null) return new Map();
  const inForce = await linksInForceOf(db, ids, year);
  const proven = await provenCopies(db, year, [...inForce.values()]);
  return new Map(
    [...inForce].map(([employeeId, { boxesHash, corrected, unverified }]) => [
      employeeId,
      {
        boxesHash,
        asFiled: { corrected },
        ...(unverified || !proven.has(employeeId) ? { unverified: true as const } : {}),
      },
    ]),
  );
}

/**
 * PAY-304 (ruling 75): a print of a corrected copy that wasn't marked as given
 * comes after the W-2 they have otherwise, which stays theirs if it still stands.
 */
function copyInForce(
  year: number,
  copy: GivenW2,
  f: ReadableW2Figures,
  eins: ReadonlySet<string | null> | "not_known",
): W2Figures["inForce"] {
  const otherwise = copy.otherwise && copyStays(year, copy.otherwise, f, eins);
  return otherwise ?? copyStays(year, copy, f, eins);
}

/** The prints of `copy` that differ from the W-2 of now in box c alone (countedRows). */
function printsLeftOut(
  year: number,
  copy: GivenW2,
  f: ReadableW2Figures,
  inForce: W2Figures["inForce"],
): string[] {
  const given = [copy, copy.otherwise].find((c) => c && c.boxesHash === inForce?.boxesHash);
  const now = inForce ? given?.figures : f;
  if (!now) return [];
  const plain = (figures: W2HashFigures) =>
    w2FiguresHash(f.employeeId, year, { ...figures, employer: undefined });
  const hash = copyHash(f.employeeId, year, { ...f, inForce });
  return copy.prints
    .filter((p) => p.boxesHash !== hash && plain(p.figures) === plain(now))
    .map((p) => p.boxesHash);
}

/**
 * The given copy when it stays the employee's W-2 although its hash differs
 * from that of `f`. Box c comes first: once called wrong, the copy never stays;
 * otherwise it is left out of what follows. It is compared by value, not by
 * hash: two copies can show the same one with and without the key.
 */
function copyStays(
  year: number,
  copy: GivenW2,
  f: ReadableW2Figures,
  eins: ReadonlySet<string | null> | "not_known",
): W2Figures["inForce"] {
  const { boxesHash, figures: shown } = copy;
  const { employeeId } = f;
  const shows = (figures: ReadableW2Figures) =>
    w2FiguresHash(employeeId, year, figures) === boxesHash;
  if (shows(f)) return undefined;
  // Frozen figures that fail their hash can't tell why the two differ.
  if (copy.employer === null) return { boxesHash, unverified: true };
  if (!copy.employer.stands) return undefined;
  const same = withGivenEmployer(copy, f);
  if (shows(same)) return { boxesHash };
  const onlyEin =
    eins === "not_known"
      ? differsInEinOrBlanks(employeeId, year, copy, same)
      : shown !== null &&
        eins.has(shown.einDigest ?? null) &&
        differsOnlyInEin(employeeId, year, shown, same, new Set(blankNumberStates(f)));
  return onlyEin ? { boxesHash } : keptForNumber(year, copy, same);
}

/** The given W-2 shows a number that is blank now, and nothing else changed. */
function keptForNumber(year: number, copy: GivenW2, f: ReadableW2Figures): W2Figures["inForce"] {
  const { boxesHash } = copy;
  const blank = new Set(blankNumberStates(f));
  if (blank.size === 0) return undefined;
  const check = givenCopyCheck(f.employeeId, year, copy, f, blank);
  if (check === "unverified") return { boxesHash, unverified: true };
  return check === "kept" ? { boxesHash } : undefined;
}

/** The marks of the EINs that replaced the one the year was filed with; none while it is not filed. */
async function einsSinceFiled(db: ReadDb, year: number): Promise<Set<string | null>> {
  const [filing] = await db
    .select({ filedOn: taxFilings.filedOn })
    .from(taxFilings)
    .where(
      and(
        eq(taxFilings.formType, "w2_w3"),
        eq(taxFilings.year, year),
        eq(taxFilings.status, "filed"),
      ),
    )
    .limit(1);
  return filing?.filedOn ? einsAfterFiling(db, year, filing.filedOn, appTz()) : new Set();
}

/** The states whose box 15 number prints: a released number is never decrypted. */
function numberedStates(
  lines: readonly { state: string; stateIdSource: StateIdSource | null }[],
): string[] {
  return [...new Set(lines.filter((l) => l.stateIdSource !== null).map((l) => l.state))];
}

/** The six W-2 boxes as printed ("8000.00"), via formatCents only. */
export function w2BoxStrings(b: W2BoxesCents): {
  box1Wages: string;
  box2FederalWithheld: string;
  box3SsWages: string;
  box4SsTax: string;
  box5MedicareWages: string;
  box6MedicareTax: string;
} {
  return {
    box1Wages: formatCents(b.box1Cents),
    box2FederalWithheld: formatCents(b.box2Cents),
    box3SsWages: formatCents(b.box3Cents),
    box4SsTax: formatCents(b.box4Cents),
    box5MedicareWages: formatCents(b.box5Cents),
    box6MedicareTax: formatCents(b.box6Cents),
  };
}

/** Spec 24 §7: one state's W-3 reconciliation view (R9). */
export interface W3StateRow {
  state: string;
  /** W-2 rows of this state (a null second row counts). */
  w2Lines: number;
  box16: string;
  box17: string;
  /** state_withholding of the issued runs with this work state, pay-date year. */
  runWithholding: string;
  /** Always "0.00" until PR-5 (S24-D7). */
  attributedLegacy: string;
  reconciled: boolean;
}

/** Spec 24 §7: the W-3 state keys (tax years ≥ STATE_BOXES_FROM_YEAR only). */
export interface W3StateSection {
  /** W-3 box c: number of W-2 forms (S24-D12). */
  w2FormCount: number;
  /** One state across all lines, "X" for more, null for none (R6). */
  box15State: string | null;
  box16StateWages: string;
  box17StateTax: string;
  states: W3StateRow[];
  blockedEmployees: number;
}

export interface WorksheetW3 extends Partial<W3StateSection> {
  form: "w2_w3";
  year: number;
  /** Number of W-2 statements summarized. */
  employeeCount: number;
  box1Wages: string;
  box2FederalWithheld: string;
  box3SsWages: string;
  box4SsTax: string;
  box5MedicareWages: string;
  box6MedicareTax: string;
}

/** The readable W-2s, or W2BlockedError when any W-2's figures are withheld. */
function readableFigures(figures: readonly W2Figures[]): ReadableW2Figures[] {
  const withheld = figures.filter((f) => f.box1Cents === null);
  if (withheld.length > 0) throw new W2BlockedError(blockCodes(withheld));
  return figures as ReadableW2Figures[];
}

type StateAcc = { lines: number; b16: number; b17: number };

/** Per-state sums of the printed lines (null = 0) and the year's totals. */
function sumStateLines(figures: readonly ReadableW2Figures[]) {
  const per = new Map<string, StateAcc>();
  let forms = 0;
  let w16 = 0;
  let w17 = 0;
  for (const f of figures) {
    forms += f.formCount;
    for (const l of f.stateLines) {
      const acc = per.get(l.state) ?? { lines: 0, b16: 0, b17: 0 };
      acc.lines += 1;
      acc.b16 += l.box16Cents ?? 0;
      acc.b17 += l.box17Cents ?? 0;
      per.set(l.state, acc);
      w16 += l.box16Cents ?? 0;
      w17 += l.box17Cents ?? 0;
    }
  }
  return { per, forms, w16, w17 };
}

/** W-3 box c and boxes 15–17 (S24-D12, R6), from the printed W-2 lines. */
type W3StateBoxes = Pick<
  W3StateSection,
  "w2FormCount" | "box15State" | "box16StateWages" | "box17StateTax"
>;

function w3StateBoxes(sums: ReturnType<typeof sumStateLines>): W3StateBoxes {
  const { per, forms, w16, w17 } = sums;
  if (!Number.isSafeInteger(w16) || !Number.isSafeInteger(w17)) {
    throw new AnnualFiguresDefectError();
  }
  const lineStates = [...per.keys()];
  return {
    w2FormCount: forms,
    box15State: lineStates.length > 1 ? "X" : (lineStates[0] ?? null),
    box16StateWages: formatCents(w16),
    box17StateTax: formatCents(w17),
  };
}

/**
 * Spec 24 §7 / S24-D10 / S24-D12: W-3 box c, boxes 15–17 and the per-state
 * reconciliation against the issued runs' state withholding (deposits
 * module; deposit status never enters). A state with run withholding but no
 * W-2 line is listed unreconciled (fail closed).
 */
async function w3StateSection(
  db: Pick<Db, "select">,
  year: number,
  figures: readonly ReadableW2Figures[],
  excludeEmployeeIds?: readonly number[],
): Promise<W3StateSection> {
  const sums = sumStateLines(figures);
  const boxes = w3StateBoxes(sums);
  const { per } = sums;
  const runs =
    excludeEmployeeIds === undefined
      ? await stateWithholdingByYear(db, year)
      : await stateWithholdingByYear(db, year, excludeEmployeeIds);
  for (const [state, cents] of runs) {
    if (cents !== 0 && !per.has(state)) per.set(state, { lines: 0, b16: 0, b17: 0 });
  }
  const codes = [...per.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const values = [...per.values()].flatMap((p) => [p.b16, p.b17]);
  if (values.some((v) => !Number.isSafeInteger(v))) throw new AnnualFiguresDefectError();
  return {
    ...boxes,
    states: codes.map((state) => {
      const p = per.get(state) as StateAcc;
      const run = runs.get(state) ?? 0;
      return {
        state,
        w2Lines: p.lines,
        box16: formatCents(p.b16),
        box17: formatCents(p.b17),
        runWithholding: formatCents(run),
        attributedLegacy: "0.00",
        reconciled: p.b17 === run,
      };
    }),
    blockedEmployees: figures.filter(isW2Blocked).length,
  };
}

/**
 * The year's W-3 state section and its year-level reconciliation_mismatch
 * issues (Spec 24 §5, one per unreconciled state). Both empty before
 * STATE_BOXES_FROM_YEAR or with no W-2s. PAY-222 part 2 (R3): the check
 * always runs — while some W-2s have withheld boxes, over the readable W-2s
 * against the issued-run state withholding of every employee but the
 * withheld ones (runs of an employee with no W-2 figure still count:
 * fail-closed, S24-D12); the section shown is then null (the W-3 totals are
 * not known). With every W-2 readable it is the whole-year check, unchanged.
 */
async function yearStateCheck(
  db: Pick<Db, "select">,
  year: number,
  figures: readonly W2Figures[],
): Promise<{ stateSection: W3StateSection | null; yearIssues: W2Issue[] }> {
  if (year < STATE_BOXES_FROM_YEAR || figures.length === 0) {
    return { stateSection: null, yearIssues: [] };
  }
  const readable = figures.filter((f): f is ReadableW2Figures => f.box1Cents !== null);
  if (readable.length === figures.length) {
    const stateSection = await w3StateSection(db, year, readable);
    return { stateSection, yearIssues: yearIssuesOf(stateSection) };
  }
  const withheld = figures.filter((f) => f.box1Cents === null).map((f) => f.employeeId);
  const partial = await w3StateSection(db, year, readable, withheld);
  return { stateSection: null, yearIssues: yearIssuesOf(partial) };
}

/** One reconciliation_mismatch block per unreconciled state of the section. */
function yearIssuesOf(section: W3StateSection): W2Issue[] {
  return section.states
    .filter((s) => !s.reconciled)
    .map((s) => ({ code: "reconciliation_mismatch", severity: "block", state: s.state }));
}

/**
 * Spec 24 (PAY-116) PR-4 (I3): one state's tax check on the admin W-2 list.
 * Admin JSON only. `deposited` is UI-only (S24-D10): never in a worksheet or
 * a hash, and never part of `reconciled`.
 */
export interface W2StateCheck {
  state: string;
  /** Σ box 17 on the year's W-2 lines (a null line counts 0). */
  box17: string;
  /** state_withholding of the issued runs, pay-date year. */
  runWithholding: string;
  /** Always "0.00" until PR-5 (S24-D7). */
  attributedLegacy: string;
  /** Σ tax_deposits rows of the state marked deposited, period start in the year. */
  deposited: string;
  reconciled: boolean;
}

/** The state tax check rows of a year state section ([] for none). */
export async function w2StateChecks(
  db: Pick<Db, "select">,
  year: number,
  section: W3StateSection | null,
): Promise<W2StateCheck[]> {
  if (section === null || section.states.length === 0) return [];
  const deposited = await stateDepositedByYear(db, year);
  return section.states.map((s) => ({
    state: s.state,
    box17: s.box17,
    runWithholding: s.runWithholding,
    attributedLegacy: s.attributedLegacy,
    deposited: formatCents(deposited.get(s.state) ?? 0),
    reconciled: s.reconciled,
  }));
}

/**
 * The year's W-2 figures and year-level issues from one snapshot
 * (inW2Snapshot): the admin list, the W-3 PDF and the block codes decide on
 * both together.
 */
export async function w2FiguresWithYearIssues(
  db: ReadDb,
  year: number,
  opts: { renderChecks?: boolean } = {},
): Promise<{ figures: W2Figures[]; yearIssues: W2Issue[]; stateSection: W3StateSection | null }> {
  return inW2Snapshot(db, async (r) => {
    const figures = await w2FiguresForYear(r, year);
    // Spec 24 (PAY-116) PR-4: the section is returned too, so the admin
    // list's state tax check comes from the same snapshot as the issues.
    const { stateSection, yearIssues } = await yearStateCheck(r, year, figures);
    if (opts.renderChecks === false) return { figures, yearIssues, stateSection };
    return { figures: await withRenderChecks(r, year, figures), yearIssues, stateSection };
  });
}

/**
 * Spec 24 (PAY-116) PR-3 R1/R4/R5: hold every W-2 whose PDF could not print
 * — an EIN that does not decrypt or that nobody can name (ein_unreadable, any
 * year; the EIN the year's W-2s show, PAY-299) and, from
 * STATE_BOXES_FROM_YEAR, a box 15 ID that does not decrypt
 * (state_id_unreadable) or does not fit the form (state_id_too_long). The
 * values are probed and discarded (company/state-ids.ts); the issues carry
 * code, severity and state only. Spec 24 (PAY-116) PR-4: also an employee
 * SSN (ssn_unreadable) or box f address (address_unreadable, the same
 * effective-dated resolution the PDF uses) that does not decrypt — probed
 * only for a year with a bundled W-2 form (a year that cannot print never
 * decrypts an SSN), decrypted and discarded, never logged; those issues
 * carry code and severity only. Every readiness and furnishing path gets
 * its figures with these checks, so no furnishing row or mail exists for
 * such a W-2:
 *  - employeeW2Figures: markFurnishedOnPaper, sendOneW2AvailableNotice
 *    (every recipient, PAY-222 part 2 R5), isMyW2Ready, and in
 *    w2-furnish.ts printableFigures → onlineCopy (onlineHash and
 *    isMyW2Corrected), furnishCorrectionIfNeeded (from
 *    reconcileW2Furnishings and runs.ts applyLateIssueEffects) and
 *    backfillOneInTx (backfillEmployeeYearIfNeeded, backfillW2Furnishings).
 *  - w2FiguresWithYearIssues: the admin W-2 list, yearW2BlockCodes
 *    (w2sIssuable → markFiled, the filings list, and whether
 *    sendW2AvailableNotices records the year notified).
 *  - Directly, after the form check (round 3 L1): w2InputWithBoxes (Copy D,
 *    furnishAndRender for the employee download and admin print packet)
 *    and w3InputFor.
 * Without checks (`renderChecks: false`, or w2FiguresForYear) only to decide
 * the PAY-162 refusals that come before the form check, and to compute the
 * stored W-3 worksheet (w3WithFigures) and backfillOneYear's employee list
 * (each employee then goes through backfillOneInTx).
 */
async function withRenderChecks(
  db: ReadDb,
  year: number,
  figures: W2Figures[],
): Promise<W2Figures[]> {
  if (figures.length === 0) return figures;
  const key = fieldKey();
  const ein = await einOnW2s(db, year);
  const einOk = !ein.unknown && einReadable(ein.stored, key);
  const states = numberedStates(figures.flatMap((f) => f.stateLines));
  // A year without a bundled form prints nothing (form_not_available): only
  // readability is checked then.
  const fits = (id: string) => !hasTemplate(year, "fw2") || stateIdFitsForm(year, id);
  const problems =
    year >= STATE_BOXES_FROM_YEAR
      ? await probeStateIds(db, key, year, states, fits, ein)
      : new Map<string, never>();
  const pii = hasTemplate(year, "fw2")
    ? await probeEmployeePii(
        db,
        key,
        year,
        figures.map((f) => f.employeeId),
      )
    : new Map<number, W2Issue[]>();
  return figures.map((f) => {
    const extra: W2Issue[] = [];
    if (!einOk) extra.push({ code: "ein_unreadable", severity: "block" });
    extra.push(...(pii.get(f.employeeId) ?? []));
    for (const state of new Set(f.stateLines.map((l) => l.state))) {
      const problem = problems.get(state);
      // An IL/NY default whose EIN does not decrypt: the EIN issue covers it.
      if (problem === undefined || problem === "ein_unreadable") continue;
      extra.push({ code: problem, severity: "block", state });
    }
    return extra.length === 0 ? f : { ...f, issues: [...f.issues, ...extra] };
  });
}

/**
 * Spec 24 (PAY-116) PR-4: per employee, ssn_unreadable when the stored SSN
 * does not decrypt and address_unreadable when the box f address (current
 * value or a history value it resolves through) does not decrypt. One
 * batched employees read; every value is decrypted and discarded — never
 * stored, returned, logged or hashed (the PR-3 probe exception, extended to
 * employee PII by the PR-4 security condition). Employees with no issue are
 * absent from the map.
 */
async function probeEmployeePii(
  db: ReadDb,
  key: string,
  year: number,
  employeeIds: readonly number[],
): Promise<Map<number, W2Issue[]>> {
  const out = new Map<number, W2Issue[]>();
  if (employeeIds.length === 0) return out;
  const rows = await db
    .select({ id: employees.id, taxId: employees.taxId })
    .from(employees)
    .where(inArray(employees.id, [...employeeIds]));
  for (const row of rows) {
    const issues = [...ssnIssues(row.taxId, key), ...(await addressIssues(db, row.id, year, key))];
    if (issues.length > 0) out.set(row.id, issues);
  }
  return out;
}

/** [ssn_unreadable] when a stored SSN does not decrypt; the value is discarded. */
function ssnIssues(taxId: string | null, key: string): W2Issue[] {
  if (!taxId) return [];
  try {
    decryptSsn(taxId, key);
    return [];
  } catch (err) {
    if (!(err instanceof SsnUnreadableError)) throw err;
    return [{ code: "ssn_unreadable", severity: "block" }];
  }
}

/** [address_unreadable] when the box f address does not decrypt; the value is discarded. */
async function addressIssues(
  db: ReadDb,
  employeeId: number,
  year: number,
  key: string,
): Promise<W2Issue[]> {
  try {
    await w2EmployeeAddressAt(db, employeeId, year, key);
    return [];
  } catch (err) {
    if (!(err instanceof AddressUnreadableError)) throw err;
    return [{ code: "address_unreadable", severity: "block" }];
  }
}

/**
 * W-3 transmittal worksheet — the box-by-box aggregate across all W-2s,
 * exact integer sums (PAY-162; keys and value strings unchanged). Throws
 * W2BlockedError while any W-2 has internal_mismatch / negative_amount, so
 * the stored worksheet is not refreshed until the defect is gone. Spec 24:
 * years ≥ STATE_BOXES_FROM_YEAR add the state keys; earlier years are
 * byte-identical (W15).
 */
export async function computeW3Worksheet(db: ReadDb, year: number): Promise<WorksheetW3> {
  return (await w3WithFigures(db, year)).worksheet;
}

/**
 * PAY-236: the W-3 worksheet together with the per-employee figures it was
 * added up from — one read of the figures, in one snapshot (inW2Snapshot), so
 * the two always agree. PAY-299: `ein` is the EIN the W-2s are filed with, when
 * it may not be the one on file.
 */
export async function w3WithFigures(
  db: ReadDb,
  year: number,
  ein?: W2Ein,
): Promise<{ worksheet: WorksheetW3; figures: ReadableW2Figures[] }> {
  return inW2Snapshot(db, async (r) => {
    const figures = readableFigures(await w2FiguresForYear(r, year, ein));
    return { worksheet: await w3WorksheetOf(r, year, figures), figures };
  });
}

async function w3WorksheetOf(
  db: ReadDb,
  year: number,
  figures: readonly ReadableW2Figures[],
): Promise<WorksheetW3> {
  const totals = w3Totals(figures);
  const base: WorksheetW3 = {
    form: "w2_w3",
    year,
    employeeCount: totals.employeeCount,
    ...w2BoxStrings(totals),
  };
  if (year < STATE_BOXES_FROM_YEAR) return base;
  return { ...base, ...(await w3StateSection(db, year, figures)) };
}

// ---------------------------------------------------------------------------
// Refresh + sync (daily tick, alongside the quarterly 941 sync)
// ---------------------------------------------------------------------------

/**
 * Recompute and persist the worksheet for an UNFILED annual filing. Returns
 * true when the stored worksheet changed. Filed rows are frozen forever (the
 * caller checks status, same as the 941 path).
 */
export async function refreshAnnualWorksheet(db: Db | Tx, filing: TaxFilingRow): Promise<boolean> {
  let worksheet: Worksheet940 | WorksheetW3;
  if (filing.formType === "940") {
    worksheet = await compute940Worksheet(db, filing.year);
  } else {
    // PAY-162: no refresh while the year's figures cannot be computed — the
    // stored worksheet and hash stay exactly as they were.
    try {
      worksheet = await computeW3Worksheet(db, filing.year);
    } catch (err) {
      if (err instanceof W2BlockedError) return false;
      if (err instanceof MissingTaxConfigError || err instanceof AnnualFiguresDefectError) {
        // Fixed messages only (year, or no detail) — sync never stops here.
        console.warn(`[filings] W-3 worksheet not refreshed: ${err.message}`);
        return false;
      }
      throw err;
    }
  }
  const hash = worksheetHash(worksheet);
  if (hash === filing.worksheetHash) return false;
  // PAY-162: `filing` may be a stale read — a mark-filed that committed
  // since then must never have its frozen worksheet overwritten.
  const updated = await db
    .update(taxFilings)
    .set({ worksheet, worksheetHash: hash, updatedAt: new Date() })
    .where(and(eq(taxFilings.id, filing.id), ne(taxFilings.status, "filed")))
    .returning({ id: taxFilings.id });
  return updated.length > 0;
}

export interface AnnualSyncResult {
  created: number;
  refreshed: number;
}

/**
 * Create (when missing) + refresh one annual filing row; filed rows freeze.
 * `opts.status` is the status a NEW row gets; an existing not_started row is
 * promoted to ready when the caller says the year has closed (PAY-22).
 */
export async function upsertAnnualFiling(
  db: Db,
  formType: "940" | "w2_w3",
  year: number,
  opts: { status: "not_started" | "ready"; createdBy?: string },
): Promise<AnnualSyncResult> {
  const existing = await db
    .select()
    .from(taxFilings)
    .where(
      and(eq(taxFilings.formType, formType), eq(taxFilings.year, year), eq(taxFilings.quarter, 0)),
    )
    .limit(1);
  let row = existing[0];
  let created = 0;
  if (!row) {
    const inserted = await db
      .insert(taxFilings)
      .values({
        formType,
        year,
        quarter: 0,
        dueDate: annualDueDate(year),
        status: opts.status,
        createdBy: opts.createdBy ?? "scheduler",
      })
      .returning();
    row = inserted[0];
    if (!row) throw new Error("tax_filings insert returned no row");
    created = 1;
  } else if (row.status === "not_started" && opts.status === "ready") {
    // Year closed since the row was created in-year (PAY-22): promote to
    // ready — the same gate as the W-2 availability date (Jan 1, year + 1).
    const updated = await db
      .update(taxFilings)
      .set({ status: "ready", updatedAt: new Date() })
      .where(eq(taxFilings.id, row.id))
      .returning();
    row = updated[0] ?? row;
  }
  const refreshed = row.status !== "filed" && (await refreshAnnualWorksheet(db, row)) ? 1 : 0;
  return { created, refreshed };
}

/**
 * Upsert annual tax_filings rows for every calendar year with issued payroll
 * (quarter 0, due Jan 31 of the following year), then refresh unfiled
 * worksheets. Idempotent: the (form_type, year, quarter) unique constraint
 * is the belt.
 *
 * PAY-22: the 940 row exists IN-YEAR as not_started — its live worksheet is
 * the FUTA deposit-liability monitor (the $500 crossing quarter surfaces the
 * moment it happens), so it cannot wait for year-end. It promotes to ready
 * on January 1 of the following year, the same gate as W-2 availability
 * (w2AvailableOn). The w2_w3 row intentionally stays year-close-only: W-2s
 * are never furnished before year-end (w2InputFor / listMyW2Years /
 * sendW2AvailableNotices all gate on Jan 1), so an in-year w2_w3 row would
 * be an unactionable shell.
 */
export async function syncAnnualFilings(
  deps: Deps,
  opts: { today?: string } = {},
): Promise<AnnualSyncResult> {
  const { db } = deps;
  const today = opts.today ?? todayIso();
  const years = await db
    .selectDistinct({ year: sql<number>`extract(year from ${payrollRuns.payDate})::int` })
    .from(payrollRuns)
    .where(eq(payrollRuns.status, "issued"));

  const result: AnnualSyncResult = { created: 0, refreshed: 0 };
  for (const { year } of years) {
    const yearClosed = isW2Available(year, today); // today >= Jan 1 of year + 1
    const plan: Array<{ formType: "940" | "w2_w3"; status: "not_started" | "ready" }> = yearClosed
      ? [
          { formType: "940", status: "ready" },
          { formType: "w2_w3", status: "ready" },
        ]
      : [{ formType: "940", status: "not_started" }];
    for (const { formType, status } of plan) {
      const r = await upsertAnnualFiling(db, formType, year, { status });
      result.created += r.created;
      result.refreshed += r.refreshed;
    }
  }
  return result;
}

// ---------------------------------------------------------------------------
// PDF input assembly (PII decrypted HERE, at render time only)
// ---------------------------------------------------------------------------

/** 9 decrypted digits → "123-45-6789" (anything else passes through). */
function formatSsn(plain: string): string {
  return /^(\d{3})(\d{2})(\d{4})$/.exec(plain)?.slice(1).join("-") ?? plain;
}

/** Decrypt an employee SSN; SsnUnreadableError (no value, no cause) on failure (PR-4). */
function decryptSsn(stored: string, key: string): string {
  try {
    return decryptField(stored, key);
  } catch {
    throw new SsnUnreadableError();
  }
}

/** Decrypt the company EIN; EinUnreadableError (no value, no cause) on failure (R4). */
function decryptEin(stored: string, key: string): string {
  try {
    return decryptField(stored, key);
  } catch {
    throw new EinUnreadableError();
  }
}

/**
 * Company header for official IRS forms: legal name, decrypted EIN, address.
 * PR-3 R4: an EIN that does not decrypt throws EinUnreadableError (W-2/W-3
 * paths: 409 ein_unreadable). PAY-299, PAY-304: `shown` is the stored EIN and
 * the name and address of the W-2 or W-3 being printed; Forms 940 and 941 leave
 * it out and print the ones on file.
 */
export async function employerBlock(
  db: Pick<Db, "select">,
  config: AppConfig,
  shown?: { ein: string | null; employer: Employer },
): Promise<{ legalName: string; ein: string | null; address: FormAddress | null }> {
  const { ein, employer } = shown ?? (await employerOnFile(db));
  return {
    legalName: employer.name,
    ein: ein ? decryptEin(ein, config.encryptionKey) : null,
    address: employer.address,
  };
}

async function employerOnFile(
  db: Pick<Db, "select">,
): Promise<{ ein: string | null; employer: Employer }> {
  const [row] = await db.select().from(company).limit(1);
  return {
    ein: row?.ein ?? null,
    employer: { name: row?.legalName ?? "Unknown", address: asAddress(row?.address) },
  };
}

/** What a W-2 PDF prints from: boxes 1-6 in cents, the state and local lines, the form count. */
export interface W2PrintFigures extends W2BoxesCents, EinMark {
  formCount: number;
  stateLines: readonly {
    state: string;
    box16Cents: number | null;
    box17Cents: number | null;
    form: number;
    row: number;
  }[];
  localLines: readonly W2LocalLine[];
}

/**
 * The box 15 ID of each state (decrypted, render time only; null = blank).
 * `ein` is the stored EIN the W-2 shows, for the IL/NY default.
 * StateIdUnreadableError / EinUnreadableError when a value does not decrypt.
 */
export type Box15Resolver = (
  states: readonly string[],
  ein: string | null,
) => Promise<Map<string, string | null>>;

/** The W-2's state and local lines as the PDF prints them (IDs decrypted by `box15`). */
async function pdfLines(
  figures: W2PrintFigures,
  box15: Box15Resolver,
  ein: string | null,
): Promise<{ stateLines: W2StateLineInput[]; localLines: W2LocalLineInput[] }> {
  // Render time only. A value that does not decrypt throws
  // StateIdUnreadableError / EinUnreadableError (409, never a 500).
  const ids = await box15(
    figures.stateLines.map((l) => l.state),
    ein,
  );
  return {
    stateLines: figures.stateLines.map((l) => ({
      state: l.state,
      stateId: ids.get(l.state) ?? null,
      box16: l.box16Cents === null ? null : formatCents(l.box16Cents),
      box17: l.box17Cents === null ? null : formatCents(l.box17Cents),
      form: l.form,
      // A frozen version's row is a stored integer; the renderer refuses
      // anything but 1 or 2 (W2FormLinesError, 409).
      row: l.row as 1 | 2,
    })),
    localLines: figures.localLines.map((l) => ({
      locality: l.locality,
      box18: formatCents(l.box18Cents),
      box19: formatCents(l.box19Cents),
      form: l.form,
      row: l.row,
    })),
  };
}

/** A W-2 PDF input with the integer-cent figures it was built from (PAY-206 hash). */
export interface W2InputWithBoxes {
  input: W2Input;
  boxes: ReadableW2Figures;
}

/**
 * Assemble the full W-2 PDF input for one employee/year — figures from frozen
 * entries, PII decrypted at this point only. Throws invalid_transition before
 * the January availability gate; not_found when the employee has no W-2 for
 * the year (no issued runs, or a contractor). PAY-206: `deps.db` may be a
 * transaction holding the employee lock; the boxes come back in cents.
 * Spec 24 (PAY-116) PR-3: + the state lines (box 15 IDs decrypted here),
 * local lines and form count; none before STATE_BOXES_FROM_YEAR.
 */
export async function w2InputWithBoxes(
  deps: { db: Pick<Db, "select">; config: AppConfig },
  employeeId: number,
  year: number,
  opts: { today?: string; requireBundledForm?: boolean } = {},
): Promise<W2InputWithBoxes> {
  const { db, config } = deps;
  if (!isW2Available(year, opts.today ?? localDate(new Date(), config.appTz))) {
    throw new FilingServiceError(
      "invalid_transition",
      `W-2 for ${year} becomes available on ${w2AvailableOn(year)}`,
    );
  }
  // PAY-162 order: missing config / not found / blocked figures first (no
  // decrypt), then the form check — PDF callers stop there when the year
  // has no official form, before any PII is read or decrypted, including
  // the PR-3 render-check probes (round 3 L1) — then the render checks.
  const figures = readableBoxes(
    await employeeW2Figures(db, employeeId, year, { renderChecks: false }),
  );
  if (opts.requireBundledForm && !hasTemplate(year, "fw2")) throw new FormNotAvailableError(year);
  const boxes = readableBoxes((await withRenderChecks(db, year, [figures]))[0] as W2Figures);
  const box15: Box15Resolver = (_states, stored) =>
    resolveStateIds(db, config.encryptionKey, year, numberedStates(boxes.stateLines), { stored });
  const { shownEmployer } = boxes;
  const input = await w2InputFromFigures(deps, employeeId, year, boxes, box15, shownEmployer);
  return { input, boxes };
}

/** PAY-317: who a W-2 was filed for and by; the SSN and EIN as stored (encrypted). */
export interface W2Identity {
  legalName: string;
  ssn: string;
  ein: string;
  /** Box f prints the address in effect on this ISO date. */
  addressAsOf: string;
  /** As it was on file then: the time of the print. Absent: as it is on file now. */
  addressKnownAt?: Date | undefined;
}

/**
 * PAY-223 (brief §5.3): the W-2 PDF input for `figures` — the current
 * figures (w2InputWithBoxes) or a frozen version's. Identity fields (box a
 * SSN, box e name, box f address) come from current data and are decrypted
 * here, at render time only (D-1); box 15 comes from `box15`. PAY-304: box c is
 * `employer`, read together with what the hash says about it.
 * PAY-299: box b (and the IL/NY default) is the EIN the figures name, read
 * once, so the PDF agrees with their hash even when the EIN changes meanwhile;
 * W2EinUnknownError when nobody can tell which it is. not_found when the
 * employee row is gone. PAY-317: `as` prints the W-2 as it was filed instead: that
 * name, SSN and EIN, and the address in effect on the day of the print.
 */
export async function w2InputFromFigures(
  deps: { db: Pick<Db, "select">; config: AppConfig },
  employeeId: number,
  year: number,
  figures: W2PrintFigures,
  box15: Box15Resolver,
  employer: Employer,
  as?: W2Identity,
): Promise<W2Input> {
  const { db, config } = deps;
  const rows = await db.select().from(employees).where(eq(employees.id, employeeId)).limit(1);
  const employee = rows[0];
  if (!employee) throw new FilingServiceError("not_found", `employee ${employeeId} not found`);

  // Box f (PAY-20): the mailing address effective Dec 31 of the tax year,
  // falling back to the residential address effective at the same date —
  // both resolved through the effective-dated change-request history.
  // Spec 24 (PAY-116) PR-4: a decrypt failure here (after the probe passed)
  // is a typed hold — AddressUnreadableError / SsnUnreadableError, 409.
  const boxFAddress = as
    ? await w2AddressOn(db, employeeId, as.addressAsOf, config.encryptionKey, as.addressKnownAt)
    : await w2EmployeeAddressAt(db, employeeId, year, config.encryptionKey);
  const ein = as ? as.ein : await einOfFigures(db, year, figures.einDigest ?? null);
  const { legalName, ssn } = as ?? { legalName: employee.legalName, ssn: employee.taxId };

  return {
    taxYear: year,
    employer: await employerBlock(db, config, { ein, employer }),
    employee: {
      legalName,
      ssn: ssn ? formatSsn(decryptSsn(ssn, config.encryptionKey)) : null,
      address: asAddress(boxFAddress),
    },
    // Box d control number = the employee ID (D5).
    controlNumber: String(employee.id),
    ...w2BoxStrings(figures),
    ...(await pdfLines(figures, box15, ein)),
    formCount: figures.formCount,
  };
}

/** w2InputWithBoxes, the PDF input only. */
export async function w2InputFor(
  deps: Deps,
  employeeId: number,
  year: number,
  opts: { today?: string; requireBundledForm?: boolean } = {},
): Promise<W2Input> {
  return (await w2InputWithBoxes(deps, employeeId, year, opts)).input;
}

/** One employee's W-2 figures for the year; not_found when there is none. */
export async function employeeW2Figures(
  db: Pick<Db, "select">,
  employeeId: number,
  year: number,
  opts: { renderChecks?: boolean } = {},
): Promise<W2Figures> {
  const figures = (await w2FiguresForYear(db, year)).find((f) => f.employeeId === employeeId);
  if (!figures) {
    throw new FilingServiceError("not_found", `no W-2 for employee ${employeeId} in ${year}`);
  }
  if (opts.renderChecks === false) return figures;
  return (await withRenderChecks(db, year, [figures]))[0] as W2Figures;
}

/** PAY-162: the figures of a W-2 that may be issued, or W2BlockedError. */
export function readableBoxes(figures: W2Figures): ReadableW2Figures {
  if (isW2Blocked(figures) || figures.box1Cents === null) {
    throw new W2BlockedError(blockCodes([figures]));
  }
  return figures;
}

/**
 * Spec 24 (PAY-116) PR-3: W-3 box c and boxes 15–19 for a year with state
 * boxes. Box 15 (iw2w3 2026): one state → its code and the employer's state
 * ID (decrypted here, render time only); more than one → "X" and no ID.
 * No state line → boxes 15–17 blank. Boxes 18–19 stay blank (Spec 25).
 */
async function w3StateInput(
  deps: Deps,
  year: number,
  figures: readonly ReadableW2Figures[],
  ein: W2Ein,
): Promise<Partial<W3Input>> {
  const boxes = w3StateBoxes(sumStateLines(figures));
  const local = { box18LocalWages: null, box19LocalTax: null };
  const state = boxes.box15State;
  if (state === null) {
    return {
      w2FormCount: boxes.w2FormCount,
      box15State: null,
      box15StateId: null,
      box16StateWages: null,
      box17StateTax: null,
      ...local,
    };
  }
  const numbered = state === "X" ? [] : numberedStates(figures.flatMap((f) => f.stateLines));
  const ids = await resolveStateIds(deps.db, deps.config.encryptionKey, year, numbered, ein);
  return { ...boxes, box15StateId: ids.get(state) ?? null, ...local };
}

/** Assemble the W-3 transmittal PDF input (admin-only; company PII only). */
export async function w3InputFor(
  deps: Deps,
  year: number,
  opts: { today?: string; requireBundledForm?: boolean } = {},
): Promise<W3Input> {
  const { db, config } = deps;
  if (!isW2Available(year, opts.today ?? localDate(new Date(), config.appTz))) {
    throw new FilingServiceError(
      "invalid_transition",
      `W-3 for ${year} becomes available on ${w2AvailableOn(year)}`,
    );
  }
  // PAY-162 order: figures and their blocks first (no decrypt), then the
  // form check (before any PII is read or decrypted, round 3 L1), then the
  // PR-3 render checks.
  const { figures, yearIssues } = await w2FiguresWithYearIssues(db, year, {
    renderChecks: false,
  });
  if (figures.length === 0) {
    throw new FilingServiceError("not_found", `no W-2s for ${year}`);
  }
  // PAY-162: no W-3 while any W-2 of the year is blocked.
  const blocked = blockCodes(figures);
  if (blocked.length > 0) throw new W2BlockedError(blocked);
  // Spec 24 (PAY-116) R9: no W-3 while a state does not reconcile.
  if (yearIssues.length > 0) {
    throw new W2BlockedError(["reconciliation_mismatch"]);
  }
  if (opts.requireBundledForm && !hasTemplate(year, "fw3")) throw new FormNotAvailableError(year);
  const checked = await withRenderChecks(db, year, figures);
  const unprintable = blockCodes(checked);
  if (unprintable.length > 0) throw new W2BlockedError(unprintable);
  const readable = readableFigures(checked);
  // The same on every W-2 of the year (one read of the figures).
  const [{ shownEmployer: employer }] = readable as [ReadableW2Figures];
  const totals = w3Totals(readable);
  // One read for box e and box 15.
  const ein = await einOnW2s(db, year);
  if (ein.unknown) throw new W2BlockedError(["ein_unreadable"]);
  return {
    taxYear: year,
    employer: await employerBlock(db, config, { ein: ein.stored, employer }),
    employeeCount: totals.employeeCount,
    ...w2BoxStrings(totals),
    ...(year < STATE_BOXES_FROM_YEAR ? {} : await w3StateInput(deps, year, readable, ein)),
  };
}

// ---------------------------------------------------------------------------
// Employee self-service queries
// ---------------------------------------------------------------------------

/** Tax years with an issued run of one employee. */
async function myEmployeeIssuedYears(db: Pick<Db, "selectDistinct">, employeeId: number) {
  const rows = await db
    .selectDistinct({ year: sql<number>`extract(year from ${payrollRuns.payDate})::int` })
    .from(payrollRuns)
    .where(and(eq(payrollRuns.employeeId, employeeId), eq(payrollRuns.status, "issued")));
  return rows.map((r) => r.year);
}

/** Tax years with an issued run of the user's W-2 employee record (any availability). */
async function myIssuedYears(db: Db, userId: string): Promise<number[]> {
  const employeeRows = await db
    .select({ id: employees.id })
    .from(employees)
    .where(and(eq(employees.userId, userId), eq(employees.employmentType, "w2")))
    .limit(1);
  const employee = employeeRows[0];
  if (!employee) return [];
  const rows = await db
    .selectDistinct({ year: sql<number>`extract(year from ${payrollRuns.payDate})::int` })
    .from(payrollRuns)
    .where(and(eq(payrollRuns.employeeId, employee.id), eq(payrollRuns.status, "issued")));
  return rows.map((r) => r.year);
}

/**
 * W-2 years available to this user RIGHT NOW: their own issued runs, gated
 * to January of the following year, newest first.
 */
export async function listMyW2Years(db: Db, userId: string, today: string): Promise<number[]> {
  return (await myIssuedYears(db, userId))
    .filter((year) => isW2Available(year, today))
    .sort((a, b) => b - a);
}

/**
 * PAY-208 (2.2b, OD5): the latest tax year with issued runs for this user
 * whose W-2 is not available yet (null when none) — so the consent prompt
 * shows before January.
 */
export async function myUpcomingW2Year(
  db: Db,
  userId: string,
  today: string,
): Promise<number | null> {
  const upcoming = (await myIssuedYears(db, userId)).filter((y) => !isW2Available(y, today));
  return upcoming.length > 0 ? Math.max(...upcoming) : null;
}

// ---------------------------------------------------------------------------
// W-2 availability notices (employee email, once per tax year)
// ---------------------------------------------------------------------------

const W2_NOTIFIED_YEARS_KEY = "w2_available_notified_years";

/**
 * The tax years whose w2_available notice already went out. PAY-206: no
 * longer the w2_changed gate (that is the w2_furnishings record); read once
 * by the furnishing backfill.
 */
export async function notifiedYears(db: Pick<Db, "select">): Promise<number[]> {
  const rows = await db
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(eq(appSettings.key, W2_NOTIFIED_YEARS_KEY))
    .limit(1);
  const value = rows[0]?.value;
  return Array.isArray(value) ? value.filter((n): n is number => Number.isInteger(n)) : [];
}

interface NoticeRecipient {
  userId: string;
  employeeId: number;
  status: string;
}

/** W-2 employees (with a user account) who have issued runs in the year. */
async function w2RecipientsForYear(
  db: Pick<Db, "selectDistinct">,
  year: number,
  employeeId?: number,
): Promise<NoticeRecipient[]> {
  const rows = await db
    .selectDistinct({
      userId: employees.userId,
      employeeId: employees.id,
      status: employees.status,
    })
    .from(payrollRuns)
    .innerJoin(employees, eq(payrollRuns.employeeId, employees.id))
    .where(
      and(
        eq(payrollRuns.status, "issued"),
        eq(employees.employmentType, "w2"),
        sql`${payrollRuns.payDate} >= ${`${year}-01-01`}`,
        sql`${payrollRuns.payDate} <= ${`${year}-12-31`}`,
        sql`${employees.userId} IS NOT NULL`,
        ...(employeeId === undefined ? [] : [eq(employees.id, employeeId)]),
      ),
    )
    .orderBy(employees.id);
  return rows.flatMap((r) =>
    r.userId === null ? [] : [{ userId: r.userId, employeeId: r.employeeId, status: r.status }],
  );
}

/** The outbox marker of a year notice (one per recipient per year). */
function yearNoticeMarker(year: number): string {
  return `<!-- w2-available:${year} -->`;
}

/** True when the user's year notice for `year` is already in the outbox. */
async function yearNoticeQueued(
  db: Pick<Db, "select">,
  userId: string,
  year: number,
): Promise<boolean> {
  const rows = await db
    .select({ id: emailOutbox.id })
    .from(emailOutbox)
    .where(
      and(
        eq(emailOutbox.userId, userId),
        eq(emailOutbox.eventType, EVENT_TYPE.w2Available),
        like(emailOutbox.bodyHtml, `%${yearNoticeMarker(year)}%`),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

/** What every year notice of one run renders with. */
interface NoticeContext {
  ctx: TemplateContext;
  contact: W2Contact | null;
  contactReady: boolean;
}

async function noticeContext(db: Db, config: AppConfig): Promise<NoticeContext> {
  const { contact, ready } = await readW2Contact(db);
  return { ctx: await templateContext(db, config), contact, contactReady: ready };
}

/** How a year run (sendW2AvailableNotices) treats its recipients; null: a late consent (furnishAfterConsent). */
interface YearRun {
  today: string;
  /** A year already notified: only recipients not yet given a W-2. */
  onlyNew: boolean;
  /** PAY-295: and of those only the ones on the electronic channel. */
  electronicOnly: boolean;
}

/**
 * PAY-295: which legal notice a year run owes an electronic recipient whose
 * W-2 is ready. "ready": w2_available. An earlier copy with other figures
 * makes it a corrected W-2: in an open year the daily reconcile sends that
 * notice ("skipped"); in a filed year it sends only an owed box c correction,
 * so the run sends this one ("changed"). Once the year is filed, a W-2 that
 * differs from the filing goes to nobody ("skipped", not "held": it may never
 * match again, so it must not keep the year un-notified; waitingOnline still
 * looks at it daily). PAY-316: the same goes for a late consent (`run` null),
 * except for a copy they have with a corrected EIN (hasCopyWithNewEin).
 */
async function legalNoticeKind(
  tx: Db,
  year: number,
  figures: ReadableW2Figures,
  rows: readonly FurnishingRow[],
  run: YearRun | null,
): Promise<"ready" | "changed" | "skipped"> {
  if (year < W2_CONSENT_GATE_FROM_TAX_YEAR) return "ready";
  const filed = await filedYearOf(tx, year);
  const differs = filed !== null && (await filedMismatches(tx, filed, [figures])).size > 0;
  if (run === null) {
    const postable = !differs || (await hasCopyWithNewEin(tx, year, figures, rows));
    return postable ? "ready" : "skipped";
  }
  if (differs) return "skipped";
  const hash = copyHash(figures.employeeId, year, figures);
  if (!isCorrected(countedRows(rows, figures), hash, hashVersionFor(year))) return "ready";
  const own = figures.ownCopy !== undefined;
  const owed =
    filed !== null && !wasGiven(rows, year, true, own) && !pastLastNotice(year, run.today);
  return owed ? "changed" : "skipped";
}

/** The year run leaves this recipient out, whatever their W-2 says; a late consent (`run` null) never does. */
async function leftOut(
  tx: Db,
  recipient: NoticeRecipient,
  year: number,
  run: YearRun | null,
  { consented, given }: { consented: boolean; given: boolean },
): Promise<boolean> {
  if (run === null) return false;
  if (run.onlyNew && given) return true;
  if (run.electronicOnly && !consented) return true;
  // PAY-295 (B5): the notice names the last day online, so none goes out after it.
  if (run.onlyNew && consented && pastLastNotice(year, run.today)) return true;
  if (consented && !given) return false;
  return yearNoticeQueued(tx, recipient.userId, year);
}

/** After the last day the year's W-2s are online (from W2_CONSENT_GATE_FROM_TAX_YEAR). */
function pastLastNotice(year: number, today: string): boolean {
  return year >= W2_CONSENT_GATE_FROM_TAX_YEAR && today > electronicW2AccessThrough(year);
}

/** The W-2 is not on hold: readable, no block, and any copy in force passes its check. */
export function canBeGiven(f: W2Figures): f is ReadableW2Figures {
  return f.box1Cents !== null && !isW2Blocked(f) && !f.inForce?.unverified;
}

/** The "your W-2 is ready" mail: the legal notice, or the paper courtesy one. */
function readyMail(
  notice: NoticeContext,
  year: number,
  recipient: NoticeRecipient,
  consented: boolean,
) {
  const { subject, html } = tplW2Available(notice.ctx, {
    taxYear: year,
    consented,
    contact: notice.contact,
    canSwitchOnline: recipient.status === "active" && notice.contactReady,
  });
  const bodyHtml = `${html}${yearNoticeMarker(year)}`;
  return { eventType: EVENT_TYPE.w2Available, subject, bodyHtml };
}

/** The legal notice of a corrected W-2 posted online on `today`. */
function changedMail(notice: NoticeContext, year: number, today?: string) {
  const { subject, html } = tplW2Changed(notice.ctx, {
    taxYear: year,
    consented: true,
    accessThrough: electronicW2AccessThrough(year, today),
  });
  return { eventType: EVENT_TYPE.w2Changed, subject, bodyHtml: html };
}

/**
 * One recipient's year notice, in its own transaction under the employee
 * lock. PAY-206 (R2) + PAY-208 (26 CFR 31.6051-1(j)(5)): a recipient whose
 * electronic channel covers the year (electronicW2Channel: a consent on
 * terms that cover it, a login, status active) is furnished the current
 * figures (portal_notice) and gets the legal notice (IMPORTANT subject,
 * access and print). Anyone else gets the paper courtesy notice and nothing
 * is furnished (they cannot download). Review round D6: a consented
 * recipient whose latest portal_notice already carries the current figures
 * (a rerun after a partial failure) is skipped — no row, no mail; round 3
 * R2: so is a paper recipient whose year notice is already in the outbox.
 * PAY-222 part 2: the recipient's own W-2 is read with the render checks,
 * paper recipients too (R5); a blocked one is "held" — no furnishing row, no
 * mail (R1). In a year run any recipient whose year notice is already queued
 * is skipped, consented ones too, so a figure change after that notice goes
 * through the w2_changed path, not a second "ready" mail. The exception: an
 * electronic recipient not given the W-2 (wasGiven) had only the paper
 * courtesy notice, so the legal notice is still due; its portal_notice row
 * then stops a repeat.
 */
async function sendOneW2AvailableNotice(
  db: Db,
  recipient: NoticeRecipient,
  year: number,
  notice: NoticeContext,
  run: YearRun | null,
): Promise<NoticeOutcome> {
  return db.transaction(async (tx) => {
    await lockEmployee(tx, recipient.employeeId);
    const consented = (await electronicW2Channel(tx, [recipient.employeeId], year)).has(
      recipient.employeeId,
    );
    const rows = await furnishingRows(tx, recipient.employeeId, year);
    const own = (await ownCopiesOf(tx, [recipient.employeeId], year)).size > 0;
    const given = wasGiven(rows, year, consented, own);
    if (await leftOut(tx, recipient, year, run, { consented, given })) return "skipped";
    const figures = await recipientFigures(tx, recipient.employeeId, year);
    if (figures === null) return "skipped";
    if (!canBeGiven(figures)) return "held";
    const kind = consented ? await legalNoticeKind(tx, year, figures, rows, run) : "ready";
    if (kind === "skipped") return kind;
    if (!(await recordNotice(tx, recipient, year, figures, consented))) return "skipped";
    const mail =
      kind === "changed"
        ? changedMail(notice, year, run?.today)
        : readyMail(notice, year, recipient, consented);
    await tx.insert(emailOutbox).values({ userId: recipient.userId, ...mail });
    return "sent";
  });
}

/**
 * Records that this recipient is being told, or false when they already
 * were. A consented recipient is furnished the current figures
 * (portal_notice; false when the latest row already carries them, or when it
 * may not match what was filed: PAY-304, recordFurnishing). Round 3
 * R2: a paper recipient has no furnishing row to dedupe on, so the outbox
 * marker is the record that they already got the year's notice.
 */
async function recordNotice(
  tx: Db,
  recipient: NoticeRecipient,
  year: number,
  figures: ReadableW2Figures,
  consented: boolean,
): Promise<boolean> {
  if (!consented) return !(await yearNoticeQueued(tx, recipient.userId, year));
  const { inserted } = await furnishCurrent(tx, {
    employeeId: recipient.employeeId,
    taxYear: year,
    figures,
    method: "portal_notice",
    actorId: null,
  });
  return inserted;
}

/**
 * A recipient's W-2 of the year with the render checks, or null when they
 * have none: a recipient is anyone with an issued W-2 run in the year, and
 * one whose runs carry no W-2 entries has no W-2 to tell them about (not a
 * failure, so it does not stop the year from being notified). PAY-317: null too
 * once they were given the W-2 as it was filed (isSettled), on hold or not and on
 * both channels: nothing makes another notice due.
 */
async function recipientFigures(
  db: ReadDb,
  employeeId: number,
  year: number,
): Promise<W2Figures | null> {
  const own = (await w2FiguresForYear(db, year)).find((f) => f.employeeId === employeeId);
  if (own === undefined || isSettled(own)) return null;
  return (await withRenderChecks(db, year, [own]))[0] ?? null;
}

/** What one recipient's year notice did. */
type NoticeOutcome = "sent" | "skipped" | "held";

/**
 * The year notice to each of `recipients`. PAY-206 review round D5/D6: one
 * failing recipient is rolled back, logged by class and skipped; the caller
 * then leaves the year un-notified so the next tick retries it (recipients
 * already notified are skipped then). PAY-222 part 2 (R4): a held recipient
 * is not a failure — it is counted, not logged, and also leaves the year
 * un-notified, so a later tick mails it once the hold clears.
 */
async function sendYearNotices(
  db: Db,
  year: number,
  notice: NoticeContext,
  recipients: readonly NoticeRecipient[],
  run: YearRun,
): Promise<{ sent: number; failed: number; held: number }> {
  const out = { sent: 0, failed: 0, held: 0 };
  for (const recipient of recipients) {
    try {
      const outcome = await sendOneW2AvailableNotice(db, recipient, year, notice, run);
      if (outcome === "sent") out.sent += 1;
      if (outcome === "held") out.held += 1;
    } catch (err) {
      out.failed += 1;
      console.error(`[filings] W-2 notices: one ${year} recipient failed (${errorClass(err)})`);
    }
  }
  return out;
}

/**
 * PAY-208 (2.2a): an employee who agrees (or agrees again) after the year
 * notice went out is furnished then: for each year from the gate year that
 * is available (company-local date), still inside its access window, with
 * issued runs for the employee, a ready W-2, and whose notice went out
 * (notified, or this employee's notice already queued by a run still in
 * progress — C-L5), the consented year notice runs now
 * (portal_notice + IMPORTANT mail; furnishCurrent dedupes, so a year
 * already furnished online mails nothing). A failure is logged by error
 * class only and the agreement stands (no scheduler retry yet, brief O3).
 */
export async function furnishAfterConsent(
  deps: Deps,
  employeeId: number,
  today: string = localDate(new Date(), deps.config.appTz),
): Promise<{ sent: number; failed: number }> {
  const { db, config } = deps;
  let sent = 0;
  let failed = 0;
  const notified = await notifiedYears(db);
  const years = (await myEmployeeIssuedYears(db, employeeId)).filter(
    (y) =>
      y >= W2_CONSENT_GATE_FROM_TAX_YEAR &&
      isW2Available(y, today) &&
      today <= electronicW2AccessThrough(y),
  );
  if (years.length === 0) return { sent, failed };
  const notice = await noticeContext(db, config);
  for (const year of years) {
    try {
      const recipient = (await w2RecipientsForYear(db, year, employeeId))[0];
      if (!recipient || !(await isMyW2Ready(db, employeeId, year))) continue;
      // C-L5: the year's notice went out — recorded as notified, or (a run
      // still in progress) this employee's notice is already queued. A year
      // not yet noticed at all is left to the run (T15b).
      if (!notified.includes(year) && !(await yearNoticeQueued(db, recipient.userId, year))) {
        continue;
      }
      const outcome = await sendOneW2AvailableNotice(db, recipient, year, notice, null);
      if (outcome === "sent") sent += 1;
    } catch (err) {
      failed += 1;
      console.error(`[filings] W-2 late consent: one ${year} notice failed (${errorClass(err)})`);
    }
  }
  return { sent, failed };
}

/** PAY-162: every W-2 of the year computes and none is blocked. */
async function w2sIssuable(db: Db, year: number): Promise<boolean> {
  // PAY-162: no notice while the year's official W-2 form is not bundled —
  // the employee could not download it.
  if (!hasTemplate(year, "fw2")) return false;
  try {
    return (await yearW2BlockCodes(db, year)).length === 0;
  } catch (err) {
    if (err instanceof MissingTaxConfigError) return false;
    throw err;
  }
}

/**
 * PAY-222 part 2 (R2): what holds every W-2 of the year, so no one gets the
 * year notice — the year's official W-2 form is not bundled, its federal tax
 * settings are missing, its figures cannot be computed, or a state's tax does
 * not match the issued runs (reconciliation_mismatch). Empty: each W-2 is
 * decided on its own (R1).
 */
async function yearHoldReasons(
  db: Db,
  year: number,
): Promise<
  ("form_not_available" | "missing_tax_config" | "figures_unreadable" | "reconciliation_mismatch")[]
> {
  if (!hasTemplate(year, "fw2")) return ["form_not_available"];
  try {
    const { yearIssues } = await w2FiguresWithYearIssues(db, year, { renderChecks: false });
    return yearIssues.length > 0 ? ["reconciliation_mismatch"] : [];
  } catch (err) {
    if (err instanceof MissingTaxConfigError) return ["missing_tax_config"];
    if (err instanceof AnnualFiguresDefectError) return ["figures_unreadable"];
    throw err;
  }
}

/** True when the year's notice waits for everyone: a year-level reason (R2), or any blocked W-2 before STATE_BOXES_FROM_YEAR. */
async function yearNoticeHeld(db: Db, year: number): Promise<boolean> {
  if (year < STATE_BOXES_FROM_YEAR) return !(await w2sIssuable(db, year));
  return (await yearHoldReasons(db, year)).length > 0;
}

/**
 * PAY-162: the block codes standing on any W-2 of the year (empty when every
 * W-2 is issuable). Unreadable config figures count as internal_mismatch.
 * Spec 24: a year-level reconciliation_mismatch adds that code (it holds the
 * W-3 and the notice, S24-D11). MissingTaxConfigError propagates — callers
 * report it on its own.
 */
export async function yearW2BlockCodes(
  db: Pick<Db, "select">,
  year: number,
): Promise<W2IssueCode[]> {
  try {
    const { figures, yearIssues } = await w2FiguresWithYearIssues(db, year);
    const codes = blockCodes(figures);
    if (yearIssues.length > 0) codes.push("reconciliation_mismatch");
    return codes;
  } catch (err) {
    if (err instanceof AnnualFiguresDefectError) return ["internal_mismatch"];
    throw err;
  }
}

/**
 * PAY-162 (D2): the employee's W-2 of now can go out — it computes, is not on
 * hold, and the year's official form is bundled. A bare boolean: no reason
 * codes. Whether they can download one: myW2FormCount (w2-furnish.ts).
 */
export async function isMyW2Ready(db: Db, employeeId: number, year: number): Promise<boolean> {
  if (!hasTemplate(year, "fw2")) return false;
  try {
    return canBeGiven(await employeeW2Figures(db, employeeId, year));
  } catch (err) {
    if (
      err instanceof MissingTaxConfigError ||
      err instanceof AnnualFiguresDefectError ||
      (err instanceof FilingServiceError && err.code === "not_found")
    ) {
      return false;
    }
    throw err;
  }
}

/**
 * PAY-295: the recipients of a year already notified who were not given their
 * W-2 and are on the electronic channel, while the notice may still go out.
 * Their W-2 was on hold, or did not exist, when the year was notified. Reads
 * no figures, so a day with nobody waiting stays cheap.
 */
async function waitingOnline(
  db: Db,
  year: number,
  recipients: readonly NoticeRecipient[],
  today: string,
): Promise<NoticeRecipient[]> {
  if (year < W2_CONSENT_GATE_FROM_TAX_YEAR || pastLastNotice(year, today)) return [];
  const ids = recipients.map((r) => r.employeeId);
  const waiting = new Set(await electronicNotGiven(db, ids, year));
  return recipients.filter((r) => waiting.has(r.employeeId));
}

/** Who a run of the year is for, and how it treats them; no recipients in a notified year: nothing to do. */
async function yearRunOf(
  db: Db,
  year: number,
  today: string,
  onlyNew: boolean,
): Promise<{ run: YearRun; recipients: NoticeRecipient[] }> {
  const recipients = await w2RecipientsForYear(db, year);
  const electronicOnly = onlyNew && (await statesEverReleased(db, year)).size === 0;
  return {
    run: { today, onlyNew, electronicOnly },
    recipients: electronicOnly ? await waitingOnline(db, year, recipients, today) : recipients,
  };
}

/**
 * Mail every W-2 employee when their W-2 for a tax year becomes available
 * (January of the following year). Fires at most once per year per employee:
 * notified years persist in app_settings. Content rules hold — the email
 * states the tax year and "log in to download", never amounts or SSN.
 * PAY-206: each consented recipient's notice records a portal_notice
 * furnishing in the same transaction (sendOneW2AvailableNotice). PAY-208:
 * the consented notice carries the (j)(5)(i) IMPORTANT subject; everyone
 * else gets the paper courtesy notice. Always on (not a workflow toggle).
 * PAY-222 part 2: a notified year with a state-number release runs again for
 * employees not yet given a W-2 (wasGiven): theirs was on hold when the year
 * was notified. PAY-295: without a release it runs again too, for electronic
 * employees only, through the last day online (waitingOnline).
 */
export async function sendW2AvailableNotices(
  deps: Deps,
  opts: { today?: string } = {},
): Promise<{ sent: number }> {
  const { db, config } = deps;
  // PAY-208: the company-local date (Jan 1 in the company's time zone).
  const today = opts.today ?? localDate(new Date(), config.appTz);
  const notified = await notifiedYears(db);

  const years = await db
    .selectDistinct({ year: sql<number>`extract(year from ${payrollRuns.payDate})::int` })
    .from(payrollRuns)
    .where(eq(payrollRuns.status, "issued"));

  const notice = await noticeContext(db, config);

  let sent = 0;
  for (const { year } of years) {
    if (!isW2Available(year, today)) continue;
    const alreadyNotified = notified.includes(year);
    const { run, recipients } = await yearRunOf(db, year, today, alreadyNotified);
    if (alreadyNotified && recipients.length === 0) continue;
    // PAY-162 / PAY-222 part 2: a year-level reason holds everyone's notice
    // (before STATE_BOXES_FROM_YEAR, any blocked W-2 still does); otherwise
    // only a blocked employee waits (R1). A later tick sends once resolved.
    if (await yearNoticeHeld(db, year)) continue;
    const out = await sendYearNotices(db, year, notice, recipients, run);
    sent += out.sent;
    if (alreadyNotified) continue;
    // R4: the year is notified once every W-2 of it went out — no failure,
    // no held recipient, and no blocked W-2 left (an employee without a
    // login is never a recipient, but their W-2 still holds the year).
    if (out.failed > 0 || out.held > 0 || !(await w2sIssuable(db, year))) continue;
    notified.push(year);
    await db
      .insert(appSettings)
      .values({ key: W2_NOTIFIED_YEARS_KEY, value: notified, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: [appSettings.key],
        set: { value: notified, updatedAt: new Date() },
      });
  }
  return { sent };
}
