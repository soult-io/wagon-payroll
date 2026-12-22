/**
 * Monthly tax deposits (PAY-9 federal, PAY-47 state) — computed schedule,
 * due-date reminders, deposit tracking. Record-only (D3): EFTPS has no API,
 * so the app computes the amount, reminds admins, and records the deposit
 * date + confirmation number; the payment itself always happens on
 * eftps.gov (or the state equivalent).
 *
 * Monthly-depositor rule: the federal deposit for a month = employee
 * federal_withholding + social_security + medicare + employer_social_security
 * + employer_medicare across ISSUED payroll runs with pay_date in that month
 * (frozen entry snapshots, never live config — recomputation reproduces the
 * same amount to the cent). employer_futa is Form 940, out of scope. Due the
 * 15th of the following month, rolled forward off weekends (federal-holiday
 * roll deferred, V1).
 *
 * State rows (PAY-47): one row per work state per month from the frozen run
 * snapshots (inputs.state.workState), amount = the month's state_withholding
 * sum for that state; states with zero withholding get no row. Same due-date
 * convention V1 (15th of the following month, informational — real per-state
 * schedules differ and are a future refinement). The (jurisdiction,
 * period_start) unique constraint makes the daily sync idempotent.
 *
 * All business logic lives here and is integration-tested WITHOUT pg-boss
 * (which needs a real Postgres) — payroll/scheduler.ts only wires the queue.
 */

import { and, asc, desc, eq, inArray, lt, ne, notInArray, sql, type SQLWrapper } from "drizzle-orm";
import {
  appSettings,
  auditEvents,
  emailOutbox,
  employees,
  payrollEntries,
  payrollRuns,
  stateDepositSchedules,
  taxDeposits,
} from "@payroll/db";
import { formatCents, formatMoney, parseCents, stateName } from "@payroll/shared";
import {
  EVENT_TYPE,
  taxDepositDue as tplTaxDepositDue,
  taxDepositShortfall as tplTaxDepositShortfall,
  taxDepositShortfallCancelled as tplTaxDepositShortfallCancelled,
  taxDepositSyncFailed as tplTaxDepositSyncFailed,
  type TemplateContext,
} from "@payroll/notifications";
import type { Db } from "../db.js";
import type { AppConfig } from "../config.js";
import { templateContext } from "../notify/outbox.js";
import { adminUserIds } from "../notify/admins.js";
import { filingDueDate } from "../filings/shared.js";
import {
  dueDateFor,
  periodLabel,
  periodStartFor,
  quarterOfMonth,
  stateDueDateFor,
  statePeriodStartFor,
  type PeriodKind,
  type StateSchedule,
} from "./periods.js";
import {
  planFederalQuarter,
  type FederalMonthInput,
  type FederalQuarterPlan,
} from "./federal-quarter.js";
import {
  nextSeq,
  PlanInputError,
  planStateQuarter,
  type DepositCredit,
  type LiveDepositRow,
  type QuarterPlan,
} from "./transition.js";

export {
  dueDateFor,
  periodLabel,
  periodStartFor,
  quarterOfMonth,
  stateDueDateFor,
  statePeriodStartFor,
  type PeriodKind,
  type StateSchedule,
};

export interface TaxDepositWithPeriodKind extends TaxDepositRow {
  periodKind: PeriodKind;
}

export type TaxDepositRow = typeof taxDeposits.$inferSelect;

/**
 * Spec 23 §5: a "live" deposit row is any row that has not been replaced by a
 * period transition. EVERY total, list or sum over tax_deposits must filter
 * on this fragment — superseded rows are kept for audit and are never counted.
 */
export const liveDeposit = sql`${taxDeposits.status} <> 'superseded'`;

/** The stored period_kind column, narrowed (the DB check keeps it to these two). */
export function withPeriodKind(row: TaxDepositRow): TaxDepositWithPeriodKind {
  return { ...row, periodKind: row.periodKind === "quarter" ? "quarter" : "month" };
}

/** PAY-36 — detail payload for GET /api/admin/tax-deposits/:id. */
interface DepositDetailBase {
  deposit: TaxDepositWithPeriodKind;
  breakdown: { category: string; amount: string }[];
  runs: { publicId: string; payDate: string; employeeName: string; amount: string }[];
}

/** A deposited row counted against this row's period (spec 23 §7). */
export interface DepositCreditRow {
  depositId: number;
  periodStart: string;
  periodKind: PeriodKind;
  depositedOn: string;
  /** The whole payment. */
  amount: string;
  /** The part of the payment counted toward THIS row (≤ amount). */
  applied: string;
}

/** PAY-36 detail + PAY-91 transition fields. All money as "0.00" strings. */
export interface DepositDetailRow extends DepositDetailBase {
  /** The unit's liability for this row's period (month or quarter). */
  liability: string;
  credits: DepositCreditRow[];
  /** Unit overpayment (D6); "0.00" normally. The explanatory note may use it on any row. */
  overpaid: string;
  /** True on the one row per state-quarter that carries the "Overpaid" chip. */
  overpaidAnchor: boolean;
  /** True when the period's payments could not be worked out (data error). */
  paymentsUnavailable: boolean;
  /** Superseded rows only: the live rows that replaced it. */
  replacedBy: { id: number; periodStart: string; periodKind: PeriodKind }[];
  /** PAY-193: the period's OTHER live rows (same jurisdiction, period, kind), seq ascending. */
  siblings: DepositSibling[];
  /**
   * PAY-193: what is already deposited toward this row's period — federal: Σ
   * deposited siblings with a lower seq; state: the planner's credits (+ the month's own
   * deposited rows on a month row).
   */
  alreadyDeposited: string;
  /** PAY-193: Σ open (pending/overdue) siblings with a lower seq. */
  stillOwedEarlier: string;
  /**
   * PAY-193: on a seq 0 row, the lowest-seq open seq > 0 row and Σ the period's
   * non-deposited seq > 0 rows; null when none or 0.00, and on seq > 0 rows.
   */
  additionalDeposit: { id: number; amount: string } | null;
  /** PAY-193: federal rows — the Form 941 due date of the row's quarter; null for state rows. */
  form941DueDate: string | null;
}

export interface DepositSibling {
  id: number;
  seq: number;
  status: string;
  amount: string;
}

/** Live tax deposit row as listed (spec 23 §7: `overpaid` drives the list chip). */
export interface TaxDepositListRow extends TaxDepositWithPeriodKind {
  /** The state-quarter's overpayment — on its latest-period (anchor) row only; else "0.00". */
  overpaid: string;
  /** True when the period's payments could not be worked out (data error). */
  paymentsUnavailable: boolean;
}

export class DepositServiceError extends Error {
  constructor(
    public code: "not_found" | "invalid_input" | "invalid_transition",
    message: string,
  ) {
    super(message);
  }
}

interface Deps {
  db: Db;
  config: AppConfig;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Entry categories summed into the monthly deposit (NOT employer_futa). */
export const DEPOSIT_CATEGORIES = [
  "federal_withholding",
  "social_security",
  "medicare",
  "employer_social_security",
  "employer_medicare",
] as const;

/** D1: default reminder offsets (days before the due date) — the 10th + due day. */
export const DEFAULT_REMINDER_OFFSETS: readonly number[] = [5, 0];
export const REMINDER_OFFSETS_SETTING_KEY = "tax_deposit_reminder_offsets";
export const REMINDER_OFFSET_MAX = 30;
export const REMINDER_OFFSET_MAX_ENTRIES = 10;

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

/** UTC-safe day arithmetic on ISO dates (no server-local timezone leakage). */
function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * The deposit amount for a month: the five deposit categories summed across
 * ISSUED runs with pay_date in the month. Draft/void/awaiting runs never
 * count. NUMERIC sum in SQL — exact decimal math, no floats, to the cent.
 */
export async function computeDepositAmount(
  db: Pick<Db, "select">,
  year: number,
  month: number,
): Promise<string> {
  const periodStart = periodStartFor(year, month);
  const rows = await db
    .select({
      total: sql<string>`coalesce(sum(${payrollEntries.amount}), 0)::numeric(12,2)::text`,
    })
    .from(payrollEntries)
    .innerJoin(payrollRuns, eq(payrollEntries.runId, payrollRuns.id))
    .where(
      and(
        eq(payrollRuns.status, "issued"),
        sql`date_trunc('month', ${payrollRuns.payDate})::date = ${periodStart}::date`,
        sql`${payrollEntries.category} IN (${sql.join(
          DEPOSIT_CATEGORIES.map((c) => sql`${c}`),
          sql`, `,
        )})`,
      ),
    );
  return rows[0]?.total ?? "0.00";
}

// ---------------------------------------------------------------------------
// Reminder-offsets setting (D1 — admin-editable, app_settings key/value row)
// ---------------------------------------------------------------------------

function isValidOffsets(value: unknown): value is number[] {
  return (
    Array.isArray(value) &&
    value.length >= 1 &&
    value.length <= REMINDER_OFFSET_MAX_ENTRIES &&
    value.every((n) => Number.isInteger(n) && n >= 0 && n <= REMINDER_OFFSET_MAX)
  );
}

/** Stored offsets, or the D1 default [5, 0] when no row exists yet. */
export async function getReminderOffsets(db: Db): Promise<number[]> {
  const rows = await db
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(eq(appSettings.key, REMINDER_OFFSETS_SETTING_KEY))
    .limit(1);
  const value = rows[0]?.value;
  return isValidOffsets(value) ? [...value].sort((a, b) => b - a) : [...DEFAULT_REMINDER_OFFSETS];
}

/** Persist a new reminder schedule (audit-logged like every admin mutation). */
export async function setReminderOffsets(
  deps: Deps,
  offsets: number[],
  actorId: string,
): Promise<number[]> {
  const { db } = deps;
  if (!isValidOffsets(offsets)) {
    throw new DepositServiceError(
      "invalid_input",
      `offsets must be 1-${REMINDER_OFFSET_MAX_ENTRIES} integers between 0 and ${REMINDER_OFFSET_MAX}`,
    );
  }
  const normalized = [...new Set(offsets)].sort((a, b) => b - a);
  const before = await getReminderOffsets(db);
  await db.transaction(async (tx) => {
    await tx
      .insert(appSettings)
      .values({ key: REMINDER_OFFSETS_SETTING_KEY, value: normalized, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: [appSettings.key],
        set: { value: normalized, updatedAt: new Date() },
      });
    await tx.insert(auditEvents).values({
      actorId,
      action: "settings.tax_deposit_reminders",
      entity: "app_settings",
      entityId: REMINDER_OFFSETS_SETTING_KEY,
      before: { offsets: before },
      after: { offsets: normalized },
    });
  });
  return normalized;
}

function toStateSchedule(row: typeof stateDepositSchedules.$inferSelect): StateSchedule {
  const frequency = row.frequency as "monthly" | "quarterly";
  return {
    frequency,
    dueDay: row.dueDay,
  };
}

/** Load all state deposit schedules into a Map keyed by "stateCode:taxYear". */
async function loadStateSchedules(db: Pick<Db, "select">): Promise<Map<string, StateSchedule>> {
  const rows = await db.select().from(stateDepositSchedules);
  const map = new Map<string, StateSchedule>();
  for (const row of rows) {
    const key = `${row.stateCode}:${row.taxYear}`;
    map.set(key, toStateSchedule(row));
  }
  return map;
}

// ---------------------------------------------------------------------------
// Deposit sync (daily tick) — federal upsert + state period planner (PAY-91)
// ---------------------------------------------------------------------------

export interface SyncResult {
  created: number;
  recomputed: number;
  flippedOverdue: number;
  /** PAY-91: rows replaced by a monthly <-> quarterly period transition. */
  superseded: number;
  /** PAY-91: state units skipped because their data could not be planned. */
  failedUnits: number;
}

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** PAY-193 D9.6: the audit row written for every shortfall insert (seq > 0). */
async function auditShortfall(
  db: Tx,
  actorId: string,
  id: number,
  row: {
    jurisdiction: string;
    periodStart: string;
    periodKind: PeriodKind;
    seq: number;
    cents: number;
  },
): Promise<void> {
  await db.insert(auditEvents).values({
    actorId,
    action: "tax_deposit.shortfall_created",
    entity: "tax_deposit",
    entityId: String(id),
    after: {
      jurisdiction: row.jurisdiction,
      periodStart: row.periodStart,
      periodKind: row.periodKind,
      seq: row.seq,
      cents: row.cents,
    },
  });
}

/**
 * PAY-193: one email_outbox row per active admin for a new shortfall row
 * (seq > 0). No amounts; "already past its due date" when inserted overdue;
 * "was made" when an earlier row of the period is deposited, else "was
 * already due". The mail runs in its own savepoint: a failure writes no mail
 * rows, is logged (jurisdiction only), and never loses the deposit row, its
 * audit row, or the sync.
 */
async function mailShortfall(
  db: Tx,
  config: AppConfig,
  row: {
    jurisdiction: string;
    periodStart: string;
    periodKind: PeriodKind;
    overdue: boolean;
    earlierDeposited: boolean;
  },
): Promise<void> {
  try {
    await db.transaction(async (sp) => {
      const ctx = await templateContext(sp, config);
      const rendered = tplTaxDepositShortfall(ctx, {
        jurisdictionLabel: stateName(row.jurisdiction),
        periodLabel: periodLabel(row.periodStart, row.periodKind),
        overdue: row.overdue,
        earlierDeposited: row.earlierDeposited,
      });
      const userIds = await adminUserIds(sp);
      if (userIds.length === 0) return;
      await sp.insert(emailOutbox).values(
        userIds.map((userId) => ({
          userId,
          eventType: EVENT_TYPE.taxDepositShortfall,
          subject: rendered.subject,
          bodyHtml: rendered.html,
        })),
      );
    });
  } catch (err) {
    console.warn(
      `[deposits] shortfall mail for ${row.jurisdiction} ${row.periodStart} failed (${failureCode(err)})`,
    );
  }
}

/**
 * A deposit row a sync inserted, or (`flipped`) an existing open row it
 * flipped or raised overdue on the late-issue path.
 */
interface FlaggedRow {
  seq: number;
  status: string;
  flipped?: boolean;
}

/** PAY-226: the reason recorded on every quarter-netting supersession. */
export const QUARTER_NETTING_REASON =
  "covered by deposits for the same quarter (IRC 6656(e); Pub 15 (2026) §11)";

/** PAY-226 R2-3: the reason for a superseded row whose month has L = 0 and D = 0. */
export const NO_LIABILITY_REASON = "no liability for the month";

const OPEN_STATUSES = ["pending", "overdue"];

/** The quarter's inputs: live federal month rows by month, and the planner's months. */
interface FederalQuarterState {
  liveBy: Map<string, TaxDepositRow[]>;
  monthsIn: FederalMonthInput[];
}

/** What a quarter plan writes, decided before any write. */
interface FederalQuarterWrites {
  supersede: TaxDepositRow[];
  /** Months whose mailed (seq > 0) row is cancelled outright (target 0). */
  cancelled: string[];
  updates: { row: TaxDepositRow; cents: number; status: "pending" | "overdue" }[];
  inserts: { periodStart: string; seq: number; cents: number; status: string }[];
}

/**
 * Months of the quarter with an issued run or a live federal month row:
 * L = the month's liability, D = Σ live deposited rows (any deposited_on).
 */
async function loadFederalQuarter(
  db: Tx,
  year: number,
  quarter: number,
): Promise<FederalQuarterState> {
  const first = periodStartFor(year, (quarter - 1) * 3 + 1);
  const runMonths = await db
    .selectDistinct({
      periodStart: sql<string>`to_char(date_trunc('month', ${payrollRuns.payDate})::date, 'YYYY-MM-DD')`,
    })
    .from(payrollRuns)
    .where(
      and(
        eq(payrollRuns.status, "issued"),
        sql`date_trunc('quarter', ${payrollRuns.payDate})::date = ${first}::date`,
      ),
    );
  const liveRows = await db
    .select()
    .from(taxDeposits)
    .where(
      and(
        eq(taxDeposits.jurisdiction, "federal"),
        eq(taxDeposits.periodKind, "month"),
        sql`date_trunc('quarter', ${taxDeposits.periodStart})::date = ${first}::date`,
        liveDeposit,
      ),
    )
    .orderBy(asc(taxDeposits.seq), asc(taxDeposits.id));

  const liveBy = new Map<string, TaxDepositRow[]>();
  for (const r of liveRows) liveBy.set(r.periodStart, [...(liveBy.get(r.periodStart) ?? []), r]);
  const runSet = new Set(runMonths.map((r) => r.periodStart));
  const monthsIn: FederalMonthInput[] = [];
  for (let month = (quarter - 1) * 3 + 1; month <= quarter * 3; month += 1) {
    const periodStart = periodStartFor(year, month);
    const live = liveBy.get(periodStart) ?? [];
    if (!runSet.has(periodStart) && live.length === 0) continue;
    const depositedCents = live
      .filter((r) => r.status === "deposited")
      .reduce((s, r) => s + parseCents(r.amount), 0);
    monthsIn.push({
      periodStart,
      liabilityCents: parseCents(await computeDepositAmount(db, year, month)),
      depositedCents,
    });
  }
  return { liveBy, monthsIn };
}

/** The new status of the open row kept for a month with something to pay. */
function keptStatus(
  row: TaxDepositRow,
  planned: "pending" | "overdue",
  lateIssue: boolean,
): "pending" | "overdue" {
  // R2-1: the daily tick never changes the status here — its flip step
  // marks pending rows overdue by their stored due date, and an overdue row
  // never goes back to pending (no flip-flop when a stored due date differs
  // from dueDateFor). Only the late-issue path decides status itself (EF-8d).
  if (!lateIssue) return row.status === "overdue" ? "overdue" : "pending";
  return planned;
}

/** Pure: the writes that make the live rows match the plan (PAY-226 rule 6). */
function federalQuarterWrites(
  plan: FederalQuarterPlan,
  liveBy: Map<string, TaxDepositRow[]>,
  lateIssue: boolean,
): FederalQuarterWrites {
  const w: FederalQuarterWrites = { supersede: [], cancelled: [], updates: [], inserts: [] };
  for (const m of plan.months) {
    const live = liveBy.get(m.periodStart) ?? [];
    const open = live.filter((r) => OPEN_STATUSES.includes(r.status));
    if (m.status === "none") {
      w.supersede.push(...open);
      if (open.some((r) => r.seq > 0)) w.cancelled.push(m.periodStart);
      continue;
    }
    // Open rows are seq-ascending: keep the lowest, supersede the others.
    const [keep, ...others] = open;
    w.supersede.push(...others);
    if (keep) {
      w.updates.push({
        row: keep,
        cents: m.targetCents,
        status: keptStatus(keep, m.status, lateIssue),
      });
      continue;
    }
    const seq = nextSeq(live);
    // A month's first row is inserted pending by the tick (its flip step
    // marks it overdue); a shortfall row, or the late issue, uses the plan.
    const status = seq === 0 && !lateIssue ? "pending" : m.status;
    w.inserts.push({ periodStart: m.periodStart, seq, cents: m.targetCents, status });
  }
  return w;
}

/**
 * Federal (PAY-9, PAY-193 D9.6, PAY-226): one quarter of federal month rows,
 * planned by `planFederalQuarter` — deposits net within the 941 quarter (IRC
 * 6656(e)(1); Pub 15 (2026) §11). Months = those of the quarter with an
 * issued run or a live row. Only `deposited` rows count as paid; open
 * (pending/overdue) rows are recalculated. Per month:
 *  - target 0 → every open row is superseded;
 *  - target > 0 → the lowest-seq open row carries the target (other open rows
 *    are superseded); with no open row a row is inserted — seq 0 when the
 *    month has no live row, else a shortfall row (seq = max + 1, audited and
 *    mailed) on the ORIGINAL due date.
 * Supersessions are audited in one `tax_deposit.shortfall_superseded` row; a
 * superseded seq > 0 row (it was mailed) gets one cancellation mail per active
 * admin when its month needs nothing more. Deposited rows are never touched.
 * Seq 0 rows are inserted pending, except on the late-issue path (PAY-193 L4,
 * `lateIssue`) when past due — there an open past-due row is flipped (or, if
 * already overdue, raised) in the issue transaction (EF-8c/8d). Returns, per
 * month, the row it inserted, flipped or raised (the late issue's follow-up).
 */
async function syncFederalQuarter(
  db: Tx,
  config: AppConfig,
  year: number,
  quarter: number,
  today: string,
  result: SyncResult,
  opts: { actorId: string; lateIssue: boolean } = {
    actorId: "scheduler",
    lateIssue: false,
  },
): Promise<Map<string, FlaggedRow>> {
  const { liveBy, monthsIn } = await loadFederalQuarter(db, year, quarter);
  const plan = planFederalQuarter({ months: monthsIn, today });
  const w = federalQuarterWrites(plan, liveBy, opts.lateIssue);
  const now = new Date();

  // Supersede first: a superseded row never blocks an update or an insert.
  const superseded = await supersedeFederal(db, w.supersede, now);
  result.superseded += superseded.length;

  const flagged = new Map<string, FlaggedRow>();
  for (const u of w.updates) {
    const flag = await updateFederal(db, u, now, opts.lateIssue, result);
    if (flag === undefined) continue;
    if (u.row.amount !== formatCents(u.cents)) {
      await auditFederalRecomputed(db, opts.actorId, u, plan, monthsIn);
    }
    if (flag) flagged.set(u.row.periodStart, flag);
  }
  for (const i of w.inserts) {
    await insertFederal(db, config, year, i, liveBy.get(i.periodStart) ?? [], opts.actorId);
    result.created += 1;
    flagged.set(i.periodStart, { seq: i.seq, status: i.status });
  }

  if (superseded.length > 0) {
    await auditFederalSuperseded(db, opts.actorId, { year, quarter, plan, monthsIn, superseded });
    // The mail says the quarter's deposits cover it: netting months only.
    const mailed = w.cancelled.filter((ps) =>
      superseded.some(
        (r) =>
          r.periodStart === ps &&
          r.seq > 0 &&
          supersedeReason(r, monthsIn) === QUARTER_NETTING_REASON,
      ),
    );
    if (mailed.length > 0) await mailShortfallCancelled(db, config, mailed);
  }
  return flagged;
}

/** Supersede open rows; returns the rows actually superseded, id ascending. */
async function supersedeFederal(
  db: Tx,
  rows: readonly TaxDepositRow[],
  now: Date,
): Promise<TaxDepositRow[]> {
  if (rows.length === 0) return [];
  const done = await db
    .update(taxDeposits)
    .set({ status: "superseded", supersededAt: now, updatedAt: now })
    // Guard: a row recorded as deposited since the read is never superseded.
    .where(
      and(
        inArray(
          taxDeposits.id,
          rows.map((r) => r.id),
        ),
        inArray(taxDeposits.status, OPEN_STATUSES),
      ),
    )
    .returning({ id: taxDeposits.id });
  const ids = new Set(done.map((r) => r.id));
  return rows.filter((r) => ids.has(r.id)).sort((a, b) => a.id - b.id);
}

/**
 * Set the kept open row to the target and status. Returns undefined when
 * nothing was written, else the late issue's flag when the row was flipped
 * overdue or, already overdue, raised (null otherwise).
 */
async function updateFederal(
  db: Tx,
  u: FederalQuarterWrites["updates"][number],
  now: Date,
  lateIssue: boolean,
  result: SyncResult,
): Promise<FlaggedRow | null | undefined> {
  const target = formatCents(u.cents);
  if (u.row.amount === target && u.row.status === u.status) return undefined;
  // Race guard: a row recorded as deposited since the read keeps its amount.
  const updated = await db
    .update(taxDeposits)
    .set({ amount: target, status: u.status, updatedAt: now })
    .where(and(eq(taxDeposits.id, u.row.id), inArray(taxDeposits.status, OPEN_STATUSES)))
    .returning({ id: taxDeposits.id });
  if (updated.length === 0) return undefined;
  result.recomputed += 1;
  const flipped = u.row.status === "pending" && u.status === "overdue";
  if (flipped) result.flippedOverdue += 1;
  const raised = u.row.status === "overdue" && u.cents > parseCents(u.row.amount);
  if (!lateIssue || u.status !== "overdue" || !(flipped || raised)) return null;
  return { seq: u.row.seq, status: "overdue", flipped: true };
}

/** Insert a month's row; a shortfall row (seq > 0) is audited and mailed (PAY-193). */
async function insertFederal(
  db: Tx,
  config: AppConfig,
  year: number,
  i: FederalQuarterWrites["inserts"][number],
  live: readonly TaxDepositRow[],
  actorId: string,
): Promise<void> {
  const inserted = await db
    .insert(taxDeposits)
    .values({
      jurisdiction: "federal",
      periodStart: i.periodStart,
      seq: i.seq,
      amount: formatCents(i.cents),
      dueDate: dueDateFor(year, Number(i.periodStart.slice(5, 7))),
      status: i.status,
      createdBy: actorId,
    })
    .returning({ id: taxDeposits.id });
  if (i.seq === 0) return;
  for (const { id } of inserted) {
    await auditShortfall(db, actorId, id, {
      jurisdiction: "federal",
      periodStart: i.periodStart,
      periodKind: "month",
      seq: i.seq,
      cents: i.cents,
    });
    await mailShortfall(db, config, {
      jurisdiction: "federal",
      periodStart: i.periodStart,
      periodKind: "month",
      overdue: i.status === "overdue",
      earlierDeposited: live.some((r) => r.status === "deposited"),
    });
  }
}

/** PAY-226 R2-2: an open federal row's amount changed (before/after cents, the quarter's L/D/pool). */
async function auditFederalRecomputed(
  db: Tx,
  actorId: string,
  u: FederalQuarterWrites["updates"][number],
  plan: FederalQuarterPlan,
  monthsIn: readonly FederalMonthInput[],
): Promise<void> {
  await db.insert(auditEvents).values({
    actorId,
    action: "tax_deposit.recomputed",
    entity: "tax_deposit",
    entityId: String(u.row.id),
    before: { cents: parseCents(u.row.amount), status: u.row.status },
    after: {
      cents: u.cents,
      status: u.status,
      poolCents: plan.poolCents,
      months: monthsIn.map((x) => ({ ...x })),
    },
  });
}

/**
 * PAY-226 R2-3: why a row was superseded — its month has no liability and no
 * deposit, or the quarter's deposits cover it.
 */
function supersedeReason(row: TaxDepositRow, monthsIn: readonly FederalMonthInput[]): string {
  const m = monthsIn.find((x) => x.periodStart === row.periodStart);
  return m && m.liabilityCents === 0 && m.depositedCents === 0
    ? NO_LIABILITY_REASON
    : QUARTER_NETTING_REASON;
}

/** PAY-226: one audit row per quarter sync that superseded federal rows. */
async function auditFederalSuperseded(
  db: Tx,
  actorId: string,
  q: {
    year: number;
    quarter: number;
    plan: FederalQuarterPlan;
    monthsIn: readonly FederalMonthInput[];
    superseded: readonly TaxDepositRow[];
  },
): Promise<void> {
  const reasons = q.superseded.map((r) => ({ id: r.id, reason: supersedeReason(r, q.monthsIn) }));
  await db.insert(auditEvents).values({
    actorId,
    action: "tax_deposit.shortfall_superseded",
    entity: "tax_deposit",
    entityId: `federal:${q.year}-Q${q.quarter}`,
    before: {
      rows: q.superseded.map((r) => ({
        id: r.id,
        periodStart: r.periodStart,
        seq: r.seq,
        cents: parseCents(r.amount),
        status: r.status,
      })),
    },
    after: {
      superseded: q.superseded.map((r) => r.id),
      reason: reasons.some((r) => r.reason === QUARTER_NETTING_REASON)
        ? QUARTER_NETTING_REASON
        : NO_LIABILITY_REASON,
      reasons,
      poolCents: q.plan.poolCents,
      quarterExcessCents: q.plan.quarterExcessCents,
      months: q.monthsIn.map((x) => ({
        ...x,
        targetCents: q.plan.months.find((p) => p.periodStart === x.periodStart)?.targetCents ?? 0,
      })),
    },
  });
}

/**
 * PAY-226: one email_outbox row per active admin when a mailed shortfall row
 * (seq > 0) was superseded because the quarter covers it. No amounts. Own
 * savepoint: a failure writes no mail rows, is logged, and never loses the
 * supersession or its audit row.
 */
async function mailShortfallCancelled(
  db: Tx,
  config: AppConfig,
  periodStarts: readonly string[],
): Promise<void> {
  try {
    await db.transaction(async (sp) => {
      const userIds = await adminUserIds(sp);
      if (userIds.length === 0) return;
      const ctx = await templateContext(sp, config);
      const rendered = tplTaxDepositShortfallCancelled(ctx, {
        jurisdictionLabel: stateName("federal"),
        periodLabels: periodStarts.map((ps) => periodLabel(ps, "month")),
      });
      await sp.insert(emailOutbox).values(
        userIds.map((userId) => ({
          userId,
          eventType: EVENT_TYPE.taxDepositShortfallCancelled,
          subject: rendered.subject,
          bodyHtml: rendered.html,
        })),
      );
    });
  } catch (err) {
    console.warn(`[deposits] shortfall cancellation mail for federal failed (${failureCode(err)})`);
  }
}

/** One (state, year, quarter) planning unit (spec 23 §6). */
interface StateUnit {
  state: string;
  year: number;
  quarter: number;
  liability: [number, number, number];
  live: LiveDepositRow[];
}

function unitKey(state: string, year: number, quarter: number): string {
  return `${state}:${year}:${quarter}`;
}

function toLiveRow(row: TaxDepositRow): LiveDepositRow {
  return {
    id: row.id,
    kind: withPeriodKind(row).periodKind,
    periodStart: row.periodStart,
    cents: parseCents(row.amount),
    status: row.status as LiveDepositRow["status"],
    dueDate: row.dueDate,
    depositedOn: row.depositedOn,
    seq: row.seq,
  };
}

/**
 * Issued-run state withholding in cents per (state, pay month). Year and
 * quarter come from the PAY DATE (R1); the work state from the frozen run
 * snapshot. Exact NUMERIC sums, parsed to cents.
 */
async function loadStateLiability(
  db: Pick<Db, "select">,
  filter?:
    | { state: string; year: number; quarter: number }
    | { year: number; excludeEmployeeIds?: readonly number[] },
): Promise<{ state: string; month: string; cents: number }[]> {
  const workState = sql<string>`(${payrollRuns.runSnapshot}#>>'{inputs,state,workState}')`;
  const month = sql<string>`to_char(date_trunc('month', ${payrollRuns.payDate})::date, 'YYYY-MM-DD')`;
  const conditions: SQLWrapper[] = [
    eq(payrollRuns.status, "issued"),
    eq(payrollEntries.category, "state_withholding"),
    sql`${workState} IS NOT NULL`,
  ];
  if (filter && "state" in filter) {
    const first = periodStartFor(filter.year, (filter.quarter - 1) * 3 + 1);
    conditions.push(sql`${workState} = ${filter.state}`);
    conditions.push(sql`date_trunc('quarter', ${payrollRuns.payDate})::date = ${first}::date`);
  } else if (filter) {
    conditions.push(sql`${payrollRuns.payDate} >= ${`${filter.year}-01-01`}`);
    conditions.push(sql`${payrollRuns.payDate} <= ${`${filter.year}-12-31`}`);
    if (filter.excludeEmployeeIds !== undefined && filter.excludeEmployeeIds.length > 0) {
      conditions.push(notInArray(payrollRuns.employeeId, [...filter.excludeEmployeeIds]));
    }
  }
  const rows = await db
    .select({
      state: workState,
      month,
      amount: sql<string>`coalesce(sum(${payrollEntries.amount}), 0)::numeric(12,2)::text`,
    })
    .from(payrollEntries)
    .innerJoin(payrollRuns, eq(payrollEntries.runId, payrollRuns.id))
    .where(and(...conditions))
    .groupBy(workState, month);
  return rows.map((r) => ({ state: r.state, month: r.month, cents: parseCents(r.amount) }));
}

/**
 * Spec 24 (PAY-116) S24-D10: issued-run state withholding per work state for
 * pay-date year `year`, in cents — the R9 reconciliation source for the W-3
 * worksheet. Category state_withholding only; runs without a work state are
 * not counted. Deposit status never enters it. PAY-222 part 2 (R3):
 * `excludeEmployeeIds` leaves those employees' runs out (none given or
 * empty: every run). It excludes rather than selects, so runs of an employee
 * with no W-2 figure still count (fail-closed, S24-D12).
 */
export async function stateWithholdingByYear(
  db: Pick<Db, "select">,
  year: number,
  excludeEmployeeIds?: readonly number[],
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const filter =
    excludeEmployeeIds === undefined || excludeEmployeeIds.length === 0
      ? { year }
      : { year, excludeEmployeeIds };
  for (const l of await loadStateLiability(db, filter)) {
    out.set(l.state, (out.get(l.state) ?? 0) + l.cents);
  }
  return out;
}

/**
 * Spec 24 (PAY-116) PR-4 (S24-D10): per state, the cents marked as deposited
 * for periods starting in `year` — rows with status 'deposited' (a live
 * status) only. UI-only (the admin W-2 list's state tax check): never part
 * of a worksheet or a hash.
 */
export async function stateDepositedByYear(
  db: Pick<Db, "select">,
  year: number,
): Promise<Map<string, number>> {
  const rows = await db
    .select({ state: taxDeposits.jurisdiction, amount: taxDeposits.amount })
    .from(taxDeposits)
    .where(
      and(
        ne(taxDeposits.jurisdiction, "federal"),
        eq(taxDeposits.status, "deposited"),
        sql`${taxDeposits.periodStart} >= ${`${year}-01-01`}`,
        sql`${taxDeposits.periodStart} <= ${`${year}-12-31`}`,
      ),
    );
  const out = new Map<string, number>();
  for (const r of rows) out.set(r.state, (out.get(r.state) ?? 0) + parseCents(r.amount));
  return out;
}

function unitFor(units: Map<string, StateUnit>, state: string, periodStart: string): StateUnit {
  const year = Number(periodStart.slice(0, 4));
  const quarter = quarterOfMonth(Number(periodStart.slice(5, 7)));
  const key = unitKey(state, year, quarter);
  let unit = units.get(key);
  if (!unit) {
    unit = { state, year, quarter, liability: [0, 0, 0], live: [] };
    units.set(key, unit);
  }
  return unit;
}

/** Units = DISTINCT (state, year, quarter) of issued state runs ∪ live state rows. */
async function loadStateUnits(
  db: Pick<Db, "select">,
  filter?: { state: string; year: number; quarter: number },
): Promise<StateUnit[]> {
  const units = new Map<string, StateUnit>();
  for (const l of await loadStateLiability(db, filter)) {
    const unit = unitFor(units, l.state, l.month);
    const m = (Number(l.month.slice(5, 7)) - 1) % 3;
    unit.liability[m] = (unit.liability[m] ?? 0) + l.cents;
  }
  const conditions: SQLWrapper[] = [sql`${taxDeposits.jurisdiction} <> 'federal'`, liveDeposit];
  if (filter) {
    const first = periodStartFor(filter.year, (filter.quarter - 1) * 3 + 1);
    conditions.push(eq(taxDeposits.jurisdiction, filter.state));
    conditions.push(sql`date_trunc('quarter', ${taxDeposits.periodStart})::date = ${first}::date`);
  }
  const rows = await db
    .select()
    .from(taxDeposits)
    .where(and(...conditions))
    .orderBy(taxDeposits.id);
  for (const row of rows) {
    unitFor(units, row.jurisdiction, row.periodStart).live.push(toLiveRow(row));
  }
  return [...units.values()].sort((a, b) =>
    unitKey(a.state, a.year, a.quarter) < unitKey(b.state, b.year, b.quarter) ? -1 : 1,
  );
}

function planUnit(
  unit: StateUnit,
  schedules: Map<string, StateSchedule>,
  today: string,
): QuarterPlan {
  return planStateQuarter({
    year: unit.year,
    quarter: unit.quarter,
    // Schedule by pay-date year (R1): the unit's year.
    schedule: schedules.get(`${unit.state}:${unit.year}`) ?? null,
    liability: unit.liability,
    live: unit.live,
    today,
  });
}

/**
 * Apply one unit's plan: supersede, then update, then insert (the index needs
 * that order). `actorId` = "scheduler" for the tick, the confirming admin on
 * the late-issue path (PAY-193 L4).
 */
async function applyPlan(
  tx: Tx,
  config: AppConfig,
  unit: StateUnit,
  plan: QuarterPlan,
  result: SyncResult,
  actorId = "scheduler",
): Promise<void> {
  const now = new Date();
  const open = ["pending", "overdue"];
  const superseded = plan.supersede.length
    ? await tx
        .update(taxDeposits)
        .set({ status: "superseded", supersededAt: now, updatedAt: now })
        // Guard: a deposited row is never superseded.
        .where(and(inArray(taxDeposits.id, plan.supersede), inArray(taxDeposits.status, open)))
        .returning({ id: taxDeposits.id })
    : [];
  for (const u of plan.updates) {
    await tx
      .update(taxDeposits)
      .set({ amount: formatCents(u.cents), dueDate: u.dueDate, status: u.status, updatedAt: now })
      .where(and(eq(taxDeposits.id, u.id), inArray(taxDeposits.status, open)));
  }
  const inserted = plan.inserts.length
    ? await tx
        .insert(taxDeposits)
        .values(
          plan.inserts.map((i) => ({
            jurisdiction: unit.state,
            periodStart: i.periodStart,
            periodKind: i.kind,
            seq: i.seq,
            amount: formatCents(i.cents),
            dueDate: i.dueDate,
            status: i.status,
            createdBy: actorId,
          })),
        )
        .returning({
          id: taxDeposits.id,
          periodKind: taxDeposits.periodKind,
          periodStart: taxDeposits.periodStart,
          seq: taxDeposits.seq,
        })
    : [];
  result.superseded += superseded.length;
  result.recomputed += plan.updates.length;
  result.created += inserted.length;
  // Match RETURNING rows to the plan by key, never by position (RETURNING
  // order is not guaranteed for a multi-row INSERT).
  const insertedId = (i: (typeof plan.inserts)[number]): number | undefined =>
    inserted.find(
      (r) => r.periodKind === i.kind && r.periodStart === i.periodStart && r.seq === i.seq,
    )?.id;
  for (const i of plan.inserts) {
    if (i.seq === 0) continue;
    const id = insertedId(i);
    // Fail closed: the unit's savepoint rolls back and the unit is reported.
    if (id === undefined) throw new Error("applyPlan: inserted row not returned");
    await auditShortfall(tx, actorId, id, {
      jurisdiction: unit.state,
      periodStart: i.periodStart,
      periodKind: i.kind,
      seq: i.seq,
      cents: i.cents,
    });
    await mailShortfall(tx, config, {
      jurisdiction: unit.state,
      periodStart: i.periodStart,
      periodKind: i.kind,
      overdue: i.status === "overdue",
      earlierDeposited: unit.live.some(
        (r) =>
          r.kind === i.kind &&
          r.periodStart === i.periodStart &&
          r.seq < i.seq &&
          r.status === "deposited",
      ),
    });
  }

  if (superseded.length > 0) {
    const beforeRows = unit.live.filter((r) => plan.supersede.includes(r.id));
    await tx.insert(auditEvents).values({
      actorId: "scheduler",
      action: "tax_deposit.period_transition",
      entity: "tax_deposit",
      entityId: `${unit.state}:${unit.year}-Q${unit.quarter}`,
      before: { rows: beforeRows },
      after: {
        superseded: superseded.map((r) => r.id),
        updated: plan.updates,
        inserted: plan.inserts.map((i) => ({ id: insertedId(i), ...i })),
        liabilityCents: plan.liabilityCents,
        creditsCents: plan.depositedCents,
        overpaidCents: plan.overpaidCents,
      },
    });
  }
}

/** First days ("YYYY-MM-DD") of quarters with an issued run or an open federal row, ascending. */
async function federalQuarters(db: Tx): Promise<string[]> {
  const runQuarters = await db
    .selectDistinct({
      periodStart: sql<string>`to_char(date_trunc('quarter', ${payrollRuns.payDate})::date, 'YYYY-MM-DD')`,
    })
    .from(payrollRuns)
    .where(eq(payrollRuns.status, "issued"));
  const rowQuarters = await db
    .selectDistinct({
      periodStart: sql<string>`to_char(date_trunc('quarter', ${taxDeposits.periodStart})::date, 'YYYY-MM-DD')`,
    })
    .from(taxDeposits)
    .where(
      and(
        eq(taxDeposits.jurisdiction, "federal"),
        eq(taxDeposits.periodKind, "month"),
        inArray(taxDeposits.status, OPEN_STATUSES),
      ),
    );
  const all = new Set([...runQuarters, ...rowQuarters].map((r) => r.periodStart));
  return [...all].sort();
}

/**
 * Serialises the deposit sync (daily tick, seed-qa, e2e serve, and the
 * PAY-193 L4 late issue) — spec 23 §6. Last in the global lock order:
 * payroll_run_employee:{id} → FILING_CLOSE_LOCK → SYNC_LOCK.
 */
export const SYNC_LOCK = sql`SELECT pg_advisory_xact_lock(hashtext('tax_deposits_state_sync'))`;

/**
 * Upsert the computed deposit schedule for every pay month with issued
 * payroll history — INCLUDING the current month (PAY-14): the row appears as
 * soon as a run issues, because deposits are typically paid right after
 * payroll, weeks before the due date. Then flip past-due pending rows with
 * something to pay to 'overdue'.
 *
 * Federal rows: one per month (PAY-9), pending amounts recomputed.
 * State rows (PAY-47/48/91): one plan per (state, year, quarter) unit from
 * `planStateQuarter` — quarterly schedules merge into one quarter row,
 * monthly (or no schedule) keep month rows, and a schedule change supersedes
 * the replaced rows (kept for audit, never counted). Deposited rows are
 * never touched. The whole sync runs in one transaction under an advisory
 * lock; re-running it is a no-op (the planner writes only changed fields).
 */
export async function syncDeposits(deps: Deps, opts: { today?: string } = {}): Promise<SyncResult> {
  const { db } = deps;
  const today = opts.today ?? todayIso();
  const result: SyncResult = {
    created: 0,
    recomputed: 0,
    flippedOverdue: 0,
    superseded: 0,
    failedUnits: 0,
  };
  const failed: FailedUnit[] = [];

  await db.transaction(async (tx) => {
    // The federal loop shares the lock: two concurrent syncs would otherwise
    // both insert the same new federal month (select-then-insert).
    await tx.execute(SYNC_LOCK);
    // PAY-226: federal rows are planned per 941 quarter — every quarter with
    // an issued run or an open federal row (R2-4: its runs may all be void).
    const quarters = await federalQuarters(tx);
    for (const periodStart of quarters) {
      const year = Number(periodStart.slice(0, 4));
      const quarter = quarterOfMonth(Number(periodStart.slice(5, 7)));
      await syncFederalQuarter(tx, deps.config, year, quarter, today, result);
    }

    const schedules = await loadStateSchedules(tx);
    for (const unit of await loadStateUnits(tx)) {
      // One bad unit never stops the federal rows or the other units: each
      // unit runs in its own savepoint and is skipped (and reported) on error.
      const unitResult: SyncResult = { ...EMPTY_RESULT };
      try {
        await tx.transaction(async (sp) => {
          await applyPlan(sp, deps.config, unit, planUnit(unit, schedules, today), unitResult);
        });
      } catch (err) {
        failed.push({ unit, code: failureCode(err) });
        continue;
      }
      result.created += unitResult.created;
      result.recomputed += unitResult.recomputed;
      result.superseded += unitResult.superseded;
    }

    const flipped = await tx
      .update(taxDeposits)
      .set({ status: "overdue", updatedAt: new Date() })
      .where(
        and(
          eq(taxDeposits.status, "pending"),
          lt(taxDeposits.dueDate, today),
          sql`${taxDeposits.amount} > 0`,
        ),
      )
      .returning({ id: taxDeposits.id });
    result.flippedOverdue = flipped.length;

    // Report skipped units while still holding the advisory lock, so two
    // concurrent syncs cannot both alert. Each report has its own savepoint:
    // an alert failure is logged (unit label only) and never fails the tick.
    for (const f of failed) {
      const label = unitLabel(f.unit);
      console.warn(`[deposits] state unit ${label} skipped (${f.code})`);
      try {
        await tx.transaction(async (sp) => {
          await reportFailedUnit(sp, deps.config, f, today);
        });
      } catch {
        console.warn(`[deposits] alert for state unit ${label} failed`);
      }
    }
  });

  result.failedUnits = failed.length;
  return result;
}

/**
 * PAY-193 L4 (L4.5 step 7): inside a late issue's transaction, under
 * SYNC_LOCK (taken here), sync the pay-date quarter for federal (PAY-226)
 * and for each of `jurisdictions` (stateReturnJurisdictions of the run).
 * Returns the follow-up codes (no amounts; federal: the pay-date month only):
 * - `deposit_shortfall:<jurisdiction>:<periodStart>` — a seq > 0 row was inserted;
 * - `deposit_overdue:<jurisdiction>:<periodStart>` — a seq 0 row was inserted overdue,
 *   or (federal) an existing past-due open row (any seq) was flipped overdue
 *   or, already overdue, raised (EF-8c);
 * - `deposit_sync_deferred:<state>` — the state unit failed in its savepoint;
 *   the issue still commits and the daily tick re-plans and reports it.
 * Federal errors propagate (the issue rolls back).
 */
export async function syncDepositsForPayDate(
  tx: Tx,
  config: AppConfig,
  input: { payDate: string; jurisdictions: readonly string[]; today: string; actorId: string },
): Promise<string[]> {
  const { payDate, today, actorId } = input;
  await tx.execute(SYNC_LOCK);
  const monthStart = `${payDate.slice(0, 7)}-01`;
  const unitKey = {
    year: Number(payDate.slice(0, 4)),
    quarter: quarterOfMonth(Number(payDate.slice(5, 7))),
  };
  // PAY-226: the whole pay-date quarter is planned; follow-ups name the
  // pay-date month only.
  const federal = await syncFederalQuarter(
    tx,
    config,
    unitKey.year,
    unitKey.quarter,
    today,
    { ...EMPTY_RESULT },
    { actorId, lateIssue: true },
  );
  const followUps: string[] = [];
  const flagged = federal.get(monthStart);
  const fedCode = flagged && followUpCode("federal", monthStart, flagged);
  if (fedCode) followUps.push(fedCode);

  const schedules = await loadStateSchedules(tx);
  for (const state of input.jurisdictions) {
    try {
      followUps.push(
        ...(await syncStateForPayDate(
          tx,
          config,
          { state, ...unitKey },
          schedules,
          today,
          actorId,
        )),
      );
    } catch (err) {
      // Jurisdiction and failure code only: never amounts or row data.
      console.warn(`[deposits] late-issue sync for ${state} deferred (${failureCode(err)})`);
      followUps.push(`deposit_sync_deferred:${state}`);
    }
  }
  return followUps;
}

/**
 * A late issue's follow-up code for an inserted or flipped deposit row, or
 * null (L4.3). A flipped row (any seq) is overdue, not a new shortfall.
 */
function followUpCode(jurisdiction: string, periodStart: string, row: FlaggedRow): string | null {
  if (row.flipped) return `deposit_overdue:${jurisdiction}:${periodStart}`;
  if (row.seq > 0) return `deposit_shortfall:${jurisdiction}:${periodStart}`;
  if (row.status === "overdue") return `deposit_overdue:${jurisdiction}:${periodStart}`;
  return null;
}

/**
 * One state's unit for the pay-date quarter, planned and applied in its own
 * savepoint (a failure rolls back that state's writes only). Returns the
 * follow-up codes of the rows it inserted.
 */
async function syncStateForPayDate(
  tx: Tx,
  config: AppConfig,
  filter: { state: string; year: number; quarter: number },
  schedules: Map<string, StateSchedule>,
  today: string,
  actorId: string,
): Promise<string[]> {
  const codes: string[] = [];
  await tx.transaction(async (sp) => {
    for (const unit of await loadStateUnits(sp, filter)) {
      const plan = planUnit(unit, schedules, today);
      await applyPlan(sp, config, unit, plan, { ...EMPTY_RESULT }, actorId);
      for (const i of plan.inserts) {
        const code = followUpCode(filter.state, i.periodStart, i);
        if (code) codes.push(code);
      }
    }
  });
  return codes;
}

const EMPTY_RESULT: SyncResult = {
  created: 0,
  recomputed: 0,
  flippedOverdue: 0,
  superseded: 0,
  failedUnits: 0,
};

interface FailedUnit {
  unit: StateUnit;
  /** Safe to log: no amounts, no PII. */
  code: string;
}

/**
 * Safe-to-log failure code: the planner's code, else the SQLSTATE of a
 * database error, else the error class. Never the message or detail (they
 * can carry amounts or row data).
 */
export function failureCode(err: unknown): string {
  if (err instanceof PlanInputError) return err.code;
  for (let e: unknown = err, depth = 0; e && depth < 5; depth += 1) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return `sqlstate_${code}`;
    e = (e as { cause?: unknown }).cause;
  }
  if (!(err instanceof Error)) return "unexpected_error";
  const name = err.constructor.name;
  return /^[A-Za-z]{1,40}$/.test(name) ? `error_${name}` : "unexpected_error";
}

function unitLabel(unit: { state: string; year: number; quarter: number }): string {
  return `${unit.state}:${unit.year}-Q${unit.quarter}`;
}

/**
 * A skipped state unit (spec 23): once per unit per day, record an audit
 * event and mail every admin through the outbox. Runs inside the sync
 * transaction, under the advisory lock, in its own savepoint (the caller
 * logs the unit and swallows a failure here).
 */
async function reportFailedUnit(
  tx: Tx,
  config: AppConfig,
  f: FailedUnit,
  today: string,
): Promise<void> {
  const entityId = unitLabel(f.unit);
  const seen = await tx
    .select({ id: auditEvents.id })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.action, "tax_deposit.sync_failed"),
        eq(auditEvents.entityId, entityId),
        sql`${auditEvents.after}->>'day' = ${today}`,
      ),
    )
    .limit(1);
  if (seen.length > 0) return;
  const ctx = await templateContext(tx, config);
  const admins = await adminUserIds(tx);
  const rendered = tplTaxDepositSyncFailed(ctx, {
    jurisdictionLabel: stateName(f.unit.state),
    periodLabel: `Q${f.unit.quarter} ${f.unit.year}`,
  });
  await tx.insert(auditEvents).values({
    actorId: "scheduler",
    action: "tax_deposit.sync_failed",
    entity: "tax_deposit",
    entityId,
    before: null,
    after: { day: today, code: f.code },
  });
  for (const userId of admins) {
    await tx.insert(emailOutbox).values({
      userId,
      eventType: EVENT_TYPE.taxDepositSyncFailed,
      subject: rendered.subject,
      bodyHtml: rendered.html, // dedupe is the audit event, not a marker
    });
  }
}

// ---------------------------------------------------------------------------
// Admin queries + the mark-deposited mutation
// ---------------------------------------------------------------------------

/** Deposits, newest period first (admin list). PAY-15: optional year/status filters. */
export async function listDeposits(
  db: Db,
  filter: {
    year?: number | undefined;
    status?: "pending" | "deposited" | "overdue" | undefined;
    jurisdiction?: string | undefined;
  } = {},
): Promise<TaxDepositListRow[]> {
  const conditions: SQLWrapper[] = [liveDeposit];
  if (filter.year) {
    conditions.push(sql`${taxDeposits.periodStart} >= ${`${filter.year}-01-01`}`);
    conditions.push(sql`${taxDeposits.periodStart} <= ${`${filter.year}-12-31`}`);
  }
  if (filter.status) conditions.push(eq(taxDeposits.status, filter.status));
  if (filter.jurisdiction) conditions.push(eq(taxDeposits.jurisdiction, filter.jurisdiction));
  const rows = await db
    .select()
    .from(taxDeposits)
    .where(and(...conditions))
    .orderBy(desc(taxDeposits.periodStart), desc(taxDeposits.id));
  const units = rows.some((r) => r.jurisdiction !== "federal")
    ? await unitOverpayments(db)
    : new Map<string, UnitOverpayment>();
  return rows.map((row) => {
    const unit = units.get(
      unitKey(
        row.jurisdiction,
        Number(row.periodStart.slice(0, 4)),
        quarterOfMonth(Number(row.periodStart.slice(5, 7))),
      ),
    );
    const anchored = unit?.anchorId === row.id;
    return {
      ...withPeriodKind(row),
      overpaid: formatCents(anchored ? (unit?.cents ?? 0) : 0),
      paymentsUnavailable: unit?.failed ?? false,
    };
  });
}

type UnitOverpayment =
  | { failed: false; cents: number; anchorId: number | null }
  | { failed: true; cents: 0; anchorId: null };

/**
 * Overpayment (D6) and its anchor row per state unit, from the planner run
 * read-only. A unit whose data cannot be planned is flagged, never a 500.
 */
async function unitOverpayments(db: Db): Promise<Map<string, UnitOverpayment>> {
  const schedules = await loadStateSchedules(db);
  const today = todayIso();
  const out = new Map<string, UnitOverpayment>();
  for (const unit of await loadStateUnits(db)) {
    const key = unitKey(unit.state, unit.year, unit.quarter);
    try {
      const plan = planUnit(unit, schedules, today);
      out.set(key, { failed: false, cents: plan.overpaidCents, anchorId: plan.overpaidAnchorId });
    } catch {
      out.set(key, { failed: true, cents: 0, anchorId: null });
    }
  }
  return out;
}

export interface MarkDepositedInput {
  depositedOn: string;
  eftpsConfirmation: string;
}

/**
 * Record an EFTPS deposit (D3 record-only). Depositing is idempotent per row:
 * an already-deposited row rejects with invalid_transition. Audit-logged in
 * the same transaction.
 */
export async function markDeposited(
  deps: Deps,
  depositId: number,
  input: MarkDepositedInput,
  actorId: string,
): Promise<TaxDepositWithPeriodKind> {
  const { db } = deps;
  if (!DATE_RE.test(input.depositedOn)) {
    throw new DepositServiceError("invalid_input", "depositedOn must be YYYY-MM-DD");
  }
  const confirmation = input.eftpsConfirmation.trim();
  if (!confirmation || confirmation.length > 100) {
    throw new DepositServiceError(
      "invalid_input",
      "eftpsConfirmation is required (max 100 characters)",
    );
  }

  const rows = await db.select().from(taxDeposits).where(eq(taxDeposits.id, depositId)).limit(1);
  const before = rows[0];
  if (!before) {
    throw new DepositServiceError("not_found", `tax deposit ${depositId} not found`);
  }
  if (before.status === "deposited") {
    throw new DepositServiceError("invalid_transition", "deposit is already recorded");
  }
  // Spec 23 §5 / D5: a replaced row, or a 0.00 row, has nothing to pay.
  if (before.status === "superseded" || parseCents(before.amount) === 0) {
    throw new DepositServiceError("invalid_transition", "This deposit has nothing left to record.");
  }

  return db.transaction(async (tx) => {
    const updated = await tx
      .update(taxDeposits)
      .set({
        status: "deposited",
        depositedOn: input.depositedOn,
        eftpsConfirmation: confirmation,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(taxDeposits.id, depositId),
          inArray(taxDeposits.status, ["pending", "overdue"]),
          // Race guard: the sync may have set the row to 0.00 since the read.
          sql`${taxDeposits.amount} > 0`,
        ),
      )
      .returning();
    const row = updated[0];
    if (!row) {
      // Lost a race with the sync (superseded) or another recorder.
      throw new DepositServiceError(
        "invalid_transition",
        "This deposit has nothing left to record.",
      );
    }

    await tx.insert(auditEvents).values({
      actorId,
      action: "tax_deposit.deposit",
      entity: "tax_deposit",
      entityId: String(depositId),
      before: { status: before.status, amount: before.amount, dueDate: before.dueDate },
      after: {
        status: "deposited",
        depositedOn: input.depositedOn,
        eftpsConfirmation: confirmation,
      },
    });
    return withPeriodKind(row);
  });
}

// ---------------------------------------------------------------------------
// Due-date reminders (D1) — each configured offset fires at most once
// ---------------------------------------------------------------------------

async function processDepositReminders(
  db: Db,
  ctx: TemplateContext,
  admins: string[],
  deposit: TaxDepositRow,
  offsets: number[],
  today: string,
): Promise<number> {
  const periodStart = deposit.periodStart;
  const { periodKind } = withPeriodKind(deposit);

  let sent = 0;
  const fired = new Set((deposit.remindersSent as number[] | null) ?? []);

  for (const offset of offsets) {
    if (fired.has(offset)) continue;
    if (addDays(deposit.dueDate, -offset) !== today) continue;

    const rendered = tplTaxDepositDue(ctx, {
      jurisdiction: stateName(deposit.jurisdiction),
      periodLabel: periodLabel(periodStart, periodKind),
      amountLabel: formatMoney(Number(deposit.amount)),
      dueDate: deposit.dueDate,
      additional: deposit.seq > 0,
    });
    const marker = `deposit-reminder:${deposit.id}:${offset}`;
    for (const adminId of admins) {
      await db.insert(emailOutbox).values({
        userId: adminId,
        eventType: EVENT_TYPE.taxDepositDue,
        subject: rendered.subject,
        bodyHtml: `${rendered.html}<!-- ${marker} -->`,
      });
    }
    await db
      .update(taxDeposits)
      .set({ remindersSent: [...fired, offset], updatedAt: new Date() })
      .where(eq(taxDeposits.id, deposit.id));
    fired.add(offset);
    sent += 1;
  }
  return sent;
}

/**
 * Send due-date reminders: for every undeposited row and every configured
 * offset, mail all admins when today == due_date − offset and that offset has
 * not fired yet. reminders_sent is the dedupe record — re-ticks never
 * double-mail, and each offset fires at most once per deposit.
 *
 * For quarterly state deposits, the period label shows Q<quarter> <year>.
 */
export async function sendDepositReminders(
  deps: Deps,
  opts: { today?: string } = {},
): Promise<{ sent: number }> {
  const { db, config } = deps;
  const today = opts.today ?? todayIso();
  const offsets = await getReminderOffsets(db);

  // Spec 23 §5 / D5: only open rows with something to pay are reminded.
  const deposits = await db
    .select()
    .from(taxDeposits)
    .where(and(inArray(taxDeposits.status, ["pending", "overdue"]), sql`${taxDeposits.amount} > 0`))
    .orderBy(taxDeposits.periodStart);
  if (deposits.length === 0) return { sent: 0 };

  const ctx = await templateContext(db, config);
  const admins = await adminUserIds(db);
  let totalSent = 0;

  for (const deposit of deposits) {
    const sent = await processDepositReminders(db, ctx, admins, deposit, offsets, today);
    totalSent += sent;
  }
  return { sent: totalSent };
}

async function getFederalOrMonthlyDepositDetail(
  db: Db,
  deposit: TaxDepositRow,
  periodStart: string,
): Promise<DepositDetailBase> {
  let sqlCategoryFilter: SQLWrapper;

  if (deposit.jurisdiction === "federal") {
    sqlCategoryFilter = sql`${payrollEntries.category} IN (${sql.join(
      DEPOSIT_CATEGORIES.map((c) => sql`${c}`),
      sql`, `,
    )})`;
  } else {
    sqlCategoryFilter = eq(payrollEntries.category, "state_withholding");
  }

  const breakdownRows = await db
    .select({
      category: payrollEntries.category,
      amount: sql<string>`coalesce(sum(${payrollEntries.amount}), 0)::numeric(12,2)::text`,
    })
    .from(payrollEntries)
    .innerJoin(payrollRuns, eq(payrollEntries.runId, payrollRuns.id))
    .where(
      and(
        eq(payrollRuns.status, "issued"),
        sql`date_trunc('month', ${payrollRuns.payDate})::date = ${periodStart}::date`,
        sqlCategoryFilter,
        ...(deposit.jurisdiction !== "federal"
          ? [
              sql`(${payrollRuns.runSnapshot}#>>'{inputs,state,workState}') = ${deposit.jurisdiction}`,
            ]
          : []),
      ),
    )
    .groupBy(payrollEntries.category);

  const breakdown: DepositDetailBase["breakdown"] = [];
  if (deposit.jurisdiction === "federal") {
    for (const category of DEPOSIT_CATEGORIES) {
      const row = breakdownRows.find((r) => r.category === category);
      breakdown.push({
        category,
        amount: row ? row.amount : "0.00",
      });
    }
  } else {
    const row = breakdownRows.find((r) => r.category === "state_withholding");
    breakdown.push({
      category: "state_withholding",
      amount: row ? row.amount : "0.00",
    });
  }

  const runsCategoryFilter =
    deposit.jurisdiction === "federal"
      ? sql`${payrollEntries.category} IN (${sql.join(
          DEPOSIT_CATEGORIES.map((c) => sql`${c}`),
          sql`, `,
        )})`
      : eq(payrollEntries.category, "state_withholding");

  const runs = await db
    .select({
      publicId: payrollRuns.publicId,
      payDate: payrollRuns.payDate,
      employeeName: employees.legalName,
      amount: sql<string>`coalesce(sum(${payrollEntries.amount}), 0)::numeric(12,2)::text`,
    })
    .from(payrollRuns)
    .innerJoin(payrollEntries, eq(payrollEntries.runId, payrollRuns.id))
    .innerJoin(employees, eq(payrollRuns.employeeId, employees.id))
    .where(
      and(
        eq(payrollRuns.status, "issued"),
        sql`date_trunc('month', ${payrollRuns.payDate})::date = ${periodStart}::date`,
        runsCategoryFilter,
        ...(deposit.jurisdiction !== "federal"
          ? [
              sql`(${payrollRuns.runSnapshot}#>>'{inputs,state,workState}') = ${deposit.jurisdiction}`,
            ]
          : []),
      ),
    )
    .groupBy(payrollRuns.publicId, payrollRuns.payDate, employees.legalName)
    .orderBy(payrollRuns.payDate);

  return {
    deposit: withPeriodKind(deposit),
    breakdown,
    runs: runs.map((row) => ({
      publicId: row.publicId,
      payDate: row.payDate,
      employeeName: row.employeeName,
      amount: row.amount,
    })),
  };
}

async function getQuarterlyDepositDetail(
  db: Db,
  deposit: TaxDepositWithPeriodKind,
  periodStart: string,
): Promise<DepositDetailBase> {
  const year = Number(periodStart.slice(0, 4));
  const quarter = quarterOfMonth(Number(periodStart.slice(5, 7)));
  const firstMonth = (quarter - 1) * 3 + 1;
  const lastMonth = quarter * 3;
  const firstPeriod = periodStartFor(year, firstMonth);
  const lastPeriod = periodStartFor(year, lastMonth);

  const breakdownRows = await db
    .select({
      category: payrollEntries.category,
      amount: sql<string>`coalesce(sum(${payrollEntries.amount}), 0)::numeric(12,2)::text`,
    })
    .from(payrollEntries)
    .innerJoin(payrollRuns, eq(payrollEntries.runId, payrollRuns.id))
    .where(
      and(
        eq(payrollRuns.status, "issued"),
        sql`date_trunc('month', ${payrollRuns.payDate})::date >= ${firstPeriod}::date`,
        sql`date_trunc('month', ${payrollRuns.payDate})::date <= ${lastPeriod}::date`,
        eq(payrollEntries.category, "state_withholding"),
        sql`(${payrollRuns.runSnapshot}#>>'{inputs,state,workState}') = ${deposit.jurisdiction}`,
      ),
    )
    .groupBy(payrollEntries.category);

  const breakdown: DepositDetailBase["breakdown"] = [];
  const row = breakdownRows.find((r) => r.category === "state_withholding");
  breakdown.push({
    category: "state_withholding",
    amount: row ? row.amount : "0.00",
  });

  const runs = await db
    .select({
      publicId: payrollRuns.publicId,
      payDate: payrollRuns.payDate,
      employeeName: employees.legalName,
      amount: sql<string>`coalesce(sum(${payrollEntries.amount}), 0)::numeric(12,2)::text`,
    })
    .from(payrollRuns)
    .innerJoin(payrollEntries, eq(payrollEntries.runId, payrollRuns.id))
    .innerJoin(employees, eq(payrollRuns.employeeId, employees.id))
    .where(
      and(
        eq(payrollRuns.status, "issued"),
        sql`date_trunc('month', ${payrollRuns.payDate})::date >= ${firstPeriod}::date`,
        sql`date_trunc('month', ${payrollRuns.payDate})::date <= ${lastPeriod}::date`,
        eq(payrollEntries.category, "state_withholding"),
        sql`(${payrollRuns.runSnapshot}#>>'{inputs,state,workState}') = ${deposit.jurisdiction}`,
      ),
    )
    .groupBy(payrollRuns.publicId, payrollRuns.payDate, employees.legalName)
    .orderBy(payrollRuns.payDate);

  return {
    deposit: { ...deposit, periodKind: "quarter" },
    breakdown,
    runs: runs.map((row) => ({
      publicId: row.publicId,
      payDate: row.payDate,
      employeeName: row.employeeName,
      amount: row.amount,
    })),
  };
}

/**
 * Fetch a deposit with its detail data for the admin view.
 * Returns null when no deposit with id exists.
 */
export async function getDepositDetail(db: Db, id: number): Promise<DepositDetailRow | null> {
  const depositRows = await db.select().from(taxDeposits).where(eq(taxDeposits.id, id)).limit(1);
  const deposit = depositRows[0];
  if (!deposit) return null;

  // Spec 23 §5: the kind is the stored column, never today's schedule. A
  // superseded row is still returned (audit).
  const withKind = withPeriodKind(deposit);
  const base =
    withKind.periodKind === "quarter"
      ? await getQuarterlyDepositDetail(db, withKind, deposit.periodStart)
      : await getFederalOrMonthlyDepositDetail(db, deposit, deposit.periodStart);
  const total = base.breakdown.reduce((a, b) => a + parseCents(b.amount), 0);
  const transition = await transitionDetail(db, withKind, formatCents(total));
  return {
    ...base,
    ...transition,
    ...(await periodRows(db, withKind, transition)),
  };
}

/**
 * PAY-193: the period's other live rows (same jurisdiction, period_start and
 * period_kind; superseded excluded), what is already deposited and still owed
 * on earlier rows, and — on a seq 0 row — the additional deposit still to pay.
 *
 * alreadyDeposited (round 3 D1/D2, L3): federal = Σ deposited siblings with a
 * lower seq; state =
 * the planner's credits for this row (any period kind), plus — on a month
 * row — the month's own deposited rows (the planner pays a month from its
 * own rows before crediting it). stillOwedEarlier = Σ open (pending/overdue)
 * siblings with a lower seq. additionalDeposit (D3, seq 0 only) = the
 * lowest-seq open seq > 0 sibling and Σ non-deposited seq > 0 siblings; null
 * when there is none or that sum is 0.00.
 */
async function periodRows(
  db: Db,
  deposit: TaxDepositWithPeriodKind,
  transition: Pick<DepositDetailRow, "credits" | "paymentsUnavailable">,
): Promise<
  Pick<
    DepositDetailRow,
    "siblings" | "alreadyDeposited" | "stillOwedEarlier" | "additionalDeposit" | "form941DueDate"
  >
> {
  const rows = await db
    .select()
    .from(taxDeposits)
    .where(
      and(
        eq(taxDeposits.jurisdiction, deposit.jurisdiction),
        eq(taxDeposits.periodStart, deposit.periodStart),
        eq(taxDeposits.periodKind, deposit.periodKind),
        liveDeposit,
        ne(taxDeposits.id, deposit.id),
      ),
    )
    .orderBy(asc(taxDeposits.seq), asc(taxDeposits.id));
  const siblings = rows.map((r) => ({ id: r.id, seq: r.seq, status: r.status, amount: r.amount }));
  const sum = (list: DepositSibling[]) => list.reduce((a, r) => a + parseCents(r.amount), 0);
  const isOpen = (r: DepositSibling) => r.status === "pending" || r.status === "overdue";
  const depositedSiblings = sum(siblings.filter((r) => r.status === "deposited"));
  const depositedEarlier = sum(
    siblings.filter((r) => r.status === "deposited" && r.seq < deposit.seq),
  );
  const fromCredits =
    deposit.jurisdiction !== "federal" && !transition.paymentsUnavailable
      ? transition.credits.reduce((a, c) => a + parseCents(c.applied), 0) +
        (deposit.periodKind === "month" ? depositedSiblings : 0)
      : deposit.jurisdiction === "federal"
        ? depositedEarlier
        : depositedSiblings;
  const stillOwedEarlier = sum(siblings.filter((r) => isOpen(r) && r.seq < deposit.seq));
  const year = Number(deposit.periodStart.slice(0, 4));
  const quarter = quarterOfMonth(Number(deposit.periodStart.slice(5, 7)));
  return {
    siblings,
    alreadyDeposited: formatCents(fromCredits),
    stillOwedEarlier: formatCents(stillOwedEarlier),
    additionalDeposit: deposit.seq === 0 ? additionalFor(siblings) : null,
    form941DueDate: deposit.jurisdiction === "federal" ? filingDueDate(year, quarter) : null,
  };
}

/** PAY-193 round 3 D3: what a seq 0 row's period still owes on its seq > 0 rows. */
function additionalFor(siblings: DepositSibling[]): DepositDetailRow["additionalDeposit"] {
  const later = siblings.filter((r) => r.seq > 0);
  const unpaid = later.filter((r) => r.status !== "deposited");
  const cents = unpaid.reduce((a, r) => a + parseCents(r.amount), 0);
  const target = unpaid[0] ?? later.at(-1);
  if (!target || cents === 0) return null;
  return { id: target.id, amount: formatCents(cents) };
}

function toCreditRow(c: DepositCredit): DepositCreditRow {
  return {
    depositId: c.depositId,
    periodStart: c.periodStart,
    periodKind: c.periodKind,
    depositedOn: c.depositedOn ?? "",
    amount: formatCents(c.amountCents),
    applied: formatCents(c.appliedCents),
  };
}

/**
 * Spec 23 §7: liability, credits, overpayment and replacement for one row,
 * derived by the same pure planner the sync uses (read-only here), so the
 * sync and the API can never disagree.
 */
async function transitionDetail(
  db: Db,
  deposit: TaxDepositWithPeriodKind,
  breakdownTotal: string,
): Promise<
  Pick<
    DepositDetailRow,
    "liability" | "credits" | "overpaid" | "overpaidAnchor" | "paymentsUnavailable" | "replacedBy"
  >
> {
  const year = Number(deposit.periodStart.slice(0, 4));
  const month = Number(deposit.periodStart.slice(5, 7));
  const none = { credits: [], overpaid: "0.00", overpaidAnchor: false, replacedBy: [] };
  if (deposit.jurisdiction === "federal") {
    return {
      ...none,
      liability: await computeDepositAmount(db, year, month),
      paymentsUnavailable: false,
    };
  }
  const quarter = quarterOfMonth(month);
  const filter = { state: deposit.jurisdiction, year, quarter };
  const unit = (await loadStateUnits(db, filter))[0] ?? {
    ...filter,
    liability: [0, 0, 0] as [number, number, number],
    live: [],
  };
  const replacedBy =
    deposit.status === "superseded"
      ? unit.live
          .filter((r) => r.kind !== deposit.periodKind)
          .map((r) => ({ id: r.id, periodStart: r.periodStart, periodKind: r.kind }))
      : [];
  let plan: QuarterPlan;
  try {
    plan = planUnit(unit, await loadStateSchedules(db), todayIso());
  } catch {
    // Data error in this period: show the row, without the payment figures.
    return { ...none, liability: breakdownTotal, paymentsUnavailable: true, replacedBy };
  }
  const m = (month - 1) % 3;
  const isQuarter = deposit.periodKind === "quarter";
  const credits = (isQuarter ? plan.quarterCredits : (plan.monthCredits[m] ?? []))
    .filter((c) => c.depositId !== deposit.id)
    .map(toCreditRow);
  return {
    liability: formatCents(isQuarter ? plan.liabilityCents : (unit.liability[m] ?? 0)),
    credits,
    overpaid: formatCents(plan.overpaidCents),
    overpaidAnchor: plan.overpaidAnchorId === deposit.id,
    paymentsUnavailable: false,
    replacedBy,
  };
}
