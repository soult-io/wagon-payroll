/**
 * PAY-299 (a corrected EIN corrects the W-2s already given out), PR 1 (the
 * reading side) — payroll-calc-auditor test helpers. Fail-first: written
 * against origin/main 5fa4e21, before the change. Test-only; the implementer
 * may not edit this file. Synthetic data only (EIN prefix 00, never issued).
 *
 * Published method (federal SME, read 2026-12-23): 2026 General Instructions
 * for Forms W-2 and W-3, https://www.irs.gov/instructions/iw2w3 — an error
 * found after the W-2 went to the employee and before Copy A went to SSA: a
 * new W-2 marked CORRECTED for the employee; after filing, Forms W-2c and
 * W-3c. 26 CFR 31.6051-1.
 *
 * Contract (spec PAY-299, "Design in short", "Data model", "Server"):
 *  - Table w2_eins (id, status recorded|missing|unknown, ein_ciphertext,
 *    created_at), append-only. The lowest id is the original EIN.
 *  - A W-2's figures, its hash and its frozen figures carry the top-level key
 *    `einDigest` only while the W-2 shows another EIN than the original:
 *    SHA-256 hex of that EIN's stored ciphertext.
 *  - src/company/w2-ein.ts: einOnW2s(db, year) -> { digest, stored };
 *    einByDigest(db, digest) -> the stored ciphertext, or null for none.
 *
 * PR 1 has no writer. `changeEin` below leaves the rows the spec's changeEin
 * leaves (its steps 1-5), written directly. While w2_eins does not exist it
 * writes company.ein only, so a test fails on what the app does, not on a
 * missing table. Hashes and ciphertexts are the auditor's own (canonicalSha,
 * seal/open); nothing is taken from the code under test.
 */

import { expect, vi } from "vitest";
import { annualTick } from "../src/payroll/scheduler.js";
import type { Env222 } from "./pay-222-harness.js";
import { advanceClock, consoleOf } from "./pay-222-p2-pr1-harness.js";
import { pdf, resetPr2, sha256, w2Row } from "./pay-222-p2-pr2-harness.js";
import {
  type Any,
  expFrozen,
  type Frozen,
  frozenRows,
  furnRows,
  type Ids,
  markedPages,
  pageStrings,
} from "./pay-223-harness.js";
import { filedRows } from "./pay-236-harness.js";
import { open, seal } from "./pay-291-harness.js";
import { canonicalSha, type FxRun } from "./w2-state-oracle.js";

export const EIN_A = "00-0000001";
export const EIN_B = "00-0000002";
export const EIN_C = "00-0000003";
/** Box 15 of the New York / Illinois default: the nine digits. */
export const digits = (ein: string): string => ein.replace("-", "");

// ------------------------------------------------------------------ w2_eins

type Query = (text: string, params?: unknown[]) => Promise<unknown>;

export interface EinRow {
  status: "recorded" | "missing" | "unknown";
  ct: string | null;
}

/** What w2_eins holds (kept here too, so the oracle works before the table exists). */
let rows: EinRow[] = [];
let hasTable = false;
export const einRows = (): readonly EinRow[] => rows;

export async function resetEins(env: Env222): Promise<void> {
  const found = await env.t.pglite.query<{ t: string | null }>(
    "SELECT to_regclass('public.w2_eins')::text AS t",
  );
  hasTable = found.rows[0]?.t != null;
  if (hasTable) await env.t.pglite.exec("TRUNCATE w2_eins RESTART IDENTITY");
  rows = [];
}

/** resetPr2, an empty w2_eins, and EIN_A on file. */
export async function reset299(env: Env222): Promise<void> {
  await resetPr2(env);
  await resetEins(env);
}

const query = (env: Env222): Query => env.t.pglite.query.bind(env.t.pglite) as Query;

async function insertEin(q: Query, row: EinRow): Promise<void> {
  rows.push(row);
  if (!hasTable) return;
  await q("INSERT INTO w2_eins (status, ein_ciphertext) VALUES ($1, $2)", [row.status, row.ct]);
}

/** The rows, written as given. */
export async function storeEinRows(env: Env222, list: readonly EinRow[]): Promise<void> {
  for (const r of list) await insertEin(query(env), r);
}

/** company.ein as stored. */
export async function companyEin(env: Env222): Promise<string | null> {
  const r = await env.t.pglite.query<{ ein: string | null }>("SELECT ein FROM company");
  return r.rows[0]?.ein ?? null;
}
export async function storeCompanyEin(env: Env222, ct: string | null, q = query(env)) {
  await q("UPDATE company SET ein = $1", [ct]);
}

const isEin = (plain: string | null) => /^\d{2}-?\d{7}$/.test(plain ?? "");
/** The digits a stored value shows; null when it can't be read (or there is none). */
function read(ct: string | null, key: string): string | null {
  const plain = ct?.startsWith("enc:v1:") ? open(ct, key) : ct;
  return isEin(plain) ? digits(plain as string) : null;
}

/** Step 2: the EIN on file becomes the original. */
function originalRow(old: string | null, key: string): EinRow {
  if (old === null) return { status: "missing", ct: null };
  const plain = read(old, key);
  if (plain === null) return { status: "unknown", ct: null };
  const ct = old.startsWith("enc:v1:") ? old : seal(`${plain.slice(0, 2)}-${plain.slice(2)}`, key);
  return { status: "recorded", ct };
}

/**
 * Leave the database as the spec's changeEin leaves it when `typed` is saved.
 * Returns the ciphertext now on file. `q` runs inside a hooked transaction.
 */
export async function changeEin(env: Env222, typed: string, q = query(env)): Promise<string> {
  const key = env.t.config.encryptionKey;
  const got = (await q("SELECT ein FROM company")) as { rows: { ein: string | null }[] };
  const old = got.rows[0]?.ein ?? null;
  if (old !== null && read(old, key) === digits(typed)) return old;
  if (rows.length === 0) {
    if (old === null) {
      const given = (await q("SELECT 1 AS x FROM w2_furnishings LIMIT 1")) as { rows: unknown[] };
      if (given.rows.length === 0) {
        const only = seal(typed, key);
        await storeCompanyEin(env, only, q);
        return only;
      }
    }
    await insertEin(q, originalRow(old, key));
  } else if (old !== null && read(old, key) !== null && !rows.some((r) => r.ct === old)) {
    await insertEin(q, { status: "recorded", ct: old });
  }
  const known = rows.find((r) => read(r.ct, key) === digits(typed))?.ct;
  const ct = known ?? seal(typed, key);
  if (known === undefined) await insertEin(q, { status: "recorded", ct });
  await storeCompanyEin(env, ct, q);
  return ct;
}

/**
 * EINs on file that are not in the encrypted format (Product Lead ruling 5).
 * The nine digits of the first two could be found by trying them all against
 * a digest. The app reads the first one as if it were decrypted.
 */
export const NOT_ENCRYPTED = [
  ["plain text", EIN_B],
  ["plain digits", digits(EIN_B)],
  ["the prefix and plain text", `enc:v1:${EIN_B}`],
  ["the prefix and a short rest", `enc:v1:${"A".repeat(49)}`],
  ["the prefix alone", "enc:v1:"],
] as const;

// ------------------------------------------------------------------ oracle

export type Frozen299 = Frozen & { einDigest?: string };

/** The figures with the EIN's digest; no key at all for the original EIN. */
export function withEin(f: Frozen, ct: string | null): Frozen299 {
  return ct === null ? f : { ...f, einDigest: sha256(ct) };
}

/** v1 = boxes 1-6; v2 + formCount and the state lines; `einDigest` only when present. */
export function hashOf(employeeId: number, taxYear: number, f: Frozen299): string {
  const boxes = {
    employeeId,
    taxYear,
    box1: f.box1Cents,
    box2: f.box2Cents,
    box3: f.box3Cents,
    box4: f.box4Cents,
    box5: f.box5Cents,
    box6: f.box6Cents,
    ...(f.einDigest === undefined ? {} : { einDigest: f.einDigest }),
  };
  if (taxYear < 2026) return canonicalSha({ v: 1, ...boxes });
  return canonicalSha({
    v: 2,
    ...boxes,
    formCount: f.formCount,
    stateLines: f.stateLines.map((l) => ({
      state: l.state,
      form: l.form,
      row: l.row,
      box16: l.box16Cents,
      box17: l.box17Cents,
      stateIdSource: l.stateIdSource,
      stateIdDigest: l.stateIdDigest,
    })),
    localLines: [],
  });
}

/** The hash of `runs` on a W-2 that shows the EIN stored as `ct` (null = the original). */
export const einHash = (
  employeeId: number,
  runs: readonly FxRun[],
  ct: string | null,
  o: { year?: number; ids?: Ids } = {},
): string => {
  const year = o.year ?? 2026;
  return hashOf(employeeId, year, withEin(expFrozen(runs, year, o.ids ?? {}), ct));
};

// ------------------------------------------------------------------ what a PDF shows

export interface Shown {
  /** Every EIN in box b (W-3: box e), over all pages, without repeats. */
  ein: string[];
  /** Every New York / Illinois default in box 15, without repeats. */
  box15: string[];
  /** CORRECTED on the employee copies. */
  corrected: boolean;
}

export async function shown(bytes: Uint8Array): Promise<Shown> {
  const all = [...new Set((await pageStrings(bytes)).flat())];
  return {
    ein: all.filter((s) => /^00-\d{7}$/.test(s)),
    box15: all.filter((s) => /^00\d{7}$/.test(s)),
    corrected: (await markedPages(bytes)).length > 0,
  };
}

/** What a PDF with one EIN shows; `box15` for a W-2 with a line on the default. */
export const showing = (ein: string | null, o: { box15?: boolean; corrected?: boolean } = {}) => ({
  ein: ein === null ? [] : [ein],
  box15: ein !== null && o.box15 ? [digits(ein)] : [],
  corrected: o.corrected ?? false,
});

/** GET a PDF (200) and read it. */
export async function shownAt(
  env: Env222,
  url: string,
  headers: Record<string, string> = env.admin,
): Promise<Shown> {
  const res = await pdf(env, url, headers);
  expect(res.statusCode, `${url} ${res.body.slice(0, 120)}`).toBe(200);
  return shown(res.rawPayload);
}

export const versionD = (id: number, n: number, year = 2026) =>
  `/api/admin/annual-forms/w2/${id}/pdf?year=${year}&version=${n}`;
export const myW2 = (n?: number, year = 2026) =>
  `/api/my/w2/${year}/pdf${n === undefined ? "" : `?version=${n}`}`;

// ------------------------------------------------------------------ steps

/** The scheduler's daily step, on the next day; no part of it may fail. */
export async function daily(env: Env222): Promise<void> {
  if (vi.isFakeTimers()) advanceClock();
  const lines = await consoleOf(() => annualTick(env.deps));
  expect(lines.filter((l) => /fail(ed|ure)?\b(?!"?:\s*0)/i.test(l))).toEqual([]);
}

export async function givePaper(env: Env222, id: number, year = 2026): Promise<void> {
  const res = await env.t.app.inject({
    method: "POST",
    url: `/api/admin/annual-forms/w2/${id}/furnished-on-paper?year=${year}`,
    headers: env.admin,
  });
  expect(res.statusCode, res.body).toBe(200);
}

/** [method, corrected, hash] of every copy given, in order. */
export const copies = async (env: Env222, id: number, year = 2026) =>
  (await furnRows(env as never, id, year)).map((r) => [r.method, r.corrected, r.boxes_hash]);

export async function owed(env: Env222, id: number, year = 2026): Promise<boolean> {
  return (await w2Row(env, id, year)).correctionToFurnish;
}

/** The frozen figures of the newest copy given. */
export async function newestFrozen(env: Env222, id: number, year = 2026): Promise<Frozen299> {
  const last = (await furnRows(env as never, id, year)).at(-1);
  const row = (await frozenRows(env as never, id)).find(
    (f) => f.tax_year === year && f.boxes_hash === last?.boxes_hash,
  );
  if (!row) throw new Error("the newest copy has no frozen figures");
  return row.figures as Frozen299;
}

/** [einDigest, hash agrees with the figures] of the filing's rows, by revision. */
export async function filedDigests(env: Env222, filingId: number) {
  return (await filedRows(env as never, filingId)).map((r) => {
    const f = r.figures as Frozen299;
    return [r.revision, f.einDigest, r.boxes_hash === hashOf(r.employee_id, r.tax_year, f)];
  });
}

// ------------------------------------------------------------------ module under test

export interface EinModule {
  einOnW2s(db: unknown, year: number): Promise<{ digest: string | null; stored: string | null }>;
  einByDigest(db: unknown, digest: string | null): Promise<string | null>;
}
/** By a computed URL: a missing module fails the test, not the collection. */
export async function einModule(): Promise<EinModule> {
  const url = new URL("../src/company/w2-ein.ts", import.meta.url).pathname;
  return (await import(/* @vite-ignore */ url)) as Record<string, Any> as unknown as EinModule;
}

// ------------------------------------------------------------------ a change between two statements

/**
 * Run `fn` with `at(n, q)` called before statement n (from 0) of every
 * transaction it opens. What the callback writes is seen by every later
 * statement, as READ COMMITTED shows a save that commits at that moment.
 * Returns how many statements ran.
 */
export async function beforeStatement<T>(
  env: Env222,
  at: (n: number, q: Query) => Promise<void>,
  fn: () => Promise<T>,
): Promise<{ result: T; statements: number }> {
  type Client = { query: Query };
  const pg = env.t.pglite as unknown as {
    transaction: (cb: (c: Client) => Promise<unknown>) => Promise<unknown>;
  };
  const orig = pg.transaction;
  let n = 0;
  const hooked = (client: Client) =>
    new Proxy(client, {
      get(target, prop) {
        const v = Reflect.get(target, prop) as unknown;
        if (typeof v !== "function") return v;
        const bound = (v as (...a: unknown[]) => Promise<unknown>).bind(target);
        if (prop !== "query") return bound;
        return async (...args: unknown[]) => {
          await at(n, bound as Query);
          n += 1;
          return bound(...args);
        };
      },
    });
  pg.transaction = (cb) => orig.call(pg, (client) => cb(hooked(client)));
  try {
    return { result: await fn(), statements: n };
  } finally {
    pg.transaction = orig;
  }
}
