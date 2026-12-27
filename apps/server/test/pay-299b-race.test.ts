/**
 * PAY-299 PR 2 — an EIN save against marking filed, a state number save and
 * giving W-2s out, in both orders, and the order of the locks. PGlite has
 * one connection, so the other request runs to its end just before a
 * transaction of the first one starts: with the lock taken first, these are
 * all the orders there are, and anything a route read before its
 * transaction is out of date. payroll-calc-auditor, fail-first on 3c5b1e5;
 * the implementer may not edit this file. Synthetic data only.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type Env222, run } from "./pay-222-harness.js";
import {
  noLogin,
  online,
  openFiling,
  packet,
  sha256,
  typeNumber,
  w3Url,
} from "./pay-222-p2-pr2-harness.js";
import {
  beforeStatement,
  companyEin,
  copies,
  daily,
  digits,
  EIN_A,
  EIN_B,
  filedDigests,
  givePaper,
  newestFrozen,
  owed,
  shownAt,
  showing,
} from "./pay-299-harness.js";
import {
  ADDRESS_NEW,
  beforeTransaction,
  boot299b,
  everything,
  filedEin,
  filingId,
  postFile,
  put,
  reached,
  reset299b,
  saveEin,
  setClock,
  storedEins,
  transactionsOf,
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
const D = { box15: true };
const LOCK = "w2_w3_filing_state_ids";
const holder = async (name = "Pat Paper"): Promise<number> => {
  const id = await noLogin(env, name, NY);
  await givePaper(env, id);
  return id;
};

describe("the locks of a save", () => {
  /** The one transaction that writes the company row. */
  async function saving(body: Record<string, unknown>): Promise<string[]> {
    const all = await transactionsOf(env, async () => {
      expect((await put(env, body)).statusCode).toBe(200);
    });
    const [tx, ...more] = all.filter((t) => t.some((s) => s.startsWith("update company")));
    expect(more).toEqual([]);
    return tx ?? [];
  }

  it.each([
    ["changed", { ein: EIN_B, einChangeReason: "typed_wrong" }],
    ["the same", { ein: EIN_A }],
    [
      "changed, with a new address",
      {
        ein: EIN_B,
        einChangeReason: "typed_wrong",
        address: ADDRESS_NEW,
        employerChange: { revision: 0, address: "changed" },
      },
    ],
    // PAY-304 item 3: every save, also of the name and address alone.
    ["not sent", { address: ADDRESS_NEW, employerChange: { revision: 0, address: "wrong" } }],
  ])(
    "the EIN %s: the filing lock is the first statement, then the company row; no employee lock",
    async (_n, body) => {
      await holder();
      const tx = await saving(body);
      const company = tx.findIndex((s) => /from company\b[\s\S]*for update/.test(s));
      expect([tx[0]?.includes(LOCK), company > 0]).toEqual([true, true]);
      // Nothing the decision rests on is read before the lock on the row.
      const early = tx.slice(0, company).filter((s) => /w2_eins|w2_furnishings/.test(s));
      expect(early).toEqual([]);
      const people = /payroll_run_employee|from employees\b[\s\S]*for (update|share)/;
      expect(tx.filter((s) => people.test(s))).toEqual([]);
    },
  );
});

describe("against marking the year filed", () => {
  it.each([
    ["the day of the change", "2027-01-08", true],
    ["the day before", "2027-01-07", false],
  ])(
    "the EIN save comes first; filed on %s: figures, identity and print agree",
    async (_n, on, changed) => {
      const id = await holder();
      await setClock(env, "2027-01-08T11:00:00Z");
      const filing = await filingId(env);
      const { worksheetHash } = await openFiling(env, filing);
      const a = await companyEin(env);
      const { result, transactions } = await beforeTransaction(
        env,
        0,
        () => typo(env, EIN_B),
        () => postFile(env, filing, on, worksheetHash),
      );
      expect([result.statusCode, transactions]).toEqual([200, expect.any(Number)]);
      expect(transactions).toBeGreaterThan(0);
      const [ein, ct] = changed ? [EIN_B, await companyEin(env)] : [EIN_A, a];
      expect(await filedEin(env, filing)).toEqual([{ status: "recorded", ct, ein: digits(ein) }]);
      const digest = changed ? sha256(ct as string) : undefined;
      expect(await filedDigests(env, filing)).toEqual([[1, digest, true]]);
      expect(await shownAt(env, w3Url())).toEqual(showing(ein, D));
      expect((await shownAt(env, packet(id))).ein).toEqual([ein]);
    },
  );

  it.each([
    ["with a reason", { einChangeReason: "typed_wrong" }],
    ["without one: the year is filed now, so none is needed", {}],
  ])(
    "the filing comes first, the EIN save %s: saved, and the year keeps its EIN",
    async (_n, reason) => {
      const id = await holder();
      const a = await companyEin(env);
      const filing = await filingId(env);
      const { worksheetHash } = await openFiling(env, filing);
      const { result } = await beforeTransaction(
        env,
        0,
        async () => {
          const res = await postFile(env, filing, "2027-01-05", worksheetHash);
          expect(res.statusCode, res.body).toBe(200);
        },
        () => put(env, { ein: EIN_B, ...reason }),
      );
      expect([result.statusCode, result.json()]).toEqual([
        200,
        {
          company: expect.objectContaining({
            w2sGiven: [{ taxYear: 2026, employees: 1, filed: true }],
          }),
          einChanged: true,
          employerChanged: { name: false, address: false },
        },
      ]);
      expect(await filedEin(env, filing)).toEqual([
        { status: "recorded", ct: a, ein: digits(EIN_A) },
      ]);
      await daily(env);
      expect(await owed(env, id)).toBe(false);
      expect(await shownAt(env, packet(id))).toEqual(showing(EIN_A, D));
    },
  );
});

describe("against giving a W-2 out", () => {
  it("the first W-2 is given just before the save: the reason is asked, nothing is saved", async () => {
    const id = await noLogin(env, "Pat Paper", NY);
    let before = "";
    const { result } = await beforeTransaction(
      env,
      0,
      async () => {
        await givePaper(env, id);
        before = await everything(env);
      },
      () => put(env, { ein: EIN_B }),
    );
    expect([result.statusCode, result.json()]).toEqual([
      409,
      {
        error: "ein_reason_required",
        einStatus: "readable",
        w2sGiven: [{ taxYear: 2026, employees: 1, filed: false }],
      },
    ]);
    expect(await everything(env)).toBe(before);
  });

  it("given before any statement of the save: refused, or saved and the W-2 is corrected; never lost", async () => {
    const id = await noLogin(env, "Pat Paper", NY);
    await givePaper(env, id);
    const { rows } = await env.t.pglite.query<{ hash: string }>(
      "SELECT boxes_hash AS hash FROM w2_furnishings",
    );
    const hash = rows[0]?.hash as string;
    const a = (await companyEin(env)) as string;
    const seen = new Set<number>();
    let statements = 1;
    for (let k = 0; k < statements; k += 1) {
      await env.t.pglite.exec("TRUNCATE w2_furnishings; TRUNCATE w2_eins RESTART IDENTITY");
      await env.t.pglite.query("UPDATE company SET ein = $1", [a]);
      const out = await beforeStatement(
        env,
        async (n, q) => {
          if (n !== k) return;
          await q(
            `INSERT INTO w2_furnishings
               (employee_id, tax_year, boxes_hash, hash_version, corrected, method)
             VALUES ($1, 2026, $2, 2, false, 'paper_handed')`,
            [id, hash],
          );
        },
        () => put(env, { ein: EIN_B }),
      );
      statements = out.statements;
      const status = out.result.statusCode;
      seen.add(status);
      const saved = [status, (await companyEin(env)) !== a, await owed(env, id)];
      expect([k, saved]).toEqual([k, status === 409 ? [409, false, false] : [200, true, true]]);
    }
    expect([...seen].sort()).toEqual([200, 409]); // both orders happened
  });

  it("saved just before any transaction of the daily step: every copy ends with the new EIN, and one correction at most", async () => {
    const p = await online(env, "Olga Online", NY);
    const a = (await companyEin(env)) as string;
    let transactions = 1;
    const firstCopies = new Set<number>();
    for (let k = 0; k < transactions; k += 1) {
      await env.t.pglite.exec(`
        TRUNCATE w2_furnishings, w2_furnished_figures, email_outbox;
        TRUNCATE w2_eins RESTART IDENTITY;
        DELETE FROM app_settings WHERE key LIKE 'w2_%'`);
      await env.t.pglite.query("UPDATE company SET ein = $1", [a]);
      const out = await beforeTransaction(
        env,
        k,
        () => typo(env, EIN_B),
        () => daily(env),
      );
      transactions = out.transactions;
      await daily(env);
      await daily(env);
      const digest = sha256((await companyEin(env)) as string);
      expect([k, (await newestFrozen(env, p.employeeId)).einDigest]).toEqual([k, digest]);
      const [n, mails, due] = await reached(env, p);
      expect([k, n, mails, due]).toEqual([k, n, (n as number) - 1, false]);
      firstCopies.add(n as number);
    }
    expect([...firstCopies].sort()).toEqual([1, 2]); // both orders happened
  }, 120_000);

  it("saved just before a W-2 is printed: the PDF and the recorded copy show the new EIN", async () => {
    const id = await noLogin(env, "Pat Paper", NY);
    const { result } = await beforeTransaction(
      env,
      0,
      () => typo(env, EIN_B),
      () => shownAt(env, packet(id)),
    );
    expect(result).toEqual(showing(EIN_B, D));
    expect((await newestFrozen(env, id)).einDigest).toBe(sha256((await companyEin(env)) as string));
    expect((await copies(env, id)).length).toBe(1);
  });
});

describe("against a state number save: the new EIN's digits are typed for New York", () => {
  const numbers = async () =>
    (await env.t.pglite.query("SELECT state_code FROM company_state_ids")).rows.length;

  it("the EIN save comes first: the default prints that number already, nothing is stored", async () => {
    const id = await holder();
    await beforeTransaction(
      env,
      0,
      () => typo(env, EIN_B),
      () => typeNumber(env, digits(EIN_B), "NY"),
    );
    expect(await numbers()).toBe(0);
    expect(await shownAt(env, packet(id))).toEqual(showing(EIN_B, { ...D, corrected: true }));
  });

  it("the state number comes first: it stays as typed, and box b follows the EIN", async () => {
    const id = await holder();
    await beforeTransaction(
      env,
      0,
      () => typeNumber(env, digits(EIN_B), "NY"),
      () => typo(env, EIN_B),
    );
    expect(await numbers()).toBe(1);
    expect(await shownAt(env, packet(id))).toEqual(showing(EIN_B, { ...D, corrected: true }));
    await saveEin(env, EIN_A, "typed_wrong");
    const got = await shownAt(env, packet(id));
    expect([got.ein, got.box15]).toEqual([[EIN_A], [digits(EIN_B)]]);
    expect((await storedEins(env)).length).toBe(3);
  });
});
