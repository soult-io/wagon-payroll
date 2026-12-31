/**
 * PAY-316: tells admins by email which employees of a filed year didn't get
 * their W-2 because it doesn't match the filing (w2-not-sent.ts), and what to
 * do by the due date. Each email ends with a comment that names its stage and
 * the employee ids and reasons in it; those comments are the record of who was
 * mailed about, so there is no other state.
 */

import { and, eq, ne, sql } from "drizzle-orm";
import { emailOutbox } from "@payroll/db";
import { EVENT_TYPE, w2NotSent as tplW2NotSent } from "@payroll/notifications";
import { type AsFiledEntry, daysUntil } from "@payroll/shared";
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

/** An employee with their reason: another reason is a new case. */
const caseKey = (e: NotSentEmployee): string => `${e.employeeId}-${e.reason}`;
const markerStart = (year: number): string => `w2-not-sent:${year}:`;

/** The stages each case of the year was mailed in; an email that failed for every admin counts in none. */
async function mailedStages(
  db: Pick<Db, "selectDistinct">,
  year: number,
): Promise<Map<string, Set<string>>> {
  const start = markerStart(year);
  // "$" is the end of the whole body, so nothing inside an email can pass for its marker.
  const marker = sql<
    string | null
  >`substring(${emailOutbox.bodyHtml} from ${`<!-- ${start}([a-z0-9_:,-]+) -->$`})`;
  const rows = await db
    .selectDistinct({ marker })
    .from(emailOutbox)
    .where(and(eq(emailOutbox.eventType, EVENT_TYPE.w2NotSent), ne(emailOutbox.status, "failed")));
  const out = new Map<string, Set<string>>();
  for (const row of rows) {
    const [stage, cases] = (row.marker ?? "").split(":");
    if (!stage || !cases) continue;
    for (const key of cases.split(",")) out.set(key, (out.get(key) ?? new Set()).add(stage));
  }
  return out;
}

/** An employee the email names. */
interface NamedEmployee extends NotSentEmployee {
  /** PAY-317: whether their W-2 can be printed as it was filed, or why not. */
  asFiled?: Pick<AsFiledEntry, "canPrint" | "reason" | "state">;
}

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
    const { canPrint, reason, state } = entry;
    return {
      ...employee,
      asFiled: { canPrint, ...(reason ? { reason } : {}), ...(state ? { state } : {}) },
    };
  });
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
    const mailed = await mailedStages(tx, year);
    const due = notSent.filter((e) => {
      const stages = mailed.get(caseKey(e));
      // After LAST_DAY_LATE, only somebody who was never mailed about for this reason.
      return !stages || (daysLeft >= -LAST_DAY_LATE && !stages.has(stage));
    });
    if (due.length === 0) return 0;
    const rendered = tplW2NotSent(await templateContext(tx, config), {
      employees: due,
      year,
      dueDate,
      daysLeft,
      // Its step speaks of "every employee named here", so all of them have to be.
      recomputeSafe: recomputeSafe && due.length === notSent.length,
      reminder: due.every((e) => mailed.has(caseKey(e))),
    });
    return queueAdminEmail(tx, {
      eventType: EVENT_TYPE.w2NotSent,
      marker: `${markerStart(year)}${stage}:${due.map(caseKey).join(",")}`,
      rendered,
    });
  });
  return { sent };
}
