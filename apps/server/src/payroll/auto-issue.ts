/**
 * PAY-275: approved payrolls whose pay date has passed and that are not
 * issued yet. An approved run has no effect until it is issued (no payslip,
 * no employee email, left out of deposits and Form 941), so admins get a
 * daily digest of them (part A). Part B's auto-issue job reuses the same
 * list.
 *
 * "Today" is always the company-local date (localDate(now, config.appTz)),
 * never the UTC date. Dates compare as ISO strings.
 */

import { and, eq, inArray, like, lte, sql } from "drizzle-orm";
import { emailOutbox, employees, payrollRuns } from "@payroll/db";
import { EVENT_TYPE, payrollIssuePending as tplPayrollIssuePending } from "@payroll/notifications";
import type { AppConfig } from "../config.js";
import type { Db } from "../db.js";
import { adminUserIds } from "../notify/admins.js";
import { templateContext } from "../notify/outbox.js";
import { lateTrigger, type LateTrigger } from "./late-issue.js";
import { YTD_KEY_ORDER } from "./resolve.js";
import { localDate } from "./run-dates.js";

/** Serialises the daily digest's check-then-insert (SYNC_LOCK pattern). */
const ISSUE_REMINDER_LOCK = sql`SELECT pg_advisory_xact_lock(hashtext('payroll_issue_reminder'))`;

export interface NotIssuedRun {
  publicId: string;
  employeeId: number;
  periodStart: string;
  periodEnd: string;
  payDate: string;
  /** Non-null when the run needs the late-issue confirmation (PAY-193 L4). */
  late: LateTrigger | null;
}

/**
 * Approved runs with pay_date <= today, in the D2 order (pay_date,
 * period_start, id). `late` uses the work state the run was computed with.
 */
export async function notIssuedRuns(
  db: Pick<Db, "select">,
  today: string,
): Promise<NotIssuedRun[]> {
  const rows = await db
    .select({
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

  const marker = `<!-- issue-reminder:${today} -->`;
  const names = new Map(
    (
      await db
        .select({ id: employees.id, legalName: employees.legalName })
        .from(employees)
        .where(
          inArray(
            employees.id,
            runs.map((r) => r.employeeId),
          ),
        )
    ).map((e) => [e.id, e.legalName]),
  );
  const rendered = tplPayrollIssuePending(await templateContext(db, config), {
    runs: runs.map((r) => ({
      employeeName: names.get(r.employeeId) ?? `Employee #${r.employeeId}`,
      periodStart: r.periodStart,
      periodEnd: r.periodEnd,
      payDate: r.payDate,
      needsLateConfirmation: r.late !== null,
    })),
  });

  // Check-then-insert under one advisory lock, so two concurrent ticks never
  // both send. The marker is matched only on this event type and as the exact
  // trailing comment, so no other email's text (e.g. a name) can block it.
  return db.transaction(async (tx) => {
    await tx.execute(ISSUE_REMINDER_LOCK);
    const existing = await tx
      .select({ id: emailOutbox.id })
      .from(emailOutbox)
      .where(
        and(
          eq(emailOutbox.eventType, EVENT_TYPE.payrollIssuePending),
          like(emailOutbox.bodyHtml, `%${marker}`),
        ),
      )
      .limit(1);
    if (existing[0]) return { sent: 0 };
    const admins = await adminUserIds(tx);
    if (admins.length === 0) return { sent: 0 };
    await tx.insert(emailOutbox).values(
      admins.map((userId) => ({
        userId,
        eventType: EVENT_TYPE.payrollIssuePending,
        subject: rendered.subject,
        bodyHtml: `${rendered.html}${marker}`,
      })),
    );
    return { sent: admins.length };
  });
}
