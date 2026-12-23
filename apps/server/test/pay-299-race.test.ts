/**
 * PAY-299 PR 1 — the EIN is changed while a W-2 is being printed. The change
 * is made before every single statement of the printing transaction in turn,
 * so no reading order is assumed: the PDF must show the EIN that the recorded
 * copy's figures name, in box b and in box 15, and the flag must say whether
 * a corrected copy is still due. payroll-calc-auditor, fail-first on 5fa4e21;
 * the implementer may not edit this file. Synthetic data only.
 *
 * Left to PR 2 (they need the writer's locks): the EIN save against
 * markFiled and against a state number save.
 */

import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { type Env222, run } from "./pay-222-harness.js";
import {
  bootPr2,
  caRun,
  noLogin,
  online,
  packet,
  release,
  removeNumber,
  sha256,
  typeNumber,
} from "./pay-222-p2-pr2-harness.js";
import {
  beforeStatement,
  changeEin,
  companyEin,
  daily,
  EIN_A,
  EIN_B,
  givePaper,
  myW2,
  newestFrozen,
  owed,
  reset299,
  resetEins,
  type Shown,
  shownAt,
  showing,
  storeCompanyEin,
} from "./pay-299-harness.js";
import { st } from "./w2-state-oracle.js";

let env: Env222;
beforeAll(async () => {
  env = await bootPr2();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset299(env));

const D = { box15: true };
const NY = [run("2026-03", st("NY"))];
const TABLES = ["w2_furnishings", "w2_furnished_figures"];

/** Keep the copies given so far; the returned function puts them and the first EIN back. */
async function restorePoint(): Promise<() => Promise<void>> {
  const ct = await companyEin(env);
  for (const t of TABLES) {
    await env.t.pglite.exec(`DROP TABLE IF EXISTS keep_${t}; CREATE TABLE keep_${t} AS TABLE ${t}`);
  }
  return async () => {
    await resetEins(env);
    await storeCompanyEin(env, ct);
    for (const t of TABLES) {
      await env.t.pglite.exec(`TRUNCATE ${t}; INSERT INTO ${t} SELECT * FROM keep_${t}`);
    }
  };
}

/**
 * Print once per statement of the transaction, with the change just before
 * it. `check` gets what was printed; returns each run's EIN.
 */
async function sweep(
  print: () => Promise<Shown>,
  check: (got: Shown, at: string) => Promise<void>,
): Promise<Set<string>> {
  const restore = await restorePoint();
  const seen = new Set<string>();
  let statements = 1;
  for (let k = 0; k < statements; k += 1) {
    await restore();
    const out = await beforeStatement(
      env,
      async (n, q) => {
        if (n === k) await changeEin(env, EIN_B, q);
      },
      print,
    );
    statements = out.statements;
    await check(out.result, `change before statement ${k} of ${statements}`);
    seen.add(out.result.ein.join());
  }
  return seen;
}

/** The PDF equals the figures recorded for it, and the flag follows. */
async function agrees(id: number, got: Shown, at: string): Promise<void> {
  const ct = (await companyEin(env)) as string;
  const { einDigest } = await newestFrozen(env, id);
  expect([at, [undefined, sha256(ct)]]).toEqual([at, expect.arrayContaining([einDigest])]);
  const ein = einDigest === undefined ? EIN_A : EIN_B;
  expect([at, got.ein, got.box15]).toEqual([at, [ein], showing(ein, D).box15]);
}

it("the printed packet shows the EIN its recorded figures name, wherever the change falls", async () => {
  const id = await noLogin(env, "Ray Racer", NY);
  const seen = await sweep(
    () => shownAt(env, packet(id)),
    async (got, at) => {
      await agrees(id, got, at);
      await givePaper(env, id); // hand it over as it is on file now
      expect([at, await owed(env, id)]).toEqual([at, false]);
    },
  );
  expect([...seen].sort()).toEqual([EIN_A, EIN_B]); // both orders happened
}, 240_000);

it("a copy printed with the old EIN is corrected by the next daily step", async () => {
  const p = await online(env, "Ray Racer", NY);
  await daily(env);
  const seen = await sweep(
    () => shownAt(env, myW2(), p.session),
    async (got, at) => {
      await agrees(p.employeeId, got, at);
      await daily(env);
      const now = sha256((await companyEin(env)) as string);
      expect([at, (await newestFrozen(env, p.employeeId)).einDigest]).toEqual([at, now]);
      expect([at, await owed(env, p.employeeId)]).toEqual([at, false]);
    },
  );
  expect([...seen].sort()).toEqual([EIN_A, EIN_B]);
}, 240_000);

it("a given W-2 that stays in force with its number: the same, wherever the change falls", async () => {
  await typeNumber(env);
  const id = await noLogin(env, "Holly Holder", [caRun(), run("2026-05", st("NY"))]);
  await givePaper(env, id);
  await removeNumber(env);
  await release(env);
  const seen = await sweep(
    () => shownAt(env, packet(id)),
    (got, at) => agrees(id, got, at),
  );
  expect([...seen].sort()).toEqual([EIN_A, EIN_B]);
}, 240_000);

it("an earlier version shows its own EIN, wherever the change falls", async () => {
  const p = await online(env, "Ray Racer", NY);
  await daily(env);
  await sweep(
    () => shownAt(env, myW2(1), p.session),
    async (got, at) => expect([at, got]).toEqual([at, showing(EIN_A, D)]),
  );
}, 240_000);
