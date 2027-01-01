/**
 * PAY-303, part A — "Recompute worksheet" stored other details for an employee
 * of a filed year who was given no W-2 yet: no first W-2 goes out by any route,
 * also when the first details come back, and the owner is sent to support.
 * Independent test author; rule, amounts and days in pay-303-a-harness.ts. The
 * implementer may not edit this file. Synthetic data only. "guard:" = holds
 * without the rule too.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { recompute } from "./pay-236-harness.js";
import { EIN_B } from "./pay-299-harness.js";
import { beforeTransaction, typo } from "./pay-299b-harness.js";
import { clearMail, got, legalNotice, notifiedYear, oneNotice } from "./pay-295-harness.js";
import {
  addRuns,
  dailyRun,
  electronic,
  fileEinNotRecorded,
  fileIt,
  give,
  goTo,
  JUNE,
  MARCH,
  mark,
  named,
  notSent,
  type Person,
  print,
  theList,
  twoRuns,
  voidPay,
  withdraw,
} from "./pay-316-harness.js";
import { bodyOfMail, mailsOfA, markerOf, send } from "./pay-316-pr2-harness.js";
import {
  ann,
  boot317,
  type Env317,
  errorOf,
  leaves,
  methodsOf,
  offered,
  pat,
  PEOPLE,
  reset317,
} from "./pay-317-harness.js";
import { bothRefuse, bothWork, lists } from "./pay-317-i-harness.js";
import { refusal } from "./pay-317-page-copy.js";
import {
  agrees,
  agreesAgain,
  DIFFERENT,
  givesHerNothing,
  NEXT,
  type Next,
  NONE,
  noFirstW2,
  record,
  refused,
  storedWithJune,
} from "./pay-303-a-harness.js";

let env: Env317;
beforeAll(async () => {
  env = await boot317();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset317(env));

/** The rule decides alone where her W-2 is the latest one on record; elsewhere it differs anyway. */
const title = (next: Next) => `${next.isNow ? "" : "guard: "}${next.name}`;
const STATES = NEXT.map((next) => [title(next), next] as const);
const EVERYBODY = PEOPLE.flatMap(([channel, make]) =>
  STATES.map(([name, next]) => [name, channel, make, next] as const),
);

/** On the 15th, with two records and `next`; no email yet. */
async function recorded(make: typeof ann, next: Next, isNotified = true): Promise<Person> {
  const p = await make(env);
  if (isNotified) await notifiedYear(env);
  const id = await storedWithJune(env, p);
  await next.make(env, p, id);
  await clearMail(env);
  return p;
}

describe("PAY-303 A. no W-2 yet, and the record has other details for her", () => {
  it.each(EVERYBODY)(
    "%s, %s: not printed, marked or downloaded; listed for support",
    async (_n, channel, make, next) => {
      const p = await recorded(make, next);
      await noFirstW2(env, p, {
        isElectronic: channel === "electronic",
        revision: next.revision,
      });
      expect((await lists(env)).givenDiffers).toEqual([]);
      expect(await record(env, p)).toEqual(NONE);
    },
  );

  const RUNS = [true, false].flatMap((isNotified) =>
    STATES.map(
      ([name, next]) =>
        [name, isNotified ? "notified before" : "not notified yet", next, isNotified] as const,
    ),
  );
  it.each(RUNS)(
    "%s; the year was %s: the year run and the daily step send her nothing",
    async (_n, _y, next, isNotified) => {
      const bob = await electronic(env, "Bob Matches");
      const p = await recorded(ann, next, isNotified);
      await twoRuns(env);
      expect(await got(env, bob), "the run sent what is due").toEqual(oneNotice());
      expect(await got(env, p)).toEqual({ mails: [], rows: [] });
      expect(await record(env, p)).toEqual(NONE);
    },
  );

  it.each(STATES)("%s: a first consent, given late, posts nothing", async (_n, next) => {
    const p = await recorded(pat, next);
    await givesHerNothing(env, p, () => agrees(env, p));
    expect(await notSent(env)).toEqual([named(p, "differs")]);
    await givesHerNothing(env, p, () => twoRuns(env));
    expect(await record(env, p)).toEqual(NONE);
  });

  it.each(STATES)("%s: a consent given again posts nothing", async (_n, next) => {
    const p = await recorded(ann, next);
    await givesHerNothing(env, p, () => agreesAgain(env, p));
    await givesHerNothing(env, p, () => twoRuns(env));
    expect(await record(env, p)).toEqual(NONE);
  });

  it("guard: on paper, in a year not notified yet: no legal notice and no copy", async () => {
    const p = await recorded(pat, NEXT[0] as Next, false);
    await twoRuns(env);
    const { mails, rows } = await got(env, p);
    expect(rows).toEqual([]);
    expect(mails).not.toContain(legalNotice());
  });

  it.each(PEOPLE)("%s, and she left the company: the same", async (_c, make) => {
    const p = await recorded(make, NEXT[0] as Next);
    await leaves(env, p);
    await noFirstW2(env, p, { isElectronic: false });
    await givesHerNothing(env, p, () => twoRuns(env));
  });

  it.each([
    ["print", print],
    ["mark", mark],
  ])("the worksheet is recomputed just before the %s begins: refused, no copy", async (_n, act) => {
    const p = await pat(env);
    const id = await fileIt(env);
    await goTo(env, 14);
    await addRuns(env, p, [JUNE]);
    const { result } = await beforeTransaction(
      env,
      0,
      () => recompute(env as never, id),
      () => act(env, p),
    );
    expect(errorOf(result as never)).toEqual([409, "w2_not_as_filed"]);
    expect(await record(env, p)).toEqual(NONE);
  });

  it("she printed it before the filing: the same as without a W-2", async () => {
    const p = await pat(env);
    await give(env, p, "admin_print");
    await storedWithJune(env, p);
    await bothRefuse(env, p);
    expect(await offered(env, p)).toEqual(refused(p));
    expect(await methodsOf(env, p)).toEqual(["admin_print"]);
  });
});

describe("PAY-303 A. the EIN as filed is not recorded", () => {
  it.each(PEOPLE)("%s: the changed record is the reason, not the EIN", async (channel, make) => {
    const p = await make(env);
    await storedWithJune(env, p, fileEinNotRecorded);
    await noFirstW2(env, p, { isElectronic: channel === "electronic" });
    await clearMail(env);
    await givesHerNothing(env, p, () => twoRuns(env));
  });

  it("electronic, and no W-2 now: named for the changed record", async () => {
    const p = await ann(env);
    await storedWithJune(env, p, fileEinNotRecorded);
    await voidPay(env, p);
    expect(await notSent(env)).toEqual([named(p, "differs", true)]);
  });
});

describe("PAY-303 A. she downloaded a copy with an EIN that was corrected after the filing date", () => {
  /** Her copy has EIN B; the W-2 for 2026 is filed with EIN A for January 8. */
  async function downloaded(): Promise<{ p: Person; id: number }> {
    const p = await ann(env);
    await notifiedYear(env);
    await goTo(env, 9);
    await typo(env, EIN_B);
    await give(env, p, "employee_download", 9);
    const id = await fileIt(env, 8);
    await goTo(env, 14);
    return { p, id };
  }

  it("guard: one record: a consent given again posts that copy, once", async () => {
    const { p } = await downloaded();
    await withdraw(env, p);
    await clearMail(env);
    await agrees(env, p);
    await twoRuns(env);
    expect((await got(env, p)).rows).toEqual(["employee_download", "portal_notice"]);
  });

  it("other details were stored, and the first ones again: a consent given again posts nothing", async () => {
    const { p, id } = await downloaded();
    await addRuns(env, p, [JUNE]);
    await recompute(env as never, id);
    await voidPay(env, p, JUNE);
    await recompute(env as never, id);
    await goTo(env, 15);
    await clearMail(env);
    await givesHerNothing(env, p, () => agreesAgain(env, p));
    await givesHerNothing(env, p, () => twoRuns(env));
    expect(await methodsOf(env, p)).toEqual(["employee_download"]);
  });
});

describe("PAY-303 A. the others", () => {
  it("one employee's details changed: she gets nothing; a colleague and somebody added get their W-2", async () => {
    const p = await ann(env);
    const bob = await ann(env, [MARCH], "Bob Matches");
    const lee = await ann(env, [], "Lee Added");
    const id = await fileIt(env);
    await goTo(env, 14);
    await addRuns(env, p, [JUNE]);
    await addRuns(env, lee, [MARCH]);
    await recompute(env as never, id);
    await clearMail(env);
    await twoRuns(env);
    expect(await got(env, bob)).toEqual(oneNotice());
    expect(await got(env, lee)).toEqual(oneNotice());
    expect(await got(env, p)).toEqual({ mails: [], rows: [] });
    expect(await notSent(env)).toEqual([named(p, "differs")]);
  });

  it("guard: a colleague on paper: the packet prints and is marked", async () => {
    const p = await ann(env);
    const bob = await pat(env, [MARCH], "Bob Matches");
    await storedWithJune(env, p);
    expect(await offered(env, bob)).toBeUndefined();
    await bothWork(env, bob, {});
  });

  it("somebody isn't in the filing: recompute isn't called safe while her record has two versions", async () => {
    const p = await ann(env);
    const lee = await electronic(env, "Lee Missing", []);
    await storedWithJune(env, p);
    await addRuns(env, lee, [MARCH]);
    const { recomputeSafe } = await theList(env);
    expect(await notSent(env)).toEqual([named(p, "differs"), named(lee, "not_in_filing")]);
    expect(recomputeSafe).toBe(false);
  });
});

describe("PAY-303 A. the owner's email", () => {
  /** What the comment at the end of the email says about her. */
  const keyOf = (p: Person) => `${p.employeeId}-differs-${DIFFERENT}`;
  const newMails = async (day: string) => {
    const before = (await mailsOfA(env)).length;
    await send(env, day);
    return (await mailsOfA(env)).slice(before);
  };

  it.each([
    ["before the due date", "2027-01-16", "2027-01-17"],
    ["40 days after it", "2027-03-13", "2027-03-14"],
  ])("%s: one email, with the reason and support", async (_n, day, next) => {
    const p = await recorded(ann, NEXT[0] as Next);
    const mails = await newMails(day);
    expect(mails.map((m) => markerOf(m).includes(keyOf(p)))).toEqual([true]);
    expect(bodyOfMail(mails[0]?.bodyHtml ?? "")).toContain(refusal(DIFFERENT, p.name));
    expect(await newMails(next)).toEqual([]);
  });

  it("one more in the next stage", async () => {
    await recorded(ann, NEXT[0] as Next);
    expect(await newMails("2027-01-16")).toHaveLength(1);
    expect(await newMails("2027-01-25")).toHaveLength(1);
    expect(await newMails("2027-01-26")).toHaveLength(0);
  });

  it("mailed about her other pay before the recompute: once more, also 40 days after the due date", async () => {
    const p = await ann(env);
    const id = await fileIt(env);
    await goTo(env, 14);
    await addRuns(env, p, [JUNE]);
    const first = await newMails("2027-01-16");
    expect(first.map((m) => markerOf(m).includes(keyOf(p)))).toEqual([false]);
    await recompute(env as never, id);
    const later = await newMails("2027-03-13");
    expect(later.map((m) => markerOf(m).includes(keyOf(p)))).toEqual([true]);
    expect(await newMails("2027-03-14")).toEqual([]);
  });

  it("guard: somebody on paper isn't in it", async () => {
    await recorded(pat, NEXT[0] as Next);
    await dailyRun(env, 21);
    expect(await mailsOfA(env)).toEqual([]);
  });
});
