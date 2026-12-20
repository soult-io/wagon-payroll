/**
 * PAY-222 part 1 — w2HoldStatus: who is owed a W-2 and what holds one.
 * payroll-calc-auditor, fail-first; contract in pay-222-harness.ts. Fixtures
 * are checked against today's W-2 figures (`blocksToday`), so a failure here
 * is the missing feature and not a wrong fixture.
 *
 * stateWithholdingByYear is wrapped (as in w2-state-deposit-reconcile.test.ts)
 * so a state can read one cent more than the runs carry: a year-level
 * reconciliation mismatch has no other way to occur.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { companyStateIds, employees, payrollRuns } from "@payroll/db";
import { w2FiguresWithYearIssues } from "../src/filings/annual.js";
import {
  blockedEmployee,
  boot222,
  CA,
  cleanEmployee,
  cleanRun,
  corruptEin,
  type Env222,
  furnish,
  hold,
  markNotified,
  METHODS,
  NC,
  NY,
  readablePii,
  reset,
  run,
  setPii,
  TX,
  UNREADABLE,
  withoutFederalConfig,
  withUnreadableFigures,
} from "./pay-222-harness.js";
import {
  createEmployee,
  enterStateId,
  federalConfig,
  insertRun,
  insertRuns,
  voidRun,
} from "./w2-state-harness.js";

const bump = vi.hoisted(() => ({ states: [] as string[], fail: null as Error | null }));
vi.mock("../src/deposits/service.js", async (importOriginal) => {
  const orig = await importOriginal<typeof import("../src/deposits/service.js")>();
  return {
    ...orig,
    stateWithholdingByYear: async (...args: Parameters<typeof orig.stateWithholdingByYear>) => {
      if (bump.fail) throw bump.fail;
      const m = new Map(await orig.stateWithholdingByYear(...args));
      for (const s of bump.states) m.set(s, (m.get(s) ?? 0) + 1);
      return m;
    },
  };
});

let env: Env222;
beforeAll(async () => {
  env = await boot222();
  await federalConfig(env, 2024);
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => {
  bump.states = [];
  bump.fail = null;
  await reset(env);
});

const status = async (year = 2026) => (await hold()).w2HoldStatus(env.t.db, year);

/** "<employeeId>:<code>[:<state>]" for every block on a W-2 today, and "year:…" for the year. */
async function blocksToday(year = 2026): Promise<string[]> {
  const { figures, yearIssues } = await w2FiguresWithYearIssues(env.t.db, year);
  const key = (who: string | number, i: { code: string; state?: string }) =>
    [who, i.code, ...(i.state ? [i.state] : [])].join(":");
  return [
    ...figures.flatMap((f) =>
      f.issues.filter((i) => i.severity === "block").map((i) => key(f.employeeId, i)),
    ),
    ...yearIssues.map((i) => key("year", i)),
  ].sort();
}

const missingCa = [{ code: "missing_state_id", state: "CA" }];

describe("nothing to warn about -> null", () => {
  it("no employees at all", async () => {
    expect(await status()).toBeNull();
  });

  it("owed, nothing held", async () => {
    await cleanEmployee(env, "Clean Worker");
    expect(await blocksToday()).toEqual([]);
    expect(await status()).toBeNull();
  });

  it("only warnings: a New York W-2 is not held", async () => {
    const id = await createEmployee(env, "Warned Worker");
    await insertRuns(env, id, [run("2026-03", NY)]);
    expect(await blocksToday()).toEqual([]);
    expect(await status()).toBeNull();
  });

  it("held, nobody owed: the only W-2 was handed over", async () => {
    const id = await blockedEmployee(env, "Held Worker");
    expect(await blocksToday()).toEqual([`${id}:missing_state_id:CA`]);
    await furnish(env, id);
    expect(await status()).toBeNull();
  });

  it("year-level reason, nobody owed", async () => {
    await furnish(env, await cleanEmployee(env, "Clean Worker"));
    expect(await withoutFederalConfig(env, 2026, () => status())).toBeNull();
  });
});

describe("who is owed a W-2", () => {
  it.each(METHODS)("a %s row for the year means the employee has it", async (method) => {
    const held = await blockedEmployee(env, "Held Worker");
    const other = await cleanEmployee(env, "Clean Worker");
    expect((await status())?.owed).toBe(2);
    await furnish(env, other, method);
    expect((await status())?.owed).toBe(1);
    await furnish(env, held, method);
    expect(await status()).toBeNull();
  });

  it("several rows for one employee count once; another year's row does not count", async () => {
    await blockedEmployee(env, "Held Worker");
    const other = await cleanEmployee(env, "Clean Worker");
    await furnish(env, other, "paper_handed", 2025);
    expect((await status())?.owed).toBe(2);
    await furnish(env, other, "paper_handed");
    await furnish(env, other, "admin_print");
    expect((await status())?.owed).toBe(1);
  });

  it("1099 workers and employees without an issued run paid in the year do not count", async () => {
    await blockedEmployee(env, "Held Worker");
    const contractor = await createEmployee(env, "Contract Worker", { employmentType: "1099" });
    await insertRuns(env, contractor, [cleanRun()]);
    await createEmployee(env, "No Runs");
    const voided = await createEmployee(env, "Voided Run");
    await voidRun(env, (await insertRun(env, voided, cleanRun())).id);
    const approved = await createEmployee(env, "Approved Run");
    await env.t.db.insert(payrollRuns).values({
      employeeId: approved,
      periodStart: "2026-12-01",
      periodEnd: "2026-12-31",
      payDate: "2026-12-31",
      status: "approved",
      runSnapshot: {},
      createdBy: "test",
    });
    const nextYear = await createEmployee(env, "Paid In January");
    await insertRuns(env, nextYear, [run("2026-12", TX, 0, { payDate: "2027-01-02" })]);
    expect((await status())?.owed).toBe(1);
  });

  it("the pay date decides the year: a December 2025 period paid on January 2, 2026 counts", async () => {
    await blockedEmployee(env, "Held Worker");
    const id = await createEmployee(env, "Paid January Second");
    await insertRuns(env, id, [run("2025-12", TX, 0, { payDate: "2026-01-02" })]);
    expect((await status())?.owed).toBe(2);
  });

  it("no login, terminated: both still owed; several runs count once", async () => {
    const held = await blockedEmployee(env, "Held Worker");
    await insertRuns(env, held, [run("2026-04", CA), run("2026-05", CA)]);
    const gone = await cleanEmployee(env, "Former Worker");
    await env.t.db
      .update(employees)
      .set({ status: "terminated", terminationDate: "2026-06-30" })
      .where(eq(employees.id, gone));
    expect((await status())?.owed).toBe(2);
  });
});

describe("blocked W-2s", () => {
  it("year not notified: exact status; employees by id, not by name", async () => {
    const z = await blockedEmployee(env, "Zed Held");
    const a = await blockedEmployee(env, "Ann Held");
    await cleanEmployee(env, "Clean Worker");
    expect(z).toBeLessThan(a);
    expect(await status()).toEqual({
      yearReasons: [],
      employees: [
        { employeeId: z, legalName: "Zed Held", issues: missingCa },
        { employeeId: a, legalName: "Ann Held", issues: missingCa },
      ],
      owed: 3,
      notified: false,
    });
  });

  it("(d) not notified: a blocked W-2 already handed over still holds the year notice for the others", async () => {
    const held = await blockedEmployee(env, "Held Worker");
    await furnish(env, held);
    await cleanEmployee(env, "Clean Worker");
    expect(await status()).toEqual({
      yearReasons: [],
      employees: [{ employeeId: held, legalName: "Held Worker", issues: missingCa }],
      owed: 1,
      notified: false,
    });
  });

  it("(d) notified: a correction that blocks a handed-over W-2 holds nobody", async () => {
    const held = await blockedEmployee(env, "Held Worker");
    await cleanEmployee(env, "Clean Worker");
    await furnish(env, held, "portal_notice");
    await markNotified(env, [2026]);
    expect(await blocksToday()).toEqual([`${held}:missing_state_id:CA`]);
    expect(await status()).toBeNull();
  });

  it("(b) notified by the previous release: only the blocked employee without the W-2 counts", async () => {
    const has = await blockedEmployee(env, "Has It");
    const hasNot = await blockedEmployee(env, "Has Not");
    await furnish(env, has, "backfill");
    await markNotified(env, [2025, 2026]);
    expect(await status()).toEqual({
      yearReasons: [],
      employees: [{ employeeId: hasNot, legalName: "Has Not", issues: missingCa }],
      owed: 1,
      notified: true,
    });
  });

  it("another year's notice changes nothing", async () => {
    await furnish(env, await blockedEmployee(env, "Held Worker"));
    await cleanEmployee(env, "Clean Worker");
    await markNotified(env, [2025]);
    expect(await status()).toMatchObject({ owed: 1, notified: false });
  });

  it("(g) one employee with two blocked states: one entry, both issues; warnings left out", async () => {
    const id = await createEmployee(env, "Two States");
    await insertRuns(env, id, [run("2026-03", NC), run("2026-04", CA), run("2026-05", NY)]);
    expect(await blocksToday()).toEqual([`${id}:missing_state_id:CA`, `${id}:missing_state_id:NC`]);
    const s = await status();
    expect(s?.employees).toHaveLength(1);
    expect(s?.employees[0]?.issues).toHaveLength(2);
    expect(s?.employees[0]?.issues).toEqual(
      expect.arrayContaining([
        { code: "missing_state_id", state: "CA" },
        { code: "missing_state_id", state: "NC" },
      ]),
    );
  });

  it("legacy_state_runs leaves the module as a code only: no runs, amount or run id", async () => {
    const id = await createEmployee(env, "Legacy Worker");
    const [r] = await insertRuns(env, id, [run("2026-03", null)]);
    expect(await blocksToday()).toEqual([`${id}:legacy_state_runs`]);
    const s = await status();
    expect(s?.employees[0]?.issues).toEqual([{ code: "legacy_state_runs" }]);
    const json = JSON.stringify(s);
    expect(json).not.toMatch(/stateTax|payDate|"runs"|187\.31|18731/);
    expect(json).not.toContain(r?.publicId);
  });

  it("other kinds of block are reported for the right employee", async () => {
    const make = async (name: string, runs = [cleanRun()]) => {
      const id = await createEmployee(env, name);
      await readablePii(env, id);
      await insertRuns(env, id, runs);
      return id;
    };
    const ssn = await make("Ssn Worker");
    await setPii(env, ssn, { taxId: UNREADABLE });
    const address = await make("Address Worker");
    await setPii(env, address, { address: UNREADABLE });
    const local = await make("Local Worker", [run("2026-03", TX, 0, { locals: "unreadable" })]);
    const over = await make("Over Worker");
    // 2026 maximum: $184,500 x 6.2% = $11,439.00 (SSA wage base). One cent over.
    await env.t.pglite.query(
      `UPDATE payroll_entries SET amount = 11439.01 WHERE category = 'social_security'
         AND run_id IN (SELECT id FROM payroll_runs WHERE employee_id = $1)`,
      [over],
    );
    const unreadableId = await make("Unreadable Id", [run("2026-03", CA)]);
    await env.t.db.insert(companyStateIds).values({
      companyId: env.companyId,
      stateCode: "CA",
      fromTaxYear: 2026,
      stateId: UNREADABLE,
      createdBy: "test",
    });
    const longId = await make("Long Id", [run("2026-03", NC)]);
    await enterStateId(env, "NC", "9".repeat(60));
    const negative = await make("Negative Worker", [run("2026-03", TX, 0, { grossCents: -100 })]);
    const expected = [
      [ssn, "ssn_unreadable"],
      [address, "address_unreadable"],
      [local, "local_boxes_pending"],
      [over, "box4_over_max"],
      [unreadableId, "state_id_unreadable", "CA"],
      [longId, "state_id_too_long", "NC"],
      [negative, "negative_amount"],
    ];
    expect(await blocksToday()).toEqual(expected.map((e) => e.join(":")).sort());
    const s = await status();
    expect(
      s?.employees.flatMap((e) =>
        e.issues.map((i) => [e.employeeId, i.code, ...(i.state ? [i.state] : [])]),
      ),
    ).toEqual(expected);
  });

  it("an unreadable EIN blocks every W-2", async () => {
    const a = await cleanEmployee(env, "Ann Worker");
    const b = await cleanEmployee(env, "Bob Worker");
    await corruptEin(env);
    expect(await blocksToday()).toEqual([`${a}:ein_unreadable`, `${b}:ein_unreadable`]);
    const s = await status();
    expect(s?.employees.map((e) => [e.employeeId, e.issues])).toEqual([
      [a, [{ code: "ein_unreadable" }]],
      [b, [{ code: "ein_unreadable" }]],
    ]);
  });
});

describe("year-level reasons (spec items 3 and 10)", () => {
  it.each([false, true])("missing_tax_config (year notified: %s)", async (notified) => {
    await cleanEmployee(env, "Clean Worker");
    if (notified) await markNotified(env, [2026]);
    await withoutFederalConfig(env, 2026, async () => {
      await expect(blocksToday()).rejects.toThrow("no federal tax config for 2026");
      expect(await status()).toEqual({
        yearReasons: [{ code: "missing_tax_config" }],
        employees: [],
        owed: 1,
        notified,
      });
    });
  });

  it.each([false, true])("figures_unreadable (year notified: %s)", async (notified) => {
    await cleanEmployee(env, "Clean Worker");
    if (notified) await markNotified(env, [2026]);
    await withUnreadableFigures(env, async () => {
      await expect(blocksToday()).rejects.toThrow("annual figures: unreadable amount");
      expect(await status()).toEqual({
        yearReasons: [{ code: "figures_unreadable" }],
        employees: [],
        owed: 1,
        notified,
      });
    });
  });

  it.each([false, true])(
    "form_not_available: 2024 has no bundled W-2 form, 2025 has one (year notified: %s)",
    async (notified) => {
      await cleanEmployee(env, "Clean Worker", 2024);
      await cleanEmployee(env, "Other Worker", 2025);
      if (notified) await markNotified(env, [2024, 2025]);
      expect(await blocksToday(2024)).toEqual([]);
      expect(await status(2024)).toEqual({
        yearReasons: [{ code: "form_not_available" }],
        employees: [],
        owed: 1,
        notified,
      });
      expect(await status(2025)).toBeNull();
    },
  );

  it.each([false, true])(
    "(g) reconciliation_mismatch in two states, one reason each (year notified: %s)",
    async (notified) => {
      const id = await createEmployee(env, "Two States");
      await insertRuns(env, id, [run("2026-03", NC), run("2026-04", CA)]);
      await enterStateId(env, "CA");
      await enterStateId(env, "NC", "00000002");
      if (notified) await markNotified(env, [2026]);
      expect(await blocksToday()).toEqual([]);
      bump.states = ["NC", "CA"];
      expect(await blocksToday()).toEqual([
        "year:reconciliation_mismatch:CA",
        "year:reconciliation_mismatch:NC",
      ]);
      const s = await status();
      expect(s).toMatchObject({ employees: [], owed: 1, notified });
      expect(s?.yearReasons).toHaveLength(2);
      expect(s?.yearReasons).toEqual(
        expect.arrayContaining([
          { code: "reconciliation_mismatch", state: "CA" },
          { code: "reconciliation_mismatch", state: "NC" },
        ]),
      );
    },
  );

  it("a year-level reason and a blocked W-2 together: both reported", async () => {
    const id = await blockedEmployee(env, "Held Worker");
    bump.states = ["CA"];
    expect(await status()).toEqual({
      yearReasons: [{ code: "reconciliation_mismatch", state: "CA" }],
      employees: [{ employeeId: id, legalName: "Held Worker", issues: missingCa }],
      owed: 1,
      notified: false,
    });
  });

  it("notified, year-level reason: a blocked employee who has the W-2 is still left out", async () => {
    await furnish(env, await blockedEmployee(env, "Has It"));
    await cleanEmployee(env, "Clean Worker");
    await markNotified(env, [2026]);
    bump.states = ["CA"];
    expect(await status()).toEqual({
      yearReasons: [{ code: "reconciliation_mismatch", state: "CA" }],
      employees: [],
      owed: 1,
      notified: true,
    });
  });

  it("any other error while the figures are read propagates: it is not a year-level reason", async () => {
    await blockedEmployee(env, "Held Worker");
    bump.fail = new RangeError("synthetic database failure");
    await expect(blocksToday()).rejects.toThrow("synthetic database failure");
    await expect(status()).rejects.toThrow("synthetic database failure");
  });
});
