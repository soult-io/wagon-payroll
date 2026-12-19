/**
 * PAY-236 — marking a W-2/W-3 filed freezes every W-2 of the year
 * (acceptance A1-A6, A10). payroll-calc-auditor, fail-first against 96caaf0;
 * the implementer may not edit this file. Synthetic data only. Sources,
 * oracle and fault hooks: pay-236-harness.ts.
 *
 * Scenario classes (GUARDRAILS): (a) wage-base setting edited between opening
 * the page and filing, and after filing; work state changed mid-year; (d)
 * void and late run after filing; (e) wage base, Additional Medicare, pay
 * date across the year end; (g) three states, NY all-wages, TX, no state.
 * (f) deposit status does not enter a W-2 or W-3 figure: not applicable.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { syncFilings } from "../src/filings/service.js";
import { annualTick } from "../src/payroll/scheduler.js";
import {
  boot217,
  boot223,
  CA,
  call,
  captureConsole,
  deps,
  type Env,
  frozenRowsText,
  type Ids,
  insertFrozen,
  insertRawFurnishing,
  lateRun,
  multiRuns,
  rehash,
} from "./pay-223-harness.js";
import {
  addEmp,
  addRun,
  auditCount,
  boxTotals,
  enterId,
  errorCode,
  expFigures,
  expRows,
  expWorksheet,
  failOn,
  filedRows,
  filedText,
  fileYear,
  filingRow,
  type FxEmp,
  insertFiling,
  onFileAgrees,
  openFiling,
  paid,
  postFiled,
  reset,
  setSsBase,
  sha,
  SS_BASE,
  statementsOf,
  storeCt,
  toContractor,
  voidPaid,
  withTxHook,
} from "./pay-236-harness.js";
import { encryptField } from "../src/crypto/field-encryption.js";
import { type FxRun, money, monthly, months, st } from "./w2-state-oracle.js";

const NOW = "2027-01-20T16:00:00Z";
const TX = st("TX", "none");
const NY = st("NY");

const ca = (year: number): FxRun[] => months(year, 1, 12).map((m) => monthly(m, CA, 1234));
/** 12 x $17,654.37: crosses the 2026 wage base in run 11 and $200,000 in run 12. */
const high2026 = (): FxRun[] =>
  months(2026, 1, 12).map((m) =>
    monthly(m, TX, undefined, { grossCents: 1_765_437, fitCents: 234_567 }),
  );
/** 12 x $16,123.45: crosses the 2025 wage base in run 11. */
const high2025 = (): FxRun[] =>
  months(2025, 1, 12).map((m) =>
    monthly(m, TX, undefined, { grossCents: 1_612_345, fitCents: 198_765 }),
  );
const moveNy = (): FxRun[] => [
  ...months(2026, 1, 6).map((m) => monthly(m, TX, undefined, { grossCents: 400_011 })),
  ...months(2026, 7, 12).map((m) => monthly(m, NY, 20_003, { grossCents: 400_011 })),
];
/** November paid on Dec 31, 2025; December 2025 paid on Jan 2, 2026. */
const edgeRuns = (): FxRun[] => [
  monthly("2025-11", null, undefined, {
    grossCents: 321_045,
    fitCents: 28_801,
    payDate: "2025-12-31",
  }),
  monthly("2025-12", null, undefined, {
    grossCents: 187_530,
    fitCents: 6_103,
    payDate: "2026-01-02",
  }),
];

describe("A1-A4, A10: 2026 and 2025 filed with different employees", () => {
  let env: Env;
  let ids: Ids;
  const e: Record<string, FxEmp> = {};
  let in2026: FxEmp[] = [];
  let in2025: FxEmp[] = [];
  let f2026 = 0;
  let f2025 = 0;
  let furnishedBefore = "";
  let furnishedAfter = "";

  beforeAll(async () => {
    env = await boot217(NOW);
    ids = {
      CA: { source: "entered", ct: await enterId(env, "CA", "77665544") },
      IL: { source: "ein_default" },
      NY: { source: "ein_default" },
      NC: { source: null },
    };
    e.never = await addEmp(env, "Never", ca(2026));
    e.multi = await addEmp(env, "Multi", multiRuns());
    e.high = await addEmp(env, "High", high2026());
    e.ny = await addEmp(env, "Mover", moveNy());
    e.edge = await addEmp(env, "Edge", edgeRuns());
    e.high25 = await addEmp(env, "HighPrior", high2025());
    e.ca25 = await addEmp(env, "StatePrior", ca(2025));
    const contractor = await addEmp(env, "Contractor", edgeRuns());
    await toContractor(env, contractor);
    // "differs": furnished A, then one more run, so the filed figures are B.
    e.differs = await addEmp(env, "Differs", ca(2026));
    const a = expFigures(e.differs.runs, 2026, ids);
    const aHash = rehash(e.differs.id, 2026, 2, a);
    const ctCa = { CA: ids.CA!.ct! };
    await insertRawFurnishing(env, { employeeId: e.differs.id, taxYear: 2026, hash: aHash });
    await insertFrozen(env, {
      employeeId: e.differs.id,
      taxYear: 2026,
      version: 2,
      hash: aHash,
      figures: a,
      box15: ctCa,
    });
    await addRun(env, e.differs, lateRun());
    // "same": the furnished key equals the filed key.
    e.same = await addEmp(env, "Same", ca(2026));
    const s = expFigures(e.same.runs, 2026, ids);
    const sHash = rehash(e.same.id, 2026, 2, s);
    await insertRawFurnishing(env, { employeeId: e.same.id, taxYear: 2026, hash: sHash });
    await insertFrozen(env, {
      employeeId: e.same.id,
      taxYear: 2026,
      version: 2,
      hash: sHash,
      figures: s,
      box15: ctCa,
    });
    in2026 = [e.never, e.multi, e.high, e.ny, e.edge, e.differs, e.same];
    in2025 = [e.edge, e.high25, e.ca25];
    furnishedBefore = await frozenRowsText(env);
    f2026 = await fileYear(env, 2026);
    f2025 = await fileYear(env, 2025);
    furnishedAfter = await frozenRowsText(env);
  }, 300_000);
  afterAll(async () => env.close());

  it("guard (passes before the change): the stored W-3 of each year equals the auditor's worksheet", async () => {
    const a = await filingRow(env, f2026);
    const b = await filingRow(env, f2025);
    expect([a.status, a.worksheet, a.worksheetHash]).toEqual([
      "filed",
      expWorksheet(in2026, 2026),
      sha(expWorksheet(in2026, 2026)),
    ]);
    expect([b.status, b.worksheet, b.worksheetHash]).toEqual([
      "filed",
      expWorksheet(in2025, 2025),
      sha(expWorksheet(in2025, 2025)),
    ]);
  });

  it("2026: one 'filed' revision 1 row per W-2 employee, every column equal to the auditor's W-2 (never furnished, furnished with other figures, furnished with the same hash); none for the contractor", async () => {
    expect(await filedRows(env, f2026)).toEqual(
      expRows(in2026, { filingId: f2026, year: 2026, ids }),
    );
  });

  it("2025: hash version 1, boxes 1-6, formCount 1, no state line even with CA runs, no box 15", async () => {
    const rows = await filedRows(env, f2025);
    expect(rows).toEqual(expRows(in2025, { filingId: f2025, year: 2025 }));
    expect(rows.map((r) => [r.hash_version, r.figures.formCount, r.figures.stateLines])).toEqual(
      rows.map(() => [1, 1, []]),
    );
  });

  it("the frozen rows add up to the filed W-3: boxes 1-6, box c, boxes 16-17", async () => {
    for (const [id, year] of [
      [f2026, 2026],
      [f2025, 2025],
    ] as const) {
      const ws = (await filingRow(env, id)).worksheet as Record<string, unknown>;
      const rows = await filedRows(env, id);
      expect(rows.length).toBe(ws.employeeCount);
      expect(ws).toMatchObject(boxTotals(rows.map((r) => r.figures)));
      if (year < 2026) continue;
      const lines = rows.flatMap((r) => r.figures.stateLines);
      expect({
        forms: rows.reduce((s, r) => s + r.figures.formCount, 0),
        b16: money(lines.reduce((s, l) => s + (l.box16Cents ?? 0), 0)),
        b17: money(lines.reduce((s, l) => s + (l.box17Cents ?? 0), 0)),
      }).toEqual({ forms: ws.w2FormCount, b16: ws.box16StateWages, b17: ws.box17StateTax });
    }
  });

  it("A10 wage base, hand figures: 2026 box 3 = 184,500.00, box 4 = 11,438.99, box 5 = 211,852.44, box 6 = 3,178.55; 2025 box 3 = 176,100.00, box 4 = 10,918.16, box 5 = 193,481.40, box 6 = 2,805.48", async () => {
    // 2026: 10 x 1,094.57 + 493.29 (on 7,956.30) ; 12 x 255.99 + 106.67 (0.9% of 11,852.44).
    // 2025: 10 x 999.65 + 921.66 (on 14,865.50) ; 12 x 233.79.
    const of = async (id: number, emp: number) =>
      (await filedRows(env, id)).find((r) => r.employee_id === emp)?.figures;
    expect(await of(f2026, e.high!.id)).toMatchObject({
      box1Cents: 21_185_244,
      box2Cents: 2_814_804,
      box3Cents: 18_450_000,
      box4Cents: 1_143_899,
      box5Cents: 21_185_244,
      box6Cents: 317_855,
      stateLines: [],
    });
    expect(await of(f2025, e.high25!.id)).toMatchObject({
      box1Cents: 19_348_140,
      box3Cents: 17_610_000,
      box4Cents: 1_091_816,
      box5Cents: 19_348_140,
      box6Cents: 280_548,
    });
  });

  it("year end: pay dated Dec 31, 2025 is in the 2025 row, pay dated Jan 2, 2026 in the 2026 row", async () => {
    const of = async (id: number) =>
      (await filedRows(env, id)).find((r) => r.employee_id === e.edge!.id)?.figures.box1Cents;
    expect([await of(f2025), await of(f2026)]).toEqual([321_045, 187_530]);
  });

  it("three states: formCount 2, CA entered (digest, ciphertext), IL EIN default, NC none; NY reports all wages", async () => {
    const rows = await filedRows(env, f2026);
    const multi = rows.find((r) => r.employee_id === e.multi!.id);
    expect({
      forms: multi?.figures.formCount,
      lines: multi?.figures.stateLines.map((l) => [l.state, l.form, l.row, l.stateIdSource]),
      box15: multi?.box15_ciphertexts,
      ny: rows
        .find((r) => r.employee_id === e.ny!.id)
        ?.figures.stateLines.map((l) => [l.state, l.box16Cents, l.box17Cents]),
    }).toEqual({
      forms: 2,
      lines: [
        ["CA", 1, 1, "entered"],
        ["IL", 1, 2, "ein_default"],
        ["NC", 2, 1, null],
      ],
      box15: { CA: ids.CA!.ct },
      ny: [["NY", 4_800_132, 120_018]],
    });
  });

  it("A4: filing writes nothing to w2_furnished_figures", async () => {
    expect(await filedRows(env, f2026)).toHaveLength(7);
    expect(furnishedAfter).toBe(furnishedBefore);
  });

  it("no API body carries a figures hash, a ciphertext or the table (detail, list, W-2 list, export)", async () => {
    const rows = await filedRows(env);
    expect(rows.length).toBe(10);
    const bodies: string[] = [];
    for (const url of [
      `/api/admin/tax-filings/${f2026}`,
      "/api/admin/tax-filings",
      "/api/admin/annual-forms/w2?year=2026",
    ]) {
      const res = await call(env, "GET", url, env.admin);
      expect(res.statusCode).toBe(200);
      bodies.push(res.body);
    }
    const text = bodies.join("\n");
    expect({
      hash: rows.some((r) => text.includes(r.boxes_hash)),
      ct: text.includes("enc:v1"),
      name: /filed_?figures/i.test(text),
    }).toEqual({ hash: false, ct: false, name: false });
  });

  // Last in this block: it changes the live figures.
  it("A2: a wage-base edit, a void, a late run, a new state ID and the daily tick change the live W-2s; the frozen rows do not change", async () => {
    const before = await filedText(env);
    const live = async () =>
      (await call(env, "GET", "/api/admin/annual-forms/w2?year=2026", env.admin)).body;
    const liveBefore = await live();
    await setSsBase(env, 2026, 19_000_000);
    await voidPaid(env, e.never!, "2026-03-25");
    await addRun(env, e.same!, lateRun());
    await storeCt(env, "CA", encryptField("77665599", env.t.config.encryptionKey));
    const liveAfter = await live();
    await annualTick(deps(env));
    expect(liveAfter).not.toBe(liveBefore);
    expect(JSON.parse(before)).toHaveLength(10);
    expect(await filedText(env)).toBe(before);
  });
});

describe("A5, A6: refusals, failures, concurrency", () => {
  let env: Env;
  const logs: string[] = [];
  let a: FxEmp;
  let b: FxEmp;
  let id = 0;
  let ids: Ids;

  beforeAll(async () => {
    env = await boot223(NOW, { logs });
  }, 300_000);
  afterAll(async () => env.close());

  beforeEach(async () => {
    await reset(env);
    ids = { CA: { source: "entered", ct: await enterId(env, "CA", "77665544") } };
    a = await addEmp(env, "First", ca(2026).slice(0, 2));
    b = await addEmp(env, "Second", high2026());
    id = await insertFiling(env, { year: 2026 });
  });

  const notFiled = async () => ({
    status: (await filingRow(env, id)).status,
    rows: (await filedRows(env)).length,
    audits: await auditCount(env, "tax_filing.file", id),
  });
  const NOTHING = { status: "ready", rows: 0, audits: 0 };

  it("the setting changes while the page is open: 409 and no rows; filing the refreshed page freezes the new wage base", async () => {
    const seen = await openFiling(env, id);
    await setSsBase(env, 2026, 19_000_000);
    const res = await postFiled(env, id, seen);
    expect([res.statusCode, errorCode(res)]).toEqual([409, "worksheet_changed"]);
    expect(await notFiled()).toEqual(NOTHING);
    const again = await postFiled(env, id, await openFiling(env, id));
    expect(again.statusCode, again.body).toBe(200);
    const rows = await filedRows(env, id);
    expect(rows).toEqual(expRows([a, b], { filingId: id, year: 2026, ids, base: 19_000_000 }));
    expect(rows[1]?.figures.box3Cents).toBe(19_000_000);
  });

  it("a blocked W-2 (CA tax withheld, no state ID): 409 w2_not_ready, not filed, no rows", async () => {
    const seen = await openFiling(env, id);
    await env.t.pglite.exec("DELETE FROM company_state_ids");
    const res = await postFiled(env, id, seen);
    expect([res.statusCode, errorCode(res)]).toEqual([409, "w2_not_ready"]);
    expect(await notFiled()).toEqual(NOTHING);
  });

  it("the insert fails for the second employee: nothing is recorded, no figure or hash in the log or the answer; the retry files with both rows", async () => {
    const seen = await openFiling(env, id);
    const heal = await failOn(env, "w2_filed_figures", "INSERT", `NEW.employee_id = ${b.id}`);
    const from = logs.length;
    const con = captureConsole();
    let res: Awaited<ReturnType<typeof postFiled>>;
    try {
      res = await postFiled(env, id, seen);
    } finally {
      con.restore();
      await heal();
    }
    expect(res.statusCode).not.toBe(200);
    expect(await notFiled()).toEqual(NOTHING);
    const text = [...logs.slice(from), ...con.lines, res.body].join("\n");
    const exp = expRows([a, b], { filingId: id, year: 2026, ids });
    expect({
      hash: exp.some((r) => text.includes(r.boxes_hash)),
      ct: text.includes("enc:v1"),
      figures: /box\dCents|21185244|18450000|1143899/.test(text),
    }).toEqual({ hash: false, ct: false, figures: false });
    const retry = await postFiled(env, id, seen);
    expect(retry.statusCode, retry.body).toBe(200);
    expect(await filedRows(env, id)).toEqual(exp);
  });

  it.each([
    ["the status update", "tax_filings", "UPDATE", "NEW.status = 'filed'"],
    ["the audit insert", "audit_events", "INSERT", "NEW.action = 'tax_filing.file'"],
  ] as const)("%s fails: no figures without a filed W-3", async (_n, table, event, when) => {
    const seen = await openFiling(env, id);
    const heal = await failOn(env, table, event, when);
    const res = await postFiled(env, id, seen).finally(heal);
    expect(res.statusCode).not.toBe(200);
    expect(await notFiled()).toEqual(NOTHING);
  });

  it("one transaction: close lock, then the figures, then the filed status", async () => {
    const seen = await openFiling(env, id);
    const stmts = await statementsOf(env, () => postFiled(env, id, seen));
    const insert = stmts.findIndex((s) => /insert into "?w2_filed_figures/i.test(s));
    const update = stmts.findIndex((s) => /update "?tax_filings"? set "?status/i.test(s));
    expect({ insert: insert > 0, updateAfter: update > insert }).toEqual({
      insert: true,
      updateAfter: true,
    });
  });

  it("one read: a wage-base and state-ID change committed before ANY statement of the filing leaves a consistent record or a 409 with nothing recorded", async () => {
    const ct = ids.CA!.ct!;
    const ct2 = encryptField("77665599", env.t.config.encryptionKey);
    const seen = await openFiling(env, id);
    const total = (await statementsOf(env, () => postFiled(env, id, seen))).length;
    const bad: unknown[] = [];
    const seenOutcomes = new Set<number>();
    for (let at = 1; at < total; at += 1) {
      await setSsBase(env, 2026, SS_BASE[2026]!);
      await storeCt(env, "CA", ct);
      await env.t.pglite.exec(
        "TRUNCATE w2_filed_figures; UPDATE tax_filings SET status = 'ready', filed_on = NULL",
      );
      const hash = await openFiling(env, id);
      const res = await withTxHook(
        env,
        async ({ n, run }) => {
          if (n !== at) return;
          await run(
            "UPDATE tax_config SET social_security_wage_cap = 190000 WHERE tax_year = 2026",
          );
          await run("UPDATE company_state_ids SET state_id = $1", [ct2]);
        },
        () => postFiled(env, id, hash),
      );
      seenOutcomes.add(res.statusCode);
      const filed = (await filingRow(env, id)).status === "filed";
      const ok =
        res.statusCode === 200
          ? filed && (await onFileAgrees(env, id))
          : res.statusCode === 409 && !filed && (await filedRows(env)).length === 0;
      if (!ok) bad.push({ at, status: res.statusCode, filed });
    }
    expect(bad).toEqual([]);
    expect([...seenOutcomes].sort()).toEqual([200, 409]);
  }, 300_000);

  it("the stored state ID no longer matches the figures' digest: worksheet_changed (existing message), nothing recorded", async () => {
    const ct = ids.CA!.ct!;
    const seen = await openFiling(env, id);
    const isRead = (s: string) => /^select/i.test(s) && s.includes('from "company_state_ids"');
    const reads = (await statementsOf(env, () => postFiled(env, id, seen))).filter(isRead).length;
    await storeCt(env, "CA", ct);
    await env.t.pglite.exec(
      "TRUNCATE w2_filed_figures; DELETE FROM audit_events WHERE action = 'tax_filing.file'; UPDATE tax_filings SET status = 'ready', filed_on = NULL",
    );
    const ct2 = encryptField("77665599", env.t.config.encryptionKey);
    let k = 0;
    const res = await withTxHook(
      env,
      async ({ text, run }) => {
        if (!isRead(text)) return;
        k += 1;
        if (k === reads) await run("UPDATE company_state_ids SET state_id = $1", [ct2]);
      },
      () => postFiled(env, id, seen),
    );
    expect([res.statusCode, errorCode(res)]).toEqual([409, "worksheet_changed"]);
    expect(res.body).toContain("Not recorded yet.");
    expect(await notFiled()).toEqual(NOTHING);
  });

  it("A6: two mark-filed calls at once: one 200, one 409, one set of rows", async () => {
    const seen = await openFiling(env, id);
    const res = await Promise.all([postFiled(env, id, seen), postFiled(env, id, seen)]);
    expect(res.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect(await filedRows(env)).toEqual(expRows([a, b], { filingId: id, year: 2026, ids }));
    expect(await auditCount(env, "tax_filing.file", id)).toBe(1);
  });

  it("a year whose only worker is a contractor: filed, no row", async () => {
    const c = await addEmp(env, "Contractor", ca(2025));
    await toContractor(env, c);
    const f = await fileYear(env, 2025);
    expect((await filingRow(env, f)).status).toBe("filed");
    expect(await filedRows(env)).toEqual([]);
  });

  it("Forms 940 and 941 marked filed and recomputed: no row", async () => {
    await env.t.pglite.exec("TRUNCATE tax_filings RESTART IDENTITY CASCADE");
    await syncFilings(deps(env), { today: "2027-01-20" });
    const done: string[] = [];
    for (const [form, q] of [
      ["941", 1],
      ["940", 0],
    ] as const) {
      const r = await env.t.pglite.query<{ id: number }>(
        "SELECT id FROM tax_filings WHERE form_type = $1 AND year = 2026 AND quarter = $2",
        [form, q],
      );
      const fid = r.rows[0]?.id ?? (await insertFiling(env, { year: 2026, formType: form }));
      const res = await postFiled(env, fid, await openFiling(env, fid));
      expect(res.statusCode, res.body).toBe(200);
      const pre = await call(env, "GET", `/api/admin/tax-filings/${fid}/recompute`, env.admin);
      const back = await call(env, "POST", `/api/admin/tax-filings/${fid}/recompute`, env.admin, {
        reason: "synthetic",
        expectedWorksheetHash: (pre.json() as { afterHash: string }).afterHash,
      });
      expect(back.statusCode, back.body).toBe(200);
      done.push(form);
    }
    expect(done).toEqual(["941", "940"]);
    expect(await filedRows(env)).toEqual([]);
  });

  it("oracle self-check (passes before the change): per-run FICA stops at the wage base", () => {
    expect(paid(high2026()).map((r) => r.entries.social_security)).toEqual([
      ...Array(10).fill(109_457),
      49_329,
      0,
    ]);
  });
});
