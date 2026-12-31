/**
 * PAY-222 part 1: warn admins before and after the W-2 due date while a W-2
 * is on hold and someone still has to get theirs. It only reports: who gets
 * the year notice, the W-3 and "mark filed" are decided elsewhere. Part 2: it
 * also says which held W-2s can go out without a state's account number, and
 * keeps reporting a number that was left blank until it is on file.
 */

import { and, eq, gte, inArray, isNotNull, lte, sql } from "drizzle-orm";
import { employees, payrollRuns } from "@payroll/db";
import { hasTemplate } from "@payroll/documents";
import { EVENT_TYPE, w2HoldWarning as tplW2HoldWarning } from "@payroll/notifications";
import {
  figuresUnreadableText,
  formNotAvailableText,
  isStateIdBlockCode,
  keptKey,
  keptKeys,
  missingTaxConfigText,
  type StateNumberGiven,
  stateIdHolds,
  stateName,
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
import { AnnualFiguresDefectError, type W2Issue, type W2IssueCode } from "./w2-boxes.js";
import { electronicW2Channel } from "./w2-consent.js";
import {
  furnishingRowsByEmployee,
  type GivenW2,
  showsStateNumber,
  wasGiven,
} from "./w2-furnish-core.js";
import { w2w3Filed } from "./w2-furnish.js";
import { givenCopiesOf, stateNumbersGiven } from "./w2-state-release.js";
import { statesEverReleased } from "./w2-state-release-core.js";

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
  /** W-2 employees paid in the year who were not given its W-2. */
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

/** Ids of the W-2 employees paid in the year who were not given its W-2 (wasGiven). */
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
  const ids = paid.map((r) => r.id);
  const rows = await furnishingRowsByEmployee(db, ids, year);
  const electronic = await electronicW2Channel(db, ids, year);
  return new Set(ids.filter((id) => !wasGiven(rows.get(id) ?? [], year, electronic.has(id))));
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

/** One state whose number is blank on W-2s: the employees, and those with no W-2 on record. */
interface MissingNumber {
  state: string;
  names: string[];
  owed: string[];
}

/**
 * The state's number is blank on this employee's W-2: it was left blank and
 * the W-2 they were given does not stay in force with the number on it, or a
 * new number that can't be printed holds a W-2 they were given blank.
 */
function numberIsBlank(
  issue: W2Issue,
  given: GivenW2 | undefined,
  kept: boolean,
  everReleased: ReadonlySet<string>,
): boolean {
  const { code, state } = issue;
  // A state never released has nothing to warn about, also when it was filed without a number (PAY-304).
  if (state === undefined || !everReleased.has(state)) return false;
  if (code === "state_id_released") return !kept;
  return isStateIdBlockCode(code) && given !== undefined && !showsStateNumber(given, state);
}

async function missingNumbers(
  db: Db,
  year: number,
  figures: readonly W2Figures[],
  owed: ReadonlySet<number>,
): Promise<MissingNumber[]> {
  const everReleased = await statesEverReleased(db, year);
  if (everReleased.size === 0) return [];
  const given = await givenCopiesOf(db, year, figures);
  const kept = keptKeys(stateNumbersGiven(year, figures, given));
  const byState = new Map<string, MissingNumber>();
  for (const f of figures) {
    const copy = given.get(f.employeeId);
    for (const issue of f.issues) {
      if (issue.state === undefined) continue;
      const isKept = kept.has(keptKey(issue.state, f.employeeId));
      if (!numberIsBlank(issue, copy, isKept, everReleased)) continue;
      const entry = byState.get(issue.state) ?? { state: issue.state, names: [], owed: [] };
      entry.names.push(f.legalName);
      // A W-2 on hold can't be printed, and the held list already names it.
      if (owed.has(f.employeeId) && !isW2Blocked(f)) entry.owed.push(f.legalName);
      byState.set(issue.state, entry);
    }
  }
  return [...byState.values()].sort((a, b) => (a.state < b.state ? -1 : 1));
}

interface HoldDetails {
  /** null: nothing is on hold for anyone who still has to get a W-2. */
  status: W2HoldStatus | null;
  /** No W-2 of the year may be handed out yet. */
  waitAll: boolean;
  /** The held employees who have a login. */
  loginIds: Set<number>;
  /** Any W-2 of the year is on hold, owed or not. */
  anyHeld: boolean;
  /** The state numbers that held employees have on a given copy. */
  numbersGiven: StateNumberGiven[];
  missing: MissingNumber[];
}

async function holdDetails(db: Db, year: number): Promise<HoldDetails | null> {
  const owed = await owedEmployeeIds(db, year);
  if (owed.size === 0 && (await statesEverReleased(db, year)).size === 0) return null;
  const { figures, reasons } = await yearFigures(db, year);
  // PAY-222 part 2 (R1): a blocked W-2 holds only its own employee, so one
  // who already has the W-2 holds nobody, before or after the year notice.
  const held = figures.filter((f) => isW2Blocked(f) && owed.has(f.employeeId));
  const holds = owed.size > 0 && (reasons.length > 0 || held.length > 0);
  // A hold on the whole year: none of them can be handed out yet.
  const missing = await missingNumbers(db, year, figures, reasons.length > 0 ? new Set() : owed);
  if (!holds && missing.length === 0) return null;
  return {
    status: holds ? await holdStatus(db, year, { reasons, held, owed: owed.size }) : null,
    // R3 reconciles the readable W-2s even while one has withheld totals, so
    // only a year-level reason leaves every W-2 unproven.
    waitAll: reasons.length > 0,
    loginIds: await withLogin(
      db,
      held.map((f) => f.employeeId),
    ),
    anyHeld: reasons.length > 0 || figures.some(isW2Blocked),
    numbersGiven: stateNumbersGiven(year, held, await givenCopiesOf(db, year, held)),
    missing,
  };
}

async function holdStatus(
  db: Db,
  year: number,
  h: { reasons: W2YearReason[]; held: readonly W2Figures[]; owed: number },
): Promise<W2HoldStatus> {
  return {
    yearReasons: h.reasons,
    employees: h.held
      .map((f) => ({
        employeeId: f.employeeId,
        legalName: f.legalName,
        issues: f.issues
          .filter((i) => i.severity === "block")
          .map(({ code, state }) => ({ code, ...(state ? { state } : {}) })),
      }))
      .sort((a, b) => a.employeeId - b.employeeId),
    owed: h.owed,
    notified: (await notifiedYears(db)).includes(year),
  };
}

/** What holds the year's W-2s, or null when nothing is held or nobody is owed one. */
export async function w2HoldStatus(db: Db, year: number): Promise<W2HoldStatus | null> {
  return (await holdDetails(db, year))?.status ?? null;
}

/** The held W-2s of the email that can go out without a state's number, by state (names). */
function releaseOffers(
  employees: W2HoldStatus["employees"],
  numbersGiven: readonly StateNumberGiven[],
) {
  const nameOf = new Map(employees.map((e) => [e.employeeId, e.legalName]));
  const names = (ids: readonly number[]) => ids.map((id) => nameOf.get(id) ?? "");
  const rows = employees.map((e) => ({
    employeeId: e.employeeId,
    issues: e.issues.map((i) => ({ ...i, severity: "block" })),
  }));
  // An electronic employee can have a print that shows the number: that copy stays, as on the page.
  return stateIdHolds(rows, numbersGiven).map((h) => ({
    state: stateName(h.state),
    ready: names(h.ready),
    waiting: names(h.waiting),
  }));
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

  const { status, waitAll, loginIds, anyHeld, numbersGiven, missing } = details;
  const held = status?.employees ?? [];
  const filed = await w2w3Filed(db, year);
  const targetDate = w2TargetDate(year);
  const rendered = tplW2HoldWarning(await templateContext(db, config), {
    taxYear: year,
    dueDate,
    targetDate: opts.today <= targetDate ? targetDate : null,
    daysLeft,
    owed: status?.owed ?? 0,
    notified: status?.notified ?? false,
    waitAll,
    yearReasons: (status?.yearReasons ?? []).map((r) => yearReasonText(r, year)),
    employees: held.map(({ employeeId, legalName, issues }) => ({
      name: legalName,
      reasons: issues.map((i) => w2IssueText(i, { legalName, year, filed })),
      hasLogin: loginIds.has(employeeId),
    })),
    offers: releaseOffers(held, numbersGiven),
    missing: missing.map((m) => ({ ...m, state: stateName(m.state) })),
    filed,
    anyHeld,
  });
  const sent = await sendAdminEmailOnce(db, {
    lock: W2_HOLD_LOCK,
    eventType: EVENT_TYPE.w2HoldWarning,
    // A reminder about blank numbers alone must not use up the stage: a W-2
    // put on hold later in it is still reported.
    marker: `w2-hold:${year}:${stage}${status === null ? "-number" : ""}`,
    rendered,
  });
  return { sent };
}
