/**
 * PAY-222 part 1 — Product Lead ruling 2026-12-20: after the year notice, an
 * employee who already has the W-2 is not listed, but unreadable or negative
 * totals on that W-2 still skip the year's state tax check, so the email says
 * to contact support before any W-2 is handed out. The filing page decides
 * the same thing with mustWaitForAll.
 * PAY-222 part 2 (R3, Product Lead ruling 2026-12-21): the state tax check
 * now always runs over the readable W-2s, so withheld totals on one W-2 hold
 * only that W-2 and no longer make everyone wait for support.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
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
  ROOT,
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

it("notified, negative totals on a W-2 already given, another W-2 on hold: no contact-support-first (PAY-222 part 2)", async () => {
  const given = await createEmployee(env, "Given Worker");
  await insertRuns(env, given, [run("2026-03", TX, 0, { grossCents: -100 })]);
  await furnish(env, given);
  await blockedEmployee(env, "Ann Held");
  await markNotified(env, [2026]);
  await (await hold()).sendW2HoldWarnings(env.deps, { today: "2027-01-20" });
  const body = visible((await mailToA(env)).bodyHtml);
  expect(body).toContain("Ann Held");
  expect(body).not.toContain("Given Worker");
  expect(body).not.toContain("Contact support before you hand out any 2026 W-2s.");
  expect(body).toContain("You can print any W-2");
});

it("the filing page waits for support when the form is missing or a state does not match, not for withheld totals (PAY-222 part 2)", async () => {
  const { mustWaitForAll } = (await import(resolve(ROOT, "apps/web/src/lib/w2-issues.ts"))) as {
    mustWaitForAll(list: {
      w2s: { issues: { code: string; severity: string }[] }[];
      yearIssues: { code: string; severity: string }[];
      formAvailable: boolean;
    }): boolean;
  };
  const block = (code: string) => ({ code, severity: "block" });
  const held = { issues: [block("missing_state_id")] };
  const ok = { w2s: [held, { issues: [] }], yearIssues: [], formAvailable: true };
  expect(mustWaitForAll(ok)).toBe(false);
  expect(mustWaitForAll({ ...ok, formAvailable: false })).toBe(true);
  expect(mustWaitForAll({ ...ok, yearIssues: [block("reconciliation_mismatch")] })).toBe(true);
  for (const code of ["internal_mismatch", "negative_amount"]) {
    expect(mustWaitForAll({ ...ok, w2s: [held, { issues: [block(code)] }] })).toBe(false);
  }
});

it("the filing page gives mustWaitForAll its W-2s, year issues and form state, and passes the result to the banner", () => {
  const view = resolve(ROOT, "apps/web/src/views/admin/AdminFilingDetailView.vue");
  const src = readFileSync(view, "utf8").replace(/\s+/g, " ");
  expect(src).toContain(
    "const waitAll = computed(() => mustWaitForAll({ w2s: w2Rows.value, yearIssues: w2YearIssues.value, formAvailable: w2FormAvailable.value, year: filing.value?.year, notified: w2Notified.value, }), );",
  );
  expect(src).toMatch(/w2BlockedText\([^}]*\bwaitAll \}/);
});
