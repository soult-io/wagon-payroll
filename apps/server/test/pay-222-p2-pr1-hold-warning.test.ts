/**
 * PAY-222 part 2, PR 1 — R6 (PR 1 part): the admins' hold warning after the
 * notice stops holding everyone.
 *  - held set = blocked AND owed, whether or not the year is notified;
 *  - waitAll only for year-level reasons (withheld totals on one W-2 are
 *    per-employee now, because R3 reconciles the rest);
 *  - paragraph 6, not notified and not waitAll: "We've emailed everyone whose
 *    W-2 is ready. {name} gets the email once the hold is fixed."
 *    Paragraph 5 (notified year): PAY-295 text.
 * payroll-calc-auditor, fail-first on 134da55. "guard" = unchanged behaviour.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  blockedEmployee,
  boot222,
  CA,
  cleanEmployee,
  type Env222,
  furnish,
  hold,
  mailToA,
  markNotified,
  reset,
  run,
  setPii,
  TX,
  UNREADABLE,
  visible,
} from "./pay-222-harness.js";
import { createEmployee, enterStateId, insertRuns } from "./w2-state-harness.js";

const bump = vi.hoisted(() => ({ states: [] as string[] }));
vi.mock("../src/deposits/service.js", async (importOriginal) => {
  const orig = await importOriginal<typeof import("../src/deposits/service.js")>();
  return {
    ...orig,
    stateWithholdingByYear: async (...args: Parameters<typeof orig.stateWithholdingByYear>) => {
      const m = new Map(await orig.stateWithholdingByYear(...args));
      for (const s of bump.states) m.set(s, (m.get(s) ?? 0) + 1);
      return m;
    },
  };
});

let env: Env222;
beforeAll(async () => {
  env = await boot222();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => {
  bump.states = [];
  await reset(env);
});

const WAIT_ALL = "We don't mail paper W-2s. Contact support before you hand out any 2026 W-2s.";
const NO_ONLINE = "We won't send the online notice while any W-2 is on hold";
const TELL_THEM = `The "your W-2 is ready" email for 2026 already went out, so this affects only the employees named above. When a hold clears, we email that employee within a day if their Delivery shows electronic on the W-2/W-3 page. We don't send the W-2 to anyone else, so print it and give or mail it by February 1, 2027. If a hold clears only on February 1, 2027, print the W-2 and give it to them that day, even if their Delivery shows electronic.`;
// Review round (copy change): the fixtures here have no login, so the held
// employee is never emailed; the sentence says so.
const emailed = (name: string) =>
  `${name} has no login, so we won't email them. Fix the hold, then print the W-2 and give or mail it by February 1, 2027.`;

async function body(today = "2027-01-20"): Promise<string> {
  await env.t.pglite.exec("DELETE FROM email_outbox");
  await (await hold()).sendW2HoldWarnings(env.deps, { today });
  return visible((await mailToA(env)).bodyHtml);
}

async function negativeTotals(name: string): Promise<number> {
  const id = await createEmployee(env, name);
  await insertRuns(env, id, [run("2026-03", TX, 0, { grossCents: -100 })]);
  return id;
}

describe("R6 held set = blocked and owed", () => {
  it("R6: before the year notice, a blocked employee who already has the W-2 is not held", async () => {
    await cleanEmployee(env, "Ann Clean");
    await furnish(env, await blockedEmployee(env, "Gil Given"), "paper_handed");
    const c = await createEmployee(env, "Cy Held");
    await insertRuns(env, c, [run("2026-03", TX, 0)]);
    await setPii(env, c, { taxId: UNREADABLE });
    expect(await (await hold()).w2HoldStatus(env.t.db, 2026)).toEqual({
      yearReasons: [],
      employees: [{ employeeId: c, legalName: "Cy Held", issues: [{ code: "ssn_unreadable" }] }],
      owed: 2,
      notified: false,
    });
  });

  it("R6: before the year notice, the only blocked W-2 was already given -> nothing to warn about", async () => {
    await cleanEmployee(env, "Ann Clean");
    await furnish(env, await blockedEmployee(env, "Gil Given"), "admin_print");
    expect(await (await hold()).w2HoldStatus(env.t.db, 2026)).toBeNull();
  });
});

describe("R6 waitAll only for year-level reasons", () => {
  it("R6: not notified, one owed W-2 with negative totals -> listed, but no 'contact support before you hand out any' paragraph", async () => {
    await cleanEmployee(env, "Ann Clean");
    await negativeTotals("Ned Negative");
    const text = await body();
    expect(text).toContain("Ned Negative");
    expect(text).not.toContain(WAIT_ALL);
    expect(text).toContain(emailed("Ned Negative"));
  });

  it("R6: notified, negative totals on a W-2 already given, another W-2 held -> no wait-all paragraph", async () => {
    const given = await negativeTotals("Given Worker");
    await furnish(env, given);
    await blockedEmployee(env, "Ann Held");
    await markNotified(env, [2026]);
    const text = await body();
    expect(text).toContain("Ann Held");
    expect(text).not.toContain("Given Worker");
    expect(text).not.toContain(WAIT_ALL);
    expect(text).toContain(
      "We don't mail paper W-2s. You can print any W-2 that isn't on hold now, and give or mail it yourself.",
    );
  });

  it("R6 guard: a year-level reconciliation mismatch still says to contact support before handing out any W-2", async () => {
    await enterStateId(env, "CA");
    const id = await createEmployee(env, "Cal Worker");
    await insertRuns(env, id, [run("2026-03", CA)]);
    bump.states = ["CA"];
    const text = await body();
    expect(text).toContain(WAIT_ALL);
  });
});

describe("R6 paragraph 6 copy", () => {
  it("R6: not notified, one W-2 held -> the new sentence; the 'won't send the online notice while any W-2 is on hold' sentence is gone", async () => {
    await cleanEmployee(env, "Pat Clean");
    await blockedEmployee(env, "Ann Held");
    const text = await body();
    expect(text).toContain(emailed("Ann Held"));
    expect(text).not.toContain(NO_ONLINE);
    expect(text).not.toContain(WAIT_ALL);
  });

  it("R6 guard: paragraph 5 for a notified year (PAY-295 text)", async () => {
    await blockedEmployee(env, "Ann Held");
    await markNotified(env, [2026]);
    const text = await body();
    expect(text).toContain(TELL_THEM);
    expect(text).not.toContain("We email each employee whose W-2 is ready and who has a login.");
  });
});
