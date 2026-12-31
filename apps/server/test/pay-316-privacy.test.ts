/**
 * PAY-316 PR 1 — no amount as filed, SSN, EIN, ciphertext or hash in the new
 * parts of the W-2 list, in a refusal, in the log or on the console, and no
 * name in the log or on the console. payroll-calc-auditor, fail-first on
 * fc4c1ef1; rules and amounts in pay-316-harness.ts. The implementer may not
 * edit this file. Synthetic data only.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type Env222, readablePii, SSN } from "./pay-222-harness.js";
import { consoleOf } from "./pay-222-p2-pr1-harness.js";
import { digits, EIN_A, EIN_B } from "./pay-299-harness.js";
import { notifiedYear } from "./pay-295-harness.js";
import {
  addRuns,
  boot316,
  build,
  CASES,
  download,
  fileIt,
  goTo,
  JUNE,
  mark,
  onPaper,
  print,
  reset316,
  theList,
  twoRuns,
} from "./pay-316-harness.js";
import { consentViaApi } from "./w2-consent-fixture.js";
import { list } from "./w2-state-harness.js";

const logs: string[] = [];
let env: Env222;
beforeAll(async () => {
  env = await boot316(logs);
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset316(env));

const SECRETS: [string, RegExp][] = [
  ["an SSN", new RegExp(`${SSN}|${SSN.replaceAll("-", "")}`)],
  ["an EIN", new RegExp([EIN_A, EIN_B, digits(EIN_A), digits(EIN_B)].join("|"))],
  ["a hash", /\b[0-9a-f]{64}\b/i],
  ["a ciphertext", /enc:v1:/],
];
/** MARCH and MARCH + JUNE: gross, federal tax, as printed and in cents. */
const AMOUNTS: [string, RegExp] = ["an amount", /5123\.47|6123\.47|512347|612347|611\.29|1222\.58/];
const NAMES: [string, RegExp] = ["a name", /Ann Online|Bob Matches|Pat Paper/];
const shows = (texts: readonly string[], what: [string, RegExp][]) =>
  what.filter(([, re]) => texts.some((t) => re.test(t))).map(([n]) => n);

/** The log and the console while `fn` runs. */
async function heard(fn: () => Promise<unknown>): Promise<string[]> {
  const from = logs.length;
  const printed = await consoleOf(fn);
  expect(logs.length, "the log is captured").toBeGreaterThan(from);
  return [...logs.slice(from), ...printed];
}

describe("11. privacy", () => {
  it.each(CASES.map((c) => [c.name, c] as const))("%s", async (_n, c) => {
    const { ann } = await build(env, c);
    await readablePii(env, ann.employeeId);
    const bodies: string[] = [];
    const lines = await heard(async () => {
      bodies.push((await list(env, 2026)).body);
      for (const act of [print, mark, download]) {
        const res = await act(env, ann);
        if (res.statusCode !== 200) bodies.push(res.body);
      }
      await twoRuns(env);
    });
    expect(shows(bodies, SECRETS)).toEqual([]);
    expect(shows(bodies.slice(1), [AMOUNTS, NAMES])).toEqual([]);
    expect(shows(lines, [...SECRETS, AMOUNTS, NAMES])).toEqual([]);

    // The new parts are there, and hold no amount either.
    const body = await theList(env);
    expect([Array.isArray(body.notSent), typeof body.recomputeSafe]).toEqual([true, "boolean"]);
    const added = [body.notSent, body.recomputeSafe, body.w2s.map((r) => r.filedMismatch)];
    expect(shows([JSON.stringify(added)], [...SECRETS, AMOUNTS])).toEqual([]);
  });

  it("guard: a late consent that posts nothing", async () => {
    const pat = await onPaper(env, "Pat Paper");
    await notifiedYear(env);
    await fileIt(env);
    await goTo(env, 14);
    await addRuns(env, pat, [JUNE]);
    const lines = await heard(() => consentViaApi(env.t, pat.session));
    expect(shows(lines, [...SECRETS, AMOUNTS, NAMES])).toEqual([]);
  });
});
