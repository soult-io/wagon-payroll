/**
 * PAY-317 M1, tests 1 to 9 — an employee who was given the W-2 as filed on
 * paper gets no second legal notice (26 CFR 31.6051-1(j)(5): one posting, one
 * notice; ruling C1: the paper copy settles it).
 * Independent test author, fail-first; contract, amounts and days in
 * pay-317-harness.ts. The implementer may not edit this file. Synthetic data
 * only. "(inserted)" = the copy is put in the database by the contract's
 * payloads, so these run without the new routes.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setPii, UNREADABLE, visible } from "./pay-222-harness.js";
import { notices, notifiedNow } from "./pay-222-p2-pr1-harness.js";
import { beforeTransaction } from "./pay-299b-harness.js";
import { clearMail, got, legalNotice, notifiedYear } from "./pay-295-harness.js";
import { save } from "./pay-304e-harness.js";
import {
  addRuns,
  dailyRun,
  electronic,
  fileIt,
  give,
  goTo,
  JUNE,
  notSent,
  type Person,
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
  type Env317,
  events,
  filedThen,
  insertLink,
  linked,
  methodsOf,
  pat,
  reset317,
  VIAS,
  w2Mails,
} from "./pay-317-harness.js";
import { consentViaApi } from "./w2-consent-fixture.js";

let env: Env317;
beforeAll(async () => {
  env = await boot317();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset317(env));

const ONLY_PAPER = { mails: [], rows: ["paper_handed"] };

/** Cal's W-2 goes on hold after the filing, so the year is never marked notified. */
async function calOnHold(): Promise<() => Promise<void>> {
  const cal = await electronic(env, "Cal Held");
  return async () => {
    await setPii(env, cal.employeeId, { taxId: UNREADABLE });
  };
}
/** Someone filed with 5,123.47 whose W-2 now says 6,123.47, in a year notified or not. */
async function world(make: typeof ann, notified: boolean): Promise<Person> {
  const p = await make(env);
  const hold = notified ? null : await calOnHold();
  if (notified) await notifiedYear(env);
  await filedThen(env, p);
  await hold?.();
  return p;
}
const isNotified = async () => ((await notifiedNow(env)) as number[]).includes(2026);

describe.each(VIAS)("A. no second legal notice (%s)", (via) => {
  it.each([
    ["1. the year was notified", true],
    ["2. the year was never notified, because somebody else's W-2 is on hold", false],
  ])("%s: two daily runs send nothing", async (_n, notified) => {
    const p = await world(ann, notified);
    await linked(env, p, via);
    await twoRuns(env);
    expect(await isNotified()).toBe(notified);
    expect(await got(env, p)).toEqual(ONLY_PAPER);
  });

  it.each([
    ["the year was notified", true],
    ["the year was never notified", false],
  ])(
    "3. %s, and the pay goes back to the filed amount after the mark: nothing",
    async (_n, notified) => {
      const p = await world(ann, notified);
      await linked(env, p, via);
      await goTo(env, 16);
      await voidPay(env, p, JUNE);
      await twoRuns(env);
      expect(await isNotified()).toBe(notified);
      expect(await got(env, p)).toEqual(ONLY_PAPER);
    },
  );

  it.each([
    ["with the later amount", false],
    ["with the filed amount again", true],
  ])(
    "4. on paper, the year not notified, %s: no email that says it will come on paper",
    async (_n, back) => {
      const p = await world(pat, false);
      await linked(env, p, via);
      if (back) await voidPay(env, p, JUNE);
      await twoRuns(env);
      expect(await isNotified()).toBe(false);
      expect(await got(env, p)).toEqual(ONLY_PAPER);
    },
  );

  it.each([
    ["with the later amount", false],
    ["with the filed amount again", true],
  ])(
    "4. then agrees to online W-2s, withdraws and agrees again, %s: stored, no notice, no copy",
    async (_n, back) => {
      const p = await world(pat, true);
      await linked(env, p, via);
      if (back) await voidPay(env, p, JUNE);
      for (const day of [16, 17]) {
        await goTo(env, day);
        const res = await consentViaApi(env.t, p.session);
        expect([res.statusCode, res.json()]).toEqual([
          200,
          expect.objectContaining({ consented: true }),
        ]);
        expect(await w2Mails(env, p)).not.toContain("w2_available");
        if (day === 16) await withdraw(env, p);
      }
      await twoRuns(env);
      expect(await w2Mails(env, p)).not.toContain("w2_available");
      expect(await w2Mails(env, p)).not.toContain("w2_changed");
      expect(await methodsOf(env, p)).toEqual(["paper_handed"]);
    },
  );

  /** She downloaded 5,123.47; filed with 6,123.47; the W-2 of now says 8,123.47. */
  async function downloadedBefore(wrongName: boolean): Promise<Person> {
    const p = await ann(env);
    await notifiedYear(env);
    await give(env, p, "employee_download");
    if (wrongName) {
      await goTo(env, 9);
      await save(env, "N", { name: "wrong" });
    }
    await goTo(env, 10);
    await addRuns(env, p, [JUNE]);
    await filedThen(env, p, [AUGUST]);
    return p;
  }
  it.each([
    ["5. she downloaded another amount before the filing", false],
    ["6. the business name on that download was called wrong before the filing, too", true],
  ])("%s: the corrected paper copy settles it, nothing is posted or mailed", async (_n, wrong) => {
    const p = await downloadedBefore(wrong);
    await linked(env, p, via, { corrected: true });
    await twoRuns(env);
    expect(await got(env, p)).toEqual({
      mails: [],
      rows: ["employee_download", "paper_handed"],
    });
  });

  it("7. the business name is called wrong after the mark: no email, and the row owes nothing", async () => {
    const p = await annDiffers(env);
    await linked(env, p, via);
    await goTo(env, 18);
    await save(env, "N", { name: "wrong" });
    await twoRuns(env);
    expect(await got(env, p)).toEqual(ONLY_PAPER);
    const row = (await theList(env)).w2s.find((r) => r.employeeId === p.employeeId);
    expect(row).toMatchObject({ corrected: false, correctionToFurnish: false, furnished: "paper" });
    expect(Object.keys(row ?? {})).not.toContain("employerCorrectionOwed");
    expect(Object.keys(row ?? {})).not.toContain("employerCorrectionBlocked");
  });

  it.each([
    ["her W-2 of now can be printed", false],
    ["her W-2 of now is on hold", true],
  ])("8. %s: no list and no later reminder names her", async (_n, onHold) => {
    const p = await ann(env);
    const dana = await electronic(env, "Dana Differs");
    const cal = await electronic(env, "Cal Held");
    await fileIt(env);
    await goTo(env, 14);
    for (const x of [p, dana]) await addRuns(env, x, [JUNE]);
    await goTo(env, 15);
    await linked(env, p, via);
    await setPii(env, cal.employeeId, { taxId: UNREADABLE });
    if (onHold) await setPii(env, p.employeeId, { taxId: UNREADABLE });
    const listed = await notSent(env);
    expect(listed === "missing" ? listed : listed.map((e) => e.legalName)).toEqual([
      "Dana Differs",
    ]);

    await clearMail(env);
    for (const day of ["01-24", "01-25", "01-29", "01-31", "02-01", "02-02", "02-09", "03-03"]) {
      await dailyRun(env, `2027-${day}`);
    }
    const { rows } = await env.t.pglite.query<{ e: string; b: string }>(
      `SELECT event_type AS e, body_html AS b FROM email_outbox
        WHERE event_type IN ('w2_not_sent', 'w2_hold_warning') AND user_id = $1`,
      [env.admins.a],
    );
    const texts = (e: string) => rows.filter((r) => r.e === e).map((r) => visible(r.b));
    // Both kinds went out, about the others.
    expect(texts("w2_not_sent").length).toBeGreaterThan(1);
    expect(texts("w2_not_sent").every((t) => t.includes("Dana Differs"))).toBe(true);
    expect(texts("w2_hold_warning").length).toBeGreaterThan(1);
    expect(texts("w2_hold_warning").every((t) => t.includes("Cal Held"))).toBe(true);
    expect(rows.filter((r) => r.b.includes("Ann Online"))).toEqual([]);
  });
});

describe("A. the mark commits while the year run waits (inserted)", () => {
  it("9. whichever transaction of the run it comes before, up to hers: no notice", async () => {
    let posted = false;
    let waited = 0;
    for (let k = 0; !posted; k += 1) {
      await reset317(env);
      const p = await annDiffers(env, false);
      await voidPay(env, p, JUNE);
      const { transactions } = await beforeTransaction(
        env,
        k,
        async () => {
          posted = (await methodsOf(env, p)).length > 0;
          if (!posted) await insertLink(env, p);
        },
        () => notices(env.deps, "2027-01-15"),
      );
      if (posted) break;
      expect(await got(env, p), `before transaction ${k}`).toEqual(ONLY_PAPER);
      waited += 1;
      if (k + 1 >= transactions) break;
    }
    // Otherwise the loop above proves nothing.
    expect(waited).toBeGreaterThan(0);
  });

  it("guard: without a copy the same run sends her one notice", async () => {
    const p = await annDiffers(env, false);
    await voidPay(env, p, JUNE);
    await notices(env.deps, "2027-01-15");
    expect(await got(env, p)).toEqual({ mails: [legalNotice()], rows: ["portal_notice"] });
    expect(await events(env, "w2_furnishing.given_as_filed")).toEqual([]);
  });
});
