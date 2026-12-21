/**
 * PAY-222 part 2, PR 1 — R6 on the filing page (apps/web/src/lib/w2-issues.ts):
 *  - mustWaitForAll drops withheld totals on one W-2 (internal_mismatch,
 *    negative_amount): R3 reconciles the other W-2s, so they are proven;
 *  - the not-notified sentence of the blocked banner says only the held
 *    employees wait (plan: "w2-issues.ts:140-142"). The plan gives no exact
 *    copy, so this test only checks that the banner no longer says every W-2
 *    must be off hold first.
 * payroll-calc-auditor, fail-first on 134da55. "guard" = unchanged behaviour.
 */

import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ROOT } from "./pay-222-harness.js";

interface Lib {
  mustWaitForAll(list: {
    w2s: { issues: { code: string; severity: string }[] }[];
    yearIssues: { code: string; severity: string }[];
    formAvailable: boolean;
  }): boolean;
  w2BlockedText(
    year: number,
    notified: boolean,
    yearOnlyStates?: string,
    opts?: { dueDate: string; today: string; waitAll: boolean },
  ): string;
}
const lib = async () => (await import(resolve(ROOT, "apps/web/src/lib/w2-issues.ts"))) as Lib;

const block = (code: string) => ({ code, severity: "block" });
const held = { issues: [block("missing_state_id")] };
const ok = { w2s: [held, { issues: [] }], yearIssues: [], formAvailable: true };

describe("mustWaitForAll", () => {
  it.each(["internal_mismatch", "negative_amount"])(
    "R6: a W-2 with %s alone no longer makes every W-2 wait",
    async (code) => {
      const { mustWaitForAll } = await lib();
      expect(mustWaitForAll({ ...ok, w2s: [held, { issues: [block(code)] }] })).toBe(false);
      expect(mustWaitForAll({ ...ok, w2s: [{ issues: [block(code)] }] })).toBe(false);
    },
  );

  it("R6 guard: year-level reasons still make every W-2 wait; nothing held does not", async () => {
    const { mustWaitForAll } = await lib();
    expect(mustWaitForAll(ok)).toBe(false);
    expect(mustWaitForAll({ ...ok, formAvailable: false })).toBe(true);
    expect(mustWaitForAll({ ...ok, yearIssues: [block("reconciliation_mismatch")] })).toBe(true);
    expect(
      mustWaitForAll({
        ...ok,
        w2s: [{ issues: [block("negative_amount")] }],
        yearIssues: [block("reconciliation_mismatch")],
      }),
    ).toBe(true);
  });
});

describe("w2BlockedText, year not notified", () => {
  it("R6: the banner no longer says the online notice waits until every W-2 is off hold", async () => {
    const { w2BlockedText } = await lib();
    const opts = { dueDate: "2027-02-01", today: "2027-01-20", waitAll: false };
    const text = w2BlockedText(2026, false, undefined, opts);
    expect(text).not.toContain("once every W-2 is off hold");
    expect(text).toContain("Some 2026 W-2s are on hold.");
  });

  it("R6 guard: the notified banner sentence is unchanged", async () => {
    const { w2BlockedText } = await lib();
    const opts = { dueDate: "2027-02-01", today: "2027-01-20", waitAll: false };
    expect(w2BlockedText(2026, true, undefined, opts)).toContain(
      `Employees already got the "your W-2 is ready" email for 2026. Anyone whose W-2 is on hold can't download it until it's fixed, so fix the items below soon.`,
    );
  });
});
