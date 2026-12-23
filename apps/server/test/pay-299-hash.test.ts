/**
 * PAY-299 PR 1 — the furnishing hash and the frozen figures with the optional
 * `einDigest`, and acceptance case 7: with no EIN change nothing moves. The
 * literals under PINNED were computed with the code of 5fa4e21 (v1.37.0 +
 * PAY-294) and agree with the auditor's own hash. payroll-calc-auditor,
 * fail-first; the implementer may not edit this file. Synthetic data only.
 * "guard:" = green before the change too.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Env222 } from "./pay-222-harness.js";
import { bootPr2, noLogin, online, packet } from "./pay-222-p2-pr2-harness.js";
import {
  coreModule,
  expFrozen,
  type Frozen,
  frozenRows,
  insertFrozen,
  insertRawFurnishing,
  type Ids,
} from "./pay-223-harness.js";
import {
  copies,
  daily,
  EIN_A,
  hashOf,
  myW2,
  owed,
  reset299,
  shownAt,
  showing,
  versionD,
} from "./pay-299-harness.js";
import { monthly, st } from "./w2-state-oracle.js";

const D = "ab".repeat(32);
/** A California number, encrypted once with the test key: its digest must not move. */
const CA_CT = "enc:v1:6ky4j7Lf3uRIbUjdwZ3ZD5LA6MU8RgGQbBOBvh7nKAfR14ra";
const IDS: Ids = {
  CA: { source: "entered", ct: CA_CT },
  IL: { source: "ein_default" },
};
const RUNS_2025 = [monthly("2025-03", st("NY"), 18_731, { grossCents: 512_347, fitCents: 61_129 })];
/** Three states: a number, the EIN default, and none with no tax withheld. */
const RUNS_2026 = [
  monthly("2026-03", st("CA"), 18_731, { grossCents: 512_347, fitCents: 61_129 }),
  monthly("2026-05", st("IL"), 9_907, { grossCents: 400_001, fitCents: 40_003 }),
  monthly("2026-07", st("NC"), 0, { grossCents: 300_003, fitCents: 30_001 }),
];
const V1 = expFrozen(RUNS_2025, 2025);
const V2 = expFrozen(RUNS_2026, 2026, IDS);

const PINNED = {
  v1: "fc421ee377abc5222446b465c36fb7bbbbd6b8ad68ebebb24a31c8ff4d861b05",
  v2: "94a0d937b5e610d7b1dedfef7fcd431f5a6e9e3c5e897435ec851c9e6f0a4d8c",
};

const hashFn = async () =>
  (await coreModule()).w2FiguresHash as (id: number, year: number, f: unknown) => string;
const frozenFn = async () => (await coreModule()).frozenFigures as (f: unknown) => Frozen;

const YEARS = [
  ["v1 (2025)", 2025, V1, PINNED.v1],
  ["v2 (2026)", 2026, V2, PINNED.v2],
] as const;

describe.each(YEARS)("%s", (_n, year, figures, pinned) => {
  it("guard: without the key the hash is byte-identical to 5fa4e21, also when it is undefined or null", async () => {
    const hash = await hashFn();
    expect(hashOf(1, year, figures)).toBe(pinned); // the auditor's own hash agrees
    expect(hash(1, year, figures)).toBe(pinned);
    expect(hash(1, year, { ...figures, einDigest: undefined })).toBe(pinned);
    expect(hash(1, year, { ...figures, einDigest: null })).toBe(pinned); // ruling 5
  });

  it("with the key the hash covers it", async () => {
    const hash = await hashFn();
    const got = [D, "cd".repeat(32)].map((d) => hash(1, year, { ...figures, einDigest: d }));
    expect(got).toEqual([
      hashOf(1, year, { ...figures, einDigest: D }),
      hashOf(1, year, { ...figures, einDigest: "cd".repeat(32) }),
    ]);
    expect(new Set([pinned, ...got]).size).toBe(3);
  });

  it.each([
    ["upper case", D.toUpperCase()],
    ["63 characters", D.slice(1)],
    ["65 characters", `${D}a`],
    ["not hex", "g".repeat(64)],
    ["a line break after it", `${D}\n`],
    ["an EIN", EIN_A],
    ["a ciphertext", CA_CT],
    ["empty", ""],
    ["a number", 7],
  ])("a digest that is %s: TypeError without the value, hash and freeze", async (_name, bad) => {
    for (const fn of [
      async () => (await hashFn())(1, year, { ...figures, einDigest: bad }),
      async () => (await frozenFn())({ ...figures, einDigest: bad }),
    ]) {
      const err = await fn().then(
        () => "accepted",
        (e: unknown) => e,
      );
      expect(err).toBeInstanceOf(TypeError);
      if (bad !== "") expect((err as Error).message).not.toContain(String(bad));
    }
  });
});

describe("frozen figures", () => {
  it("guard: no key at all while the W-2 shows the original EIN", async () => {
    const frozen = await frozenFn();
    expect(frozen(V2)).toStrictEqual(V2);
    for (const einDigest of [undefined, null]) {
      expect(Object.keys(frozen({ ...V2, einDigest }))).not.toContain("einDigest");
    }
  });

  it("the key is kept when present, and nothing else is let in", async () => {
    const frozen = await frozenFn();
    expect(frozen({ ...V2, einDigest: D, ein: EIN_A, legalName: "X" })).toStrictEqual({
      ...V2,
      einDigest: D,
    });
  });

  it.each(YEARS)("the frozen columns of %s carry the key", async (_n, year, figures) => {
    // No entered number, so no stored ciphertext is read.
    const f = {
      ...figures,
      stateLines: figures.stateLines.filter((l) => l.stateIdSource !== "entered"),
      einDigest: D,
    };
    const columns = (await coreModule()).frozenColumns as (
      tx: unknown,
      y: number,
      f: unknown,
    ) => Promise<{ figures: unknown }>;
    expect((await columns(null, year, f)).figures).toStrictEqual(f);
  });
});

describe("case 7: a release with no EIN change", () => {
  let env: Env222;
  beforeAll(async () => {
    env = await bootPr2();
  }, 180_000);
  afterAll(async () => env.close());
  beforeEach(async () => {
    await reset299(env);
    await env.t.pglite.query(
      `INSERT INTO company_state_ids (company_id, state_code, from_tax_year, state_id, created_by)
       VALUES ($1, 'CA', 2026, $2, 'test')`,
      [env.companyId, CA_CT],
    );
  });

  const dump = async () => {
    const out: unknown[] = [];
    for (const t of ["w2_furnishings", "w2_furnished_figures", "w2_filed_figures"]) {
      out.push((await env.t.pglite.query(`SELECT * FROM ${t} ORDER BY id`)).rows);
    }
    out.push(
      (await env.t.pglite.query("SELECT id FROM email_outbox WHERE event_type = 'w2_changed'"))
        .rows,
    );
    return out;
  };

  it("guard: copies given by 5fa4e21 (2025 and 2026): two daily steps write nothing, no flag, the version is the current one and prints the EIN", async () => {
    const id = await noLogin(env, "Pin Ned", [...RUNS_2025, ...RUNS_2026]);
    expect(id).toBe(1); // the pinned hashes are for employee 1
    for (const [year, version, hash, figures, box15] of [
      [2025, 1, PINNED.v1, V1, null],
      [2026, 2, PINNED.v2, V2, { CA: CA_CT }],
    ] as const) {
      const row = { employeeId: id, taxYear: year, version, hash };
      await insertFrozen(env as never, { ...row, figures, box15 });
      await insertRawFurnishing(env as never, { ...row, method: "paper_handed" });
    }
    const before = await dump();
    await daily(env);
    await daily(env);
    expect(await dump()).toEqual(before);
    for (const year of [2025, 2026]) {
      expect([year, await owed(env, id, year)]).toEqual([year, false]);
      const box15 = year === 2026;
      expect(await shownAt(env, versionD(id, 1, year))).toEqual(showing(EIN_A, { box15 }));
      expect(await shownAt(env, packet(id, year))).toEqual(showing(EIN_A, { box15 }));
      // The reprint is the same W-2: its row has the pinned hash and no CORRECTED mark.
      expect((await copies(env, id, year)).at(-1)).toEqual([
        "admin_print",
        false,
        year === 2025 ? PINNED.v1 : PINNED.v2,
      ]);
    }
  });

  it("guard: a W-2 given now has the pinned hash and no einDigest key", async () => {
    const p = await online(env, "Pin Ned", RUNS_2026);
    expect(p.employeeId).toBe(1);
    await daily(env);
    expect(await copies(env, 1)).toEqual([["portal_notice", false, PINNED.v2]]);
    const [row] = await frozenRows(env as never, 1);
    expect(row?.figures).toStrictEqual(V2);
    expect(await shownAt(env, myW2(), p.session)).toEqual(showing(EIN_A, { box15: true }));
  });
});
