/**
 * PAY-299 PR 2 — no EIN, ciphertext or digest leaves the server: not in an
 * answer, a log line, a console line, an audit event or a mail, also when a
 * write fails (a Drizzle error carries its parameters, a constraint error
 * the whole row). A failed save leaves nothing behind. payroll-calc-auditor,
 * fail-first on 3c5b1e5; the implementer may not edit this file. Synthetic
 * data only. "guard:" = green before the change too.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { annualTick } from "../src/payroll/scheduler.js";
import { type Env222, run, UNREADABLE } from "./pay-222-harness.js";
import { advanceClock, consoleOf } from "./pay-222-p2-pr1-harness.js";
import {
  noLogin,
  online,
  openFiling,
  packet,
  pdf,
  sha256,
  w3Url,
} from "./pay-222-p2-pr2-harness.js";
import {
  changeEin,
  companyEin,
  daily,
  digits,
  EIN_A,
  EIN_B,
  EIN_C,
  givePaper,
  storeCompanyEin,
} from "./pay-299-harness.js";
import {
  ADDRESS_NEW,
  ADDRESS_OLD,
  boot299b,
  everything,
  failWrite,
  filingId,
  NAME,
  postFile,
  put,
  reset299b,
  saveEin,
  storedEins,
  typo,
} from "./pay-299b-harness.js";
import { st } from "./w2-state-oracle.js";

const logs: string[] = [];
let env: Env222;
beforeAll(async () => {
  env = await boot299b(logs);
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset299b(env));

const NY = [run("2026-03", st("NY"))];
// Clock values are left out: their digits can contain an EIN's zeros by chance.
const clean = (l: string) => l.replace(/"(?:time|responseTime)":[\d.e-]+/g, '"clock":0');

/** Which secrets `texts` show, by name; never the value. */
async function leaked(texts: readonly string[], extra: readonly string[] = []): Promise<string[]> {
  const stored = [await companyEin(env), ...(await storedEins(env)).map((r) => r.ct), ...extra];
  const cts = stored.filter((c): c is string => c !== null);
  const named: [string, string][] = [
    ...[EIN_A, EIN_B, EIN_C].flatMap((e): [string, string][] => [
      [`EIN ${e.slice(-1)}`, e],
      [`digits ${e.slice(-1)}`, digits(e)],
    ]),
    ...cts.map((c): [string, string] => ["ciphertext", c]),
    ...cts.map((c): [string, string] => ["digest", sha256(c)]),
    ["a ciphertext", "enc:v1:"],
    ["the key of the digest", "einDigest"],
  ];
  return [...new Set(named.filter(([, v]) => texts.some((t) => t.includes(v))).map(([n]) => n))];
}

/** Everything a request writes to the log and the console while `fn` runs. */
async function heard(fn: () => Promise<unknown>): Promise<string[]> {
  const from = logs.length;
  const printed = await consoleOf(fn);
  expect(logs.length).toBeGreaterThan(from); // the log really is captured
  return [...logs.slice(from).map(clean), ...printed];
}

it("every kind of save, the daily step and a filing: nothing in answers, logs, audit events or mails", async () => {
  const texts: string[] = [];
  const keep = async (res: Promise<{ body: string }>) => void texts.push((await res).body);
  const old: string[] = [];
  const lines = await heard(async () => {
    const onl = await online(env, "Olga Online", NY);
    await daily(env);
    old.push((await companyEin(env)) as string);
    await keep(put(env, { ein: EIN_B })); // 409
    await keep(put(env, { ein: EIN_B, einChangeReason: "wrong" })); // 400
    await keep(put(env, { ein: `${EIN_B}9` })); // 400
    await keep(put(env, { ein: EIN_B, einChangeReason: "typed_wrong" }));
    await keep(put(env, { ein: EIN_B }));
    await daily(env);
    old.push((await companyEin(env)) as string);
    await storeCompanyEin(env, UNREADABLE);
    await keep(put(env, { ein: EIN_C })); // 409
    await keep(put(env, { ein: EIN_C, einChangeReason: "not_on_file" }));
    await daily(env);
    await keep(postFile(env, await filingId(env), "2027-01-05"));
    for (const url of [
      "/api/admin/company",
      "/api/admin/company/state-ids",
      "/api/admin/annual-forms/w2?year=2026",
      "/api/admin/tax-filings?year=2026",
      "/api/admin/audit/audit-events?limit=200",
    ]) {
      const res = await env.t.app.inject({ method: "GET", url, headers: env.admin });
      expect([url, res.statusCode]).toEqual([url, 200]);
      texts.push(res.body);
    }
    await keep(env.t.app.inject({ method: "GET", url: "/api/my/w2", headers: onl.session }));
  });
  for (const sql of [
    "SELECT before, after, entity, entity_id, action FROM audit_events",
    "SELECT subject, body_html FROM email_outbox",
  ]) {
    texts.push(JSON.stringify((await env.t.pglite.query(sql)).rows));
  }
  expect((await storedEins(env)).length).toBe(3);
  expect(await leaked([...texts, ...lines], old)).toEqual([]);
});

describe("a write of the save fails: 500, nothing saved, nothing shown; the next try works", () => {
  it.each([
    ["the first row of w2_eins", "w2_eins", "INSERT", "NEW.id % 2 = 1"],
    ["the second row of w2_eins", "w2_eins", "INSERT", "NEW.id % 2 = 0"],
    ["the company row", "company", "UPDATE", "true"],
    ["the audit event", "audit_events", "INSERT", "NEW.action = 'company.update'"],
  ] as const)("%s", async (_n, table, event, when) => {
    await givePaper(env, await noLogin(env, "Pat Paper", NY));
    const before = await everything(env);
    const heal = await failWrite(env, table, event, when);
    const body: string[] = [];
    let lines: string[];
    try {
      lines = await heard(async () => {
        const res = await put(env, { ein: EIN_B, einChangeReason: "typed_wrong" });
        expect(res.statusCode).toBe(500);
        body.push(res.body);
      });
    } finally {
      await heal();
    }
    expect(await everything(env)).toBe(before);
    expect({ answer: await leaked(body), log: await leaked(lines) }).toEqual({
      answer: [],
      log: [],
    });
    if (table === "company") {
      // Ruling 15: a fixed message, so no other parameter either.
      expect([...body, ...lines].filter((t) => t.includes(ADDRESS_OLD.line1))).toEqual([]);
    }
    expect(await typo(env, EIN_B)).toBe(true);
  });

  it.each([
    ["name and address", {}],
    ["with a new EIN", { ein: EIN_B }],
  ])("ruling 25, the audit event, %s: no name, address or masked EIN either", async (_n, extra) => {
    const before = await everything(env);
    const heal = await failWrite(env, "audit_events", "INSERT", "NEW.action = 'company.update'");
    const body: string[] = [];
    let lines: string[];
    try {
      lines = await heard(async () => {
        const res = await put(env, { legalName: "Renamed Corp", address: ADDRESS_NEW, ...extra });
        expect(res.statusCode).toBe(500);
        body.push(res.body);
      });
    } finally {
      await heal();
    }
    expect(await everything(env)).toBe(before);
    const shows = (texts: string[]) =>
      ["Fixture Way", "Springfield", "Renamed Corp", NAME, "••••"].filter((v) =>
        texts.some((t) => t.includes(v)),
      );
    expect({ answer: shows(body), log: shows(lines) }).toEqual({ answer: [], log: [] });
  });

  it("the mail about a new address: no name, address or contact either", async () => {
    await online(env, "Olga Online", NY);
    await env.t.pglite.query("UPDATE company SET w2_contact_address = NULL");
    const [contact] = (
      await env.t.pglite.query<{ email: string }>("SELECT w2_contact_email AS email FROM company")
    ).rows;
    const before = await everything(env);
    const heal = await failWrite(env, "email_outbox", "INSERT");
    const body: string[] = [];
    let lines: string[];
    try {
      lines = await heard(async () => {
        const res = await put(env, { address: ADDRESS_NEW });
        expect(res.statusCode).toBe(500);
        body.push(res.body);
      });
    } finally {
      await heal();
    }
    expect(await everything(env)).toBe(before);
    const secrets = [ADDRESS_NEW.line1, NAME, contact?.email ?? "no contact"];
    const shows = (texts: string[]) => secrets.filter((v) => texts.some((t) => t.includes(v)));
    expect({ answer: shows(body), log: shows(lines) }).toEqual({ answer: [], log: [] });
  });

  it("the company row, name and address only: the same", async () => {
    const heal = await failWrite(env, "company", "UPDATE");
    const texts: string[] = [];
    try {
      texts.push(
        ...(await heard(async () => {
          const res = await put(env, { address: ADDRESS_NEW });
          expect(res.statusCode).toBe(500);
          texts.push(res.body);
        })),
      );
    } finally {
      await heal();
    }
    expect(texts.filter((t) => /Fixture Way/.test(t))).toEqual([]);
    expect(await leaked(texts)).toEqual([]);
  });
});

describe("freezing a W-2's figures fails after a change", () => {
  const failing = () => failWrite(env, "w2_furnished_figures", "INSERT");

  it("while it is printed: nothing shown, no copy recorded", async () => {
    const id = await noLogin(env, "Pat Paper", NY);
    await changeEin(env, EIN_B); // written by hand: red on the freeze, not on the save
    const heal = await failing();
    const body: string[] = [];
    let lines: string[];
    try {
      lines = await heard(async () => {
        const res = await pdf(env, packet(id));
        expect(res.statusCode).toBeGreaterThanOrEqual(400);
        body.push(res.body);
      });
    } finally {
      await heal();
    }
    const { rows } = await env.t.pglite.query("SELECT 1 FROM w2_furnishings");
    expect(rows).toEqual([]);
    expect({ answer: await leaked(body), log: await leaked(lines) }).toEqual({
      answer: [],
      log: [],
    });
    expect((await pdf(env, packet(id))).statusCode).toBe(200);
  });

  it("guard: in the daily step: only an error class is written to the console", async () => {
    await online(env, "Olga Online", NY);
    await daily(env);
    await changeEin(env, EIN_B);
    const heal = await failing();
    if (vi.isFakeTimers()) advanceClock();
    let lines: string[];
    try {
      lines = await consoleOf(() => annualTick(env.deps));
    } finally {
      await heal();
    }
    expect(lines.some((l) => /fail/i.test(l))).toBe(true);
    expect(await leaked(lines)).toEqual([]);
  });
});

it("guard: recording the figures as filed fails: nothing shown, nothing filed", async () => {
  await noLogin(env, "Pat Paper", NY);
  await saveEin(env, EIN_B);
  const id = await filingId(env);
  const { worksheetHash } = await openFiling(env, id);
  const before = await everything(env);
  const heal = await failWrite(env, "w2_filed_figures", "INSERT");
  const body: string[] = [];
  let lines: string[];
  try {
    lines = await heard(async () => {
      const res = await postFile(env, id, "2027-01-05", worksheetHash);
      expect(res.statusCode).toBeGreaterThanOrEqual(400);
      body.push(res.body);
    });
  } finally {
    await heal();
  }
  expect(await everything(env)).toBe(before);
  expect(await leaked([...body, ...lines])).toEqual([]);
  expect((await pdf(env, w3Url())).statusCode).toBe(200);
});
