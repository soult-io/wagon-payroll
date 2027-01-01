/**
 * PAY-304 item 3, PR 2 — the name or address on the W-2 an employee holds was
 * called wrong only after the filing date, or the value as filed was called
 * wrong itself, and then another figure changes (ruling 79): blocked as in
 * ruling 72. While the other figures are the ones as filed, nothing is owed
 * (ruling 43); without a value called wrong, ruling 73. A change of the state
 * tax alone counts as another figure. And in an open year, one mistake makes
 * one courtesy mail about a corrected paper W-2.
 *
 * Published method: pay-304e-harness.ts (2026 General Instructions for Forms
 * W-2 and W-3, https://www.irs.gov/instructions/iw2w3).
 *
 * In `prints`, "old " is the amount before the change; everyone here holds A.
 * Contract and helpers: pay-304g-harness.ts. Independent test author,
 * fail-first on 3bec9bc0; the implementer may not edit this file. Synthetic
 * data only. "guard:" = green before the change too.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { inviteAndOnboard, login, sessionHeader, TEST_PASSWORD } from "./flow-helpers.js";
import { type Env222, run } from "./pay-222-harness.js";
import { copyD, packet, pdf, w2Row } from "./pay-222-p2-pr2-harness.js";
import { recompute } from "./pay-236-harness.js";
import {
  boot304e,
  daily,
  fileOn,
  goTo,
  hand,
  join,
  type Label,
  moreWages,
  newBaseline,
  noAmountMoves,
  NY_RUN,
  NY_RUN_2025,
  onl,
  type Person,
  prints,
  reset304e,
  step,
  touch,
  w3Prints,
} from "./pay-304e-harness.js";
import { allRows, savePage } from "./pay-304g-harness.js";
import { consentViaApi } from "./w2-consent-fixture.js";
import { createEmployee, insertRuns } from "./w2-state-harness.js";
import { st } from "./w2-state-oracle.js";

let env: Env222;
beforeAll(async () => {
  env = await boot304e();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset304e(env));
noAmountMoves(() => env);

let filing = 0;
/** The W-3 of 2026 no longer has the current amounts. */
let behind = false;
async function correctW3(): Promise<void> {
  behind = false;
  await recompute(env as never, filing);
  await newBaseline(env);
}
// Runs before the check of noAmountMoves, which compares the W-3 with the current amounts.
afterEach(async () => {
  if (behind) await correctW3();
});

const WRONG = { name: "wrong" } as const;
const day = (d: number) => `2027-01-${String(d).padStart(2, "0")}T11:00:00Z`;
const DATE = (d: number) => day(d).slice(0, 10);

const row = async (p: Person) => {
  const r = (await w2Row(env, p.employeeId)) as unknown as Record<string, unknown>;
  const said = (key: string) => (key in r ? r[key] : "absent");
  return {
    corrected: r.corrected,
    owed: r.correctionToFurnish,
    why: said("employerCorrectionOwed"),
    blocked: said("employerCorrectionBlocked"),
  };
};
const BLOCKED = { corrected: true, owed: true, why: true, blocked: true };
const STANDS = { corrected: false, owed: false, why: "absent", blocked: "absent" };
/** Another amount, and no flag about the name or address: the rule of before PAY-304. */
const AMOUNT = { corrected: true, owed: true, why: "absent", blocked: "absent" };

/** The kind of every mail to `p`, without those about the open year 2025. */
async function mailsTo(p: Person): Promise<string[]> {
  const { rows } = await env.t.pglite.query<{ m: string }>(
    `SELECT event_type AS m FROM email_outbox
      WHERE user_id = $1 AND subject NOT LIKE '%2025%' ORDER BY id`,
    [p.userId],
  );
  return rows.map((r) => r.m);
}
/** Every copy of 2026 given to `p`, and those mails. */
async function record(p: Person): Promise<unknown> {
  const copies = await env.t.pglite.query<{ m: string }>(
    "SELECT method AS m FROM w2_furnishings WHERE employee_id = $1 AND tax_year = 2026 ORDER BY id",
    [p.employeeId],
  );
  return [copies.rows.map((r) => r.m), await mailsTo(p)];
}
const mark = (p: Person) =>
  env.t.app.inject({
    method: "POST",
    url: `/api/admin/annual-forms/w2/${p.employeeId}/furnished-on-paper?year=2026`,
    headers: env.admin,
  });
/** No print and no mark, and neither leaves anything behind; Copy D can be downloaded. */
async function refused(p: Person): Promise<void> {
  const before = await allRows(env);
  // Never the body: it can be a PDF.
  expect((await pdf(env, packet(p.employeeId))).statusCode, "print").toBe(409);
  expect((await mark(p)).statusCode, "mark").toBe(409);
  expect(await allRows(env)).toEqual(before);
  expect((await pdf(env, copyD(p.employeeId))).statusCode).toBe(200);
}

let seq = 0;
/** Has a login and gets the W-2s on paper. */
async function paperWithLogin(name: string): Promise<Person> {
  seq += 1;
  const email = `pay304g-after-${seq}@example.com`;
  const { userId } = await inviteAndOnboard(env.t, { email, name });
  const employeeId = await createEmployee(env, name, { userId });
  await step(env); // a new code for the login
  const session = sessionHeader((await login(env.t, email, TEST_PASSWORD)).sessionCookie);
  const runs = [NY_RUN_2025, NY_RUN];
  await insertRuns(env, employeeId, runs);
  await touch(env);
  return join({ employeeId, userId, session, name, runs });
}
/** On the 6th Olga (online) and Pia (paper) have A for 2026, and Pia for 2025, which stays open. */
async function haveA(): Promise<[Person, Person]> {
  await goTo(env, day(5));
  const olga = await onl(env, "Olga Online");
  const pia = await paperWithLogin("Pia Paper");
  await goTo(env, day(6));
  await daily(env);
  for (const year of [2025, 2026]) expect(await hand(env, pia, year)).toBe("A");
  return [olga, pia];
}
const file = async (on: number) => {
  filing = await fileOn(env, DATE(on));
};

/** Until the 12th; no daily job meanwhile, so everyone still holds A. */
interface Case {
  asFiled: Label;
  steps: () => Promise<void>;
}
const CASES: [string, Case][] = [
  [
    "A filed for the 9th, called wrong on the 10th, recorded on the 12th",
    {
      asFiled: "A",
      steps: async () => {
        await goTo(env, day(10));
        await savePage(env, "N", WRONG);
        await goTo(env, day(12));
        await file(9);
      },
    },
  ],
  [
    "A filed and recorded, then called wrong because 2025 is still open",
    {
      asFiled: "A",
      steps: async () => {
        await goTo(env, day(8));
        await file(8);
        await goTo(env, day(10));
        await savePage(env, "N", WRONG);
        await goTo(env, day(12));
      },
    },
  ],
  [
    "the address of A called wrong and B filed, then the name in B called wrong",
    {
      asFiled: "B",
      steps: async () => {
        await goTo(env, day(8));
        await savePage(env, "B", { address: "wrong" });
        await goTo(env, day(9));
        await file(9);
        await goTo(env, day(10));
        await savePage(env, "NB", WRONG);
        await goTo(env, day(12));
      },
    },
  ],
];
const WHO = [
  ["online", 0, false],
  ["on paper", 1, false],
  ["a former employee", 0, true],
] as const;

/** On the 14th the amounts of these people change; the W-3 as filed stays. */
async function amountsChange(people: readonly Person[]): Promise<void> {
  await goTo(env, day(14));
  for (const p of people) await moreWages(env, p);
  await newBaseline(env);
  behind = true;
}
async function leaves(p: Person): Promise<void> {
  await goTo(env, day(13));
  await env.t.pglite.query(
    "UPDATE employees SET status = 'terminated', termination_date = '2027-01-12' WHERE id = $1",
    [p.employeeId],
  );
}

describe.each(CASES)("ruling 79: %s", (_c, { asFiled, steps }) => {
  it.each(WHO)(
    "%s, then an amount changes: blocked; no print, no mark, nothing posted, no mail; the download shows the W-2 they hold",
    async (_w, i, former) => {
      const p = (await haveA())[i];
      await steps();
      if (former) await leaves(p);
      await amountsChange([p]);
      expect(await row(p)).toEqual(BLOCKED);
      await refused(p);
      const before = await record(p);
      await daily(env);
      if (i === 1) {
        await step(env);
        const res = await consentViaApi(env.t, p.session as never);
        expect(res.statusCode, res.body).toBe(200);
        await daily(env);
      }
      expect(await record(p)).toEqual(before);
      expect(await prints(env, "download", p)).toBe("old A");
      expect(await record(p)).toEqual(before);
      expect(await row(p)).toEqual(BLOCKED);
    },
  );

  it("the W-3 is then corrected with the new figures: still blocked (PAY-303)", async () => {
    const people = await haveA();
    await steps();
    await amountsChange(people);
    for (const p of people) expect([p.name, await row(p)]).toEqual([p.name, BLOCKED]);
    await correctW3();
    for (const p of people) expect([p.name, await row(p)]).toEqual([p.name, BLOCKED]);
  });

  it("once the W-3 has the new figures: no print, no mark, nothing sent, and the download shows the W-2 they hold (PAY-303)", async () => {
    const people = await haveA();
    const [olga] = people;
    await steps();
    await amountsChange(people);
    await correctW3();
    const before = [await record(people[0]), await record(people[1])];
    await daily(env);
    await daily(env);
    expect([await record(people[0]), await record(people[1])]).toEqual(before);
    for (const p of people) {
      expect([p.name, await row(p)]).toEqual([p.name, BLOCKED]);
      await refused(p);
    }
    expect(await prints(env, "download", olga)).toBe("old A");
  });

  it("guard: no amount changes: nothing owed, no flag, and A stands (ruling 43)", async () => {
    const people = await haveA();
    await steps();
    expect(await w3Prints(env)).toBe(asFiled);
    const before = [await record(people[0]), await record(people[1])];
    await daily(env);
    expect([await record(people[0]), await record(people[1])]).toEqual(before);
    for (const p of people) {
      expect([p.name, await row(p)]).toEqual([p.name, STANDS]);
      expect([p.name, await prints(env, "packet", p)]).toEqual([p.name, "A"]);
    }
  });
});

// PAY-317, ruling F6: ruling 73's print of the current figures ended.
describe("after the filing date a new name, not a mistake, then an amount changes", () => {
  it("nothing owed, no flag; nothing is printed or marked; online the copy they have", async () => {
    const people = await haveA();
    const [olga] = people;
    await goTo(env, day(10));
    await savePage(env, "N", { name: "changed" });
    await goTo(env, day(12));
    await file(9);
    await amountsChange(people);
    await daily(env);
    for (const p of people) {
      expect([p.name, await row(p)]).toEqual([p.name, STANDS]);
      await refused(p);
    }
    // PAY-316 V1: her own download is the copy posted before the filing.
    expect(await prints(env, "download", olga)).toBe("old A");
  });
});

describe("ruling 82: the W-2 they hold has an older amount, and its name is called wrong too late", () => {
  it("the current figures are the ones as filed: online one corrected W-2 as filed (PAY-303); on paper owed until it is given, without a flag", async () => {
    const people = await haveA();
    const [olga, pia] = people;
    await env.t.pglite.exec("UPDATE email_outbox SET status = 'sent'");
    await goTo(env, day(8));
    for (const p of people) await moreWages(env, p);
    await newBaseline(env);
    await goTo(env, day(10));
    await savePage(env, "N", WRONG);
    await goTo(env, day(12));
    await file(9);
    expect(await w3Prints(env)).toBe("A");
    const before = await record(pia);
    const mailed = await mailsTo(olga);
    await daily(env);
    await daily(env);
    expect(await record(olga)).toEqual([
      ["portal_notice", "portal_notice"],
      [...mailed, "w2_changed"],
    ]);
    expect(await prints(env, "download", olga)).toBe("A CORRECTED");
    expect(await row(olga)).toEqual({ ...AMOUNT, owed: false });
    expect(await record(pia)).toEqual(before);
    expect(await row(pia)).toEqual(AMOUNT);
    expect(await prints(env, "version 1", pia)).toBe("old A");
    expect(await hand(env, pia)).toBe("A CORRECTED");
    expect(await row(pia)).toEqual({ ...AMOUNT, owed: false });
  });
});

describe("ruling 72: only the state tax changes after the filing", () => {
  /** The run of March is voided and issued again with one cent more New York tax (box 17). */
  async function oneCentMore(p: Person): Promise<void> {
    const again = run("2026-03", st("NY"), 18_732);
    await env.t.pglite.query(
      `UPDATE payroll_runs SET status = 'void', voided_at = now(), void_reason = 'synthetic'
        WHERE employee_id = $1 AND pay_date = $2`,
      [p.employeeId, NY_RUN.payDate],
    );
    await insertRuns(env, p.employeeId, [again]);
    p.was = p.runs;
    p.runs = p.runs.map((r) => (r === NY_RUN ? again : r));
    await newBaseline(env);
    behind = true;
  }

  it.each([
    ["online", 0],
    ["on paper", 1],
  ] as const)(
    "guard: %s, the name was called wrong before the filing: blocked; the other employee isn't",
    async (_n, i) => {
      const people = await haveA();
      const [p, other] = [people[i], people[1 - i] as Person];
      await goTo(env, day(8));
      await savePage(env, "N", WRONG);
      await goTo(env, day(12));
      await file(12);
      expect(await row(p)).toEqual({ ...BLOCKED, blocked: "absent" });
      await goTo(env, day(14));
      await oneCentMore(p);
      expect(await row(p)).toEqual(BLOCKED);
      expect(await row(other)).toEqual({ ...BLOCKED, blocked: "absent" });
      await refused(p);
    },
  );
});

describe("an open year, on paper with a login: the courtesy mail about a corrected W-2", () => {
  const courtesy = async (p: Person) => (await mailsTo(p)).filter((m) => m === "w2_changed").length;
  /** Pia has A, B was saved because A was wrong, and the daily job told her. */
  async function told(): Promise<Person> {
    const [, pia] = await haveA();
    expect(await courtesy(pia)).toBe(0);
    await savePage(env, "B", { address: "wrong" });
    await daily(env);
    expect(await courtesy(pia)).toBe(1);
    return pia;
  }

  it("the packet is printed but not marked, then the company moves: no second mail, and the copy is still due", async () => {
    const pia = await told();
    expect(await prints(env, "packet", pia)).toBe("B CORRECTED");
    await savePage(env, "C", { address: "changed" });
    await daily(env);
    await daily(env);
    expect(await row(pia)).toEqual(AMOUNT);
    expect(await courtesy(pia)).toBe(1);
  });

  it("guard: the corrected copy is marked as given, then a new mistake is called wrong: a new mail, once", async () => {
    const pia = await told();
    expect(await hand(env, pia)).toBe("B CORRECTED");
    await savePage(env, "C", { address: "wrong" });
    await daily(env);
    await daily(env);
    expect(await row(pia)).toEqual(AMOUNT);
    expect(await courtesy(pia)).toBe(2);
  });
});
