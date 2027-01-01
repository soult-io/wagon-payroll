/**
 * PAY-316: tells admins by email which employees of a filed year didn't get
 * their W-2 because it doesn't match the filing (w2-not-sent.ts), and what to
 * do by the due date. Each email ends with a comment that names its stage and
 * the cases in it (employee id, reason, and why only support can help); those
 * comments are the record of who was mailed about, so there is no other state.
 */

import { and, eq, like, ne, sql } from "drizzle-orm";
import { emailOutbox } from "@payroll/db";
import { EVENT_TYPE, escapeHtml, w2NotSent as tplW2NotSent } from "@payroll/notifications";
import { daysUntil, isSupportOnly, type W2NotSentEmployee } from "@payroll/shared";
import type { AppConfig } from "../config.js";
import type { Db } from "../db.js";
import { queueAdminEmail } from "../notify/admins.js";
import { templateContext } from "../notify/outbox.js";
import { annualDueDate, type W2Figures } from "./annual.js";
import { asFiledView } from "./w2-as-filed-list.js";
import { LAST_DAY_LATE } from "./w2-hold-warning.js";
import { currentFiledYearView, type NotSentEmployee } from "./w2-not-sent.js";

const W2_NOT_SENT_LOCK = sql`SELECT pg_advisory_xact_lock(hashtext('w2_not_sent'))`;

/** The reminder a day belongs to; a missed run is caught up on a later day of its stage. */
function stageOf(daysLeft: number): string {
  if (daysLeft < 0) return "late";
  if (daysLeft <= 1) return String(daysLeft);
  return daysLeft <= 7 ? "7" : "first";
}

/** What an employee's email is about: their reason and, when only support can help, why. */
const stateOf = (e: NamedEmployee): string =>
  isSupportOnly(e) ? `${e.reason}-${e.asFiled?.reason}` : e.reason;
/** An employee with their state: another state is a new case. */
const caseKey = (e: NamedEmployee): string => `${e.employeeId}-${stateOf(e)}`;
const markerStart = (year: number): string => `w2-not-sent:${year}:`;

/** An employee the email names. */
type NamedEmployee = NotSentEmployee & Pick<W2NotSentEmployee, "asFiled">;

/** Each with `asFiled`; `figures`: the W-2s that `notSent` comes from. */
async function withAsFiled(
  deps: { db: Db; config: AppConfig },
  year: number,
  notSent: readonly NotSentEmployee[],
  figures: readonly W2Figures[],
): Promise<NamedEmployee[]> {
  const { asFiled } = await asFiledView(deps, year, figures);
  const entries = new Map(asFiled.map((e) => [e.employeeId, e]));
  return notSent.map((employee) => {
    const entry = entries.get(employee.employeeId);
    if (entry === undefined) return employee;
    const { canPrint, reason, state, olderCopy } = entry;
    return {
      ...employee,
      asFiled: {
        canPrint,
        ...(reason ? { reason } : {}),
        ...(state ? { state } : {}),
        ...(olderCopy ? { olderCopy } : {}),
      },
    };
  });
}

/**
 * A comment can give the reason alone for somebody the email sent to support.
 * The email's own words then tell: these follow the employee's name (after
 * `before`) and no other text of the email has them. They are the words of the
 * stored emails, so they stay as they are when the texts for new emails change.
 */
const SUPPORT_WORDS = [
  {
    code: "w2_revisions_differ",
    before: "Our record of the W-2 you filed for ",
    after: " was changed later, and the details are different.",
  },
  {
    code: "w2_changed_after_filing",
    before: "<p>",
    after: " got a different W-2 from this app after you filed.",
  },
] as const;

interface StoredEmail {
  body: string;
  stage: string;
  /** The keys in its comment. */
  cases: string[];
}

/** The key gives a support reason after the state: "id-reason-code". */
const hasSupportCode = (key: string): boolean => key.split("-").length > 2;

/** The state an email gave for this employee; null: it isn't about them. */
function mailedState({ body, cases }: StoredEmail, e: NamedEmployee): string | null {
  const start = `${e.employeeId}-`;
  const state = cases.find((key) => key.startsWith(start))?.slice(start.length);
  if (state === undefined) return null;
  // An email with a code in any key has one for everybody it sent to support.
  if (cases.some(hasSupportCode)) return state;
  // Alone in it, the words are about them, also under an earlier name.
  const found = SUPPORT_WORDS.find(({ before, after }) =>
    body.includes(cases.length === 1 ? after : `${before}${escapeHtml(e.legalName)}${after}`),
  );
  return found ? `${state}-${found.code}` : state;
}

/** The year's emails, oldest first, without those that failed. Their text is only compared, never logged. */
async function storedEmails(db: Pick<Db, "select">, year: number): Promise<StoredEmail[]> {
  // The query leaves out the other years; this decides.
  // "$" is the end of the whole body, so nothing inside an email can pass for its marker.
  const comment = new RegExp(`<!-- ${markerStart(year)}([a-z0-9_]+):([a-z0-9_,-]+) -->$`);
  const rows = await db
    .select({ body: emailOutbox.bodyHtml })
    .from(emailOutbox)
    .where(
      and(
        eq(emailOutbox.eventType, EVENT_TYPE.w2NotSent),
        ne(emailOutbox.status, "failed"),
        like(emailOutbox.bodyHtml, `%<!-- ${markerStart(year)}%`),
      ),
    )
    .orderBy(emailOutbox.id);
  return rows.flatMap(({ body }) => {
    const [, stage, cases] = comment.exec(body) ?? [];
    return stage && cases ? [{ body, stage, cases: cases.split(",") }] : [];
  });
}

/** The stages in which this employee was mailed about since their state last changed to the one of now. */
function mailedStages(emails: readonly StoredEmail[], e: NamedEmployee): Set<string> {
  const now = stateOf(e);
  const stages = new Set<string>();
  for (const mail of emails) {
    const state = mailedState(mail, e);
    if (state === null) continue;
    if (state === now) stages.add(mail.stage);
    else stages.clear();
  }
  return stages;
}

/** One email per admin about everybody who is due one on `today`, for the tax year before it. */
export async function sendW2NotSentNotices(
  deps: { db: Db; config: AppConfig },
  opts: { today: string },
): Promise<{ sent: number }> {
  const { db, config } = deps;
  const year = Number(opts.today.slice(0, 4)) - 1;
  const view = await currentFiledYearView(deps, year);
  if (view.notSent.length === 0) return { sent: 0 };
  const { recomputeSafe, figures } = view;
  const notSent = await withAsFiled(deps, year, view.notSent, figures);
  const dueDate = annualDueDate(year);
  const daysLeft = daysUntil(dueDate, opts.today);
  const stage = stageOf(daysLeft);
  const sent = await db.transaction(async (tx) => {
    await tx.execute(W2_NOT_SENT_LOCK);
    const emails = await storedEmails(tx, year);
    const mailed = new Map(notSent.map((e) => [e.employeeId, mailedStages(emails, e)]));
    const due = notSent.filter((e) => {
      const stages = mailed.get(e.employeeId);
      // After LAST_DAY_LATE, only somebody whose last email, if any, gave another state.
      return !stages?.size || (daysLeft >= -LAST_DAY_LATE && !stages.has(stage));
    });
    if (due.length === 0) return 0;
    const rendered = tplW2NotSent(await templateContext(tx, config), {
      employees: due,
      year,
      dueDate,
      daysLeft,
      // Its step speaks of "every employee named here", so all of them have to be.
      recomputeSafe: recomputeSafe && due.length === notSent.length,
      reminder: due.every((e) => mailed.get(e.employeeId)?.size),
    });
    return queueAdminEmail(tx, {
      eventType: EVENT_TYPE.w2NotSent,
      marker: `${markerStart(year)}${stage}:${due.map(caseKey).join(",")}`,
      rendered,
    });
  });
  return { sent };
}
