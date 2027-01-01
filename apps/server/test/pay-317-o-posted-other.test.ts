/**
 * PAY-317 M2, test 37, with PAY-303 — she was posted a W-2 that differs from the
 * filing, and was given the owner's copies marked CORRECTED. Nothing goes online
 * while her W-2 here differs from the filing; once it matches, the next daily
 * run posts it with one notice (26 CFR 31.6051-1(j)(5)(iii)), and no later step
 * sends anything more.
 *
 * 5,123.47 was posted on the 8th; 6,123.47 since the 10th and filed on the
 * 12th; 8,123.47 from the 14th until August is voided on the 18th. In the case
 * of the EIN the amounts are 5,123.47, 5,123.47 and 7,123.47. Independent test
 * author; helpers in pay-317-o-harness.ts. The implementer may not edit this
 * file. Synthetic data only.
 */

import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { notices } from "./pay-222-p2-pr1-harness.js";
import { clearMail, got } from "./pay-295-harness.js";
import { EIN_B } from "./pay-299-harness.js";
import { typo } from "./pay-299b-harness.js";
import { save } from "./pay-304e-harness.js";
import {
  addRuns,
  dailyRun,
  goTo,
  JUNE,
  type Person,
  voidPay,
  withdraw,
} from "./pay-316-harness.js";
import { AUGUST, boot317, type Env317, reset317 } from "./pay-317-harness.js";
import { has, thenFiled } from "./pay-317-i-harness.js";
import { DAY, kept, MARKED, may, mayEntry, own } from "./pay-317-o-harness.js";
import { consentViaApi } from "./w2-consent-fixture.js";

let env: Env317;
beforeAll(async () => {
  env = await boot317();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset317(env));

it.each([
  ["another amount", (p) => addRuns(env, p, [JUNE])],
  ["another EIN", () => typo(env, EIN_B)],
  [
    "another amount, and the business name called wrong",
    async (p) => {
      await addRuns(env, p, [JUNE]);
      await save(env, "N", { name: "wrong" });
    },
  ],
] as [string, (p: Person) => Promise<unknown>][])(
  "O. 37. %s since the posting: posted once her W-2 matches the filing again, and only once",
  async (_n, change) => {
    const p = await has(env, "online");
    await goTo(env, 10);
    await change(p);
    await thenFiled(env, p, [AUGUST]);
    expect(await may(env, p)).toEqual(mayEntry(p, { ask: MARKED, earliest: "2027-01-08" }));
    await own(env, p, DAY, MARKED);
    await clearMail(env);

    /** Every copy on record, and every email that a W-2 is online. */
    const sent = async (step: string, rows: string[], mails: string[]) => {
      const now = await got(env, p);
      const w2Mails = now.mails.filter((m) => /^w2_(available|changed)/.test(m));
      expect([step, now.rows, w2Mails]).toEqual([step, rows, mails]);
    };
    const notYet = (step: string) => sent(step, ["portal_notice"], []);
    const once = (step: string) => sent(step, ["portal_notice", "portal_notice"], ["w2_changed"]);
    await dailyRun(env, 16);
    await notYet("it differs");
    await goTo(env, 18);
    await voidPay(env, p, AUGUST);
    expect(await kept(env, p)).toMatchObject({ now: "matches" });
    await notYet("it matches, before the daily run");
    await dailyRun(env, 19);
    await once("it matches");
    await notices(env.deps, "2027-01-20");
    await once("the year run");
    await withdraw(env, p);
    expect((await consentViaApi(env.t, p.session)).statusCode).toBe(200);
    await once("she agreed again");
    await dailyRun(env, 21);
    await dailyRun(env, 22);
    await once("two more runs");
  },
);
