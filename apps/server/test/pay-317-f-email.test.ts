/**
 * PAY-317 M1, decision U5 — the notice about W-2s that weren't sent hands its
 * template, per employee, whether the print as filed is possible and why not.
 * The text of the email doesn't change here.
 * Independent test author, fail-first; contract, amounts and days in
 * pay-317-harness.ts. The implementer may not edit this file. Synthetic data
 * only.
 */

import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { addRuns, damageFiledRow, fileIt, goTo, JUNE, MARCH } from "./pay-316-harness.js";
import { send } from "./pay-316-pr2-harness.js";
import { ann, boot317, type Env317, reset317 } from "./pay-317-harness.js";

/** What the template was given. */
const told = vi.hoisted(() => [] as { employees?: Record<string, unknown>[] }[]);
vi.mock("@payroll/notifications", async (importOriginal) => {
  const orig = (await importOriginal()) as Record<string, unknown>;
  const real = orig.w2NotSent as (...a: unknown[]) => unknown;
  return {
    ...orig,
    w2NotSent: (...args: unknown[]) => {
      told.push(args[1] as (typeof told)[number]);
      return real(...args);
    },
  };
});

let env: Env317;
beforeAll(async () => {
  env = await boot317();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset317(env));

it("U5. the template learns who can be printed as filed, and why somebody can't", async () => {
  const amy = await ann(env, [MARCH], "Amy Printable");
  const bea = await ann(env, [MARCH], "Bea Damaged");
  const lee = await ann(env, [], "Lee Missing");
  await fileIt(env);
  await goTo(env, 14);
  for (const p of [amy, bea, lee]) await addRuns(env, p, [JUNE]);
  await damageFiledRow(env, bea);
  told.length = 0;
  await send(env, "2027-01-25");
  expect(told).toHaveLength(1);
  const [{ employees = [] } = {}] = told;
  expect(employees.map((e) => [e.legalName, e.asFiled])).toEqual([
    ["Amy Printable", { canPrint: true }],
    ["Bea Damaged", { canPrint: false, reason: "w2_filed_unreadable" }],
    // Not in the filing: there is nothing as filed to print.
    ["Lee Missing", undefined],
  ]);
});
