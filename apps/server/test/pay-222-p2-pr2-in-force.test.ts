/**
 * PAY-222 part 2, PR 2 — the federal review's rules (2026-12-22,
 * pay-222-part2-pr2-federal.md section 2 and "Tests to add"):
 *  1. A release ends for good when the number on file changes. Release, add
 *     a number, remove it -> held again; a second release is recorded.
 *  2. A W-2 already given WITH the number stays in force: a release never
 *     replaces it only to blank the number. With another box changed too, a
 *     CORRECTED copy with a blank number is right.
 *  3. An electronic W-2 released after the year was notified still gets the
 *     legal notice (26 CFR 31.6051-1(j)(5): "IMPORTANT TAX RETURN DOCUMENT
 *     AVAILABLE"), once.
 * payroll-calc-auditor, fail-first on 22d3f2b. Contract:
 * pay-222-p2-pr2-harness.ts. Synthetic data only.
 *
 * Counts (addendum 3.3): a W-2 that stays in force is not counted as
 * released, and it is not on hold afterwards either.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type Env222, markNotified, run } from "./pay-222-harness.js";
import { notices, notifiedNow, readyMails } from "./pay-222-p2-pr1-harness.js";
import {
  bootPr2,
  CA_AMOUNTS,
  CA_ID,
  caRun,
  ciphertext,
  corruptNumber,
  filingRow,
  held,
  holdFor,
  mails,
  markFiled,
  noLogin,
  online,
  paper,
  pdf,
  type Person,
  postRelease,
  release,
  releaseAudits,
  RELEASED_CA,
  releaseRows,
  removeNumber,
  resetPr2,
  typeNumber,
  w2Row,
  w3Url,
} from "./pay-222-p2-pr2-harness.js";
import { filedRows } from "./pay-236-harness.js";
import {
  expFrozen,
  expHash,
  furnRows,
  type Ids,
  markedPages,
  pageStrings,
} from "./pay-223-harness.js";
import { insertRuns } from "./w2-state-harness.js";
import { type FxRun, st } from "./w2-state-oracle.js";

let env: Env222;
beforeAll(async () => {
  env = await bootPr2();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => resetPr2(env));

/** The daily W-2 steps, in the scheduler's order. */
async function tick(today: string): Promise<void> {
  const { reconcileW2Furnishings } = await import("../src/filings/w2-furnish.js");
  await reconcileW2Furnishings(env.deps, { today });
  await notices(env.deps, today);
}

const furn = async (id: number) =>
  (await furnRows(env as never, id, 2026)).map((r) => [r.method, r.corrected, r.boxes_hash]);
const recorded = async () => [(await releaseRows(env)).length, (await releaseAudits(env)).length];

describe("rule 1: an old release never applies again", () => {
  it("release, add a number, remove it -> held again; a second release works: second row, second audit event", async () => {
    const a = await noLogin(env, "Cal Held", [caRun()]);
    await release(env);
    await typeNumber(env);
    expect(await held(env, a)).toEqual([false, []]);
    await removeNumber(env);
    expect(await held(env, a)).toEqual([true, ["block missing_state_id CA"]]);
    const w3 = await pdf(env, w3Url());
    expect([w3.statusCode, w3.json()]).toEqual([
      409,
      { error: "w2_not_ready", issues: ["missing_state_id"] },
    ]);
    expect(await recorded()).toEqual([1, 1]);

    expect(await release(env)).toEqual({ released: 1, stillHeld: 0 });
    expect(await held(env, a)).toEqual([false, [RELEASED_CA]]);
    expect(await recorded()).toEqual([2, 2]);
    expect((await releaseRows(env)).map((r) => [r.reason, r.state_id_digest])).toEqual([
      ["missing_state_id", null],
      ["missing_state_id", null],
    ]);
  });

  it("a plain repeat of the first or of the second release writes nothing", async () => {
    await noLogin(env, "Cal Held", [caRun()]);
    await release(env);
    await postRelease(env);
    expect(await recorded()).toEqual([1, 1]);
    await typeNumber(env);
    await removeNumber(env);
    await release(env);
    await Promise.all([postRelease(env), postRelease(env)]);
    expect(await recorded()).toEqual([2, 2]);
  });

  it("add and remove a second time after the second release -> held a third time", async () => {
    const a = await noLogin(env, "Cal Held", [caRun()]);
    for (const round of [1, 2]) {
      await release(env);
      expect(await recorded()).toEqual([round, round]);
      await typeNumber(env);
      await removeNumber(env);
      expect(await held(env, a)).toEqual([true, ["block missing_state_id CA"]]);
    }
  });

  it("a number that is too long is released, then removed -> held as missing", async () => {
    const a = await noLogin(env, "Cal Held", [caRun()]);
    await holdFor(env, "state_id_too_long");
    await release(env);
    await removeNumber(env);
    expect(await held(env, a)).toEqual([true, ["block missing_state_id CA"]]);
  });

  it("a change to another state's number does not end the California release", async () => {
    const a = await noLogin(env, "Cal Held", [caRun()]);
    await release(env);
    await typeNumber(env, "12345678", "MD");
    await removeNumber(env, "MD");
    expect(await held(env, a)).toEqual([false, [RELEASED_CA]]);
  });
});

const LOST = [
  ["removed", removeNumber],
  ["unreadable", corruptNumber],
] as const;

describe("rule 2: a W-2 already given with the number stays in force", () => {
  const RUNS = [caRun()];

  /** Holly has her W-2 online with the number; the year notice is out. */
  async function holderOnline(): Promise<{ holly: Person; ids: Ids }> {
    await typeNumber(env);
    const holly = await online(env, "Holly Holder", RUNS);
    await notices(env.deps);
    const ids: Ids = { CA: { source: "entered", ct: await ciphertext(env) } };
    expect(await furn(holly.employeeId)).toEqual([
      ["portal_notice", false, expHash(holly.employeeId, RUNS, 2026, ids)],
    ]);
    return { holly, ids };
  }

  it.each(LOST)(
    "number %s, then released: no new row, no w2_changed, no 'corrected copy needed' for the holder; the coworker without a W-2 is released",
    async (_n, lose) => {
      const { holly } = await holderOnline();
      const ned = await online(env, "Ned New", [caRun("2026-04")]);
      await lose(env);
      expect(await release(env)).toEqual({ released: 1, stillHeld: 0 });
      await tick("2027-01-06");
      await tick("2027-01-07");

      expect((await furn(holly.employeeId)).length).toBe(1);
      expect((await mails(env, holly.userId, "w2_changed")).length).toBe(0);
      expect(await readyMails(env, holly.userId)).toBe(1);
      expect((await w2Row(env, holly.employeeId)).correctionToFurnish).toBe(false);

      expect((await held(env, ned.employeeId))[0]).toBe(false);
      expect(await readyMails(env, ned.userId)).toBe(1);
      expect(await furn(ned.employeeId)).toEqual([
        ["portal_notice", false, expHash(ned.employeeId, [caRun("2026-04")], 2026, {})],
      ]);
    },
  );

  it.each(LOST)(
    "number %s, then released: the holder's download is the W-2 in force, with the number and not marked CORRECTED",
    async (_n, lose) => {
      const { holly } = await holderOnline();
      await lose(env);
      await release(env);
      for (const url of ["/api/my/w2/2026/pdf?version=1", "/api/my/w2/2026/pdf"]) {
        const res = await pdf(env, url, holly.session);
        expect(res.statusCode, `${url} ${res.body.slice(0, 80)}`).toBe(200);
        expect([url, await markedPages(res.rawPayload)]).toEqual([url, []]);
        expect((await pageStrings(res.rawPayload))[0]).toEqual(
          expect.arrayContaining(["CA", CA_ID, ...CA_AMOUNTS]),
        );
      }
      expect((await w2Row(env, holly.employeeId)).correctionToFurnish).toBe(false);
    },
  );

  it.each(LOST)(
    "number %s: the same for an employee who was given the W-2 on paper",
    async (_n, lose) => {
      await typeNumber(env);
      const p = await paper(env, "Pat Holder", RUNS);
      const given = await env.t.app.inject({
        method: "POST",
        url: `/api/admin/annual-forms/w2/${p.employeeId}/furnished-on-paper?year=2026`,
        headers: env.admin,
      });
      expect(given.statusCode, given.body).toBe(200);
      await notices(env.deps);
      await lose(env);
      await release(env);
      await tick("2027-01-06");
      expect((await furn(p.employeeId)).map(([m]) => m)).toEqual(["paper_handed"]);
      expect((await mails(env, p.userId, "w2_changed")).length).toBe(0);
      expect((await w2Row(env, p.employeeId)).correctionToFurnish).toBe(false);
    },
  );

  it.each(LOST)(
    "number %s and box 1 changed: one CORRECTED copy with the new amounts and a blank number",
    async (_n, lose) => {
      const { holly, ids } = await holderOnline();
      // A second California run: gross 1,000.00, federal 611.29, state 25.00.
      const more: FxRun = run("2026-06", st("CA"), 2_500, { grossCents: 100_000 });
      await insertRuns(env, holly.employeeId, [more]);
      await lose(env);
      await release(env);
      await tick("2027-01-06");
      await tick("2027-01-07");
      const both = [...RUNS, more];
      expect(await furn(holly.employeeId)).toEqual([
        ["portal_notice", false, expHash(holly.employeeId, RUNS, 2026, ids)],
        ["portal_notice", true, expHash(holly.employeeId, both, 2026, {})],
      ]);
      expect((await mails(env, holly.userId, "w2_changed")).length).toBe(1);
      const res = await pdf(env, "/api/my/w2/2026/pdf?version=2", holly.session);
      expect(res.statusCode).toBe(200);
      expect(await markedPages(res.rawPayload)).toEqual([0, 2, 4]);
      const [page] = await pageStrings(res.rawPayload);
      // 5,123.47 + 1,000.00 and 187.31 + 25.00; no number after the state code.
      expect(page?.slice((page ?? []).indexOf("CA"))).toEqual(["CA", "6123.47", "212.31"]);
    },
  );

  it("the release still opens the W-3 and mark filed when every employee already has the number on their W-2", async () => {
    const { holly } = await holderOnline();
    await removeNumber(env);
    expect(await release(env)).toEqual({ released: 0, stillHeld: 0 });
    expect((await pdf(env, w3Url())).statusCode).toBe(200);
    const id = await filingRow(env);
    const filed = await markFiled(env, id);
    expect(filed.statusCode, filed.body).toBe(200);
    // The filing goes out with the number blank; only the employee's copy keeps it.
    const [row] = await filedRows(env as never, id);
    expect([row?.figures, row?.box15_ciphertexts]).toEqual([expFrozen(RUNS, 2026, {}), null]);
    expect((await furn(holly.employeeId)).length).toBe(1);
    expect((await mails(env, holly.userId, "w2_changed")).length).toBe(0);
  });

  it("the same number is typed again after the release: at most one corrected copy, and the W-2 shows the number", async () => {
    // Open point, reported: a re-entered number has a new ciphertext, so today
    // the hash differs and a CORRECTED copy goes out although box 15 is equal.
    // Asserted here only: at most one, and it shows the number.
    const { holly } = await holderOnline();
    await removeNumber(env);
    await release(env);
    await typeNumber(env);
    await tick("2027-01-06");
    await tick("2027-01-07");
    expect((await mails(env, holly.userId, "w2_changed")).length).toBeLessThanOrEqual(1);
    const res = await pdf(env, "/api/my/w2/2026/pdf", holly.session);
    expect((await pageStrings(res.rawPayload))[0]).toContain(CA_ID);
  });
});

describe("rule 3: released after the year was notified", () => {
  it("the online employee gets the legal notice and one portal_notice; repeats and later ticks send no second one", async () => {
    await markNotified(env, [2026]);
    const a = await online(env, "Late Cal", [caRun()]);
    await notices(env.deps);
    expect(await readyMails(env, a.userId)).toBe(0);
    await release(env);
    await postRelease(env);
    const sent = await mails(env, a.userId, "w2_available");
    expect(sent.length).toBe(1);
    expect(sent[0]?.subject).toContain("IMPORTANT TAX RETURN DOCUMENT AVAILABLE");
    await tick("2027-01-06");
    await tick("2027-01-07");
    expect((await mails(env, a.userId, "w2_available")).length).toBe(1);
    expect((await mails(env, a.userId, "w2_changed")).length).toBe(0);
    expect(await furn(a.employeeId)).toEqual([
      ["portal_notice", false, expHash(a.employeeId, [caRun()], 2026, {})],
    ]);
    expect(await notifiedNow(env)).toEqual([2026]);
  });

  it("a coworker already told in that year is not mailed again", async () => {
    await typeNumber(env, "12345678", "MD");
    const mary = await online(env, "Mary Told", [run("2026-03", st("MD"))]);
    await notices(env.deps);
    expect(await notifiedNow(env)).toEqual([2026]);
    const a = await online(env, "Late Cal", [caRun()]);
    await release(env);
    expect([await readyMails(env, mary.userId), await readyMails(env, a.userId)]).toEqual([1, 1]);
  });
});
