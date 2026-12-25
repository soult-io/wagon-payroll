/**
 * PAY-304 item 3, PR 2 — a corrected packet that was printed but isn't marked
 * as given decides nothing about box c (ruling 75): which name and address
 * stand is judged from the W-2 the employee has otherwise. So a "wrong" answer
 * that is repaired after a packet was printed sends nothing, in an open year
 * and in a filed one. A corrected copy that was marked as given, or that the
 * employee downloaded, still counts. Once the W-2 they have is the current one
 * again, such a print leaves no trace, unless it also differs in an amount, the
 * EIN or a state number (ruling 78).
 *
 * Published method: pay-304e-harness.ts (2026 General Instructions for Forms
 * W-2 and W-3, https://www.irs.gov/instructions/iw2w3).
 *
 * In `prints`, "old " is the amount before the June run. A was right all along
 * where an answer is repaired. Contract and helpers: pay-304g-harness.ts.
 * Independent test author, fail-first on e8b18d1d; the implementer may not
 * edit this file. Synthetic data only. "guard:" = green before the change too.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Env222 } from "./pay-222-harness.js";
import { w2Row } from "./pay-222-p2-pr2-harness.js";
import { EIN_A, EIN_B, givePaper } from "./pay-299-harness.js";
import { put, typo } from "./pay-299b-harness.js";
import {
  boot304e,
  changedMails,
  daily,
  fileOn,
  goTo,
  hand,
  type Label,
  moreWages,
  newBaseline,
  noAmountMoves,
  onl,
  paper,
  type Person,
  prints,
  type Reasons,
  reset304e,
  start,
  step,
  voidJune,
  w3Prints,
} from "./pay-304e-harness.js";
import { bodyOf, savePage } from "./pay-304g-harness.js";

let env: Env222;
beforeAll(async () => {
  env = await boot304e();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset304e(env));
noAmountMoves(() => env);

const day = (d: number) => `2027-01-${String(d).padStart(2, "0")}T11:00:00Z`;

const methods = async (p: Person) => {
  const { rows } = await env.t.pglite.query<{ m: string }>(
    "SELECT method AS m FROM w2_furnishings WHERE employee_id = $1 ORDER BY id",
    [p.employeeId],
  );
  return rows.map((r) => r.m);
};
/** [copies posted online, mails about a corrected W-2]. */
const sent = async (p: Person) => [
  (await methods(p)).filter((m) => m === "portal_notice").length,
  p.userId === undefined ? 0 : await changedMails(env, p),
];
/** On the admin list: [an earlier copy had other figures, a corrected copy is still due]. */
const flags = async (p: Person) => {
  const { corrected, correctionToFurnish } = await w2Row(env, p.employeeId);
  return [corrected, correctionToFurnish];
};
/** The newest copy on record: [method, recorded as a corrected one]. */
async function newest(p: Person): Promise<unknown[]> {
  const { rows } = await env.t.pglite.query<{ m: string; c: boolean }>(
    `SELECT method AS m, corrected AS c FROM w2_furnishings
      WHERE employee_id = $1 ORDER BY id DESC LIMIT 1`,
    [p.employeeId],
  );
  return [rows[0]?.m, rows[0]?.c];
}
/** The unmarked print left no trace (ruling 78): A, never CORRECTED, nothing due. */
async function noTrace(p: Person): Promise<void> {
  expect([p.name, ...(await flags(p))]).toEqual([p.name, false, false]);
  const { employeeId } = p;
  expect(await w2Row(env, employeeId)).not.toHaveProperty("employerCorrectionOwed");
  if (p.session) expect([p.name, await prints(env, "download", p)]).toEqual([p.name, "A"]);
  expect([p.name, await prints(env, "packet", p)]).toEqual([p.name, "A"]);
  expect([p.name, ...(await newest(p))]).toEqual([p.name, "admin_print", false]);
  expect([p.name, ...(await flags(p))]).toEqual([p.name, false, false]);
}

/** One hour later: save, every part that is asked about answered "changed". */
async function moves(to: Label): Promise<void> {
  await start(env);
  await step(env);
  let res = await put(env, bodyOf(to));
  if (res.statusCode === 409) {
    const { ask } = res.json() as { ask: Record<string, unknown> };
    const parts = ["name", "address"].filter((p) => ask[p] !== null);
    const employerChange = {
      revision: ask.revision,
      ...Object.fromEntries(parts.map((p) => [p, "changed"])),
    };
    res = await put(env, bodyOf(to, { employerChange }));
  }
  expect(res.statusCode, res.body).toBe(200);
}
async function moreFor(people: readonly Person[]): Promise<void> {
  for (const p of people) await moreWages(env, p);
  await newBaseline(env);
}

/** Olga (online) and Pat (paper) have A. */
async function haveA(): Promise<[Person, Person]> {
  await goTo(env, day(5));
  const olga = await onl(env, "Olga Online");
  const pat = await paper(env, "Pat Paper");
  await goTo(env, day(6));
  await daily(env);
  expect(await hand(env, pat)).toBe("A");
  return [olga, pat];
}
/** `to` was saved with "wrong" by mistake; both packets were printed; then A was put back. */
async function repaired(to: Label, reasons: Reasons): Promise<[Person, Person]> {
  const people = await haveA();
  await goTo(env, day(8));
  await savePage(env, to, reasons);
  for (const p of people) {
    expect([p.name, await prints(env, "packet", p)]).toEqual([p.name, `${to} CORRECTED`]);
  }
  await moves("A");
  return people;
}
/** Two daily jobs post nothing to these people, mail nothing and record nothing. */
async function jobsSendNothing(people: readonly Person[]): Promise<void> {
  const now = async () => {
    const out: unknown[] = [];
    for (const p of people) out.push([p.name, await methods(p), await sent(p)]);
    return out;
  };
  const before = await now();
  await daily(env);
  await daily(env);
  expect(await now()).toEqual(before);
}

const MISTAKES = [
  ["the address", "B", { address: "wrong" }],
  ["the name", "N", { name: "wrong" }],
] as [string, Label, Reasons][];
/** Each for Olga and for Pat. */
const TRACES = MISTAKES.flatMap(([what, to, reasons]) =>
  ["online", "on paper"].map((who, i) => [what, who, to, reasons, i] as const),
);

describe("ruling 75, an open year: 'wrong' was a mistake, the corrected packet was printed but not marked, and A was put back", () => {
  it.each(MISTAKES)("%s: nothing posted, no mail", async (_n, to, reasons) => {
    const people = await repaired(to, reasons);
    await jobsSendNothing(people);
    expect(await sent(people[0])).toEqual([1, 0]);
  });

  it.each(TRACES)(
    "ruling 78, %s, %s: nothing due, before and after the daily job; the forms show A without CORRECTED",
    async (_n, _who, to, reasons, i) => {
      const p = (await repaired(to, reasons))[i] as Person;
      expect(await flags(p)).toEqual([false, false]);
      await daily(env);
      await noTrace(p);
    },
  );

  it.each([
    ["the same address, now as a move", "B"],
    ["a third address, as a move", "C"],
  ] as [string, Label][])(
    "then %s: still nothing posted, no mail, and A stands",
    async (_n, to) => {
      const people = await repaired("B", { address: "wrong" });
      await moves(to);
      await jobsSendNothing(people);
      expect(await sent(people[0])).toEqual([1, 0]);
      for (const p of people) await noTrace(p);
    },
  );

  it.each([
    ["with A on file", null, "A"],
    ["after a move to C", "C", "C"],
  ] as [string, Label | null, Label][])(
    "guard: then an amount changes, %s: exactly one corrected copy, with the address on file",
    async (_n, to, box) => {
      const people = await repaired("B", { address: "wrong" });
      const [olga, pat] = people;
      if (to) await moves(to);
      await moreFor(people);
      await daily(env);
      await daily(env);
      expect(await sent(olga)).toEqual([2, 1]);
      expect(await prints(env, "download", olga)).toBe(`${box} CORRECTED`);
      expect(await prints(env, "my version 2", olga)).toBe(`${box} CORRECTED`);
      expect(await hand(env, pat)).toBe(`${box} CORRECTED`);
      await jobsSendNothing(people);
    },
  );
});

describe("ruling 75, a filed year: the same repair before the filing, and A filed", () => {
  it.each(TRACES)(
    "%s, %s: nothing due, nothing posted, no mail; the forms show A as filed, without CORRECTED (ruling 78)",
    async (_n, _who, to, reasons, i) => {
      const p = (await repaired(to, reasons))[i] as Person;
      await goTo(env, day(12));
      await fileOn(env, "2027-01-12");
      expect(await w3Prints(env)).toBe("A");
      await jobsSendNothing([p]);
      await noTrace(p);
    },
  );
});

describe("what still counts", () => {
  it("guard: a corrected packet that was printed and marked as given stands after a move", async () => {
    const [, pat] = await haveA();
    await savePage(env, "B", { address: "wrong" });
    expect(await hand(env, pat)).toBe("B CORRECTED");
    await moves("C");
    await jobsSendNothing([pat]);
    expect((await w2Row(env, pat.employeeId)).correctionToFurnish).toBe(false);
    expect(await prints(env, "packet", pat)).toBe("B CORRECTED");
  });

  it("guard: a corrected copy the employee downloaded before the daily job stands after a move", async () => {
    const [olga] = await haveA();
    await savePage(env, "B", { address: "wrong" });
    expect(await prints(env, "download", olga)).toBe("B CORRECTED");
    await moves("C");
    await daily(env);
    await daily(env);
    expect(await prints(env, "download", olga)).toBe("B CORRECTED");
    expect(await prints(env, "packet", olga)).toBe("B CORRECTED");
  });

  it("guard: 'wrong' was right, the packet printed but not marked: the corrected copy is posted once, and still due on paper", async () => {
    const [olga, pat] = await haveA();
    await savePage(env, "B", { address: "wrong" });
    for (const p of [olga, pat]) await prints(env, "packet", p);
    await daily(env);
    await daily(env);
    expect(await sent(olga)).toEqual([2, 1]);
    expect(await prints(env, "download", olga)).toBe("B CORRECTED");
    expect((await w2Row(env, pat.employeeId)).correctionToFurnish).toBe(true);
    await givePaper(env, pat.employeeId);
    expect((await w2Row(env, pat.employeeId)).correctionToFurnish).toBe(false);
  });

  it("guard: only the EIN was wrong, printed but not marked: posted once, with the new EIN", async () => {
    const [olga, pat] = await haveA();
    await step(env);
    await typo(env, EIN_B);
    const as = (p: Person) => ({ ...p, printed: { NY: EIN_B.replace("-", "") } });
    const o = { ein: EIN_B };
    for (const p of [olga, pat]) {
      expect(await prints(env, "packet", as(p), o)).toBe("A CORRECTED");
    }
    await daily(env);
    await daily(env);
    expect(await sent(olga)).toEqual([2, 1]);
    expect(await prints(env, "download", as(olga), o)).toBe("A CORRECTED");
    expect((await w2Row(env, pat.employeeId)).correctionToFurnish).toBe(true);
  });

  it("guard: only an amount changed, printed but not marked, then a move: posted once, with the new amount and the address it was given with", async () => {
    const people = await haveA();
    const [olga, pat] = people;
    await moreFor(people);
    for (const p of people) expect(await prints(env, "packet", p)).toBe("A CORRECTED");
    await moves("B");
    await daily(env);
    await daily(env);
    expect(await sent(olga)).toEqual([2, 1]);
    expect(await prints(env, "download", olga)).toBe("A CORRECTED");
    expect((await w2Row(env, pat.employeeId)).correctionToFurnish).toBe(true);
  });

  it("guard: an amount changed, printed but not marked, and changed back: nothing posted, as today", async () => {
    const people = await haveA();
    const [olga, pat] = people;
    await moreFor(people);
    for (const p of people) await prints(env, "packet", p);
    for (const p of people) await voidJune(env, p);
    await newBaseline(env);
    await daily(env);
    await daily(env);
    expect(await sent(olga)).toEqual([1, 0]);
    expect(await prints(env, "download", olga)).toBe("A CORRECTED");
    expect((await w2Row(env, pat.employeeId)).correctionToFurnish).toBe(true);
  });

  it("guard: ruling 78, only the EIN was called wrong, printed but not marked, and put back: the flags of today", async () => {
    const [olga, pat] = await haveA();
    await step(env);
    await typo(env, EIN_B);
    const as = { ...pat, printed: { NY: EIN_B.replace("-", "") } };
    expect(await prints(env, "packet", as, { ein: EIN_B })).toBe("A CORRECTED");
    await prints(env, "packet", { ...olga, printed: as.printed }, { ein: EIN_B });
    await step(env);
    await typo(env, EIN_A);
    await daily(env);
    expect([await flags(olga), await flags(pat)]).toEqual([
      [true, false],
      [true, true],
    ]);
    expect(await prints(env, "packet", pat)).toBe("A CORRECTED");
  });

  it("guard: ruling 78, the unmarked print had another amount as well as another address, and both are put back: the flags of today", async () => {
    const people = await haveA();
    const pat = people[1];
    await savePage(env, "B", { address: "wrong" });
    await moreFor(people);
    expect(await prints(env, "packet", pat)).toBe("B CORRECTED");
    await moves("A");
    for (const p of people) await voidJune(env, p);
    await newBaseline(env);
    expect(await flags(pat)).toEqual([true, true]);
  });
});
