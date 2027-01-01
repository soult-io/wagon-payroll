/**
 * PAY-317 M2, tests 2, 3, 6 to 9 and 16 — what an own copy does to everything
 * the app sends, posts, prints and shows: no first email and no first posting,
 * whatever the W-2 says later; no ordinary print or mark; no first download; and
 * a W-2 that went online stays there as before (26 CFR 31.6051-1(j)(5) and
 * (j)(6)). A W-2 posted before the filing that differs from the filed one is
 * corrected online, once (PAY-303; more in pay-303-b-own-copy.test.ts).
 * Independent test author; amounts and days in pay-317-harness.ts, helpers in
 * pay-317-o-harness.ts. The implementer may not edit this file. Synthetic data
 * only.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { furnishAfterConsent } from "../src/filings/annual.js";
import { furnishCorrectionIfNeeded } from "../src/filings/w2-furnish.js";
import { run, setPii, TX, UNREADABLE } from "./pay-222-harness.js";
import { notices } from "./pay-222-p2-pr1-harness.js";
import { caRun, pdf } from "./pay-222-p2-pr2-harness.js";
import { recompute } from "./pay-236-harness.js";
import { clearMail, got, notifiedYear, oneNotice } from "./pay-295-harness.js";
import { givePaper, myW2 } from "./pay-299-harness.js";
import { beforeTransaction, setClock } from "./pay-299b-harness.js";
import { save } from "./pay-304e-harness.js";
import {
  addRuns,
  amounts,
  answer,
  AS_FILED,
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
  pastGuard,
  pat,
  PEOPLE,
  plainCopyD,
  reset317,
  versionCopyD,
} from "./pay-317-harness.js";
import { bounce, has, insertGiven, rowOf, thenFiled } from "./pay-317-i-harness.js";
import {
  bouncedAnn,
  DAY,
  kept,
  MARKED,
  named,
  olderDownload,
  own,
  ownRows,
  PLAIN,
  tookBack,
  unchanged,
  WAYS,
} from "./pay-317-o-harness.js";
import { consentViaApi } from "./w2-consent-fixture.js";
import type { FxRun } from "./w2-state-oracle.js";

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

describe("O. 1. to 3. she was given no W-2 here: nothing is sent or posted", () => {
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

  it("before the filing, after the W-2 was posted: no flag; posted once her W-2 matches the filing", async () => {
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
    const once = { mails: ["w2_changed"], rows: ["portal_notice", "portal_notice"] };
    for (const day of [23, 24]) {
      await dailyRun(env, day);
      expect([day, await got(env, p)]).toEqual([day, once]);
      expect([day, await flags(p)]).toEqual([day, []]);
    }
  });

  it("after the filing, and the notice came back: no flag, and nothing is posted", async () => {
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

describe("O. 9. she had one online: the newest of them stays, as it was given", () => {
  type Look = Parameters<typeof packetLook>[1];
  /** Her download is this copy, nothing is recorded for it, and her list says the same. */
  async function keeps(p: Person, l: Look): Promise<void> {
    expect(await look(await unchanged(env, () => download(env, p)))).toEqual(packetLook(p, l));
    expect(await mine(env, p)).toEqual({ ready: true, downloadable: true, formCount: 1 });
    const res = await pdf(env, "/api/my/w2", p.session);
    const { w2s } = res.json() as { w2s: { year: number; corrected: boolean }[] };
    expect(w2s.find((w) => w.year === 2026)?.corrected).toBe(l?.corrected === true);
  }
  const SEPTEMBER = run("2026-09", TX, 0, { grossCents: 300_000 });
  /** Posted with 5,123.47 on the 8th; filed with 6,123.47; 8,123.47 now. */
  async function postedOther(): Promise<Person> {
    const p = await has(env, "online");
    await goTo(env, 10);
    await addRuns(env, p, [JUNE]);
    await thenFiled(env, p, [AUGUST]);
    return p;
  }

  it("the filed one, and the notice came back", async () => {
    const p = await bouncedAnn(env);
    await own(env, p);
    await keeps(p, {});
    expect(await look(await pdf(env, myW2(1), p.session))).toEqual(packetLook(p));
    expect(await look(await versionCopyD(env, p))).toEqual(copyDLook(p));
  });

  it("the filed one, downloaded without a notice", async () => {
    const p = await ann(env);
    await give(env, p, "employee_download");
    await filedThen(env, p);
    await own(env, p);
    await keeps(p, {});
  });

  it("posted, and different from the filing; also once her W-2 matches the filing again", async () => {
    const p = await postedOther();
    await own(env, p, DAY, MARKED);
    await keeps(p, {});
    await voidPay(env, p, AUGUST);
    expect(await kept(env, p)).toMatchObject({ now: "matches" });
    await keeps(p, {});
  });

  it("downloaded, and different from the filing", async () => {
    const p = await olderDownload(env, [AUGUST]);
    await own(env, p, DAY, MARKED);
    await keeps(p, {});
    expect(await look(await pdf(env, myW2(1), p.session))).toEqual(packetLook(p));
  });

  /** Downloaded with 5,123.47 on the 7th; 6,123.47 posted on the 8th, CORRECTED. */
  async function twoOnline(beforeFiling: FxRun[], later: FxRun[]): Promise<Person> {
    const p = await ann(env);
    await goTo(env, 7);
    expect((await download(env, p)).statusCode).toBe(200);
    await addRuns(env, p, [JUNE]);
    await dailyRun(env, 8);
    await goTo(env, 10);
    await addRuns(env, p, beforeFiling);
    await thenFiled(env, p, later);
    return p;
  }
  it("two of them, and the newest is the filed one: that one, with its mark", async () => {
    const p = await twoOnline([], [AUGUST]);
    await bounce(env, p);
    await own(env, p, DAY, MARKED);
    await keeps(p, { runs: [MARCH, JUNE], corrected: true });
  });

  it("two of them, both different from the filing: the newest, with its mark", async () => {
    const p = await twoOnline([AUGUST], [SEPTEMBER]);
    await own(env, p, DAY, MARKED);
    await keeps(p, { runs: [MARCH, JUNE], corrected: true });
  });

  it("another one from after the filing, and her W-2 changed again: that one", async () => {
    const p = await annDiffers(env);
    const runs = [MARCH, JUNE];
    await insertGiven(env, p, { runs, method: "employee_download", on: "2027-01-14" });
    await addRuns(env, p, [AUGUST]);
    await own(env, p);
    await keeps(p, { runs });
  });

  it("a later one on paper doesn't count as online", async () => {
    const p = await has(env, "online");
    await goTo(env, 9);
    await addRuns(env, p, [JUNE]);
    await givePaper(env, p.employeeId);
    await goTo(env, 10);
    await addRuns(env, p, [AUGUST]);
    await thenFiled(env, p, [SEPTEMBER]);
    await own(env, p, DAY, MARKED);
    await keeps(p, {});
  });

  it("only one on paper: none", async () => {
    const p = await has(env, "on paper");
    await goTo(env, 10);
    await addRuns(env, p, [JUNE]);
    await thenFiled(env, p, [AUGUST]);
    await own(env, p, DAY, MARKED);
    expect(answer(await unchanged(env, () => download(env, p)))).toEqual([409, "w2_not_ready"]);
    expect(await mine(env, p)).toEqual({ ready: false, downloadable: false, formCount: null });
  });

  it("its stored figures are damaged: refused, and never today's", async () => {
    const p = await postedOther();
    await own(env, p, DAY, MARKED);
    await pastGuard(
      env,
      "w2_furnished_figures",
      "UPDATE w2_furnished_figures SET figures = jsonb_set(figures, '{box1Cents}', '1')",
    );
    expect(answer(await unchanged(env, () => download(env, p)))).toEqual([409, "w2_not_ready"]);
    expect(await mine(env, p)).toMatchObject({ ready: false, downloadable: false });
  });

  describe("46. her W-2 here is on hold, or gone", () => {
    const NOW: [string, (p: Person) => Promise<void>][] = [
      // Pay in California, whose number isn't on file.
      ["on hold", (p) => addRuns(env, p, [caRun("2026-10")])],
      ["gone", (p) => voidPay(env, p)],
    ];
    const STATES: [string, (p: Person) => Promise<void>][] = [
      ["she works there", async () => undefined],
      ["she left", (p) => leaves(env, p)],
      ["she withdrew", (p) => withdraw(env, p)],
    ];
    const CASES = NOW.flatMap(([now, change]) =>
      STATES.map(([state, act]) => [now, state, change, act] as const),
    );
    it.each(CASES)(
      "%s, %s: the same copy, and the year is in her list",
      async (_n, _s, change, act) => {
        const p = await postedOther();
        await act(p);
        await own(env, p, DAY, MARKED);
        const before = (await download(env, p)).rawPayload;
        await change(p);
        const now = _n === "on hold" ? "on_hold" : "no_w2_now";
        expect(await kept(env, p)).toMatchObject({ now });
        const res = await unchanged(env, () => download(env, p));
        expect(answer(res)).toEqual([200, "PDF"]);
        expect(await amounts(res)).toEqual([AS_FILED]);
        expect(res.rawPayload.equals(before)).toBe(true);
        expect(await mine(env, p)).toEqual({ ready: true, downloadable: true, formCount: 1 });
      },
    );

    it.each(NOW)("%s, and nothing went online: none", async (_n, change) => {
      const p = await annDiffers(env);
      await own(env, p);
      await change(p);
      expect((await unchanged(env, () => download(env, p))).statusCode).toBe(409);
    });
  });

  it.each([
    ["the filed one", () => bouncedAnn(env), PLAIN],
    ["a posted one that differs", postedOther, MARKED],
    ["two of them", () => twoOnline([AUGUST], [SEPTEMBER]), MARKED],
  ] as [string, () => Promise<Person>, string[]][])(
    "46. %s: the download, the versions and the list are the same before, after, and once taken back",
    async (_n, make, ask) => {
      const p = await make();
      const answers = async () => {
        const list = await pdf(env, "/api/my/w2", p.session);
        const { w2s } = list.json() as {
          w2s: { versions: { version: number; current: boolean }[] }[];
        };
        const versions = w2s[0]?.versions ?? [];
        expect(versions.map((v) => v.current)).toEqual(
          versions.map((_, i, all) => i === all.length - 1),
        );
        const files = [await download(env, p)];
        for (const { version } of versions) files.push(await pdf(env, myW2(version), p.session));
        expect(files.map((f) => f.statusCode)).toEqual(files.map(() => 200));
        return { w2s, files: files.map((f) => f.rawPayload.toString("hex")) };
      };
      const before = await answers();
      const id = await own(env, p, DAY, ask);
      expect(await answers()).toEqual(before);
      await tookBack(env, p, id);
      expect(await answers()).toEqual(before);
    },
  );

  describe("she left, or withdrew her consent", () => {
    const ENDS: [string, (p: Person) => Promise<void>][] = [
      ["she left", (p) => leaves(env, p)],
      ["she withdrew after the posting", (p) => withdraw(env, p)],
    ];
    const COPIES: [string, () => Promise<Person>, string[]][] = [
      ["the filed one", () => bouncedAnn(env), PLAIN],
      ["a posted one that differs", postedOther, MARKED],
      ["a downloaded one that differs", () => olderDownload(env, [AUGUST]), MARKED],
    ];
    const CASES = ENDS.flatMap(([end, act]) =>
      COPIES.map(([copy, make, ask]) => [end, copy, act, make, ask] as const),
    );
    it.each(CASES)("%s, %s", async (_e, _c, act, make, ask) => {
      const p = await make();
      await act(p);
      await own(env, p, DAY, ask);
      await keeps(p, {});
    });

    /** October 15, 2027 ends at 22:00 UTC in Madrid: 23:30 on that day, and 00:30 on the next. */
    const [LAST_DAY, DAY_AFTER] = ["2027-10-15T21:30:00Z", "2027-10-15T22:30:00Z"] as const;
    it.each([
      ["she left: her sign-in ends with it, as before", leaves, [403, "account_disabled"]],
      ["she withdrew", withdraw, [409, "w2_not_available"]],
    ] as [string, (e: Env317, p: Person) => Promise<void>, [number, string]][])(
      "through October 15, 2027, and not on the day after; %s",
      async (_n, act, refused) => {
        const p = await postedOther();
        await act(env, p);
        await own(env, p, DAY, MARKED);
        await setClock(env, LAST_DAY);
        await keeps(p, {});
        await setClock(env, DAY_AFTER);
        expect(answer(await unchanged(env, () => download(env, p)))).toEqual(refused);
      },
    );

    it("her consent is in force: also after that day, as without an own copy", async () => {
      const p = await postedOther();
      await own(env, p, DAY, MARKED);
      await setClock(env, DAY_AFTER);
      await keeps(p, {});
    });

    it.each(ENDS)("%s, and nothing went online: none", async (_e, act) => {
      const p = await annDiffers(env);
      await act(p);
      await own(env, p);
      const res = await unchanged(env, () => download(env, p));
      expect([403, 409]).toContain(res.statusCode);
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
