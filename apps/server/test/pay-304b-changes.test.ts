/**
 * PAY-304 item 2, PR 1 — a year filed without a New York or Illinois number,
 * and what happens to it later: the EIN changes, runs are voided and the
 * worksheet is corrected, v1.40.0 ran in between, another year, the daily
 * job, the deposits. Independent test author, fail-first on 3ef1428; the
 * implementer may not edit this file. The rule and how the filed rows get
 * into the database: pay-304b-harness.ts. "guard:" = green before the change
 * too. Synthetic data only.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { syncDeposits } from "../src/deposits/service.js";
import { cleanRun, type Env222, holdMail, run } from "./pay-222-harness.js";
import { copyD, packet, pdf, w3Url } from "./pay-222-p2-pr2-harness.js";
import { recompute } from "./pay-236-harness.js";
import { digits, EIN_A, EIN_B, EIN_C, filedDigests, givePaper } from "./pay-299-harness.js";
import { boot299b, file, filedEin, setClock, typo } from "./pay-299b-harness.js";
import {
  allForms,
  type BoxB,
  correctedByOldImage,
  dailyJob,
  expForms,
  FILED_ON,
  fileAnswered,
  filedLines,
  firstEin,
  form,
  type Named,
  noon,
  onList,
  packetOf,
  person,
  plain,
  type Printed,
  reset304b,
  rowsOf,
  w2Pages,
  w3Hash,
  w3Page,
  worksheetHashes,
} from "./pay-304b-harness.js";
import { federalConfig, insertRuns, voidRun } from "./w2-state-harness.js";
import { type FxRun, st } from "./w2-state-oracle.js";

let env: Env222;
beforeAll(async () => {
  env = await boot299b();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset304b(env));

const A = digits(EIN_A);
const BOX_B: BoxB[] = ["on_file", "none", "other"];
const WITH_EIN = ["on_file", "other"] as const;
const shows = (ein: BoxB) => (ein === "none" ? null : EIN_A);
const NY = [run("2026-03", st("NY"))];

/** W-3 and Copy D of one person (no stored version: earlier ones may differ). */
const owners = async (p: Named) => [await form(env, w3Url()), await form(env, copyD(p.employeeId))];
/** These and the packet. */
const current = async (p: Named) => [...(await owners(p)), await form(env, packet(p.employeeId))];
/**
 * PAY-317 (contract 4.5): while the W-2 differs from the filing its packet is
 * refused. `prints`: box b "other", so nobody knows the filed EIN, and the
 * latest revision has the amounts of now: it prints.
 */
async function differs(p: Named, ein: string | null, ids: Printed, prints = false) {
  if (prints) {
    expect(await current(p)).toEqual(expCurrent(p, ein, ids));
    return;
  }
  expect(await owners(p)).toEqual(expCurrent(p, ein, ids).slice(0, 2));
  const res = await pdf(env, packet(p.employeeId));
  expect(res.statusCode, "the packet").toBe(409);
  expect(res.json()).toEqual({ error: "w2_not_as_filed" });
}
function expCurrent(p: Named, ein: string | null, ids: Printed, corrected = false) {
  const w2 = w2Pages(p, ein, ids);
  return [plain([w3Page([p], ein, ids)]), plain(w2), packetOf(w2, corrected)];
}
/** Void the employee's run paid in `month`. */
async function voidMonth(p: Named, month: string): Promise<Named> {
  const { rows } = await env.t.pglite.query<{ id: number }>(
    "SELECT id FROM payroll_runs WHERE employee_id = $1 AND status = 'issued' AND pay_date::text LIKE $2",
    [p.employeeId, `${month}-%`],
  );
  expect(rows).toHaveLength(1);
  await voidRun(env, rows[0]?.id as number);
  return { ...p, runs: p.runs.filter((r) => !r.payDate.startsWith(month)) };
}
async function addRuns(p: Named, more: readonly FxRun[]): Promise<Named> {
  await insertRuns(env, p.employeeId, more);
  return { ...p, runs: [...p.runs, ...more] };
}

describe("(a) the EIN on file changes after the year is filed", () => {
  it.each(BOX_B)(
    "box b %s: B, then C, then back to A: the forms keep the EIN as filed and New York stays blank; copies given stand",
    async (ein) => {
      const p = await person(env, "Fil Ed", NY);
      await firstEin(env);
      await fileAnswered(env, [p], { ein, box15: { NY: "blank" } });
      await givePaper(env, p.employeeId);
      const filed = await rowsOf(env, "w2_filed_figures");
      for (const [d, next] of [
        [14, EIN_B],
        [16, EIN_C],
        [18, EIN_A],
      ] as const) {
        await noon(env, d);
        await typo(env, next);
        expect([next, await current(p)]).toEqual([next, expCurrent(p, shows(ein), { NY: null })]);
        expect((await onList(env, p.employeeId)).numbers).toEqual(["warn state_id_released NY"]);
      }
      expect(await rowsOf(env, "w2_filed_figures")).toEqual(filed);
    },
  );

  it("Illinois blank, New York the EIN: after a change New York keeps the EIN as filed", async () => {
    const p = await person(env, "Two States", [...NY, run("2026-05", st("IL"), 7_700)]);
    await firstEin(env);
    await fileAnswered(env, [p], { ein: "on_file", box15: { IL: "blank", NY: "ein" } });
    await noon(env, 14);
    await typo(env, EIN_B);
    expect(await current(p)).toEqual(expCurrent(p, EIN_A, { IL: null, NY: A }));
  });
});

describe("(d) a run is voided and the worksheet corrected", () => {
  it.each(BOX_B)(
    "box b %s: the new revision has the lower amounts and still no New York number; box b as before",
    async (ein) => {
      const before = await person(env, "Fil Ed", [...NY, run("2026-06", st("NY"), 4_321)]);
      await firstEin(env);
      const id = await fileAnswered(env, [before], { ein, box15: { NY: "blank" } });
      const [identity] = await filedEin(env, id);
      const p = await voidMonth(before, "2026-06");
      expect(await onList(env, p.employeeId)).toMatchObject({ blocked: false });
      expect(await recompute(env as never, id)).toBe(w3Hash([p]));
      expect(w3Hash([p])).not.toBe(w3Hash([before]));

      expect(await filedLines(env, id, p.employeeId, 2)).toEqual([["NY", null]]);
      expect(await filedEin(env, id)).toEqual([identity, identity]);
      const [first, second] = await filedDigests(env, id);
      expect(second).toEqual([2, first?.[1], true]);
      expect(await current(p)).toEqual(expCurrent(p, shows(ein), { NY: null }));
      // Correcting again with the same figures writes nothing.
      await recompute(env as never, id);
      expect(await filedDigests(env, id)).toHaveLength(2);
    },
  );

  it.each(BOX_B)(
    "box b %s: New York disappears with its only run and returns with a new one: blank again",
    async (ein) => {
      const start = await person(env, "Fil Ed", [cleanRun(), run("2026-06", st("NY"))]);
      await firstEin(env);
      const id = await fileAnswered(env, [start], { ein, box15: { NY: "blank" } });

      const without = await voidMonth(start, "2026-06");
      expect(await recompute(env as never, id)).toBe(w3Hash([without]));
      expect(await filedLines(env, id, start.employeeId, 2)).toEqual([]);
      expect(await current(without)).toEqual(expCurrent(without, shows(ein), {}));

      const back = await addRuns(without, [run("2026-09", st("NY"), 9_999)]);
      expect(await recompute(env as never, id)).toBe(w3Hash([back]));
      expect(await filedLines(env, id, start.employeeId, 3)).toEqual([["NY", null]]);
      expect(await onList(env, start.employeeId)).toMatchObject({ blocked: false });
      expect(await form(env, w3Url())).toEqual(plain([w3Page([back], shows(ein), { NY: null })]));
      expect(await form(env, copyD(start.employeeId))).toEqual(
        plain(w2Pages(back, shows(ein), { NY: null })),
      );
    },
  );

  it("an employee whose New York line appears only in the correction follows the filing's answer", async () => {
    const ny = await person(env, "New York", NY);
    const tex = await person(env, "Tex As", [cleanRun()]);
    await firstEin(env);
    const id = await fileAnswered(env, [ny, tex], { ein: "on_file", box15: { NY: "blank" } });
    const moved = await addRuns(tex, [run("2026-09", st("NY"), 9_999)]);
    expect(await recompute(env as never, id)).toBe(w3Hash([ny, moved]));
    for (const p of [ny, moved]) {
      expect(await filedLines(env, id, p.employeeId, 2)).toEqual([["NY", null]]);
      expect(await form(env, copyD(p.employeeId))).toEqual(plain(w2Pages(p, EIN_A, { NY: null })));
    }
  });
});

/**
 * Ruling 29: revision 1 only names the states without a number. Tax withheld
 * now: released. None now: a zero-tax line. Never on hold: a filed year takes
 * no number and no release any more, so a hold could not be lifted.
 */
describe("(d) the state tax itself changes after filing", () => {
  const needed = async () => {
    const url = "/api/admin/company/state-ids";
    const res = await env.t.app.inject({ method: "GET", url, headers: env.admin });
    return (res.json() as { needed: { stateCode: string; reason: string }[] }).needed.map((n) => [
      n.stateCode,
      n.reason,
    ]);
  };
  const state = (code: string, numbers: string) => ({
    blocked: false,
    sources: { [code]: null },
    numbers: [`warn ${numbers} ${code}`],
  });
  /** 50.00 withheld and refunded: 0.00 for the year; without the refund run, 50.00. */
  const netZero = (code: string) => [
    run("2026-03", st(code), 5_000),
    run("2026-06", st(code), -5_000),
  ];

  /** Every reader, before and after the worksheet is corrected. */
  async function reads(
    id: number,
    p: Named,
    ein: string | null,
    [code, numbers]: [string, string],
  ) {
    const listed = numbers === "state_id_released" ? [[code, "released"]] : [];
    const check = async () => {
      expect(await onList(env, p.employeeId)).toEqual(state(code, numbers));
      expect(await needed()).toEqual(listed);
    };
    await check();
    await differs(p, ein, { [code]: null });
    expect(await recompute(env as never, id)).toBe(w3Hash([p]));
    expect(await filedLines(env, id, p.employeeId, 2)).toEqual([[code, null]]);
    await check();
    expect(await current(p)).toEqual(expCurrent(p, ein, { [code]: null }));
  }

  it.each(BOX_B)(
    "box b %s: New York nets to zero at filing, then the refund run is voided: released, not on hold, the forms print",
    async (ein) => {
      const start = await person(env, "Net Zero", netZero("NY"));
      await firstEin(env);
      const id = await fileAnswered(env, [start], { ein, box15: { NY: "blank" } });
      expect(await onList(env, start.employeeId)).toEqual(state("NY", "missing_state_id_zero_tax"));
      expect(await needed()).toEqual([]);
      const p = await voidMonth(start, "2026-06");
      expect(w2Pages(p, null, {}).flat().at(-1)).toBe("50.00");
      await reads(id, p, shows(ein), ["NY", "state_id_released"]);
    },
  );

  it.each(["NY", "IL"])(
    "filed by v1.40.0 with box b missing, %s net zero, then the refund run is voided: the hold is gone",
    async (code) => {
      const start = await person(env, "Net Zero", netZero(code));
      await noon(env, 9);
      const id = await file(env, FILED_ON);
      expect(await filedLines(env, id, start.employeeId)).toEqual([[code, null]]);
      expect(await onList(env, start.employeeId)).toEqual(state(code, "missing_state_id_zero_tax"));
      const p = await voidMonth(start, "2026-06");
      // Also while no EIN is on file at all.
      expect(await onList(env, p.employeeId)).toEqual(state(code, "state_id_released"));
      await firstEin(env);
      await reads(id, p, null, [code, "state_id_released"]);
    },
  );

  it.each(BOX_B)(
    "the reverse, box b %s: tax at filing, none once the run is voided: a zero-tax line, not released",
    async (ein) => {
      const start = await person(env, "Tax Gone", [
        run("2026-03", st("NY"), 0),
        run("2026-06", st("NY"), 5_000),
      ]);
      await firstEin(env);
      const id = await fileAnswered(env, [start], { ein, box15: { NY: "blank" } });
      expect(await onList(env, start.employeeId)).toEqual(state("NY", "state_id_released"));
      const p = await voidMonth(start, "2026-06");
      await reads(id, p, shows(ein), ["NY", "missing_state_id_zero_tax"]);
    },
  );
});

describe("(b) v1.40.0 ran in between and wrote a revision 2 without the answer", () => {
  it.each(WITH_EIN)(
    "box b %s: the forms read revision 1; one more correction writes a right revision 3",
    async (ein) => {
      const start = await person(env, "Fil Ed", [...NY, run("2026-06", st("NY"), 4_321)]);
      await firstEin(env);
      const id = await fileAnswered(env, [start], { ein, box15: { NY: "blank" } });
      const p = await voidMonth(start, "2026-06");
      await correctedByOldImage(env, id, [p], ["NY"]);
      expect(await filedLines(env, id, p.employeeId, 2)).toEqual([["NY", "ein_default"]]);

      await differs(p, EIN_A, { NY: null }, ein === "other");
      expect(await worksheetHashes(env, id)).toEqual([w3Hash([p]), w3Hash([p])]);
      await recompute(env as never, id);
      expect(await filedLines(env, id, p.employeeId, 3)).toEqual([["NY", null]]);
      expect((await filedDigests(env, id)).map((r) => r[2])).toEqual([true, true, true]);
      expect(await current(p)).toEqual(expCurrent(p, EIN_A, { NY: null }));
    },
  );
});

describe("(e) years", () => {
  it.each(BOX_B)(
    "2026 filed with box b %s and no New York number; 2027, not filed, uses the EIN on file",
    async (ein) => {
      await federalConfig(env, 2027);
      const p = await person(env, "Fil Ed", [...NY, run("2027-01", st("NY"))]);
      await firstEin(env);
      await fileAnswered(env, [p], { ein, box15: { NY: "blank" } });
      expect(await onList(env, p.employeeId)).toEqual({
        blocked: false,
        sources: { NY: null },
        numbers: ["warn state_id_released NY"],
      });
      expect(await onList(env, p.employeeId, 2027)).toEqual({
        blocked: false,
        sources: { NY: "ein_default" },
        numbers: [],
      });
    },
  );

  it("2027 filed too, with the EIN on file by then: 2026 stays blank and 2027 keeps the EIN", async () => {
    await federalConfig(env, 2027);
    const p = await person(env, "Fil Ed", [...NY, run("2027-01", st("NY"))]);
    await firstEin(env);
    await fileAnswered(env, [p], { ein: "on_file", box15: { NY: "blank" } });
    await setClock(env, "2028-01-20T11:00:00Z");
    const id = await file(env, "2028-01-19", 2027);
    expect(await filedLines(env, id, p.employeeId)).toEqual([["NY", "ein_default"]]);
    const sources = [2026, 2027].map(async (y) => (await onList(env, p.employeeId, y)).sources);
    expect(await Promise.all(sources)).toEqual([{ NY: null }, { NY: "ein_default" }]);
  });

  it("a New York number saved from 2027 on leaves 2026 blank; saved for 2026 it is refused", async () => {
    await federalConfig(env, 2027);
    const p = await person(env, "Fil Ed", [...NY, run("2027-01", st("NY"))]);
    await firstEin(env);
    await fileAnswered(env, [p], { ein: "on_file", box15: { NY: "blank" } });
    const save = (fromTaxYear: number) =>
      env.t.app.inject({
        method: "PUT",
        url: "/api/admin/company/state-ids/NY",
        headers: env.admin,
        payload: { stateId: "004170417", fromTaxYear },
      });
    const refused = await save(2026);
    expect([refused.statusCode, refused.json()]).toEqual([
      409,
      { error: "state_id_year_filed", firstOpenYear: 2027 },
    ]);
    expect((await save(2027)).statusCode).toBe(200);
    expect(await current(p)).toEqual(expCurrent(p, EIN_A, { NY: null }));
    expect((await onList(env, p.employeeId, 2027)).sources).toEqual({ NY: "entered" });
  });

  it.each([
    ["on_file", "none"],
    ["none", "on_file"],
  ] as const)(
    "2025 filed with box b %s and 2026 with box b %s and no New York number: each year prints its own",
    async (y2025, y2026) => {
      const p = await person(env, "Fil Ed", [run("2025-03", st("NY")), ...NY]);
      await firstEin(env);
      // 2025 has no state boxes, so nothing is asked about New York.
      await fileAnswered(env, [p], { ein: y2025, box15: {}, year: 2025 });
      await fileAnswered(env, [p], { ein: y2026, box15: { NY: "blank" } });
      expect(await form(env, copyD(p.employeeId, 2025))).toEqual(
        plain(w2Pages(p, shows(y2025), {}, 2025)),
      );
      expect(await current(p)).toEqual(expCurrent(p, shows(y2026), { NY: null }));
    },
  );
});

describe("(c) the daily job, and (f) the deposits", () => {
  it.each(BOX_B)("box b %s: two daily jobs change no filed row and no form", async (ein) => {
    const p = await person(env, "Fil Ed", NY);
    await firstEin(env);
    await fileAnswered(env, [p], { ein, box15: { NY: "blank" } });
    const filed = [await rowsOf(env, "w2_filed_figures"), await rowsOf(env, "tax_filings")];
    for (let i = 0; i < 2; i += 1) {
      await dailyJob(env);
      expect(await holdMail(env)).toEqual([]);
      expect(await rowsOf(env, "w2_filed_figures")).toEqual(filed[0]);
      expect(await allForms(env, [p])).toEqual(expForms([p], shows(ein), { NY: null }));
    }
    const w3 = (rows: string[]) => rows.filter((r) => r.includes('"w2_w3"'));
    expect(w3(await rowsOf(env, "tax_filings"))).toEqual(w3(filed[1] ?? []));
  });

  it.each(BOX_B)(
    "guard: box b %s: no pending, overdue or deposited row changes, whatever is read or run",
    async (ein) => {
      const runs = [...NY, run("2026-11", st("NY")), run("2026-12", st("NY"))];
      const p = await person(env, "Fil Ed", runs);
      await firstEin(env);
      const sync = () => syncDeposits(env.deps, { today: "2027-01-12" });
      await sync();
      await env.t.pglite.exec(
        `UPDATE tax_deposits SET status = 'deposited', deposited_on = '2026-04-15',
                eftps_confirmation = 'SYNTH' WHERE period_start < '2026-10-01'`,
      );
      const deposits = await rowsOf(env, "tax_deposits");
      const statuses = new Set(deposits.map((d) => (JSON.parse(d) as { status: string }).status));
      expect([...statuses].sort()).toEqual(["deposited", "overdue", "pending"]);
      await fileAnswered(env, [p], { ein, box15: { NY: "blank" } });
      await dailyJob(env);
      await typo(env, EIN_B);
      await sync();
      await env.t.app.inject({ method: "GET", url: w3Url(), headers: env.admin });
      expect(await rowsOf(env, "tax_deposits")).toEqual(deposits);
    },
  );
});
