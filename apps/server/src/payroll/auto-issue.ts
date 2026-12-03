/**
 * PAY-275: approved payrolls whose pay date has passed and that are not
 * issued yet. An approved run has no effect until it is issued (no payslip,
 * no employee email, left out of deposits and Form 941), so admins get a
 * daily digest of them (part A), and the daily job issues those whose pay
 * date has come in the current month (part B2, autoIssueTick).
 *
 * "Today" is always the company-local date (localDate(now, config.appTz)),
 * never the UTC date. Dates compare as ISO strings.
 */

import { createHash } from "node:crypto";
import { and, eq, gte, inArray, lt, lte, ne, type SQL, sql } from "drizzle-orm";
import { auditEvents, emailOutbox, employees, payrollRuns } from "@payroll/db";
import {
  AUTO_ISSUE_REFUSAL_CODES,
  type AutoIssueRefusalCode,
  EVENT_TYPE,
  type FiledReturnsText,
  payrollAutoIssued as tplPayrollAutoIssued,
  payrollAutoIssueRefused as tplPayrollAutoIssueRefused,
  payrollIssuePending as tplPayrollIssuePending,
  type RenderedEmail,
} from "@payroll/notifications";
import type { AppConfig } from "../config.js";
import type { Db } from "../db.js";
import {
  closingFilingCorrection,
  closingFilingLabel,
  joinWithAnd,
  parseClosingFilingCode,
} from "../filings/closing-filings.js";
import { errorClass } from "../filings/shared.js";
import { adminUserIds } from "../notify/admins.js";
import { templateContext } from "../notify/outbox.js";
import { PayrollServiceError } from "./errors.js";
import { lateTrigger, type LateTrigger } from "./late-issue.js";
import { YTD_KEY_ORDER } from "./resolve.js";
import { localDate } from "./run-dates.js";
import { OPEN_RUN_STATUSES, transitionRunDetailed } from "./runs.js";

/** Serialises each admin email's check-then-insert (SYNC_LOCK pattern). */
const ISSUE_REMINDER_LOCK = sql`SELECT pg_advisory_xact_lock(hashtext('payroll_issue_reminder'))`;
const AUTO_ISSUED_LOCK = sql`SELECT pg_advisory_xact_lock(hashtext('payroll_auto_issued'))`;
const AUTO_ISSUE_REFUSED_LOCK = sql`SELECT pg_advisory_xact_lock(hashtext('payroll_auto_issue_refused'))`;

/** Audit actor of the job (S7), as for the other system jobs. */
const SCHEDULER = "scheduler";

export interface NotIssuedRun {
  publicId: string;
  employeeId: number;
  periodStart: string;
  periodEnd: string;
  payDate: string;
  /** Non-null when the run needs the late-issue confirmation (PAY-193 L4). */
  late: LateTrigger | null;
}

/** A NotIssuedRun with its row id (the D2 key's last part); internal to this module. */
interface DueRun extends NotIssuedRun {
  id: number;
}

/**
 * Approved runs with pay_date <= today, in the D2 order (pay_date,
 * period_start, id). `late` uses the work state the run was computed with.
 */
export async function notIssuedRuns(
  db: Pick<Db, "select">,
  today: string,
): Promise<NotIssuedRun[]> {
  return (await dueRuns(db, today)).map(({ id: _id, ...run }) => run);
}

async function dueRuns(db: Pick<Db, "select">, today: string): Promise<DueRun[]> {
  const rows = await db
    .select({
      id: payrollRuns.id,
      publicId: payrollRuns.publicId,
      employeeId: payrollRuns.employeeId,
      periodStart: payrollRuns.periodStart,
      periodEnd: payrollRuns.periodEnd,
      payDate: payrollRuns.payDate,
      workState: sql<string | null>`${payrollRuns.runSnapshot}#>>'{inputs,state,workState}'`,
    })
    .from(payrollRuns)
    .where(and(eq(payrollRuns.status, "approved"), lte(payrollRuns.payDate, today)))
    .orderBy(...YTD_KEY_ORDER);
  return rows.map(({ workState, ...run }) => ({
    ...run,
    late: lateTrigger(run.payDate, today, workState ?? null),
  }));
}

/**
 * The daily approved-not-issued digest: one payroll_issue_pending row per
 * admin listing every run from notIssuedRuns minus `exclude` (public ids).
 * Idempotent per day: nothing is sent when a payroll_issue_pending outbox row
 * already ends with the `<!-- issue-reminder:<today> -->` marker. Returns the
 * number of rows written.
 */
export async function sendIssueReminders(
  deps: { db: Db; config: AppConfig },
  opts: { now: Date; exclude?: readonly string[] },
): Promise<{ sent: number }> {
  const { db, config } = deps;
  const today = localDate(opts.now, config.appTz);
  const exclude = new Set(opts.exclude ?? []);
  const runs = (await notIssuedRuns(db, today)).filter((r) => !exclude.has(r.publicId));
  if (runs.length === 0) return { sent: 0 };

  const names = await employeeNames(db, runs);
  const rendered = tplPayrollIssuePending(await templateContext(db, config), {
    runs: runs.map((r) => ({
      employeeName: names(r.employeeId),
      periodStart: r.periodStart,
      periodEnd: r.periodEnd,
      payDate: r.payDate,
      needsLateConfirmation: r.late !== null,
    })),
  });

  const sent = await sendAdminEmailOnce(db, {
    lock: ISSUE_REMINDER_LOCK,
    eventType: EVENT_TYPE.payrollIssuePending,
    marker: `issue-reminder:${today}`,
    rendered,
  });
  return { sent };
}

/** Employee legal names by id, for the admin emails (never amounts). */
async function employeeNames(
  db: Pick<Db, "select">,
  runs: readonly { employeeId: number }[],
): Promise<(employeeId: number) => string> {
  const rows = await db
    .select({ id: employees.id, legalName: employees.legalName })
    .from(employees)
    .where(
      inArray(
        employees.id,
        runs.map((r) => r.employeeId),
      ),
    );
  const names = new Map(rows.map((e) => [e.id, e.legalName]));
  return (employeeId) => names.get(employeeId) ?? `Employee #${employeeId}`;
}

/**
 * One row per admin of `rendered`, unless a row of `eventType` already ends
 * with the `<!-- marker -->` comment. Check-then-insert under one advisory
 * lock, so two concurrent ticks never both send. The marker is matched only
 * on this event type and as the exact trailing comment, so no other email's
 * text (e.g. a name) can block it. Returns the number of rows written.
 */
async function sendAdminEmailOnce(
  db: Db,
  opts: { lock: SQL; eventType: string; marker: string; rendered: RenderedEmail },
): Promise<number> {
  const marker = `<!-- ${opts.marker} -->`;
  return db.transaction(async (tx) => {
    await tx.execute(opts.lock);
    const existing = await tx
      .select({ id: emailOutbox.id })
      .from(emailOutbox)
      .where(
        and(
          eq(emailOutbox.eventType, opts.eventType),
          // Exact trailing match: LIKE would read a "_" or "%" in the marker as a wildcard.
          sql`right(${emailOutbox.bodyHtml}, ${marker.length}) = ${marker}`,
        ),
      )
      .limit(1);
    if (existing[0]) return 0;
    const admins = await adminUserIds(tx);
    if (admins.length === 0) return 0;
    await tx.insert(emailOutbox).values(
      admins.map((userId) => ({
        userId,
        eventType: opts.eventType,
        subject: opts.rendered.subject,
        bodyHtml: `${opts.rendered.html}${marker}`,
      })),
    );
    return admins.length;
  });
}

// ---------------------------------------------------------------------------
// Part B2: the auto-issue job
// ---------------------------------------------------------------------------

export interface AutoIssueTickResult {
  /** Runs issued in this tick. */
  issued: number;
  /** Runs already issued or voided by a concurrent action (silent skip). */
  skipped: number;
  /** Refusals in this tick by reason code (counts only). */
  refused: Partial<Record<AutoIssueRefusalCode, number>>;
  /**
   * Runs that got a NEW refusal email in this tick (public ids): the daily
   * reminder leaves them out. A repeat refusal whose email was already sent
   * stays in the reminder.
   */
  refusedRunIds: string[];
}

/** Codes with their own refusal text (internal_error is the fallback, never an error code). */
const REFUSAL_CODES: ReadonlySet<string> = new Set(
  AUTO_ISSUE_REFUSAL_CODES.filter((c) => c !== "internal_error"),
);

/** The refusal code of an issue error; anything unexplained is internal_error. */
function refusalCode(err: unknown): AutoIssueRefusalCode {
  return err instanceof PayrollServiceError && REFUSAL_CODES.has(err.code)
    ? (err.code as AutoIssueRefusalCode)
    : "internal_error";
}

/**
 * S6: the employee has an open run (draft, awaiting_approval or approved)
 * paid in the same year whose D2 key (pay_date, period_start, id) sorts
 * before this run's. Issuing this one first would make that run unissuable
 * (ytd_order_conflict), and no human is present to notice.
 */
async function hasEarlierOpenRun(db: Pick<Db, "select">, run: DueRun): Promise<boolean> {
  const year = Number(run.payDate.slice(0, 4));
  const rows = await db
    .select({ id: payrollRuns.id })
    .from(payrollRuns)
    .where(
      and(
        eq(payrollRuns.employeeId, run.employeeId),
        inArray(payrollRuns.status, [...OPEN_RUN_STATUSES]),
        ne(payrollRuns.id, run.id),
        gte(payrollRuns.payDate, `${year}-01-01`),
        lt(payrollRuns.payDate, `${year + 1}-01-01`),
        sql`(${payrollRuns.payDate}, ${payrollRuns.periodStart}, ${payrollRuns.id}) < (${run.payDate}::date, ${run.periodStart}::date, ${run.id}::integer)`,
      ),
    )
    .limit(1);
  return rows.length > 0;
}

/** The filed returns of a pay_period_filed error, worded for the email (no amounts). */
function filedReturnsText(err: unknown): FiledReturnsText | undefined {
  if (!(err instanceof PayrollServiceError) || err.code !== "pay_period_filed") return undefined;
  const codes = err.details?.forms;
  const filed = (Array.isArray(codes) ? codes : [])
    .map(parseClosingFilingCode)
    .filter((f) => f !== null);
  if (filed.length === 0) return undefined;
  return {
    forms: joinWithAnd(filed.map(closingFilingLabel)),
    corrections: joinWithAnd(filed.map(closingFilingCorrection)),
    plural: filed.length > 1,
  };
}

/**
 * A refused run: the run.auto_issue_refused audit row (no amounts), then the
 * always-on refusal email, once per run and code. Returns true when the
 * email was sent in this call.
 */
async function recordRefusal(
  deps: { db: Db; config: AppConfig },
  run: NotIssuedRun,
  code: AutoIssueRefusalCode,
  err: unknown,
): Promise<boolean> {
  const { db, config } = deps;
  // Deliberate: one audit row per refused attempt (every tick), while the
  // email below goes out once per run and code.
  await db.insert(auditEvents).values({
    actorId: SCHEDULER,
    action: "run.auto_issue_refused",
    entity: "payroll_run",
    entityId: run.publicId,
    before: null,
    after: { payDate: run.payDate, reason: code },
  });
  const names = await employeeNames(db, [run]);
  const filed = filedReturnsText(err);
  const rendered = tplPayrollAutoIssueRefused(await templateContext(db, config), {
    employeeName: names(run.employeeId),
    payDate: run.payDate,
    reasonCode: code,
    ...(filed ? { filed } : {}),
  });
  const sent = await sendAdminEmailOnce(db, {
    lock: AUTO_ISSUE_REFUSED_LOCK,
    eventType: EVENT_TYPE.payrollAutoIssueRefused,
    marker: `auto-issue-refused:${run.publicId}:${code}`,
    rendered,
  });
  return sent > 0;
}

/**
 * Issue one run as the job (S3, S5, S6): one transaction per run, so a
 * refusal never rolls back another run and no lock is held across
 * employees. Returns the outcome; a refusal carries its code and error.
 */
async function autoIssueOne(
  deps: { db: Db; config: AppConfig },
  run: DueRun,
  now: Date,
): Promise<"issued" | "skipped" | { code: AutoIssueRefusalCode; err: unknown }> {
  try {
    if (await hasEarlierOpenRun(deps.db, run)) return { code: "earlier_run_open", err: null };
    await transitionRunDetailed(
      { ...deps, clock: () => now },
      { publicId: run.publicId, action: "issue", actorId: SCHEDULER, trigger: "pay_date" },
    );
    return "issued";
  } catch (err) {
    // Issued or voided by a concurrent click or tick: nothing to do.
    if (err instanceof PayrollServiceError && err.code === "invalid_transition") return "skipped";
    return { code: refusalCode(err), err };
  }
}

/**
 * PAY-275 part B2: issue every approved run whose pay date has come (S3),
 * in D2 order. Eligible: pay_date <= today, not late (S4: late runs need
 * the admin's attestation) and (PL-4) a pay date in the current month;
 * older approved runs stay in the reminder only. A refusal writes
 * run.auto_issue_refused and emails the admins once per run and code
 * (fixed text per code, never the error's message). After the loop, one
 * payroll_auto_issued digest per admin lists the runs issued (PL-1), once
 * per day. The log line carries counts and error classes only.
 */
export async function autoIssueTick(
  deps: { db: Db; config: AppConfig },
  opts: { now: Date },
): Promise<AutoIssueTickResult> {
  const { db, config } = deps;
  const today = localDate(opts.now, config.appTz);
  const month = today.slice(0, 7);
  const eligible = (await dueRuns(db, today)).filter(
    (r) => r.late === null && r.payDate.slice(0, 7) === month,
  );
  const result: AutoIssueTickResult = { issued: 0, skipped: 0, refused: {}, refusedRunIds: [] };
  const issued: NotIssuedRun[] = [];
  for (const run of eligible) {
    const outcome = await autoIssueOne(deps, run, opts.now);
    if (outcome === "issued") {
      issued.push(run);
      continue;
    }
    if (outcome === "skipped") {
      result.skipped += 1;
      continue;
    }
    await refuse(deps, run, outcome, result);
  }
  result.issued = issued.length;
  // Isolated: a digest failure must not lose refusedRunIds for the reminder.
  if (issued.length > 0)
    await isolatedStep("digest", () => sendAutoIssuedDigest(deps, today, issued));
  if (result.issued + result.skipped > 0 || Object.keys(result.refused).length > 0) {
    // Counts by code only: no ids, no names (PAY-103 R18).
    const { issued: n, skipped, refused } = result;
    console.log(`[payroll] auto-issue: ${JSON.stringify({ issued: n, skipped, refused })}`);
  }
  return result;
}

/** A refused run: count it, then record it (audit + once-per-code email). */
async function refuse(
  deps: { db: Db; config: AppConfig },
  run: NotIssuedRun,
  outcome: { code: AutoIssueRefusalCode; err: unknown },
  result: AutoIssueTickResult,
): Promise<void> {
  const { code, err } = outcome;
  if (code === "internal_error") {
    console.error(`[payroll] auto-issue: unexpected error (${errorClass(err)})`);
  }
  result.refused[code] = (result.refused[code] ?? 0) + 1;
  const sent = await isolatedStep("refusal record", () => recordRefusal(deps, run, code, err));
  if (sent) result.refusedRunIds.push(run.publicId);
}

/** One step of the job whose failure is logged by class and never stops the tick. */
async function isolatedStep<T>(label: string, step: () => Promise<T>): Promise<T | null> {
  try {
    return await step();
  } catch (err) {
    console.error(`[payroll] auto-issue: ${label} failed (${errorClass(err)})`);
    return null;
  }
}

/**
 * PL-1: one digest per admin of the runs issued in this tick. The marker is
 * keyed on the day and the issued runs, so every issued run lands in
 * exactly one digest while a replay of the same set is deduplicated.
 */
async function sendAutoIssuedDigest(
  deps: { db: Db; config: AppConfig },
  today: string,
  runs: readonly NotIssuedRun[],
): Promise<void> {
  const { db, config } = deps;
  const names = await employeeNames(db, runs);
  const rendered = tplPayrollAutoIssued(await templateContext(db, config), {
    runs: runs.map((r) => ({
      employeeName: names(r.employeeId),
      periodStart: r.periodStart,
      periodEnd: r.periodEnd,
      payDate: r.payDate,
    })),
  });
  await sendAdminEmailOnce(db, {
    lock: AUTO_ISSUED_LOCK,
    eventType: EVENT_TYPE.payrollAutoIssued,
    marker: `auto-issued:${today}:${runSetKey(runs)}`,
    rendered,
  });
}

/** First 16 hex chars of sha256 over the sorted public ids, joined by ",". */
function runSetKey(runs: readonly NotIssuedRun[]): string {
  const ids = runs.map((r) => r.publicId).sort();
  return createHash("sha256").update(ids.join(",")).digest("hex").slice(0, 16);
}
