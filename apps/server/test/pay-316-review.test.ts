/**
 * PAY-316 PR 1 — ruling V14 (a to d), after the code review of 14707c1d: the
 * hold email's release offer, the form count of a kept copy, a damaged copy in
 * force, and the mark while a box c correction is owed. payroll-calc-auditor;
 * rules, amounts and days in pay-316-harness.ts. The implementer may not edit
 * this file. Synthetic data only. "guard:" = green on 14707c1d too.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { appSettings } from "@payroll/db";
import { eq } from "drizzle-orm";
import { backfillW2Furnishings } from "../src/filings/w2-furnish.js";
import { CA_ID, type Env222, hold, mailToA, run, visible } from "./pay-222-harness.js";
import { caRun, held, noLogin, removeNumber, typeNumber, w2Row } from "./pay-222-p2-pr2-harness.js";
import { furnRows, pageStrings } from "./pay-223-harness.js";
import { shown } from "./pay-299-harness.js";
import { clearMail, got, notifiedYear } from "./pay-295-harness.js";
import { allRows, savePage } from "./pay-304g-harness.js";
import {
  addRuns,
  amounts,
  answer,
  AS_FILED,
  boot316,
  dailyRun,
  damagedPrintInForce,
  download,
  electronic,
  fileIt,
  type Give,
  give,
  goTo,
  JUNE,
  mark,
  mine,
  type Person,
  print,
  reset316,
  voidPay,
} from "./pay-316-harness.js";
import { enterStateId } from "./w2-state-harness.js";
import { st } from "./w2-state-oracle.js";

let env: Env222;
beforeAll(async () => {
  env = await boot316();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset316(env));

const HANDS = ["portal_notice", "employee_download", "paper_handed"] as Give[];

describe("V14 (a): the hold email of an open year, California's number removed after Ann's copy was made", () => {
  type Only = "admin_print" | "employee_download" | "backfill";
  /** Ann's only copy shows the number; the number is then removed, so her W-2 is on hold. */
  async function annHas(how: Only): Promise<Person> {
    const ann = await electronic(env, "Ann Online", [caRun()]);
    await typeNumber(env);
    if (how === "backfill") {
      await notifiedYear(env);
      await env.t.db.delete(appSettings).where(eq(appSettings.key, "w2_furnishings_backfilled"));
      await goTo(env, 8);
      await backfillW2Furnishings(env.deps);
      expect((await got(env, ann)).rows).toEqual([how]);
    } else await give(env, ann, how);
    await removeNumber(env);
    expect(await held(env, ann.employeeId)).toEqual([true, ["block missing_state_id CA"]]);
    return ann;
  }
  async function email(): Promise<string> {
    await clearMail(env);
    await (await hold()).sendW2HoldWarnings(env.deps, { today: "2027-01-20" });
    return visible((await mailToA(env)).bodyHtml);
  }
  const OFFER = 'choose "Send without the California number"';
  const ONLY: Only[] = ["admin_print", "employee_download", "backfill"];

  it.each(ONLY)("only %s: she is named as held, and no offer is made", async (how) => {
    await annHas(how);
    const text = await email();
    expect(text).toContain("Ann Online");
    expect(text).not.toContain(OFFER);
  });

  it.each(ONLY)(
    "only %s, and a second held employee without a copy: both named, the offer is for the second alone",
    async (how) => {
      await annHas(how);
      await noLogin(env, "Cal Nocopy", [caRun()]);
      const text = await email();
      expect(text).toContain("Ann Online");
      expect(text).toContain(OFFER);
      expect(text).toContain("You can send Cal Nocopy's W-2 with the number left blank.");
    },
  );

  it("guard: no copy at all: the offer is for her", async () => {
    await electronic(env, "Ann Online", [caRun()]);
    const text = await email();
    expect(text).toContain("You can send Ann Online's W-2 with the number left blank.");
    expect(text).toContain(OFFER);
  });
});

describe("V14 (b): the employee's list describes the copy they keep", () => {
  /** `how` before the filing with one form; then three states, so the W-2 of now has two. */
  async function keepsOneForm(how: Give): Promise<Person> {
    const ann = await electronic(env, "Ann Online");
    await give(env, ann, how);
    await fileIt(env);
    await goTo(env, 14);
    await enterStateId(env, "CA", CA_ID);
    await addRuns(env, ann, [
      run("2026-05", st("CA")),
      run("2026-06", st("IL")),
      run("2026-07", st("NY")),
    ]);
    const now = await w2Row(env, ann.employeeId);
    expect([now.blocked, now.formCount]).toEqual([false, 2]);
    return ann;
  }

  it.each(HANDS)("%s with one form, two forms now: one in the list, as in the PDF", async (how) => {
    const ann = await keepsOneForm(how);
    const res = await download(env, ann);
    expect(await amounts(res)).toEqual([AS_FILED]);
    // One filled page for each of Copies B, C and 2.
    const pages = await pageStrings(res.rawPayload);
    expect(pages.filter((p) => p.includes(AS_FILED))).toHaveLength(3);
    expect(await mine(env, ann)).toEqual({ ready: true, downloadable: true, formCount: 1 });
  });

  it.each(HANDS)(
    "%s, its stored figures are damaged: not ready, refused, nothing recorded",
    async (how) => {
      const ann = await electronic(env, "Ann Online");
      await give(env, ann, how);
      await fileIt(env);
      await goTo(env, 14);
      await addRuns(env, ann, [JUNE]);
      await env.t.pglite.exec(`
        ALTER TABLE w2_furnished_figures DISABLE TRIGGER USER;
        UPDATE w2_furnished_figures SET figures = jsonb_set(figures, '{box1Cents}', '1');
        ALTER TABLE w2_furnished_figures ENABLE TRIGGER USER;`);
      const before = await allRows(env);
      expect(answer(await download(env, ann))).toEqual([409, "w2_not_ready"]);
      expect(await allRows(env)).toEqual(before);
      expect(await mine(env, ann)).toEqual({ ready: false, downloadable: false, formCount: null });
    },
  );

  it("a former employee: the copy that went online, with its form count (PAY-317)", async () => {
    const ann = await keepsOneForm("portal_notice");
    await env.t.pglite.query(
      "UPDATE employees SET status = 'terminated', termination_date = '2027-01-13' WHERE id = $1",
      [ann.employeeId],
    );
    expect(await mine(env, ann)).toEqual({ ready: true, downloadable: true, formCount: 1 });
    const before = await allRows(env);
    const res = await download(env, ann);
    expect(answer(res)).toEqual([200, "PDF"]);
    expect(await amounts(res)).toEqual([AS_FILED]);
    expect((await shown(res.rawPayload)).corrected).toBe(false);
    expect(await allRows(env), "nothing is recorded").toEqual(before);
  });
});

describe("V14 (c): a damaged print in force in a filed year is a hold", () => {
  it.each([
    ["print packet", print],
    ["guard: Mark given on paper", mark],
  ])("%s: w2_not_ready, nothing recorded", async (_n, act) => {
    const ann = await damagedPrintInForce(env);
    const before = await allRows(env);
    expect(answer(await act(env, ann))).toEqual([409, "w2_not_ready"]);
    expect(await allRows(env)).toEqual(before);
  });
});

describe("V14 (d): a corrected W-2 is owed for the company name", () => {
  it("guard: the copy she keeps was first posted unmarked and last as CORRECTED: unmarked, as since PAY-304", async () => {
    const ann = await electronic(env, "Ann Online");
    await give(env, ann, "portal_notice");
    await addRuns(env, ann, [JUNE]);
    await dailyRun(env, 9);
    await voidPay(env, ann, JUNE);
    await dailyRun(env, 10);
    const given = await furnRows(env as never, ann.employeeId, 2026);
    expect(given.map((r) => r.corrected)).toEqual([false, true, true]);
    expect(given[2]?.boxes_hash).toBe(given[0]?.boxes_hash);
    await savePage(env, "N", { name: "wrong" });
    await fileIt(env);
    expect((await w2Row(env, ann.employeeId)).employerCorrectionOwed).toBe(true);
    const res = await download(env, ann);
    expect(await amounts(res)).toEqual([AS_FILED]);
    expect((await shown(res.rawPayload)).corrected).toBe(false);
  });
});
