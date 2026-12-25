/**
 * PAY-304 item 3, PR 1 — design section 4, every row: which W-2 stands and
 * which is corrected after a marked save, online and on paper, with the
 * figures stored, the mails and every form. Contract and helpers:
 * pay-304e-harness.ts. Independent test author, fail-first on bfd303a; the
 * implementer may not edit this file. Synthetic data only. "guard:" = green
 * before the change too.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Env222 } from "./pay-222-harness.js";
import { packet } from "./pay-222-p2-pr2-harness.js";
import { EIN_A, EIN_B, givePaper, versionD } from "./pay-299-harness.js";
import { put } from "./pay-299b-harness.js";
import { form } from "./pay-304b-harness.js";
import {
  BOX,
  type BoxC,
  boot304e,
  boxLines,
  change,
  changedMails,
  daily,
  given,
  hand,
  type Label,
  listed,
  moreWages,
  myVersions,
  newBaseline,
  noAmountMoves,
  NY_RUN_2025,
  onl,
  paper,
  prints,
  type Reasons,
  reset304e,
  sqlBox,
  stands,
  voidJune,
  w3Prints,
} from "./pay-304e-harness.js";

let env: Env222;
beforeAll(async () => {
  env = await boot304e();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset304e(env));
noAmountMoves(() => env);

type Step = "daily" | readonly [to: Label, reasons: Reasons];
interface Case {
  /** Box c on the first copy; A unless given. */
  first?: Label;
  steps: Step[];
  /** The keys of the corrected copies the online holder gets, in order. */
  corrected?: string[];
  /** Whether the paper holder is still owed a corrected copy at the end. */
  owed?: boolean;
  /** What a holder's reprint or download shows at the end. */
  holder: string;
  /** Box c of a first W-2 given at the end, and the key in its figures. */
  now: Label;
  key: string;
}
const MOVE = { address: "changed" } as const;
const TYPO = { address: "wrong" } as const;
const FIRST = "portal_notice no key";
/** The first copy stands; a new W-2 shows box c `now`. */
const stand = (now: Label, ...steps: Step[]): Case => ({ steps, holder: "A", now, key: now });
/** One corrected copy with box c `now`. */
const correct = (now: Label, ...steps: Step[]): Case => ({
  steps,
  corrected: [now],
  owed: true,
  holder: `${now} CORRECTED`,
  now,
  key: now,
});

const CASES: [string, Case][] = [
  ["a move: the copy stands", stand("B", ["B", MOVE])],
  ["a rename: the copy stands", stand("N", ["N", { name: "changed" }])],
  ["a wrong address: corrected", correct("B", ["B", TYPO])],
  ["a wrong name: corrected", correct("N", ["N", { name: "wrong" }])],
  [
    "a wrong address, then a move before the daily job: corrected once, with the last address",
    correct("C", ["B", TYPO], ["C", {}]),
  ],
  [
    "a wrong address, the daily job, then a move: the corrected copy stands",
    { ...correct("B", ["B", TYPO], "daily", ["C", MOVE]), owed: false, now: "C", key: "C" },
  ],
  [
    "a move, and the new address fixed before anyone got it: the copy stands",
    stand("C", ["B", MOVE], ["C", {}]),
  ],
  [
    "guard: a move and back: the copy stands, and a new W-2 has no key",
    { ...stand("A", ["B", MOVE], ["A", {}]), key: "no key" },
  ],
  [
    "guard: a wrong address, back before the daily job: nothing is sent",
    { ...stand("A", ["B", TYPO], ["A", {}]), key: "no key" },
  ],
  [
    "a wrong address, the daily job, back because the new one was wrong: corrected twice",
    {
      ...correct("A", ["B", TYPO], "daily", ["A", TYPO]),
      corrected: ["B", "no key"],
      key: "no key",
    },
  ],
  [
    "a wrong name and a move in one save: corrected with both",
    correct("NB", ["NB", { name: "wrong", address: "changed" }]),
  ],
  [
    "a rename and a wrong address in one save: corrected with both",
    correct("NB", ["NB", { name: "changed", address: "wrong" }]),
  ],
  [
    "a rename and a move in one save: the copy stands",
    stand("NB", ["NB", { name: "changed", address: "changed" }]),
  ],
  [
    "a rename, later a wrong address: the reason of each part counts for itself",
    correct("NB", ["N", { name: "changed" }], ["NB", TYPO]),
  ],
  ["no address when given, added now: corrected", { ...correct("B", ["B", TYPO]), first: "none" }],
  [
    "'changed' by mistake, put back, then 'wrong': corrected",
    correct("B", ["B", MOVE], ["A", {}], ["B", TYPO]),
  ],
  [
    "'wrong' by mistake, put back before the daily job, then 'changed': the copy stands",
    stand("B", ["B", TYPO], ["A", {}], ["B", MOVE]),
  ],
  [
    "only the way of writing it changes: the copy stands as given, a new W-2 has the new writing",
    stand("a", ["a", {}]),
  ],
  [
    "the writing changes, then the address was wrong: the first writing was wrong too",
    correct("B", ["a", {}], ["B", { address: "wrong" }]),
  ],
];

it.each(CASES)("%s", async (_n, { first = "A", steps, corrected = [], owed = false, ...want }) => {
  await sqlBox(env, BOX[first]);
  const olga = await onl(env, "Olga Online");
  const pat = await paper(env, "Pat Paper");
  const newt = await paper(env, "Newt First");
  await daily(env);
  expect(await hand(env, pat)).toBe(first);
  for (const s of steps) {
    if (s === "daily") {
      await daily(env);
      await hand(env, pat); // the corrected copy, on paper
    } else await change(env, ...s);
  }
  await daily(env);
  await daily(env); // a second run sends nothing more

  expect(await given(env, olga)).toEqual([
    FIRST,
    ...corrected.map((key) => `portal_notice ${key} CORRECTED`),
  ]);
  expect(await changedMails(env, olga)).toBe(corrected.length);
  const flags = { blocked: false, corrected: corrected.length > 0 };
  expect(await listed(env, olga)).toEqual(expect.objectContaining({ ...flags, owed: false }));
  expect(await listed(env, pat)).toEqual(expect.objectContaining({ ...flags, owed }));

  expect(await prints(env, "download", olga)).toBe(want.holder);
  expect(await hand(env, pat)).toBe(want.holder);
  expect((await listed(env, pat)).owed).toBe(false);
  for (const p of [olga, pat]) {
    // A reprint is recorded as the copy they have.
    const has = ["no key", ...corrected].at(-1);
    const last = (await given(env, p)).at(-1)?.replace(/^\w+ | CORRECTED$/g, "");
    expect(last).toBe(has);
    expect(await prints(env, "version 1", p)).toBe(first);
  }
  expect(await prints(env, "my version 1", olga)).toBe(first);
  const versions = (await listed(env, olga)).versions;
  expect(versions).toEqual(versions.map(() => false));
  expect(await myVersions(env, olga)).toEqual(versions);

  for (const p of [olga, pat, newt]) expect(await prints(env, "copy D", p)).toBe(want.now);
  expect(await w3Prints(env)).toBe(want.now);
  expect(await prints(env, "packet", newt)).toBe(want.now);
  expect(await given(env, newt)).toEqual([`admin_print ${want.key}`]);
});

it("the versions after a corrected copy: each prints its own box c and has its own mark", async () => {
  const olga = await onl(env, "Olga Online");
  await daily(env);
  await change(env, "B", TYPO);
  await daily(env);
  await change(env, "C", MOVE);
  await daily(env);
  expect(await listed(env, olga)).toEqual({
    blocked: false,
    corrected: true,
    owed: false,
    notKnown: false,
    versions: [false, false],
    current: 2,
  });
  expect([
    await prints(env, "my version 1", olga),
    await prints(env, "my version 2", olga),
    await prints(env, "version 1", olga),
    await prints(env, "version 2", olga), // Copy D is never marked
  ]).toEqual(["A", "B CORRECTED", "A", "B"]);
});

describe("ruling 18: when two values are the same", () => {
  /**
   * The holder has X. X is called wrong and replaced, then X comes back in
   * another way of writing before the daily job. The same value: nothing was
   * wrong after all. Another value: the holder gets a corrected copy with it.
   */
  const at = (line1: string, line2?: string, rest: object = {}): BoxC => ({
    name: BOX.A.name,
    address: { ...BOX.A.address, line1, ...(line2 === undefined ? {} : { line2 }), ...rest },
  });
  const X = at("22 Moved Road", "Suite 5");
  async function comesBackAs(x: BoxC, y: BoxC) {
    await sqlBox(env, x);
    const pat = await paper(env, "Pat Paper");
    const more = { X: x, Y: y };
    expect(await prints(env, "copy D", pat, { more })).toBe("X");
    await givePaper(env, pat.employeeId);
    await change(env, "C", TYPO);
    await change(env, y, {});
    await daily(env);
    return [(await listed(env, pat)).owed, await prints(env, "packet", pat, { more })];
  }

  it.each([
    ["upper and lower case", X, at("22 MOVED road", "SUITE 5")],
    ["more spaces", X, at("22   Moved  Road", "Suite 5")],
    ["spaces at the ends", X, at(" 22 Moved Road ", "Suite 5 ", { city: "Springfield " })],
    ["lines 1 and 2 the other way round", X, at("Suite 5", "22 Moved Road")],
  ])("the same: %s", async (_n, x, y) => {
    expect(await comesBackAs(x, y)).toEqual([false, "X"]);
  });

  it("guard: the same: an empty line 2", async () => {
    // Both print the same lines, so only the flag can differ.
    expect(await comesBackAs(at("22 Moved Road"), at("22 Moved Road", ""))).toEqual([false, "X"]);
  });

  it.each([
    ["a space that separates two numbers is gone", at("1 1st St"), at("11st St")],
    ["swapped lines in another city", X, at("Suite 5", "22 Moved Road", { city: "Joliet" })],
    ["swapped lines with another ZIP", X, at("Suite 5", "22 Moved Road", { zip: "62702" })],
    ["line 1 repeated in line 2", X, at("22 Moved Road", "22 Moved Road")],
    ["only one of the swapped lines fits", X, at("Suite 5", "23 Moved Road")],
    ["line 2 dropped", X, at("22 Moved Road")],
    ["an abbreviation", X, at("22 Moved Rd", "Suite 5")],
    ["punctuation", X, at("22 Moved Road,", "Suite 5")],
    ["ZIP+4", X, at("22 Moved Road", "Suite 5", { zip: "62701-0001" })],
  ])("not the same: %s", async (_n, x, y) => {
    expect(await comesBackAs(x, y)).toEqual([true, "Y CORRECTED"]);
  });
});

describe("an amount changes too", () => {
  it("after a move only that employee is corrected, with today's box c; the others stand", async () => {
    const olga = await onl(env, "Olga Online");
    const otto = await onl(env, "Otto Other");
    await daily(env);
    await change(env, "B", MOVE);
    await moreWages(env, olga);
    await newBaseline(env);
    await daily(env);
    await daily(env);
    expect(await given(env, olga)).toEqual([
      "portal_notice old no key",
      "portal_notice B CORRECTED",
    ]);
    expect(await given(env, otto)).toEqual([FIRST]);
    expect([await changedMails(env, olga), await changedMails(env, otto)]).toEqual([1, 0]);
    expect(await prints(env, "download", olga)).toBe("B CORRECTED");
    expect(await prints(env, "my version 1", olga)).toBe("old A");
    expect(await prints(env, "download", otto)).toBe("A");
    expect(await listed(env, otto)).toEqual(stands());
  });

  it("the amount goes back to that of the first W-2 (a void): the new copy keeps today's box c", async () => {
    const pat = await paper(env, "Pat Paper");
    await hand(env, pat);
    await change(env, "B", MOVE);
    await moreWages(env, pat);
    expect(await hand(env, pat)).toBe("B CORRECTED");
    await voidJune(env, pat);
    await newBaseline(env);
    expect((await listed(env, pat)).owed).toBe(true);
    expect(await hand(env, pat)).toBe("B CORRECTED");
    expect((await given(env, pat)).at(-1)).toBe("paper_handed B CORRECTED");
    // The first copy: the same amounts, the first address.
    expect(await prints(env, "version 1", pat)).toBe("A");
  });

  it("the amount goes back before a corrected copy is given: the first copy stands as given", async () => {
    const pat = await paper(env, "Pat Paper");
    await hand(env, pat);
    await change(env, "B", MOVE);
    await moreWages(env, pat);
    expect((await listed(env, pat)).owed).toBe(true);
    await voidJune(env, pat);
    await newBaseline(env);
    await daily(env);
    expect(await listed(env, pat)).toEqual(stands());
    expect(await prints(env, "packet", pat)).toBe("A");
  });
});

it("2025, a year without state boxes: a move stands, a mistake is corrected", async () => {
  const pat = await paper(env, "Pat Paper", [NY_RUN_2025], { ids: {}, printed: {} });
  const year = 2025;
  expect(await hand(env, pat, year)).toBe("A");
  await change(env, "B", MOVE);
  await daily(env);
  expect(await listed(env, pat, year)).toEqual(stands());
  expect(await prints(env, "packet", pat, { year })).toBe("A");
  await change(env, "A", {});
  await change(env, "NB", { name: "wrong", address: "changed" });
  await daily(env);
  expect((await listed(env, pat, year)).owed).toBe(true);
  expect(await hand(env, pat, year)).toBe("NB CORRECTED");
  expect((await given(env, pat, year)).at(-1)).toBe("paper_handed NB CORRECTED");
  expect(await prints(env, "version 1", pat, { year })).toBe("A");
});

it("a rename and a move, and the EIN was wrong: one corrected copy with all three, version 1 with the old ones", async () => {
  const pat = await paper(env, "Pat Paper");
  await hand(env, pat);
  await change(env, "NB", { name: "changed", address: "changed" });
  const res = await put(env, {
    legalName: BOX.NB.name,
    ein: EIN_B,
    einChangeReason: "typed_wrong",
  });
  expect(res.statusCode, res.body).toBe(200);
  await daily(env);
  expect((await listed(env, pat)).owed).toBe(true);
  const first = await form(env, versionD(pat.employeeId, 1));
  const now = await form(env, packet(pat.employeeId));
  const head = ({ pages, corrected }: Awaited<ReturnType<typeof form>>, n: number) => [
    pages[0]?.slice(0, n),
    corrected,
  ];
  expect(head(first, 4)).toEqual([[EIN_A, ...boxLines(BOX.A)], false]);
  expect(head(now, 5)).toEqual([[EIN_B, ...boxLines(BOX.NB)], true]);
  await givePaper(env, pat.employeeId);
  expect(await listed(env, pat)).toEqual(
    expect.objectContaining({ corrected: true, owed: false, versions: [false, false], current: 2 }),
  );
});
