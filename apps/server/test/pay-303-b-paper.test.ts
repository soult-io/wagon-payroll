/**
 * PAY-303, part B, and paper: "Mark given on paper" records the corrected W-2
 * that was handed over, also when an older paper copy showed the same; and where
 * only support can correct the W-2 online, a later paper copy doesn't make the
 * daily run post one. Independent test author; rule, amounts and days in
 * pay-303-b-harness.ts. The implementer may not edit this file. Synthetic data
 * only. "guard:" = holds without the change too.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { record } from "./pay-303-a-harness.js";
import {
  boot303b,
  gap,
  notice,
  paperOn,
  posted,
  postsNothing,
  says,
  SMALL,
} from "./pay-303-b-harness.js";
import { save } from "./pay-304e-harness.js";
import {
  addRuns,
  dailyRun,
  fileIt,
  give,
  goTo,
  JUNE,
  mark,
  type Person,
  voidPay,
} from "./pay-316-harness.js";
import { ann, copiesOf, type Env317, pastGuard, reset317 } from "./pay-317-harness.js";
import { rowOf } from "./pay-317-i-harness.js";

let env: Env317;
beforeAll(async () => {
  env = await boot303b();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset317(env));

const PAPER_EVENT = "w2_furnishing.paper_handed";
/** Marked twice: one new paper copy with its event, and nothing is owed any more. */
async function markedOnce(p: Person): Promise<void> {
  expect(await says(env, p)).toBe("on_paper");
  const was = await record(env, p);
  for (const time of ["first", "second"]) {
    expect([time, (await mark(env, p)).statusCode]).toEqual([time, 200]);
    const now = await record(env, p);
    expect([time, now.copies, now.events]).toEqual([
      time,
      [...was.copies, "paper_handed"],
      [...was.events, PAPER_EVENT],
    ]);
    expect([time, await says(env, p)]).toEqual([time, null]);
  }
  expect((await copiesOf(env, p)).at(-1)).toMatchObject({ corrected: true });
  await postsNothing(env, p, null, [15, 16]);
}

describe("PAY-303 B. Mark given on paper", () => {
  it("an older paper copy showed the same, and another W-2 went online since: recorded once", async () => {
    const p = await ann(env, [SMALL]);
    await give(env, p, "paper_handed", 8);
    await addRuns(env, p, [JUNE]);
    await dailyRun(env, 9);
    expect((await record(env, p)).copies).toEqual(["paper_handed", "portal_notice"]);
    await notice(env, p, "failed");
    await goTo(env, 10);
    await voidPay(env, p, JUNE);
    await fileIt(env);
    await goTo(env, 14);
    await markedOnce(p);
  });

  it("guard: no older paper copy: recorded once", async () => {
    const { p } = await gap(env);
    await notice(env, p, "failed");
    await goTo(env, 14);
    await markedOnce(p);
  });
});

describe("PAY-303 B. the W-2 online can't be read, and a later paper copy has the business name called wrong", () => {
  it("nothing is posted, and support", async () => {
    const p = await posted(env);
    const online = (await copiesOf(env, p)).at(-1)?.boxes_hash;
    await goTo(env, 9);
    await addRuns(env, p, [JUNE]);
    await paperOn(env, p, 9);
    await goTo(env, 10);
    await save(env, "N", { name: "wrong" });
    await fileIt(env);
    await goTo(env, 13);
    await pastGuard(
      env,
      "w2_furnished_figures",
      `UPDATE w2_furnished_figures SET figures = jsonb_set(figures, '{box1Cents}', '1')
        WHERE employee_id = ${p.employeeId} AND boxes_hash = '${online}'`,
    );
    expect((await record(env, p)).copies).toEqual(["portal_notice", "paper_handed"]);
    expect(await rowOf(env, p)).toMatchObject({ employerCorrectionOwed: true });
    await postsNothing(env, p, "support", [13, 14]);
  });
});
