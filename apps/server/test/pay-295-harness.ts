/**
 * PAY-295 (legal notice for a W-2 whose hold clears after the year was marked
 * notified) — payroll-calc-auditor test helpers. Fail-first: written against
 * origin/main dd64df79 (v1.43.1), before the change. Test-only; the
 * implementer may not edit this file. Synthetic data only.
 *
 * Published method: 26 CFR 31.6051-1(j)(5) — an electronic W-2 is furnished
 * when it is posted AND the employee is notified, with the subject
 * "IMPORTANT TAX RETURN DOCUMENT AVAILABLE"; (j)(6) — it stays online through
 * October 15 of the next year (2027-10-15 is a Friday: no roll-forward).
 * The W-2 for 2026 is due February 1, 2027 (January 31 is a Sunday).
 *
 * The daily run reads the wall clock (faked here), so each test sets it with
 * `tickAt`. Everybody signs in on January 5 first; ticks come after.
 */

import { vi } from "vitest";
import { asc, eq } from "drizzle-orm";
import { appSettings, emailOutbox } from "@payroll/db";
import { annualTick } from "../src/payroll/scheduler.js";
import { inviteAndOnboard, login, sessionHeader, TEST_PASSWORD } from "./flow-helpers.js";
import { type Env222, markNotified } from "./pay-222-harness.js";
import { advanceClock, consoleOf } from "./pay-222-p2-pr1-harness.js";
import { NOW, type Person, resetPr2 } from "./pay-222-p2-pr2-harness.js";
import { furnRows } from "./pay-223-harness.js";
import { createEmployee, insertRuns } from "./w2-state-harness.js";
import type { FxRun } from "./w2-state-oracle.js";

/** Back to January 5, 2027; no injected failure; nobody, no mail, no notified year. */
export async function reset295(env: Env222): Promise<void> {
  vi.setSystemTime(new Date(NOW));
  await mailWorks(env);
  await resetPr2(env);
}

/**
 * The year was marked notified by an earlier run. The one-shot backfill of
 * PAY-206 is done too (as in production), so it adds no furnishing row.
 */
export async function notifiedYear(env: Env222, years: number[] = [2026]): Promise<void> {
  await markNotified(env, years);
  await env.t.db
    .insert(appSettings)
    .values({ key: "w2_furnishings_backfilled", value: { at: "2027-01-05", inserted: 0 } })
    .onConflictDoNothing();
}

export const clearMail = (env: Env222) => env.t.pglite.exec("DELETE FROM email_outbox");

/** The daily W-2 steps at `instant` (noon UTC for a bare date); the console lines written. */
export async function tickAt(env: Env222, instant: string): Promise<string[]> {
  vi.setSystemTime(new Date(instant.length === 10 ? `${instant}T12:00:00Z` : instant));
  return consoleOf(() => annualTick(env.deps));
}

/** Three more daily runs. */
export async function threeMore(env: Env222, days: readonly [string, string, string]) {
  for (const day of days) await tickAt(env, day);
}

let seq = 0;
/** A paper employee with a login and a session, who can still agree. */
export async function paperWithSession(
  env: Env222,
  name: string,
  runs: readonly FxRun[],
): Promise<Person> {
  advanceClock();
  seq += 1;
  const email = `pay295-paper-${seq}@example.com`;
  const { userId } = await inviteAndOnboard(env.t, { email, name });
  const employeeId = await createEmployee(env, name, { userId });
  advanceClock();
  const session = sessionHeader((await login(env.t, email, TEST_PASSWORD)).sessionCookie);
  await insertRuns(env, employeeId, runs);
  return { employeeId, userId, session };
}

// ------------------------------------------------------------------ what an employee got

/** The legal notice, as `got` shows it (the seeded company is "Example Corp"). */
export const legalNotice = (year = 2026) =>
  `w2_available: IMPORTANT TAX RETURN DOCUMENT AVAILABLE: Your ${year} W-2 from Example Corp`;

/** The paper courtesy email, as `got` shows it. */
export const COURTESY = "w2_available: Example Corp — Your 2026 W-2 will be given to you on paper";

/** Every email of the user ("w2_available" with its subject), and every furnishing row of the year. */
export async function got(
  env: Env222,
  p: { employeeId: number; userId: string },
  year = 2026,
): Promise<{ mails: string[]; rows: string[] }> {
  const mails = await env.t.db
    .select()
    .from(emailOutbox)
    .where(eq(emailOutbox.userId, p.userId))
    .orderBy(asc(emailOutbox.id));
  return {
    mails: mails.map((m) =>
      m.eventType === "w2_available" ? `${m.eventType}: ${m.subject}` : m.eventType,
    ),
    rows: (await furnRows(env as never, p.employeeId, year)).map((r) => r.method),
  };
}

export const NOTHING = { mails: [], rows: [] };

/** Exactly one legal notice and one portal_notice row. */
export const oneNotice = (year = 2026) => ({ mails: [legalNotice(year)], rows: ["portal_notice"] });

// ------------------------------------------------------------------ injected failure

/** Queueing an email of `eventType` to this user fails in the database. */
export async function mailFails(env: Env222, userId: string, eventType: string): Promise<void> {
  await env.t.pglite.exec(`
    CREATE OR REPLACE FUNCTION pay295_fail() RETURNS trigger AS $f$
    BEGIN RAISE EXCEPTION 'synthetic outbox failure'; END $f$ LANGUAGE plpgsql;
    CREATE TRIGGER pay295_fail BEFORE INSERT ON email_outbox FOR EACH ROW
      WHEN (NEW.user_id::text = '${userId}' AND NEW.event_type = '${eventType}')
      EXECUTE FUNCTION pay295_fail();`);
}

export async function mailWorks(env: Env222): Promise<void> {
  await env.t.pglite.exec("DROP TRIGGER IF EXISTS pay295_fail ON email_outbox");
}
