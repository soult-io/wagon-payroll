/**
 * PAY-304 item 3, PR 2 — a filed year, a corrected W-2 owed for the company
 * name: agreeing to get W-2s online posts nothing and mails nothing (ruling
 * 74), and nothing is printed or marked as given while the EIN as filed isn't
 * recorded (ruling 76). Consent goes through the employee's own route.
 *
 * Published method: pay-304e-harness.ts (2026 General Instructions for Forms
 * W-2 and W-3, https://www.irs.gov/instructions/iw2w3).
 *
 * In `prints`, "old " is the amount before the June run; A has the wrong name,
 * N the right one. Contract and helpers: pay-304g-harness.ts. Independent test
 * author, fail-first on e8b18d1d; the implementer may not edit this file.
 * Synthetic data only. "guard:" = green before the change too.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { withdrawConsent } from "./annual-w2-corrected-harness.js";
import { inviteAndOnboard, login, sessionHeader, TEST_PASSWORD } from "./flow-helpers.js";
import type { Env222 } from "./pay-222-harness.js";
import { copyD, packet, pdf, w2Row } from "./pay-222-p2-pr2-harness.js";
import { recompute } from "./pay-236-harness.js";
import { sealed } from "./pay-291-harness.js";
import { EIN_A, givePaper } from "./pay-299-harness.js";
import { filedEin } from "./pay-299b-harness.js";
import {
  asSaved,
  BOX,
  boot304e,
  daily,
  fileOn,
  goTo,
  hand,
  insertEvent,
  join,
  moreWages,
  newBaseline,
  noAmountMoves,
  NY_RUN,
  onl,
  paper,
  type Person,
  prints,
  reset304e,
  step,
  touch,
} from "./pay-304e-harness.js";
import { allRows, savePage } from "./pay-304g-harness.js";
import { consentViaApi } from "./w2-consent-fixture.js";
import { createEmployee, insertRuns } from "./w2-state-harness.js";

let env: Env222;
beforeAll(async () => {
  env = await boot304e();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset304e(env));
/** The filing whose W-3 no longer has the current amounts. */
let behind: number | null = null;
noAmountMoves(() => env);
// Runs before the check of noAmountMoves, which compares the W-3 with the current amounts.
afterEach(async () => {
  if (behind === null) return;
  await recompute(env as never, behind);
  behind = null;
  await newBaseline(env);
});

const WRONG = { name: "wrong" } as const;
const day = (d: number) => `2027-01-${String(d).padStart(2, "0")}T11:00:00Z`;

const row = async (p: Person) => {
  const r = (await w2Row(env, p.employeeId)) as unknown as Record<string, unknown>;
  const said = (key: string) => (key in r ? r[key] : "absent");
  return {
    corrected: r.corrected,
    owed: r.correctionToFurnish,
    why: said("employerCorrectionOwed"),
    blocked: said("employerCorrectionBlocked"),
    online: r.consented,
  };
};
const OWED = { corrected: true, owed: true, why: true, blocked: "absent", online: true };
const BLOCKED = { ...OWED, blocked: true };
const SETTLED = { ...OWED, owed: false, why: "absent" };

/** Every copy given to `p`, and the kind of every mail to them. */
async function record(p: Person) {
  const copies = await env.t.pglite.query<{ m: string }>(
    "SELECT method AS m FROM w2_furnishings WHERE employee_id = $1 ORDER BY id",
    [p.employeeId],
  );
  const mails = await env.t.pglite.query<{ m: string }>(
    "SELECT event_type AS m FROM email_outbox WHERE user_id = $1 ORDER BY id",
    [p.userId],
  );
  return { copies: copies.rows.map((r) => r.m), mails: mails.rows.map((r) => r.m) };
}

let seq = 0;
/** Has a login and gets the W-2 on paper; never asked for it online. */
async function paperWithLogin(name: string): Promise<Person> {
  seq += 1;
  const email = `pay304g-paper-${seq}@example.com`;
  const { userId } = await inviteAndOnboard(env.t, { email, name });
  const employeeId = await createEmployee(env, name, { userId });
  await step(env); // a new code for the login
  const session = sessionHeader((await login(env.t, email, TEST_PASSWORD)).sessionCookie);
  await insertRuns(env, employeeId, [NY_RUN]);
  await touch(env);
  return join({ employeeId, userId, session, name, runs: [NY_RUN] });
}
async function consents(p: Person): Promise<void> {
  await step(env);
  const res = await consentViaApi(env.t, p.session as never);
  expect([res.statusCode, res.json()]).toEqual([200, expect.objectContaining({ consented: true })]);
}
const withdraws = async (p: Person) => {
  await step(env);
  await withdrawConsent(env as never, p as never);
};

/** On the 6th the year's notice is out and `p` has A, on paper or online. */
async function hasA(online: boolean): Promise<Person> {
  await goTo(env, day(5));
  const p = online ? await onl(env, "Olga Online") : await paperWithLogin("Pia Paper");
  await goTo(env, day(6));
  await daily(env);
  expect((await record(p)).mails).toContain("w2_available");
  if (!online) expect(await hand(env, p)).toBe("A");
  return p;
}
async function filed(p: Person, wrong: boolean, blocked = false): Promise<void> {
  await goTo(env, day(8));
  if (wrong) await savePage(env, "N", WRONG);
  await goTo(env, day(12));
  const id = await fileOn(env, "2027-01-12");
  if (!blocked) return;
  await goTo(env, day(14));
  await moreWages(env, p);
  await newBaseline(env);
  behind = id;
}

const WHO = [
  ["on paper so far, agrees for the first time", false],
  ["online, withdraws and agrees again", true],
] as const;
const CASES = WHO.flatMap(([who, online]) => [
  [who, "owed", online, false] as const,
  [who, "owed and blocked", online, true] as const,
]);

describe("ruling 74: a corrected W-2 is owed for the name in a filed year, and the employee agrees to W-2s online", () => {
  it.each(CASES)(
    "%s; %s: stored, nothing posted, no mail; still on the list; the download shows the W-2 they hold",
    async (_who, _what, online, blocked) => {
      const p = await hasA(online);
      await filed(p, true, blocked);
      if (online) await withdraws(p);
      const want = blocked ? BLOCKED : OWED;
      expect(await row(p)).toEqual({ ...want, online: false });
      const before = await record(p);
      await consents(p);
      expect(await record(p)).toEqual(before);
      expect(await row(p)).toEqual(want);
      await daily(env);
      await daily(env);
      expect(await record(p)).toEqual(before);
      expect(await prints(env, "download", p)).toBe(blocked ? "old A" : "A");
      expect(await record(p)).toEqual(before);
      expect(await row(p)).toEqual(want);
    },
  );

  it.each(WHO)(
    "%s, then the paper copy is printed and marked as given: off the list, and the download shows it",
    async (_who, online) => {
      const p = await hasA(online);
      await filed(p, true);
      if (online) await withdraws(p);
      await consents(p);
      expect(await prints(env, "packet", p)).toBe("N CORRECTED");
      expect(await row(p)).toEqual(OWED);
      await givePaper(env, p.employeeId);
      expect(await row(p)).toEqual(SETTLED);
      const before = await record(p);
      await daily(env);
      await daily(env);
      expect(await record(p)).toEqual(before);
      expect(await prints(env, "download", p)).toBe("N CORRECTED");
    },
  );

  it.each(WHO)(
    "guard: %s, only after the paper copy was marked as given: posted and mailed, as for anyone",
    async (_who, online) => {
      const p = await hasA(online);
      await filed(p, true);
      if (online) await withdraws(p);
      expect(await hand(env, p)).toBe("N CORRECTED");
      const { copies, mails } = await record(p);
      await consents(p);
      expect(await record(p)).toEqual({
        copies: [...copies, "portal_notice"],
        mails: [...mails, "w2_available"],
      });
      expect(await row(p)).toEqual(SETTLED);
      expect(await prints(env, "download", p)).toBe("N CORRECTED");
    },
  );

  it.each([
    ["an open year", false],
    ["a filed year in which nothing is owed", true],
  ])("guard: %s: agreeing for the first time posts the W-2 and mails", async (_n, isFiled) => {
    const p = await hasA(false);
    if (isFiled) await filed(p, false);
    const { copies, mails } = await record(p);
    await consents(p);
    expect(await record(p)).toEqual({
      copies: [...copies, "portal_notice"],
      mails: [...mails, "w2_available"],
    });
    expect(await prints(env, "download", p)).toBe("A");
  });

  it("guard: an open year, the name called wrong, before the daily job: agreeing posts the corrected W-2 and mails", async () => {
    const p = await hasA(false);
    await savePage(env, "N", WRONG);
    const { copies, mails } = await record(p);
    await consents(p);
    expect(await record(p)).toEqual({
      copies: [...copies, "portal_notice"],
      mails: [...mails, "w2_available"],
    });
    expect(await prints(env, "download", p)).toBe("N CORRECTED");
  });
});

describe("ruling 76: the EIN as filed isn't recorded, and the name was called wrong before the filing", () => {
  /** An older version saved the EIN again after the filing date, with N on file. */
  async function einNotRecorded(): Promise<void> {
    await goTo(env, day(10));
    await env.t.pglite.query("UPDATE company SET ein = $1", [sealed(env as never, EIN_A)]);
    const n = asSaved(BOX.N);
    await insertEvent(env, {
      before: { ...n, einMasked: "••••0000" },
      after: { ...n, einMasked: `••••${EIN_A.slice(-4)}` },
    });
    await goTo(env, day(12));
    const id = await fileOn(env, "2027-01-09");
    expect(new Set((await filedEin(env, id)).map((r) => r.status))).toEqual(
      new Set(["not_recorded"]),
    );
  }

  it.each([
    ["online", "print", true],
    ["online", "mark", true],
    ["on paper", "print", false],
    ["on paper", "mark", false],
  ])(
    "%s, %s: listed as owed, not as blocked; refused, and nothing is recorded",
    async (_n, what, online) => {
      const p = await hasA(online);
      await goTo(env, day(8));
      await savePage(env, "N", WRONG);
      await einNotRecorded();
      const want = { ...OWED, online };
      expect(await row(p)).toEqual(want);
      const mark = {
        method: "POST",
        url: `/api/admin/annual-forms/w2/${p.employeeId}/furnished-on-paper?year=2026`,
        headers: env.admin,
      } as const;
      const before = await allRows(env);
      const { statusCode } =
        what === "print" ? await pdf(env, packet(p.employeeId)) : await env.t.app.inject(mark);
      expect(statusCode).toBe(409); // never the body: it can be a PDF
      expect(await allRows(env)).toEqual(before);
      expect(await row(p)).toEqual(want);
      expect((await pdf(env, copyD(p.employeeId))).statusCode).toBe(200);
      if (online) expect(await prints(env, "download", p)).toBe("A");
    },
  );

  it("guard: someone who never got a W-2 can still get one on paper", async () => {
    const newt = await paper(env, "Newt First");
    await hasA(false);
    await goTo(env, day(8));
    await savePage(env, "N", WRONG);
    await einNotRecorded();
    expect(await hand(env, newt)).toBe("N");
  });
});
