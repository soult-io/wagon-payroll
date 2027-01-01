/**
 * PAY-303, part B — the corrected posting of a filed year against "Mark as
 * filed", a recompute, another daily step and failures: never from a mix of
 * before and after, and never twice. PGlite has one connection, so the other
 * request runs to its end just before a transaction, and the order of the locks
 * is read from the statements. Independent test author; rule, amounts and days
 * in pay-303-b-harness.ts. The implementer may not edit this file. Synthetic
 * data only. "guard:" = holds without the posting too.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { furnishCorrectionIfNeeded, reconcileW2Furnishings } from "../src/filings/w2-furnish.js";
import { recompute } from "./pay-236-harness.js";
import { mailFails, mailWorks, tickAt } from "./pay-295-harness.js";
import { beforeTransaction, file, transactionsOf } from "./pay-299b-harness.js";
import { record } from "./pay-303-a-harness.js";
import {
  at,
  boot303b,
  BOTH,
  changedMails,
  gap,
  notice,
  noon,
  posted,
  postsNothing,
  recomputed,
  says,
  SMALL,
} from "./pay-303-b-harness.js";
import { addRuns, dailyRun, fileIt, goTo, JUNE, type Person, voidPay } from "./pay-316-harness.js";
import {
  AUGUST,
  copiesOf,
  copyDLook,
  type Env317,
  look,
  reset317,
  versionCopyD,
} from "./pay-317-harness.js";

let env: Env317;
beforeAll(async () => {
  env = await boot303b();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset317(env));

const step = () => reconcileW2Furnishings(env.deps as never);
/** One corrected W-2 with the filed figures and one notice. */
async function postedOnce(p: Person): Promise<void> {
  expect((await record(env, p)).copies).toEqual(["portal_notice", "portal_notice"]);
  expect(await changedMails(env, p)).toHaveLength(1);
  expect(await look(await versionCopyD(env, p, 2))).toEqual(copyDLook(p, { runs: BOTH }));
}
/** Nothing but the first W-2: no row, no frozen figures, no email. */
async function notPosted(p: Person): Promise<void> {
  const { copies, figures, mails } = await record(env, p);
  expect({ copies, figures, mails: mails.length }).toEqual({
    copies: ["portal_notice"],
    figures: 1,
    mails: 1,
  });
}

describe("PAY-303 B. the locks of the daily step", () => {
  it.each([
    ["a filed year", true],
    ["an open year", false],
  ])("%s: the employee, then the filing, then the first read", async (_n, isFiled) => {
    const p = await posted(env);
    await goTo(env, 10);
    await addRuns(env, p, [JUNE]);
    if (isFiled) await fileIt(env);
    await goTo(env, 13);
    const all = await transactionsOf(env, step);
    expect(all).toHaveLength(1);
    const [tx = []] = all;
    expect(tx[0]).toMatch(/pg_advisory_xact_lock/);
    expect(tx[0]).not.toContain("w2_w3_filing_state_ids");
    expect(tx[1]).toContain("w2_w3_filing_state_ids");
    expect(tx.slice(2).some((s) => s.includes("w2_furnishings"))).toBe(true);
    expect(tx.slice(2).filter((s) => s.includes("pg_advisory"))).toEqual([]);
  });

  it("guard: the correction itself takes no filing lock: a late issue calls it with the deposit lock held", async () => {
    const { p } = await gap(env);
    const all = await transactionsOf(env, () =>
      env.t.db.transaction((tx) =>
        furnishCorrectionIfNeeded(tx as never, env.t.config, p.employeeId, 2026, "2027-01-13"),
      ),
    );
    expect(all.flat().filter((s) => s.includes("pg_advisory"))).toEqual([]);
  });
});

describe("PAY-303 B. another request commits just before the daily step reads", () => {
  it("the year is marked as filed: one posting in all", async () => {
    const p = await posted(env);
    await goTo(env, 10);
    await addRuns(env, p, [JUNE]);
    await goTo(env, 12);
    await beforeTransaction(env, 0, () => file(env, "2027-01-12"), step);
    for (const day of [13, 14]) await dailyRun(env, day);
    await postedOnce(p);
  });

  it("the year is marked as filed, and the pay then changes: once, with the filed figures", async () => {
    const p = await posted(env);
    await goTo(env, 10);
    await addRuns(env, p, [JUNE]);
    await goTo(env, 12);
    const markAndChange = async () => {
      await file(env, "2027-01-12");
      await addRuns(env, p, [AUGUST]);
    };
    await beforeTransaction(env, 0, markAndChange, step);
    await notPosted(p);
    await voidPay(env, p, AUGUST);
    for (const day of [13, 14]) await dailyRun(env, day);
    await postedOnce(p);
  });

  it("guard: the worksheet is recomputed with other details: nothing", async () => {
    const { p, id } = await gap(env);
    await addRuns(env, p, [AUGUST]);
    await beforeTransaction(env, 0, () => recompute(env as never, id), step);
    await notPosted(p);
    await postsNothing(env, p, null);
  });

  it("another daily step: one posting", async () => {
    const { p } = await gap(env);
    await beforeTransaction(env, 0, step, step);
    await postedOnce(p);
  });

  it("two daily steps at the same time: one posting", async () => {
    const { p } = await gap(env);
    await Promise.all([step(), step()]);
    await postedOnce(p);
  });
});

describe("PAY-303 B. a daily step that began before the filing was recorded, and waited for it", () => {
  /** Its time is 10:30, and the filing was recorded at noon. */
  async function waited(): Promise<{ p: Person; id: number }> {
    const { p, id } = await gap(env);
    await at(env, "2027-01-12T09:30:00Z");
    await step();
    await postedOnce(p);
    const [, late] = await copiesOf(env, p);
    const { rows } = await env.t.pglite.query<{ before: boolean }>(
      `SELECT bool_and(f.created_at < r.created_at) AS before
         FROM w2_furnishings f, w2_filed_figures r
        WHERE f.employee_id = $1 AND r.employee_id = $1`,
      [p.employeeId],
    );
    expect([late?.corrected, rows[0]?.before]).toEqual([true, true]);
    await notice(env, p, "sent");
    return { p, id };
  }

  it("it posts the filed W-2, and no later step posts another", async () => {
    const { p } = await waited();
    await postsNothing(env, p, null);
    await postedOnce(p);
  });

  it("then a recompute stores other details, which are her W-2 of now: nothing more", async () => {
    const { p, id } = await waited();
    await goTo(env, 14);
    await addRuns(env, p, [AUGUST]);
    await recomputed(env, id, p, [512_347, 712_347]);
    await postsNothing(env, p, null, [15, 16]);
    await postedOnce(p);
  });
});

describe("PAY-303 B. something fails", () => {
  it("the email can't be written: no row either; the next run posts once", async () => {
    const { p } = await gap(env);
    await mailFails(env, p.userId, "w2_changed");
    const lines = await tickAt(env, "2027-01-13");
    expect(lines.filter((l) => l.includes("employee-year failed"))).toHaveLength(1);
    await notPosted(p);
    expect(await says(env, p)).toBe("to_post");
    await mailWorks(env);
    for (const day of [14, 15]) await dailyRun(env, day);
    await postedOnce(p);
  });

  it("it fails for one employee: the others are posted", async () => {
    const first = await posted(env);
    const second = await posted(env, [SMALL], { name: "Bea Online" });
    const third = await posted(env, [SMALL], { name: "Cal Online" });
    await goTo(env, 10);
    for (const p of [first, second, third]) await addRuns(env, p, [JUNE]);
    await fileIt(env);
    await goTo(env, 13);
    await mailFails(env, second.userId, "w2_changed");
    await tickAt(env, "2027-01-13");
    await mailWorks(env);
    await postedOnce(first);
    await notPosted(second);
    await postedOnce(third);
  });
});

describe("PAY-303 B. a year filed weeks ago, with W-2s online that still differ from the filed ones", () => {
  it("several employees of a year filed weeks ago: each once; who has the filed W-2 gets nothing", async () => {
    const wrong = [await posted(env), await posted(env, [SMALL], { name: "Bea Online" })];
    const right = await posted(env, BOTH, { name: "Cal Right" });
    await goTo(env, 10);
    for (const p of wrong) await addRuns(env, p, [JUNE]);
    await fileIt(env);
    await dailyRun(env, "2027-02-20");
    await dailyRun(env, "2027-02-21");
    for (const p of wrong) await postedOnce(p);
    await notPosted(right);
    await at(env, noon(22));
  });
});
