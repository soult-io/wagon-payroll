/**
 * PAY-222 part 2, PR 1 — R3: the state tax check always runs, over the W-2s
 * whose boxes are readable, against the issued-run state withholding of
 * those employees only; and R2 for reconciliation_mismatch.
 * payroll-calc-auditor, fail-first on 134da55.
 *
 * Doubles (as in pay-222-email-copy.test.ts):
 *  - stateWithholdingByYear can read one cent high for a state (`bump`): a
 *    reconciliation mismatch has no other way to occur, since box 17 and the
 *    run withholding come from the same entries. The double passes every
 *    argument through, so a planned employee filter (plan: "Add an
 *    employeeIds filter to stateWithholdingByYear / loadStateLiability")
 *    still reaches the real function. If the filter lands in a function of
 *    another name, this double must follow it.
 *  - parseCents rejects "4321.01", the gross of ONE run, so that employee's
 *    W-2 becomes internal_mismatch with withheld boxes.
 *
 * Expected values (auditor's own oracle, w2-state-oracle.ts expW3): R9 per
 * state, sum of box 17 = sum of state_withholding of the issued runs with
 * that work state paid in the year (Spec 24 R9; IRS 2026 General
 * Instructions for Forms W-2 and W-3, boxes 15-17).
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { w2FiguresWithYearIssues } from "../src/filings/annual.js";
import { boot222, CA, CA_ID, type Env222, NY, reset, run } from "./pay-222-harness.js";
import {
  advanceClock,
  allReadyMails,
  furnishings,
  notices,
  notifiedNow,
  onlineEmployee,
  readyMails,
} from "./pay-222-p2-pr1-harness.js";
import { createEmployee, enterStateId, insertRuns } from "./w2-state-harness.js";
import { expW3, type FxRun } from "./w2-state-oracle.js";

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
vi.mock("@payroll/shared", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@payroll/shared")>();
  return {
    ...orig,
    parseCents: (value: string) => {
      if (value === "4321.01") throw new Error("parseCents: not a money string");
      return orig.parseCents(value);
    },
  };
});

let env: Env222;
beforeAll(async () => {
  env = await boot222("2027-01-05T12:00:00Z");
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => {
  bump.states = [];
  await reset(env);
  advanceClock();
});

/** A's runs: California tax withheld, readable. */
const aRuns = (): FxRun[] => [run("2026-03", CA)];

/** B's W-2 with withheld boxes, California tax withheld on its runs. B has no login. */
const DEFECTS: [string, () => FxRun[]][] = [
  [
    "internal_mismatch",
    () => [
      run("2026-03", CA, 20_000, { grossCents: 432_101 }),
      run("2026-04", CA, 20_000, { grossCents: 100_000 }),
    ],
  ],
  ["negative_amount", () => [run("2026-03", CA, 20_000, { grossCents: -100 })]],
];

async function fixture(defect: () => FxRun[]) {
  await enterStateId(env, "CA", CA_ID);
  const a = await onlineEmployee(env, "Ann Readable");
  await insertRuns(env, a.employeeId, aRuns());
  const b = await createEmployee(env, "Ben Withheld");
  await insertRuns(env, b, defect());
  return { a, b };
}

describe.each(DEFECTS)("R3 with one W-2 whose boxes are withheld (%s)", (code, defect) => {
  it(`R3: B ${code} and A's box 17 differs from A's run withholding -> reconciliation_mismatch CA, state section still null, 0 mails`, async () => {
    const { a, b } = await fixture(defect);
    const before = await w2FiguresWithYearIssues(env.t.db, 2026);
    // Fixture check: B's boxes are withheld for the named reason.
    const bf = before.figures.find((f) => f.employeeId === b);
    expect(bf?.box1Cents).toBeNull();
    expect(bf?.issues.map((i) => i.code)).toContain(code);

    bump.states = ["CA"];
    const got = await w2FiguresWithYearIssues(env.t.db, 2026);
    expect({ yearIssues: got.yearIssues, stateSection: got.stateSection }).toEqual({
      yearIssues: [{ code: "reconciliation_mismatch", severity: "block", state: "CA" }],
      stateSection: null,
    });
    await notices(env.deps);
    expect(await allReadyMails(env)).toEqual([]);
    expect(await furnishings(env)).toEqual([]);
    expect(await readyMails(env, a.userId)).toBe(0);
  });

  it(`R3: B ${code}; A's box 17 matches A's own run withholding (B's withholding left out) -> no year issue, A mailed`, async () => {
    const { a } = await fixture(defect);
    const got = await w2FiguresWithYearIssues(env.t.db, 2026);
    expect({ yearIssues: got.yearIssues, stateSection: got.stateSection }).toEqual({
      yearIssues: [],
      stateSection: null,
    });
    await notices(env.deps);
    expect(await readyMails(env, a.userId)).toBe(1);
    expect(await furnishings(env)).toEqual([[a.employeeId, "portal_notice"]]);
    expect(await notifiedNow(env)).toEqual([]);
  });
});

describe("R3 guard: every W-2 readable -> the same state section and year issues as before", () => {
  const ana = (): FxRun[] => [run("2026-03", CA), run("2026-04", CA, 9_999)];
  const ben = (): FxRun[] => [run("2026-05", CA, 12_345), run("2026-09", NY, 21_212)];

  /** W3StateSection keys of the oracle's W-3. */
  function expectedSection(bumped: string[]) {
    const w3 = expW3(2026, [{ runs: ana() }, { runs: ben() }]);
    const states = w3.states.map((s) => {
      if (!bumped.includes(s.state)) return s;
      const cents = Math.round(Number(s.runWithholding) * 100) + 1;
      const run = `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
      return { ...s, runWithholding: run, reconciled: false };
    });
    return {
      w2FormCount: w3.w2FormCount,
      box15State: w3.box15State,
      box16StateWages: w3.box16StateWages,
      box17StateTax: w3.box17StateTax,
      states,
      blockedEmployees: 0,
    };
  }

  async function twoReadable() {
    await enterStateId(env, "CA", CA_ID);
    await enterStateId(env, "NY", "00000002");
    await insertRuns(env, await createEmployee(env, "Ana Two"), ana());
    await insertRuns(env, await createEmployee(env, "Ben Two"), ben());
  }

  it.each([[[] as string[]], [["CA"]], [["CA", "NY"]]])(
    "R3 guard: run withholding raised in %j -> section and yearIssues equal the oracle",
    async (bumped) => {
      await twoReadable();
      bump.states = bumped;
      const got = await w2FiguresWithYearIssues(env.t.db, 2026);
      expect(got.stateSection).toEqual(expectedSection(bumped));
      expect(got.yearIssues).toEqual(
        [...bumped]
          .sort()
          .map((state) => ({ code: "reconciliation_mismatch", severity: "block", state })),
      );
    },
  );

  it("R2 guard: reconciliation_mismatch (all W-2s readable) -> 0 ready mails, year not notified", async () => {
    await enterStateId(env, "CA", CA_ID);
    const a = await onlineEmployee(env, "Ann Mismatch");
    await insertRuns(env, a.employeeId, aRuns());
    bump.states = ["CA"];
    await notices(env.deps);
    expect(await allReadyMails(env)).toEqual([]);
    expect(await furnishings(env)).toEqual([]);
    expect(await notifiedNow(env)).toEqual([]);
  });
});
