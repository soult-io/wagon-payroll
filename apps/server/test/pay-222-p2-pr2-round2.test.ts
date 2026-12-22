/**
 * PAY-222 part 2, PR 2 + PR 3, fix round 2 — payroll-calc-auditor, fail-first
 * on d57c4b3. Written from the rules, not from the code:
 *  1. 26 CFR 31.6051-1(j)(5)(i): a W-2 posted online needs its own notice
 *     ("IMPORTANT TAX RETURN DOCUMENT AVAILABLE"). An earlier paper courtesy
 *     mail is not that notice (round 2 federal review, change 1).
 *  2. A W-2 already given with a state's number is never replaced by a
 *     CORRECTED copy whose only change is the missing number, whether the
 *     W-2 was on hold for it or not (round 2 federal review, change 2).
 *  3. A frozen version that exists but fails its hash holds the W-2: no
 *     corrected copy and 409 w2_not_ready (round 2 code review, finding 1).
 *     No frozen row at all still counts as "no copy given" (addendum 3.2).
 * Amounts by hand, IRS General Instructions for Forms W-2 and W-3 (2026),
 * https://www.irs.gov/instructions/iw2w3; Social Security 6.2%, Medicare
 * 1.45% per run, half-up. Contract: pay-222-p2-pr2-harness.ts. Synthetic data
 * only. The implementer may not edit this file.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { inviteAndOnboard, login, sessionHeader, TEST_PASSWORD } from "./flow-helpers.js";
import { type Env222, run } from "./pay-222-harness.js";
import { advanceClock, consoleOf, notices, notifiedNow } from "./pay-222-p2-pr1-harness.js";
import {
  bootPr2,
  CA_AMOUNTS,
  CA_ID,
  caRun,
  ciphertext,
  filingRow,
  mails,
  markFiled,
  NC,
  noLogin,
  online,
  packet,
  paper,
  pdf,
  type Person,
  release,
  removeNumber,
  resetPr2,
  typeNumber,
  w2Row,
} from "./pay-222-p2-pr2-harness.js";
import {
  expFrozen,
  expHash,
  frozenRows,
  furnRows,
  type Ids,
  markedPages,
  pageStrings,
} from "./pay-223-harness.js";
import { filedRows } from "./pay-236-harness.js";
import { consentViaApi } from "./w2-consent-fixture.js";
import { createEmployee, insertRuns, list } from "./w2-state-harness.js";
import { type FxRun, st } from "./w2-state-oracle.js";

const IMPORTANT = "IMPORTANT TAX RETURN DOCUMENT AVAILABLE";
const MY_W2 = "/api/my/w2/2026/pdf";
const NC_ID = "000000004";

let env: Env222;
beforeAll(async () => {
  env = await bootPr2();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => resetPr2(env));

/** The daily W-2 steps, in the scheduler's order, on two days. */
async function twoTicks(): Promise<void> {
  const { reconcileW2Furnishings } = await import("../src/filings/w2-furnish.js");
  for (const today of ["2027-01-06", "2027-01-07"]) {
    await reconcileW2Furnishings(env.deps, { today });
    await notices(env.deps, today);
  }
}

const furn = async (id: number) =>
  (await furnRows(env as never, id, 2026)).map((r) => [r.method, r.corrected, r.boxes_hash]);
const changedMails = async (userId: string) => (await mails(env, userId, "w2_changed")).length;

async function giveOnPaper(employeeId: number): Promise<void> {
  const res = await env.t.app.inject({
    method: "POST",
    url: `/api/admin/annual-forms/w2/${employeeId}/furnished-on-paper?year=2026`,
    headers: env.admin,
  });
  expect(res.statusCode, res.body).toBe(200);
}

/** The first page and the marked pages of a W-2 PDF that must be served. */
async function served(url: string, who: Record<string, string>) {
  const res = await pdf(env, url, who);
  expect(res.statusCode, `${url} ${res.body.slice(0, 80)}`).toBe(200);
  return {
    first: (await pageStrings(res.rawPayload))[0] ?? [],
    marked: await markedPages(res.rawPayload),
  };
}

/** What page 1 prints from the first state code on. */
const fromState = (page: string[], state: string) => page.slice(page.indexOf(state));

describe("1. told on paper, agrees to online delivery while on hold, then released", () => {
  let seq = 0;
  /** A paper recipient who can sign in later. */
  async function paperWithLogin(): Promise<Person> {
    advanceClock();
    seq += 1;
    const email = `pay222pr2-round2-${seq}@example.com`;
    const { userId } = await inviteAndOnboard(env.t, { email, name: "Olive Online" });
    const employeeId = await createEmployee(env, "Olive Online", { userId });
    await insertRuns(env, employeeId, [caRun()]);
    advanceClock();
    const session = sessionHeader((await login(env.t, email, TEST_PASSWORD)).sessionCookie);
    return { employeeId, userId, session };
  }
  const subjects = async (userId: string) =>
    (await mails(env, userId, "w2_available")).map((m) => m.subject.includes(IMPORTANT));

  it.each([
    ["already notified", true],
    ["not yet notified", false],
  ])("%s: one legal notice and one portal_notice, nothing more later", async (_n, notified) => {
    await typeNumber(env);
    const p = await paperWithLogin();
    // A coworker held for another state keeps the year from being notified.
    if (!notified) await noLogin(env, "Nora Held", [run("2026-05", NC)]);
    await notices(env.deps);
    expect(await notifiedNow(env)).toEqual(notified ? [2026] : []);
    expect(await subjects(p.userId)).toEqual([false]); // the courtesy mail
    expect(await furn(p.employeeId)).toEqual([]);

    await removeNumber(env);
    const agreed = await consentViaApi(env.t, p.session);
    expect(agreed.statusCode, agreed.body).toBe(200);
    expect(await subjects(p.userId)).toEqual([false]); // on hold: nothing yet
    expect(await furn(p.employeeId)).toEqual([]);

    await release(env);
    await twoTicks();
    expect(await subjects(p.userId)).toEqual([false, true]);
    expect(await furn(p.employeeId)).toEqual([
      ["portal_notice", false, expHash(p.employeeId, [caRun()], 2026, {})],
    ]);
    expect(await changedMails(p.userId)).toBe(0);
  });

  it("guard: still on paper -> the release sends no second mail and records nothing", async () => {
    await typeNumber(env);
    const p = await paperWithLogin();
    await notices(env.deps);
    await removeNumber(env);
    await release(env);
    await twoTicks();
    expect(await subjects(p.userId)).toEqual([false]);
    expect(await furn(p.employeeId)).toEqual([]);
  });

  it("guard: agreed, but already given the W-2 with the number on paper -> it stays, no mail", async () => {
    await typeNumber(env);
    const p = await paperWithLogin();
    await giveOnPaper(p.employeeId);
    await notices(env.deps);
    const mailsBefore = await subjects(p.userId);
    const given = await furn(p.employeeId);
    await removeNumber(env);
    expect((await consentViaApi(env.t, p.session)).statusCode).toBe(200);
    await release(env);
    await twoTicks();
    expect(await subjects(p.userId)).toEqual(mailsBefore);
    expect(await furn(p.employeeId)).toEqual(given);
  });
});

describe("2. a given W-2 with the number and no tax withheld in the state", () => {
  // One California run: gross 5,123.47, federal 611.29, state 0.00.
  const ZERO: FxRun[] = [run("2026-03", st("CA"), 0)];
  // A second one: gross 1,000.00, federal 611.29, state 0.00.
  const MORE: FxRun = run("2026-06", st("CA"), 0, { grossCents: 100_000 });

  async function holder(): Promise<{ p: Person; ids: Ids }> {
    await typeNumber(env);
    const p = await online(env, "Zoe Zero", ZERO);
    await notices(env.deps);
    const ids: Ids = { CA: { source: "entered", ct: await ciphertext(env) } };
    expect(await furn(p.employeeId)).toEqual([
      ["portal_notice", false, expHash(p.employeeId, ZERO, 2026, ids)],
    ]);
    return { p, ids };
  }

  it("number removed, two ticks: no new row, no mail, no correction; the W-2 still shows the number", async () => {
    const { p } = await holder();
    const given = await furn(p.employeeId);
    await removeNumber(env);
    expect((await w2Row(env, p.employeeId)).blocked).toBe(false);
    await twoTicks();
    expect(await furn(p.employeeId)).toEqual(given);
    expect(await changedMails(p.userId)).toBe(0);
    expect(await w2Row(env, p.employeeId)).toMatchObject({
      corrected: false,
      correctionToFurnish: false,
    });
    for (const [url, who] of [
      [MY_W2, p.session],
      [packet(p.employeeId), env.admin],
    ] as const) {
      const got = await served(url, who);
      expect(got.marked).toEqual([]);
      expect(fromState(got.first, "CA")).toEqual(["CA", CA_ID, "5123.47", "0.00"]);
    }
    expect((await frozenRows(env as never, p.employeeId)).length).toBe(1);
  });

  it("the same for a W-2 given on paper: no 'corrected copy needed'", async () => {
    await typeNumber(env);
    const p = await paper(env, "Pia Zero", ZERO);
    await giveOnPaper(p.employeeId);
    const given = await furn(p.employeeId);
    await removeNumber(env);
    await twoTicks();
    expect(await furn(p.employeeId)).toEqual(given);
    expect(await changedMails(p.userId)).toBe(0);
    expect((await w2Row(env, p.employeeId)).correctionToFurnish).toBe(false);
  });

  it("two ticks before a coworker's release change nothing either", async () => {
    const { p } = await holder();
    await noLogin(env, "Tess Taxed", [caRun("2026-04")]);
    const given = await furn(p.employeeId);
    await removeNumber(env);
    await twoTicks();
    await release(env);
    await twoTicks();
    expect(await furn(p.employeeId)).toEqual(given);
    expect(await changedMails(p.userId)).toBe(0);
  });

  it("box 1 changed too: exactly one CORRECTED copy, with the new amounts", async () => {
    const { p, ids } = await holder();
    await insertRuns(env, p.employeeId, [MORE]);
    await removeNumber(env);
    await twoTicks();
    expect(await furn(p.employeeId)).toEqual([
      ["portal_notice", false, expHash(p.employeeId, ZERO, 2026, ids)],
      ["portal_notice", true, expHash(p.employeeId, [...ZERO, MORE], 2026, {})],
    ]);
    expect(await changedMails(p.userId)).toBe(1);
    const got = await served(MY_W2, p.session);
    expect(got.marked).toEqual([0, 2, 4]);
    // 5,123.47 + 1,000.00; 2 x 611.29; 317.66 + 62.00; 74.29 + 14.50.
    expect(got.first).toEqual(expect.arrayContaining(["1222.58", "379.66", "88.79"]));
    expect(fromState(got.first, "CA")).toEqual(["CA", "6123.47", "0.00"]);
  });

  it("guard: a different number is typed -> one CORRECTED copy that shows it", async () => {
    const { p } = await holder();
    await removeNumber(env);
    await typeNumber(env, "11223344");
    await twoTicks();
    expect((await furn(p.employeeId)).map(([m, c]) => [m, c])).toEqual([
      ["portal_notice", false],
      ["portal_notice", true],
    ]);
    const got = await served(MY_W2, p.session);
    expect(fromState(got.first, "CA")).toEqual(["CA", "11223344", "5123.47", "0.00"]);
  });

  it("guard: the figures as filed leave the number out; only the employee's copy keeps it", async () => {
    const { p } = await holder();
    await removeNumber(env);
    const id = await filingRow(env);
    const filed = await markFiled(env, id);
    expect(filed.statusCode, filed.body).toBe(200);
    const [row] = await filedRows(env as never, id);
    expect([row?.figures, row?.box15_ciphertexts, row?.boxes_hash]).toEqual([
      expFrozen(ZERO, 2026, {}),
      null,
      expHash(p.employeeId, ZERO, 2026, {}),
    ]);
  });

  it("two states, both numbers removed, only the taxed one released: the given W-2 stays", async () => {
    // California 187.31 withheld (held); North Carolina 0.00 (never held).
    const runs = [caRun(), run("2026-05", NC, 0)];
    await typeNumber(env);
    await typeNumber(env, NC_ID, "NC");
    const p = await online(env, "Tia Twostate", runs);
    await notices(env.deps);
    const given = await furn(p.employeeId);
    expect(given.map(([m, c]) => [m, c])).toEqual([["portal_notice", false]]);
    await removeNumber(env);
    await removeNumber(env, "NC");
    expect(await release(env)).toEqual({ released: 0, stillHeld: 0 });
    await twoTicks();
    expect(await furn(p.employeeId)).toEqual(given);
    expect(await changedMails(p.userId)).toBe(0);
    expect((await w2Row(env, p.employeeId)).correctionToFurnish).toBe(false);
    const got = await served(MY_W2, p.session);
    expect(got.marked).toEqual([]);
    // Rows: state and number twice, then box 16 twice, then box 17 twice.
    expect(fromState(got.first, "CA")).toEqual([
      ...["CA", CA_ID, "NC", NC_ID],
      ...["5123.47", "5123.47", "187.31", "0.00"],
    ]);
  });
});

describe("3. the stored copy of a given W-2", () => {
  /** Change the append-only table, as a damaged database would. */
  async function damage(sql: string): Promise<void> {
    await env.t.pglite.exec(`ALTER TABLE w2_furnished_figures DISABLE TRIGGER USER;
      ${sql};
      ALTER TABLE w2_furnished_figures ENABLE TRIGGER USER;`);
  }
  const BAD_FIGURES = `UPDATE w2_furnished_figures
    SET figures = jsonb_set(figures, '{box1Cents}', '1')`;

  async function holder(runs: FxRun[]): Promise<Person> {
    await typeNumber(env);
    const p = await online(env, "Holly Holder", runs);
    await notices(env.deps);
    expect((await furn(p.employeeId)).length).toBe(1);
    return p;
  }

  it.each([
    ["tax withheld, released", caRun(), true],
    ["no tax withheld, never on hold", run("2026-03", st("CA"), 0), false],
  ] as const)(
    "%s: it fails its hash -> no corrected copy, no mail, 409 w2_not_ready",
    async (_n, theRun, needsRelease) => {
      const p = await holder([theRun]);
      const given = await furn(p.employeeId);
      await removeNumber(env);
      await damage(BAD_FIGURES);
      await consoleOf(async () => {
        if (needsRelease) await release(env);
        await twoTicks();
        expect(await furn(p.employeeId)).toEqual(given);
        expect(await changedMails(p.userId)).toBe(0);
        const mine = await pdf(env, MY_W2, p.session);
        const admin = await pdf(env, packet(p.employeeId));
        expect([mine.statusCode, mine.json().error]).toEqual([409, "w2_not_ready"]);
        expect([admin.statusCode, admin.json().error]).toEqual([409, "w2_not_ready"]);
      });
      expect(await furn(p.employeeId)).toEqual(given);
    },
  );

  it("guard: no stored copy at all -> 'none': released, and one CORRECTED copy with the number blank", async () => {
    const p = await holder([caRun()]);
    const [first] = await furn(p.employeeId);
    await removeNumber(env);
    await damage("DELETE FROM w2_furnished_figures");
    const { json } = await list(env, 2026);
    expect((json as unknown as { stateNumberGiven: unknown }).stateNumberGiven).toEqual([]);
    expect(await release(env)).toEqual({ released: 1, stillHeld: 0 });
    await twoTicks();
    expect(await furn(p.employeeId)).toEqual([
      first,
      ["portal_notice", true, expHash(p.employeeId, [caRun()], 2026, {})],
    ]);
    const got = await served(MY_W2, p.session);
    expect(got.first).toEqual(expect.arrayContaining(["CA", ...CA_AMOUNTS]));
    expect(got.first).not.toContain(CA_ID);
  });
});
