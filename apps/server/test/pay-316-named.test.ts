/**
 * PAY-316 PR 1 — rules A and C: who the W-2 list names as not sent, and why.
 * payroll-calc-auditor, fail-first on fc4c1ef1; rules, amounts and days in
 * pay-316-harness.ts. The implementer may not edit this file. Synthetic data
 * only. "guard:" = green before the change too.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type Env222, run, setPii, UNREADABLE } from "./pay-222-harness.js";
import { caRun, held, noLogin, typeNumber, yearMismatch } from "./pay-222-p2-pr2-harness.js";
import { insertFrozen, insertRawFurnishing } from "./pay-223-harness.js";
import { clearMail, got, NOTHING, notifiedYear, oneNotice } from "./pay-295-harness.js";
import {
  addRuns,
  boot316,
  build,
  CASES,
  damagedPrintInForce,
  dailyRun,
  electronic,
  fileEinNotRecorded,
  fileIt,
  goTo,
  JUNE,
  MARCH,
  mismatch,
  named,
  notSent,
  onPaper,
  reset316,
  theList,
  twoRuns,
  voidPay,
  wanted,
} from "./pay-316-harness.js";
import { expFrozen, expHash } from "./pay-223-harness.js";
import { st } from "./w2-state-oracle.js";

let env: Env222;
beforeAll(async () => {
  env = await boot316();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset316(env));

const TEXAS = st("TX", "none");

describe("1 and 10. each reason, and which one wins", () => {
  it.each(CASES.map((c) => [c.name, c] as const))("%s", async (_n, c) => {
    const w = await build(env, c);
    expect(await notSent(env)).toEqual(wanted(c, w));
    expect(await mismatch(env, w.ann)).toBe(c.noW2Now ? "no row" : c.reason);
    expect(await mismatch(env, w.bob)).toBe(c.bob ?? "absent");
  });

  it("the only employee of the filing, all runs voided: named, although the year has no W-2 left", async () => {
    const ann = await electronic(env, "Ann Online");
    await fileIt(env);
    await goTo(env, 14);
    await voidPay(env, ann);
    expect((await theList(env)).w2s).toEqual([]);
    expect(await notSent(env)).toEqual([named(ann, "differs", true)]);
  });

  it("the entries have the four fields and nothing else", async () => {
    const [c] = CASES;
    if (!c) throw new Error("no case");
    await build(env, c);
    const { notSent: entries } = await theList(env);
    expect((entries ?? []).map((e) => Object.keys(e).sort())).toEqual([
      ["employeeId", "legalName", "noW2Now", "reason"],
    ]);
  });
});

it("V11: by name, then by employee number", async () => {
  const zoe = await electronic(env, "Zoe Last");
  const same = await electronic(env, "Mia Middle");
  const again = await electronic(env, "Mia Middle");
  const ann = await electronic(env, "Ann Online");
  await fileEinNotRecorded(env);
  await voidPay(env, same);
  expect((await theList(env)).notSent).toEqual([
    named(ann, "ein_not_recorded"),
    named(same, "ein_not_recorded", true),
    named(again, "ein_not_recorded"),
    named(zoe, "ein_not_recorded"),
  ]);
});

describe("nobody is named", () => {
  it("1. a print in force that fails its hash is on hold: not named, no reason on the row, nothing sent", async () => {
    const ann = await damagedPrintInForce(env);
    expect(await notSent(env)).toEqual([]);
    expect(await mismatch(env, ann)).toBe("absent");
    await twoRuns(env);
    expect(await got(env, ann)).toEqual({ mails: [], rows: ["admin_print"] });
    expect(await notSent(env)).toEqual([]);
  });

  it("a W-2 on hold (unreadable SSN) that also differs: not named, no reason on the row", async () => {
    const ann = await electronic(env, "Ann Online");
    await fileIt(env);
    await addRuns(env, ann, [JUNE]);
    await setPii(env, ann.employeeId, { taxId: UNREADABLE });
    expect((await held(env, ann.employeeId))[0]).toBe(true);
    expect(await notSent(env)).toEqual([]);
    expect(await mismatch(env, ann)).toBe("absent");
  });

  it("the whole year is on hold: not named", async () => {
    const ann = await electronic(env, "Ann Online");
    // A California W-2, so that the contractor's California tax does not reconcile.
    await typeNumber(env);
    await noLogin(env, "Cal Paper", [caRun()]);
    await fileIt(env);
    await addRuns(env, ann, [JUNE]);
    await yearMismatch(env);
    expect((await theList(env)).yearIssues).toHaveLength(1);
    expect(await notSent(env)).toEqual([]);
    expect(await mismatch(env, ann), "V9").toBe("absent");
  });

  it("every W-2 matches: nobody, and no reason on any row", async () => {
    const ann = await electronic(env, "Ann Online");
    const pat = await onPaper(env, "Pat Paper");
    await fileIt(env);
    expect(await notSent(env)).toEqual([]);
    expect([await mismatch(env, ann), await mismatch(env, pat)]).toEqual(["absent", "absent"]);
  });

  it.each([
    ["2026, not filed", 2026, false],
    ["2025, filed", 2025, true],
    ["2025, not filed", 2025, false],
  ])("%s, and an amount changed: nobody, no reason", async (_n, year, filed) => {
    const [first, later] = [run(`${year}-03`, TEXAS, 0), run(`${year}-06`, TEXAS, 0)];
    const ann = await electronic(env, "Ann Online", [first]);
    if (filed) await fileIt(env, 12, year);
    await goTo(env, 14);
    await addRuns(env, ann, [later]);
    expect(await notSent(env, year)).toEqual([]);
    expect(await mismatch(env, ann, year)).toBe("absent");
  });
});

describe("the electronic channel decides who is named; the row has the reason for everyone", () => {
  it("a paper employee whose W-2 differs, and one who is not in the filing: a reason, not named", async () => {
    const pat = await onPaper(env, "Pat Paper");
    const newt = await onPaper(env, "Newt Later", []);
    await fileIt(env);
    await goTo(env, 14);
    await addRuns(env, pat, [JUNE]);
    await addRuns(env, newt, [MARCH]);
    expect(await notSent(env)).toEqual([]);
    expect([await mismatch(env, pat), await mismatch(env, newt)]).toEqual([
      "differs",
      "not_in_filing",
    ]);
  });

  it("a paper employee in the filing without a W-2 now: not named", async () => {
    const pat = await onPaper(env, "Pat Paper");
    await electronic(env, "Bob Matches");
    await fileIt(env);
    await voidPay(env, pat);
    expect(await notSent(env)).toEqual([]);
  });

  it("she leaves the company: no longer named, the reason stays", async () => {
    const ann = await electronic(env, "Ann Online");
    await fileIt(env);
    await goTo(env, 14);
    await addRuns(env, ann, [JUNE]);
    expect(await notSent(env)).toEqual([named(ann, "differs")]);
    await env.t.pglite.query(
      "UPDATE employees SET status = 'terminated', termination_date = '2027-01-14' WHERE id = $1",
      [ann.employeeId],
    );
    expect(await notSent(env)).toEqual([]);
    expect(await mismatch(env, ann)).toBe("differs");
  });
});

describe("(e) the year boundary", () => {
  it.each([
    ["on December 31, 2026", "2026-12-31", true],
    ["on January 4, 2027", "2027-01-04", false],
  ])("a December run paid %s, added after the filing", async (_n, payDate, counts) => {
    const ann = await electronic(env, "Ann Online");
    await fileIt(env);
    await goTo(env, 14);
    await addRuns(env, ann, [run("2026-12", TEXAS, 0, { payDate })]);
    expect(await notSent(env)).toEqual(counts ? [named(ann, "differs")] : []);
    expect(await mismatch(env, ann)).toBe(counts ? "differs" : "absent");
  });
});

describe("9. October 15 and 16, 2027", () => {
  it("still named on both days, and nothing goes out", async () => {
    const ann = await electronic(env, "Ann Online");
    await notifiedYear(env);
    await fileIt(env);
    await addRuns(env, ann, [JUNE]);
    await clearMail(env);
    for (const date of ["2027-10-15", "2027-10-16"]) {
      await dailyRun(env, date);
      expect([date, await notSent(env)]).toEqual([date, [named(ann, "differs")]]);
      expect(await got(env, ann)).toEqual(NOTHING);
    }
  });

  it.each([
    ["2027-10-15", true],
    ["2027-10-16", false],
  ])("the W-2 matches again on %s: no longer named; notice sent: %s", async (date, sent) => {
    const ann = await electronic(env, "Ann Online");
    await notifiedYear(env);
    await fileIt(env);
    await addRuns(env, ann, [JUNE]);
    await goTo(env, date);
    expect(await notSent(env)).toEqual([named(ann, "differs")]);
    await voidPay(env, ann, JUNE);
    await clearMail(env);
    expect(await notSent(env)).toEqual([]);
    await dailyRun(env, date);
    await dailyRun(env, "2027-10-18");
    expect(await got(env, ann)).toEqual(sent ? oneNotice() : NOTHING);
  });
});

describe("(b) copies that v1.43.2 let out after the filing, with the amounts of then", () => {
  /** What v1.43.2 leaves behind: the row and its frozen figures (auditor's own hash). */
  async function leftBy(method: string) {
    const ann = await electronic(env, "Ann Online");
    await notifiedYear(env);
    await fileIt(env);
    await goTo(env, 13);
    await addRuns(env, ann, [JUNE]);
    const runs = [MARCH, JUNE];
    const hash = expHash(ann.employeeId, runs, 2026);
    const key = { employeeId: ann.employeeId, taxYear: 2026, hash };
    await insertFrozen(env as never, {
      ...key,
      version: 2,
      figures: expFrozen(runs, 2026),
      box15: null,
    });
    await insertRawFurnishing(env as never, { ...key, method, at: "2027-01-13T11:00:00Z" });
    await clearMail(env);
    return ann;
  }

  it.each([
    ["portal_notice", false],
    ["paper_handed", false],
    ["admin_print", true],
    ["employee_download", true],
  ])("%s: named: %s; the reason stays, and the daily runs add nothing", async (method, isNamed) => {
    const ann = await leftBy(method);
    const want = isNamed ? [named(ann, "differs")] : [];
    expect(await notSent(env)).toEqual(want);
    await twoRuns(env);
    expect(await got(env, ann)).toEqual({ mails: [], rows: [method] });
    expect(await notSent(env)).toEqual(want);
    expect(await mismatch(env, ann)).toBe("differs");
  });
});
