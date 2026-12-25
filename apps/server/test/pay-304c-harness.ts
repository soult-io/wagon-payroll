/**
 * PAY-304 item 2, PR 2 (the asking side) — test helpers of the independent
 * test author. Fail-first: written against 3094653 (PR 1). Test-only; the
 * implementer may not edit this file. Synthetic data only (EIN prefix 00).
 *
 * Contract (pay-304-item2-rulings.md, which win; design section 4):
 * POST /api/admin/tax-filings/:id/file takes an optional strict
 *   sent: { einMasked, ein: on_file | none | other, box15: { IL?, NY? } }
 * and answers 409 { error: "filing_answers_needed", message, ask } when no EIN
 * was in force on the filing date, a readable one is on file now, and `sent`
 * is not the exact answer to `ask`: { einMasked, states }. `ask` is null when
 * there is nothing to answer. A refused try writes nothing.
 *
 * Published method: pay-304b-harness.ts. The rows expected in the database are
 * those of `fileAnswered` there; the forms are its `expForms`.
 */

import { expect } from "vitest";
import type { Env222 } from "./pay-222-harness.js";
import { openFiling } from "./pay-222-p2-pr2-harness.js";
import { digits, EIN_A } from "./pay-299-harness.js";
import { filingId } from "./pay-299b-harness.js";
import {
  type Answers,
  type Box15,
  type BoxB,
  FILED_ON,
  type Printed,
  rowsOf,
} from "./pay-304b-harness.js";

/** Copy section 5, E4: what a page loaded before the deploy shows. */
export const MESSAGE =
  "Nothing was recorded. This page is out of date. Reload it, then mark the form as filed again.";

/** Every answer the rulings allow for one state (rulings 16 and 20). */
export const PAIRS = [
  ["on_file", "ein"],
  ["on_file", "blank"],
  ["none", "blank"],
  ["none", "other"],
  ["other", "blank"],
  ["other", "other"],
] as const satisfies readonly (readonly [BoxB, "ein" | "blank" | "other"])[];

export const mask = (ein: string) => `••••${ein.slice(-4)}`;
export const answer = (ein: BoxB, box15: Box15 = {}, onFile = EIN_A) => ({
  einMasked: mask(onFile),
  ein,
  box15,
});

/** What box b prints, and box 15 per answered state. */
export const shows = (ein: BoxB, onFile = EIN_A) => (ein === "none" ? null : onFile);
export const printed = (box15: Box15, onFile = EIN_A): Printed =>
  Object.fromEntries(
    Object.entries(box15).map(([s, a]) => [s, a === "ein" ? digits(onFile) : null]),
  );
/** `einAsFiled` in the answer to a recorded filing. */
export const notice = (ein: BoxB, onFile = EIN_A) =>
  ein === "on_file"
    ? null
    : {
        status: ein === "none" ? "missing" : "not_recorded",
        filedMasked: null,
        currentMasked: mask(onFile),
      };

export interface Try {
  sent?: unknown;
  filedOn?: string;
  /** The worksheet hash the page saw; read from the page unless given. */
  hash?: string;
  headers?: Record<string, string>;
}

/** Mark filing `id` as filed; the raw answer. `sent` is left out unless given. */
export async function tryFile(env: Env222, id: number, t: Try = {}) {
  const expectedWorksheetHash = t.hash ?? (await openFiling(env, id)).worksheetHash;
  return env.t.app.inject({
    method: "POST",
    url: `/api/admin/tax-filings/${id}/file`,
    headers: t.headers ?? env.admin,
    payload: {
      filedOn: t.filedOn ?? FILED_ON,
      filingMethod: "mail",
      filingReference: "SYNTH-299",
      expectedWorksheetHash,
      ...("sent" in t ? { sent: t.sent } : {}),
    },
  });
}

/** The year is recorded as filed through the real route: the filing's id and the answer. */
export async function fileSent(
  env: Env222,
  a: Omit<Answers, "entered">,
  onFile = EIN_A,
): Promise<{ id: number; body: Record<string, unknown> }> {
  const id = await filingId(env, a.year ?? 2026);
  const res = await tryFile(env, id, {
    sent: answer(a.ein, a.box15, onFile),
    ...(a.filedOn === undefined ? {} : { filedOn: a.filedOn }),
  });
  expect(res.statusCode, res.body).toBe(200);
  const body = res.json() as Record<string, unknown>;
  // Recorded with these answers: a server that ignores them stops the test here.
  expect(body.einAsFiled).toEqual(notice(a.ein, onFile));
  const { rows } = await env.t.pglite.query<{ answers: unknown }>(
    `SELECT after -> 'w2OwnerAnswers' AS answers FROM audit_events
      WHERE action = 'tax_filing.file' AND entity_id = $1`,
    [String(id)],
  );
  expect(rows).toEqual([{ answers: { ein: a.ein, box15: a.box15 } }]);
  return { id, body };
}

/** Every row of every table, one line per table. */
export async function allTables(env: Env222): Promise<string[]> {
  const { rows } = await env.t.pglite.query<{ t: string }>(
    `SELECT quote_ident(table_name) AS t FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1`,
  );
  expect(rows.length).toBeGreaterThan(20);
  const out: string[] = [];
  for (const { t } of rows) {
    const got = await env.t.pglite.query<{ j: string }>(
      `SELECT to_jsonb(x)::text AS j FROM ${t} x ORDER BY 1`,
    );
    out.push(`${t} ${JSON.stringify(got.rows.map((r) => r.j))}`);
  }
  return out;
}

export type Ask = { ein?: string; states: string[] } | null;
/** The 409 that asks: EIN_A is on file unless `ein` says so. */
export const needs = (ask: Ask) => [
  409,
  {
    error: "filing_answers_needed",
    message: MESSAGE,
    ask: ask && { einMasked: mask(ask.ein ?? EIN_A), states: ask.states },
  },
];

/** The try is refused with exactly `want`, and no row of any table changes. */
export async function expectRefused(
  env: Env222,
  id: number,
  t: Try,
  want: unknown[],
): Promise<void> {
  const hash = t.hash ?? (await openFiling(env, id)).worksheetHash;
  const before = await allTables(env);
  const res = await tryFile(env, id, { ...t, hash });
  expect([res.statusCode, res.json()]).toEqual(want);
  expect(await allTables(env)).toEqual(before);
}

/** The filing, its figures and its audit event: every column but ids and times. */
export async function written(env: Env222) {
  const audits = await rowsOf(env, "audit_events", ["id", "created_at", "actor_id", "entity_id"]);
  return {
    filing: (await rowsOf(env, "tax_filings", ["id", "created_at", "updated_at"])).filter((r) =>
      r.includes('"w2_w3"'),
    ),
    figures: await rowsOf(env, "w2_filed_figures", ["id", "filing_id", "created_at"]),
    audit: audits
      .map((r) => JSON.parse(r) as Record<string, unknown>)
      .filter((r) => r.action === "tax_filing.file"),
  };
}

/** As if the W-2/W-3 had never been recorded. Test only: nothing in the app does this. */
export const unfile = (env: Env222) =>
  env.t.pglite.exec(`DELETE FROM audit_events WHERE action = 'tax_filing.file';
    TRUNCATE w2_filed_figures; DELETE FROM tax_filings WHERE form_type = 'w2_w3'`);
