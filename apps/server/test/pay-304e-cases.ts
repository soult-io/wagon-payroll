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
import { givePaper } from "./pay-299-harness.js";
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
  type Person,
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

/** One employee per run: the start and the steps are the same, the checks are their own. */
export const LOOKS = ["online", "on paper", "a first W-2 at the end, and the W-3"] as const;
/** Every case with each look. */
export const RUNS = CASES.flatMap(([name, c]) => LOOKS.map((look) => [name, look, c] as const));

export async function runCase(
  env: Env222,
  c: Case,
  change: Change,
  look: (typeof LOOKS)[number],
): Promise<void> {
  const { first = "A", steps, corrected = [], owed = false, ...want } = c;
  const flags = { blocked: false, corrected: corrected.length > 0 };
  /** The keys of the copies a holder has had, in order. */
  const keys = ["no key", ...corrected];

  /** The first copy with box c `first`, the saves, then two runs of the daily job. */
  async function through(give: () => Promise<unknown>): Promise<void> {
    await daily(env);
    await give();
    for (const s of steps) {
      if (s === "daily") {
        await daily(env);
        await give(); // on paper: the corrected copy
      } else await change(env, ...s);
    }
    await daily(env);
    await daily(env); // a second run sends nothing more
  }
  /** What was given last and what version 1 shows; every version is known. */
  async function holds(p: Person): Promise<boolean[]> {
    // A reprint is recorded as the copy they have.
    const last = (await given(env, p)).at(-1)?.replace(/^\w+ | CORRECTED$/g, "");
    expect(last).toBe(keys.at(-1));
    expect(await prints(env, "version 1", p)).toBe(first);
    const { versions } = await listed(env, p);
    expect(versions).toEqual(versions.map(() => false));
    return versions;
  }

  await sqlBox(env, BOX[first]);
  if (look === "online") {
    const olga = await onl(env, "Olga Online");
    await through(async () => undefined);
    expect(await given(env, olga)).toEqual([
      FIRST,
      ...corrected.map((key) => `portal_notice ${key} CORRECTED`),
    ]);
    expect(await changedMails(env, olga)).toBe(corrected.length);
    expect(await listed(env, olga)).toEqual(expect.objectContaining({ ...flags, owed: false }));
    expect(await prints(env, "download", olga)).toBe(want.holder);
    expect(await prints(env, "my version 1", olga)).toBe(first);
    expect(await myVersions(env, olga)).toEqual(await holds(olga));
    expect(await prints(env, "copy D", olga)).toBe(want.now);
    return;
  }
  const pat = await paper(env, "Pat Paper");
  if (look === "on paper") {
    const shown: string[] = [];
    await through(async () => void shown.push(await hand(env, pat)));
    expect(shown[0]).toBe(first);
    expect(await listed(env, pat)).toEqual(expect.objectContaining({ ...flags, owed }));
    expect(await hand(env, pat)).toBe(want.holder);
    expect((await listed(env, pat)).owed).toBe(false);
    await holds(pat);
    expect(await prints(env, "copy D", pat)).toBe(want.now);
    return;
  }
  const newt = await paper(env, "Newt First");
  await through(async () => givePaper(env, pat.employeeId));
  expect(await prints(env, "copy D", newt)).toBe(want.now);
  expect(await w3Prints(env)).toBe(want.now);
  expect(await prints(env, "packet", newt)).toBe(want.now);
  expect(await given(env, newt)).toEqual([`admin_print ${want.key}`]);
}
