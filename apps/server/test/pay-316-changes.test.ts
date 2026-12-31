/**
 * PAY-316 PR 1 — what puts an employee on the not-sent list and takes them
 * off again: repairs, "Recompute worksheet", the channel, copies given, voids
 * and re-issues, and several state lines. payroll-calc-auditor, fail-first on
 * fc4c1ef1; rules, amounts and days in pay-316-harness.ts. The implementer may
 * not edit this file. Synthetic data only. "guard:" = green before the change.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { appSettings, companyStateIds } from "@payroll/db";
import { eq } from "drizzle-orm";
import { backfillW2Furnishings } from "../src/filings/w2-furnish.js";
import { CA_ID, type Env222, run } from "./pay-222-harness.js";
import { packet, pdf, release, removeNumber, typeNumber, w2Row } from "./pay-222-p2-pr2-harness.js";
import { recompute } from "./pay-236-harness.js";
import {
  clearMail,
  got,
  legalNotice,
  mailFails,
  mailWorks,
  NOTHING,
  notifiedYear,
  oneNotice,
} from "./pay-295-harness.js";
import {
  addRuns,
  boot316,
  electronic,
  fileIt,
  type Give,
  give,
  goTo,
  JUNE,
  MARCH,
  mismatch,
  named,
  notSent,
  type Person,
  reset316,
  twoRuns,
  voidPay,
  withdraw,
} from "./pay-316-harness.js";
import { consentViaApi } from "./w2-consent-fixture.js";
import { enterStateId } from "./w2-state-harness.js";
import { type FxRun, st } from "./w2-state-oracle.js";

let env: Env222;
beforeAll(async () => {
  env = await boot316();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset316(env));

/** She is not named, has no reason, and the daily runs send exactly one notice. */
async function sentOnce(ann: Person, rows: string[] = []): Promise<void> {
  await clearMail(env);
  expect(await notSent(env)).toEqual([]);
  expect(await mismatch(env, ann)).toBe("absent");
  await twoRuns(env);
  expect(await got(env, ann)).toEqual({ mails: [legalNotice()], rows: [...rows, "portal_notice"] });
  expect(await notSent(env)).toEqual([]);
}

describe("3. the W-2 matches again", () => {
  it("the late run is voided: no longer named, one notice", async () => {
    const ann = await electronic(env, "Ann Online");
    await fileIt(env);
    await goTo(env, 14);
    await addRuns(env, ann, [JUNE]);
    expect(await notSent(env)).toEqual([named(ann, "differs")]);
    await voidPay(env, ann, JUNE);
    await sentOnce(ann);
  });

  it.each([
    ["she has the lowest employee number", true],
    ["she has the highest employee number", false],
  ])("Recompute worksheet is saved with the missing employee; %s", async (_n, first) => {
    const early = first ? await electronic(env, "Ann Online", []) : null;
    await electronic(env, "Bob Matches");
    const ann = early ?? (await electronic(env, "Ann Online", []));
    const id = await fileIt(env);
    await goTo(env, 14);
    await addRuns(env, ann, [MARCH]);
    expect(await notSent(env)).toEqual([named(ann, "not_in_filing")]);
    await recompute(env as never, id);
    await sentOnce(ann);
  });
});

describe("3. the channel and the copies", () => {
  it("consent withdrawn: no longer named, the reason stays; agreed again: named again, still nothing sent", async () => {
    const ann = await electronic(env, "Ann Online");
    await fileIt(env);
    await goTo(env, 14);
    await addRuns(env, ann, [JUNE]);
    expect(await notSent(env)).toEqual([named(ann, "differs")]);
    await withdraw(env, ann);
    expect(await notSent(env)).toEqual([]);
    expect(await mismatch(env, ann)).toBe("differs");
    await notifiedYear(env);
    await goTo(env, 15);
    await clearMail(env);
    expect((await consentViaApi(env.t, ann.session)).statusCode).toBe(200);
    expect(await notSent(env)).toEqual([named(ann, "differs")]);
    await twoRuns(env);
    expect(await got(env, ann)).toEqual(NOTHING);
  });

  it.each([
    ["portal_notice", false],
    ["paper_handed", false],
    ["admin_print", true],
    ["employee_download", true],
  ] as [Give, boolean][])(
    "%s before the filing, then the amount changes: named: %s",
    async (how, isNamed) => {
      const ann = await electronic(env, "Ann Online");
      await give(env, ann, how);
      await fileIt(env);
      await goTo(env, 14);
      await addRuns(env, ann, [JUNE]);
      const want = isNamed ? [named(ann, "differs")] : [];
      expect(await notSent(env)).toEqual(want);
      expect(await mismatch(env, ann)).toBe("differs");
      await clearMail(env);
      await twoRuns(env);
      expect(await got(env, ann)).toEqual({ mails: [], rows: [how] });
      expect(await notSent(env)).toEqual(want);
    },
  );

  it("only a backfill row: still named", async () => {
    const ann = await electronic(env, "Ann Online");
    await notifiedYear(env);
    await env.t.db.delete(appSettings).where(eq(appSettings.key, "w2_furnishings_backfilled"));
    await goTo(env, 8);
    await backfillW2Furnishings(env.deps);
    expect((await got(env, ann)).rows).toEqual(["backfill"]);
    await fileIt(env);
    await goTo(env, 14);
    await addRuns(env, ann, [JUNE]);
    expect(await notSent(env)).toEqual([named(ann, "differs")]);
  });
});

describe("4. voids of her own runs", () => {
  it("one of two, after the filing: named, nothing sent", async () => {
    const ann = await electronic(env, "Ann Online", [MARCH, JUNE]);
    await fileIt(env);
    await goTo(env, 14);
    await voidPay(env, ann, JUNE);
    await clearMail(env);
    expect(await notSent(env)).toEqual([named(ann, "differs")]);
    await twoRuns(env);
    expect(await got(env, ann)).toEqual(NOTHING);
    expect(await notSent(env)).toEqual([named(ann, "differs")]);
  });

  it("then issued again with the same amounts: no longer named, one notice", async () => {
    const ann = await electronic(env, "Ann Online", [MARCH, JUNE]);
    await fileIt(env);
    await goTo(env, 14);
    await voidPay(env, ann, JUNE);
    expect(await notSent(env)).toEqual([named(ann, "differs")]);
    await addRuns(env, ann, [JUNE]);
    await sentOnce(ann);
  });

  it("all of them, then issued again with the same amounts: named without a W-2, then not, one notice", async () => {
    const ann = await electronic(env, "Ann Online");
    await fileIt(env);
    await goTo(env, 14);
    await voidPay(env, ann);
    expect(await notSent(env)).toEqual([named(ann, "differs", true)]);
    await addRuns(env, ann, [MARCH]);
    await sentOnce(ann);
  });

  it.each([
    ["portal_notice", false],
    ["paper_handed", false],
    ["admin_print", true],
    ["employee_download", true],
  ] as [Give, boolean][])("all of them, after %s: named: %s", async (how, isNamed) => {
    const ann = await electronic(env, "Ann Online");
    await give(env, ann, how);
    await fileIt(env);
    await goTo(env, 14);
    await voidPay(env, ann);
    await clearMail(env);
    const want = isNamed ? [named(ann, "differs", true)] : [];
    expect(await notSent(env)).toEqual(want);
    await twoRuns(env);
    expect(await got(env, ann)).toEqual({ mails: [], rows: [how] });
    expect(await notSent(env)).toEqual(want);
  });

  it("all of them, and Recompute worksheet saved without her: named without a W-2; issued again: named, it differs", async () => {
    const ann = await electronic(env, "Ann Online");
    await electronic(env, "Bob Matches");
    const id = await fileIt(env);
    await goTo(env, 14);
    await voidPay(env, ann);
    expect(await notSent(env)).toEqual([named(ann, "differs", true)]);
    await recompute(env as never, id);
    // PAY-317, F10: an earlier record of the filing has her.
    expect(await notSent(env)).toEqual([named(ann, "differs", true)]);
    await addRuns(env, ann, [MARCH]);
    expect(await notSent(env)).toEqual([named(ann, "differs")]);
  });

  it("in an open year before any W-2 was given: never named; one notice with the amounts that are left", async () => {
    const ann = await electronic(env, "Ann Online", [MARCH, JUNE]);
    await goTo(env, 8);
    await voidPay(env, ann, JUNE);
    await sentOnce(ann);
    expect((await w2Row(env, ann.employeeId)).box1Wages).toBe("5123.47");
  });

  it("after a print, the year filed before the void: named", async () => {
    const ann = await electronic(env, "Ann Online", [MARCH, JUNE]);
    await give(env, ann, "admin_print");
    await fileIt(env);
    await goTo(env, 14);
    await voidPay(env, ann, JUNE);
    await clearMail(env);
    expect(await notSent(env)).toEqual([named(ann, "differs")]);
    await twoRuns(env);
    expect(await got(env, ann)).toEqual({ mails: [], rows: ["admin_print"] });
  });

  it("after a print and before the filing: the W-2 is as filed, so not named; one notice of a corrected W-2", async () => {
    const ann = await electronic(env, "Ann Online", [MARCH, JUNE]);
    await notifiedYear(env);
    await give(env, ann, "admin_print");
    await goTo(env, 9);
    await voidPay(env, ann, JUNE);
    await fileIt(env);
    await clearMail(env);
    expect(await notSent(env)).toEqual([]);
    expect(await mismatch(env, ann)).toBe("absent");
    await twoRuns(env);
    expect(await got(env, ann)).toEqual({
      mails: ["w2_changed"],
      rows: ["admin_print", "portal_notice"],
    });
    expect(await notSent(env)).toEqual([]);
  });
});

describe("5. three state lines on two Forms W-2, compared with the filing", () => {
  const CAL = run("2026-03", st("CA"));
  const NYK = run("2026-05", st("NY"));
  const ILL = run("2026-07", st("IL"));

  async function filedWithThree(): Promise<Person> {
    await enterStateId(env, "CA", CA_ID);
    const ann = await electronic(env, "Ann Online", [CAL, NYK, ILL]);
    await fileIt(env);
    await goTo(env, 14);
    const { formCount, stateLines } = await w2Row(env, ann.employeeId);
    expect([formCount, (stateLines as { state: string }[]).map((l) => l.state)]).toEqual([
      2,
      ["CA", "IL", "NY"],
    ]);
    return ann;
  }
  const reissue = async (ann: Person, was: FxRun, now: FxRun) => {
    await voidPay(env, ann, was);
    await addRuns(env, ann, [now]);
  };

  it("the same: not named, one notice", async () => {
    await sentOnce(await filedWithThree());
  });

  it.each([
    [
      "one cent more Illinois tax (box 17)",
      (ann: Person) => reissue(ann, ILL, run("2026-07", st("IL"), 18_732)),
    ],
    [
      "one state: North Carolina instead of Illinois",
      async (ann: Person) => {
        await enterStateId(env, "NC", "00000004");
        await reissue(ann, ILL, run("2026-07", st("NC")));
      },
    ],
    [
      "one number: another one for California (by hand: the routes keep a filed year's number)",
      async () => {
        await env.t.db.delete(companyStateIds).where(eq(companyStateIds.stateCode, "CA"));
        await enterStateId(env, "CA", "11223344");
      },
    ],
  ])("%s: named, nothing sent; boxes 1 to 6 did not change", async (_n, change) => {
    const ann = await filedWithThree();
    const boxes = async () => {
      const r = await w2Row(env, ann.employeeId);
      return Object.entries(r).filter(([k]) => /^box[1-6][A-Z]/.test(k));
    };
    const before = await boxes();
    await change(ann);
    expect(await boxes()).toEqual(before);
    expect((await w2Row(env, ann.employeeId)).blocked).toBe(false);
    await clearMail(env);
    expect(await notSent(env)).toEqual([named(ann, "differs")]);
    expect(await mismatch(env, ann)).toBe("differs");
    await twoRuns(env);
    expect(await got(env, ann)).toEqual(NOTHING);
  });

  it("California's number is on her print and blank in the filing: matches, so not named, one notice", async () => {
    const ann = await electronic(env, "Ann Online", [CAL, NYK, ILL]);
    await typeNumber(env);
    await goTo(env, 8);
    expect((await pdf(env, packet(ann.employeeId))).statusCode).toBe(200);
    await removeNumber(env);
    await mailFails(env, ann.userId, "w2_available");
    await release(env);
    await mailWorks(env);
    await fileIt(env);
    await sentOnce(ann, ["admin_print"]);
  });
});

it("10. two employees, one matches and one does not: one notice, one named", async () => {
  const ann = await electronic(env, "Ann Online");
  const bob = await electronic(env, "Bob Matches");
  await fileIt(env);
  await addRuns(env, ann, [JUNE]);
  await clearMail(env);
  await twoRuns(env);
  expect([await got(env, ann), await got(env, bob)]).toEqual([NOTHING, oneNotice()]);
  expect(await notSent(env)).toEqual([named(ann, "differs")]);
});
