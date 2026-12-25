/**
 * PAY-291 — marking a W-2/W-3 filed keeps each SSN and legal name and the EIN
 * as filed (acceptance 1-4, 11, 12 and the audit counts of S5).
 * payroll-calc-auditor, fail-first against 1defec1; the implementer may not
 * edit this file. Synthetic data only. Clock, sealing and fixtures:
 * pay-291-harness.ts.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { syncFilings } from "../src/filings/service.js";
import { annualTick } from "../src/payroll/scheduler.js";
import { auditFor, captureConsole, deps, type Env } from "./pay-223-harness.js";
import {
  addRun,
  expRows,
  failOn,
  filedRows,
  filedText,
  type FxEmp,
  insertFiling,
  openFiling,
  previewHash,
  recompute,
  toContractor,
} from "./pay-236-harness.js";
import {
  approveChange,
  asHeld,
  AT,
  boot291,
  EIN,
  EIN_NEW,
  file291,
  FILED_ON,
  giveRuns,
  held,
  identity,
  idOf,
  idRows,
  leaks,
  NOT_RECORDED,
  open,
  patchEmployee,
  patchSsn,
  postFiledOn,
  putCompany,
  putEinBefore299,
  recorded,
  refusal,
  reset291,
  seal,
  sealed,
  seed2024,
  SSN_A,
  SSN_B,
  SSN_NEW,
  staff,
  storeEin,
  storeName,
  storeSsn,
  submitChange,
  moveClock,
} from "./pay-291-harness.js";
import { type FxRun, monthly } from "./w2-state-oracle.js";

const run = (year: number, grossCents = 123_435): FxRun =>
  monthly(`${year}-06`, null, undefined, { grossCents, fitCents: 6_410 });
const NAME_A = "  Quillfeather-ÑANDÚ  de la Cruz ";
const NAME_B = "Brindlewick Synthetic";
const NAME_NEW = "Thistledown Synthetic";

let env: Env;
let a: FxEmp;
let b: FxEmp;
const logs: string[] = [];
const key = () => env.t.config.encryptionKey;

beforeAll(async () => {
  env = await boot291(AT.submit, { logs });
  await seed2024(env);
  a = await staff(env, { label: "First", ssn: SSN_A, login: true });
  b = await staff(env, { label: "Second", ssn: SSN_B });
}, 300_000);
afterAll(async () => env.close());

beforeEach(async () => {
  await moveClock(env, AT.sameDay);
  await reset291(env);
  await storeSsn(env, a, sealed(env, SSN_A));
  await storeSsn(env, b, sealed(env, SSN_B));
  await storeName(env, a, NAME_A);
  await storeName(env, b, NAME_B);
  await giveRuns(env, a, [run(2026)]);
  await giveRuns(env, b, [run(2026, 321_045)]);
});

describe("1: the values as filed", () => {
  it.each([2026, 2025, 2024])(
    "tax year %i: the stored SSN and EIN decrypt to the filed values, the ciphertexts are copied as stored, the name is kept to the character",
    async (year) => {
      if (year !== 2026) {
        await giveRuns(env, a, [run(year)]);
        await giveRuns(env, b, [run(year, 321_045)]);
      }
      const [ha, hb] = [await held(env, a), await held(env, b)];
      const id = await file291(env, year);
      const rows = await idRows(env, id);
      expect(rows.map((r) => [r.revision, r.employee_id, r.source])).toEqual([
        [1, a.id, "filed"],
        [1, b.id, "filed"],
      ]);
      expect(rows.map(identity)).toEqual([asHeld(ha), asHeld(hb)]);
      expect(
        rows.map((r) => [
          r.legal_name,
          open(r.ssn_ciphertext, key()),
          open(r.ein_ciphertext, key()),
        ]),
      ).toEqual([
        [NAME_A, SSN_A, EIN],
        [NAME_B, SSN_B, EIN],
      ]);
    },
  );

  it("the figures, boxes_hash and worksheet_hash are the auditor's, for two filings that differ only in identity", async () => {
    const one = await file291(env, 2026);
    const exp = expRows([a, b], { filingId: one, year: 2026 });
    expect(await filedRows(env, one)).toEqual(exp);
    expect((await idRows(env, one)).map((r) => r.ssn_status)).toEqual(["recorded", "recorded"]);
    await env.t.pglite.exec("TRUNCATE tax_filings CASCADE");
    await storeSsn(env, a, sealed(env, SSN_NEW));
    await storeName(env, a, NAME_NEW);
    await storeEin(env, sealed(env, EIN_NEW));
    const two = await file291(env, 2026);
    expect(await filedRows(env, two)).toEqual(exp.map((r) => ({ ...r, filing_id: two })));
    expect(open((await idOf(env, two, a)).ssn_ciphertext, key())).toBe(SSN_NEW);
  });

  it("later edits through every write path (admin PATCH, approved SSN and name requests, company PUT) and the daily tick leave the rows byte-identical", async () => {
    const before = await held(env, a);
    const id = await file291(env, 2026);
    expect(identity(await idOf(env, id, a))).toEqual(asHeld(before));
    const text = await filedText(env);
    await moveClock(env, AT.dayAfter);
    await patchSsn(env, a, SSN_NEW);
    await approveChange(env, await submitChange(env, a, "tax_id", "900000040", "2027-02-01"));
    await approveChange(env, await submitChange(env, a, "legal_name", NAME_NEW, "2027-02-01"));
    await patchSsn(env, b, "900000051");
    await putCompany(env, { ein: EIN_NEW });
    const after = await held(env, a);
    expect([open(after.ssn, key()), after.name, open(after.ein, key())]).toEqual([
      "900000040",
      NAME_NEW,
      EIN_NEW,
    ]);
    await annualTick(deps(env));
    expect(await filedText(env)).toBe(text);
  });
});

describe("2: legacy plaintext", () => {
  it.each([
    ["with dashes", "900-00-0017", "00-0000001"],
    ["digits only", "900000017", "000000001"],
  ])(
    "%s: stored encrypted, one EIN ciphertext on every row, the digits in no column",
    async (_n, ssn, ein) => {
      await storeSsn(env, a, ssn);
      await storeEin(env, ein);
      const id = await file291(env, 2026);
      const rows = await idRows(env, id);
      expect(rows.map((r) => [r.ssn_status, r.ein_status])).toEqual([
        ["recorded", "recorded"],
        ["recorded", "recorded"],
      ]);
      expect(open(rows[0]!.ssn_ciphertext, key())).toBe(ssn);
      expect(rows.map((r) => open(r.ein_ciphertext, key()))).toEqual([ein, ein]);
      expect(new Set(rows.map((r) => r.ein_ciphertext)).size).toBe(1);
      const cols = await env.t.pglite.query<{ k: string; v: string }>(
        `SELECT e.key AS k, e.value AS v FROM w2_filed_figures f, jsonb_each_text(to_jsonb(f)) e
          WHERE f.filing_id = $1 AND e.value IS NOT NULL`,
        [id],
      );
      const bad = cols.rows.filter((c) =>
        ["900-00-0017", "900000017", "00-0000001", "000000001"].some((d) => c.v.includes(d)),
      );
      expect(bad.map((c) => c.k)).toEqual([]);
    },
  );

  it("the live values stay as they were: filing does not rewrite employees or company", async () => {
    await storeSsn(env, a, "900-00-0017");
    await storeEin(env, "000000001");
    const id = await file291(env, 2026);
    expect((await idOf(env, id, a)).ssn_status).toBe("recorded");
    expect(await held(env, a)).toEqual({ ssn: "900-00-0017", name: NAME_A, ein: "000000001" });
  });
});

describe("3: a value that cannot be a filed SSN or EIN", () => {
  /** What to store, from a readable value of the field. */
  const DAMAGE: [string, (good: string) => string][] = [
    ["a damaged prefix", (g) => sealed(env, g).replace("enc:v1:", "enc:v1;")],
    ["a cut ciphertext", (g) => sealed(env, g).slice(0, -6)],
    ["another key", (g) => seal(g, "another-synthetic-key")],
    ["8 digits, encrypted", () => sealed(env, "90000001")],
    ["8 digits, plain", () => "90000001"],
    ["10 digits, encrypted", () => sealed(env, "9000000170")],
    ["garbage text, encrypted", () => sealed(env, "not a number")],
    ["garbage text, plain", () => "not a number"],
    ["a trailing line break, encrypted", (g) => sealed(env, `${g}\n`)],
  ];
  const cases = ([2026, 2024] as const).flatMap((year) =>
    DAMAGE.map(([name, make]) => [year, name, make] as const),
  );

  describe.each(cases)("tax year %i, %s", (year, _name, make) => {
    it.each(["ssn", "ein"] as const)(
      "%s: 409 w2_not_ready, nothing recorded; repaired, it files",
      async (f) => {
        if (year !== 2026) await giveRuns(env, a, [run(year, 200_001)]);
        const id = await insertFiling(env, { year });
        const seen = await openFiling(env, id);
        if (f === "ssn") await storeSsn(env, a, make(SSN_A));
        else await storeEin(env, make(EIN));
        const res = await postFiledOn(env, id, seen);
        expect(refusal(res)).toEqual({
          status: 409,
          error: "w2_not_ready",
          issues: [`${f}_unreadable`],
        });
        expect(await recorded(env, id)).toEqual(NOT_RECORDED);
        if (f === "ssn") await storeSsn(env, a, sealed(env, SSN_A));
        else await storeEin(env, sealed(env, EIN));
        expect((await postFiledOn(env, id, seen)).statusCode).toBe(200);
        expect(identity(await idOf(env, id, a))).toEqual(asHeld(await held(env, a)));
      },
    );
  });

  it("only the W-2s being filed count: a damaged SSN of a contractor and of someone unpaid that year does not refuse", async () => {
    const c = await staff(env, { label: "Contractor", ssn: SSN_NEW, runs: [run(2026)] });
    await toContractor(env, c);
    const d = await staff(env, { label: "Unpaid", ssn: SSN_NEW, runs: [run(2025)] });
    await storeSsn(env, c, "not a number");
    await storeSsn(env, d, "not a number");
    const id = await file291(env, 2026);
    expect((await idRows(env, id)).map((r) => [r.employee_id, r.ssn_status])).toEqual([
      [a.id, "recorded"],
      [b.id, "recorded"],
    ]);
  });
});

describe("4: nothing on file when filed", () => {
  const MISSING = {
    ssn: { ssn_status: "missing", ssn_ciphertext: null },
    ein: { ein_status: "missing", ein_ciphertext: null },
  };
  it.each([
    ["SSN null", { ssn: null }],
    ["SSN empty", { ssn: "" }],
    ["EIN null", { ein: null }],
    ["EIN empty", { ein: "" }],
    ["both null", { ssn: null, ein: null }],
  ] as [string, { ssn?: string | null; ein?: string | null }][])(
    "%s: the filing is recorded with status missing, every other value as held",
    async (_n, o) => {
      if (o.ssn !== undefined) await storeSsn(env, a, o.ssn);
      if (o.ein !== undefined) await storeEin(env, o.ein);
      const [ha, hb] = [await held(env, a), await held(env, b)];
      const id = await file291(env, 2026);
      const ein = o.ein !== undefined ? MISSING.ein : {};
      expect((await idRows(env, id)).map(identity)).toEqual([
        { ...asHeld(ha), ...(o.ssn !== undefined ? MISSING.ssn : {}), ...ein },
        { ...asHeld(hb), ...ein },
      ]);
    },
  );
});

describe("S5: the audit row and what leaves the database", () => {
  const FILED = {
    status: "filed",
    filedOn: FILED_ON,
    filingMethod: "mail",
    filingReference: "SYNTH-291",
  };
  const fileAudit = async (id: number) => {
    const r = await env.t.pglite.query<{ after: unknown }>(
      "SELECT after FROM audit_events WHERE action = 'tax_filing.file' AND entity_id = $1",
      [String(id)],
    );
    return r.rows.map((x) => x.after);
  };

  it.each([
    ["all recorded", 0, async () => undefined],
    ["one SSN changed after filing day", 1, async () => patchSsn(env, b, SSN_NEW)],
    [
      "SSN and name of one employee changed after filing day",
      1,
      async () => {
        await patchSsn(env, a, SSN_NEW);
        await approveChange(env, await submitChange(env, a, "legal_name", NAME_NEW, "2027-02-01"));
      },
    ],
    [
      "the EIN changed after filing day by an earlier release",
      2,
      async () => putEinBefore299(env, EIN_NEW),
      // PAY-304: that event has no name and no address, so nobody can tell which were on file.
      { w2EmployerAsFiled: "not_known" },
    ],
    [
      "the EIN changed after filing day (PAY-299: the one in force is known)",
      0,
      async () => putCompany(env, { ein: EIN_NEW }),
    ],
    [
      "an SSN and the EIN missing (known, so complete)",
      0,
      async () => {
        await storeSsn(env, a, null);
        await storeEin(env, null);
      },
    ],
  ] as [string, number, () => Promise<unknown>, object?][])(
    "%s: w2Identities counts 2 employees, %i incomplete, and nothing else is added",
    async (_n, incomplete, change, employer = {}) => {
      await moveClock(env, AT.dayAfter);
      await change();
      const id = await file291(env, 2026);
      expect(await fileAudit(id)).toEqual([
        { ...FILED, w2Identities: { employees: 2, incomplete }, ...employer },
      ]);
    },
  );

  it("a W-2/W-3 without employees: 0 and 0", async () => {
    await env.t.pglite.exec("TRUNCATE payroll_entries, payroll_runs CASCADE");
    const id = await file291(env, 2026);
    expect(await fileAudit(id)).toEqual([
      { ...FILED, w2Identities: { employees: 0, incomplete: 0 } },
    ]);
  });

  it("guard (passes before the change): the audit rows of Forms 941 and 940 carry no w2Identities", async () => {
    await syncFilings(deps(env), { today: FILED_ON });
    const got: unknown[] = [];
    for (const [form, q] of [
      ["941", 2],
      ["940", 0],
    ] as const) {
      const r = await env.t.pglite.query<{ id: number }>(
        "SELECT id FROM tax_filings WHERE form_type = $1 AND year = 2026 AND quarter = $2",
        [form, q],
      );
      const id =
        r.rows[0]?.id ?? (await insertFiling(env, { year: 2026, formType: form, quarter: q }));
      const res = await postFiledOn(env, id, await openFiling(env, id));
      expect(res.statusCode, res.body).toBe(200);
      got.push(...(await fileAudit(id)));
    }
    expect(got).toEqual([FILED, FILED]);
  });

  /** The filed identity, then new live values, so a match can only come from the table. */
  const secretOf = async (id: number) => {
    const rows = await idRows(env, id);
    return {
      numbers: [SSN_A, SSN_B, EIN],
      names: ["Quillfeather", "Brindlewick"],
      cts: rows.flatMap((r) => [r.ssn_ciphertext, r.ein_ciphertext]).filter((c) => c !== null),
    };
  };
  const replaceLive = async () => {
    await storeSsn(env, a, sealed(env, "900000062"));
    await storeSsn(env, b, sealed(env, "900000073"));
    await storeName(env, a, NAME_NEW);
    await storeName(env, b, "Fernhollow Synthetic");
    await storeEin(env, sealed(env, EIN_NEW));
  };

  it("no admin filing route and no export route shows the filed identity or a new column", async () => {
    const token = "synthetic-export-token-pay291-0123456789";
    env.t.config.exportToken = token;
    const id = await file291(env, 2026);
    const secret = await secretOf(id);
    expect(secret.cts).toHaveLength(4);
    await replaceLive();
    await addRun(env, a, monthly("2026-11", null, undefined, { grossCents: 50_005 }));
    await previewHash(env, id);
    await recompute(env, id);
    const admin = [
      `/api/admin/tax-filings/${id}`,
      `/api/admin/tax-filings/${id}/recompute`,
      "/api/admin/tax-filings",
      "/api/admin/annual-forms/w2?year=2026",
    ];
    const exports = [
      "/api/export/payroll-runs",
      "/api/export/payroll-runs?format=csv",
      "/api/export/contractor-payments?year=2026",
      "/api/export/tax-deposits",
      "/api/export/tax-filings?year=2026",
    ];
    const found: Record<string, string[]> = {};
    for (const url of [...admin, ...exports]) {
      const headers = url.startsWith("/api/export")
        ? { authorization: `Bearer ${token}` }
        : env.admin;
      const res = await env.t.app.inject({ method: "GET", url, headers });
      expect(res.statusCode, `${url} ${res.body}`).toBe(200);
      const body: unknown = url.endsWith("csv")
        ? res.body.split(/\r?\n/).map((l) => l.split(","))
        : res.json();
      found[url] = leaks(body, secret);
    }
    expect(found).toEqual(Object.fromEntries([...admin, ...exports].map((u) => [u, []])));
  });

  it("the answers of mark-filed and recompute, their logs and their audit rows show none of it", async () => {
    const id = await insertFiling(env, { year: 2026 });
    const seen = await openFiling(env, id);
    const from = logs.length;
    const con = captureConsole();
    const bodies: unknown[] = [];
    let secret: Awaited<ReturnType<typeof secretOf>>;
    try {
      const filed = await postFiledOn(env, id, seen);
      expect(filed.statusCode, filed.body).toBe(200);
      bodies.push(filed.json());
      secret = await secretOf(id);
      await replaceLive();
      await addRun(env, a, monthly("2026-11", null, undefined, { grossCents: 50_005 }));
      const hash = await previewHash(env, id);
      const fixed = await env.t.app.inject({
        method: "POST",
        url: `/api/admin/tax-filings/${id}/recompute`,
        headers: env.admin,
        payload: { reason: "synthetic correction", expectedWorksheetHash: hash },
      });
      expect(fixed.statusCode, fixed.body).toBe(200);
      bodies.push(fixed.json());
    } finally {
      con.restore();
    }
    expect((await idRows(env, id, 2)).map((r) => r.ssn_status)).toEqual(["recorded", "recorded"]);
    const lines = logs.slice(from).map((l) => JSON.parse(l) as unknown);
    const audit = await env.t.pglite.query<{ before: unknown; after: unknown }>(
      "SELECT before, after - 'w2Identities' AS after FROM audit_events WHERE entity = 'tax_filing'",
    );
    expect(audit.rows).toHaveLength(2);
    expect({
      bodies: leaks(bodies, secret),
      logs: leaks(lines, secret),
      console: leaks(con.lines, secret),
      audit: leaks(audit.rows, secret),
    }).toEqual({ bodies: [], logs: [], console: [], audit: [] });
  });

  it("a failed insert: nothing recorded; the answer, the log and the console show no SSN, EIN, name or ciphertext; the retry files with the identity", async () => {
    const id = await insertFiling(env, { year: 2026 });
    const seen = await openFiling(env, id);
    await storeEin(env, "00-0000001"); // plaintext: the ciphertext is made during the filing
    const [ha, hb] = [await held(env, a), await held(env, b)];
    const heal = await failOn(env, "w2_filed_figures", "INSERT", `NEW.employee_id = ${b.id}`);
    const from = logs.length;
    const con = captureConsole();
    let res: Awaited<ReturnType<typeof postFiledOn>>;
    try {
      res = await postFiledOn(env, id, seen);
    } finally {
      con.restore();
      await heal();
    }
    expect(res.statusCode).toBe(500);
    expect(await recorded(env, id)).toEqual(NOT_RECORDED);
    const secret = {
      numbers: [SSN_A, SSN_B, EIN],
      names: ["Quillfeather", "Brindlewick"],
      cts: [ha.ssn!, hb.ssn!],
    };
    const lines = logs.slice(from).map((l) => JSON.parse(l) as unknown);
    expect(lines.length).toBeGreaterThan(0);
    expect({
      body: leaks(res.json(), secret),
      logs: leaks(lines, secret),
      console: leaks(con.lines, secret),
    }).toEqual({ body: [], logs: [], console: [] });
    expect((await postFiledOn(env, id, seen)).statusCode).toBe(200);
    expect((await idRows(env, id)).map((r) => [r.legal_name, r.ssn_ciphertext])).toEqual([
      [ha.name, ha.ssn],
      [hb.name, hb.ssn],
    ]);
  });
});

describe("12: the SSN update and its audit row commit together", () => {
  it("the audit insert fails: the SSN is unchanged and no audit row exists; the retry writes both", async () => {
    const before = await held(env, a);
    const heal = await failOn(env, "audit_events", "INSERT", "NEW.action = 'employee.set_tax_id'");
    const res = await patchEmployee(env, a, { taxId: SSN_NEW }).finally(heal);
    expect(res.statusCode).toBe(500);
    expect(await held(env, a)).toEqual(before);
    expect(await auditFor(env, "employee.set_tax_id", a.id)).toEqual([]);
    expect((await patchEmployee(env, a, { taxId: SSN_NEW })).statusCode).toBe(200);
    expect(open((await held(env, a)).ssn, key())).toBe(SSN_NEW);
    expect(
      (await auditFor(env, "employee.set_tax_id", a.id)).map((r) => [r.before, r.after]),
    ).toEqual([[{ taxIdMasked: "••••0017" }, { taxIdMasked: "••••0039" }]]);
  });

  it("guard (passes before the change): the SSN update fails: no audit row", async () => {
    const before = await held(env, a);
    const heal = await failOn(env, "employees", "UPDATE", `NEW.id = ${a.id}`);
    const res = await patchEmployee(env, a, { taxId: SSN_NEW }).finally(heal);
    expect(res.statusCode).toBe(500);
    expect(await held(env, a)).toEqual(before);
    expect(await auditFor(env, "employee.set_tax_id", a.id)).toEqual([]);
  });
});
