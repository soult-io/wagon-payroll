/**
 * PAY-299 PR 1 — src/company/w2-ein.ts: which EIN a tax year's W-2s show
 * (einOnW2s) and which stored EIN a digest names (einByDigest). Table states
 * are written directly. payroll-calc-auditor, fail-first on 5fa4e21; the
 * implementer may not edit this file. Synthetic data only.
 *
 * Read from the spec, and to be confirmed: einByDigest gives the stored
 * ciphertext, or null when there is no EIN (the original is `missing`, or
 * nothing is on file).
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { corruptEin, type Env222, UNREADABLE } from "./pay-222-harness.js";
import { bootPr2, filingRow, noLogin, sha256 } from "./pay-222-p2-pr2-harness.js";
import { seal } from "./pay-291-harness.js";
import {
  beforeStatement,
  changeEin,
  companyEin,
  EIN_A,
  EIN_B,
  EIN_C,
  type EinModule,
  einModule,
  type EinRow,
  NOT_ENCRYPTED,
  reset299,
  storeCompanyEin,
  storeEinRows,
} from "./pay-299-harness.js";

let env: Env222;
let a: string;
let b: string;
let c: string;
beforeAll(async () => {
  env = await bootPr2();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => {
  await reset299(env);
  const key = env.t.config.encryptionKey;
  [a, b, c] = [seal(EIN_A, key), seal(EIN_B, key), seal(EIN_C, key)];
});

const recorded = (ct: string): EinRow => ({ status: "recorded", ct });
const NONE: readonly EinRow[] = [];
const MISSING: EinRow = { status: "missing", ct: null };
const UNKNOWN: EinRow = { status: "unknown", ct: null };

async function state(rows: readonly EinRow[], onFile: string | null): Promise<void> {
  await storeEinRows(env, rows);
  await storeCompanyEin(env, onFile);
}
const on = async (year = 2026): ReturnType<EinModule["einOnW2s"]> =>
  (await einModule()).einOnW2s(env.t.db, year);
const by = async (digest: string | null): Promise<string | null> =>
  (await einModule()).einByDigest(env.t.db, digest);
/** The error of a digest nothing answers to: fixed text, nothing stored in it. */
async function refused(digest: string | null): Promise<string> {
  const mod = await einModule();
  const err = await mod.einByDigest(env.t.db, digest).then(
    (v) => `answered ${v === null ? "null" : "a value"}`,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(Error);
  const { message } = err as Error;
  expect(message).not.toMatch(/enc:v1:|[0-9a-f]{64}|\d{7}/);
  return message;
}

describe("einOnW2s, a year not marked filed: the EIN on file", () => {
  it.each([
    ["no change yet", () => NONE, () => a, null],
    ["no EIN and no change", () => NONE, () => null, null],
    ["changed", () => [recorded(a), recorded(b)], () => b, () => b],
    ["changed back to the original", () => [recorded(a), recorded(b)], () => a, null],
    ["changed twice", () => [recorded(a), recorded(b), recorded(c)], () => c, () => c],
    ["first added after W-2s were given", () => [MISSING, recorded(a)], () => a, () => a],
    ["typed again after it was unreadable", () => [UNKNOWN, recorded(b)], () => b, () => b],
    ["saved by the previous image", () => [recorded(a), recorded(b)], () => c, () => c],
    ["unreadable", () => NONE, () => UNREADABLE, null],
    ["unreadable after a change", () => [recorded(a)], () => UNREADABLE, () => UNREADABLE],
  ] as const)("%s", async (_n, rows, onFile, named) => {
    await state(rows(), onFile());
    const digest = named === null ? null : sha256(named());
    expect(await on()).toEqual({ digest, stored: onFile() });
  });

  it("the original is the lowest id, whatever the dates", async () => {
    await storeCompanyEin(env, b);
    await env.t.pglite.query(
      `INSERT INTO w2_eins (status, ein_ciphertext, created_at)
       VALUES ('recorded', $1, '2027-01-04'), ('recorded', $2, '2020-01-01')`,
      [a, b],
    );
    expect(await on()).toEqual({ digest: sha256(b), stored: b });
    expect(await by(null)).toBe(a);
  });

  it("nothing is decrypted: with every stored EIN unreadable it still answers", async () => {
    await state([recorded(`enc:v1:${"B".repeat(60)}`)], UNREADABLE);
    expect(await on()).toEqual({ digest: sha256(UNREADABLE), stored: UNREADABLE });
  });

  it("an EIN saved between two statements is seen before or after, never half", async () => {
    await state([], a);
    const mod = await einModule();
    let statements = 1;
    for (let k = 0; k < statements; k += 1) {
      await reset299(env);
      const old = await companyEin(env);
      const run = await beforeStatement(
        env,
        async (n, q) => {
          if (n === k) await changeEin(env, EIN_B, q);
        },
        () =>
          (
            env.t.db as unknown as { transaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> }
          ).transaction((tx) => mod.einOnW2s(tx, 2026)),
      );
      statements = run.statements;
      const now = (await companyEin(env)) as string;
      expect([
        { digest: null, stored: old },
        { digest: sha256(now), stored: now },
      ]).toContainEqual(run.result);
    }
  });
});

describe.each(NOT_ENCRYPTED)("the EIN on file is %s", (_n, value) => {
  it.each([
    ["a recorded original", () => recorded(a)],
    ["a missing original", () => MISSING],
    ["an unknown original", () => UNKNOWN],
  ])("%s: an open year names no digest and says the EIN is unknown", async (_name, original) => {
    await state([original(), recorded(b)], value);
    const got = await on();
    expect(got).toMatchObject({ digest: null, unknown: true });
    expect(JSON.stringify(got)).not.toContain(sha256(value));
  });

  it("no digest leads to it; the stored EINs still answer to theirs", async () => {
    await state([recorded(a), recorded(b)], value);
    await refused(sha256(value));
    expect([await by(null), await by(sha256(b))]).toEqual([a, b]);
  });
});

describe("einByDigest", () => {
  it("null: the original; the EIN on file while nothing was changed; none when there is none", async () => {
    await state([], a);
    expect(await by(null)).toBe(a);
    await storeCompanyEin(env, null);
    expect(await by(null)).toBeNull();
    await state([recorded(a), recorded(b)], b);
    expect(await by(null)).toBe(a);
  });

  it("null with an original that is missing: no EIN, not the one on file", async () => {
    await state([MISSING, recorded(a)], a);
    expect(await by(null)).toBeNull();
  });

  it("null with an original nobody could read: refused", async () => {
    await state([UNKNOWN, recorded(b)], b);
    await refused(null);
  });

  it("a digest: the row with that ciphertext, or the EIN on file; never another one", async () => {
    await state([recorded(a), recorded(b)], c);
    expect([await by(sha256(a)), await by(sha256(b)), await by(sha256(c))]).toEqual([a, b, c]);
    const none = await refused("f".repeat(64));
    // The digest of the same number under another ciphertext is not that EIN either.
    expect(await refused(sha256(seal(EIN_B, env.t.config.encryptionKey)))).toBe(none);
  });
});

describe("einOnW2s, a filed year: the EIN as filed", () => {
  /** One row of the filing's figures as filed. */
  async function filedRow(
    filingId: number,
    o: { revision?: number; digest?: string; status: string; ct?: string; year?: number },
  ): Promise<void> {
    const employeeId = await noLogin(env, "Fil Ed", []);
    const figures = o.digest === undefined ? {} : { einDigest: o.digest };
    const year = o.year ?? 2026;
    await env.t.pglite.query(
      `INSERT INTO w2_filed_figures (filing_id, revision, employee_id, tax_year, hash_version,
         boxes_hash, figures, worksheet_hash, source, ein_status, ein_ciphertext)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $6, $8, $9, $10)`,
      [
        filingId,
        o.revision ?? 1,
        employeeId,
        year,
        year < 2026 ? 1 : 2,
        "a".repeat(64),
        JSON.stringify(figures),
        (o.revision ?? 1) === 1 ? "filed" : "corrected",
        o.status,
        o.ct ?? null,
      ],
    );
  }

  it("recorded: its own ciphertext, with the digest of its figures or none", async () => {
    await state([recorded(a), recorded(b)], c);
    const own = seal(EIN_A, env.t.config.encryptionKey);
    await filedRow(await filingRow(env, 2025, "filed"), {
      status: "recorded",
      ct: own,
      year: 2025,
    });
    await filedRow(await filingRow(env, 2026, "filed"), {
      status: "recorded",
      ct: b,
      digest: sha256(b),
    });
    expect([await on(2025), await on(2026), await on(2027)]).toEqual([
      { digest: null, stored: own },
      { digest: sha256(b), stored: b },
      { digest: sha256(c), stored: c },
    ]);
  });

  it("missing: none, although there is one on file now", async () => {
    await state([], a);
    await filedRow(await filingRow(env, 2026, "filed"), { status: "missing" });
    expect(await on()).toEqual({ digest: null, stored: null });
  });

  it("not recorded: the EIN its digest names, or the original", async () => {
    await state([recorded(a), recorded(b)], c);
    await filedRow(await filingRow(env, 2025, "filed"), { status: "not_recorded", year: 2025 });
    await filedRow(await filingRow(env, 2026, "filed"), {
      status: "not_recorded",
      digest: sha256(b),
    });
    expect([await on(2025), await on(2026)]).toEqual([
      { digest: null, stored: a },
      { digest: sha256(b), stored: b },
    ]);
  });

  it("no figures as filed at all: the original, or the EIN on file while nothing was changed", async () => {
    await filingRow(env, 2026, "filed");
    await state([], a);
    expect(await on()).toEqual({ digest: null, stored: a });
    await state([recorded(a), recorded(b)], b);
    expect(await on()).toEqual({ digest: null, stored: a });
  });

  it("the latest revision decides", async () => {
    await state([recorded(a), recorded(b)], c);
    const id = await filingRow(env, 2026, "filed");
    // Not in revision order, so the row order can't decide.
    await filedRow(id, { revision: 2, status: "recorded", ct: b, digest: sha256(b) });
    await filedRow(id, { revision: 1, status: "recorded", ct: a });
    expect(await on()).toEqual({ digest: sha256(b), stored: b });
  });

  it("only a W-2/W-3 marked filed counts: not one that is ready, not the year's Form 940", async () => {
    await state([recorded(a), recorded(b)], b);
    await filingRow(env, 2026, "ready");
    await env.t.pglite.exec(
      `INSERT INTO tax_filings (form_type, year, quarter, due_date, status, filed_on)
       VALUES ('940', 2026, 0, '2027-02-01', 'filed', '2027-01-04')`,
    );
    expect(await on()).toEqual({ digest: sha256(b), stored: b });
  });
});

it("an unreadable EIN on file does not hide a stored one", async () => {
  await state([recorded(a), recorded(b)], b);
  await corruptEin(env);
  expect([await by(null), await by(sha256(b))]).toEqual([a, b]);
});
