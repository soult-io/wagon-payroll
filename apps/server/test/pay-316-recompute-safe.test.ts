/**
 * PAY-316 PR 1 — `recomputeSafe` of the W-2 list (ruling T3): "Recompute
 * worksheet" stores a new revision with every employee's figures of now, so it
 * is offered only when nothing but missing employees would change, and only
 * when the note names every one of them (PR 2, ruling R2-1): an employee on
 * paper, or one who was given a W-2, isn't in the note, so nobody would have
 * checked that SSA has a W-2 for them.
 * payroll-calc-auditor, fail-first on fc4c1ef1; rules, amounts and days in
 * pay-316-harness.ts. The implementer may not edit this file. Synthetic data
 * only.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type Env222, run, setPii, UNREADABLE } from "./pay-222-harness.js";
import {
  caRun,
  noLogin,
  openFiling,
  packet,
  pdf,
  typeNumber,
  yearMismatch,
} from "./pay-222-p2-pr2-harness.js";
import { previewHash } from "./pay-236-harness.js";
import { EIN_B, givePaper } from "./pay-299-harness.js";
import { typo } from "./pay-299b-harness.js";
import {
  addRuns,
  boot316,
  damageFiledRow,
  electronic,
  fileEinNotRecorded,
  fileIt,
  type Give,
  goTo,
  JUNE,
  loseFiledRows,
  MARCH,
  mismatch,
  onPaper,
  type Person,
  reset316,
  theList,
  voidPay,
  withdraw,
} from "./pay-316-harness.js";
import { st } from "./w2-state-oracle.js";

let env: Env222;
beforeAll(async () => {
  env = await boot316();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset316(env));

interface Cast {
  ann: Person;
  bob: Person;
  pat: Person;
  id: number;
}
/** Bob (online) and Pat (paper) are in the filing with the same runs; Ann is not. */
async function filed(how: (env: Env222) => Promise<number> = fileIt): Promise<Cast> {
  const ann = await electronic(env, "Ann Online", []);
  const bob = await electronic(env, "Bob Matches", [MARCH, JUNE]);
  const pat = await onPaper(env, "Pat Paper", [MARCH]);
  await typeNumber(env);
  await noLogin(env, "Cal Paper", [caRun()]);
  const id = await how(env);
  await goTo(env, 14);
  return { ann, bob, pat, id };
}
const safe = async () => (await theList(env)).recomputeSafe;

describe("7. recomputeSafe", () => {
  it.each([1, 2])("true: %i electronic without a W-2, and nobody else, missing", async (n) => {
    const others = n === 2 ? [await electronic(env, "Amy Online", [])] : [];
    const { ann } = await filed();
    for (const p of [ann, ...others]) await addRuns(env, p, [MARCH]);
    expect((await theList(env)).notSent).toHaveLength(n);
    expect(await safe()).toBe(true);
  });

  it.each([
    ["only an employee on paper is missing", false],
    ["an electronic one and one on paper are missing", true],
  ])("R2-1 false: %s", async (_n, annToo) => {
    const { ann } = await filed();
    if (annToo) await addRuns(env, ann, [MARCH]);
    await noLogin(env, "Newt Later", [MARCH]);
    expect((await theList(env)).notSent).toHaveLength(annToo ? 1 : 0);
    expect(await safe()).toBe(false);
  });

  it.each([
    ["only an employee who was given a W-2 is missing", false],
    ["one who was given a W-2 and one who wasn't are missing", true],
  ])("R2-1 false: %s", async (_n, annToo) => {
    // Gil got his W-2 on paper; his pay was voided before the filing and entered again after it.
    const gil = await electronic(env, "Gil Given", [MARCH]);
    const { ann } = await filed(async (e) => {
      await goTo(e, 8);
      await givePaper(e, gil.employeeId);
      await voidPay(e, gil);
      return fileIt(e);
    });
    await addRuns(env, gil, [MARCH]);
    if (annToo) await addRuns(env, ann, [MARCH]);
    expect(await mismatch(env, gil)).toBe("not_in_filing");
    expect((await theList(env)).notSent).toHaveLength(annToo ? 1 : 0);
    expect(await safe()).toBe(false);
  });

  it("R2-1 false: the missing employee withdraws the consent, so the note no longer names her", async () => {
    const { ann } = await filed();
    await addRuns(env, ann, [MARCH]);
    expect(await safe()).toBe(true);
    await withdraw(env, ann);
    expect(await mismatch(env, ann)).toBe("not_in_filing");
    expect(await safe()).toBe(false);
  });

  it.each([
    ["an electronic W-2 differs", ({ bob }) => voidPay(env, bob, JUNE)],
    ["a paper W-2 differs", ({ pat }) => addRuns(env, pat, [JUNE])],
    ["an electronic employee of the filing has no W-2 now", ({ bob }) => voidPay(env, bob)],
    ["a paper employee of the filing has no W-2 now", ({ pat }) => voidPay(env, pat)],
    [
      "a W-2 that matches is on hold",
      ({ bob }) => setPii(env, bob.employeeId, { taxId: UNREADABLE }),
    ],
    [
      "the missing employee's W-2 is on hold",
      ({ ann }) => setPii(env, ann.employeeId, { taxId: UNREADABLE }),
    ],
    [
      "the whole year is on hold",
      async () => {
        await yearMismatch(env);
        expect((await theList(env)).yearIssues).toHaveLength(1);
      },
    ],
    ["a row of the filing fails its hash", ({ pat }) => damageFiledRow(env, pat)],
    ["the filing has no figures", () => loseFiledRows(env)],
  ] as [string, (c: Cast) => Promise<unknown>][])(
    "false: somebody is missing, and %s",
    async (_n, spoil) => {
      const cast = await filed();
      await addRuns(env, cast.ann, [MARCH]);
      await spoil(cast);
      expect(await safe()).toBe(false);
    },
  );

  it("false: somebody is missing, and the EIN as filed is not recorded", async () => {
    const { ann } = await filed(fileEinNotRecorded);
    await addRuns(env, ann, [MARCH]);
    expect(await safe()).toBe(false);
  });

  it("false: two W-2s changed by the same amount in opposite directions, so the W-3 totals are as filed", async () => {
    const { ann, bob, pat, id } = await filed();
    await voidPay(env, bob, JUNE);
    await addRuns(env, pat, [JUNE]);
    // Nothing on the W-3 shows it.
    expect(await previewHash(env as never, id)).toBe((await openFiling(env, id)).worksheetHash);
    await addRuns(env, ann, [MARCH]);
    expect(await safe()).toBe(false);
  });

  it("V6 false: nobody is missing and every W-2 matches", async () => {
    await filed();
    expect(await safe()).toBe(false);
  });

  it("V6 false: the year is not filed", async () => {
    const { ann } = await filed(async () => 0);
    await addRuns(env, ann, [MARCH]);
    expect(await safe()).toBe(false);
  });

  it("V6 false: 2025, filed, and somebody is missing", async () => {
    const old = run("2025-03", st("TX", "none"), 0);
    const ann = await electronic(env, "Ann Online", []);
    await electronic(env, "Bob Matches", [old]);
    await fileIt(env, 12, 2025);
    await addRuns(env, ann, [old]);
    expect((await theList(env, 2025)).recomputeSafe).toBe(false);
  });

  it.each(["admin_print", "paper_handed"] as Give[])(
    "V6 false: somebody is missing, and a copy in force (%s) has a newer EIN than the filing",
    async (how) => {
      const { ann, bob } = await filed(async (e) => {
        await goTo(e, 9);
        await typo(e, EIN_B);
        const [{ id }] = (
          await e.t.pglite.query<{ id: number }>(
            "SELECT id FROM employees WHERE legal_name = 'Bob Matches'",
          )
        ).rows as [{ id: number }];
        if (how === "admin_print") expect((await pdf(e, packet(id))).statusCode).toBe(200);
        else await givePaper(e, id);
        return fileIt(e, 8);
      });
      await addRuns(env, ann, [MARCH]);
      expect(await mismatch(env, bob)).toBe("differs");
      expect(await safe()).toBe(false);
    },
  );
});
