/**
 * PAY-299 (a corrected EIN corrects the W-2s already given out), PR 2 (the
 * writing side) — payroll-calc-auditor test helpers. Fail-first: written
 * against 3c5b1e5 (PR 1), before the change. Test-only; the implementer may
 * not edit this file. Synthetic data only (EIN prefix 00, never issued).
 *
 * Published method: pay-299-harness.ts (2026 General Instructions for Forms
 * W-2 and W-3, https://www.irs.gov/instructions/iw2w3).
 *
 * Contract (spec PAY-299 "Saves", "Locking", "Server", "API" and "Product
 * Lead rulings for PR 2"):
 *  - GET /api/admin/company: company + einStatus + w2sGiven.
 *  - PUT: optional einChangeReason typed_wrong | not_on_file; 409
 *    { error: "ein_reason_required", einStatus, w2sGiven }; 200 with the
 *    company as GET shows it after the save, and a top-level einChanged.
 *  - w2_eins is a timeline: one row for every change of the number, the
 *    lowest id is the original.
 *  - A filed year has the EIN in force on the filing date: the newest row
 *    whose company-local date is on or before it, else the original.
 *
 * Every change here goes through the real routes. The clock is faked for the
 * app only, so a trigger pins the created_at that the database fills in for
 * w2_eins and audit_events to the faked clock: now(), or the later
 * clock_timestamp() of a profile save (PAY-304 item 3, ruling 42). A
 * created_at the app sets itself is kept.
 */

import { expect, vi } from "vitest";
import type { Env222 } from "./pay-222-harness.js";
import { bootPr2, filingRow, mails, openFiling, type Person } from "./pay-222-p2-pr2-harness.js";
import { insertRawFurnishing } from "./pay-223-harness.js";
import { open, sealed } from "./pay-291-harness.js";
import { companyEin, copies, digits, owed, reset299 } from "./pay-299-harness.js";

export const NAME = "Example Corp";
export const ADDRESS_OLD = {
  line1: "1 Fixture Way",
  city: "Springfield",
  state: "IL",
  zip: "62701",
  country: "US",
};
export const ADDRESS_NEW = { ...ADDRESS_OLD, line1: "2 Fixture Way" };

// ------------------------------------------------------------------ boot, reset, clock

export async function boot299b(logs: string[] = []): Promise<Env222> {
  const env = await bootPr2(logs);
  await env.t.pglite.exec(`
    CREATE TABLE pay299b_clock (now timestamptz NOT NULL);
    INSERT INTO pay299b_clock VALUES (now());
    CREATE FUNCTION pay299b_at() RETURNS trigger AS $$
    BEGIN
      IF NEW.created_at BETWEEN now() AND clock_timestamp() THEN
        NEW.created_at := (SELECT c.now FROM pay299b_clock c LIMIT 1);
      END IF;
      RETURN NEW;
    END $$ LANGUAGE plpgsql;
    CREATE TRIGGER pay299b_at BEFORE INSERT ON audit_events
      FOR EACH ROW EXECUTE FUNCTION pay299b_at();
    CREATE TRIGGER pay299b_at BEFORE INSERT ON w2_eins
      FOR EACH ROW EXECUTE FUNCTION pay299b_at();`);
  return env;
}

/** reset299, the first name and address, and no audit event. EIN_A is on file. */
export async function reset299b(env: Env222): Promise<void> {
  await reset299(env);
  await env.t.pglite.query("UPDATE company SET legal_name = $1, address = $2::jsonb", [
    NAME,
    JSON.stringify(ADDRESS_OLD),
  ]);
  // Not DELETE: company.update rows are append-only (PAY-304 item 3, ruling 48).
  await env.t.pglite.exec("TRUNCATE audit_events");
  await syncClock(env);
}

/**
 * Change the audit log as no app path can (ruling 48): rows lost, or written
 * by another release. Every trigger of the table is off meanwhile.
 */
export async function pastTheGuard(env: Env222, fn: () => Promise<unknown>): Promise<void> {
  await env.t.pglite.exec("ALTER TABLE audit_events DISABLE TRIGGER USER");
  try {
    await fn();
  } finally {
    await env.t.pglite.exec("ALTER TABLE audit_events ENABLE TRIGGER USER");
  }
}
export const loseSaves = (env: Env222): Promise<void> =>
  pastTheGuard(env, () =>
    env.t.pglite.exec("DELETE FROM audit_events WHERE action = 'company.update'"),
  );

async function syncClock(env: Env222): Promise<void> {
  await env.t.pglite.query("UPDATE pay299b_clock SET now = $1", [new Date().toISOString()]);
}

/** Set the clock, forward or back; every session stays active. */
export async function setClock(env: Env222, iso: string): Promise<void> {
  vi.setSystemTime(new Date(iso));
  await syncClock(env);
  await env.t.pglite.query(
    `UPDATE session SET "updatedAt" = $1::timestamptz,
            "expiresAt" = $1::timestamptz + interval '7 days'`,
    [iso],
  );
}

// ------------------------------------------------------------------ the routes

export type Reason = "typed_wrong" | "not_on_file";

/** PUT /api/admin/company, the raw response. The name on file unless given. */
export async function put(
  env: Env222,
  body: Record<string, unknown>,
  headers: Record<string, string> = {},
) {
  await syncClock(env);
  return env.t.app.inject({
    method: "PUT",
    url: "/api/admin/company",
    headers: { ...env.admin, ...headers },
    payload: { legalName: NAME, ...body },
  });
}

/** Save an EIN; 200 or the test fails. Returns einChanged. */
export async function saveEin(env: Env222, ein: string, reason?: Reason): Promise<unknown> {
  const res = await put(env, {
    ein,
    ...(reason === undefined ? {} : { einChangeReason: reason }),
  });
  if (res.statusCode !== 200) throw new Error(`save the EIN: ${res.statusCode} ${res.body}`);
  return (res.json() as { einChanged?: unknown }).einChanged;
}
export const typo = (env: Env222, ein: string) => saveEin(env, ein, "typed_wrong");

export async function getCompany(env: Env222): Promise<Record<string, unknown>> {
  const res = await env.t.app.inject({
    method: "GET",
    url: "/api/admin/company",
    headers: env.admin,
  });
  expect(res.statusCode, res.body).toBe(200);
  return (res.json() as { company: Record<string, unknown> }).company;
}

// ------------------------------------------------------------------ what is stored

export interface StoredEin {
  id: number;
  status: string;
  ct: string | null;
}
export async function storedEins(env: Env222): Promise<StoredEin[]> {
  const { rows } = await env.t.pglite.query<StoredEin>(
    "SELECT id, status, ein_ciphertext AS ct FROM w2_eins ORDER BY id",
  );
  return rows;
}

/** The nine digits a stored value shows; it must be sealed. */
export function sealedDigits(env: Env222, ct: string | null): string | null {
  if (ct === null) return null;
  expect(ct).toMatch(/^enc:v1:[A-Za-z0-9_-]{50,}$/);
  return digits(open(ct, env.t.config.encryptionKey) as string);
}

/**
 * The timeline as [status, digits, position of the first row with the same
 * ciphertext], and it ends with the EIN on file.
 */
export async function timeline(env: Env222): Promise<unknown[]> {
  const rows = await storedEins(env);
  if (rows.length > 0) expect(rows.at(-1)?.ct).toBe(await companyEin(env));
  return rows.map((r) => [
    r.status,
    sealedDigits(env, r.ct),
    r.ct === null ? null : rows.findIndex((o) => o.ct === r.ct),
  ]);
}
/** A timeline row: the EIN and where its ciphertext first stands. */
export const at = (ein: string, first: number) => ["recorded", digits(ein), first];
export const MISSING = ["missing", null, null];
export const UNKNOWN = ["unknown", null, null];

export interface AuditRow {
  actor_id: string;
  entity: string;
  entity_id: string;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
}
export async function companyAudits(env: Env222): Promise<AuditRow[]> {
  const { rows } = await env.t.pglite.query<AuditRow>(
    `SELECT actor_id, entity, entity_id, before, after FROM audit_events
      WHERE action = 'company.update' ORDER BY id`,
  );
  return rows;
}
/** The audit events that say the EIN changed. */
export const einAudits = async (env: Env222) =>
  (await companyAudits(env)).filter((a) => "einMasked" in a.after || "einMasked" in a.before);

const KEPT = [
  "company",
  "w2_eins",
  "w2_furnishings",
  "w2_furnished_figures",
  "w2_filed_figures",
  "company_state_ids",
  "audit_events",
  "email_outbox",
  "tax_filings",
];
/** Every row a refused save may not touch. */
export async function everything(env: Env222): Promise<string> {
  const out: string[] = [];
  for (const t of KEPT) {
    const { rows } = await env.t.pglite.query(
      `SELECT to_jsonb(x)::text AS j FROM ${t} x ORDER BY 1`,
    );
    out.push(`${t} ${JSON.stringify(rows)}`);
  }
  return out.join("\n");
}

/** What the previous image does with a typed EIN: a new ciphertext on file and an audit event. */
export async function savedByOldImage(env: Env222, ein: string): Promise<string> {
  await syncClock(env);
  const ct = sealed(env as never, ein);
  await env.t.pglite.query("UPDATE company SET ein = $1", [ct]);
  const row = { legalName: NAME, address: ADDRESS_OLD };
  await env.t.pglite.query(
    `INSERT INTO audit_events (actor_id, action, entity, entity_id, before, after)
     VALUES ('old-image', 'company.update', 'company', $1, $2::jsonb, $3::jsonb)`,
    [
      String(env.companyId),
      JSON.stringify({ ...row, einMasked: "••••0000" }),
      JSON.stringify({ ...row, einMasked: `••••${ein.slice(-4)}` }),
    ],
  );
  return ct;
}

// ------------------------------------------------------------------ copies

/** A furnishing row without figures: enough for "a W-2 was given out". */
export const givenRow = (
  env: Env222,
  employeeId: number,
  taxYear: number,
  method = "paper_handed",
): Promise<void> =>
  insertRawFurnishing(env as never, { employeeId, taxYear, method, hash: "a".repeat(64) });

/** [copies, "changed" mails, corrected copy still owed]. */
export async function reached(env: Env222, p: Omit<Person, "session">, year = 2026) {
  return [
    (await copies(env, p.employeeId, year)).length,
    (await mails(env, p.userId, "w2_changed")).length,
    await owed(env, p.employeeId, year),
  ];
}

// ------------------------------------------------------------------ filing

/**
 * Mark a W-2/W-3 filed on `filedOn` with the hash the page shows; the raw
 * answer. `sent` (PAY-304): the owner's answers, for a filing dated before the
 * first EIN (pay-304c-harness.ts).
 */
export async function postFile(
  env: Env222,
  id: number,
  filedOn: string,
  hash?: string,
  sent?: object,
) {
  const expectedWorksheetHash = hash ?? (await openFiling(env, id)).worksheetHash;
  return env.t.app.inject({
    method: "POST",
    url: `/api/admin/tax-filings/${id}/file`,
    headers: env.admin,
    payload: {
      filedOn,
      filingMethod: "mail",
      filingReference: "SYNTH-299",
      expectedWorksheetHash,
      ...(sent === undefined ? {} : { sent }),
    },
  });
}

export async function filingId(env: Env222, year = 2026): Promise<number> {
  const { rows } = await env.t.pglite.query<{ id: number }>(
    "SELECT id FROM tax_filings WHERE form_type = 'w2_w3' AND year = $1",
    [year],
  );
  return rows[0]?.id ?? filingRow(env, year);
}

export async function file(
  env: Env222,
  filedOn: string,
  year = 2026,
  sent?: object,
): Promise<number> {
  const id = await filingId(env, year);
  const res = await postFile(env, id, filedOn, undefined, sent);
  if (res.statusCode !== 200) throw new Error(`mark filed: ${res.statusCode} ${res.body}`);
  return id;
}

/** The EIN as filed: status, ciphertext and nine digits, one entry per W-2 and revision. */
export async function filedEin(env: Env222, id: number) {
  const { rows } = await env.t.pglite.query<{ status: string; ct: string | null }>(
    `SELECT ein_status AS status, ein_ciphertext AS ct FROM w2_filed_figures
      WHERE filing_id = $1 ORDER BY revision, employee_id`,
    [id],
  );
  return rows.map((r) => ({ ...r, ein: sealedDigits(env, r.ct) }));
}

// ------------------------------------------------------------------ interleaving

type Query = (text: string, params?: unknown[], o?: unknown) => Promise<unknown>;
type Client = { query: Query };
type Transaction = (cb: (c: Client) => Promise<unknown>) => Promise<unknown>;

/**
 * Run `fn`; before its k-th transaction (from 0) starts, `other` runs to its
 * end. PGlite has one connection, so this is every order two requests can
 * have when each takes the lock first in its transaction. Returns how many
 * transactions `fn` started.
 */
export async function beforeTransaction<T>(
  env: Env222,
  k: number,
  other: () => Promise<unknown>,
  fn: () => Promise<T>,
): Promise<{ result: T; transactions: number }> {
  const pg = env.t.pglite as unknown as { transaction: Transaction };
  const orig = pg.transaction;
  let n = 0;
  let inside = false;
  pg.transaction = async (cb) => {
    if (!inside) {
      n += 1;
      if (n - 1 === k) {
        inside = true;
        try {
          await other();
        } finally {
          inside = false;
        }
      }
    }
    return orig.call(pg, cb);
  };
  try {
    return { result: await fn(), transactions: n };
  } finally {
    pg.transaction = orig;
  }
}

/** The statements of every transaction `fn` starts, lower case, without quotes. */
export async function transactionsOf(env: Env222, fn: () => Promise<unknown>): Promise<string[][]> {
  const pg = env.t.pglite as unknown as { transaction: Transaction };
  const orig = pg.transaction;
  const out: string[][] = [];
  const recorded = (client: Client, seen: string[]) =>
    new Proxy(client, {
      get(target, prop) {
        const v = Reflect.get(target, prop) as unknown;
        if (typeof v !== "function") return v;
        const bound = (v as (...a: unknown[]) => unknown).bind(target);
        if (prop !== "query") return bound;
        return (...args: unknown[]) => {
          seen.push(String(args[0]).toLowerCase().replaceAll('"', ""));
          return bound(...args);
        };
      },
    });
  pg.transaction = (cb) =>
    orig.call(pg, (client) => {
      const seen: string[] = [];
      out.push(seen);
      return cb(recorded(client, seen));
    });
  try {
    await fn();
  } finally {
    pg.transaction = orig;
  }
  return out;
}

/**
 * Make a write fail as a constraint does: the error's detail holds the whole
 * row. Returns the function that removes the fault.
 */
export async function failWrite(
  env: Env222,
  table: string,
  event: "INSERT" | "UPDATE",
  when = "true",
): Promise<() => Promise<void>> {
  await env.t.pglite.exec(`
    CREATE OR REPLACE FUNCTION pay299b_fail() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      RAISE EXCEPTION 'synthetic failure'
        USING DETAIL = 'Failing row contains ' || to_jsonb(NEW)::text;
    END $$;
    CREATE TRIGGER pay299b_fail BEFORE ${event} ON ${table}
      FOR EACH ROW WHEN (${when}) EXECUTE FUNCTION pay299b_fail();`);
  return async () => {
    await env.t.pglite.exec(`DROP TRIGGER pay299b_fail ON ${table}`);
  };
}
