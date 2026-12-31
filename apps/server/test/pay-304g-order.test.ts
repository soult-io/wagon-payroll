/**
 * PAY-304 item 3, PR 2 — a filed year: another figure changes, that copy is
 * given out, and the name or address is called wrong because another year is
 * still open. In whatever order: blocked as in ruling 72, also when the W-2 the
 * employee holds is the current one (ruling 83). And what is left of the same
 * reviews: someone who only ever had paper is settled by paper (ruling 85), a
 * W-2 is posted as filed also after a later copy was downloaded (ruling 80),
 * box 16 counts as another figure (ruling 72), and a copy with an EIN corrected
 * after the filing date stays (ruling 84).
 *
 * Published method: pay-304e-harness.ts (2026 General Instructions for Forms
 * W-2 and W-3, https://www.irs.gov/instructions/iw2w3).
 *
 * In `prints` and `given`, "old " is the amount before the June run; A has the
 * wrong name and address. Contract and helpers: pay-304g-harness.ts.
 * Independent test author, fail-first on 4f6f3726; the implementer may not edit
 * this file. Synthetic data only. "guard:" = green before the change too.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { inviteAndOnboard, login, sessionHeader, TEST_PASSWORD } from "./flow-helpers.js";
import { type Env222, run } from "./pay-222-harness.js";
import { copyD, packet, pdf, w2Row } from "./pay-222-p2-pr2-harness.js";
import { insertFrozen, insertRawFurnishing } from "./pay-223-harness.js";
import { recompute } from "./pay-236-harness.js";
import { digits, EIN_A, EIN_B, myW2 } from "./pay-299-harness.js";
import { typo } from "./pay-299b-harness.js";
import {
  boot304e,
  daily,
  figuresOf,
  fileOn,
  given,
  goTo,
  hand,
  hashWith,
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
  type Reasons,
  reset304e,
  step,
  touch,
  w3Prints,
} from "./pay-304e-harness.js";
import { allRows, savePage } from "./pay-304g-harness.js";
import { consentViaApi } from "./w2-consent-fixture.js";
import { createEmployee, insertRuns } from "./w2-state-harness.js";
import { type FxRun, st } from "./w2-state-oracle.js";

let env: Env222;
beforeAll(async () => {
  env = await boot304e();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset304e(env));

let filing = 0;
/** The W-3 of 2026 no longer has the current amounts. */
let behind = false;
async function correctW3(): Promise<void> {
  behind = false;
  await recompute(env as never, filing);
  await newBaseline(env);
}
/** Call in each block: noAmountMoves compares the W-3 with the current amounts. */
function amountsAgree(): void {
  noAmountMoves(() => env);
  afterEach(async () => {
    if (behind) await correctW3(); // runs first
  });
}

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
  };
};
const flags = async (p: Person) => {
  const { why, blocked } = await row(p);
  return [p.name, why, blocked];
};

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

/** Other states than New York. */
type Extra = NonNullable<Parameters<typeof onl>[3]>;
let seq = 0;
/** Has a login and gets the W-2s on paper. */
async function paperWithLogin(name: string, of2026: FxRun[], extra: Extra): Promise<Person> {
  seq += 1;
  const email = `pay304g-order-${seq}@example.com`;
  const { userId } = await inviteAndOnboard(env.t, { email, name });
  const employeeId = await createEmployee(env, name, { userId });
  await step(env); // a new code for the login
  const session = sessionHeader((await login(env.t, email, TEST_PASSWORD)).sessionCookie);
  const runs = [NY_RUN_2025, ...of2026];
  await insertRuns(env, employeeId, runs);
  await touch(env);
  return join({ employeeId, userId, session, name, runs }, extra);
}
/** On the 6th Olga (online) and Pia (paper) have A for 2026, and Pia for 2025, which stays open. */
async function haveA(of2026 = [NY_RUN], extra: Extra = {}): Promise<[Person, Person]> {
  await goTo(env, day(5));
  const olga = await onl(env, "Olga Online", of2026, extra);
  const pia = await paperWithLogin("Pia Paper", of2026, extra);
  await goTo(env, day(6));
  await daily(env);
  for (const year of [2025, 2026]) expect(await hand(env, pia, year)).toBe("A");
  return [olga, pia];
}
const consent = async (p: Person) => {
  await step(env);
  const res = await consentViaApi(env.t, p.session as never);
  expect(res.statusCode, res.body).toBe(200);
};
async function file(filedOn = 12): Promise<void> {
  await goTo(env, day(12));
  filing = await fileOn(env, day(filedOn).slice(0, 10));
}
async function leaves(p: Person): Promise<void> {
  await env.t.pglite.query(
    "UPDATE employees SET status = 'terminated', termination_date = '2027-01-12' WHERE id = $1",
    [p.employeeId],
  );
}
async function amountChanges(p: Person): Promise<void> {
  await step(env);
  await moreWages(env, p);
  await newBaseline(env);
  behind = true;
}
/** The year 2026 is filed; it is asked because Pia has a W-2 of 2025. */
const calledWrong = (to: Label, reasons: Reasons) => savePage(env, to, reasons);

// ------------------------------------------------------------------ ruling 83

type Event = "amount" | "given" | "wrong";
const ORDERS: Event[][] = [
  ["amount", "given", "wrong"],
  ["amount", "wrong", "given"],
  ["wrong", "amount", "given"],
  ["wrong", "given", "amount"],
  ["given", "wrong", "amount"],
  ["given", "amount", "wrong"],
];
interface Way {
  who: string;
  /** Olga (0) or Pia (1) of haveA. */
  i: 0 | 1;
  former?: true;
  give: "marked" | "consent" | "download";
}
const WAYS: Way[] = [
  { who: "online, downloaded", i: 0, give: "download" },
  { who: "on paper, marked as given", i: 1, give: "marked" },
  { who: "on paper, late consent", i: 1, give: "consent" },
  { who: "a former employee, marked as given on paper", i: 0, former: true, give: "marked" },
];
/**
 * PAY-317, ruling F6: changed figures of a filed year can't be marked as given,
 * so the row and its figures are inserted directly.
 */
async function insertMarked(p: Person): Promise<void> {
  const figures = figuresOf(p, null);
  const key = {
    employeeId: p.employeeId,
    taxYear: 2026,
    hash: hashWith(p.employeeId, 2026, figures),
  };
  await insertFrozen(env as never, { ...key, version: 2, figures, box15: null });
  await insertRawFurnishing(env as never, {
    ...key,
    method: "paper_handed",
    corrected: true,
    at: new Date().toISOString(),
  });
}
/** The copy of now is given to `p`, or refused when both other events came first. */
async function give(p: Person, how: Way["give"], blocked: boolean): Promise<void> {
  await step(env);
  if (how === "marked") {
    expect((await mark(p)).statusCode, "marked as given").toBe(blocked ? 409 : 200);
    return;
  }
  const before = await record(p);
  if (how === "consent") await consent(p);
  else await prints(env, "download", p);
  if (blocked) expect(await record(p), "nothing is given while it is blocked").toEqual(before);
}
async function happens(p: Person, order: Event[], way: Way, to: Label, reasons: Reasons) {
  const inserted = way.give === "marked" && order.join() === "amount,given,wrong";
  for (const [n, event] of order.entries()) {
    if (event === "amount") await amountChanges(p);
    else if (event === "wrong") await calledWrong(to, reasons);
    else if (inserted) await insertMarked(p);
    else await give(p, way.give, n === 2);
  }
}
const CASES = ORDERS.flatMap((order) =>
  WAYS.map((way) => {
    // Only the first order ends with the W-2 of now in the employee's hands; a download is no delivery.
    const isNew = order === ORDERS[0] && way.give !== "download";
    return [isNew ? "" : "guard: ", order.join(", then "), way.who, order, way] as const;
  }),
);

describe("ruling 83: A was filed; then in this order", () => {
  amountsAgree();

  async function blockedInEveryWay(p: Person, order: Event[], way: Way): Promise<void> {
    expect(await flags(p)).toEqual([p.name, true, true]);
    // PAY-316 V1 and V2: after the amount changed, a download is the copy they have
    // and a late consent posts nothing, so only a copy handed over is the new one.
    const gotNew = order.join() === "amount,given,wrong" && way.give === "marked";
    // They hold the W-2 of now, so no newer copy is due.
    expect((await row(p)).owed).toBe(!gotNew);
    await refused(p);
    const before = await record(p);
    await daily(env);
    await daily(env);
    if (way.give === "marked" && !way.former) await consent(p);
    await daily(env);
    expect(await record(p)).toEqual(before);
    if (way.former && gotNew) {
      // Given on paper after they left, never online: the PAY-217 rule (ruling 67).
      const res = await pdf(env, myW2(), p.session as never);
      expect([res.statusCode, res.json()]).toEqual([409, { error: "w2_not_available" }]);
      expect(await prints(env, "my version 1", p)).toBe("old A");
    } else {
      expect(await prints(env, "download", p)).toBe(gotNew ? "A CORRECTED" : "old A");
    }
    expect(await record(p)).toEqual(before);
    expect(await flags(p)).toEqual([p.name, true, true]);
  }

  it.each(CASES)("%s%s; %s: blocked in every way", async (_g, _o, _w, order, way) => {
    const p = (await haveA())[way.i];
    await file();
    await goTo(env, day(13));
    if (way.former) await leaves(p);
    await happens(p, order, way, "N", WRONG);
    await blockedInEveryWay(p, order, way);
  });

  it.each(WAYS.filter((w) => w.give !== "download").map((way) => [way.who, way] as const))(
    "the same with the address, called wrong last; %s: blocked in every way",
    async (_w, way) => {
      const p = (await haveA())[way.i];
      await file();
      await goTo(env, day(13));
      if (way.former) await leaves(p);
      const [order] = ORDERS as [Event[]];
      await happens(p, order, way, "B", { address: "wrong" });
      await blockedInEveryWay(p, order, way);
    },
  );

  it.each(WAYS.map((way) => [way.who, way] as const))(
    "%s, and the name only changed: no flag; nothing is printed or marked",
    async (_w, way) => {
      const p = (await haveA())[way.i];
      await file();
      await goTo(env, day(13));
      if (way.former) await leaves(p);
      await amountChanges(p);
      // PAY-317, ruling F6: the changed amount can't be marked as given either.
      await give(p, way.give, true);
      await calledWrong("N", { name: "changed" });
      const before = await record(p);
      await daily(env);
      await daily(env);
      expect(await record(p)).toEqual(before);
      expect(await flags(p)).toEqual([p.name, "absent", "absent"]);
      await refused(p);
    },
  );

  it.each(WAYS.map((way) => [way.who, way] as const))(
    "guard: %s, but no amount changed: nothing owed, no flag, A stands (ruling 43)",
    async (_w, way) => {
      const p = (await haveA())[way.i];
      await file();
      await goTo(env, day(13));
      if (way.former) await leaves(p);
      await give(p, way.give, false);
      await calledWrong("N", WRONG);
      const before = await record(p);
      await daily(env);
      await daily(env);
      expect(await record(p)).toEqual(before);
      const STANDS = { corrected: false, owed: false, why: "absent", blocked: "absent" };
      expect(await row(p)).toEqual(STANDS);
      expect(await prints(env, "packet", p)).toBe("A");
    },
  );

  it.each(WAYS.map((way) => [way.who, way] as const))(
    "guard: %s, and the W-3 has the new figures: no flag, and it can be printed and marked as given",
    async (_w, way) => {
      const p = (await haveA())[way.i];
      await file();
      await goTo(env, day(13));
      if (way.former) await leaves(p);
      const [order] = ORDERS as [Event[]];
      await happens(p, order, way, "N", WRONG);
      await correctW3();
      const before = await record(p);
      await daily(env);
      await daily(env);
      expect(await record(p)).toEqual(before);
      expect(await flags(p)).toEqual([p.name, "absent", "absent"]);
      expect(await prints(env, "packet", p)).toBe("A CORRECTED");
      expect((await mark(p)).statusCode).toBe(200);
    },
  );
});

// ------------------------------------------------------------------ rulings 85, 80, 72, 84

// Without noAmountMoves: a year later the daily job marks an open deposit as overdue.
describe("ruling 85: agrees to W-2s online on January 10, 2028, after the access of 2026 ended", () => {
  const LATE = "2028-01-10T11:00:00Z";

  it("only ever had paper, and the corrected copy was marked as given: nothing posted, no mail, not listed", async () => {
    const [, pia] = await haveA();
    await goTo(env, day(8));
    await savePage(env, "N", WRONG);
    expect(await hand(env, pia)).toBe("N CORRECTED");
    await file();
    await goTo(env, LATE);
    const before = await record(pia);
    await consent(pia);
    await daily(env);
    await daily(env);
    expect(await record(pia)).toEqual(before);
    const SETTLED = { corrected: true, owed: false, why: "absent", blocked: "absent" };
    expect(await row(pia)).toEqual(SETTLED);
  });
});

describe("what a filed year posts and compares", () => {
  amountsAgree();
  const FIRST = "portal_notice no key";

  it("guard: ruling 85, had it online and got the corrected copy on paper before the job: still posted once", async () => {
    const [olga] = await haveA();
    await goTo(env, day(8));
    await savePage(env, "N", WRONG);
    expect(await hand(env, olga)).toBe("N CORRECTED");
    await file();
    await daily(env);
    await daily(env);
    const posted = (await given(env, olga)).filter((g) => g.startsWith("portal_notice"));
    expect(posted).toEqual([FIRST, "portal_notice N CORRECTED"]);
    expect((await mailsTo(olga)).filter((m) => m === "w2_changed")).toHaveLength(1);
    expect((await row(olga)).owed).toBe(false);
  });

  it("guard: ruling 80, N was downloaded before the job, then the company moved, and NB is filed: the job posts NB, once", async () => {
    const [olga] = await haveA();
    await goTo(env, day(8));
    await savePage(env, "N", WRONG);
    expect(await prints(env, "download", olga)).toBe("N CORRECTED");
    await savePage(env, "NB", { address: "changed" });
    await file();
    expect(await w3Prints(env)).toBe("NB");
    await daily(env);
    await daily(env);
    expect(await given(env, olga)).toEqual([
      FIRST,
      "employee_download N CORRECTED",
      "portal_notice NB CORRECTED",
    ]);
    expect((await mailsTo(olga)).filter((m) => m === "w2_changed")).toHaveLength(1);
    expect(await prints(env, "my version 3", olga)).toBe("NB CORRECTED");
  });

  it.each([
    ["online", 0],
    ["on paper", 1],
  ] as const)(
    "guard: ruling 72, %s: only box 16 changes after the filing: blocked; the other employee isn't",
    async (_n, i) => {
      // No state tax was withheld in July, so moving that run to Texas changes box 16 alone.
      // Not New York: there box 16 is always box 1.
      const july = run("2026-07", st("IL"), 0);
      const moved = run("2026-07", st("TX", "none"), 0);
      const people = await haveA([run("2026-03", st("IL")), july], {
        ids: { IL: { source: "ein_default" } },
        printed: { IL: digits(EIN_A) },
      });
      const [p, other] = [people[i], people[1 - i] as Person];
      await goTo(env, day(8));
      await savePage(env, "N", WRONG);
      await file();
      expect(await flags(p)).toEqual([p.name, true, "absent"]);
      const was = await w2Row(env, p.employeeId);
      await step(env);
      await env.t.pglite.query(
        `UPDATE payroll_runs SET status = 'void', voided_at = now(), void_reason = 'synthetic'
          WHERE employee_id = $1 AND pay_date = $2`,
        [p.employeeId, july.payDate],
      );
      await insertRuns(env, p.employeeId, [moved]);
      p.was = p.runs;
      p.runs = p.runs.map((r) => (r === july ? moved : r));
      await newBaseline(env);
      behind = true;
      const now = await w2Row(env, p.employeeId);
      const boxes = (r: object) => {
        const { box1Wages, box2FederalWithheld, stateLines } = r as Record<string, unknown>;
        const [line] = stateLines as { box16: string; box17: string }[];
        return { box1Wages, box2FederalWithheld, box17: line?.box17, box16: line?.box16 };
      };
      expect(boxes(now)).toEqual({ ...boxes(was), box16: "5123.47" });
      expect(boxes(was).box16).toBe("10246.94");
      expect(await flags(p)).toEqual([p.name, true, true]);
      expect(await flags(other)).toEqual([other.name, true, "absent"]);
      await refused(p);
    },
  );

  it("guard: ruling 84, the EIN was corrected after the filing date and that copy posted, then the year is recorded: it stays theirs", async () => {
    const [olga] = await haveA();
    await goTo(env, day(10));
    await typo(env, EIN_B);
    await daily(env);
    await file(9);
    const before = await record(olga);
    await daily(env);
    await daily(env);
    expect(await record(olga)).toEqual(before);
    const now = { ...olga, printed: { NY: digits(EIN_B) } };
    expect(await prints(env, "download", now, { ein: EIN_B })).toBe("A CORRECTED");
    expect(await prints(env, "packet", now, { ein: EIN_B })).toBe("A CORRECTED");
    expect(await flags(olga)).toEqual([olga.name, "absent", "absent"]);
  });
});
