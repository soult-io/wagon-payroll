/**
 * PAY-222 part 2, PR 2 — C3 and C5: the version each employee got, the
 * CORRECTED path when the number arrives, and corrections after a release
 * (scenario classes a, c, d). payroll-calc-auditor, fail-first on 22d3f2b.
 * Contract and sources: pay-222-p2-pr2-harness.ts. Synthetic data only.
 *
 * iw2w3 (2026): an error found after the W-2 went to the employee and before
 * Copy A went to SSA -> a new W-2 marked CORRECTED on the employee's copies.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type Env222, run } from "./pay-222-harness.js";
import { notices, readyMails } from "./pay-222-p2-pr1-harness.js";
import {
  bootPr2,
  CA_AMOUNTS,
  CA_ID,
  caRun,
  ciphertext,
  copyD,
  held,
  holdFor,
  mails,
  online,
  packet,
  paper,
  pdf,
  type Person,
  REASONS,
  release,
  RELEASED_CA,
  resetPr2,
  TOO_LONG,
  typeNumber,
  w2Row,
} from "./pay-222-p2-pr2-harness.js";
import {
  expFrozen,
  expHash,
  frozenRows,
  furnRows,
  type Ids,
  markedPages,
  pageStrings,
  rehash,
} from "./pay-223-harness.js";
import { insertRuns, voidRun } from "./w2-state-harness.js";
import { type FxRun, st } from "./w2-state-oracle.js";

let env: Env222;
beforeAll(async () => {
  env = await bootPr2();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => resetPr2(env));

/** The daily W-2 steps, in the scheduler's order. */
async function tick(today = "2027-01-06"): Promise<void> {
  const { reconcileW2Furnishings } = await import("../src/filings/w2-furnish.js");
  await reconcileW2Furnishings(env.deps, { today });
  await notices(env.deps, today);
}

const RUNS = [caRun()];
/** [method, corrected, hash] of every furnishing of 2026. */
const furn = async (id: number) =>
  (await furnRows(env as never, id, 2026)).map((r) => [r.method, r.corrected, r.boxes_hash]);
const hash = (id: number, ids: Ids = {}, runs: readonly FxRun[] = RUNS) =>
  expHash(id, runs, 2026, ids);

async function version(p: Person, n: number) {
  const res = await pdf(env, `/api/my/w2/2026/pdf?version=${n}`, p.session);
  if (res.statusCode !== 200) throw new Error(`version ${n}: ${res.statusCode} ${res.body}`);
  return { marked: await markedPages(res.rawPayload), pages: await pageStrings(res.rawPayload) };
}

describe("C3: the furnished version is frozen without a number", () => {
  it.each(REASONS)(
    "%s: frozen CA line has source null and digest null, no ciphertext, and the auditor's hash",
    async (reason) => {
      const a = await online(env, "Cal Online", RUNS);
      await holdFor(env, reason);
      await release(env);
      const want = expFrozen(RUNS, 2026, {});
      expect(want.stateLines).toMatchObject([
        { state: "CA", stateIdSource: null, stateIdDigest: null },
      ]);
      const rows = await frozenRows(env as never, a.employeeId);
      expect(rows.map((r) => [r.figures, r.box15_ciphertexts, r.boxes_hash])).toEqual([
        [want, null, rehash(a.employeeId, 2026, 2, want)],
      ]);
      expect(await furn(a.employeeId)).toEqual([["portal_notice", false, hash(a.employeeId)]]);
    },
  );

  it("(c) repeated ticks after the release post nothing more", async () => {
    const a = await online(env, "Cal Online", RUNS);
    await release(env);
    for (const day of ["06", "07", "08"]) await tick(`2027-01-${day}`);
    expect((await furn(a.employeeId)).length).toBe(1);
    expect((await mails(env, a.userId, "w2_changed")).length).toBe(0);
    expect(await readyMails(env, a.userId)).toBe(1);
  });
});

describe("C3 (a): the number arrives before filing", () => {
  it.each(REASONS)(
    "%s, online employee: new hash, one CORRECTED portal_notice, one w2_changed mail; version 1 still prints a blank number",
    async (reason) => {
      const a = await online(env, "Cal Online", RUNS);
      await holdFor(env, reason);
      await release(env);
      await typeNumber(env);
      const ids: Ids = { CA: { source: "entered", ct: await ciphertext(env) } };
      await tick("2027-01-06");
      await tick("2027-01-07");
      expect(hash(a.employeeId, ids)).not.toBe(hash(a.employeeId));
      expect(await furn(a.employeeId)).toEqual([
        ["portal_notice", false, hash(a.employeeId)],
        ["portal_notice", true, hash(a.employeeId, ids)],
      ]);
      expect((await mails(env, a.userId, "w2_changed")).length).toBe(1);
      expect(await readyMails(env, a.userId)).toBe(1);

      const v1 = await version(a, 1);
      const v2 = await version(a, 2);
      expect([v1.marked, v2.marked]).toEqual([[], [0, 2, 4]]);
      for (const p of [0, 2, 4]) {
        expect(v1.pages[p]).toEqual(expect.arrayContaining(["CA", ...CA_AMOUNTS]));
        expect(v1.pages[p]).not.toContain(CA_ID);
        expect(v2.pages[p]).toEqual(expect.arrayContaining(["CA", CA_ID, ...CA_AMOUNTS]));
      }
      expect(v1.pages.flat().join(" ")).not.toContain(TOO_LONG.slice(0, 10));
    },
  );

  it("paper employee who was given the released W-2: flagged 'corrected copy needed'; the new print packet is CORRECTED with the number", async () => {
    const p = await paper(env, "Pat Paper", RUNS);
    await release(env);
    const first = await pdf(env, packet(p.employeeId));
    expect(first.statusCode, first.body.slice(0, 80)).toBe(200);
    expect(await markedPages(first.rawPayload)).toEqual([]);
    const given = await env.t.app.inject({
      method: "POST",
      url: `/api/admin/annual-forms/w2/${p.employeeId}/furnished-on-paper?year=2026`,
      headers: env.admin,
    });
    expect(given.statusCode, given.body).toBe(200);
    expect((await w2Row(env, p.employeeId)).correctionToFurnish).toBe(false);

    await typeNumber(env);
    await tick();
    expect((await w2Row(env, p.employeeId)).correctionToFurnish).toBe(true);
    const second = await pdf(env, packet(p.employeeId));
    expect(await markedPages(second.rawPayload)).toEqual([0, 2, 4]);
    expect((await pageStrings(second.rawPayload))[0]).toContain(CA_ID);
    expect((await furn(p.employeeId)).some(([m]) => m === "portal_notice")).toBe(false);
  });

  it("a number that is too long arrives: held again, nothing corrected; the right number then runs the CORRECTED path once", async () => {
    const a = await online(env, "Cal Online", RUNS);
    await release(env);
    await holdFor(env, "state_id_too_long");
    await tick("2027-01-06");
    expect(await held(env, a.employeeId)).toEqual([true, ["block state_id_too_long CA"]]);
    expect((await furn(a.employeeId)).length).toBe(1);
    expect((await mails(env, a.userId, "w2_changed")).length).toBe(0);
    await typeNumber(env);
    await tick("2027-01-07");
    const ids: Ids = { CA: { source: "entered", ct: await ciphertext(env) } };
    expect((await furn(a.employeeId)).slice(1)).toEqual([
      ["portal_notice", true, hash(a.employeeId, ids)],
    ]);
  });
});

describe("C4 (d): amounts change after the release", () => {
  it("a run voided and re-issued with other amounts -> a CORRECTED copy with the new amounts, the number still blank", async () => {
    const a = await online(env, "Cal Online", RUNS);
    await release(env);
    const { rows } = await env.t.pglite.query<{ id: number }>(
      "SELECT id FROM payroll_runs WHERE employee_id = $1",
      [a.employeeId],
    );
    await voidRun(env, rows[0]?.id as number);
    // Gross 4,000.01, federal 611.29, California 150.05.
    const next = [run("2026-03", st("CA"), 15_005, { grossCents: 400_001 })];
    await insertRuns(env, a.employeeId, next);
    await tick();
    expect(await held(env, a.employeeId)).toEqual([false, [RELEASED_CA]]);
    expect(await furn(a.employeeId)).toEqual([
      ["portal_notice", false, hash(a.employeeId)],
      ["portal_notice", true, hash(a.employeeId, {}, next)],
    ]);
    const v2 = await version(a, 2);
    expect(v2.marked).toEqual([0, 2, 4]);
    expect(v2.pages[0]).toEqual(expect.arrayContaining(["CA", "4000.01", "150.05"]));
    const res = await pdf(env, copyD(a.employeeId));
    const [page] = await pageStrings(res.rawPayload);
    // Box 15 row 1: the state code, then straight on to box 16 (no number between).
    expect(page?.slice((page ?? []).indexOf("CA"))).toEqual(["CA", "4000.01", "150.05"]);
  });

  it("the void leaves no pay in the year -> no W-2 row, and the release stays on record", async () => {
    const a = await online(env, "Cal Online", RUNS);
    await release(env);
    const { rows } = await env.t.pglite.query<{ id: number }>(
      "SELECT id FROM payroll_runs WHERE employee_id = $1",
      [a.employeeId],
    );
    await voidRun(env, rows[0]?.id as number);
    await tick();
    await expect(w2Row(env, a.employeeId)).rejects.toThrow(/no W-2 row/);
    expect((await furn(a.employeeId)).length).toBe(1);
  });
});
