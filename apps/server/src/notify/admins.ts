/**
 * Who receives admin notifications: every user with the admin role who is
 * not banned (a pending-enrollment admin is banned until onboarding). Shared
 * by the deposit, filing and payroll reminder jobs.
 */

import { and, eq, isNull, or, type SQL, sql } from "drizzle-orm";
import { authUser, emailOutbox } from "@payroll/db";
import type { RenderedEmail } from "@payroll/notifications";
import type { Db } from "../db.js";

export async function adminUserIds(db: Pick<Db, "select">): Promise<string[]> {
  const rows = await db
    .select({ id: authUser.id })
    .from(authUser)
    .where(
      and(eq(authUser.role, "admin"), or(isNull(authUser.banned), eq(authUser.banned, false))),
    );
  return rows.map((r) => r.id);
}

/**
 * One row per admin of `rendered`, unless a row of `eventType` already ends
 * with the `<!-- marker -->` comment. Check-then-insert under one advisory
 * lock, so two concurrent ticks never both send. The marker is matched only
 * on this event type and as the exact trailing comment, so no other email's
 * text (e.g. a name) can block it. Returns the number of rows written.
 */
export async function sendAdminEmailOnce(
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
    return existing[0] ? 0 : queueAdminEmail(tx, opts);
  });
}

/**
 * One row per admin of `rendered`, ending with the `<!-- marker -->` comment.
 * Returns the number of rows written. The caller holds the lock under which it
 * decided that the email is due.
 */
export async function queueAdminEmail(
  tx: Pick<Db, "select" | "insert">,
  opts: { eventType: string; marker: string; rendered: RenderedEmail },
): Promise<number> {
  const admins = await adminUserIds(tx);
  if (admins.length === 0) return 0;
  await tx.insert(emailOutbox).values(
    admins.map((userId) => ({
      userId,
      eventType: opts.eventType,
      subject: opts.rendered.subject,
      bodyHtml: `${opts.rendered.html}<!-- ${opts.marker} -->`,
    })),
  );
  return admins.length;
}
