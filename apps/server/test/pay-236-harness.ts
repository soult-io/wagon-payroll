/**
 * PAY-236 (freeze each employee's W-2 figures when the W-2/W-3 is marked
 * filed) — payroll-calc-auditor test harness. Fail-first: written against
 * origin/main 96caaf0 (v1.34.0) before the feature exists. The implementer
 * may not edit this file. Synthetic data only (fixtures of PAY-208/217/223).
 *
 * Published method, read 2026-12-19:
 *  - Tax year 2026, IRS General Instructions for Forms W-2 and W-3 (2026),
 *    https://www.irs.gov/instructions/iw2w3 — box 3: "The total of boxes 3
 *    and 7 cannot exceed $184,500 (2026 maximum social security wage
 *    base)"; box 4: "For 2026, the amount should not exceed $11,439
 *    ($184,500 × 6.2%)"; box 5: "there is no wage base limit for Medicare
 *    tax"; box 6: "including any Additional Medicare Tax"; more than two
 *    states: "prepare a second Form W-2"; W-3: "Be sure that the amounts on
 *    Form W-3 are the total amounts from Forms W-2", box 15 "X" for more
 *    than one state.
 *  - Tax year 2025, the same instructions (2025),
 *    https://www.irs.gov/pub/irs-prior/iw2w3--2025.pdf — box 3 "cannot
 *    exceed $176,100 (2025 maximum social security wage base)"; box 4
 *    "should not exceed $10,918.20 ($176,100 × 6.2%)".
 *  - Rates (both years): 6.2% and 1.45%, plus 0.9% on wages "paid in excess
 *    of $200,000 in a calendar year", https://www.irs.gov/taxtopics/tc751.
 *  - Wages belong to the year they are PAID (pay date), not earned.
 *
 * The oracle imports nothing from src/ and nothing from @payroll/engine:
 * integer cents only, and its own canonical SHA-256 (w2-state-oracle.ts).
 */

import { and, eq } from "drizzle-orm";
import { companyStateIds, employees, taxConfig, taxFilings } from "@payroll/db";
import { encryptAddress } from "../src/crypto/address-encryption.js";
import { encryptField } from "../src/crypto/field-encryption.js";
import {
  ADDRESS,
  type Any,
  call,
  type Emp,
  type Env,
  expBox15,
  expFrozen,
  type Frozen,
  type Ids,
  insertRunWithEntries,
  makeEmp,
  rehash,
  runIdOf,
  sha256,
} from "./pay-223-harness.js";
import { voidRun } from "./w2-state-harness.js";
import { canonicalSha, expW3, type FxRun, money, rateOf } from "./w2-state-oracle.js";

// ------------------------------------------------------------------ oracle

/** Social Security wage base per tax year, in cents (sources above). */
export const SS_BASE: Record<number, number> = { 2025: 17_610_000, 2026: 18_450_000 };
/** Additional Medicare Tax withholding threshold (tc751), cents. */
const ADDL_THRESHOLD = 20_000_000;

/** One fixture run with the exact entry amounts (cents) it stores. */
export interface PaidRun extends FxRun {
  entries: Record<string, number>;
}

const yearOf = (r: FxRun): number => Number(r.payDate.slice(0, 4));

/**
 * The entries of `runs`, in order: Social Security 6.2% up to the pay year's
 * wage base, Medicare 1.45%, plus 0.9% above $200,000, half-up per run.
 */
export function paid(runs: readonly FxRun[]): PaidRun[] {
  const cum = new Map<number, number>();
  return runs.map((r) => {
    const year = yearOf(r);
    const before = cum.get(year) ?? 0;
    const after = before + r.grossCents;
    cum.set(year, after);
    const base = SS_BASE[year] ?? Number.MAX_SAFE_INTEGER;
    const ssWages = Math.max(0, Math.min(after, base) - Math.min(before, base));
    const over = Math.max(0, after - ADDL_THRESHOLD) - Math.max(0, before - ADDL_THRESHOLD);
    const entries: Record<string, number> = {
      gross_pay: r.grossCents,
      federal_withholding: r.fitCents,
      social_security: rateOf(ssWages, 6_200),
      medicare: rateOf(r.grossCents, 1_450) + rateOf(over, 900),
    };
    if (r.swhCents !== undefined) entries.state_withholding = r.swhCents;
    return { ...r, entries };
  });
}

/** The W-2 the auditor expects for the runs PAID in `year` (v1 before 2026, v2 from 2026). */
export function expFigures(
  runs: readonly PaidRun[],
  year: number,
  ids: Ids = {},
  base: number = SS_BASE[year]!,
): Frozen {
  const sum = (k: string) =>
    runs.filter((r) => yearOf(r) === year).reduce((s, r) => s + (r.entries[k] ?? 0), 0);
  const gross = sum("gross_pay");
  return {
    ...expFrozen(runs, year, ids), // formCount, state lines and localLines
    box1Cents: gross,
    box2Cents: sum("federal_withholding"),
    box3Cents: Math.min(gross, base),
    box4Cents: sum("social_security"),
    box5Cents: gross,
    box6Cents: sum("medicare"),
  };
}

const BOXES = [
  ["box1Cents", "box1Wages"],
  ["box2Cents", "box2FederalWithheld"],
  ["box3Cents", "box3SsWages"],
  ["box4Cents", "box4SsTax"],
  ["box5Cents", "box5MedicareWages"],
  ["box6Cents", "box6MedicareTax"],
] as const;

/** The six W-3 box strings of the given W-2s (integer sums). */
export function boxTotals(figs: readonly Frozen[]): Record<string, string> {
  return Object.fromEntries(BOXES.map(([c, s]) => [s, money(figs.reduce((t, f) => t + f[c], 0))]));
}

/** The W-3 worksheet the auditor expects (v1 years carry no state section). */
export function expWorksheet(
  emps: readonly { runs: readonly PaidRun[] }[],
  year: number,
  base: number = SS_BASE[year]!,
): Record<string, unknown> {
  const boxes = boxTotals(emps.map((e) => expFigures(e.runs, year, {}, base)));
  if (year < 2026) return { form: "w2_w3", year, employeeCount: emps.length, ...boxes };
  return {
    ...expW3(
      year,
      emps.map((e) => ({ runs: [...e.runs] })),
    ),
    ...boxes,
  };
}

export const sha = canonicalSha;

// ------------------------------------------------------------------ w2_filed_figures

export interface FiledRow {
  filing_id: number;
  revision: number;
  employee_id: number;
  tax_year: number;
  hash_version: number;
  boxes_hash: string;
  figures: Frozen;
  box15_ciphertexts: Record<string, string> | null;
  worksheet_hash: string;
  source: string;
}

/** Every filed row (of one filing, or all). Throws before 0032: no such table. */
export async function filedRows(env: Env, filingId?: number): Promise<FiledRow[]> {
  const r = await env.t.pglite.query<FiledRow>(
    `SELECT filing_id, revision, employee_id, tax_year, hash_version, boxes_hash, figures,
            box15_ciphertexts, worksheet_hash, source
       FROM w2_filed_figures ${filingId === undefined ? "" : "WHERE filing_id = $1"}
      ORDER BY filing_id, revision, employee_id`,
    filingId === undefined ? [] : [filingId],
  );
  return r.rows;
}

/** Every column of every row (id and created_at included), for "nothing changed" checks. */
export async function filedText(env: Env, where = "true"): Promise<string> {
  const r = await env.t.pglite.query<{ j: unknown }>(
    `SELECT row_to_json(f) AS j FROM w2_filed_figures f WHERE ${where} ORDER BY id`,
  );
  return JSON.stringify(r.rows.map((x) => x.j));
}

export interface FxEmp extends Emp {
  runs: PaidRun[];
}

/** The rows of one revision the auditor expects, in employee id order. */
export function expRows(
  emps: readonly FxEmp[],
  o: {
    filingId: number;
    year: number;
    revision?: number;
    source?: string;
    ids?: Ids;
    base?: number;
    worksheetHash?: string;
  },
): FiledRow[] {
  const ids = o.ids ?? {};
  const base = o.base ?? SS_BASE[o.year]!;
  const version = o.year >= 2026 ? 2 : 1;
  return [...emps]
    .sort((a, b) => a.id - b.id)
    .map((e) => {
      const figures = expFigures(e.runs, o.year, ids, base);
      return {
        filing_id: o.filingId,
        revision: o.revision ?? 1,
        employee_id: e.id,
        tax_year: o.year,
        hash_version: version,
        boxes_hash: rehash(e.id, o.year, version, figures),
        figures,
        box15_ciphertexts: version === 1 ? null : expBox15(figures, ids),
        worksheet_hash: o.worksheetHash ?? sha(expWorksheet(emps, o.year, base)),
        source: o.source ?? "filed",
      };
    });
}

// ------------------------------------------------------------------ fixtures

/** A W-2 employee (SSN and address synthetic) with `runs` and their exact entries. */
export async function addEmp(env: Env, label: string, runs: readonly FxRun[]): Promise<FxEmp> {
  const e = await makeEmp(env, { label, login: false, consent: null, years: [] });
  await env.t.db
    .update(employees)
    .set({ address: encryptAddress({ ...ADDRESS }, env.t.config.encryptionKey) as never })
    .where(eq(employees.id, e.id));
  const withEntries = paid(runs);
  for (const r of withEntries) await insertRunWithEntries(env, e.id, r, r.entries);
  return { ...e, runs: withEntries };
}

/** One more issued run, with entries given as if it were the employee's only run. */
export async function addRun(env: Env, e: FxEmp, run: FxRun): Promise<void> {
  const r = paid([run])[0]!;
  await insertRunWithEntries(env, e.id, r, r.entries);
  e.runs = [...e.runs, r];
}

/** Void the employee's run paid on `payDate` (in the database and in the oracle's list). */
export async function voidPaid(env: Env, e: FxEmp, payDate: string): Promise<void> {
  await voidRun(env as never, await runIdOf(env, e.id, payDate));
  e.runs = e.runs.filter((r) => r.payDate !== payDate);
}

export async function toContractor(env: Env, e: FxEmp): Promise<void> {
  await env.t.db.update(employees).set({ employmentType: "1099" }).where(eq(employees.id, e.id));
}

export async function setSsBase(env: Env, year: number, cents: number): Promise<void> {
  await env.t.db
    .update(taxConfig)
    .set({ socialSecurityWageCap: money(cents) })
    .where(and(eq(taxConfig.jurisdiction, "federal"), eq(taxConfig.taxYear, year)));
}

/** An entered box 15 ID from 2026; returns the stored ciphertext. */
export async function enterId(env: Env, stateCode: string, plain: string): Promise<string> {
  const ct = encryptField(plain, env.t.config.encryptionKey);
  await env.t.db.insert(companyStateIds).values({
    companyId: env.companyId,
    stateCode,
    fromTaxYear: 2026,
    stateId: ct,
    createdBy: "test",
  });
  return ct;
}

export async function storeCt(env: Env, stateCode: string, ct: string): Promise<void> {
  await env.t.db
    .update(companyStateIds)
    .set({ stateId: ct })
    .where(eq(companyStateIds.stateCode, stateCode));
}

/** Drop every run, filing (CASCADE: and filed figures), furnishing and state ID. */
export async function reset(env: Env): Promise<void> {
  await env.t.pglite.exec(
    `TRUNCATE tax_filings, payroll_entries, payroll_runs, w2_furnishings, w2_furnished_figures,
              company_state_ids RESTART IDENTITY CASCADE;
     DELETE FROM audit_events WHERE entity = 'tax_filing'`,
  );
  for (const [year, base] of Object.entries(SS_BASE)) await setSsBase(env, Number(year), base);
}

// ------------------------------------------------------------------ filings

export async function filingRow(env: Env, id: number) {
  const rows = await env.t.db.select().from(taxFilings).where(eq(taxFilings.id, id));
  if (!rows[0]) throw new Error(`no filing ${id}`);
  return rows[0];
}

export async function insertFiling(
  env: Env,
  o: {
    year: number;
    formType?: string;
    quarter?: number;
    status?: string;
    worksheet?: unknown;
    hash?: string | null;
  },
): Promise<number> {
  const rows = await env.t.db
    .insert(taxFilings)
    .values({
      formType: o.formType ?? "w2_w3",
      year: o.year,
      quarter: o.quarter ?? 0,
      dueDate: `${o.year + 1}-02-01`,
      status: o.status ?? "ready",
      worksheet: o.worksheet ?? null,
      worksheetHash: o.hash ?? null,
      ...(o.status === "filed" ? { filedOn: `${o.year + 1}-01-20`, filingMethod: "mail" } : {}),
    } as never)
    .returning({ id: taxFilings.id });
  return rows[0]!.id;
}

/** A W-2/W-3 as v1.34.0 left it: filed, worksheet and hash stored, no figures. */
export async function insertLegacyFiled(
  env: Env,
  emps: readonly FxEmp[],
  year: number,
): Promise<{ id: number; worksheet: Record<string, unknown>; hash: string }> {
  const worksheet = expWorksheet(emps, year);
  const hash = sha(worksheet);
  return {
    id: await insertFiling(env, { year, status: "filed", worksheet, hash }),
    worksheet,
    hash,
  };
}

/** The detail page: refreshes the unfiled worksheet; returns the hash the admin sees. */
export async function openFiling(env: Env, id: number): Promise<string> {
  const res = await call(env, "GET", `/api/admin/tax-filings/${id}`, env.admin);
  if (res.statusCode !== 200) throw new Error(`detail ${res.statusCode}: ${res.body}`);
  return (res.json() as { filing: { worksheetHash: string } }).filing.worksheetHash;
}

export async function postFiled(env: Env, id: number, hash: string | undefined) {
  return call(env, "POST", `/api/admin/tax-filings/${id}/file`, env.admin, {
    filedOn: "2027-01-20",
    filingMethod: "mail",
    filingReference: "SYNTH-236",
    ...(hash === undefined ? {} : { expectedWorksheetHash: hash }),
  });
}

/** Insert the year's w2_w3 row, open it and mark it filed; throws unless 200. */
export async function fileYear(env: Env, year: number): Promise<number> {
  const id = await insertFiling(env, { year });
  const res = await postFiled(env, id, await openFiling(env, id));
  if (res.statusCode !== 200) throw new Error(`file ${year} ${res.statusCode}: ${res.body}`);
  return id;
}

export async function previewHash(env: Env, id: number): Promise<string> {
  const res = await call(env, "GET", `/api/admin/tax-filings/${id}/recompute`, env.admin);
  if (res.statusCode !== 200) throw new Error(`preview ${res.statusCode}: ${res.body}`);
  return (res.json() as { afterHash: string }).afterHash;
}

export async function commitRecompute(env: Env, id: number, expectedWorksheetHash: string) {
  return call(env, "POST", `/api/admin/tax-filings/${id}/recompute`, env.admin, {
    reason: "synthetic correction",
    expectedWorksheetHash,
  });
}

/** Preview then commit; throws unless 200. Returns the stored hash. */
export async function recompute(env: Env, id: number): Promise<string> {
  const hash = await previewHash(env, id);
  const res = await commitRecompute(env, id, hash);
  if (res.statusCode !== 200) throw new Error(`recompute ${res.statusCode}: ${res.body}`);
  return hash;
}

export async function auditCount(env: Env, action: string, id: number): Promise<number> {
  const r = await env.t.pglite.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM audit_events WHERE action = $1 AND entity_id = $2",
    [action, String(id)],
  );
  return r.rows[0]!.n;
}

export function errorCode(res: { body: string }): string | undefined {
  try {
    return (JSON.parse(res.body) as { error?: string }).error;
  } catch {
    return undefined;
  }
}

/**
 * The stored filing and the figures on file (highest revision) agree: the
 * six box sums, each row's hash, each entered ID's ciphertext digest, and
 * the worksheet hash. Integer cents; nothing from src/.
 */
export async function onFileAgrees(env: Env, id: number): Promise<boolean> {
  const filing = await filingRow(env, id);
  const all = await filedRows(env, id);
  const top = Math.max(...all.map((r) => r.revision));
  const rows = all.filter((r) => r.revision === top);
  const ws = filing.worksheet as Record<string, unknown>;
  const totals = boxTotals(rows.map((r) => r.figures));
  return (
    rows.length === ws.employeeCount &&
    Object.entries(totals).every(([k, v]) => ws[k] === v) &&
    rows.every(
      (r) =>
        r.worksheet_hash === filing.worksheetHash &&
        r.boxes_hash === rehash(r.employee_id, r.tax_year, r.hash_version, r.figures) &&
        JSON.stringify(r.box15_ciphertexts) === JSON.stringify(expBox15(r.figures, digestIds(r))),
    )
  );
}

/** The row's own ciphertexts, kept only where they hash to the figures' digest. */
function digestIds(r: FiledRow): Ids {
  const out: Ids = {};
  for (const l of r.figures.stateLines) {
    const ct = r.box15_ciphertexts?.[l.state];
    if (ct !== undefined && sha256(ct) === l.stateIdDigest)
      out[l.state] = { source: "entered", ct };
    else if (l.stateIdSource === "entered") out[l.state] = { source: "entered", ct: "mismatch" };
  }
  return out;
}

// ------------------------------------------------------------------ faults and interleaving

/** Raise on a chosen write; returns the function that removes the fault. */
export async function failOn(
  env: Env,
  table: string,
  event: "INSERT" | "UPDATE",
  when: string,
): Promise<() => Promise<void>> {
  await env.t.pglite.exec(`
    CREATE OR REPLACE FUNCTION pay236_fail() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'pay236 synthetic failure'; END $$;
    CREATE TRIGGER pay236_fail BEFORE ${event} ON ${table}
      FOR EACH ROW WHEN (${when}) EXECUTE FUNCTION pay236_fail();`);
  return async () => {
    await env.t.pglite.exec(`DROP TRIGGER pay236_fail ON ${table}`);
  };
}

type Query = (text: string, params?: unknown[], opts?: unknown) => Promise<unknown>;
export interface HookCall {
  text: string;
  /** 1-based position after the statement that takes FILING_CLOSE_LOCK (0 = that statement). */
  n: number;
  run: Query;
}

/** `client` with `hook` called before each statement from FILING_CLOSE_LOCK on. */
function hooked(client: { query: Query }, hook: (c: HookCall) => Promise<void>) {
  let n = -1;
  const run: Query = (text, params, opts) => client.query(text, params, opts);
  const query: Query = async (text, params, opts) => {
    if (n >= 0) n += 1;
    else if (text.includes("w2_w3_filing_state_ids")) n = 0;
    if (n >= 0) await hook({ text, n, run });
    return run(text, params, opts);
  };
  return new Proxy(client, {
    get(target, prop) {
      if (prop === "query") return query;
      const v = Reflect.get(target, prop) as unknown;
      return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
    },
  });
}

/**
 * Run `fn` with `hook` called before each statement of every transaction
 * that takes FILING_CLOSE_LOCK, from the lock on. A write made by the hook is
 * seen by every later statement — what READ COMMITTED shows after another
 * session commits at that moment (PGlite has one connection, so a second
 * session cannot interleave).
 */
export async function withTxHook<T>(
  env: Env,
  hook: (c: HookCall) => Promise<void>,
  fn: () => Promise<T>,
): Promise<T> {
  const pg = env.t.pglite as unknown as {
    transaction: (cb: (client: { query: Query }) => Promise<unknown>) => Promise<unknown>;
  };
  const orig = pg.transaction;
  pg.transaction = (cb) => orig.call(pg, (client) => cb(hooked(client, hook)));
  try {
    return await fn();
  } finally {
    pg.transaction = orig;
  }
}

/** The statements of `fn` from FILING_CLOSE_LOCK on (index 0 = the lock). */
export async function statementsOf(env: Env, fn: () => Promise<unknown>): Promise<string[]> {
  const out: string[] = [];
  await withTxHook(env, async (c) => void out.push(c.text), fn);
  return out;
}

// ------------------------------------------------------------------ module under test

/**
 * src/filings/w2-filed.ts, by a computed URL: a literal specifier would fail
 * the whole test file at transform time while the module does not exist.
 */
export async function filedModule(): Promise<Record<string, Any>> {
  const url = new URL("../src/filings/w2-filed.ts", import.meta.url).pathname;
  return (await import(/* @vite-ignore */ url)) as Record<string, Any>;
}
