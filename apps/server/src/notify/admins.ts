/**
 * Who receives admin notifications: every user with the admin role who is
 * not banned (a pending-enrollment admin is banned until onboarding). Shared
 * by the deposit, filing and payroll reminder jobs.
 */

import { and, eq, isNull, or } from "drizzle-orm";
import { authUser } from "@payroll/db";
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
