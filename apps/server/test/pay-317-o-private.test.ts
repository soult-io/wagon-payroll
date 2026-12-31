/**
 * PAY-317 M2, tests 10 and 11 — the record of an own copy holds a day and two
 * yes-or-no answers: no amount, name, SSN, EIN, state number, address or hash
 * is in its row, events, answers, log lines, emails or errors; a failed write
 * leaves nothing behind; and the filing and the copies on record keep every
 * byte. Independent test author, fail-first; helpers in pay-317-o-harness.ts.
 * The implementer may not edit this file. Synthetic data only.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ADDRESS, CA_ID, SSN } from "./pay-222-harness.js";
import { consoleOf } from "./pay-222-p2-pr1-harness.js";
import { caRun, pdf, typeNumber, w3Url } from "./pay-222-p2-pr2-harness.js";
import { digits, EIN_A } from "./pay-299-harness.js";
import { failWrite } from "./pay-299b-harness.js";
import { mailsOfA } from "./pay-316-pr2-harness.js";
import { dailyRun, give, type Person } from "./pay-316-harness.js";
import {
  ann,
  annDiffers,
  boot317,
  type Env317,
  events,
  filedThen,
  request,
  type Res,
  reset317,
} from "./pay-317-harness.js";
import {
  kept,
  OWN_GIVEN,
  own,
  ownLists,
  ownRows,
  recordOwn,
  takeBack,
  TAKEN_BACK,
  tookBack,
  unchanged,
} from "./pay-317-o-harness.js";

const logs: string[] = [];
let env: Env317;
beforeAll(async () => {
  env = await boot317(logs);
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset317(env));

const PRIVATE: [string, RegExp][] = [
  ["an SSN", new RegExp(`${SSN}|${digits(SSN)}`)],
  ["an EIN", new RegExp(`${EIN_A}|${digits(EIN_A)}`)],
  ["a state number", new RegExp(CA_ID)],
  ["a hash", /\b[0-9a-f]{64}\b/i],
  ["a ciphertext", /enc:v1:/],
  ["an amount", /5123\.47|6123\.47|512347|612347|611\.29|187\.31/],
  ["a home address", new RegExp(ADDRESS.line1)],
];
const NAME: [string, RegExp] = ["a name", /Ann Online/];
const shows = (texts: readonly string[], what = [...PRIVATE, NAME]) =>
  what.filter(([, re]) => texts.some((t) => re.test(t))).map(([n]) => n);

/** Ann with a California W-2 and number, F and T differ. */
async function californian(): Promise<Person> {
  const p = await ann(env, [caRun()]);
  await typeNumber(env);
  await filedThen(env, p);
  return p;
}
/** The log and the console while `fn` runs. */
async function heard(fn: () => Promise<unknown>): Promise<string[]> {
  const from = logs.length;
  const lines = await consoleOf(fn);
  expect(logs.length, "the log is captured").toBeGreaterThan(from);
  return [...logs.slice(from), ...lines];
}

describe("O. 10. nothing private", () => {
  it("in rows, events, answers, lists, log and email of the whole way", async () => {
    const p = await californian();
    const bodies: string[] = [];
    const lines = await heard(async () => {
      const seen = async (res: Promise<Res>) => {
        const r = await res;
        bodies.push(r.body);
        return r;
      };
      await seen(recordOwn(env, p, { confirmed: [] }));
      await seen(recordOwn(env, p, { confirmed: ["no"] }));
      await seen(recordOwn(env, p, { handedOn: "2027-02-30" }));
      const made = await seen(recordOwn(env, p));
      expect(made.statusCode, made.body).toBe(200);
      await seen(recordOwn(env, p, { handedOn: "2027-01-14" }));
      await seen(request(env, "GET", "/api/my/w2", { headers: p.session }));
      const { id } = made.json() as { id: number };
      bodies.push(JSON.stringify(await ownLists(env)).replaceAll("Ann Online", ""));
      await seen(takeBack(env, p, 999_999));
      await seen(takeBack(env, p, "x"));
      await seen(takeBack(env, p, id));
      bodies.push(JSON.stringify(await ownLists(env)).replaceAll("Ann Online", ""));
      await dailyRun(env, 21);
    });
    expect(shows(bodies)).toEqual([]);
    expect(shows(lines)).toEqual([]);
    const stored = [...(await events(env, OWN_GIVEN)), ...(await events(env, TAKEN_BACK))];
    expect(stored).toHaveLength(2);
    const { rows } = await env.t.pglite.query("SELECT * FROM w2_own_copies_given");
    expect(rows).toHaveLength(2);
    expect(shows([JSON.stringify(stored), JSON.stringify(rows)])).toEqual([]);
    const mails = (await mailsOfA(env)).map((m) => m.bodyHtml);
    expect(shows(mails, PRIVATE)).toEqual([]);
  });

  it("it isn't in the export", async () => {
    const p = await annDiffers(env);
    await own(env, p);
    const { config } = env.t;
    const was = config.exportToken;
    const token = "synthetic-export-token-0123456789abcdef";
    config.exportToken = token;
    try {
      for (const name of ["payroll-runs", "contractor-payments", "tax-deposits", "tax-filings"]) {
        const res = await request(env, "GET", `/api/export/${name}?year=2026`, {
          headers: { authorization: `Bearer ${token}` },
        });
        expect([name, res.statusCode], res.body).toEqual([name, 200]);
        expect([name, /own_?cop|handed_?on/i.test(res.body)]).toEqual([name, false]);
      }
    } finally {
      config.exportToken = was;
    }
  });
});

describe("O. 10. a write fails", () => {
  /** One 500 with the fixed body, nothing stored, nothing told; then it works. */
  async function failsOnce(table: string, when: string, act: () => Promise<Res>): Promise<void> {
    const heal = await failWrite(env, table, "INSERT", when);
    let res: Res | undefined;
    const lines = await heard(async () => {
      try {
        res = await unchanged(env, act);
      } finally {
        await heal();
      }
    });
    expect([res?.statusCode, res?.json(), res?.headers["cache-control"]]).toEqual([
      500,
      { error: "internal_error" },
      "no-store",
    ]);
    const all = [res?.body ?? "", ...lines];
    expect(shows(all)).toEqual([]);
    expect(all.join("\n")).not.toMatch(/Failing row|synthetic failure|insert into/i);
    expect((await act()).statusCode).toBe(200);
  }
  const action = (name: string) => `NEW.action = '${name}'`;

  it.each([
    ["the row", "w2_own_copies_given", "true"],
    ["the event", "audit_events", action(OWN_GIVEN)],
  ])("%s of a record", async (_n, table, when) => {
    const p = await californian();
    await failsOnce(table, when, () => recordOwn(env, p));
    expect(await ownRows(env)).toHaveLength(1);
  });

  it.each([
    ["the row", "w2_own_copies_given", "true"],
    ["the event", "audit_events", action(TAKEN_BACK)],
  ])("%s of a taking back: the record stays", async (_n, table, when) => {
    const p = await californian();
    const id = await own(env, p);
    await failsOnce(table, when, async () => {
      expect((await kept(env, p))?.id).toBe(id);
      return takeBack(env, p, id);
    });
    expect(await kept(env, p)).toBeUndefined();
  });

  it("a table that has to be read is away: 500, fixed, not stored", async () => {
    const p = await californian();
    const id = await own(env, p);
    await env.t.pglite.exec("ALTER TABLE w2_own_copies_given RENAME TO away");
    try {
      for (const act of [() => recordOwn(env, p), () => takeBack(env, p, id)]) {
        const res = await act();
        expect([res.statusCode, res.json(), res.headers["cache-control"]]).toEqual([
          500,
          { error: "internal_error" },
          "no-store",
        ]);
      }
    } finally {
      await env.t.pglite.exec("ALTER TABLE away RENAME TO w2_own_copies_given");
    }
  });
});

it("O. 11. the W-3, the filing, the figures as filed and every copy given: not one byte", async () => {
  const p = await ann(env, [caRun()]);
  await typeNumber(env);
  await give(env, p, "employee_download");
  await filedThen(env, p);
  const TABLES = [
    "tax_filings",
    "w2_filed_figures",
    "w2_furnishings",
    "w2_furnished_figures",
    "payroll_runs",
    "payroll_entries",
    "tax_deposits",
    "email_outbox",
  ];
  const state = async () => {
    const out: unknown[] = [Buffer.from((await pdf(env, w3Url())).rawPayload).toString("hex")];
    for (const t of TABLES) {
      const { rows } = await env.t.pglite.query(
        `SELECT to_jsonb(x)::text AS j FROM ${t} x ORDER BY id`,
      );
      out.push([t, rows]);
    }
    return out;
  };
  const before = await state();
  const id = await own(env, p);
  expect(await state()).toEqual(before);
  await tookBack(env, p, id);
  expect(await state()).toEqual(before);
});
