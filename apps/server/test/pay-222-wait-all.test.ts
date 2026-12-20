/**
 * PAY-222 part 1 — Product Lead ruling 2026-12-20: after the year notice, an
 * employee who already has the W-2 is not listed, but unreadable or negative
 * totals on that W-2 still skip the year's state tax check, so the email says
 * to contact support before any W-2 is handed out.
 */

import { afterAll, beforeAll, expect, it } from "vitest";
import {
  blockedEmployee,
  boot222,
  type Env222,
  furnish,
  hold,
  mailToA,
  markNotified,
  reset,
  run,
  TX,
  visible,
} from "./pay-222-harness.js";
import { createEmployee, insertRuns } from "./w2-state-harness.js";

let env: Env222;
beforeAll(async () => {
  env = await boot222();
  await reset(env);
}, 180_000);
afterAll(async () => env.close());

it("notified, negative totals on a W-2 already given, another W-2 on hold: contact support first", async () => {
  const given = await createEmployee(env, "Given Worker");
  await insertRuns(env, given, [run("2026-03", TX, 0, { grossCents: -100 })]);
  await furnish(env, given);
  await blockedEmployee(env, "Ann Held");
  await markNotified(env, [2026]);
  await (await hold()).sendW2HoldWarnings(env.deps, { today: "2027-01-20" });
  const body = visible((await mailToA(env)).bodyHtml);
  expect(body).toContain("Ann Held");
  expect(body).not.toContain("Given Worker");
  expect(body).toContain("Contact support before you hand out any 2026 W-2s.");
  expect(body).not.toContain("You can print any W-2");
});
