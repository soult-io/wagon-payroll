/**
 * PAY-222 part 1 — sendW2HoldWarnings: which day sends which stage, to whom
 * and how often. payroll-calc-auditor, fail-first; contract and hand-worked
 * dates in pay-222-harness.ts. The email text is in
 * pay-222-email-copy.test.ts.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { emailOutbox, notificationSettings } from "@payroll/db";
import { drainOutbox } from "../src/notify/outbox.js";
import {
  blockedEmployee,
  boot222,
  CA_ID,
  cleanEmployee,
  cleanRun,
  corruptEin,
  type Env222,
  furnish,
  hold,
  holdMail,
  mailToA,
  markNotified,
  reset,
  setBanned,
  stagesSent,
  visible,
} from "./pay-222-harness.js";
import { createEmployee, enterStateId, federalConfig, insertRuns } from "./w2-state-harness.js";

let env: Env222;
beforeAll(async () => {
  env = await boot222();
  await federalConfig(env, 2024);
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset(env));

const send = async (today: string) => (await hold()).sendW2HoldWarnings(env.deps, { today });
/** Both admins get each stage. */
const twice = (stages: string[]) => stages.flatMap((s) => [s, s]);
const clearStateIds = () => env.t.pglite.exec("DELETE FROM company_state_ids");

/** Every day from `from` to `to`, inclusive. */
function days(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(from); t <= Date.parse(to); t += 86_400_000) {
    out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
}

describe("the stage of each day", () => {
  it.each([
    ["2027-01-01", "2026:start"],
    ["2027-01-17", "2026:start"],
    ["2027-01-18", "2026:14"],
    ["2027-01-24", "2026:14"],
    ["2027-01-25", "2026:7"],
    ["2027-01-28", "2026:7"],
    ["2027-01-29", "2026:3"],
    ["2027-01-30", "2026:3"],
    ["2027-01-31", "2026:1"],
    ["2027-02-01", "2026:0"],
    ["2027-02-02", "2026:late-1"],
    ["2027-02-08", "2026:late-1"],
    ["2027-02-09", "2026:late-2"],
    ["2027-03-03", "2026:late-5"],
  ])("TY2026 (due 2027-02-01): %s -> %s", async (today, stage) => {
    await blockedEmployee(env, "Held Worker");
    expect(await send(today)).toEqual({ sent: 2 });
    expect(await stagesSent(env)).toEqual(twice([stage]));
  });

  it("(e) 31 days late (2027-03-04) and later in the year: nothing", async () => {
    await blockedEmployee(env, "Held Worker");
    for (const today of ["2027-03-04", "2027-06-15", "2027-12-31"]) {
      expect(await send(today), today).toEqual({ sent: 0 });
    }
    expect(await holdMail(env)).toEqual([]);
  });

  it("(e) Dec 31 looks at the year before (long past); Jan 1 looks at the year just ended", async () => {
    const id = await createEmployee(env, "Two Years");
    await insertRuns(env, id, [cleanRun(2025), cleanRun(2026)]);
    await corruptEin(env); // holds the W-2s of both years
    expect(await send("2026-12-31")).toEqual({ sent: 0 });
    expect(await send("2027-01-01")).toEqual({ sent: 2 });
    expect(await stagesSent(env)).toEqual(twice(["2026:start"]));
  });

  it("(e) TY2024 is due Friday 2025-01-31, no roll; TY2025 is due Monday 2026-02-02 (Jan 31 is a Saturday)", async () => {
    const id = await createEmployee(env, "Earlier Years");
    await insertRuns(env, id, [cleanRun(2024), cleanRun(2025)]);
    await corruptEin(env);
    for (const today of ["2025-01-30", "2025-01-31", "2025-02-01"]) await send(today);
    for (const today of ["2026-01-31", "2026-02-01", "2026-02-02", "2026-02-03"]) await send(today);
    expect(await stagesSent(env)).toEqual(
      twice(["2024:1", "2024:0", "2024:late-1", "2025:3", "2025:1", "2025:0", "2025:late-1"]),
    );
  });
});

describe("one email per admin per stage", () => {
  it("(c) held from January 1 to March 5, one run a day: 11 stages, in order, once each", async () => {
    await blockedEmployee(env, "Held Worker");
    for (const today of days("2027-01-01", "2027-03-05")) await send(today);
    const stages = ["start", "14", "7", "3", "1", "0", "late-1", "late-2", "late-3", "late-4"];
    expect(await stagesSent(env)).toEqual(twice([...stages, "late-5"].map((s) => `2026:${s}`)));
  });

  it("(c) two runs on one day send once; two at the same time send once", async () => {
    await blockedEmployee(env, "Held Worker");
    expect(await send("2027-01-04")).toEqual({ sent: 2 });
    expect(await send("2027-01-04")).toEqual({ sent: 0 });
    const both = await Promise.all([send("2027-01-18"), send("2027-01-18")]);
    expect(both.map((r) => r.sent).sort()).toEqual([0, 2]);
    expect(await stagesSent(env)).toEqual(twice(["2026:start", "2026:14"]));
  });

  it("(a) a hold that appears, clears and comes back: an unheld stage is not used up, a sent one is", async () => {
    await cleanEmployee(env, "Clean Worker");
    expect(await send("2027-01-04")).toEqual({ sent: 0 });
    await blockedEmployee(env, "Held Worker"); // the hold starts inside "start"
    expect(await send("2027-01-10")).toEqual({ sent: 2 });
    await enterStateId(env, "CA", CA_ID); // clears
    expect(await send("2027-01-18")).toEqual({ sent: 0 });
    await clearStateIds(); // back, still inside "14"
    expect(await send("2027-01-22")).toEqual({ sent: 2 });
    await enterStateId(env, "CA", CA_ID);
    expect(await send("2027-01-23")).toEqual({ sent: 0 });
    await clearStateIds(); // back again in a stage already sent
    expect(await send("2027-01-24")).toEqual({ sent: 0 });
    expect(await send("2027-01-26")).toEqual({ sent: 2 });
    expect(await stagesSent(env)).toEqual(twice(["2026:start", "2026:14", "2026:7"]));
  });

  it("missed days: the next run reports the current stage only", async () => {
    await blockedEmployee(env, "Held Worker");
    await send("2027-01-05");
    await send("2027-01-30");
    expect(await stagesSent(env)).toEqual(twice(["2026:start", "2026:3"]));
  });

  it("(b) a year the previous release notified: the first run sends the current stage once", async () => {
    await furnish(env, await blockedEmployee(env, "Has It"), "portal_notice");
    await blockedEmployee(env, "Has Not");
    await markNotified(env, [2025, 2026]);
    expect(await send("2027-01-20")).toEqual({ sent: 2 });
    expect(await send("2027-01-21")).toEqual({ sent: 0 });
    const body = visible((await mailToA(env)).bodyHtml);
    expect(body).toContain("Has Not");
    expect(body).not.toContain("Has It");
  });

  it("the marker in another event's mail, or in an employee's name, blocks nothing", async () => {
    await blockedEmployee(env, "Name <!-- w2-hold:2026:14 -->");
    await env.t.db.insert(emailOutbox).values({
      userId: env.admins.a,
      eventType: "payroll_draft_ready",
      subject: "Test Co — payroll draft ready",
      bodyHtml: "<p>x</p><!-- w2-hold:2026:start -->",
    });
    expect(await send("2027-01-04")).toEqual({ sent: 2 });
    expect(await send("2027-01-18")).toEqual({ sent: 2 });
  });
});

describe("who gets it", () => {
  it("every active admin, not a banned one", async () => {
    await blockedEmployee(env, "Held Worker");
    await send("2027-01-04");
    expect((await holdMail(env)).map((m) => m.userId).sort()).toEqual(
      [env.admins.a, env.admins.b].sort(),
    );
  });

  it("no active admin: nothing is sent and the stage still goes out once one exists", async () => {
    await blockedEmployee(env, "Held Worker");
    await setBanned(env, env.admins.a, true);
    await setBanned(env, env.admins.b, true);
    expect(await send("2027-01-04")).toEqual({ sent: 0 });
    expect(await holdMail(env)).toEqual([]);
    await setBanned(env, env.admins.b, false);
    expect(await send("2027-01-05")).toEqual({ sent: 1 });
    expect((await holdMail(env)).map((m) => m.userId)).toEqual([env.admins.b]);
    expect(await stagesSent(env)).toEqual(["2026:start"]);
  });

  it("an admin who turned it off: that row is suppressed, the other admin's is delivered", async () => {
    await blockedEmployee(env, "Held Worker");
    await env.t.db
      .insert(notificationSettings)
      .values({ userId: env.admins.a, eventType: "w2_hold_warning", enabled: false });
    await send("2027-01-04");
    await drainOutbox({
      db: env.t.db,
      config: { ...env.t.config, emailMode: "log" },
      resolveRecipientEmail: async () => null,
      log: () => {},
    });
    const status = Object.fromEntries((await holdMail(env)).map((m) => [m.userId, m.status]));
    expect(status).toEqual({ [env.admins.a]: "suppressed", [env.admins.b]: "sent" });
  });
});
