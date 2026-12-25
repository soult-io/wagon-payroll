/**
 * PAY-291 (keep each employee's SSN and legal name, and the company EIN, as
 * filed when the W-2/W-3 is marked filed) — payroll-calc-auditor test
 * harness. Fail-first: written against origin/main 1defec1 (PAY-236 merged)
 * before the feature exists. The implementer may not edit this file.
 *
 * Synthetic data only: SSNs from the 900 area and EINs with prefix 00, which
 * are never issued.
 *
 * Why the values as filed matter: a Form W-2c reports the "previously
 * reported" name and SSN as they were on the W-2 filed with SSA (IRS General
 * Instructions for Forms W-2c and W-3c, boxes g-i).
 *
 * Clock: Date is faked (pay-208 boot). The database now() is NOT, so a
 * trigger pins a defaulted audit_events.created_at to the faked clock; a
 * created_at the application sets itself is kept. Every scenario runs between
 * 2027-01-18 and 2027-01-23, inside one 7-day session (moveClock).
 *
 * Company time zone: America/Chicago (UTC-6 in January), so the last minute
 * of January 20 is already January 21 in UTC. The change-date file repeats
 * the edge in Europe/Madrid (UTC+1), where the error has the other sign.
 *
 * Sealing and opening "enc:v1:" values is the auditor's own AES-256-GCM
 * (layout iv 12 | tag 16 | ciphertext); src/crypto is not imported.
 */

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { employees } from "@payroll/db";
import { encryptAddress } from "../src/crypto/address-encryption.js";
import {
  ADDRESS,
  boot223,
  type Env,
  insertRunWithEntries,
  makeEmp,
  moveTo,
} from "./pay-223-harness.js";
import {
  errorCode,
  filedRows,
  filingRow,
  type FxEmp,
  insertFiling,
  openFiling,
  paid,
  reset,
} from "./pay-236-harness.js";
import type { FxRun } from "./w2-state-oracle.js";

// ------------------------------------------------------------------ synthetic identities

export const SSN_A = "900-00-0017";
export const SSN_B = "900000028";
export const SSN_NEW = "900000039";
export const EIN = "00-0000001";
export const EIN_NEW = "00-0000002";

/** The filing date every scenario uses, and moments around it (America/Chicago). */
export const FILED_ON = "2027-01-20";
export const AT = {
  submit: "2027-01-18T17:00:00Z",
  dayBefore: "2027-01-19T18:00:00Z",
  sameDay: "2027-01-20T18:00:00Z",
  /** 23:59:30 on January 20 in Chicago; January 21 in UTC. */
  lastMinute: "2027-01-21T05:59:30Z",
  /** 00:00:30 on January 21 in Chicago. */
  firstMinute: "2027-01-21T06:00:30Z",
  dayAfter: "2027-01-21T18:00:00Z",
  record: "2027-01-22T18:00:00Z",
} as const;

// ------------------------------------------------------------------ the auditor's own sealing

const PREFIX = "enc:v1:";
const keyOf = (key: string): Buffer => createHash("sha256").update(key, "utf8").digest();

export function seal(plain: string, key: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", keyOf(key), iv);
  const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return PREFIX + Buffer.concat([iv, c.getAuthTag(), ct]).toString("base64url");
}

/** The plaintext, or a fixed word when `value` is not a readable ciphertext. */
export function open(value: string | null, key: string): string | null {
  if (value === null) return null;
  if (!value.startsWith(PREFIX)) return "NOT ENCRYPTED";
  const raw = Buffer.from(value.slice(PREFIX.length), "base64url");
  const d = createDecipheriv("aes-256-gcm", keyOf(key), raw.subarray(0, 12));
  d.setAuthTag(raw.subarray(12, 28));
  try {
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8");
  } catch {
    return "UNREADABLE";
  }
}

export const sealed = (env: Env, plain: string): string => seal(plain, env.t.config.encryptionKey);

// ------------------------------------------------------------------ boot and fixtures

/** boot223 (Chicago, faked clock) + created_at of audit_events and w2_eins (PAY-299) pinned to it. */
export async function boot291(
  now: string,
  o: { config?: Record<string, unknown>; logs?: string[] } = {},
): Promise<Env> {
  const env = await boot223(now, o);
  await env.t.pglite.exec(`
    CREATE FUNCTION pay291_audit_at() RETURNS trigger AS $$
    BEGIN
      IF NEW.created_at = now() THEN
        NEW.created_at := (SELECT c.now FROM pay217_clock c LIMIT 1);
      END IF;
      RETURN NEW;
    END $$ LANGUAGE plpgsql;
    CREATE TRIGGER pay291_audit_at BEFORE INSERT ON audit_events
      FOR EACH ROW EXECUTE FUNCTION pay291_audit_at();
    CREATE TRIGGER pay291_audit_at BEFORE INSERT ON w2_eins
      FOR EACH ROW EXECUTE FUNCTION pay291_audit_at();
  `);
  return env;
}

/**
 * Move the faked clock, and keep every session active: the app ends a session
 * after 12 idle hours, and these scenarios jump whole days both ways.
 */
export async function moveClock(env: Env, iso: string): Promise<void> {
  await moveTo(env, iso);
  await env.t.pglite.query('UPDATE session SET "updatedAt" = $1', [iso]);
}

/** Clean slate: no filing, run, change event or request; the original EIN. */
export async function reset291(env: Env): Promise<void> {
  await reset(env);
  await env.t.pglite.exec(
    "DELETE FROM audit_events; TRUNCATE change_requests CASCADE; TRUNCATE w2_eins RESTART IDENTITY",
  );
  await storeEin(env, sealed(env, EIN));
}

/** Store employees.tax_id exactly as given (a state no current write path produces). */
export async function storeSsn(env: Env, e: { id: number }, value: string | null): Promise<void> {
  await env.t.pglite.query("UPDATE employees SET tax_id = $1 WHERE id = $2", [value, e.id]);
}

export async function storeName(env: Env, e: { id: number }, value: string): Promise<void> {
  await env.t.pglite.query("UPDATE employees SET legal_name = $1 WHERE id = $2", [value, e.id]);
}

/** Store company.ein exactly as given. */
export async function storeEin(env: Env, value: string | null): Promise<void> {
  await env.t.pglite.query("UPDATE company SET ein = $1", [value]);
}

export interface Held {
  ssn: string | null;
  name: string;
  ein: string | null;
}

/** What employees and company hold right now, as stored. */
export async function held(env: Env, e: { id: number }): Promise<Held> {
  const r = await env.t.pglite.query<Held>(
    `SELECT e.tax_id AS ssn, e.legal_name AS name, c.ein FROM employees e, company c
      WHERE e.id = $1`,
    [e.id],
  );
  return r.rows[0]!;
}

/** Issue `runs` (exact entries) to `e`; the oracle's list then holds these runs only. */
export async function giveRuns(env: Env, e: FxEmp, runs: readonly FxRun[]): Promise<void> {
  e.runs = paid(runs);
  for (const r of e.runs) await insertRunWithEntries(env, e.id, r, r.entries);
}

/** A W-2 employee with an encrypted SSN and `name` held exactly as given. */
export async function staff(
  env: Env,
  o: { label: string; ssn: string; name?: string; runs?: readonly FxRun[]; login?: boolean },
): Promise<FxEmp> {
  const e = await makeEmp(env, {
    label: o.label,
    login: o.login ?? false,
    consent: null,
    years: [],
  });
  await env.t.db
    .update(employees)
    .set({ address: encryptAddress({ ...ADDRESS }, env.t.config.encryptionKey) as never })
    .where(eq(employees.id, e.id));
  await storeSsn(env, e, sealed(env, o.ssn));
  if (o.name !== undefined) await storeName(env, e, o.name);
  const out: FxEmp = { ...e, runs: [] };
  await giveRuns(env, out, o.runs ?? []);
  return out;
}

/** tax_config has no 2024 row in the seed: a year without a bundled W-2 form. */
export async function seed2024(env: Env): Promise<void> {
  await env.t.pglite.exec(`
    INSERT INTO tax_config
    SELECT (jsonb_populate_record(t, '{"id": 900000, "tax_year": 2024}'::jsonb)).*
      FROM tax_config t WHERE jurisdiction = 'federal' AND tax_year = 2025`);
}

// ------------------------------------------------------------------ write paths over HTTP

async function must(
  env: Env,
  method: "POST" | "PUT" | "PATCH",
  url: string,
  headers: Record<string, string>,
  payload: unknown,
) {
  const res = await env.t.app.inject({
    method,
    url,
    headers,
    payload: payload as Record<string, unknown>,
  });
  if (res.statusCode >= 300) throw new Error(`${method} ${url} ${res.statusCode}: ${res.body}`);
  return res;
}

export async function patchEmployee(env: Env, e: { id: number }, payload: unknown) {
  return env.t.app.inject({
    method: "PATCH",
    url: `/api/admin/employees/${e.id}`,
    headers: env.admin,
    payload: payload as Record<string, unknown>,
  });
}

/** Admin PATCH of the SSN; throws unless 200. */
export async function patchSsn(env: Env, e: { id: number }, taxId: string): Promise<void> {
  await must(env, "PATCH", `/api/admin/employees/${e.id}`, env.admin, { taxId });
}

/** Company PUT; throws unless 200. */
export async function putCompany(env: Env, body: { ein?: string }): Promise<void> {
  await must(env, "PUT", "/api/admin/company", env.admin, { legalName: "Example Corp", ...body });
}

/**
 * The EIN saved before PAY-299 PR 2: a new value on file and the audit event,
 * no row in w2_eins, so nobody knows the EIN before it.
 */
export async function putEinBefore299(env: Env, ein: string): Promise<void> {
  await storeEin(env, sealed(env, ein));
  await env.t.pglite.query(
    `INSERT INTO audit_events (actor_id, action, entity, entity_id, before, after)
     VALUES ('earlier-release', 'company.update', 'company', $1, '{"einMasked":"••••0000"}',
             '{"einMasked":"••••0000"}')`,
    [String(env.companyId)],
  );
}

/** The employee's own change request; returns its public id. */
export async function submitChange(
  env: Env,
  e: FxEmp,
  requestType: "tax_id" | "legal_name",
  value: string,
  effectiveFrom: string,
): Promise<string> {
  const payload =
    requestType === "tax_id" ? { taxId: value } : { legalName: value, reason: "synthetic" };
  const res = await must(env, "POST", "/api/change-requests", e.session!, {
    requestType,
    payload,
    effectiveFrom,
  });
  return (res.json() as { request: { publicId: string } }).request.publicId;
}

export async function approveChange(env: Env, publicId: string): Promise<void> {
  await must(env, "POST", `/api/change-requests/${publicId}/approve`, env.admin, {});
}
export async function denyChange(env: Env, publicId: string): Promise<void> {
  await must(env, "POST", `/api/change-requests/${publicId}/deny`, env.admin, { reason: "no" });
}
export async function withdrawChange(env: Env, e: FxEmp, publicId: string): Promise<void> {
  await must(env, "POST", `/api/change-requests/${publicId}/withdraw`, e.session!, {});
}

// ------------------------------------------------------------------ filing

export async function postFiledOn(
  env: Env,
  id: number,
  hash: string,
  filedOn = FILED_ON,
  sent?: object,
) {
  return env.t.app.inject({
    method: "POST",
    url: `/api/admin/tax-filings/${id}/file`,
    headers: env.admin,
    payload: {
      filedOn,
      filingMethod: "mail",
      filingReference: "SYNTH-291",
      expectedWorksheetHash: hash,
      ...(sent === undefined ? {} : { sent }),
    },
  });
}

/** Insert the year's W-2/W-3, open it and mark it filed on `filedOn`; throws unless 200. */
export async function file291(
  env: Env,
  year: number,
  filedOn = FILED_ON,
  sent?: object,
): Promise<number> {
  const id = await insertFiling(env, { year });
  const res = await postFiledOn(env, id, await openFiling(env, id), filedOn, sent);
  if (res.statusCode !== 200) throw new Error(`file ${year} ${res.statusCode}: ${res.body}`);
  return id;
}

/** Status, rows and audit rows of a filing, for "nothing was recorded". */
export async function recorded(env: Env, id: number) {
  const r = await env.t.pglite.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM audit_events WHERE action = 'tax_filing.file'",
  );
  return {
    status: (await filingRow(env, id)).status,
    rows: (await filedRows(env, id)).length,
    audits: r.rows[0]!.n,
  };
}
export const NOT_RECORDED = { status: "ready", rows: 0, audits: 0 };

/** Status code, error code and distinct issue codes of a refusal. */
export function refusal(res: { statusCode: number; body: string }) {
  let issues: unknown;
  try {
    issues = (JSON.parse(res.body) as { issues?: unknown }).issues;
  } catch {
    issues = undefined;
  }
  return {
    status: res.statusCode,
    error: errorCode(res),
    issues: Array.isArray(issues) ? [...new Set(issues)] : issues,
  };
}

// ------------------------------------------------------------------ the stored identity

export interface IdRow {
  revision: number;
  employee_id: number;
  source: string;
  legal_name: string | null;
  ssn_status: string;
  ssn_ciphertext: string | null;
  ein_status: string;
  ein_ciphertext: string | null;
}

/** The identity columns, in revision and employee order. Throws before 0033. */
export async function idRows(env: Env, filingId: number, revision?: number): Promise<IdRow[]> {
  const r = await env.t.pglite.query<IdRow>(
    `SELECT revision, employee_id, source, legal_name, ssn_status, ssn_ciphertext,
            ein_status, ein_ciphertext
       FROM w2_filed_figures WHERE filing_id = $1 ORDER BY revision, employee_id`,
    [filingId],
  );
  return revision === undefined ? r.rows : r.rows.filter((x) => x.revision === revision);
}

/** The identity of one employee in one revision. */
export async function idOf(
  env: Env,
  filingId: number,
  e: { id: number },
  revision = 1,
): Promise<IdRow> {
  const row = (await idRows(env, filingId, revision)).find((r) => r.employee_id === e.id);
  if (!row) throw new Error(`employee ${e.id} has no row in revision ${revision}`);
  return row;
}

/** Only the identity (no revision, employee or source), for carry-forward checks. */
export function identity(r: IdRow) {
  const { legal_name, ssn_status, ssn_ciphertext, ein_status, ein_ciphertext } = r;
  return { legal_name, ssn_status, ssn_ciphertext, ein_status, ein_ciphertext };
}

/** The identity row expected for values held as stored ciphertexts. */
export const asHeld = (h: Held) => ({
  legal_name: h.name,
  ssn_status: "recorded",
  ssn_ciphertext: h.ssn,
  ein_status: "recorded",
  ein_ciphertext: h.ein,
});

export const UNKNOWN_SSN = { ssn_status: "not_recorded", ssn_ciphertext: null };
export const UNKNOWN_EIN = { ein_status: "not_recorded", ein_ciphertext: null };
export const UNKNOWN_NAME = { legal_name: null };
export const ALL_UNKNOWN = { ...UNKNOWN_NAME, ...UNKNOWN_SSN, ...UNKNOWN_EIN };

// ------------------------------------------------------------------ structured leak check

/** Every object key and every string leaf of a JSON value (numbers are not text). */
export function leaves(v: unknown, out: { keys: string[]; strings: string[] } = empty()) {
  if (typeof v === "string") out.strings.push(v);
  else if (Array.isArray(v)) for (const x of v) leaves(x, out);
  else if (v !== null && typeof v === "object") {
    for (const [k, x] of Object.entries(v)) {
      out.keys.push(k);
      leaves(x, out);
    }
  }
  return out;
}
function empty(): { keys: string[]; strings: string[] } {
  return { keys: [], strings: [] };
}

const NEW_KEY =
  /^(ssn_?status|ssn_?ciphertext|ein_?status|ein_?ciphertext|w2_?identities|w2_?filed_?figures)$/i;

/** Both written forms of nine digits: as given, digits only, SSN and EIN dashes. */
function forms(value: string): string[] {
  const d = value.replaceAll("-", "");
  return [d, `${d.slice(0, 3)}-${d.slice(3, 5)}-${d.slice(5)}`, `${d.slice(0, 2)}-${d.slice(2)}`];
}

/**
 * What of the filed identity a JSON value shows: a new column's key, or a
 * string that holds one of the `numbers` (SSN/EIN), `names` or `cts`.
 * Returns labels, never the values.
 */
export function leaks(
  v: unknown,
  secret: { numbers: readonly string[]; names: readonly string[]; cts: readonly string[] },
): string[] {
  const { keys, strings } = leaves(v);
  const has = (needle: string) => strings.some((s) => s.includes(needle));
  const out: string[] = [];
  if (keys.some((k) => NEW_KEY.test(k))) out.push("column key");
  if (secret.numbers.flatMap(forms).some(has)) out.push("SSN or EIN");
  if (secret.names.some(has)) out.push("name");
  if (secret.cts.some(has) || has(PREFIX)) out.push("ciphertext");
  return out;
}
