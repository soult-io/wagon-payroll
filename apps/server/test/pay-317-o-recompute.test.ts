/**
 * PAY-317 M2, tests 32 and 42, and 12 for the same people — "Recompute
 * worksheet" stored other figures for an employee: no new W-2 goes out for
 * them, the owner can record the copies they gave, and is sent to support
 * before and after that.
 *
 * Revision 1, January 12, 2027: 5,123.47. June is added on the 14th and
 * revision 2 stores 6,123.47, which is also the W-2 of now. Independent test
 * author, fail-first; helpers in pay-317-o-harness.ts. The implementer may not
 * edit this file. Synthetic data only.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { recompute } from "./pay-236-harness.js";
import { clearMail, got, notifiedYear } from "./pay-295-harness.js";
import {
  addRuns,
  answer,
  download,
  JUNE,
  mark,
  type Person,
  print,
  twoRuns,
  voidPay,
} from "./pay-316-harness.js";
import { bodyOfMail, mailsOfA, send } from "./pay-316-pr2-harness.js";
import {
  ann,
  AUGUST,
  boot317,
  type Env317,
  filedThen,
  PEOPLE,
  reset317,
} from "./pay-317-harness.js";
import { bounce, has, thenFiled } from "./pay-317-i-harness.js";
import {
  givenRow,
  kept,
  keptEntry,
  may,
  mayEntry,
  named,
  own,
  ownRows,
  tookBack,
  unchanged,
} from "./pay-317-o-harness.js";

let env: Env317;
beforeAll(async () => {
  env = await boot317();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset317(env));

const SUPPORT = { support: "w2_revisions_differ" };
/** Given nothing; revision 2 has her W-2 of now. */
async function conflict(make: typeof ann = ann): Promise<{ p: Person; id: number }> {
  const p = await make(env);
  await notifiedYear(env);
  const id = await filedThen(env, p);
  await recompute(env as never, id);
  await clearMail(env);
  return { p, id };
}
const quiet = async (p: Person, rows: string[] = []) => {
  await clearMail(env);
  await twoRuns(env);
  expect(await got(env, p)).toEqual({ mails: [], rows });
};

describe("O. 42. given nothing, and the filing on record has two W-2s of theirs", () => {
  it.each(PEOPLE)("%s: it can be recorded, and support stays", async (_n, make) => {
    const { p } = await conflict(make);
    expect(await may(env, p)).toEqual(mayEntry(p, SUPPORT));
    const id = await own(env, p);
    expect(await ownRows(env)).toEqual([givenRow(env, p, id, { filed_revision: 2 })]);
    expect(await kept(env, p)).toEqual(keptEntry(p, id, SUPPORT));
    expect(await named(env)).toMatchObject({ notSent: [], asFiled: [] });
    await quiet(p);
  });

  it("named in the email until it is recorded, and again in the next stage once taken back", async () => {
    const { p } = await conflict();
    const on = async (day: string) => {
      const n = (await mailsOfA(env)).length;
      await send(env, day);
      return (await mailsOfA(env)).slice(n).map((m) => bodyOfMail(m.bodyHtml));
    };
    const [first] = await on("2027-01-16");
    expect(first).toContain(p.name);
    const id = await own(env, p);
    expect(await on("2027-01-25")).toEqual([]);
    await tookBack(env, p, id);
    expect((await named(env)).notSent).toEqual([p.employeeId]);
    expect(await on("2027-01-26"), "the stage it was away in").toHaveLength(1);
    expect(await on("2027-01-27")).toEqual([]);
    await quiet(p);
  });

  it("the W-2 of revision 1 is back: still nothing goes out, and it can still be recorded", async () => {
    const { p, id } = await conflict();
    await voidPay(env, p, JUNE);
    await recompute(env as never, id);
    expect(await may(env, p)).toEqual(mayEntry(p, SUPPORT));
    const copy = await own(env, p);
    expect(await ownRows(env)).toEqual([givenRow(env, p, copy, { filed_revision: 3 })]);
    expect(await kept(env, p)).toEqual(keptEntry(p, copy, SUPPORT));
    await quiet(p);
  });
});

describe("O. 32. stored again with other figures after the own copy", () => {
  it("the record changed, and support has to look at it; nothing goes out", async () => {
    const p = await ann(env);
    await notifiedYear(env);
    const filing = await filedThen(env, p);
    const id = await own(env, p);
    await recompute(env as never, filing);
    expect(await kept(env, p)).toEqual(keptEntry(p, id, { ...SUPPORT, recordChanged: true }));
    for (const act of [print, mark]) {
      expect(answer(await unchanged(env, () => act(env, p)))).toEqual([409, "w2_already_given"]);
    }
    expect(answer(await unchanged(env, () => download(env, p)))).toEqual([409, "w2_not_ready"]);
    await quiet(p);
    await tookBack(env, p, id);
    expect(await may(env, p)).toEqual(mayEntry(p, SUPPORT));
    await quiet(p);
  });

  it("the first figures are stored again: not changed any more, and support stays", async () => {
    const p = await ann(env);
    const filing = await filedThen(env, p);
    const id = await own(env, p);
    await recompute(env as never, filing);
    await voidPay(env, p, JUNE);
    await recompute(env as never, filing);
    expect(await kept(env, p)).toEqual(keptEntry(p, id, SUPPORT));
  });
});

describe("O. 12. she has a W-2, and the filing on record has two of hers", () => {
  it.each([
    ["the stored one", []],
    ["a third amount", [AUGUST]],
  ])("its notice came back, and her W-2 of now is %s: it can be recorded", async (_n, more) => {
    const p = await has(env, "online");
    await bounce(env, p);
    await recompute(env as never, await thenFiled(env, p));
    await addRuns(env, p, more);
    expect(await may(env, p)).toEqual(mayEntry(p, SUPPORT));
    const id = await own(env, p);
    expect(await kept(env, p)).toEqual(keptEntry(p, id, SUPPORT));
    await quiet(p, ["portal_notice"]);
  });
});
