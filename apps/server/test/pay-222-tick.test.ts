/**
 * PAY-222 part 1 — the scheduler step, and what must not change.
 * payroll-calc-auditor, fail-first; contract in pay-222-harness.ts.
 *
 * The wall clock (Date) is faked and differs from the date given to the tick,
 * so a step that reads the wrong one sends another stage. The year notice and
 * the new step are wrapped (original by default) to see their order and to
 * make either fail.
 *
 * "guard" tests describe today's behaviour and pass before the feature.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { inArray } from "drizzle-orm";
import { emailOutbox, w2Furnishings } from "@payroll/db";
import { annualTick, dailyTick } from "../src/payroll/scheduler.js";
import { inviteAndOnboard } from "./flow-helpers.js";
import {
  blockedEmployee,
  boot222,
  CA,
  CA_ID,
  cleanRun,
  type Deps,
  type Env222,
  holdMail,
  mailOf,
  markNotified,
  reset,
  run,
  stagesSent,
} from "./pay-222-harness.js";
import {
  consentedEmployee,
  createEmployee,
  enterStateId,
  get,
  insertRuns,
} from "./w2-state-harness.js";

const step = vi.hoisted(() => ({
  order: [] as string[],
  todays: [] as (string | undefined)[],
  noticeFail: null as Error | null,
  warnFail: null as Error | null,
}));

vi.mock("../src/filings/annual.js", async (importOriginal) => {
  const orig = await importOriginal<typeof import("../src/filings/annual.js")>();
  return {
    ...orig,
    sendW2AvailableNotices: async (...args: Parameters<typeof orig.sendW2AvailableNotices>) => {
      step.order.push("notices");
      if (step.noticeFail) throw step.noticeFail;
      const out = await orig.sendW2AvailableNotices(...args);
      step.order.push("notices done");
      return out;
    },
  };
});

vi.mock("../src/filings/w2-hold-warning.js", async (importOriginal) => {
  const orig = (await importOriginal()) as Record<string, unknown>;
  const real = orig.sendW2HoldWarnings as (
    deps: unknown,
    opts: { today: string },
  ) => Promise<{ sent: number }>;
  return {
    ...orig,
    sendW2HoldWarnings: async (deps: unknown, opts: { today: string }) => {
      step.order.push("warning");
      step.todays.push(opts.today);
      if (step.warnFail) throw step.warnFail;
      return real(deps, opts);
    },
  };
});

const tickAnnual = annualTick as (deps: Deps, opts?: { today?: string }) => Promise<void>;

let env: Env222;
beforeAll(async () => {
  env = await boot222("2027-01-05T12:00:00Z");
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => {
  await reset(env);
  step.order.length = 0;
  step.todays.length = 0;
  step.noticeFail = null;
  step.warnFail = null;
  vi.setSystemTime(new Date("2027-01-05T12:00:00Z"));
});

/** Console lines written while `fn` runs. */
async function consoleOf(fn: () => Promise<unknown>): Promise<string[]> {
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

const JAN_20 = { today: "2027-01-20" };
/** 23:30 UTC on December 31: January 1 in Madrid (UTC+1), December 31 in Chicago (UTC-6). */
const NEW_YEAR = new Date("2026-12-31T23:30:00Z");
const inZone = (appTz: string): Deps => ({ db: env.t.db, config: { ...env.t.config, appTz } });

describe("annualTick", () => {
  it("runs the warning once, after the year notice is finished, with the given date", async () => {
    await blockedEmployee(env, "Held Worker");
    await tickAnnual(env.deps, JAN_20); // the wall clock says January 5
    expect(step.order).toEqual(["notices", "notices done", "warning"]);
    expect(step.todays).toEqual(["2027-01-20"]);
    expect(await stagesSent(env)).toEqual(["2026:14", "2026:14"]);
  });

  it("(e) without a date: today in the company time zone", async () => {
    await blockedEmployee(env, "Held Worker");
    vi.setSystemTime(NEW_YEAR);
    await tickAnnual(inZone("America/Chicago"));
    expect(step.todays).toEqual(["2026-12-31"]);
    expect(await holdMail(env)).toEqual([]);
    await tickAnnual(inZone("Europe/Madrid"));
    expect(step.todays).toEqual(["2026-12-31", "2027-01-01"]);
    expect(await stagesSent(env)).toEqual(["2026:start", "2026:start"]);
  });

  it("a failing warning does not fail the tick; the log has the class only", async () => {
    await blockedEmployee(env, "Held Worker");
    step.warnFail = new TypeError("secret detail Held Worker");
    const lines = await consoleOf(() => tickAnnual(env.deps, JAN_20));
    expect(step.order).toContain("warning");
    expect(lines.some((l) => l.includes("(TypeError)"))).toBe(true);
    expect(lines.join("\n")).not.toMatch(/secret detail|Held Worker/);
  });

  it("a failing year notice does not stop the warning", async () => {
    await blockedEmployee(env, "Held Worker");
    step.noticeFail = new RangeError("synthetic");
    await consoleOf(() => tickAnnual(env.deps, JAN_20));
    expect(step.order).toEqual(["notices", "warning"]);
    expect(await holdMail(env)).toHaveLength(2);
  });

  it("logs a count, never a name; nothing sent logs nothing", async () => {
    await blockedEmployee(env, "Held Worker");
    const first = await consoleOf(() => tickAnnual(env.deps, JAN_20));
    expect(first.filter((l) => l.includes('"sent":2'))).toHaveLength(1);
    expect(first.join("\n")).not.toMatch(/Held Worker|missing_state_id/);
    const second = await consoleOf(() => tickAnnual(env.deps, JAN_20));
    expect(step.todays).toHaveLength(2);
    expect(second.join("\n")).not.toContain('"sent"');
  });

  it("(c) two ticks at the same time: one email per admin", async () => {
    await blockedEmployee(env, "Held Worker");
    await consoleOf(() =>
      Promise.all([tickAnnual(env.deps, JAN_20), tickAnnual(env.deps, JAN_20)]),
    );
    expect(await stagesSent(env)).toEqual(["2026:14", "2026:14"]);
  });
});

describe("dailyTick", () => {
  it("passes its own date, not the wall clock's", async () => {
    await blockedEmployee(env, "Held Worker");
    await consoleOf(() => dailyTick(env.deps, { now: new Date("2027-01-26T06:41:00Z") }));
    expect(step.todays).toEqual(["2027-01-26"]);
    expect(await stagesSent(env)).toEqual(["2026:7", "2026:7"]);
  });

  it("(e) its date is the company-local one around New Year", async () => {
    await blockedEmployee(env, "Held Worker");
    await consoleOf(() => dailyTick(inZone("America/Chicago"), { now: NEW_YEAR }));
    await consoleOf(() => dailyTick(inZone("Europe/Madrid"), { now: NEW_YEAR }));
    expect(step.todays).toEqual(["2026-12-31", "2027-01-01"]);
    expect(await stagesSent(env)).toEqual(["2026:start", "2026:start"]);
  });

  it("a failing warning does not fail the daily tick", async () => {
    await blockedEmployee(env, "Held Worker");
    step.warnFail = new TypeError("synthetic");
    await consoleOf(() => dailyTick(env.deps, { now: new Date("2027-01-26T06:41:00Z") }));
    expect(step.order).toContain("warning");
  });
});

let seq = 0;
/** An employee with a login who has not agreed to get the W-2 online. */
async function paperEmployee(name: string) {
  seq += 1;
  const { userId } = await inviteAndOnboard(env.t, {
    email: `pay222-paper-${seq}@example.com`,
    name,
  });
  return { employeeId: await createEmployee(env, name, { userId }), userId };
}

/** An employee who agreed to get the W-2 online. */
async function onlineEmployee(name: string) {
  const { employeeId } = await consentedEmployee(env, name);
  const { rows } = await env.t.pglite.query<{ user_id: string | null }>(
    "SELECT user_id FROM employees WHERE id = $1",
    [employeeId],
  );
  const userId = rows[0]?.user_id;
  if (!userId) throw new Error("no login");
  return { employeeId, userId };
}

const clearMail = () => env.t.pglite.exec("DELETE FROM email_outbox");

describe("guard: who gets the year notice does not change", () => {
  it("one held W-2 holds only its own notice and the W-3; once it clears, each employee gets one (PAY-222 part 2, R1)", async () => {
    const online = await onlineEmployee("Online Worker");
    const paper = await paperEmployee("Paper Worker");
    const held = await paperEmployee("Held Worker");
    await insertRuns(env, online.employeeId, [cleanRun()]);
    await insertRuns(env, paper.employeeId, [cleanRun()]);
    await insertRuns(env, held.employeeId, [run("2026-03", CA)]);
    await clearMail();

    await tickAnnual(env.deps);
    expect((await mailOf(env, "w2_available")).map((m) => m.userId).sort()).toEqual(
      [online.userId, paper.userId].sort(),
    );
    expect(
      (await env.t.db.select().from(w2Furnishings)).map((f) => [f.employeeId, f.method]),
    ).toEqual([[online.employeeId, "portal_notice"]]);
    const w3 = await get(env, "/api/admin/annual-forms/w3/pdf?year=2026");
    expect([w3.statusCode, w3.json()]).toEqual([
      409,
      { error: "w2_not_ready", issues: ["missing_state_id"] },
    ]);

    await enterStateId(env, "CA", CA_ID);
    await tickAnnual(env.deps);
    await tickAnnual(env.deps);
    expect((await mailOf(env, "w2_available")).map((m) => m.userId).sort()).toEqual(
      [online.userId, paper.userId, held.userId].sort(),
    );
    const furnished = await env.t.db.select().from(w2Furnishings);
    expect(furnished.map((f) => [f.employeeId, f.method])).toEqual([
      [online.employeeId, "portal_notice"],
    ]);
  });
});

describe("year already notified, the hold clears later (spec item 12, PAY-295)", () => {
  it.each(["online", "paper"] as const)(
    "an employee (%s) never notified or given the W-2: online gets one legal notice, paper gets no email",
    async (kind) => {
      const e = await (kind === "online" ? onlineEmployee : paperEmployee)("Held Worker");
      await insertRuns(env, e.employeeId, [run("2026-03", CA)]);
      await markNotified(env, [2026]);
      await clearMail();
      const mails = () =>
        env.t.db
          .select()
          .from(emailOutbox)
          .where(inArray(emailOutbox.userId, [e.userId]));

      await tickAnnual(env.deps);
      expect(await mails()).toEqual([]);
      await enterStateId(env, "CA", CA_ID);
      for (const day of ["06", "07", "08"]) {
        vi.setSystemTime(new Date(`2027-01-${day}T12:00:00Z`));
        await tickAnnual(env.deps);
      }
      expect((await mails()).map((m) => [m.eventType, m.subject])).toEqual(
        kind === "online"
          ? [
              [
                "w2_available",
                "IMPORTANT TAX RETURN DOCUMENT AVAILABLE: Your 2026 W-2 from Example Corp",
              ],
            ]
          : [],
      );
      expect(
        (await env.t.db.select().from(w2Furnishings)).map((f) => [f.employeeId, f.method]),
      ).toEqual(kind === "online" ? [[e.employeeId, "portal_notice"]] : []);
    },
  );
});

describe("year already notified: the admins' warning", () => {
  it("goes out once and stops when the hold clears", async () => {
    await blockedEmployee(env, "Held Worker");
    await markNotified(env, [2026]);
    await tickAnnual(env.deps);
    await enterStateId(env, "CA", CA_ID);
    await tickAnnual(env.deps, JAN_20);
    expect(await stagesSent(env)).toEqual(["2026:start", "2026:start"]);
  });
});
