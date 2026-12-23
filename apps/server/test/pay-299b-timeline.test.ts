/**
 * PAY-299 PR 2 — what a save of the EIN leaves in w2_eins and company.ein:
 * one row for every change of the number, one ciphertext for one EIN, the
 * EIN on file sealed. Scenario classes a, b and c. payroll-calc-auditor,
 * fail-first on 3c5b1e5; the implementer may not edit this file. Synthetic
 * data only.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type Env222, run, UNREADABLE } from "./pay-222-harness.js";
import { noLogin } from "./pay-222-p2-pr2-harness.js";
import { sealed } from "./pay-291-harness.js";
import {
  changeEin,
  companyEin,
  digits,
  EIN_A,
  EIN_B,
  EIN_C,
  storeCompanyEin,
} from "./pay-299-harness.js";
import {
  at,
  boot299b,
  einAudits,
  givenRow,
  MISSING,
  put,
  reset299b,
  saveEin,
  savedByOldImage,
  sealedDigits,
  storedEins,
  timeline,
  typo,
  UNKNOWN,
} from "./pay-299b-harness.js";
import { st } from "./w2-state-oracle.js";

const EIN_D = "00-0000004";
let env: Env222;
beforeAll(async () => {
  env = await boot299b();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset299b(env));

async function given(): Promise<void> {
  const id = await noLogin(env, "Pat Paper", [run("2026-03", st("NY"))]);
  await givenRow(env, id, 2026);
}
const onFile = async () => sealedDigits(env, await companyEin(env));

describe("(a) one change after another", () => {
  it("the first change keeps the EIN on file as the original, under its own ciphertext", async () => {
    await given();
    const a = await companyEin(env);
    expect(await typo(env, EIN_B)).toBe(true);
    expect(await timeline(env)).toEqual([at(EIN_A, 0), at(EIN_B, 1)]);
    expect((await storedEins(env))[0]?.ct).toBe(a);
  });

  it("the original is kept too when no W-2 was given out", async () => {
    await saveEin(env, EIN_B);
    expect(await timeline(env)).toEqual([at(EIN_A, 0), at(EIN_B, 1)]);
  });

  it("A to B to A to C to B: a row for each change, each EIN under its first ciphertext", async () => {
    await given();
    for (const ein of [EIN_B, digits(EIN_A), EIN_C, EIN_B]) expect(await typo(env, ein)).toBe(true);
    expect(await timeline(env)).toEqual([
      at(EIN_A, 0),
      at(EIN_B, 1),
      at(EIN_A, 0),
      at(EIN_C, 3),
      at(EIN_B, 1),
    ]);
  });

  it("no EIN on file and W-2s given: the original is `missing`", async () => {
    await given();
    await storeCompanyEin(env, null);
    expect(await saveEin(env, EIN_A, "not_on_file")).toBe(true);
    expect(await timeline(env)).toEqual([MISSING, at(EIN_A, 1)]);
  });

  it.each([null, ""])(
    "ruling 13: none on file (%j) and no W-2 given: `missing` too, then every change",
    async (none) => {
      await storeCompanyEin(env, none);
      expect(await saveEin(env, EIN_A)).toBe(true);
      expect(await timeline(env)).toEqual([MISSING, at(EIN_A, 1)]);
      await saveEin(env, EIN_B);
      expect(await timeline(env)).toEqual([MISSING, at(EIN_A, 1), at(EIN_B, 2)]);
    },
  );

  it.each([
    ["damaged", () => UNREADABLE],
    ["the prefix and plain text", () => `enc:v1:${EIN_B}`],
    ["sealed, but not an EIN", () => sealed(env as never, "90000001")],
  ])("the EIN on file is unreadable (%s): the original is `unknown`", async (_n, value) => {
    await given();
    await storeCompanyEin(env, value());
    await saveEin(env, EIN_A, "not_on_file");
    expect(await timeline(env)).toEqual([UNKNOWN, at(EIN_A, 1)]);
  });

  it.each([
    ["the original", EIN_A, 0],
    ["the last one", EIN_B, 1],
  ])(
    "unreadable after a change, and %s is typed: its ciphertext is used again",
    async (_n, ein, i) => {
      await given();
      await typo(env, EIN_B);
      const cts = (await storedEins(env)).map((r) => r.ct);
      await storeCompanyEin(env, UNREADABLE);
      await saveEin(env, ein, "not_on_file");
      expect(await companyEin(env)).toBe(cts[i]);
      // Ruling 16: the last EIN typed again may add a row; the newest row is
      // the EIN on file (checked in `timeline`).
      const rows = await timeline(env);
      expect(rows.slice(0, 2)).toEqual([at(EIN_A, 0), at(EIN_B, 1)]);
      expect(rows.slice(2)).toEqual(rows.slice(2).map(() => at(ein, i)));
    },
  );

  it("unreadable after a change, and a new number is typed: it gets its own row", async () => {
    await given();
    await typo(env, EIN_B);
    await storeCompanyEin(env, UNREADABLE);
    await saveEin(env, EIN_C, "not_on_file");
    expect(await timeline(env)).toEqual([at(EIN_A, 0), at(EIN_B, 1), at(EIN_C, 2)]);
  });
});

describe("(b) an EIN in plain text", () => {
  // No EIN in a test name: the published test summary refuses one.
  const stored = [
    ["with a dash", EIN_A],
    ["without a dash", digits(EIN_A)],
  ] as const;
  it.each(stored)("%s, changed: the original is sealed", async (_n, plain) => {
    await given();
    await storeCompanyEin(env, plain);
    await typo(env, EIN_B);
    expect(await timeline(env)).toEqual([at(EIN_A, 0), at(EIN_B, 1)]);
  });

  it.each(stored)("%s, typed again: sealed, and no change", async (_n, plain) => {
    await given();
    await storeCompanyEin(env, plain);
    expect(await saveEin(env, EIN_A)).toBe(false);
    expect([await onFile(), await timeline(env)]).toEqual([digits(EIN_A), []]);
    expect(await einAudits(env)).toEqual([]);
  });

  it("typed again after a change: sealed under the ciphertext this EIN already has", async () => {
    await given();
    await typo(env, EIN_B);
    const b = await companyEin(env);
    await storeCompanyEin(env, EIN_B);
    expect(await saveEin(env, EIN_B)).toBe(false);
    expect(await companyEin(env)).toBe(b);
    expect(await timeline(env)).toEqual([at(EIN_A, 0), at(EIN_B, 1)]);
  });
});

describe("(b) an EIN saved by the previous image during a rollback", () => {
  it("another number: kept as a row when the next one is saved", async () => {
    await given();
    await typo(env, EIN_B);
    const c = await savedByOldImage(env, EIN_C);
    await typo(env, EIN_D);
    expect(await timeline(env)).toEqual([at(EIN_A, 0), at(EIN_B, 1), at(EIN_C, 2), at(EIN_D, 3)]);
    expect((await storedEins(env))[2]?.ct).toBe(c);
  });

  it("another number, then back to the original", async () => {
    await given();
    await typo(env, EIN_B);
    await savedByOldImage(env, EIN_C);
    await typo(env, EIN_A);
    expect(await timeline(env)).toEqual([at(EIN_A, 0), at(EIN_B, 1), at(EIN_C, 2), at(EIN_A, 0)]);
  });

  it("the same number under a new ciphertext: that ciphertext is kept too, W-2s may name it", async () => {
    await given();
    await typo(env, EIN_B);
    const again = await savedByOldImage(env, EIN_B);
    await typo(env, EIN_C);
    const cts = (await storedEins(env)).map((r) => r.ct);
    expect(cts.slice(2)).toEqual([again, await companyEin(env)]);
  });

  it("typed again on the new image: nothing changes", async () => {
    await given();
    await typo(env, EIN_B);
    const c = await savedByOldImage(env, EIN_C);
    expect(await saveEin(env, EIN_C)).toBe(false);
    expect([await companyEin(env), (await storedEins(env)).length]).toEqual([c, 2]);
  });
});

describe("(c) the same save again", () => {
  it("one after the other: one change, one audit event with the EIN", async () => {
    await given();
    const got = [await typo(env, EIN_B), await typo(env, EIN_B), await saveEin(env, EIN_B)];
    expect(got).toEqual([true, false, false]);
    expect(await timeline(env)).toEqual([at(EIN_A, 0), at(EIN_B, 1)]);
    expect((await einAudits(env)).length).toBe(1);
  });

  it("at the same moment: the same", async () => {
    await given();
    const body = { ein: EIN_B, einChangeReason: "typed_wrong" };
    const got = await Promise.all([put(env, body), put(env, body)]);
    const answers = got.map((r) => `${r.statusCode} ${r.json().einChanged}`);
    expect(answers.sort()).toEqual(["200 false", "200 true"]);
    expect(await timeline(env)).toEqual([at(EIN_A, 0), at(EIN_B, 1)]);
    expect((await einAudits(env)).length).toBe(1);
  });
});

it.each([
  ["an EIN", () => sealed(env as never, EIN_A), "typed_wrong"],
  ["none", () => null, "not_on_file"],
  ["an unreadable one", () => UNREADABLE, "not_on_file"],
  ["plain text", () => EIN_A, "typed_wrong"],
] as const)(
  "%s on file: the route leaves the rows that PR 1's tests write by hand",
  async (_n, value, first) => {
    const steps = [EIN_B, EIN_A, EIN_C, EIN_B];
    const from = async () => {
      await reset299b(env);
      await given();
      await storeCompanyEin(env, value());
    };
    await from();
    for (const ein of steps) await changeEin(env, ein);
    const byHand = await timeline(env);
    await from();
    for (const [i, ein] of steps.entries())
      await saveEin(env, ein, i === 0 ? first : "typed_wrong");
    expect(await timeline(env)).toEqual(byHand);
  },
);
