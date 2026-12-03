/**
 * PAY-275 part A: the DEPOSIT_TICK_QUEUE worker body is the exported
 * dailyTick({ db, config }, { now }) (pattern of draftTick/annualTick), so it
 * runs without pg-boss. The approved-not-issued reminder runs in it, after
 * the tax-table coverage check and before the deposit sync, in its own
 * try/catch: its failure is logged by error class only and the deposit and
 * filing steps still run. Fail-first; synthetic data only (public repo).
 *
 * sendIssueReminders and syncDeposits are wrapped (vi.mock, original by
 * default) so a test can make either throw and can see the call order. A
 * syncDeposits failure still fails the tick (unchanged semantics), after the
 * reminder has been sent.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { emailOutbox, seedDatabase, taxDeposits, taxFilings, type SeedDb } from "@payroll/db";
import type { AppConfig } from "../src/config.js";
import type { Db } from "../src/db.js";
import { createTestApp, type TestContext } from "./helpers.js";
import { inviteAndOnboard } from "./flow-helpers.js";
import { createEmployee, insertIssuedHistoryRun, monthPeriod } from "./pay-date-helpers.js";

const reminder = vi.hoisted(() => ({
  calls: [] as { now: Date; exclude: readonly string[] | undefined }[],
  failWith: null as Error | null,
  /** Step names in call order. */
  order: [] as string[],
  syncFailWith: null as Error | null,
}));

vi.mock("../src/deposits/service.js", async (importOriginal) => {
  const orig = await importOriginal<typeof import("../src/deposits/service.js")>();
  return {
    ...orig,
    syncDeposits: async (...args: Parameters<typeof orig.syncDeposits>) => {
      reminder.order.push("syncDeposits");
      if (reminder.syncFailWith) throw reminder.syncFailWith;
      return orig.syncDeposits(...args);
    },
  };
});

vi.mock("../src/payroll/auto-issue.js", async (importOriginal) => {
  const orig = (await importOriginal()) as Record<string, unknown>;
  const real = orig.sendIssueReminders as (
    deps: unknown,
    opts: { now: Date; exclude?: readonly string[] },
  ) => Promise<{ sent: number }>;
  return {
    ...orig,
    sendIssueReminders: async (deps: unknown, opts: { now: Date; exclude?: readonly string[] }) => {
      reminder.calls.push({ now: opts.now, exclude: opts.exclude });
      reminder.order.push("sendIssueReminders");
      if (reminder.failWith) throw reminder.failWith;
      return real(deps, opts);
    },
  };
});

interface Deps {
  db: Db;
  config: AppConfig;
}

async function dailyTick(deps: Deps, now: string): Promise<unknown> {
  const mod = (await import("../src/payroll/scheduler.js")) as unknown as Record<string, unknown>;
  if (typeof mod.dailyTick !== "function") {
    throw new Error("scheduler.ts does not export dailyTick (PAY-275)");
  }
  return (mod.dailyTick as (d: Deps, o: { now: Date }) => Promise<unknown>)(deps, {
    now: new Date(now),
  });
}

let t: TestContext;
let deps: Deps;

beforeAll(async () => {
  t = await createTestApp({ appTz: "Europe/Madrid", emailMode: "log" });
  await seedDatabase(t.db as unknown as SeedDb);
  await inviteAndOnboard(t, { email: "tick-admin@example.com", role: "admin" });
  const e = await createEmployee(t, 400000, "Tick Worker");
  // An issued run (for the deposit + filing sync) and an approved run whose
  // pay date has passed (for the reminder).
  await insertIssuedHistoryRun(t, e, monthPeriod("2026-10", "2026-10-15"), {
    gross_pay: 400000,
    federal_withholding: 40000,
    social_security: 24800,
    medicare: 5800,
    employer_social_security: 24800,
    employer_medicare: 5800,
    net_pay: 329400,
  });
  await insertIssuedHistoryRun(
    t,
    e,
    monthPeriod("2026-11", "2026-11-15"),
    {},
    {
      status: "approved",
    },
  );
  deps = { db: t.db, config: t.config };
}, 180_000);
afterAll(async () => t.close());
afterEach(() => {
  reminder.failWith = null;
  reminder.syncFailWith = null;
  reminder.calls.length = 0;
  reminder.order.length = 0;
  vi.restoreAllMocks();
});

describe("dailyTick", () => {
  it("D1 runs the reminder with the tick's instant and no exclusions, and it writes the digest", async () => {
    const now = "2026-12-03T06:41:00Z";
    await dailyTick(deps, now);
    expect(reminder.calls).toHaveLength(1);
    expect(reminder.calls[0]!.now.toISOString()).toBe(new Date(now).toISOString());
    expect(reminder.calls[0]!.exclude ?? []).toEqual([]);
    const mail = await t.db
      .select()
      .from(emailOutbox)
      .where(eq(emailOutbox.eventType, "payroll_issue_pending"));
    expect(mail).toHaveLength(1);
  });

  it("D2 a reminder failure is logged by class only; the deposit and filing steps still run", async () => {
    await t.db.delete(taxDeposits);
    await t.db.delete(taxFilings);
    reminder.failWith = new TypeError("synthetic failure with secret detail 123-45-6789");
    const errors: string[] = [];
    vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      errors.push(args.map(String).join(" "));
    });
    await dailyTick(deps, "2026-12-04T06:41:00Z");
    expect(reminder.calls).toHaveLength(1);
    expect(errors.some((l) => l.includes("(TypeError)"))).toBe(true);
    expect(errors.join("\n")).not.toContain("secret detail");
    expect(await t.db.select().from(taxDeposits)).not.toHaveLength(0);
    expect(await t.db.select().from(taxFilings)).not.toHaveLength(0);
  });

  it("D3 the reminder runs before the deposit sync", async () => {
    await dailyTick(deps, "2026-12-05T06:41:00Z");
    expect(reminder.order).toEqual(["sendIssueReminders", "syncDeposits"]);
  });

  it("D4 a deposit sync failure still fails the tick, after the reminder was sent", async () => {
    reminder.syncFailWith = new Error("synthetic sync failure");
    await expect(dailyTick(deps, "2026-12-06T06:41:00Z")).rejects.toThrow("synthetic sync failure");
    expect(reminder.order).toEqual(["sendIssueReminders", "syncDeposits"]);
    const mail = await t.db
      .select()
      .from(emailOutbox)
      .where(eq(emailOutbox.eventType, "payroll_issue_pending"));
    expect(
      mail.filter((m) => m.bodyHtml.endsWith("<!-- issue-reminder:2026-12-06 -->")),
    ).toHaveLength(1);
  });
});
