/**
 * PAY-236 — backfillFiledW2Figures: W-2/W-3s marked filed before this
 * release (acceptance A8). payroll-calc-auditor, fail-first against 96caaf0;
 * the implementer may not edit this file. Synthetic data only.
 *
 * Two readings tested where spec S4 leaves a wrong record possible:
 *  - "exactly one W-2 employee with issued runs in the year": a voided run
 *    WAS issued. When the filed employee's runs were all voided and another
 *    employee was paid since, the filed amounts are not that employee's.
 *  - S1 defines worksheet_hash as the worksheet "these figures add up to":
 *    a stored hash that is not the hash of the stored worksheet proves
 *    nothing, so it is malformed and nothing is reconstructed.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { annualTick } from "../src/payroll/scheduler.js";
import { ROOT } from "./annual-w2-corrected-harness.js";
import {
  boot217,
  CA,
  captureConsole,
  deps,
  type Env,
  frozenRowsText,
  need,
  rehash,
} from "./pay-223-harness.js";
import {
  addEmp,
  addRun,
  expFigures,
  expRows,
  expWorksheet,
  failOn,
  filedModule,
  filedRows,
  filedText,
  type FxEmp,
  insertFiling,
  insertLegacyFiled,
  recompute,
  reset,
  setSsBase,
  sha,
  statementsOf,
  toContractor,
  voidPaid,
  withTxHook,
} from "./pay-236-harness.js";
import { type FxRun, monthly, months } from "./w2-state-oracle.js";

type Counts = { frozen: number; unreconstructable: number; failed: number };
const NONE: Counts = { frozen: 0, unreconstructable: 0, failed: 0 };
const FROZEN: Counts = { ...NONE, frozen: 1 };
const UNREC: Counts = { ...NONE, unreconstructable: 1 };

/** 1,234.35 and 64.10: cents that a float x 100 truncates to one cent less. */
const one = (year: number, month = "06"): FxRun =>
  monthly(`${year}-${month}`, CA, 1234, { grossCents: 123_435, fitCents: 6_410 });

describe("A8 backfillFiledW2Figures", () => {
  let env: Env;
  beforeAll(async () => {
    env = await boot217("2027-01-20T16:00:00Z");
  }, 300_000);
  afterAll(async () => env.close());
  beforeEach(async () => reset(env));

  const backfill = async (): Promise<Counts> =>
    need(await filedModule(), "backfillFiledW2Figures")(deps(env));

  it("one 2025 employee: 'reconstructed' revision 1, exact cents by hand, hash version 1, the row's stored hash; a second run and the daily tick add nothing", async () => {
    const e = await addEmp(env, "Solo", [one(2025)]);
    const f = await insertLegacyFiled(env, [e], 2025);
    const furnished = await frozenRowsText(env);
    expect(await backfill()).toEqual(FROZEN);
    const rows = await filedRows(env);
    expect(rows).toEqual(
      expRows([e], { filingId: f.id, year: 2025, source: "reconstructed", worksheetHash: f.hash }),
    );
    // 1,234.35 x 6.2% = 76.5297 ; x 1.45% = 17.898075
    expect(rows[0]?.figures).toEqual({
      box1Cents: 123_435,
      box2Cents: 6_410,
      box3Cents: 123_435,
      box4Cents: 7_653,
      box5Cents: 123_435,
      box6Cents: 1_790,
      formCount: 1,
      stateLines: [],
      localLines: [],
    });
    const before = await filedText(env);
    expect(await backfill()).toEqual(NONE);
    await annualTick(deps(env));
    expect(await filedText(env)).toBe(before);
    expect(await frozenRowsText(env)).toBe(furnished);
  });

  it("the figures moved since filing (void, late run, wage-base edit): the FILED amounts are reconstructed, box 3 at the 2025 base", async () => {
    const e = await addEmp(
      env,
      "Moved",
      months(2025, 1, 12).map((m) =>
        monthly(m, null, undefined, { grossCents: 1_612_345, fitCents: 198_765 }),
      ),
    );
    const filed = expFigures(e.runs, 2025);
    const f = await insertLegacyFiled(env, [e], 2025);
    await voidPaid(env, e, "2025-03-25");
    await addRun(env, e, {
      ...one(2025, "12"),
      periodStart: "2025-12-31",
      payDate: "2025-12-31",
    });
    await setSsBase(env, 2025, 15_000_000);
    expect(expFigures(e.runs, 2025)).not.toEqual(filed);
    expect(await backfill()).toEqual(FROZEN);
    const [row] = await filedRows(env);
    expect([row?.figures, row?.boxes_hash, row?.worksheet_hash]).toEqual([
      filed,
      rehash(e.id, 2025, 1, filed),
      f.hash,
    ]);
    expect([row?.figures.box3Cents, row?.figures.box4Cents]).toEqual([17_610_000, 1_091_816]);
  });

  it("the stored worksheet is enough: a year without a federal tax_config row is reconstructed", async () => {
    await env.t.pglite.exec(
      "DELETE FROM tax_config WHERE jurisdiction = 'federal' AND tax_year = 2024",
    );
    const e = await addEmp(env, "NoConfig", [one(2024)]);
    // Under any wage base: the 2024 base (SSA: $168,600) is not reached.
    const worksheet = expWorksheet([e], 2024, 16_860_000);
    const id = await insertFiling(env, {
      year: 2024,
      status: "filed",
      worksheet,
      hash: sha(worksheet),
    });
    expect(await backfill()).toEqual(FROZEN);
    expect(await filedRows(env)).toEqual(
      expRows([e], { filingId: id, year: 2024, source: "reconstructed", base: 16_860_000 }),
    );
  });

  it("a contractor paid in the year does not count as a second W-2 employee", async () => {
    const e = await addEmp(env, "Solo", [one(2025)]);
    await toContractor(env, await addEmp(env, "Contractor", [one(2025)]));
    await insertLegacyFiled(env, [e], 2025);
    expect(await backfill()).toEqual(FROZEN);
    expect((await filedRows(env)).map((r) => r.employee_id)).toEqual([e.id]);
  });

  describe("nothing is inserted, counted unreconstructable", () => {
    const solo = () => addEmp(env, "Solo", [one(2025)]);
    const put = (worksheet: unknown, hash: string | null) =>
      insertFiling(env, { year: 2025, status: "filed", worksheet, hash });
    const good = (emps: FxEmp[]) => expWorksheet(emps, 2025);

    const cases: [string, () => Promise<unknown>][] = [
      [
        "two W-2 employees filed",
        async () => insertLegacyFiled(env, [await solo(), await solo()], 2025),
      ],
      [
        "one filed, a second W-2 employee paid in the year since",
        async () => {
          await insertLegacyFiled(env, [await solo()], 2025);
          await solo();
        },
      ],
      [
        "the filed employee's only run voided since",
        async () => {
          const e = await solo();
          await insertLegacyFiled(env, [e], 2025);
          await voidPaid(env, e, "2025-06-25");
        },
      ],
      [
        "the filed employee's run voided and ANOTHER employee paid since (never their figures)",
        async () => {
          const e = await solo();
          await insertLegacyFiled(env, [e], 2025);
          await voidPaid(env, e, "2025-06-25");
          await addEmp(env, "Other", [one(2025, "07")]);
        },
      ],
      [
        "tax year 2026, one employee",
        async () => insertLegacyFiled(env, [await addEmp(env, "Solo", [one(2026)])], 2026),
      ],
      [
        "employeeCount 0 but a W-2 employee has runs",
        async () => {
          await solo();
          await put(good([]), sha(good([])));
        },
      ],
      ["no worksheet", async () => put(null, sha(good([await solo()])))],
      ["no hash", async () => put(good([await solo()]), null)],
      ["a malformed hash", async () => put(good([await solo()]), "not-a-hash")],
      ["a hash of other figures", async () => put(good([await solo()]), "a".repeat(64))],
      ...(["x", "-5.00", "1,234.35", "", null, 1234.35] as const).map(
        (v): [string, () => Promise<unknown>] => [
          `box 1 stored as ${JSON.stringify(v)}`,
          async () => {
            const ws = { ...good([await solo()]), box1Wages: v };
            await put(ws, sha(ws));
          },
        ],
      ),
      [
        "box 6 missing",
        async () => {
          const { box6MedicareTax: _drop, ...ws } = good([await solo()]);
          await put(ws, sha(ws));
        },
      ],
    ];
    it.each(cases)("%s", async (_name, arrange) => {
      await arrange();
      expect(await backfill()).toEqual(UNREC);
      expect(await filedRows(env)).toEqual([]);
    });
  });

  it("not counted: a filed year without a W-2 employee, an unfiled W-2/W-3, filed 940 and 941", async () => {
    const e = await addEmp(env, "Solo", [one(2025)]);
    const ws = expWorksheet([], 2023, 16_020_000);
    await insertFiling(env, { year: 2023, status: "filed", worksheet: ws, hash: sha(ws) });
    const open = expWorksheet([e], 2025);
    await insertFiling(env, { year: 2025, status: "ready", worksheet: open, hash: sha(open) });
    for (const [formType, quarter] of [
      ["940", 0],
      ["941", 2],
    ] as const) {
      await insertFiling(env, {
        year: 2025,
        formType,
        quarter,
        status: "filed",
        worksheet: open,
        hash: sha(open),
      });
    }
    expect(await backfill()).toEqual(NONE);
    expect(await filedRows(env)).toEqual([]);
  });

  it("one filing fails: the other is frozen, counts only in the log; the next run heals it", async () => {
    const e = await addEmp(env, "Solo", [one(2024), one(2025)]);
    for (const year of [2024, 2025]) {
      const ws = expWorksheet([e], year, 16_860_000);
      await insertFiling(env, { year, status: "filed", worksheet: ws, hash: sha(ws) });
    }
    const heal = await failOn(env, "w2_filed_figures", "INSERT", "NEW.tax_year = 2024");
    const con = captureConsole();
    let first: Counts;
    try {
      first = await backfill();
      await annualTick(deps(env));
    } finally {
      con.restore();
      await heal();
    }
    expect(first).toEqual({ frozen: 1, unreconstructable: 0, failed: 1 });
    const rows = await filedRows(env);
    expect(rows.map((r) => r.tax_year)).toEqual([2025]);
    const text = con.lines.join("\n");
    expect({
      hash: /[0-9a-f]{64}/.test(text),
      figures: /box\d|123435|1234\.35|\b7653\b|76\.53/.test(text),
      name: text.includes("Synthetic"),
    }).toEqual({ hash: false, figures: false, name: false });
    expect(await backfill()).toEqual(FROZEN);
    expect((await filedRows(env)).map((r) => r.tax_year).sort()).toEqual([2024, 2025]);
  });

  it("under FILING_CLOSE_LOCK, one transaction per filing", async () => {
    const e = await addEmp(env, "Solo", [one(2024), one(2025)]);
    for (const year of [2024, 2025]) {
      const ws = expWorksheet([e], year, 16_860_000);
      await insertFiling(env, { year, status: "filed", worksheet: ws, hash: sha(ws) });
    }
    const stmts = await statementsOf(env, backfill);
    const kinds = stmts.flatMap((s) =>
      s.includes("w2_w3_filing_state_ids")
        ? ["lock"]
        : /insert into "?w2_filed_figures/i.test(s)
          ? ["insert"]
          : [],
    );
    expect(kinds).toEqual(["lock", "insert", "lock", "insert"]);
  });

  it("re-checked under the lock: figures written while it waited are kept, nothing is added or failed", async () => {
    const e = await addEmp(env, "Solo", [one(2025)]);
    const f = await insertLegacyFiled(env, [e], 2025);
    const [r] = expRows([e], { filingId: f.id, year: 2025, source: "corrected" });
    let wrote = 0;
    const out = await withTxHook(
      env,
      async ({ n, run }) => {
        if (n !== 0) return;
        wrote += 1;
        await run(
          `INSERT INTO w2_filed_figures (filing_id, revision, employee_id, tax_year, hash_version,
             boxes_hash, figures, worksheet_hash, source)
           VALUES ($1, 1, $2, 2025, 1, $3, $4::jsonb, $5, 'corrected')`,
          [f.id, e.id, r!.boxes_hash, JSON.stringify(r!.figures), f.hash],
        );
      },
      backfill,
    );
    expect([wrote, out]).toEqual([1, NONE]);
    expect(await filedRows(env)).toEqual([r]);
  });

  it("a recompute after the reconstruction: nothing when nothing changed, revision 2 'corrected' after a void", async () => {
    const e = await addEmp(env, "Solo", [one(2025), one(2025, "07")]);
    const f = await insertLegacyFiled(env, [e], 2025);
    expect(await backfill()).toEqual(FROZEN);
    const first = expRows([e], { filingId: f.id, year: 2025, source: "reconstructed" });
    await recompute(env, f.id);
    expect(await filedRows(env)).toEqual(first);
    await voidPaid(env, e, "2025-07-25");
    await recompute(env, f.id);
    expect(await backfill()).toEqual(NONE);
    expect(await filedRows(env)).toEqual([
      ...first,
      ...expRows([e], { filingId: f.id, year: 2025, revision: 2, source: "corrected" }),
    ]);
  });

  it("wiring: annualTick reconstructs", async () => {
    const e = await addEmp(env, "Solo", [one(2025)]);
    await insertLegacyFiled(env, [e], 2025);
    await annualTick(deps(env));
    expect((await filedRows(env)).map((r) => [r.employee_id, r.source])).toEqual([
      [e.id, "reconstructed"],
    ]);
  });

  it("wiring: src/index.ts calls it at boot, after sweepW2FurnishedFigures, inside a try", () => {
    const src = readFileSync(resolve(ROOT, "apps/server/src/index.ts"), "utf8");
    const sweep = src.indexOf("sweepW2FurnishedFigures({");
    const at = src.indexOf("backfillFiledW2Figures({");
    const between = src.slice(sweep, at);
    expect({ sweep: sweep > 0, after: at > sweep, ownTry: /\btry\s*\{/.test(between) }).toEqual({
      sweep: true,
      after: true,
      ownTry: true,
    });
  });
});
