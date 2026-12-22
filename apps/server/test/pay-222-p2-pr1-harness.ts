/**
 * PAY-222 part 2, PR 1 (hold the "your W-2 is ready" notice only for the
 * blocked employee) — payroll-calc-auditor test helpers. Fail-first: written
 * against origin/main 134da55 (v1.36.0), before the change. Test-only; the
 * implementer may not edit this file. Synthetic data only.
 *
 * Rules under test (owner decision 2026-12-19, brain 5008; plan
 * pay-222-part2-plan.md "PR 1"):
 *  R1 a block on one W-2 holds only that employee's notice; a state-ID block
 *     holds the employees with a line in that state.
 *  R2 year-level reasons (no bundled fw2 form, missing federal tax_config,
 *     AnnualFiguresDefectError, reconciliation_mismatch) hold everyone.
 *  R3 the state tax check always runs, over the W-2s whose boxes are
 *     readable, against the issued-run state withholding of THOSE employees.
 *  R4 a held recipient is not a failure: the year stays un-notified, no error
 *     is logged, and the employee is mailed once the hold clears.
 *  R5 paper (non-consenting) recipients are checked for blocks too.
 *  R7 the W-3 PDF and "mark filed" still refuse while any W-2 is blocked.
 */

import { and, eq } from "drizzle-orm";
import { appSettings, emailOutbox, w2Furnishings } from "@payroll/db";
import { vi } from "vitest";
import type { Deps, Env222 } from "./pay-222-harness.js";
import { inviteAndOnboard } from "./flow-helpers.js";
import { consentedEmployee, createEmployee } from "./w2-state-harness.js";

let seq = 0;

/**
 * The faked wall clock only moves forward, 3 minutes per login, so the
 * sign-in rate limit never trips. Tests pass the notice date explicitly.
 */
let clock = Date.parse("2027-01-05T08:00:00Z");
export function advanceClock(): void {
  if (!vi.isFakeTimers()) return;
  clock = Math.max(clock, Date.now()) + 180_000;
  vi.setSystemTime(new Date(clock));
}

export interface Person {
  employeeId: number;
  userId: string;
}

/** An employee with a login who has NOT agreed to get the W-2 online (paper recipient). */
export async function paperEmployee(env: Env222, name: string): Promise<Person> {
  advanceClock();
  seq += 1;
  const { userId } = await inviteAndOnboard(env.t, {
    email: `pay222p2-paper-${seq}@example.com`,
    name,
  });
  return { employeeId: await createEmployee(env, name, { userId }), userId };
}

/** An employee who agreed to get the W-2 online (consented recipient). */
export async function onlineEmployee(env: Env222, name: string): Promise<Person> {
  advanceClock();
  const { employeeId } = await consentedEmployee(env, name);
  const { rows } = await env.t.pglite.query<{ user_id: string | null }>(
    "SELECT user_id FROM employees WHERE id = $1",
    [employeeId],
  );
  const userId = rows[0]?.user_id;
  if (!userId) throw new Error("no login");
  return { employeeId, userId };
}

/** The year-notice step, as the scheduler calls it. Imported per call (vi.mock-friendly). */
export async function notices(deps: Deps, today = "2027-01-05"): Promise<void> {
  const mod = (await import("../src/filings/annual.js")) as {
    sendW2AvailableNotices(d: Deps, o: { today?: string }): Promise<unknown>;
  };
  await mod.sendW2AvailableNotices(deps, { today });
}

/** Count of "your W-2 is ready" mails of one user for one tax year (by the outbox marker). */
export async function readyMails(env: Env222, userId: string, year = 2026): Promise<number> {
  const rows = await env.t.db
    .select({ body: emailOutbox.bodyHtml })
    .from(emailOutbox)
    .where(and(eq(emailOutbox.userId, userId), eq(emailOutbox.eventType, "w2_available")));
  return rows.filter((r) => r.body.includes(`<!-- w2-available:${year} -->`)).length;
}

/** All "your W-2 is ready" mails, any user, any year. */
export async function allReadyMails(env: Env222) {
  return env.t.db.select().from(emailOutbox).where(eq(emailOutbox.eventType, "w2_available"));
}

/** [employeeId, method] of every furnishing row of the year, by id. */
export async function furnishings(env: Env222, year = 2026): Promise<[number, string][]> {
  const rows = await env.t.db
    .select()
    .from(w2Furnishings)
    .where(eq(w2Furnishings.taxYear, year))
    .orderBy(w2Furnishings.id);
  return rows.map((r) => [r.employeeId, r.method]);
}

/** The stored notified years (app_settings w2_available_notified_years), [] when unset. */
export async function notifiedNow(env: Env222): Promise<unknown> {
  const rows = await env.t.db
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(eq(appSettings.key, "w2_available_notified_years"));
  return rows[0]?.value ?? [];
}

/** A queued year notice for `userId` (the outbox record an earlier tick leaves). */
export async function queueYearNotice(env: Env222, userId: string, year = 2026): Promise<void> {
  await env.t.db.insert(emailOutbox).values({
    userId,
    eventType: "w2_available",
    subject: `Your ${year} W-2 is ready`,
    bodyHtml: `<p>earlier notice</p><!-- w2-available:${year} -->`,
  });
}

/** console.error/warn/log lines written while `fn` runs. */
export async function consoleOf(fn: () => Promise<unknown>): Promise<string[]> {
  const lines: string[] = [];
  const spies = (["log", "warn", "error"] as const).map((m) =>
    vi.spyOn(console, m).mockImplementation((...args: unknown[]) => {
      lines.push(args.map(String).join(" "));
    }),
  );
  try {
    await fn();
  } finally {
    for (const s of spies) s.mockRestore();
  }
  return lines;
}
