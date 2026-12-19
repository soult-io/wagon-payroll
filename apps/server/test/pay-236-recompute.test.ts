/**
 * PAY-236 — recomputing a filed W-2/W-3 appends a revision (acceptance A7).
 * payroll-calc-auditor, fail-first against 96caaf0; the implementer may not
 * edit this file. Synthetic data only; oracle in pay-236-harness.ts.
 *
 * Scenario classes: (a) wage-base edit after filing; (b) a filing without
 * figures, filed by the previous release; (c) re-run and concurrent run;
 * (d) void, late run, figures that return to an earlier version; (g) CA.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { encryptField } from "../src/crypto/field-encryption.js";
import { boot217, CA, type Env, type Ids } from "./pay-223-harness.js";
import {
  addEmp,
  addRun,
  auditCount,
  commitRecompute,
  enterId,
  errorCode,
  expRows,
  expWorksheet,
  failOn,
  filedRows,
  filedText,
  fileYear,
  filingRow,
  type FxEmp,
  insertLegacyFiled,
  onFileAgrees,
  previewHash,
  recompute,
  reset,
  setSsBase,
  sha,
  SS_BASE,
  statementsOf,
  storeCt,
  voidPaid,
  withTxHook,
} from "./pay-236-harness.js";
import { type FxRun, monthly, months } from "./w2-state-oracle.js";

const runs = (n: number, grossCents: number): FxRun[] =>
  months(2026, 1, n).map((m) => monthly(m, CA, 1234, { grossCents, fitCents: 30_007 }));
const extra = (grossCents: number): FxRun => ({
  ...monthly("2026-12", CA, 777, { grossCents, fitCents: 9_99, payDate: "2026-12-30" }),
  periodStart: "2026-12-30",
  periodEnd: "2026-12-30",
});

describe("A7 recomputeFiledWorksheet, form w2_w3", () => {
  let env: Env;
  let a: FxEmp;
  let b: FxEmp;
  let id = 0;
  let ids: Ids;

  beforeAll(async () => {
    env = await boot217("2027-01-20T16:00:00Z");
  }, 300_000);
  afterAll(async () => env.close());

  beforeEach(async () => {
    await reset(env);
    ids = { CA: { source: "entered", ct: await enterId(env, "CA", "77665544") } };
    a = await addEmp(env, "First", runs(3, 321_045));
    b = await addEmp(env, "Second", runs(2, 9_500_011)); // 190,000.22: over the wage base
    id = await fileYear(env, 2026);
  });

  const rev = (n: number, emps: FxEmp[], o: { base?: number; ids?: Ids } = {}) =>
    expRows(emps, {
      filingId: id,
      year: 2026,
      ids: o.ids ?? ids,
      revision: n,
      source: n === 1 ? "filed" : "corrected",
      ...(o.base ? { base: o.base } : {}),
    });

  it("a void: revision 2 'corrected' for EVERY employee with the new worksheet hash; revision 1 byte-identical", async () => {
    const one = rev(1, [a, b]);
    const before = await filedText(env);
    await voidPaid(env, a, "2026-02-25");
    const hash = await recompute(env, id);
    expect(hash).toBe(sha(expWorksheet([a, b], 2026)));
    expect(await filedRows(env, id)).toEqual([...one, ...rev(2, [a, b])]);
    expect(await filedText(env, "revision = 1")).toBe(before);
    expect(await onFileAgrees(env, id)).toBe(true);
  });

  it("a wage-base edit: revision 2 carries the new box 3", async () => {
    const one = rev(1, [a, b]);
    await setSsBase(env, 2026, 18_600_000);
    await recompute(env, id);
    expect(await filedRows(env, id)).toEqual([...one, ...rev(2, [a, b], { base: 18_600_000 })]);
  });

  it("nothing changed: no new row (twice), and after a correction too", async () => {
    await recompute(env, id);
    await recompute(env, id);
    expect(await filedRows(env, id)).toEqual(rev(1, [a, b]));
    await voidPaid(env, a, "2026-02-25");
    await recompute(env, id);
    await recompute(env, id);
    expect((await filedRows(env, id)).map((r) => r.revision)).toEqual([1, 1, 2, 2]);
  });

  it("two employees change by opposite amounts (same W-3 hash): revision 2 is still appended", async () => {
    // Swap one identical run between two employees with the same entry amounts.
    const c = await addEmp(env, "Third", [...runs(1, 100_003), extra(200_001)]);
    const d = await addEmp(env, "Fourth", runs(1, 100_003));
    await recompute(env, id);
    const hash2 = (await filingRow(env, id)).worksheetHash;
    const two = rev(2, [a, b, c, d]);
    await voidPaid(env, c, "2026-12-30");
    await addRun(env, d, extra(200_001));
    await recompute(env, id);
    expect((await filingRow(env, id)).worksheetHash).toBe(hash2);
    expect((await filedRows(env, id)).filter((r) => r.revision > 1)).toEqual([
      ...two,
      ...rev(3, [a, b, c, d]),
    ]);
  });

  it("figures return to the filed ones: revision 3 equals revision 1 and is appended", async () => {
    await addRun(env, a, extra(200_001));
    await recompute(env, id);
    await voidPaid(env, a, "2026-12-30");
    await recompute(env, id);
    const rows = await filedRows(env, id);
    expect(rows.filter((r) => r.revision === 3)).toEqual(rev(3, [a, b]));
    expect(rows).toHaveLength(6);
  });

  it("only the box 15 ID changed (same W-3 hash): revision 2 carries the new ciphertext, revision 1 the old", async () => {
    const one = rev(1, [a, b]);
    const ct2 = encryptField("77665599", env.t.config.encryptionKey);
    await storeCt(env, "CA", ct2);
    await recompute(env, id);
    expect(await filedRows(env, id)).toEqual([
      ...one,
      ...rev(2, [a, b], { ids: { CA: { source: "entered", ct: ct2 } } }),
    ]);
  });

  it("an employee leaves the year (every run voided), another joins: revision 2 holds the recompute's employees only", async () => {
    for (const d of ["2026-01-25", "2026-02-25", "2026-03-25"]) await voidPaid(env, a, d);
    await recompute(env, id);
    const c = await addEmp(env, "Joins", runs(1, 187_530));
    await recompute(env, id);
    const rows = await filedRows(env, id);
    expect(rows.filter((r) => r.revision === 2)).toEqual(rev(2, [b]));
    expect(rows.filter((r) => r.revision === 3)).toEqual(rev(3, [b, c]));
  });

  it("a filing without figures (previous release, two employees, nothing changed): revision 1, 'corrected'", async () => {
    await env.t.pglite.exec("TRUNCATE tax_filings RESTART IDENTITY CASCADE");
    id = (await insertLegacyFiled(env, [a, b], 2026)).id;
    await recompute(env, id);
    expect(await filedRows(env, id)).toEqual(
      expRows([a, b], { filingId: id, year: 2026, ids, source: "corrected" }),
    );
  });

  it("a 2025 filing without figures: revision 1 in hash version 1", async () => {
    const c = await addEmp(env, "Prior", [
      monthly("2025-06", CA, 1234, { grossCents: 321_045, fitCents: 28_801 }),
    ]);
    const f = (await insertLegacyFiled(env, [c], 2025)).id;
    await recompute(env, f);
    expect(await filedRows(env, f)).toEqual(
      expRows([c], { filingId: f, year: 2025, source: "corrected" }),
    );
  });

  it("the preview is stale: 409 worksheet_changed and no new row", async () => {
    const before = await filedText(env);
    const seen = await previewHash(env, id);
    await voidPaid(env, a, "2026-02-25");
    const res = await commitRecompute(env, id, seen);
    expect([res.statusCode, errorCode(res)]).toEqual([409, "worksheet_changed"]);
    expect(await filedText(env)).toBe(before);
  });

  it("the insert fails: worksheet, audit and figures all stay as they were", async () => {
    const before = await filedText(env);
    const filing = await filingRow(env, id);
    await voidPaid(env, a, "2026-02-25");
    const seen = await previewHash(env, id);
    const heal = await failOn(env, "w2_filed_figures", "INSERT", `NEW.employee_id = ${b.id}`);
    const res = await commitRecompute(env, id, seen).finally(heal);
    expect(res.statusCode).not.toBe(200);
    expect(await filingRow(env, id)).toEqual(filing);
    expect(await auditCount(env, "tax_filing.correct_worksheet", id)).toBe(0);
    expect(await filedText(env)).toBe(before);
  });

  it("two recomputes at once: one revision 2", async () => {
    await voidPaid(env, a, "2026-02-25");
    const seen = await previewHash(env, id);
    const res = await Promise.all([commitRecompute(env, id, seen), commitRecompute(env, id, seen)]);
    expect(res.map((r) => r.statusCode)).toEqual([200, 200]);
    expect((await filedRows(env, id)).map((r) => r.revision)).toEqual([1, 1, 2, 2]);
  });

  it("one read: a wage-base and state-ID change committed before ANY statement leaves a consistent record or a 409 with nothing changed", async () => {
    const ct = ids.CA!.ct!;
    const ct2 = encryptField("77665599", env.t.config.encryptionKey);
    await voidPaid(env, a, "2026-02-25");
    const original = await filingRow(env, id);
    const restore = async () => {
      await setSsBase(env, 2026, SS_BASE[2026]!);
      await storeCt(env, "CA", ct);
      await env.t.pglite.exec(`ALTER TABLE w2_filed_figures DISABLE TRIGGER USER;
        DELETE FROM w2_filed_figures WHERE revision > 1;
        ALTER TABLE w2_filed_figures ENABLE TRIGGER USER;`);
      await env.t.pglite.query(
        "UPDATE tax_filings SET worksheet = $1::jsonb, worksheet_hash = $2 WHERE id = $3",
        [JSON.stringify(original.worksheet), original.worksheetHash, id],
      );
    };
    const seen = await previewHash(env, id);
    const total = (await statementsOf(env, () => commitRecompute(env, id, seen))).length;
    const bad: unknown[] = [];
    const outcomes = new Set<number>();
    for (let at = 1; at < total; at += 1) {
      await restore();
      const res = await withTxHook(
        env,
        async ({ n, run }) => {
          if (n !== at) return;
          await run(
            "UPDATE tax_config SET social_security_wage_cap = 186000 WHERE tax_year = 2026",
          );
          await run("UPDATE company_state_ids SET state_id = $1", [ct2]);
        },
        () => commitRecompute(env, id, seen),
      );
      outcomes.add(res.statusCode);
      const revs = new Set((await filedRows(env, id)).map((r) => r.revision)).size;
      const same = (await filingRow(env, id)).worksheetHash === original.worksheetHash;
      const ok =
        res.statusCode === 200
          ? revs === 2 && (await onFileAgrees(env, id))
          : res.statusCode === 409 && revs === 1 && same;
      if (!ok) bad.push({ at, status: res.statusCode, revs });
    }
    expect(bad).toEqual([]);
    expect([...outcomes].sort()).toEqual([200, 409]);
  }, 300_000);
});
