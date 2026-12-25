/**
 * PAY-304 item 3 — design section 4, every row: which W-2 stands and which is
 * corrected after a save of the name or address. Run twice: with the events a
 * marked save leaves (pay-304e-employer-changes.test.ts, PR 1) and through
 * PUT /api/admin/company with the owner's answers (pay-304g-cases.test.ts,
 * PR 2). The reasons of a step are also what the page must ask for: {} = the
 * save goes through without a question. Independent test author; the
 * implementer may not edit this file. Synthetic data only.
 */

import { expect } from "vitest";
import type { Env222 } from "./pay-222-harness.js";
import {
  BOX,
  changedMails,
  daily,
  given,
  hand,
  type Label,
  listed,
  myVersions,
  onl,
  paper,
  prints,
  type Reasons,
  sqlBox,
  w3Prints,
} from "./pay-304e-harness.js";

export type Step = "daily" | readonly [to: Label, reasons: Reasons];
export interface Case {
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

export const CASES: [string, Case][] = [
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

export type Change = (env: Env222, to: Label, reasons: Reasons) => Promise<void>;

/** What a run looks at in the end; two runs, so that none takes long on a slow machine. */
export const LOOKS = ["copies and mails", "forms"] as const;
/** Every case with each look. */
export const RUNS = CASES.flatMap(([name, c]) => LOOKS.map((look) => [name, look, c] as const));

/** One row: an online holder, a paper holder and a first W-2 at the end. */
export async function runCase(
  env: Env222,
  c: Case,
  change: Change,
  look: (typeof LOOKS)[number],
): Promise<void> {
  const { first = "A", steps, corrected = [], owed = false, ...want } = c;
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
  if (look === "forms") {
    expect(await prints(env, "download", olga)).toBe(want.holder);
    expect(await prints(env, "packet", pat)).toBe(want.holder);
    for (const p of [olga, pat]) expect(await prints(env, "version 1", p)).toBe(first);
    expect(await prints(env, "my version 1", olga)).toBe(first);
    for (const p of [olga, pat, newt]) expect(await prints(env, "copy D", p)).toBe(want.now);
    expect(await w3Prints(env)).toBe(want.now);
    expect(await prints(env, "packet", newt)).toBe(want.now);
    expect(await given(env, newt)).toEqual([`admin_print ${want.key}`]);
    return;
  }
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
  }
  const versions = (await listed(env, olga)).versions;
  expect(versions).toEqual(versions.map(() => false));
  expect(await myVersions(env, olga)).toEqual(versions);
}
