/**
 * PAY-275 part B2: autoIssueTick's place in dailyTick (spec "scheduler.ts"):
 * checkTaxTableCoverage -> autoIssueTick -> sendIssueReminders (exclude =
 * autoIssueTick's refusedRunIds) -> syncDeposits -> ... Each new step in its
 * own try/catch, logged by error class only: an autoIssueTick failure never
 * stops the reminder or the deposit sync. Fail-first (payroll-calc-auditor);
 * synthetic data only (public repo).
 *
 * The four steps are wrapped with vi.mock (original by default) to record
 * the call order and the arguments.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { seedDatabase, taxDeposits, type SeedDb } from "@payroll/db";
import type { AppConfig } from "../src/config.js";
import type { Db } from "../src/db.js";
import { dailyTick } from "../src/payroll/scheduler.js";
import { createTestApp, type TestContext } from "./helpers.js";
import { inviteAndOnboard } from "./flow-helpers.js";
import { createEmployee, insertIssuedHistoryRun, monthPeriod } from "./pay-date-helpers.js";

const rec = vi.hoisted(() => ({
  order: [] as string[],
  autoCalls: [] as { now: Date }[],
  reminderCalls: [] as { now: Date; exclude: readonly string[] | undefined }[],
  autoResult: null as unknown,
  autoFailWith: null as Error | null,
  /** Replace autoIssueTick's result (to drive the exclude list). */
  fakeAuto: null as null | { issued: number; refusedRunIds: string[] },
}));

vi.mock("../src/payroll/tax-alert.js", async (importOriginal) => {
  const orig = await importOriginal<typeof import("../src/payroll/tax-alert.js")>();
  return {
    ...orig,
    checkTaxTableCoverage: async (...args: Parameters<typeof orig.checkTaxTableCoverage>) => {
      rec.order.push("checkTaxTableCoverage");
      return orig.checkTaxTableCoverage(...args);
    },
  };
});

vi.mock("../src/deposits/service.js", async (importOriginal) => {
  const orig = await importOriginal<typeof import("../src/deposits/service.js")>();
  return {
    ...orig,
    syncDeposits: async (...args: Parameters<typeof orig.syncDeposits>) => {
      rec.order.push("syncDeposits");
      return orig.syncDeposits(...args);
    },
  };
});

vi.mock("../src/payroll/auto-issue.js", async (importOriginal) => {
  const orig = (await importOriginal()) as Record<string, unknown>;
  type Fn = (deps: unknown, opts: { now: Date; exclude?: readonly string[] }) => Promise<unknown>;
  const realAuto = orig.autoIssueTick as Fn | undefined;
  const realReminders = orig.sendIssueReminders as Fn;
  return {
    ...orig,
    autoIssueTick: async (deps: unknown, opts: { now: Date }) => {
      rec.order.push("autoIssueTick");
      rec.autoCalls.push({ now: opts.now });
      if (rec.autoFailWith) throw rec.autoFailWith;
      if (typeof realAuto !== "function") {
        throw new Error("auto-issue.ts does not export autoIssueTick (PAY-275 B2)");
      }
      const real = await realAuto(deps, opts);
      rec.autoResult = rec.fakeAuto ?? real;
      return rec.autoResult;
    },
    sendIssueReminders: async (deps: unknown, opts: { now: Date; exclude?: readonly string[] }) => {
      rec.order.push("sendIssueReminders");
      rec.reminderCalls.push({ now: opts.now, exclude: opts.exclude });
      return realReminders(deps, opts);
    },
  };
});

interface Deps {
  db: Db;
  config: AppConfig;
}

let t: TestContext;
let deps: Deps;

beforeAll(async () => {
  t = await createTestApp({ appTz: "Europe/Madrid", emailMode: "log" });
  await seedDatabase(t.db as unknown as SeedDb);
  await inviteAndOnboard(t, { email: "tick-b2-admin@example.com", role: "admin" });
  const e = await createEmployee(t, 400000, "Tick B2 Worker");
  // An issued run, so the deposit sync has something to write.
  await insertIssuedHistoryRun(t, e, monthPeriod("2026-10", "2026-10-15"), {
    gross_pay: 400000,
    federal_withholding: 29833,
    social_security: 24800,
    medicare: 5800,
    employer_social_security: 24800,
    employer_medicare: 5800,
    net_pay: 339567,
  });
  deps = { db: t.db, config: t.config };
}, 180_000);
afterAll(async () => t.close());
afterEach(() => {
  rec.order.length = 0;
  rec.autoCalls.length = 0;
  rec.reminderCalls.length = 0;
  rec.autoResult = null;
  rec.autoFailWith = null;
  rec.fakeAuto = null;
  vi.restoreAllMocks();
});

describe("dailyTick wiring of autoIssueTick", () => {
  it("K1 order: coverage -> autoIssueTick -> sendIssueReminders -> syncDeposits; autoIssueTick gets the tick's instant", async () => {
    const now = "2026-12-03T06:41:00Z";
    await dailyTick(deps, { now: new Date(now) });
    expect({
      order: rec.order,
      autoNow: rec.autoCalls.map((c) => c.now.toISOString()),
    }).toEqual({
      order: ["checkTaxTableCoverage", "autoIssueTick", "sendIssueReminders", "syncDeposits"],
      autoNow: [new Date(now).toISOString()],
    });
  });

  it("K2 the reminder's exclude list is autoIssueTick's refusedRunIds", async () => {
    rec.fakeAuto = { issued: 0, refusedRunIds: ["synthetic-refused-a", "synthetic-refused-b"] };
    await dailyTick(deps, { now: new Date("2026-12-04T06:41:00Z") });
    expect(rec.reminderCalls.map((c) => [...(c.exclude ?? [])])).toEqual([
      ["synthetic-refused-a", "synthetic-refused-b"],
    ]);
  });

  it("K3 an autoIssueTick failure is logged by class only; the reminder and the deposit sync still run", async () => {
    await t.db.delete(taxDeposits);
    rec.autoFailWith = new RangeError("synthetic failure with secret detail 123-45-6789");
    const errors: string[] = [];
    vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      errors.push(args.map(String).join(" "));
    });
    await dailyTick(deps, { now: new Date("2026-12-05T06:41:00Z") });
    expect(rec.order).toEqual([
      "checkTaxTableCoverage",
      "autoIssueTick",
      "sendIssueReminders",
      "syncDeposits",
    ]);
    expect(errors.some((l) => l.includes("(RangeError)"))).toBe(true);
    expect(errors.join("\n")).not.toContain("secret detail");
    expect(rec.reminderCalls[0]!.exclude ?? []).toEqual([]);
    expect(await t.db.select().from(taxDeposits)).not.toHaveLength(0);
  });
});
