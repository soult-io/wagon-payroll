/**
 * PAY-317 M2, tests 2, 3, 6 to 9 and 16 — what an own copy does to everything
 * the app sends, posts, prints and shows: no email and no posting, whatever the
 * W-2 says later; no ordinary print or mark; no first download; and a W-2 that
 * went online stays there as before (26 CFR 31.6051-1(j)(5) and (j)(6)).
 * Independent test author, fail-first; amounts and days in pay-317-harness.ts,
 * helpers in pay-317-o-harness.ts. The implementer may not edit this file.
 * Synthetic data only.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { furnishAfterConsent } from "../src/filings/annual.js";
import { furnishCorrectionIfNeeded } from "../src/filings/w2-furnish.js";
import { setPii, UNREADABLE } from "./pay-222-harness.js";
import { notices } from "./pay-222-p2-pr1-harness.js";
import { pdf } from "./pay-222-p2-pr2-harness.js";
import { recompute } from "./pay-236-harness.js";
import { clearMail, got, notifiedYear, oneNotice } from "./pay-295-harness.js";
import { myW2 } from "./pay-299-harness.js";
import { beforeTransaction } from "./pay-299b-harness.js";
import { save } from "./pay-304e-harness.js";
import {
  addRuns,
  answer,
  dailyRun,
  download,
  electronic,
  fileIt,
  give,
  goTo,
  JUNE,
  MARCH,
  mark,
  mine,
  type Person,
  print,
  theList,
  twoRuns,
  voidPay,
  withdraw,
} from "./pay-316-harness.js";
import {
  ann,
  annDiffers,
  AUGUST,
  boot317,
  copyDLook,
  type Env317,
  filedThen,
  leaves,
  look,
  methodsOf,
  packetLook,
  pat,
  PEOPLE,
  plainCopyD,
  reset317,
  versionCopyD,
} from "./pay-317-harness.js";
import { has, insertGiven, rowOf, thenFiled } from "./pay-317-i-harness.js";
import {
  bouncedAnn,
  DAY,
  kept,
  MARKED,
  named,
  olderDownload,
  own,
  ownRows,
  tookBack,
  unchanged,
  WAYS,
} from "./pay-317-o-harness.js";
import { consentViaApi } from "./w2-consent-fixture.js";

let env: Env317;
beforeAll(async () => {
  env = await boot317();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset317(env));

const NOTHING = { mails: [], rows: [] };
const ALREADY = [409, "w2_already_given"];
/** What a late issue does for her W-2, on the 15th. */
const lateIssue = (p: Person) =>
  env.t.db.transaction((tx) =>
    furnishCorrectionIfNeeded(tx as never, env.t.config, p.employeeId, 2026, DAY),
  );

describe("O. 1. to 3. nothing is sent or posted", () => {
  it.each(WAYS)("$name: two daily runs", async ({ make }) => {
    const p = await make(env);
    await own(env, p);
    const rows = await methodsOf(env, p);
    await clearMail(env);
    await twoRuns(env);
    expect(await got(env, p)).toEqual({ mails: [], rows });
  });

  it.each([
    ["went out", true],
    ["haven't gone out", false],
  ])("the W-2 matches again, and the year's notices %s", async (_n, notified) => {
    const p = await annDiffers(env, notified);
    await own(env, p);
    await voidPay(env, p, JUNE);
    expect(await kept(env, p)).toMatchObject({ now: "matches", canRecordAgain: false });
    await twoRuns(env);
    expect(await got(env, p)).toEqual(NOTHING);
    for (const act of [print, mark]) {
      expect(answer(await unchanged(env, () => act(env, p)))).toEqual(ALREADY);
    }
    expect((await download(env, p)).statusCode).toBe(409);
    expect(await mine(env, p)).toMatchObject({ ready: false, downloadable: false });
  });

  it("somebody else gets the notice, and the year counts as notified", async () => {
    const [p, bob] = [await ann(env), await electronic(env, "Bob Matches")];
    await filedThen(env, p);
    await own(env, p);
    await twoRuns(env);
    expect(await got(env, bob)).toEqual(oneNotice());
    expect(await got(env, p)).toEqual(NOTHING);
    expect(await theList(env)).toMatchObject({ notified: true });
  });

  it.each([
    ["still differs", false],
    ["matches again", true],
  ])("she withdraws and agrees again, and there is a late issue; her W-2 %s", async (_n, same) => {
    const p = await annDiffers(env);
    await own(env, p);
    if (same) await voidPay(env, p, JUNE);
    expect(await unchanged(env, () => lateIssue(p))).toBeNull();
    await withdraw(env, p);
    await clearMail(env);
    expect((await consentViaApi(env.t, p.session)).statusCode).toBe(200);
    await twoRuns(env);
    const { mails, rows } = await got(env, p);
    expect(rows).toEqual([]);
    expect(mails.filter((m) => /^w2_(available|changed)/.test(m))).toEqual([]);
  });

  it("on paper, a first consent after the own copy", async () => {
    const p = await pat(env);
    await notifiedYear(env);
    await filedThen(env, p);
    await own(env, p);
    await voidPay(env, p, JUNE);
    expect((await consentViaApi(env.t, p.session)).statusCode).toBe(200);
    await clearMail(env);
    await twoRuns(env);
    expect(await got(env, p)).toEqual(NOTHING);
  });

  it("she is left out of a later record of the filing, and paid again", async () => {
    const p = await ann(env);
    await notifiedYear(env);
    await electronic(env, "Bob Matches");
    const id = await filedThen(env, p);
    await own(env, p);
    await voidPay(env, p);
    await recompute(env as never, id);
    await addRuns(env, p, [MARCH]);
    await clearMail(env);
    await twoRuns(env);
    expect(await got(env, p)).toEqual(NOTHING);
  });
});

describe("O. 6. the business name or address was called wrong", () => {
  const flags = async (p: Person) => {
    const row = await rowOf(env, p);
    return ["employerCorrectionOwed", "employerCorrectionBlocked"].filter((k) => k in row);
  };

  it("before the filing, after the W-2 was posted: nothing is owed in the row or posted", async () => {
    const p = await has(env, "online");
    await goTo(env, 9);
    await save(env, "N", { name: "wrong" });
    await thenFiled(env, p, [JUNE]);
    await own(env, p, DAY, MARKED);
    expect(await flags(p)).toEqual([]);
    await clearMail(env);
    await twoRuns(env);
    expect(await got(env, p)).toEqual({ mails: [], rows: ["portal_notice"] });
    await voidPay(env, p, JUNE);
    expect(await flags(p)).toEqual([]);
    await dailyRun(env, 23);
    expect(await got(env, p)).toEqual({ mails: [], rows: ["portal_notice"] });
  });

  it("after the filing", async () => {
    const p = await bouncedAnn(env);
    await save(env, "N", { name: "wrong" });
    await own(env, p);
    expect(await flags(p)).toEqual([]);
    await clearMail(env);
    await twoRuns(env);
    expect(await got(env, p)).toEqual({ mails: [], rows: ["portal_notice"] });
  });
});

describe("O. 7. recorded while something waits for the employee's lock", () => {
  /** Before each transaction of `run` in turn: she is recorded, and her W-2 matches again. */
  async function atEveryStep(run: () => Promise<unknown>): Promise<void> {
    let steps = 1;
    for (let k = 0; k < steps; k += 1) {
      await reset317(env);
      const p = await annDiffers(env);
      const out = await beforeTransaction(
        env,
        k,
        async () => {
          await own(env, p);
          await voidPay(env, p, JUNE);
        },
        run,
      );
      steps = Math.max(steps, out.transactions);
      expect([k, await got(env, p)]).toEqual([k, NOTHING]);
      expect([k, (await ownRows(env, p)).length]).toEqual([k, 1]);
    }
  }

  it("the year run", async () => {
    await atEveryStep(() => notices(env.deps, DAY));
  });

  it("a late consent", async () => {
    // Ids start again at 1 in each round.
    await atEveryStep(() => furnishAfterConsent(env.deps, 1, DAY));
  });
});

describe("O. 16. taken back", () => {
  it("the W-2 matches: the next run posts it once, with its notice", async () => {
    const p = await annDiffers(env);
    const id = await own(env, p);
    await voidPay(env, p, JUNE);
    await dailyRun(env, 21);
    expect(await got(env, p)).toEqual(NOTHING);
    await tookBack(env, p, id);
    await dailyRun(env, 22);
    await dailyRun(env, 23);
    expect(await got(env, p)).toEqual(oneNotice());
    expect(await look(await download(env, p))).toEqual(packetLook(p));
  });

  it("it still differs: nothing is posted", async () => {
    const p = await annDiffers(env);
    await tookBack(env, p, await own(env, p));
    await clearMail(env);
    await twoRuns(env);
    expect(await got(env, p)).toEqual(NOTHING);
  });

  it("on paper, it matches: print and mark are open again", async () => {
    const p = await pat(env);
    await filedThen(env, p);
    const id = await own(env, p);
    await voidPay(env, p, JUNE);
    expect(answer(await print(env, p))).toEqual(ALREADY);
    await tookBack(env, p, id);
    expect(await look(await print(env, p))).toEqual(packetLook(p));
    expect((await mark(env, p)).statusCode).toBe(200);
  });
});

describe("O. the ordinary print and mark", () => {
  it.each(PEOPLE)("%s: refused, whatever her W-2 is now", async (_n, make) => {
    const p = await make(env);
    await filedThen(env, p);
    await own(env, p);
    const refused = async (now: string) => {
      for (const act of [print, mark]) {
        const res = await unchanged(env, () => act(env, p));
        expect([now, ...answer(res)]).toEqual([now, ...ALREADY]);
      }
    };
    await refused("differs");
    await setPii(env, p.employeeId, { taxId: UNREADABLE });
    await refused("on hold");
    await voidPay(env, p);
    await refused("no W-2 now");
  });

  it("the list doesn't offer them to a former employee either", async () => {
    const p = await bouncedAnn(env);
    await leaves(env, p);
    await own(env, p);
    const { formerEmployeeAccess } = (await theList(env)) as unknown as {
      formerEmployeeAccess: Record<string, unknown>[];
    };
    expect(formerEmployeeAccess).toEqual([
      expect.objectContaining({ employeeId: p.employeeId, canMarkPaper: false }),
    ]);
  });
});

describe("O. 8. she never had it online", () => {
  it.each([
    ["it differs", false],
    ["it matches again", true],
  ])("%s: no download and no version; Copy D as before", async (_n, same) => {
    const p = await annDiffers(env);
    const runs = same ? [MARCH] : [MARCH, JUNE];
    if (!same) expect(await look(await plainCopyD(env, p))).toEqual(copyDLook(p, { runs }));
    await own(env, p);
    if (same) await voidPay(env, p, JUNE);
    expect(answer(await unchanged(env, () => download(env, p)))).toEqual([409, "w2_not_ready"]);
    expect(await mine(env, p)).toEqual({ ready: false, downloadable: false, formCount: null });
    expect((await pdf(env, myW2(1), p.session)).statusCode).toBe(409);
    expect(await rowOf(env, p)).toMatchObject({ versions: [] });
    expect(await look(await plainCopyD(env, p))).toEqual(copyDLook(p, { runs }));
  });
});

describe("O. 9. she had one online", () => {
  it("the filed one, and the notice came back: it stays", async () => {
    const p = await bouncedAnn(env);
    await own(env, p);
    expect(await look(await unchanged(env, () => download(env, p)))).toEqual(packetLook(p));
    expect(await mine(env, p)).toEqual({ ready: true, downloadable: true, formCount: 1 });
    expect(await look(await pdf(env, myW2(1), p.session))).toEqual(packetLook(p));
    expect(await look(await versionCopyD(env, p))).toEqual(copyDLook(p));
  });

  it("the filed one, downloaded without a notice: it stays", async () => {
    const p = await ann(env);
    await give(env, p, "employee_download");
    await filedThen(env, p);
    await own(env, p);
    expect(await look(await unchanged(env, () => download(env, p)))).toEqual(packetLook(p));
  });

  it("a different one from before the filing: no main download; that version still opens", async () => {
    const p = await olderDownload(env, [AUGUST]);
    await own(env, p, DAY, MARKED);
    expect(answer(await unchanged(env, () => download(env, p)))).toEqual([409, "w2_not_ready"]);
    expect(await mine(env, p)).toMatchObject({ ready: false, downloadable: false });
    expect(await look(await pdf(env, myW2(1), p.session))).toEqual(packetLook(p));
  });

  it("an older different one, then the filed one posted: the filed one stays", async () => {
    const p = await ann(env);
    await goTo(env, 7);
    expect((await download(env, p)).statusCode).toBe(200);
    await addRuns(env, p, [JUNE]);
    await dailyRun(env, 8);
    await env.t.pglite.query(
      "UPDATE email_outbox SET status = 'failed', last_attempt_at = created_at WHERE user_id = $1",
      [p.userId],
    );
    await fileIt(env);
    await goTo(env, 14);
    await addRuns(env, p, [AUGUST]);
    await goTo(env, 15);
    await own(env, p, DAY, MARKED);
    expect(await look(await unchanged(env, () => download(env, p)))).toEqual(
      packetLook(p, { runs: [MARCH, JUNE], corrected: true }),
    );
  });

  it("another one from after the filing: no main download of it", async () => {
    const p = await annDiffers(env);
    await insertGiven(env, p, {
      runs: [MARCH, JUNE],
      method: "employee_download",
      on: "2027-01-14",
    });
    await own(env, p);
    expect(answer(await unchanged(env, () => download(env, p)))).toEqual([409, "w2_not_ready"]);
  });

  describe("a former employee", () => {
    it("the filed one: it stays", async () => {
      const p = await bouncedAnn(env);
      await leaves(env, p);
      await own(env, p);
      expect(await look(await unchanged(env, () => download(env, p)))).toEqual(packetLook(p));
    });

    it("a different one from before the filing: the version only", async () => {
      const p = await olderDownload(env, [AUGUST]);
      await leaves(env, p);
      await own(env, p, DAY, MARKED);
      expect((await unchanged(env, () => download(env, p))).statusCode).toBe(409);
      expect(await look(await pdf(env, myW2(1), p.session))).toEqual(packetLook(p));
    });
  });
});

describe('O. "Recompute worksheet" stays safe or not as without the own copy', () => {
  /** Lee isn't in the filing; Ann is. */
  async function withLee(): Promise<Person> {
    const p = await ann(env);
    const lee = await electronic(env, "Lee Missing", []);
    await fileIt(env);
    await goTo(env, 14);
    await addRuns(env, lee, [MARCH]);
    await addRuns(env, p, [JUNE]);
    await goTo(env, 15);
    return p;
  }
  const safe = async () => (await theList(env)).recomputeSafe;

  it("Ann differs: not safe, before and after; her pay is the filed one again: safe", async () => {
    const p = await withLee();
    expect(await safe()).toBe(false);
    await own(env, p);
    expect((await named(env)).notSent).toHaveLength(1);
    expect(await safe()).toBe(false);
    await voidPay(env, p, JUNE);
    expect(await safe()).toBe(true);
  });

  it("all of Ann's pay was voided: not safe", async () => {
    const p = await withLee();
    await own(env, p);
    await voidPay(env, p);
    expect(await safe()).toBe(false);
  });
});
