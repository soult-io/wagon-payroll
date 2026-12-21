/**
 * PAY-222 part 1: warn admins before and after the W-2 due date while a W-2
 * is on hold and someone still has to get theirs. It only reports: who gets
 * the year notice, the W-3 and "mark filed" are decided elsewhere.
 */

import { and, eq, gte, inArray, isNotNull, lte, sql } from "drizzle-orm";
import { employees, payrollRuns, w2Furnishings } from "@payroll/db";
import { hasTemplate } from "@payroll/documents";
import { EVENT_TYPE, w2HoldWarning as tplW2HoldWarning } from "@payroll/notifications";
import {
  figuresUnreadableText,
  formNotAvailableText,
  missingTaxConfigText,
  w2IssueText,
} from "@payroll/shared";
import type { AppConfig } from "../config.js";
import type { Db } from "../db.js";
import { sendAdminEmailOnce } from "../notify/admins.js";
import { templateContext } from "../notify/outbox.js";
import {
  annualDueDate,
  isW2Blocked,
  MissingTaxConfigError,
  notifiedYears,
  type W2Figures,
  w2FiguresWithYearIssues,
} from "./annual.js";
import { AnnualFiguresDefectError, type W2IssueCode } from "./w2-boxes.js";

const W2_HOLD_LOCK = sql`SELECT pg_advisory_xact_lock(hashtext('w2_hold_warning'))`;
const DAY_MS = 86_400_000;
/** The IRS penalty tier for a W-2 up to 30 days late ends here; so do the emails. */
const LAST_DAY_LATE = 30;

/** Something that holds every W-2 of the year. */
export interface W2YearReason {
  code:
    | "missing_tax_config"
    | "form_not_available"
    | "figures_unreadable"
    | "reconciliation_mismatch";
  state?: string;
}

export interface W2HoldStatus {
  yearReasons: W2YearReason[];
  /** W-2s on hold, by employee id; code and state of each block only. */
  employees: {
    employeeId: number;
    legalName: string;
    issues: { code: W2IssueCode; state?: string }[];
  }[];
  /** W-2 employees paid in the year who have no W-2 furnishing on record. */
  owed: number;
  /** The year's "your W-2 is ready" email already went out. */
  notified: boolean;
}

/**
 * The reminder a day belongs to; each is sent once. null: more than 30 days
 * late. A day between two reminders belongs to the earlier one, so a missed
 * tick or a new hold is reported at the next tick.
 */
export function w2HoldStage(daysLeft: number): string | null {
  if (daysLeft < -LAST_DAY_LATE) return null;
  if (daysLeft < 0) return `late-${Math.ceil(-daysLeft / 7)}`;
  return String([0, 1, 3, 7, 14].find((stage) => daysLeft <= stage) ?? "start");
}

/**
 * The date to aim for: the last weekday on or before January 30. A few states
 * word their deadline to employees slightly earlier than the federal one.
 */
export function w2TargetDate(year: number): string {
  const d = new Date(Date.UTC(year + 1, 0, 30));
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** Ids of the W-2 employees paid in the year without any furnishing row for it. */
async function owedEmployeeIds(db: Db, year: number): Promise<Set<number>> {
  const paid = await db
    .selectDistinct({ id: payrollRuns.employeeId })
    .from(payrollRuns)
    .innerJoin(employees, eq(payrollRuns.employeeId, employees.id))
    .where(
      and(
        eq(payrollRuns.status, "issued"),
        eq(employees.employmentType, "w2"),
        gte(payrollRuns.payDate, `${year}-01-01`),
        lte(payrollRuns.payDate, `${year}-12-31`),
      ),
    );
  const furnished = await db
    .selectDistinct({ id: w2Furnishings.employeeId })
    .from(w2Furnishings)
    .where(eq(w2Furnishings.taxYear, year));
  const owed = new Set(paid.map((r) => r.id));
  for (const { id } of furnished) owed.delete(id);
  return owed;
}

/**
 * Which of these employees have a login (employees.user_id set): only they
 * can get the year notice. A yes/no per employee; nothing else is read.
 */
async function withLogin(db: Db, employeeIds: readonly number[]): Promise<Set<number>> {
  if (employeeIds.length === 0) return new Set();
  const rows = await db
    .select({ id: employees.id })
    .from(employees)
    .where(and(inArray(employees.id, [...employeeIds]), isNotNull(employees.userId)));
  return new Set(rows.map((r) => r.id));
}

/** The year's figures and what holds all of them; unknown errors propagate. */
async function yearFigures(
  db: Db,
  year: number,
): Promise<{ figures: W2Figures[]; reasons: W2YearReason[] }> {
  const reasons: W2YearReason[] = hasTemplate(year, "fw2") ? [] : [{ code: "form_not_available" }];
  try {
    const { figures, yearIssues } = await w2FiguresWithYearIssues(db, year);
    for (const { state } of yearIssues) {
      reasons.push({ code: "reconciliation_mismatch", ...(state ? { state } : {}) });
    }
    return { figures, reasons };
  } catch (err) {
    if (err instanceof MissingTaxConfigError) reasons.push({ code: "missing_tax_config" });
    else if (err instanceof AnnualFiguresDefectError) reasons.push({ code: "figures_unreadable" });
    else throw err;
    return { figures: [], reasons };
  }
}

/**
 * The status plus `waitAll` (no W-2 of the year may be handed out yet) and
 * `loginIds` (the held employees who have a login).
 */
async function holdDetails(
  db: Db,
  year: number,
): Promise<{ status: W2HoldStatus; waitAll: boolean; loginIds: Set<number> } | null> {
  const owed = await owedEmployeeIds(db, year);
  if (owed.size === 0) return null;
  const notified = (await notifiedYears(db)).includes(year);
  const { figures, reasons } = await yearFigures(db, year);
  // PAY-222 part 2 (R1): a blocked W-2 holds only its own employee, so one
  // who already has the W-2 holds nobody, before or after the year notice.
  const held = figures.filter((f) => isW2Blocked(f) && owed.has(f.employeeId));
  if (reasons.length === 0 && held.length === 0) return null;
  return {
    status: {
      yearReasons: reasons,
      employees: held
        .map((f) => ({
          employeeId: f.employeeId,
          legalName: f.legalName,
          issues: f.issues
            .filter((i) => i.severity === "block")
            .map(({ code, state }) => ({ code, ...(state ? { state } : {}) })),
        }))
        .sort((a, b) => a.employeeId - b.employeeId),
      owed: owed.size,
      notified,
    },
    // R3 reconciles the readable W-2s even while one has withheld totals, so
    // only a year-level reason leaves every W-2 unproven.
    waitAll: reasons.length > 0,
    loginIds: await withLogin(
      db,
      held.map((f) => f.employeeId),
    ),
  };
}

/** What holds the year's W-2s, or null when nothing is held or nobody is owed one. */
export async function w2HoldStatus(db: Db, year: number): Promise<W2HoldStatus | null> {
  return (await holdDetails(db, year))?.status ?? null;
}

function yearReasonText({ code, state }: W2YearReason, year: number): string {
  switch (code) {
    case "missing_tax_config":
      return missingTaxConfigText(year);
    case "form_not_available":
      return formNotAvailableText(year);
    case "figures_unreadable":
      return figuresUnreadableText(year);
    case "reconciliation_mismatch":
      return w2IssueText({ code, state }, { legalName: "", year });
  }
}

/**
 * One warning per admin per stage for the tax year before `today` (the
 * company-local date). A stage with nothing on hold is not used up.
 */
export async function sendW2HoldWarnings(
  deps: { db: Db; config: AppConfig },
  opts: { today: string },
): Promise<{ sent: number }> {
  const { db, config } = deps;
  const year = Number(opts.today.slice(0, 4)) - 1;
  const dueDate = annualDueDate(year);
  const daysLeft = Math.round((Date.parse(dueDate) - Date.parse(opts.today)) / DAY_MS);
  const stage = w2HoldStage(daysLeft);
  if (stage === null) return { sent: 0 };
  const details = await holdDetails(db, year);
  if (details === null) return { sent: 0 };

  const { status, waitAll, loginIds } = details;
  const targetDate = w2TargetDate(year);
  const rendered = tplW2HoldWarning(await templateContext(db, config), {
    taxYear: year,
    dueDate,
    targetDate: opts.today <= targetDate ? targetDate : null,
    daysLeft,
    owed: status.owed,
    notified: status.notified,
    waitAll,
    yearReasons: status.yearReasons.map((r) => yearReasonText(r, year)),
    employees: status.employees.map(({ employeeId, legalName, issues }) => ({
      name: legalName,
      reasons: issues.map((i) => w2IssueText(i, { legalName, year })),
      hasLogin: loginIds.has(employeeId),
    })),
  });
  const sent = await sendAdminEmailOnce(db, {
    lock: W2_HOLD_LOCK,
    eventType: EVENT_TYPE.w2HoldWarning,
    marker: `w2-hold:${year}:${stage}`,
    rendered,
  });
  return { sent };
}
