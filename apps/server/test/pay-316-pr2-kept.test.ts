/**
 * PAY-316 PR 2 — the count of W-2s without a record (contract F), and the
 * findings on PR 1 that concern an employee's own copy (G2, G3 and G4).
 * payroll-calc-auditor, fail-first on cd998872; people, amounts and days in
 * pay-316-harness.ts. The implementer may not edit this file. Synthetic data
 * only. "guard:" = green before the change too.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CA_ID, type Env222, hold, mailToA, run, visible } from "./pay-222-harness.js";
import { caRun, release, typeNumber, w2Row } from "./pay-222-p2-pr2-harness.js";
import { pageStrings } from "./pay-223-harness.js";
import { clearMail, got, mailFails, mailWorks } from "./pay-295-harness.js";
import { beforeStatement, EIN_B, EIN_C, shown } from "./pay-299-harness.js";
import { transactionsOf, typo } from "./pay-299b-harness.js";
import { allRows, savePage } from "./pay-304g-harness.js";
import {
  addRuns,
  amounts,
  answer,
  AS_FILED,
  boot316,
  download,
  electronic,
  fileEinNotRecorded,
  fileIt,
  type Give,
  give,
  goTo,
  JUNE,
  mine,
  onPaper,
  type Person,
  reset316,
  TODAY,
} from "./pay-316-harness.js";
import { enterStateId, get } from "./w2-state-harness.js";
import { st } from "./w2-state-oracle.js";

let env: Env222;
beforeAll(async () => {
  env = await boot316();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset316(env));

const HANDS = ["portal_notice", "employee_download", "paper_handed"] as Give[];
const NOT_READY = { ready: false, downloadable: false, formCount: null };

describe("F: W-2s with California's number left blank and no record that they were given", () => {
  /** The count on the state account numbers page. */
  async function noRecord(): Promise<unknown> {
    const res = await get(env, "/api/admin/company/state-ids");
    expect(res.statusCode, res.body).toBe(200);
    const { needed } = res.json() as { needed: { stateCode: string; releasedNoRecord?: number }[] };
    return needed.find((n) => n.stateCode === "CA")?.releasedNoRecord;
  }
  /** Whether the owner's email says that we have no record for `p`. */
  async function emailNames(p: Person): Promise<boolean> {
    await clearMail(env);
    await goTo(env, 20);
    await (await hold()).sendW2HoldWarnings(env.deps, { today: "2027-01-20" });
    return visible((await mailToA(env)).bodyHtml).includes(
      `We have no record that ${p.name} has their W-2 yet.`,
    );
  }

  /** The number is left blank; Ann's own notice, which goes out with it, can't be queued. */
  async function released(ann: Person): Promise<void> {
    await mailFails(env, ann.userId, "w2_available");
    await release(env);
    await mailWorks(env);
    expect((await got(env, ann)).rows).toEqual([]);
  }

  it.each(["admin_print", "employee_download"] as Give[])(
    "electronic, only %s: counted, as the email names them",
    async (how) => {
      const ann = await electronic(env, "Ann Online", [caRun()]);
      await released(ann);
      expect(await noRecord()).toBe(1);
      await give(env, ann, how);
      expect(await emailNames(ann)).toBe(true);
      expect(await noRecord()).toBe(1);
    },
  );

  it("guard: on paper and printed, or electronic and handed over: not counted", async () => {
    const pat = await onPaper(env, "Pat Paper", [caRun()]);
    const ann = await electronic(env, "Ann Online", [caRun()]);
    await released(ann);
    expect(await noRecord()).toBe(2);
    await give(env, pat, "admin_print");
    expect(await noRecord()).toBe(1);
    await give(env, ann, "paper_handed");
    expect(await noRecord()).toBe(0);
  });
});

describe("G2: the employee's list says ready only for a kept copy that the download can show", () => {
  it.each(HANDS)("%s, the stored state number of the copy is damaged", async (how) => {
    const ann = await electronic(env, "Ann Online", [caRun()]);
    await typeNumber(env);
    await give(env, ann, how);
    await fileIt(env);
    await goTo(env, 14);
    await addRuns(env, ann, [JUNE]);
    expect(await mine(env, ann)).toMatchObject({ ready: true, downloadable: true });
    await env.t.pglite.exec(`
      ALTER TABLE w2_furnished_figures DISABLE TRIGGER USER;
      UPDATE w2_furnished_figures SET box15_ciphertexts = '{"CA":"enc:v1:tampered"}';
      ALTER TABLE w2_furnished_figures ENABLE TRIGGER USER;`);
    const before = await allRows(env);
    expect(answer(await download(env, ann))).toEqual([409, "w2_not_ready"]);
    expect(await allRows(env)).toEqual(before);
    expect(await mine(env, ann)).toEqual(NOT_READY);
  });

  it.each(HANDS)("%s, nobody can tell any more which EIN the copy shows", async (how) => {
    const ann = await electronic(env, "Ann Online");
    await goTo(env, 7);
    await typo(env, EIN_B);
    await give(env, ann, how);
    await goTo(env, 10);
    await typo(env, EIN_C);
    await fileIt(env);
    await goTo(env, 14);
    await addRuns(env, ann, [JUNE]);
    expect(await mine(env, ann)).toMatchObject({ ready: true, downloadable: true });
    // EIN_C is on file and in the filing; the list with EIN_B is lost.
    await env.t.pglite.exec("TRUNCATE w2_eins RESTART IDENTITY");
    expect(answer(await download(env, ann))).toEqual([409, "w2_not_ready"]);
    expect(await mine(env, ann)).toEqual(NOT_READY);
  });
});

describe("G3: the form count is that of the copy the download picks", () => {
  it.each(HANDS)(
    "%s with one form, two forms now and as filed, a corrected copy owed for the name: one",
    async (how) => {
      const ann = await electronic(env, "Ann Online");
      await give(env, ann, how);
      await enterStateId(env, "CA", CA_ID);
      await addRuns(env, ann, [
        run("2026-05", st("CA")),
        run("2026-06", st("IL")),
        run("2026-07", st("NY")),
      ]);
      await savePage(env, "N", { name: "wrong" });
      await fileIt(env);
      const now = await w2Row(env, ann.employeeId);
      expect([now.blocked, now.formCount, now.employerCorrectionOwed]).toEqual([false, 2, true]);
      const res = await download(env, ann);
      expect(await amounts(res)).toEqual([AS_FILED]);
      // One filled page for each of Copies B, C and 2: one form.
      const pages = await pageStrings(res.rawPayload);
      expect(pages.filter((p) => p.includes(AS_FILED))).toHaveLength(3);
      expect(await mine(env, ann)).toEqual({ ready: true, downloadable: true, formCount: 1 });
    },
  );
});

describe("G4: the year is marked filed while an employee downloads their W-2", () => {
  const filedNow = (q: (text: string) => Promise<unknown>, status: "filed" | "ready") =>
    q(`UPDATE tax_filings SET status = '${status}' WHERE form_type = 'w2_w3' AND year = 2026`);
  type Outcome = "as before the filing" | "as after the filing";
  interface Try {
    outcome: Outcome;
    /** The statements of the download, without the one that shows the filing. */
    ran: string[];
  }

  /**
   * Ann's W-2 can't be matched to the filing. The filing is there, but no
   * request sees it until just before statement k of the download. A download
   * that decides before it: her W-2 of now, recorded. After it: the copy she
   * has, or a refusal; nothing recorded.
   */
  async function downloadWith(hasCopy: boolean, k: number): Promise<Try> {
    await reset316(env);
    const ann = await electronic(env, "Ann Online");
    if (hasCopy) await give(env, ann, "employee_download");
    await addRuns(env, ann, [JUNE]);
    await fileEinNotRecorded(env);
    await env.t.pglite.exec("ALTER TABLE tax_filings DISABLE TRIGGER USER");
    try {
      await filedNow((sql) => env.t.pglite.query(sql), "ready");
      let result: Awaited<ReturnType<typeof download>> | undefined;
      const all = await transactionsOf(env, async () => {
        const at = async (n: number, q: unknown) => {
          if (n === k) await filedNow(q as (text: string) => Promise<unknown>, "filed");
        };
        ({ result } = await beforeStatement(env, at, () => download(env, ann)));
      });
      if (result === undefined) throw new Error("no answer");
      const ran = all.flat().filter((sql) => !sql.startsWith("update tax_filings"));
      const { rows } = await got(env, ann);
      const seen =
        result.statusCode === 200
          ? [await amounts(result), (await shown(result.rawPayload)).corrected, rows.length]
          : [answer(result), rows.length];
      const before = [[TODAY], hasCopy, hasCopy ? 2 : 1];
      const after = hasCopy ? [[AS_FILED], false, 1] : [[409, "w2_not_ready"], 0];
      if (JSON.stringify(seen) === JSON.stringify(before))
        return { outcome: "as before the filing", ran };
      expect(seen, `neither order explains it, filed before statement ${k}`).toEqual(after);
      return { outcome: "as after the filing", ran };
    } finally {
      await env.t.pglite.exec("ALTER TABLE tax_filings ENABLE TRIGGER USER");
    }
  }
  /**
   * The last statement before which the filing still counts, as its text and how
   * many times it had run by then: a given copy adds statements of its own.
   */
  async function decidesAt(hasCopy: boolean): Promise<[string, number]> {
    const never = await downloadWith(hasCopy, -1);
    expect(never.outcome).toBe("as before the filing");
    expect((await downloadWith(hasCopy, 0)).outcome).toBe("as after the filing");
    let [low, high] = [0, never.ran.length];
    let ran = never.ran;
    while (high - low > 1) {
      const mid = Math.floor((low + high) / 2);
      const seen = await downloadWith(hasCopy, mid);
      if (seen.outcome === "as after the filing") [low, ran] = [mid, seen.ran];
      else high = mid;
    }
    const last = ran[low] ?? "";
    return [last, ran.slice(0, low + 1).filter((sql) => sql === last).length];
  }

  it("one reading decides: with a copy and without one, the filing stops counting at the same moment", async () => {
    // Today the refusal is decided by a first reading and the copy to keep by a second one.
    const without = await decidesAt(false);
    expect(without[0]).toContain("tax_filings");
    expect(await decidesAt(true)).toEqual(without);
  }, 180_000);
});
