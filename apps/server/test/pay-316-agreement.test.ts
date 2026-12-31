/**
 * PAY-316 PR 1 — rule B: `currentFiledYearView`, the W-2 list and the year run
 * never disagree. Whoever is named gets no mail and no row; whoever has a
 * W-2 that matches gets one notice and is not named. The only file that loads
 * the new module. payroll-calc-auditor, fail-first on fc4c1ef1; rules and days
 * in pay-316-harness.ts. The implementer may not edit this file. Synthetic
 * data only.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  type Deps,
  type Env222,
  withoutFederalConfig,
  withUnreadableFigures,
} from "./pay-222-harness.js";
import { got, notifiedYear, oneNotice } from "./pay-295-harness.js";
import {
  addRuns,
  boot316,
  build,
  CASES,
  dailyRun,
  damagedPrintInForce,
  electronic,
  fileIt,
  goTo,
  JUNE,
  type Named,
  named,
  notSent,
  onPaper,
  reset316,
  wanted,
} from "./pay-316-harness.js";
import { list } from "./w2-state-harness.js";

let env: Env222;
beforeAll(async () => {
  env = await boot316();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset316(env));

const withoutConfig = (e: Env222, fn: () => Promise<void>) => withoutFederalConfig(e, 2026, fn);

/** Loaded inside each test: a missing module fails the test, not the collection. */
async function fromFunction(year = 2026): Promise<Named[]> {
  const mod = (await import("../src/filings/w2-not-sent.js" as string)) as {
    currentFiledYearView(deps: Deps, year: number): Promise<{ notSent: Named[] }>;
  };
  const { notSent: people } = await mod.currentFiledYearView(env.deps, year);
  return [...people].sort((a, b) => a.employeeId - b.employeeId);
}

describe.each([
  ["a year not yet notified", false],
  ["a notified year", true],
])("2. two daily runs, %s", (_y, notified) => {
  it.each(CASES.map((c) => [c.name, c] as const))("%s", async (_n, c) => {
    const w = await build(env, c, notified);
    const want = wanted(c, w);
    expect(await fromFunction()).toEqual(want);
    for (const day of [21, 22]) {
      await dailyRun(env, day);
      expect(await got(env, w.ann)).toEqual({ mails: [], rows: c.rows });
      expect(await got(env, w.bob)).toEqual(c.bob === null ? oneNotice() : { mails: [], rows: [] });
      expect(await fromFunction()).toEqual(want);
      expect(await notSent(env)).toEqual(want);
    }
  });
});

it("2. a damaged print in force is a hold: nobody is named, and nothing is sent, on both days", async () => {
  const ann = await damagedPrintInForce(env);
  expect(await fromFunction()).toEqual([]);
  for (const day of [21, 22]) {
    await dailyRun(env, day);
    expect(await got(env, ann)).toEqual({ mails: [], rows: ["admin_print"] });
    expect(await fromFunction()).toEqual([]);
  }
});

it("2. a mismatch that arises between the two runs, before she was given a W-2, and one after", async () => {
  const early = await electronic(env, "Ann Online");
  const late = await electronic(env, "Bea Posted");
  const pat = await onPaper(env, "Pat Paper");
  await notifiedYear(env);
  await fileIt(env);
  await addRuns(env, early, [JUNE]);
  await dailyRun(env, 21);
  await addRuns(env, late, [JUNE]);
  await addRuns(env, pat, [JUNE]);
  await dailyRun(env, 22);
  expect(await fromFunction()).toEqual([named(early, "differs")]);
  expect((await got(env, early)).rows).toEqual([]);
  expect((await got(env, late)).rows).toEqual(["portal_notice"]);
});

it("nobody in a year that is not filed, and nobody in 2025", async () => {
  const ann = await electronic(env, "Ann Online");
  await goTo(env, 14);
  await addRuns(env, ann, [JUNE]);
  expect([await fromFunction(2026), await fromFunction(2025)]).toEqual([[], []]);
});

it.each([
  ["the federal tax settings are missing", "missing_tax_config", withoutConfig],
  ["the figures can't be read", "w2_not_ready", withUnreadableFigures],
] as const)(
  "V9: %s, so the whole year is on hold: nobody; named again once they are back",
  async (_n, error, during) => {
    const ann = await electronic(env, "Ann Online");
    await fileIt(env);
    await addRuns(env, ann, [JUNE]);
    await during(env, async () => {
      expect(await fromFunction()).toEqual([]);
      const { status, json } = await list(env, 2026);
      expect([status, json]).toMatchObject([409, { error }]);
    });
    expect(await fromFunction()).toEqual([named(ann, "differs")]);
  },
);
