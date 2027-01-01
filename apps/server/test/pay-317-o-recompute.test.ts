/**
 * PAY-317 M2, tests 32, 42, 44 and 45, and 12 for the same people — "Recompute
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
import { givePaper } from "./pay-299-harness.js";
import { recompute } from "./pay-236-harness.js";
import { clearMail, got, notifiedYear } from "./pay-295-harness.js";
import {
  addRuns,
  answer,
  download,
  electronic,
  fileIt,
  goTo,
  JUNE,
  MARCH,
  mark,
  mine,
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
  cannot,
  type Env317,
  filedThen,
  look,
  methodsOf,
  offered,
  packetLook,
  PEOPLE,
  reset317,
} from "./pay-317-harness.js";
import { bounce, has, insertGiven, posts, thenFiled } from "./pay-317-i-harness.js";
import {
  DAY,
  downloadsOn,
  givenRow,
  kept,
  keptEntry,
  MARKED,
  may,
  mayEntry,
  named,
  own,
  ownRows,
  PLAIN,
  recordOwn,
  refusesOwn,
  tookBack,
  unchanged,
} from "./pay-317-o-harness.js";
import type { FxRun } from "./w2-state-oracle.js";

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

describe("O. 45. CORRECTED is confirmed only when both records ask for it", () => {
  const HINT = { ...SUPPORT, markHint: true as const };
  const ASKED = { ...SUPPORT, ask: MARKED, earliest: "2027-01-08" };
  type Get = (p: Person) => Promise<unknown>;
  const loads: Get = (p) => downloadsOn(env, p, 8);
  const posted: Get = () => posts(env, 8);
  const handed: Get = async (p) => {
    await goTo(env, 8);
    await givePaper(env, p.employeeId);
  };
  const WAYS_TO_GET = [
    ["downloaded", loads],
    ["posted", posted],
    ["on paper", handed],
  ] as [string, Get][];

  /** Filed with her W-2 of the 12th; `later` on the 14th, and the worksheet stored again. */
  async function twice(p: Person, later: readonly FxRun[]): Promise<number> {
    const id = await fileIt(env);
    await goTo(env, 14);
    await addRuns(env, p, later);
    await recompute(env as never, id);
    await goTo(env, 15);
    await clearMail(env);
    return id;
  }
  /** Not asked; recorded as not confirmed; support stays. */
  async function notAsked(p: Person, entry: Parameters<typeof mayEntry>[1]): Promise<void> {
    expect(await may(env, p)).toEqual(mayEntry(p, entry));
    const act = () => recordOwn(env, p, { confirmed: MARKED });
    await refusesOwn(env, act, 409, "w2_filed_changed");
    const rows = await methodsOf(env, p);
    const id = await own(env, p);
    expect(await ownRows(env)).toEqual([givenRow(env, p, id, { filed_revision: 2 })]);
    expect(await kept(env, p)).toEqual(keptEntry(p, id, SUPPORT));
    await quiet(p, rows);
  }
  async function asked(p: Person): Promise<void> {
    expect(await may(env, p)).toEqual(mayEntry(p, ASKED));
    await refusesOwn(env, () => recordOwn(env, p), 409, "w2_filed_changed");
    const rows = await methodsOf(env, p);
    const id = await own(env, p, DAY, MARKED);
    expect(await kept(env, p)).toEqual(keptEntry(p, id, { ...SUPPORT, corrected: true }));
    await quiet(p, rows);
  }

  it.each(WAYS_TO_GET)(
    "she has the W-2 of the first record, %s: not asked, a hint",
    async (_n, get) => {
      const p = await ann(env);
      await get(p);
      await twice(p, [JUNE]);
      await notAsked(p, HINT);
    },
  );

  it.each(WAYS_TO_GET)(
    "she has the W-2 of the second record, %s: not asked, a hint",
    async (_n, get) => {
      const p = await ann(env, [MARCH, JUNE]);
      await get(p);
      await goTo(env, 10);
      await voidPay(env, p, JUNE);
      await twice(p, [JUNE]);
      await notAsked(p, HINT);
    },
  );

  it.each(WAYS_TO_GET)(
    "she has a third version from before the filing, %s: asked",
    async (_n, get) => {
      const p = await ann(env);
      await get(p);
      await goTo(env, 10);
      await addRuns(env, p, [JUNE]);
      await twice(p, [AUGUST]);
      await asked(p);
    },
  );

  it.each(WAYS_TO_GET)(
    "she had both versions before the filing, one downloaded, the other %s: asked",
    async (_n, get) => {
      const p = await ann(env);
      await loads(p);
      await addRuns(env, p, [JUNE]);
      await get(p);
      await goTo(env, 10);
      await voidPay(env, p, JUNE);
      await twice(p, [JUNE]);
      await asked(p);
    },
  );

  it("given nothing: neither asked nor a hint", async () => {
    const p = await ann(env);
    await twice(p, [JUNE]);
    await notAsked(p, SUPPORT);
  });

  it("only another one from after the filing: neither asked nor a hint", async () => {
    const p = await ann(env);
    await twice(p, [JUNE]);
    const runs = [MARCH, JUNE, AUGUST];
    await insertGiven(env, p, { runs, method: "employee_download", on: "2027-01-14" });
    await notAsked(p, SUPPORT);
  });

  it.each([
    ["guard: she downloaded the W-2 of the first record: no older copy is named", [JUNE], []],
    ["she downloaded a third version: an older copy is named", [AUGUST], [JUNE]],
  ])("%s in the list of those who may need one", async (_n, later, before) => {
    const p = await ann(env);
    await loads(p);
    await goTo(env, 10);
    await addRuns(env, p, before);
    await twice(p, later);
    expect(await offered(env, p)).toEqual(
      cannot(p, SUPPORT.support, {
        revision: 2,
        ...(before.length > 0 ? { olderCopy: true as const } : {}),
      }),
    );
  });

  it("the same details in both records: nothing of this", async () => {
    const p = await has(env, "online");
    const bob = await electronic(env, "Bob Matches");
    await fileIt(env).then(async (id) => {
      await goTo(env, 14);
      await addRuns(env, bob, [JUNE]);
      await recompute(env as never, id);
    });
    await addRuns(env, p, [AUGUST]);
    await goTo(env, 15);
    expect(await may(env, p)).toBeUndefined();
    await refusesOwn(env, () => recordOwn(env, p), 409, "w2_already_given");
    expect(await may(env, bob)).toEqual(mayEntry(bob, SUPPORT));
  });
});

describe("O. 9. the W-2 that went online stays hers", () => {
  it.each([
    ["the one of the first record", [MARCH], []],
    ["a third one from before the filing", [MARCH], [JUNE]],
  ] as [string, FxRun[], FxRun[]][])("%s", async (_n, runs, before) => {
    const p = await has(env, "online", runs);
    await goTo(env, 10);
    await addRuns(env, p, before);
    const later = before.length > 0 ? [AUGUST] : [JUNE];
    await recompute(env as never, await thenFiled(env, p, later));
    await own(env, p, DAY, before.length > 0 ? MARKED : PLAIN);
    const res = await unchanged(env, () => download(env, p));
    expect(await look(res)).toEqual(packetLook(p, { runs }));
    expect(await mine(env, p)).toEqual({ ready: true, downloadable: true, formCount: 1 });
  });
});

describe("O. 44. whether she could be recorded again", () => {
  it("a W-2 posted before the filing is the one of the second record: yes, and the route agrees", async () => {
    const p = await has(env, "online");
    await goTo(env, 10);
    await addRuns(env, p, [JUNE]);
    const filing = await thenFiled(env, p, [AUGUST]);
    const id = await own(env, p, DAY, MARKED);
    await voidPay(env, p, JUNE);
    await voidPay(env, p, AUGUST);
    await recompute(env as never, filing);
    expect(await kept(env, p)).toEqual(
      keptEntry(p, id, { ...SUPPORT, corrected: true, recordChanged: true, canRecordAgain: true }),
    );
    await tookBack(env, p, id);
    expect(await may(env, p)).toEqual(mayEntry(p, { ...SUPPORT, markHint: true }));
    await own(env, p);
  });
});
