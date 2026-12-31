/**
 * PAY-317 M1, tests 17 to 25 — print and mark against repeats and against
 * changes in between: a second click, "Recompute worksheet", voided pay, the
 * daily run. The paper the employee holds is what is recorded (ruling B6);
 * nothing new is printed once the filing's record changed (L4, L9).
 * Independent test author, fail-first; contract, amounts and days in
 * pay-317-harness.ts. The implementer may not edit this file. Synthetic data
 * only.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { mails } from "./pay-222-p2-pr2-harness.js";
import { recompute } from "./pay-236-harness.js";
import { clearMail, got, legalNotice, notifiedYear } from "./pay-295-harness.js";
import {
  addRuns,
  dailyRun,
  electronic,
  fileIt,
  goTo,
  JUNE,
  MARCH,
  type Person,
  theList,
  twoRuns,
  voidPay,
} from "./pay-316-harness.js";
import {
  ann,
  annDiffers,
  arrays,
  ASK,
  AUGUST,
  boot317,
  cannot,
  confirm,
  copyDLook,
  type Env317,
  errorOf,
  events,
  filedThen,
  GIVEN,
  given,
  handed,
  linked,
  look,
  markGiven,
  methodsOf,
  nothing,
  offered,
  openLink,
  packetLook,
  PLACES,
  PRINTED,
  printed,
  recorded,
  refuses,
  refusesBoth,
  reset317,
  said,
  versionCopyD,
  VIAS,
} from "./pay-317-harness.js";

let env: Env317;
beforeAll(async () => {
  env = await boot317();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset317(env));

const GIVEN_OK = [200, { furnished: "paper", corrected: false }];
const ENDED = [410, { error: "w2_print_ended" }];
const RUNS_T = { runs: [MARCH, JUNE] };

describe("C. repeats", () => {
  it.each(["one after the other", "at the same time"])(
    "17. marked twice, %s: one record",
    async (how) => {
      const p = await annDiffers(env);
      const printId = await printed(env, p);
      const mark = () => markGiven(env, p, printId, "2027-01-15");
      const both =
        how === "at the same time"
          ? await Promise.all([mark(), mark()])
          : [await mark(), await mark()];
      expect(both.map(said)).toEqual([GIVEN_OK, GIVEN_OK]);
      expect(await methodsOf(env, p)).toEqual(["paper_handed"]);
      expect(await events(env, GIVEN, p)).toHaveLength(1);
    },
  );

  it("17. after the mark: another day is refused, and so is a new print", async () => {
    const p = await annDiffers(env);
    const printId = await printed(env, p);
    await goTo(env, 16);
    await given(env, p, printId, "2027-01-15");
    const body = { error: "w2_already_given" };
    await refuses(env, () => markGiven(env, p, printId, "2027-01-16"), 409, body);
    await refusesBoth(env, p, body);
  });

  it("18. confirmed twice on one day, also at the same time: the same print; the next day a new one", async () => {
    const p = await annDiffers(env);
    const first = await printed(env, p);
    expect(await printed(env, p, { ask: [...ASK].reverse() })).toBe(first);
    const both = await Promise.all([printed(env, p), printed(env, p)]);
    expect(both).toEqual([first, first]);
    expect(await events(env, PRINTED, p)).toHaveLength(1);
    await goTo(env, 16);
    expect(await printed(env, p)).not.toBe(first);
    expect(await events(env, PRINTED, p)).toHaveLength(2);
  });

  it("18. two confirmations at once on a day without a print: one event", async () => {
    const p = await annDiffers(env);
    const [a, b] = await Promise.all([printed(env, p), printed(env, p)]);
    expect(a).toBe(b);
    expect(await events(env, PRINTED, p)).toHaveLength(1);
  });

  it("18. another admin on the same day: a print of their own", async () => {
    const p = await annDiffers(env);
    const mine = await printed(env, p);
    const theirs = await printed(env, p, { headers: env.admin2 });
    expect(theirs).not.toBe(mine);
    expect((await events(env, PRINTED, p)).map((e) => e.actor_id)).toEqual([
      env.admins.a,
      env.admins.b,
    ]);
  });
});

describe('C. "Recompute worksheet"', () => {
  it("19. between print and mark, with other figures: the link ends, the paper is recorded, no reprint", async () => {
    const p = await ann(env);
    await notifiedYear(env);
    const id = await filedThen(env, p);
    const printId = await printed(env, p);
    await recompute(env as never, id);

    expect(said(await openLink(env, p, printId))).toEqual(ENDED);
    const print = { id: printId, on: "2027-01-15", earliest: "2027-01-15", corrected: false };
    expect(await offered(env, p)).toEqual(
      cannot(p, "w2_revisions_differ", {
        now: "matches",
        revision: 2,
        print,
        ordinary: true,
      }),
    );
    await given(env, p, printId, "2027-01-15");
    const [event] = await events(env, GIVEN, p);
    expect(event?.after.revision, "the printed revision").toBe(1);
    // T is the latest revision, so it differs from the paper.
    expect(await recorded(env, p)).toEqual(handed(p, "2027-01-15", { recordChanged: true }));

    const reprint = PLACES["the ordinary print packet"];
    expect(errorOf(await nothing(env, () => reprint(env, p)))).toEqual([
      409,
      "w2_revisions_differ",
    ]);
    await clearMail(env);
    await twoRuns(env);
    expect(await got(env, p)).toEqual({ mails: [], rows: ["paper_handed"] });
  });

  it("20. before any print: refused as filed; the ordinary print works, because the W-2 matches now", async () => {
    const p = await ann(env);
    const id = await filedThen(env, p);
    await recompute(env as never, id);
    await refusesBoth(env, p, { error: "w2_revisions_differ" }, ASK, 2);
    expect(await offered(env, p)).toBeUndefined();
    expect(await look(await PLACES["the ordinary print packet"](env, p))).toEqual(
      packetLook(p, RUNS_T),
    );
  });

  /** Her figures are the filed ones again while the worksheet follows Bob's. */
  async function onlyBobChanged(): Promise<{ p: Person; printId: number }> {
    const p = await ann(env);
    const bob = await electronic(env, "Bob Matches");
    const id = await filedThen(env, p);
    const printId = await printed(env, p);
    await voidPay(env, p, JUNE);
    await addRuns(env, bob, [JUNE]);
    await recompute(env as never, id);
    return { p, printId };
  }

  it("21. it changed only somebody else: the link opens and the mark is recorded", async () => {
    const { p, printId } = await onlyBobChanged();
    expect(await look(await openLink(env, p, printId))).toEqual(packetLook(p));
    await given(env, p, printId, "2027-01-15");
    expect(await recorded(env, p)).toEqual(handed(p, "2027-01-15", { differsNow: false }));
  });

  it("23. the page still shows revision 1 while the filing is at 2: read again, nothing is written", async () => {
    const { p } = await onlyBobChanged();
    await addRuns(env, p, [AUGUST]);
    await refuses(env, () => confirm(env, p), 409, { error: "w2_filed_changed" });
    await printed(env, p, { revision: 2 });
  });

  it.each(VIAS)(
    "22. after the mark: her copy stays 5,123.47 online and on Copy D (%s)",
    async (via) => {
      const p = await ann(env);
      const id = await filedThen(env, p);
      await linked(env, p, via);
      await recompute(env as never, id);
      expect(await look(await PLACES["the own download"](env, p))).toEqual(packetLook(p));
      expect(await look(await versionCopyD(env, p))).toEqual(copyDLook(p));
    },
  );
});

describe("C. the pay changes between print and mark", () => {
  it("24. all her pay is voided: the paper is recorded", async () => {
    const p = await annDiffers(env);
    const printId = await printed(env, p);
    await voidPay(env, p);
    expect((await openLink(env, p, printId)).statusCode, "the link").toBe(200);
    await given(env, p, printId, "2027-01-15");
    expect((await arrays(env)).givenAsFiled).toEqual([handed(p, "2027-01-15", { noW2Now: true })]);
  });

  it("24. the filed amount is back and the daily run posts it: the mark is refused, one notice in all", async () => {
    const p = await annDiffers(env);
    const printId = await printed(env, p);
    await voidPay(env, p, JUNE);
    await dailyRun(env, 16);
    await refuses(env, () => markGiven(env, p, printId, "2027-01-15"), 409, {
      error: "w2_already_given",
    });
    await dailyRun(env, 17);
    expect(await got(env, p)).toEqual({ mails: [legalNotice()], rows: ["portal_notice"] });
    expect(await mails(env, p.userId, "w2_available")).toHaveLength(1);
  });

  it("24. the filed amount is back before any daily run: recorded, and no notice follows", async () => {
    const p = await annDiffers(env);
    const printId = await printed(env, p);
    await voidPay(env, p, JUNE);
    expect((await openLink(env, p, printId)).statusCode, "the link").toBe(200);
    await given(env, p, printId, "2027-01-15");
    await twoRuns(env);
    expect(await got(env, p)).toEqual({ mails: [], rows: ["paper_handed"] });
  });
});

describe("C. recomputeSafe, with Lee not in the filing", () => {
  /** Lee has pay since the 14th and isn't in the filing; Ann is, with 5,123.47. */
  async function withLee(changed: boolean): Promise<Person> {
    const p = await ann(env);
    const lee = await electronic(env, "Lee Missing", []);
    await fileIt(env);
    await goTo(env, 14);
    await addRuns(env, lee, [MARCH]);
    if (changed) await addRuns(env, p, [JUNE]);
    await goTo(env, 15);
    return p;
  }
  const safe = async () => (await theList(env)).recomputeSafe;

  it.each(VIAS)(
    "25. false: it would overwrite the figures of Ann's paper copy (%s)",
    async (via) => {
      await linked(env, await withLee(true), via);
      expect(await safe()).toBe(false);
    },
  );

  it.each(VIAS)("25. true again once her pay is the filed one (%s)", async (via) => {
    const p = await withLee(true);
    await linked(env, p, via);
    await voidPay(env, p, JUNE);
    expect(await safe()).toBe(true);
  });

  it("guard: 25. true: Ann matches and has no copy", async () => {
    await withLee(false);
    expect(await safe()).toBe(true);
  });
});
