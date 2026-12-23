/**
 * PAY-294: typing the state account number an employee's W-2 already shows
 * must not correct that W-2. Server suite, written before the change (against
 * origin/main 8ac60ea) by the payroll-calc-auditor; the implementer may not
 * edit this file. Synthetic data only (EIN prefix 00, never issued).
 *
 * Expected values come from the ticket's spec ("Rules" and "Expected
 * results"), and the W-2 hashes from the auditor's own oracle
 * (pay-223-harness.ts), never from the code under test. Tests named "guard:"
 * describe behaviour that must not change; they pass before the change too.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { decryptField, encryptField, isEncrypted } from "../src/crypto/field-encryption.js";
import { corruptEin, EIN, type Env222, run, UNREADABLE } from "./pay-222-harness.js";
import { consoleOf, notices } from "./pay-222-p2-pr1-harness.js";
import {
  bootPr2,
  CA_AMOUNTS,
  CA_ID,
  caRun,
  corruptNumber,
  filingRow,
  held,
  holdFor,
  mails,
  markFiled,
  noLogin,
  online,
  packet,
  paper,
  pdf,
  type Person,
  release,
  RELEASED_CA,
  removeNumber,
  resetPr2,
  sha256,
  w2Row,
} from "./pay-222-p2-pr2-harness.js";
import {
  expBox15,
  expFrozen,
  expHash,
  frozenRows,
  furnRows,
  type Ids,
  insertFrozen,
  insertRawFurnishing,
  markedPages,
  pageStrings,
} from "./pay-223-harness.js";
import { filedRows } from "./pay-236-harness.js";
import { enterStateId, federalConfig, setEin } from "./w2-state-harness.js";
import { type FxRun, monthly, st } from "./w2-state-oracle.js";

const OTHER_CA = "77665545";
const NC_ID = "918273645";
/** The nine digits of the synthetic EIN 00-0000001. */
const EIN_DIGITS = "000000001";

const logs: string[] = [];
let env: Env222;
beforeAll(async () => {
  env = await bootPr2(logs);
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => {
  await resetPr2(env);
  await env.t.pglite.exec("DELETE FROM audit_events WHERE entity = 'company_state_id'");
});

// ------------------------------------------------------------------ helpers

interface Audit {
  action: string;
  entity_id: string;
  before: unknown;
  after: unknown;
}
/** Every audit event of the state account numbers, in order. */
async function audits(): Promise<Audit[]> {
  const { rows } = await env.t.pglite.query<Audit>(
    `SELECT action, entity_id, before, after FROM audit_events
      WHERE entity = 'company_state_id' ORDER BY id`,
  );
  return rows;
}
const setAudits = async () => (await audits()).filter((a) => a.action === "company.state_id.set");

interface SaveOpts {
  state?: string;
  year?: number;
}
const put = (typed: string, { state = "CA", year = 2026 }: SaveOpts = {}) =>
  env.t.app.inject({
    method: "PUT",
    url: `/api/admin/company/state-ids/${state}`,
    headers: env.admin,
    payload: { stateId: typed, fromTaxYear: year },
  });

/**
 * Type the number on Config → Company: 200, and neither the answer, a server
 * log line, a console line nor any audit row holds the number, a stored
 * ciphertext or a digest. Returns `unchanged`.
 */
async function save(typed: string, opts: SaveOpts = {}): Promise<boolean> {
  const from = logs.length;
  let res: Awaited<ReturnType<typeof put>> | undefined;
  const printed = await consoleOf(async () => {
    res = await put(typed, opts);
  });
  if (!res) throw new Error("no answer");
  expect(res.statusCode, res.body).toBe(200);
  // Clock values are left out: their digits can contain the EIN's zeros by chance.
  const logged = logs
    .slice(from)
    .map((l) => l.replace(/"(?:time|responseTime)":[\d.e-]+/g, '"clock":0'));
  expect(logged.length).toBeGreaterThan(0); // the log really is captured
  for (const text of [res.body, JSON.stringify(await audits()), ...logged, ...printed]) {
    expect(text).not.toContain(typed);
    expect(text).not.toContain(typed.replace(/\D/g, ""));
    expect(text).not.toMatch(/enc:v1:|[0-9a-f]{64}/);
  }
  const body = res.json() as { stateId: { idMasked: string }; unchanged: boolean };
  expect(body.stateId.idMasked).toBe(`••••${typed.slice(-4)}`);
  return body.unchanged;
}

/** The state's stored rows: [from year, ciphertext]. */
async function stored(state = "CA"): Promise<[number, string][]> {
  const { rows } = await env.t.pglite.query<{ y: number; ct: string }>(
    `SELECT from_tax_year AS y, state_id AS ct FROM company_state_ids
      WHERE state_code = $1 ORDER BY from_tax_year`,
    [state],
  );
  return rows.map((r) => [r.y, r.ct]);
}
async function ctOf(state = "CA", year = 2026): Promise<string> {
  const row = (await stored(state)).find(([y]) => y === year);
  if (!row) throw new Error(`no ${state} number from ${year}`);
  return row[1];
}
const encrypt = (plain: string, key = env.t.config.encryptionKey) => encryptField(plain, key);
const decrypt = (ct: string) => decryptField(ct, env.t.config.encryptionKey);

/** Store a value as the state's row, as is. */
async function storeRaw(value: string, state = "CA", year = 2026): Promise<void> {
  await env.t.pglite.query(
    `INSERT INTO company_state_ids (company_id, state_code, from_tax_year, state_id, created_by)
     VALUES ($1, $2, $3, $4, 'test')`,
    [env.companyId, state, year, value],
  );
}

/** Two days of the W-2 steps, in the scheduler's order. */
async function ticks(first = 6): Promise<void> {
  const { reconcileW2Furnishings } = await import("../src/filings/w2-furnish.js");
  for (const day of [first, first + 1]) {
    const today = `2027-01-${String(day).padStart(2, "0")}`;
    await reconcileW2Furnishings(env.deps, { today });
    await notices(env.deps, today);
  }
}

const furn = async (id: number) =>
  (await furnRows(env as never, id, 2026)).map((r) => [r.method, r.corrected, r.boxes_hash]);
const givePaper = async (id: number) => {
  const res = await env.t.app.inject({
    method: "POST",
    url: `/api/admin/annual-forms/w2/${id}/furnished-on-paper?year=2026`,
    headers: env.admin,
  });
  expect(res.statusCode, res.body).toBe(200);
};

interface Given {
  onl: Person;
  pap: Omit<Person, "session">;
}
/** One employee given the W-2 online and one on paper, with what is on file now. */
async function giveOut(runs: readonly FxRun[], ids: Ids): Promise<Given> {
  const onl = await online(env, "Olga Online", runs);
  const pap = await paper(env, "Pat Paper", runs);
  await notices(env.deps);
  await givePaper(pap.employeeId);
  expect(await furn(onl.employeeId)).toEqual([
    ["portal_notice", false, expHash(onl.employeeId, runs, 2026, ids)],
  ]);
  expect(await furn(pap.employeeId)).toEqual([
    ["paper_handed", false, expHash(pap.employeeId, runs, 2026, ids)],
  ]);
  return { onl, pap };
}

/** What reached the two employees since: rows, "changed" mails, the admin list's flag. */
async function reached({ onl, pap }: Given) {
  const of = async (p: { employeeId: number; userId: string }) => ({
    rows: (await furn(p.employeeId)).length,
    changedMails: (await mails(env, p.userId, "w2_changed")).length,
    toFurnish: (await w2Row(env, p.employeeId)).correctionToFurnish,
    blocked: (await held(env, p.employeeId))[0],
  });
  return { online: await of(onl), paper: await of(pap) };
}
const STILL = { rows: 1, changedMails: 0, toFurnish: false, blocked: false };
const NOTHING = { online: STILL, paper: STILL };
/** The online copy is corrected and mailed; the paper one is flagged (and mailed a courtesy note). */
async function expectCorrected(g: Given, runs: readonly FxRun[], ids: Ids): Promise<void> {
  const id = g.onl.employeeId;
  expect((await furn(id)).slice(1)).toEqual([
    ["portal_notice", true, expHash(id, runs, 2026, ids)],
  ]);
  const got = await reached(g);
  expect(got.online).toEqual({ ...STILL, rows: 2, changedMails: 1 });
  expect([got.paper.rows, got.paper.toFurnish]).toEqual([1, true]);
}

/** The online employee's current W-2 and version 1: the box 15 number, and no CORRECTED mark. */
async function expectPrints(p: Person, number: string, amounts: readonly string[]) {
  for (const url of ["/api/my/w2/2026/pdf?version=1", "/api/my/w2/2026/pdf"]) {
    const res = await pdf(env, url, p.session);
    expect(res.statusCode, `${url} ${res.body.slice(0, 80)}`).toBe(200);
    expect([url, await markedPages(res.rawPayload)]).toEqual([url, []]);
    expect((await pageStrings(res.rawPayload))[0]).toEqual(
      expect.arrayContaining([number, ...amounts]),
    );
  }
}

const LOST = [
  ["removed", removeNumber, null],
  ["unreadable", corruptNumber, { idMasked: "••••" }],
  // Replaced by a value box 15 has no room for, which holds the W-2s too.
  ["too long", (e: Env222) => holdFor(e, "state_id_too_long"), { idMasked: "••••1234" }],
] as const;

// ------------------------------------------------------------------ the same number again

describe("the number the W-2s show is typed again", () => {
  it.each(LOST)(
    "number %s, then typed again: same digest, no new row, mail or 'corrected copy needed', and the PDFs still print it",
    async (_n, lose, before) => {
      await save(CA_ID);
      const ct = await ctOf();
      const g = await giveOut([caRun()], { CA: { source: "entered", ct } });
      await lose(env);
      expect(await save(CA_ID)).toBe(false);
      expect((await w2Row(env, g.pap.employeeId)).correctionToFurnish).toBe(false);
      await ticks();
      expect(await reached(g)).toEqual(NOTHING);
      expect(sha256(await ctOf())).toBe(sha256(ct));
      expect((await setAudits()).at(-1)).toEqual({
        action: "company.state_id.set",
        entity_id: "CA:2026",
        before,
        after: { idMasked: "••••5544" },
      });
      await expectPrints(g.onl, CA_ID, CA_AMOUNTS);
      const copy = await pdf(env, packet(g.pap.employeeId));
      expect(await markedPages(copy.rawPayload)).toEqual([]);
      expect((await pageStrings(copy.rawPayload))[0]).toContain(CA_ID);
    },
  );

  it("(a) a wrong number is saved over the right one, then the right one, before the daily step: no correction", async () => {
    await save(CA_ID);
    const ct = await ctOf();
    const g = await giveOut([caRun()], { CA: { source: "entered", ct } });
    await save(OTHER_CA);
    expect(await save(CA_ID)).toBe(false);
    await ticks();
    expect(await reached(g)).toEqual(NOTHING);
    expect(await ctOf()).toBe(ct);
  });

  it("(a) a wrong number went out as a CORRECTED copy, then the right one: one more CORRECTED copy, with the first digest", async () => {
    const runs = [caRun()];
    await save(CA_ID);
    const ids: Ids = { CA: { source: "entered", ct: await ctOf() } };
    const g = await giveOut(runs, ids);
    await save(OTHER_CA);
    const wrong: Ids = { CA: { source: "entered", ct: await ctOf() } };
    await ticks(6);
    await expectCorrected(g, runs, wrong);
    await save(CA_ID);
    await ticks(8);
    const id = g.onl.employeeId;
    expect(await furn(id)).toEqual([
      ["portal_notice", false, expHash(id, runs, 2026, ids)],
      ["portal_notice", true, expHash(id, runs, 2026, wrong)],
      ["portal_notice", true, expHash(id, runs, 2026, ids)],
    ]);
    // The paper employee never got the wrong copy, so they are owed nothing.
    expect((await w2Row(env, g.pap.employeeId)).correctionToFurnish).toBe(false);
  });

  it("(c) the save is repeated: unchanged, nothing written, one audit event in total", async () => {
    await save(CA_ID);
    const ct = await ctOf();
    await giveOut([caRun()], { CA: { source: "entered", ct } });
    await removeNumber(env);
    await env.t.pglite.exec("DELETE FROM audit_events WHERE entity = 'company_state_id'");
    const snapshot = async () =>
      (await env.t.pglite.query("SELECT * FROM company_state_ids ORDER BY id")).rows;
    expect(await save(CA_ID)).toBe(false);
    const after = await snapshot();
    expect([await save(CA_ID), await save(CA_ID)]).toEqual([true, true]);
    expect(await snapshot()).toEqual(after);
    expect((await audits()).length).toBe(1);
    expect(await ctOf()).toBe(ct);
  });

  it("guard: a different number typed after the removal: CORRECTED", async () => {
    const runs = [caRun()];
    await save(CA_ID);
    const g = await giveOut(runs, { CA: { source: "entered", ct: await ctOf() } });
    await removeNumber(env);
    expect(await save(OTHER_CA)).toBe(false);
    await ticks();
    await expectCorrected(g, runs, { CA: { source: "entered", ct: await ctOf() } });
  });
});

// ------------------------------------------------------------------ releases

describe("with a release", () => {
  it("(g) two states removed, one released, the other's same number typed: the given W-2 stays in force", async () => {
    const runs = [caRun(), run("2026-05", st("NC"))];
    await save(CA_ID);
    await save(NC_ID, { state: "NC" });
    const nc = await ctOf("NC");
    const g = await giveOut(runs, {
      CA: { source: "entered", ct: await ctOf() },
      NC: { source: "entered", ct: nc },
    });
    await removeNumber(env);
    await removeNumber(env, "NC");
    await release(env);
    expect(await save(NC_ID, { state: "NC" })).toBe(false);
    await ticks();
    expect(await reached(g)).toEqual(NOTHING);
    expect(await ctOf("NC")).toBe(nc);
    await expectPrints(g.onl, CA_ID, ["CA", "NC", NC_ID]);
  });

  it("guard: the given W-2 has the number blank, then the number is typed: CORRECTED", async () => {
    const runs = [caRun()];
    const onl = await online(env, "Olga Online", runs);
    const pap = await paper(env, "Pat Paper", runs);
    await release(env);
    await givePaper(pap.employeeId);
    expect(await furn(onl.employeeId)).toEqual([
      ["portal_notice", false, expHash(onl.employeeId, runs, 2026)],
    ]);
    await save(CA_ID);
    await ticks();
    await expectCorrected({ onl, pap }, runs, { CA: { source: "entered", ct: await ctOf() } });
  });

  it("the same number is reused while a release applies: an audit event is written and the release ends for good", async () => {
    await save(CA_ID);
    const ct = await ctOf();
    const g = await giveOut([caRun()], { CA: { source: "entered", ct } });
    const nell = await noLogin(env, "Nell New", [caRun("2026-05")]);
    await removeNumber(env);
    await release(env);
    expect(await held(env, nell)).toEqual([false, [RELEASED_CA]]);
    const before = (await setAudits()).length;
    expect(await save(CA_ID)).toBe(false);
    expect((await setAudits()).length).toBe(before + 1);
    expect(await ctOf()).toBe(ct);
    expect(await held(env, nell)).toEqual([false, []]);
    await ticks();
    expect(await reached(g)).toEqual(NOTHING);
    await removeNumber(env);
    expect(await held(env, nell)).toEqual([true, ["block missing_state_id CA"]]);
  });
});

// ------------------------------------------------------------------ start years

describe("the same number under another start year", () => {
  it("(e) 2027 W-2s given with the number used from 2026, the same number saved from 2027: no correction; another number: correction", async () => {
    await federalConfig(env, 2027);
    const runs = [monthly("2027-03", st("CA"), 18_731)];
    await save(CA_ID);
    const ids: Ids = { CA: { source: "entered", ct: await ctOf() } };
    const id = await noLogin(env, "Fay Future", runs);
    const figures = expFrozen(runs, 2027, ids);
    const hash = expHash(id, runs, 2027, ids);
    await insertFrozen(env as never, {
      employeeId: id,
      taxYear: 2027,
      version: 2,
      hash,
      figures,
      box15: expBox15(figures, ids),
    });
    await insertRawFurnishing(env as never, {
      employeeId: id,
      taxYear: 2027,
      hash,
      method: "paper_handed",
    });
    const owed = async () => (await w2Row(env, id, 2027)).correctionToFurnish;
    expect(await owed()).toBe(false);
    expect(await save(CA_ID, { year: 2027 })).toBe(false);
    expect(await owed()).toBe(false);
    expect((await stored()).map(([y]) => y)).toEqual([2026, 2027]);
    await save(OTHER_CA, { year: 2027 });
    expect(await owed()).toBe(true);
  });

  it("no W-2 given yet: the row of the other start year is reused, with an audit event", async () => {
    await save(CA_ID, { year: 2027 });
    const ct = await ctOf("CA", 2027);
    expect(await save(CA_ID, { year: 2029 })).toBe(false);
    expect(await save(CA_ID)).toBe(false); // an earlier year too
    expect(await stored()).toEqual([
      [2026, ct],
      [2027, ct],
      [2029, ct],
    ]);
    expect((await setAudits()).map((a) => [a.entity_id, a.before])).toEqual([
      ["CA:2027", null],
      ["CA:2029", null],
      ["CA:2026", null],
    ]);
  });

  it("guard: (e) a number saved from 2027 leaves the 2026 W-2s alone", async () => {
    await save(CA_ID);
    const g = await giveOut([caRun()], { CA: { source: "entered", ct: await ctOf() } });
    await save(OTHER_CA, { year: 2027 });
    await ticks();
    expect(await reached(g)).toEqual(NOTHING);
  });
});

// ------------------------------------------------------------------ the EIN default

describe.each([
  ["NY", "00000000222", "00000000101"],
  ["IL", "000000001222", "000000001000"],
])("the EIN typed for %s", (state, wrong, suffixed) => {
  const runs = [run("2026-03", st(state))];
  const onDefault: Ids = { [state]: { source: "ein_default" } };
  const lineSource = async (id: number) =>
    ((await w2Row(env, id)).stateLines as { stateIdSource: string | null }[]).map(
      (l) => l.stateIdSource,
    );

  it("on the default, W-2 given: no row, no audit event, unchanged, no correction", async () => {
    const g = await giveOut(runs, onDefault);
    expect([await save(EIN_DIGITS, { state }), await save(EIN, { state })]).toEqual([true, true]);
    expect([await stored(state), await audits()]).toEqual([[], []]);
    await ticks();
    expect(await reached(g)).toEqual(NOTHING);
    await expectPrints(g.onl, EIN_DIGITS, [state]);
  });

  it.each([
    ["a wrong number", () => save(wrong, { state }), `••••${wrong.slice(-4)}`],
    ["an unreadable number", () => storeRaw(UNREADABLE, state), "••••"],
  ] as const)(
    "%s on file, then the EIN, W-2 given earlier with the default: the row is deleted with an audit event, no correction",
    async (_n, spoil, maskedBefore) => {
      const g = await giveOut(runs, onDefault);
      await spoil();
      const n = (await audits()).length;
      expect(await save(EIN_DIGITS, { state })).toBe(false);
      expect(await stored(state)).toEqual([]);
      expect((await audits()).slice(n)).toEqual([
        {
          action: "company.state_id.set",
          entity_id: `${state}:2026`,
          before: { idMasked: maskedBefore },
          after: { idMasked: "••••0001" },
        },
      ]);
      expect(await save(EIN_DIGITS, { state })).toBe(true);
      expect((await audits()).length).toBe(n + 1);
      await ticks();
      expect(await reached(g)).toEqual(NOTHING);
      expect(await lineSource(g.onl.employeeId)).toEqual(["ein_default"]);
      await expectPrints(g.onl, EIN_DIGITS, [state]);
    },
  );

  it("guard: EIN + suffix is another number: CORRECTED", async () => {
    const g = await giveOut(runs, onDefault);
    expect(await save(suffixed, { state })).toBe(false);
    await ticks();
    await expectCorrected(g, runs, { [state]: { source: "entered", ct: await ctOf(state) } });
  });

  it("a later row does not matter; an earlier one does: then the EIN is stored as a number", async () => {
    await save(suffixed, { state, year: 2028 });
    expect(await save(EIN_DIGITS, { state })).toBe(true);
    expect((await stored(state)).map(([y]) => y)).toEqual([2028]);
    // From 2029 on, the default cannot apply: without a row box 15 would show the 2028 number.
    expect(await save(EIN_DIGITS, { state, year: 2029 })).toBe(false);
    expect((await stored(state)).map(([y, ct]) => [y, decrypt(ct)])).toEqual([
      [2028, suffixed],
      [2029, EIN_DIGITS],
    ]);
    expect(await save(EIN_DIGITS, { state, year: 2029 })).toBe(true);
    expect((await setAudits()).map((a) => a.entity_id)).toEqual([`${state}:2028`, `${state}:2029`]);
  });

  it("guard: rule 1 goes first: a row that already holds the EIN stays, with its W-2s", async () => {
    await enterStateId(env, state, EIN_DIGITS); // as v1.37.0 stored it
    const before = await stored(state);
    const g = await giveOut(runs, {
      [state]: { source: "entered", ct: await ctOf(state) },
    });
    expect(await save(EIN_DIGITS, { state })).toBe(true);
    expect([await stored(state), await audits()]).toEqual([before, []]);
    await ticks();
    expect(await reached(g)).toEqual(NOTHING);
  });

  it("rule 2 goes before rule 3: W-2s corrected to the default are not corrected again by a reused EIN ciphertext", async () => {
    await enterStateId(env, state, EIN_DIGITS);
    const g = await giveOut(runs, {
      [state]: { source: "entered", ct: await ctOf(state) },
    });
    await removeNumber(env, state);
    await ticks(6); // the default applies now: as today, a corrected copy
    expect((await furn(g.onl.employeeId)).length).toBe(2);
    expect(await save(EIN_DIGITS, { state })).toBe(true);
    await ticks(8);
    expect((await furn(g.onl.employeeId)).length).toBe(2);
    expect(await stored(state)).toEqual([]);
  });

  // The exception to rule 2: the newest given copy that shows the EIN has it as an entered number.
  it.each([
    ["removed", () => removeNumber(env, state), null],
    ["replaced by a wrong number", () => save(wrong, { state }), `••••${wrong.slice(-4)}`],
    ["unreadable", () => corruptNumber(env, state), "••••"],
  ] as const)(
    "W-2 given with the EIN as an entered number, then %s, then the EIN typed again: the same ciphertext, no correction",
    async (_n, lose, maskedBefore) => {
      await enterStateId(env, state, EIN_DIGITS); // as v1.37.0 stored it
      const ct = await ctOf(state);
      const g = await giveOut(runs, { [state]: { source: "entered", ct } });
      await lose();
      const n = (await audits()).length;
      expect(await save(EIN_DIGITS, { state })).toBe(false);
      expect(await stored(state)).toEqual([[2026, ct]]);
      expect((await audits()).slice(n)).toEqual([
        {
          action: "company.state_id.set",
          entity_id: `${state}:2026`,
          before: maskedBefore === null ? null : { idMasked: maskedBefore },
          after: { idMasked: "••••0001" },
        },
      ]);
      expect(await save(EIN_DIGITS, { state })).toBe(true);
      expect((await audits()).length).toBe(n + 1);
      await ticks();
      expect(await reached(g)).toEqual(NOTHING);
      await expectPrints(g.onl, EIN_DIGITS, [state]);
    },
  );

  it.each([
    ["the entered number", true],
    ["the default", false],
  ] as const)(
    "accepted limit: mixed copies, the newest shows %s: that one is kept, the other is corrected",
    async (_n, enteredIsNewest) => {
      const give = async (name: string, ids: Ids) => {
        const id = await noLogin(env, name, runs);
        await givePaper(id);
        expect(await furn(id)).toEqual([["paper_handed", false, expHash(id, runs, 2026, ids)]]);
        return id;
      };
      const giveDefault = () => give("Dee Fault", onDefault);
      const giveEntered = async () => {
        await enterStateId(env, state, EIN_DIGITS);
        const id = await give("Enn Tered", {
          [state]: { source: "entered", ct: await ctOf(state) },
        });
        await removeNumber(env, state);
        return id;
      };
      const older = await (enteredIsNewest ? giveDefault() : giveEntered());
      const newest = await (enteredIsNewest ? giveEntered() : giveDefault());
      expect(await save(EIN_DIGITS, { state })).toBe(!enteredIsNewest);
      expect((await stored(state)).length).toBe(enteredIsNewest ? 1 : 0);
      const owed = async (id: number) => (await w2Row(env, id)).correctionToFurnish;
      expect([await owed(older), await owed(newest)]).toEqual([true, false]);
    },
  );

  it("the entered EIN was given, a wrong number went out online only, then the EIN: the paper copy with the EIN stays", async () => {
    await enterStateId(env, state, EIN_DIGITS); // as v1.37.0 stored it
    const ids: Ids = { [state]: { source: "entered", ct: await ctOf(state) } };
    const g = await giveOut(runs, ids);
    await save(wrong, { state });
    const wrongIds: Ids = { [state]: { source: "entered", ct: await ctOf(state) } };
    await ticks(6);
    await expectCorrected(g, runs, wrongIds);
    const paperMails = (await mails(env, g.pap.userId, "w2_changed")).length;
    expect(await save(EIN_DIGITS, { state })).toBe(false);
    expect(await stored(state)).toEqual([[2026, ids[state]?.ct]]);
    await ticks(8);
    // Online: the wrong copy is corrected back. Paper: never left the right number.
    const id = g.onl.employeeId;
    expect((await furn(id)).slice(1)).toEqual([
      ["portal_notice", true, expHash(id, runs, 2026, wrongIds)],
      ["portal_notice", true, expHash(id, runs, 2026, ids)],
    ]);
    expect((await furn(g.pap.employeeId)).length).toBe(1);
    expect((await w2Row(env, g.pap.employeeId)).correctionToFurnish).toBe(false);
    expect((await mails(env, g.pap.userId, "w2_changed")).length).toBe(paperMails);
  });

  // A copy with figures the employee already had gets a furnishing row but no
  // new frozen row, so the newest frozen row is not the copy they hold.
  describe("the W-2 went back to figures given before", () => {
    const give = async (id: number, ids: Ids) => {
      await givePaper(id);
      expect((await furn(id)).at(-1)?.[2]).toBe(expHash(id, runs, 2026, ids));
    };
    const owed = async (id: number) => (await w2Row(env, id)).correctionToFurnish;
    const expectBack = async (id: number) => {
      expect((await furn(id)).length).toBe(3);
      expect((await frozenRows(env as never, id)).length).toBe(2);
      expect(await owed(id)).toBe(false);
    };

    it("default, entered EIN, default; the EIN typed: the default stays, no correction", async () => {
      const id = await noLogin(env, "Dee Fault", runs);
      await give(id, onDefault);
      await enterStateId(env, state, EIN_DIGITS); // as v1.37.0 stored it
      await give(id, { [state]: { source: "entered", ct: await ctOf(state) } });
      await removeNumber(env, state);
      await give(id, onDefault);
      await expectBack(id);
      expect(await save(EIN_DIGITS, { state })).toBe(true);
      expect(await stored(state)).toEqual([]);
      expect(await owed(id)).toBe(false);
      await ticks();
      expect((await furn(id)).length).toBe(3);
    });

    it("entered EIN, EIN + suffix, entered EIN, then removed; the EIN typed: the same ciphertext, no correction", async () => {
      const id = await noLogin(env, "Enn Tered", runs);
      await enterStateId(env, state, EIN_DIGITS);
      const ct = await ctOf(state);
      const entered: Ids = { [state]: { source: "entered", ct } };
      await give(id, entered);
      await save(suffixed, { state });
      await give(id, { [state]: { source: "entered", ct: await ctOf(state) } });
      expect(await save(EIN_DIGITS, { state })).toBe(false); // the first copy still shows the EIN
      expect(await ctOf(state)).toBe(ct);
      await give(id, entered);
      await expectBack(id);
      await removeNumber(env, state);
      expect(await save(EIN_DIGITS, { state })).toBe(false);
      expect(await stored(state)).toEqual([[2026, ct]]);
      expect(await owed(id)).toBe(false);
      await ticks();
      expect((await furn(id)).length).toBe(3);
    });
  });

  describe("which given copy decides", () => {
    const BLANK = Symbol("box 15 left blank");
    /**
     * A copy of `year` given on paper: one line, for `on`, and the ciphertext
     * frozen next to it (null = the EIN default).
     */
    const lineId = (ct: unknown): Ids[string] => {
      if (ct === BLANK) return { source: null };
      if (ct === null) return { source: "ein_default" };
      return { source: "entered", ct: typeof ct === "string" ? ct : "not a string" };
    };
    const copy = async (year: number, ct: unknown, on = state) => {
      const id = lineId(ct);
      const employeeId = await noLogin(env, "Fix Ture", []);
      const hash = nextHash();
      await insertFrozen(env as never, {
        employeeId,
        taxYear: year,
        version: 2,
        hash,
        figures: expFrozen([monthly(`${year}-03`, st(on), 1_000)], year, { [on]: id }),
        box15: id?.source !== "entered" ? null : ({ [on]: ct } as Record<string, string>),
      });
      await insertRawFurnishing(env as never, {
        employeeId,
        taxYear: year,
        hash,
        method: "paper_handed",
      });
    };
    const expectDefault = async (year = 2026) => {
      expect(await save(EIN_DIGITS, { state, year })).toBe(true);
      expect((await stored(state)).some(([y]) => y === year)).toBe(false);
    };
    const expectReused = async (ct: string, year = 2026) => {
      expect(await save(EIN_DIGITS, { state, year })).toBe(false);
      expect(await ctOf(state, year)).toBe(ct);
    };

    it("a copy of a year before the target does not count: neither for the entered number nor for the default", async () => {
      const ct = encrypt(EIN_DIGITS);
      await copy(2026, ct);
      await expectDefault(2027); // no covered copy at all
      await copy(2027, null);
      await copy(2026, encrypt(EIN_DIGITS));
      await expectDefault(2027);
      await copy(2027, ct);
      await copy(2026, null);
      // Rule 3 then takes the newest ciphertext of the number, whatever its year.
      await expectReused(ct, 2027);
    });

    it("a copy from the state's next row on does not count; the year before it does", async () => {
      await storeRaw(encrypt(suffixed), state, 2028);
      await copy(2028, encrypt(EIN_DIGITS));
      await expectDefault();
      await copy(2026, null);
      await copy(2029, encrypt(EIN_DIGITS));
      await expectDefault();
      const ct = encrypt(EIN_DIGITS);
      await copy(2027, ct); // the last covered year
      await copy(2028, null);
      await expectReused(ct);
    });

    it("two later rows: the first one ends the years covered, so a copy between them does not count", async () => {
      await storeRaw(encrypt(suffixed), state, 2028);
      await storeRaw(encrypt(wrong), state, 2030);
      await copy(2029, encrypt(EIN_DIGITS));
      await expectDefault();
      expect((await stored(state)).map(([y]) => y)).toEqual([2028, 2030]);
      expect(await audits()).toEqual([]);
    });

    it("with no later row, a copy of any later year counts", async () => {
      const ct = encrypt(EIN_DIGITS);
      await copy(2026, null);
      await copy(2031, ct);
      await expectReused(ct);
    });

    describe.each([
      ["damaged", () => UNREADABLE],
      ["encrypted with another key", () => encrypt(EIN_DIGITS, "another synthetic key")],
      ["the prefix alone", () => "enc:v1:"],
      ["unprefixed", () => EIN_DIGITS],
      ["a JSON number", () => 1],
      ["a valid ciphertext with = appended", () => `${encrypt(EIN_DIGITS)}=`],
      ["an array", () => [EIN_DIGITS]],
      ["another number", () => encrypt(suffixed)],
      ["blank", () => BLANK],
    ] as const)("the newest copy's number is %s: it is skipped", (_n, bad) => {
      it("an older copy with the entered EIN decides: its ciphertext is reused", async () => {
        const ct = encrypt(EIN_DIGITS);
        await copy(2026, null);
        await copy(2026, ct);
        await copy(2026, bad());
        await expectReused(ct);
      });

      it("an older copy on the default decides: nothing is written", async () => {
        await copy(2026, encrypt(EIN_DIGITS));
        await copy(2026, null);
        await copy(2026, bad());
        await expectDefault();
        expect(await audits()).toEqual([]);
      });

      it("no copy shows the EIN: the default applies, nothing is written", async () => {
        await copy(2026, bad());
        await expectDefault();
        expect(await audits()).toEqual([]);
      });
    });

    it("a newer copy with no line for this state does not count, whatever it shows", async () => {
      const ct = encrypt(EIN_DIGITS);
      await copy(2026, null);
      await copy(2026, encrypt(EIN_DIGITS), "NC"); // the same nine digits, another state
      await expectDefault();
      await copy(2026, ct);
      await copy(2026, encrypt(OTHER_CA), "CA");
      await copy(2026, null, state === "NY" ? "IL" : "NY");
      await expectReused(ct);
    });
  });

  it.each([
    ["unreadable", () => corruptEin(env)],
    ["missing", () => setEin(env, null)],
  ] as const)("guard: the company's EIN is %s: the typed number is stored", async (_n, lose) => {
    await lose();
    expect(await save(EIN_DIGITS, { state })).toBe(false);
    expect((await stored(state)).map(([y, ct]) => [y, isEncrypted(ct), decrypt(ct)])).toEqual([
      [2026, true, EIN_DIGITS],
    ]);
  });

  it("guard: the filed-year check comes first: 409, nothing written", async () => {
    await filingRow(env, 2026, "filed");
    const res = await put(EIN_DIGITS, { state });
    expect([res.statusCode, res.json()]).toEqual([
      409,
      { error: "state_id_year_filed", firstOpenYear: 2027 },
    ]);
    expect([await stored(state), await audits()]).toEqual([[], []]);
  });
});

it("guard: the EIN digits typed for a state with no EIN default are stored as a number", async () => {
  expect(await save(EIN_DIGITS, { state: "NC" })).toBe(false);
  expect((await stored("NC")).map(([y, ct]) => [y, decrypt(ct)])).toEqual([[2026, EIN_DIGITS]]);
});

// ------------------------------------------------------------------ which stored copy is reused

/** Frozen copies are append-only: each fixture is a new row. Ids follow insertion order. */
let fixture = 0;
function nextHash(): string {
  fixture += 1;
  return sha256(`pay-294 fixture ${fixture}`);
}
async function givenCopy(box15: Record<string, unknown>, taxYear = 2026): Promise<void> {
  const employeeId = await noLogin(env, "Fix Ture", []);
  await insertFrozen(env as never, {
    employeeId,
    taxYear,
    version: 2,
    hash: nextHash(),
    figures: {},
    box15: box15 as Record<string, string>,
  });
}
async function filedCopy(box15: Record<string, unknown>, taxYear = 2026): Promise<void> {
  const employeeId = await noLogin(env, "Fix Ture", []);
  const { rows } = await env.t.pglite.query<{ id: number }>(
    "SELECT id FROM tax_filings WHERE form_type = 'w2_w3' AND year = $1",
    [taxYear],
  );
  const filingId = rows[0]?.id ?? (await filingRow(env, taxYear, "filed"));
  await env.t.pglite.query(
    `INSERT INTO w2_filed_figures (filing_id, revision, employee_id, tax_year, hash_version,
       boxes_hash, figures, box15_ciphertexts, worksheet_hash, source)
     VALUES ($1, 1, $2, $3, 2, $4, '{}'::jsonb, $5::jsonb, $6, 'filed')`,
    [filingId, employeeId, taxYear, nextHash(), JSON.stringify(box15), nextHash()],
  );
}

describe("which stored ciphertext is reused", () => {
  it("a number seen only in a filed year's stored copies, typed for a later year: that ciphertext", async () => {
    await save(CA_ID);
    const ct = await ctOf();
    await noLogin(env, "Fil Ed", [caRun()]);
    const res = await markFiled(env, await filingRow(env));
    expect(res.statusCode, res.body).toBe(200);
    expect((await filedRows(env as never)).map((r) => r.box15_ciphertexts)).toEqual([{ CA: ct }]);
    expect(await frozenRows(env as never)).toEqual([]);
    await corruptNumber(env); // the 2026 row no longer holds it
    expect(await save(CA_ID, { year: 2027 })).toBe(false);
    expect(await stored()).toEqual([
      [2026, UNREADABLE],
      [2027, ct],
    ]);
  });

  it("given copies first (newest id, any tax year, filed or not), then filed copies (newest id), then other rows", async () => {
    const cts = Array.from({ length: 6 }, () => encrypt(CA_ID)) as string[];
    const [row, filedOld, filedNew, givenOld, givenNew] = cts as [
      string,
      string,
      string,
      string,
      string,
    ];
    await storeRaw(row, "CA", 2027);
    const next = async (year: number) => {
      expect(await save(CA_ID, { year })).toBe(false);
      return ctOf("CA", year);
    };
    const got = [await next(2030)];
    await env.t.pglite.exec("DELETE FROM company_state_ids WHERE from_tax_year = 2030");
    await filedCopy({ CA: filedOld }, 2027);
    await filedCopy({ CA: filedNew }, 2026);
    got.push(await next(2031));
    await env.t.pglite.exec("DELETE FROM company_state_ids WHERE from_tax_year = 2031");
    await givenCopy({ CA: givenOld }, 2027);
    await givenCopy({ CA: givenNew }, 2026); // a filed year and an older tax year, but the newest id
    got.push(await next(2032));
    expect(got).toEqual([row, filedNew, givenNew]);
  });

  it("a copy with another number is passed over for an older one with this number", async () => {
    const ct = encrypt(CA_ID);
    await givenCopy({ CA: ct });
    await givenCopy({ CA: encrypt(OTHER_CA) });
    await save(CA_ID);
    expect(await ctOf()).toBe(ct);
  });

  it("guard: another state's ciphertext with the same digits is not used, from any of the three places", async () => {
    const md = [encrypt(CA_ID), encrypt(CA_ID), encrypt(CA_ID)] as const;
    await givenCopy({ MD: md[0], CA: encrypt(OTHER_CA) });
    await filedCopy({ MD: md[1] }, 2027);
    await storeRaw(md[2], "MD");
    // 2027 is filed here, so the number starts in 2028.
    await save(CA_ID, { year: 2028 });
    const ct = await ctOf("CA", 2028);
    expect(md).not.toContain(ct);
    expect(decrypt(ct)).toBe(CA_ID);
  });
});

describe("a candidate that must not be stored", () => {
  /** Built per test: `encrypt` needs the booted app's key. */
  const BAD: readonly [string, () => unknown][] = [
    ["unprefixed plaintext equal to the typed number", () => CA_ID],
    ["encrypted with another key", () => encrypt(CA_ID, "another synthetic key")],
    ["damaged", () => UNREADABLE],
    ["the prefix alone", () => "enc:v1:"],
    ["a JSON number", () => Number(CA_ID)],
    // Node still decrypts it, but company_state_ids_encrypted_check refuses to store it.
    ["a valid ciphertext with = appended", () => `${encrypt(CA_ID)}=`],
    ["JSON null", () => null],
    ["an array", () => [CA_ID]],
  ];

  async function expectFresh(bad: unknown, year: number): Promise<void> {
    const ct = await ctOf("CA", year);
    expect(ct).not.toBe(bad);
    expect([isEncrypted(ct), decrypt(ct)]).toEqual([true, CA_ID]);
  }

  it.each(BAD)(
    "guard: %s, in a given copy: skipped, a new ciphertext is stored",
    async (_n, bad) => {
      const value = bad();
      await givenCopy({ CA: value });
      expect(await save(CA_ID)).toBe(false);
      await expectFresh(value, 2026);
    },
  );

  it.each(BAD)(
    "guard: %s, in a filed copy: skipped, a new ciphertext is stored",
    async (_n, bad) => {
      const value = bad();
      await filedCopy({ CA: value });
      expect(await save(CA_ID, { year: 2027 })).toBe(false);
      await expectFresh(value, 2027);
    },
  );

  // An unprefixed value cannot be here: company_state_ids_encrypted_check refuses it.
  it.each(BAD.filter(([name]) => name === "encrypted with another key" || name === "damaged"))(
    "guard: %s, in the state's other row: skipped, a new ciphertext is stored",
    async (_n, bad) => {
      const value = bad();
      await storeRaw(value as string, "CA", 2027);
      expect(await save(CA_ID)).toBe(false);
      await expectFresh(value, 2026);
    },
  );

  it.each(BAD)(
    "%s in the newest given copy: the older good copy is still used",
    async (_n, bad) => {
      const ct = encrypt(CA_ID);
      await givenCopy({ CA: ct });
      await givenCopy({ CA: bad() });
      expect(await save(CA_ID)).toBe(false);
      expect(await ctOf()).toBe(ct);
    },
  );

  it.each(BAD)(
    "%s in the given copy and the newest filed copy: the older good filed copy is still used",
    async (_n, bad) => {
      const ct = encrypt(CA_ID);
      await filedCopy({ CA: ct });
      await filedCopy({ CA: bad() });
      await givenCopy({ CA: bad() });
      expect(await save(CA_ID, { year: 2027 })).toBe(false);
      expect(await ctOf("CA", 2027)).toBe(ct);
    },
  );
});
