/**
 * PAY-299 PR 2 — GET and PUT /api/admin/company: when the reason is asked,
 * the exact answers, what a refused save leaves alone, and the audit event.
 * SME acceptance cases 2 and 4. payroll-calc-auditor, fail-first on 3c5b1e5;
 * the implementer may not edit this file. Synthetic data only. "guard:" =
 * green before the change too.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type Env222, METHODS, run, UNREADABLE } from "./pay-222-harness.js";
import { filingRow, mails, noLogin, online } from "./pay-222-p2-pr2-harness.js";
import { sealed } from "./pay-291-harness.js";
import { companyEin, digits, EIN_A, EIN_B, storeCompanyEin } from "./pay-299-harness.js";
import {
  ADDRESS_NEW,
  ADDRESS_OLD,
  boot299b,
  companyAudits,
  everything,
  getCompany,
  givenRow,
  NAME,
  put,
  reset299b,
  saveEin,
  timeline,
  typo,
} from "./pay-299b-harness.js";
import { st } from "./w2-state-oracle.js";

let env: Env222;
beforeAll(async () => {
  env = await boot299b();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset299b(env));

const NY = [run("2026-03", st("NY"))];
const person = (name = "Pat Paper") => noLogin(env, name, NY);
async function given(year = 2026, name?: string): Promise<number> {
  const id = await person(name);
  await givenRow(env, id, year);
  return id;
}
const GIVEN_2026 = [{ taxYear: 2026, employees: 1, filed: false }];

/** What can be on file: [name, stored value, einStatus, the reason that fits, the mask]. */
const ON_FILE = [
  ["an EIN", () => sealed(env as never, EIN_A), "readable", "typed_wrong", "••••0001"],
  ["an EIN in plain text", () => EIN_A, "readable", "typed_wrong", "••••0001"],
  ["plain digits", () => digits(EIN_A), "readable", "typed_wrong", "••••0001"],
  ["none", () => null, "missing", "not_on_file", null],
  ["an empty value", () => "", "missing", "not_on_file", null],
  ["a damaged value", () => UNREADABLE, "unreadable", "not_on_file", "••••????"],
  ["the prefix and plain text", () => `enc:v1:${EIN_A}`, "unreadable", "not_on_file", undefined],
  [
    "a sealed value that is not an EIN",
    () => sealed(env as never, "90000001"),
    "unreadable",
    "not_on_file",
    undefined,
  ],
] as const;
const other = { typed_wrong: "not_on_file", not_on_file: "typed_wrong" } as const;
/** PAY-304 item 3: a new name or address is asked about too (pay-304g-ask.test.ts). */
const SAME = { name: false, address: false };
const BOTH = { name: true, address: true };
const because = (revision: number, reasons: object) => ({
  employerChange: { revision, ...reasons },
});

describe("GET", () => {
  it.each(ON_FILE)("%s on file: einStatus", async (_n, value, einStatus, _r, mask) => {
    await storeCompanyEin(env, value());
    expect(await getCompany(env)).toEqual({
      id: env.companyId,
      legalName: NAME,
      einMasked: mask === undefined ? expect.any(String) : mask,
      address: ADDRESS_OLD,
      einStatus,
      w2sGiven: [],
    });
  });

  it("w2sGiven: every year with a copy or a W-2/W-3 marked filed, oldest first; each employee once", async () => {
    const [a, b] = [await given(2026, "Ann"), await given(2025, "Bob")];
    for (const m of ["admin_print", "portal_notice"]) await givenRow(env, a, 2026, m);
    await givenRow(env, a, 2025);
    await givenRow(env, b, 2025, "employee_download");
    await filingRow(env, 2025, "filed");
    await filingRow(env, 2024, "filed"); // filed, nothing recorded as given
    await filingRow(env, 2023); // neither given nor filed
    await env.t.pglite.exec(`
      INSERT INTO tax_filings (form_type, year, quarter, due_date, status, filed_on, filing_method)
      VALUES ('940', 2022, 0, '2023-01-31', 'filed', '2023-01-20', 'mail')`);
    expect((await getCompany(env)).w2sGiven).toEqual([
      { taxYear: 2024, employees: 0, filed: true },
      { taxYear: 2025, employees: 2, filed: true },
      { taxYear: 2026, employees: 1, filed: false },
    ]);
  });
});

describe("PUT: a changed number after a W-2 of an open year was given out", () => {
  it.each(ON_FILE)(
    "%s on file: 409 without the reason and with the other one, nothing saved; 200 with the right one",
    async (_n, value, einStatus, reason) => {
      await given();
      await storeCompanyEin(env, value());
      const before = await everything(env);
      const body = { address: ADDRESS_OLD, ein: EIN_B };
      for (const wrong of [{}, { einChangeReason: other[reason] }]) {
        const res = await put(env, { ...body, ...wrong });
        expect([wrong, res.statusCode, res.json()]).toEqual([
          wrong,
          409,
          { error: "ein_reason_required", einStatus, w2sGiven: GIVEN_2026 },
        ]);
      }
      expect(await everything(env)).toBe(before);

      const res = await put(env, { ...body, einChangeReason: reason });
      const company = {
        id: env.companyId,
        legalName: NAME,
        einMasked: "••••0002",
        address: ADDRESS_OLD,
        einStatus: "readable", // read after the save (ruling 9)
        w2sGiven: GIVEN_2026,
      };
      expect([res.statusCode, res.json()]).toEqual([
        200,
        { company, einChanged: true, employerChanged: SAME },
      ]);
      expect(await getCompany(env)).toEqual(company);
    },
  );

  it("the 409 and the 200 list the filed year too; the open one is what asks for the reason", async () => {
    await given(2025, "Ann");
    await given(2026, "Bob");
    await filingRow(env, 2025, "filed");
    const w2sGiven = [{ taxYear: 2025, employees: 1, filed: true }, ...GIVEN_2026];
    const no = await put(env, { ein: EIN_B });
    expect([no.statusCode, no.json()]).toEqual([
      409,
      { error: "ein_reason_required", einStatus: "readable", w2sGiven },
    ]);
    const yes = await put(env, { ein: EIN_B, einChangeReason: "typed_wrong" });
    expect(yes.json()).toMatchObject({ company: { w2sGiven }, einChanged: true });
  });

  it("an open earlier year counts, and so does every way a copy is given", async () => {
    const id = await person();
    for (const [i, method] of METHODS.entries()) {
      await env.t.pglite.exec("TRUNCATE w2_furnishings");
      await givenRow(env, id, i % 2 === 0 ? 2025 : 2026, method);
      const res = await put(env, { ein: EIN_B });
      expect([method, res.statusCode]).toEqual([method, 409]);
    }
  });

  it("a new address with a refused EIN sends no contact mail; the same save with the reason does", async () => {
    const onl = await online(env, "Olga Online", NY);
    await givenRow(env, onl.employeeId, 2026, "portal_notice");
    await env.t.pglite.exec("UPDATE company SET w2_contact_address = NULL");
    const sent = async () => (await mails(env, onl.userId, "w2_contact_changed")).length;
    const n = await sent();
    const body = { ein: EIN_B, address: ADDRESS_NEW, ...because(0, { address: "changed" }) };
    expect((await put(env, body)).statusCode).toBe(409);
    expect(await sent()).toBe(n);
    const ok = await put(env, { ...body, einChangeReason: "typed_wrong" });
    expect([ok.statusCode, await sent()]).toEqual([200, n + 1]);
  });

  it.each([
    ["the original", EIN_A],
    ["the last one", EIN_B],
    ["a new one", "00-0000003"],
  ])(
    "ruling 9: an unreadable EIN typed again is a change, also when the number is %s",
    async (_n, ein) => {
      await given();
      await typo(env, EIN_B);
      await storeCompanyEin(env, UNREADABLE);
      const before = await everything(env);
      const no = await put(env, { ein });
      expect([no.statusCode, no.json()]).toEqual([
        409,
        { error: "ein_reason_required", einStatus: "unreadable", w2sGiven: GIVEN_2026 },
      ]);
      expect(await everything(env)).toBe(before);
      expect(await saveEin(env, ein, "not_on_file")).toBe(true);
      expect((await companyAudits(env)).at(-1)).toMatchObject({
        before: { einMasked: "••••????" },
        after: { einMasked: `••••${ein.slice(-4)}`, einChangeReason: "not_on_file" },
      });
    },
  );
});

describe("PUT: no reason is needed", () => {
  /** Without a reason, then (from the same start) with each one: 200 every time. */
  async function neverAsked(ein: string, einChanged: boolean): Promise<void> {
    const first = await companyEin(env);
    for (const reason of [undefined, "typed_wrong", "not_on_file"] as const) {
      await env.t.pglite.exec("TRUNCATE w2_eins RESTART IDENTITY");
      await storeCompanyEin(env, first);
      expect([reason, await saveEin(env, ein, reason)]).toEqual([reason, einChanged]);
    }
    // Ruling 16: a reason that was not needed is not recorded.
    const audits = await companyAudits(env);
    expect(audits.map((a) => "einChangeReason" in { ...a.before, ...a.after })).toEqual([
      false,
      false,
      false,
    ]);
  }

  it("no W-2 was given out", async () => {
    await person();
    await neverAsked(EIN_B, true);
  });
  it("no W-2 was given out and the EIN on file is unreadable (ruling 9: a change)", async () => {
    await storeCompanyEin(env, UNREADABLE);
    await neverAsked(EIN_A, true);
  });
  it("every year with a W-2 given is filed", async () => {
    await given(2025);
    await filingRow(env, 2025, "filed");
    await neverAsked(EIN_B, true);
  });
  it("no EIN on file, and the only year with a W-2 given is filed", async () => {
    await given(2025);
    await filingRow(env, 2025, "filed");
    await storeCompanyEin(env, null);
    await neverAsked(EIN_A, true);
  });
  it.each([
    ["with the dash", EIN_A],
    ["without the dash", digits(EIN_A)],
  ])("case 2: the EIN on file is typed again, %s: nothing changes", async (_n, typed) => {
    await given();
    const ct = await companyEin(env);
    await neverAsked(typed, false);
    expect([await companyEin(env), await timeline(env)]).toEqual([ct, []]);
  });
  it("only the name and the address are saved: einChanged is false", async () => {
    await given();
    const ct = await companyEin(env);
    const res = await put(env, {
      legalName: "Renamed Corp",
      address: ADDRESS_NEW,
      ...because(0, { name: "changed", address: "changed" }),
    });
    expect([res.statusCode, res.json()]).toEqual([
      200,
      {
        company: {
          id: env.companyId,
          legalName: "Renamed Corp",
          einMasked: "••••0001",
          address: ADDRESS_NEW,
          einStatus: "readable",
          w2sGiven: GIVEN_2026,
        },
        einChanged: false,
        employerChanged: BOTH,
      },
    ]);
    expect(await companyEin(env)).toBe(ct);
  });
});

describe("PUT: refused requests save nothing", () => {
  it.each(["new_ein", "TYPED_WRONG", "", null, 1, ["typed_wrong"]])(
    "reason %j: 400, also when no reason is needed",
    async (einChangeReason) => {
      await given();
      const before = await everything(env);
      for (const ein of [EIN_B, EIN_A]) {
        const res = await put(env, { ein, legalName: "Renamed Corp", einChangeReason });
        expect([res.statusCode, res.json()]).toEqual([
          400,
          {
            error: "invalid_body",
            details: [expect.objectContaining({ path: ["einChangeReason"] })],
          },
        ]);
        expect(res.body).not.toMatch(/00-?000000\d/);
      }
      expect(await everything(env)).toBe(before);
    },
  );

  it.each(["", "00-000002", "0000000002", "000-000002", "00-000000A", null])(
    "guard: EIN %j: 400, and the answer does not repeat it",
    async (ein) => {
      await given();
      const before = await everything(env);
      const res = await put(env, { ein, einChangeReason: "typed_wrong" });
      expect([res.statusCode, res.json()]).toEqual([
        400,
        { error: "invalid_body", details: [expect.objectContaining({ path: ["ein"] })] },
      ]);
      if (ein) expect(res.body).not.toContain(ein);
      expect(await everything(env)).toBe(before);
    },
  );

  it.each(["cross-site", "same-site"])("guard: %s is still refused", async (site) => {
    const before = await everything(env);
    const body = { ein: EIN_B, einChangeReason: "typed_wrong" };
    const res = await put(env, body, { "sec-fetch-site": site });
    expect([res.statusCode, res.json()]).toEqual([403, { error: "cross_site" }]);
    expect(await everything(env)).toBe(before);
  });
});

describe("the audit event", () => {
  const was = { legalName: NAME, address: ADDRESS_OLD };
  const event = (before: object, after: object) => ({
    actor_id: env.admins.a,
    entity: "company",
    entity_id: String(env.companyId),
    before,
    after,
  });

  it.each(ON_FILE.filter((f) => f[4] !== undefined))(
    "%s on file, changed: both masks and the reason",
    async (_n, value, _s, reason, mask) => {
      await given();
      await storeCompanyEin(env, value());
      await saveEin(env, EIN_B, reason);
      expect(await companyAudits(env)).toEqual([
        event(
          { ...was, einMasked: mask },
          { ...was, einMasked: "••••0002", einChangeReason: reason },
        ),
      ]);
    },
  );

  it("guard: changed where no reason is needed: the masks only", async () => {
    await saveEin(env, EIN_B);
    expect(await companyAudits(env)).toEqual([
      event({ ...was, einMasked: "••••0001" }, { ...was, einMasked: "••••0002" }),
    ]);
  });

  it("the same EIN, or none sent: the event does not mention the EIN", async () => {
    await given();
    const [name, address] = [{ name: "changed" }, { address: "changed" }];
    await put(env, { ein: EIN_A, legalName: "Renamed Corp", ...because(0, name) });
    const { rows } = await env.t.pglite.query<{ id: number }>(
      "SELECT max(id)::int AS id FROM audit_events",
    );
    await put(env, {
      legalName: "Renamed Corp",
      address: ADDRESS_NEW,
      ...because(rows[0]?.id as number, address),
    });
    const renamed = { ...was, legalName: "Renamed Corp" };
    expect(await companyAudits(env)).toEqual([
      event(was, { ...renamed, employerChange: name }),
      event(renamed, { ...renamed, address: ADDRESS_NEW, employerChange: address }),
    ]);
  });
});
