/**
 * PAY-222 part 2, PR 2 + PR 3 (release a W-2 held only for its state account
 * number) — payroll-calc-auditor test helpers. Fail-first: written against
 * origin/main 22d3f2b, before the table, the route and the figures change
 * exist. Test-only; the implementer may not edit this file. Synthetic data
 * only (SSNs from the 900 area, EIN prefix 00).
 *
 * Contract (plan pay-222-part2-plan.md, conditions C1-C7 as amended
 * 2026-12-21, brain 5008 / 5024):
 *  - POST /api/admin/annual-forms/w2/:year/state-id-releases { state }
 *    -> 201 { released, stillHeld } (counts only), admin only.
 *  - Table w2_state_id_releases (migration 0034): tax_year, state_code,
 *    state_id_digest (SHA-256 hex of the stored ciphertext, null = no number
 *    on file), reason, actor_id, created_at. Append-only.
 *  - Audit: action w2.state_id_release, entity w2_year, entity_id
 *    "<year>:<state>", before null, after { reason, released, stillHeld }.
 *  - A release ends for good when the number on file changes. Adding a number
 *    and removing it again holds the W-2s until the owner confirms a second
 *    release, which is a second row and a second audit event (federal review
 *    pay-222-part2-pr2-federal.md section 2, 2026-12-22).
 *  - An employee whose latest given W-2 shows the number keeps that W-2: a
 *    release never corrects it only to blank the number (same source).
 *  - While a release applies, the state's lines have stateIdSource null and
 *    stateIdDigest null, and the state-ID block is a warn state_id_released.
 *
 * Published method (tax year 2026), IRS General Instructions for Forms W-2
 * and W-3 (2026), https://www.irs.gov/instructions/iw2w3 : box 15 = the
 * state's two-letter code and the employer's state ID number; W-3 box 15 =
 * the one state and its ID, or "X" and no ID for several states; boxes 16
 * and 17 of the W-3 = the sums over the Forms W-2. Due 2027-02-01 (January
 * 31, 2027 is a Sunday). A release blanks the ID only; no amount changes.
 *
 * Amounts of one California run here, by hand: gross 5,123.47; federal
 * 611.29; state 187.31; Social Security 5,123.47 x 6.2% = 317.655 -> 317.66;
 * Medicare 5,123.47 x 1.45% = 74.290 -> 74.29.
 */

import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { authUser, companyStateIds, emailOutbox, taxFilings } from "@payroll/db";
import { type Env222, GROSS, reset, run, UNREADABLE } from "./pay-222-harness.js";
import { advanceClock } from "./pay-222-p2-pr1-harness.js";
import {
  bootEnv,
  consentedEmployee,
  createEmployee,
  enterStateId,
  type Env,
  insertRuns,
  list,
  type ListRow,
} from "./w2-state-harness.js";
import { inviteAndOnboard } from "./flow-helpers.js";
import { type FxRun, st } from "./w2-state-oracle.js";

export const NOW = "2027-01-05T12:00:00Z";
export const TABLE = "w2_state_id_releases";
export const NC = st("NC");
/** A California account number of the right format (8 digits), entered later. */
export const CA_ID = "77665544";
/** Does not fit box 15 even at 6 pt (the column takes up to 64 characters). */
export const TOO_LONG = `${"1234567890".repeat(6)}1234`;
/** Printed amounts of one California run (header, by hand). */
export const CA_AMOUNTS = ["5123.47", "611.29", "317.66", "74.29", "187.31"] as const;

export type Reason = "missing_state_id" | "state_id_unreadable" | "state_id_too_long";
export const REASONS: readonly Reason[] = [
  "missing_state_id",
  "state_id_unreadable",
  "state_id_too_long",
];

export const sha256 = (text: string): string =>
  createHash("sha256").update(text, "utf8").digest("hex");

// ------------------------------------------------------------------ boot and reset

/** One admin and a captured trace-level server log. */
export async function bootPr2(logs: string[] = []): Promise<Env222> {
  const env = await bootEnv({ now: NOW, logStream: { write: (m) => void logs.push(m) } });
  const [admin] = await env.t.db
    .select({ id: authUser.id })
    .from(authUser)
    .where(eq(authUser.role, "admin"));
  if (!admin) throw new Error("no admin");
  // `reset` un-bans admins a and b; this suite has one admin.
  return {
    ...env,
    admins: { a: admin.id, b: admin.id, banned: admin.id },
    deps: { db: env.t.db, config: env.t.config },
  };
}

export async function tableExists(env: Env): Promise<boolean> {
  const { rows } = await env.t.pglite.query<{ t: string | null }>(
    "SELECT to_regclass('public.w2_state_id_releases')::text AS t",
  );
  return rows[0]?.t != null;
}

/** pay-222 reset, plus the releases (TRUNCATE is not covered by the trigger) and the audit log. */
export async function resetPr2(env: Env222): Promise<void> {
  await reset(env);
  if (await tableExists(env)) await env.t.pglite.exec(`TRUNCATE ${TABLE} RESTART IDENTITY`);
  await env.t.pglite.exec("DELETE FROM audit_events WHERE entity IN ('w2_year', 'tax_filing')");
  env.t.config.appTz = "Europe/Madrid";
  advanceClock();
}

// ------------------------------------------------------------------ people

export interface Person {
  employeeId: number;
  userId: string;
  session: Record<string, string>;
}

/** Agreed to get the W-2 online. */
export async function online(env: Env222, name: string, runs: readonly FxRun[]): Promise<Person> {
  advanceClock();
  const { employeeId, session } = await consentedEmployee(env, name);
  const { rows } = await env.t.pglite.query<{ user_id: string }>(
    "SELECT user_id FROM employees WHERE id = $1",
    [employeeId],
  );
  await insertRuns(env, employeeId, runs);
  return { employeeId, userId: rows[0]?.user_id as string, session };
}

let seq = 0;
/** Has a login, has not agreed to get the W-2 online. */
export async function paper(
  env: Env222,
  name: string,
  runs: readonly FxRun[],
): Promise<Omit<Person, "session">> {
  advanceClock();
  seq += 1;
  const { userId } = await inviteAndOnboard(env.t, {
    email: `pay222pr2-paper-${seq}@example.com`,
    name,
  });
  const employeeId = await createEmployee(env, name, { userId });
  await insertRuns(env, employeeId, runs);
  return { employeeId, userId };
}

/** No login. */
export async function noLogin(env: Env222, name: string, runs: readonly FxRun[]): Promise<number> {
  const id = await createEmployee(env, name);
  await insertRuns(env, id, runs);
  return id;
}

/** One California run: missing_state_id while the company has no CA number. */
export const caRun = (month = "2026-03"): FxRun => run(month, st("CA"));

/**
 * A 1099 worker with an issued California run: its state tax is in the issued
 * runs and on no W-2, so the year does not reconcile (reconciliation_mismatch).
 */
export async function yearMismatch(env: Env222): Promise<number> {
  const id = await createEmployee(env, "Con Tractor", { employmentType: "1099" });
  await insertRuns(env, id, [run("2026-04", st("CA"), 4_321)]);
  return id;
}

// ------------------------------------------------------------------ state account numbers

/** Put the company's stored CA number in the state that raises `reason`; returns its ciphertext. */
export async function holdFor(env: Env, reason: Reason, state = "CA"): Promise<string | null> {
  await env.t.db.delete(companyStateIds).where(eq(companyStateIds.stateCode, state));
  if (reason === "missing_state_id") return null;
  if (reason === "state_id_too_long") await enterStateId(env, state, TOO_LONG);
  else {
    await env.t.db.insert(companyStateIds).values({
      companyId: env.companyId,
      stateCode: state,
      fromTaxYear: 2026,
      stateId: UNREADABLE,
      createdBy: "test",
    });
  }
  return ciphertext(env, state);
}

export async function ciphertext(env: Env, state = "CA"): Promise<string> {
  const rows = await env.t.db
    .select({ stateId: companyStateIds.stateId })
    .from(companyStateIds)
    .where(eq(companyStateIds.stateCode, state));
  const [row] = rows;
  if (!row || rows.length !== 1) throw new Error(`expected one ${state} number`);
  return row.stateId;
}

/** The admin types the number on Config → Company (the real route). */
export async function typeNumber(env: Env222, plain = CA_ID, state = "CA"): Promise<void> {
  const res = await env.t.app.inject({
    method: "PUT",
    url: `/api/admin/company/state-ids/${state}`,
    headers: env.admin,
    payload: { stateId: plain },
  });
  if (res.statusCode !== 200) throw new Error(`state number ${res.statusCode}: ${res.body}`);
}

/** The admin removes the number (the real route). */
export async function removeNumber(env: Env222, state = "CA"): Promise<void> {
  const res = await env.t.app.inject({
    method: "DELETE",
    url: `/api/admin/company/state-ids/${state}/2026`,
    headers: env.admin,
  });
  if (res.statusCode !== 204) throw new Error(`remove number ${res.statusCode}: ${res.body}`);
}

/** The stored number stops decrypting (its ciphertext is replaced in place). */
export async function corruptNumber(env: Env, state = "CA"): Promise<void> {
  await env.t.db
    .update(companyStateIds)
    .set({ stateId: UNREADABLE })
    .where(eq(companyStateIds.stateCode, state));
}

// ------------------------------------------------------------------ release

export const releaseUrl = (year: number | string = 2026) =>
  `/api/admin/annual-forms/w2/${year}/state-id-releases`;

/** POST the release; the raw response. */
export async function postRelease(
  env: Env222,
  payload: unknown = { state: "CA" },
  opts: { year?: number | string; headers?: Record<string, string> } = {},
) {
  return env.t.app.inject({
    method: "POST",
    url: releaseUrl(opts.year),
    headers: opts.headers ?? env.admin,
    payload: payload as Record<string, unknown>,
  });
}

/** Release `state` for 2026 and return the body. Throws the status when it is not 201. */
export async function release(env: Env222, state = "CA"): Promise<unknown> {
  const res = await postRelease(env, { state });
  if (res.statusCode !== 201) {
    throw new Error(`release ${state}: expected 201, got ${res.statusCode} ${res.body}`);
  }
  return res.json();
}

export interface ReleaseRow {
  tax_year: number;
  state_code: string;
  state_id_digest: string | null;
  reason: string;
  actor_id: string;
}

export async function releaseRows(env: Env): Promise<ReleaseRow[]> {
  const { rows } = await env.t.pglite.query<ReleaseRow>(
    `SELECT tax_year, state_code, state_id_digest, reason, actor_id FROM ${TABLE} ORDER BY id`,
  );
  return rows;
}

export async function releaseAudits(env: Env) {
  const { rows } = await env.t.pglite.query<Record<string, unknown>>(
    `SELECT actor_id, action, entity, entity_id, before, after FROM audit_events
      WHERE action = 'w2.state_id_release' ORDER BY id`,
  );
  return rows;
}

/** Nothing was released: no row, no audit event. */
export async function nothingReleased(env: Env): Promise<void> {
  const got = { rows: await releaseRows(env), audits: await releaseAudits(env) };
  if (got.rows.length + got.audits.length > 0) {
    throw new Error(`expected no release, got ${JSON.stringify(got)}`);
  }
}

// ------------------------------------------------------------------ readers

export interface IssueView {
  code: string;
  severity: string;
  state?: string;
}

export async function w2Row(env: Env222, employeeId: number, year = 2026): Promise<ListRow> {
  const l = await list(env, year);
  if (l.status !== 200) throw new Error(`list ${l.status}: ${l.body}`);
  const row = l.json.w2s.find((r) => r.employeeId === employeeId);
  if (!row) throw new Error(`no W-2 row for ${employeeId}`);
  return row;
}

/** [blocked, "severity code state" of every issue] of one W-2. */
export async function held(env: Env222, employeeId: number): Promise<[boolean, string[]]> {
  const row = await w2Row(env, employeeId);
  return [
    row.blocked,
    (row.issues as IssueView[]).map((i) => [i.severity, i.code, i.state ?? "-"].join(" ")).sort(),
  ];
}

export const RELEASED_CA = "warn state_id_released CA";

let addr = 0;
/** GET a PDF route from its own client address (the routes allow 20 a minute). */
export async function pdf(env: Env222, url: string, headers = env.admin) {
  addr += 1;
  const ip = `10.222.${Math.floor(addr / 250)}.${(addr % 250) + 1}`;
  return env.t.app.inject({
    method: "GET",
    url,
    headers: { ...headers, "x-forwarded-for": ip },
    remoteAddress: ip,
  });
}

export const copyD = (id: number, year = 2026) =>
  `/api/admin/annual-forms/w2/${id}/pdf?year=${year}`;
export const packet = (id: number, year = 2026) =>
  `/api/admin/annual-forms/w2/${id}/print-packet?year=${year}`;
export const w3Url = (year = 2026) => `/api/admin/annual-forms/w3/pdf?year=${year}`;

export async function mails(env: Env, userId: string, eventType: string) {
  return env.t.db
    .select()
    .from(emailOutbox)
    .where(and(eq(emailOutbox.userId, userId), eq(emailOutbox.eventType, eventType)))
    .orderBy(emailOutbox.id);
}

// ------------------------------------------------------------------ filing

/** Insert the year's W-2/W-3 row. */
export async function filingRow(env: Env, year = 2026, status = "ready"): Promise<number> {
  const [row] = await env.t.db
    .insert(taxFilings)
    .values({
      formType: "w2_w3",
      year,
      quarter: 0,
      dueDate: year === 2025 ? "2026-02-02" : "2027-02-01",
      status,
      ...(status === "filed" ? { filedOn: "2027-01-04", filingMethod: "mail" } : {}),
    } as never)
    .returning({ id: taxFilings.id });
  if (!row) throw new Error("filing insert failed");
  return row.id;
}

/** The admin opens the filing page: the refreshed worksheet and its hash. */
export async function openFiling(
  env: Env222,
  id: number,
): Promise<{ worksheet: Record<string, unknown>; worksheetHash: string }> {
  const res = await env.t.app.inject({
    method: "GET",
    url: `/api/admin/tax-filings/${id}`,
    headers: env.admin,
  });
  if (res.statusCode !== 200) throw new Error(`filing ${res.statusCode}: ${res.body}`);
  return (res.json() as { filing: { worksheet: Record<string, unknown>; worksheetHash: string } })
    .filing;
}

/** Open the filing, then mark it filed with the hash the page shows. */
export async function markFiled(env: Env222, id: number) {
  const { worksheetHash } = await openFiling(env, id);
  return env.t.app.inject({
    method: "POST",
    url: `/api/admin/tax-filings/${id}/file`,
    headers: env.admin,
    payload: {
      filedOn: "2027-01-05",
      filingMethod: "mail",
      filingReference: "SYNTH-222",
      expectedWorksheetHash: worksheetHash,
    },
  });
}

export { GROSS };
