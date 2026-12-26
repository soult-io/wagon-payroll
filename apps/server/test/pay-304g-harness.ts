/**
 * PAY-304 item 3, PR 2 (asking whether the old name or address was wrong on
 * the W-2s given out) — helpers of the independent test author. Fail-first:
 * written against 900f324 (PR 1). Test-only; the implementer may not edit this
 * file. Synthetic data only (EIN prefix 00, never issued; no SSN).
 *
 * Published method: pay-304e-harness.ts (2026 General Instructions for Forms
 * W-2 and W-3, https://www.irs.gov/instructions/iw2w3).
 *
 * Contract (pay-304-item3-rulings.md, which win; -design.md sections 4 to 9;
 * -copy.md for the two messages):
 *  - PUT /api/admin/company takes employerChange { revision, name?, address? },
 *    each part wrong | changed. `revision` = the id of the newest
 *    company.update event, 0 without one.
 *  - 409 { error: "company_reasons_needed", message, ask, w2sGiven }; ask =
 *    { revision, ein, name, address }, null = not asked;
 *    ask.name|address = { was: readable | missing, years: [{ taxYear,
 *    employees, notKnown, stateLines }] }, open years with a count above 0,
 *    oldest first.
 *  - 409 { error: "company_address_incomplete", message } (ruling 19).
 *  - 200: as before, and employerChanged { name, address }.
 */

import { expect } from "vitest";
import type { Env222 } from "./pay-222-harness.js";
import { companyAudits, put } from "./pay-299b-harness.js";
import {
  asSaved,
  BOX,
  type BoxC,
  type Label,
  type Reasons,
  start,
  step,
} from "./pay-304e-harness.js";

/** Copy file, X5: also what a page from before the release shows. */
export const X5 =
  "Nothing was saved. This page is out of date. Reload it, then make your change and save again.";
/** Copy file, X1. */
export const X1 =
  "Nothing was saved. You've already given out W-2s, so your business address can't be left incomplete. Fill in address line 1, city, state, ZIP and country, then save again.";

// ------------------------------------------------------------------ the request

export const boxOf = (to: Label | BoxC): BoxC => (typeof to === "string" ? BOX[to] : to);
/** What the page sends for a box c. */
export const bodyOf = (to: Label | BoxC, more: object = {}): Record<string, unknown> => {
  const { legalName, address } = asSaved(boxOf(to));
  return { legalName, ...(address === null ? {} : { address }), ...more };
};

/** The id of the newest profile save; 0 without one. */
export async function revision(env: Env222): Promise<number> {
  const { rows } = await env.t.pglite.query<{ id: number }>(
    "SELECT coalesce(max(id), 0)::int AS id FROM audit_events WHERE action = 'company.update'",
  );
  return rows[0]?.id as number;
}
/** `reasons` for the value on file now. */
export const because = async (env: Env222, reasons: object) => ({
  employerChange: { revision: await revision(env), ...reasons },
});

// ------------------------------------------------------------------ the refusal

export interface AskedYear {
  taxYear: number;
  employees: number;
  notKnown: number;
  stateLines: boolean;
}
/** One open year of a question; one employee with a New York line unless said otherwise. */
export const inYear = (o: Partial<AskedYear> = {}): AskedYear => ({
  taxYear: 2026,
  employees: 1,
  notKnown: 0,
  stateLines: true,
  ...o,
});
export const readable = (...years: AskedYear[]) => ({ was: "readable", years });
export const missing = (...years: AskedYear[]) => ({ was: "missing", years });
export const given = (taxYear = 2026, employees = 1, filed = false) => ({
  taxYear,
  employees,
  filed,
});

type Answer = Awaited<ReturnType<typeof put>>;
interface Asked {
  ein?: object;
  name?: object;
  address?: object;
}
/** The whole 409: the questions of `asked`, null for the others. */
export async function refuses(
  env: Env222,
  res: Answer,
  asked: Asked,
  w2sGiven: object[] = [given()],
): Promise<void> {
  expect([res.statusCode, res.json()]).toEqual([
    409,
    {
      error: "company_reasons_needed",
      message: X5,
      ask: { revision: await revision(env), ein: null, name: null, address: null, ...asked },
      w2sGiven,
    },
  ]);
}

/** Every table but the sessions. */
export async function allRows(env: Env222): Promise<Record<string, string[]>> {
  const { rows: tables } = await env.t.pglite.query<{ t: string }>(
    `SELECT tablename AS t FROM pg_tables
      WHERE schemaname = 'public' AND tablename NOT IN ('session', 'rate_limit', 'pay299b_clock')
      ORDER BY 1`,
  );
  const out: Record<string, string[]> = {};
  for (const { t } of tables) {
    const { rows } = await env.t.pglite.query<{ j: string }>(
      `SELECT to_jsonb(x)::text AS j FROM "${t}" x ORDER BY 1`,
    );
    out[t] = rows.map((r) => r.j);
  }
  expect(Object.keys(out)).toEqual(expect.arrayContaining(["company", "audit_events"]));
  return out;
}
/** `fn` is refused and leaves every table as it was. */
export async function savesNothing(env: Env222, fn: () => Promise<Answer>): Promise<Answer> {
  const before = await allRows(env);
  const res = await fn();
  expect(res.statusCode, res.body).toBeGreaterThanOrEqual(400);
  expect(await allRows(env)).toEqual(before);
  return res;
}

// ------------------------------------------------------------------ a save on the page

/**
 * One hour later: save as the page does. First without a reason: it must ask
 * for exactly the parts of `reasons` (none: saved at once), and save nothing.
 * Then with them. Returns the 200 body.
 */
export async function savePage(
  env: Env222,
  to: Label | BoxC,
  reasons: Reasons = {},
  more: object = {},
): Promise<Record<string, unknown>> {
  await start(env);
  await step(env);
  const body = bodyOf(to, more);
  let res = await put(env, body);
  const parts = Object.keys(reasons).sort();
  if (parts.length > 0) {
    expect(res.statusCode, `not asked: ${res.body}`).toBe(409);
    const { error, ask } = res.json() as { error: string; ask: Record<string, unknown> };
    expect(error).toBe("company_reasons_needed");
    expect(["address", "name"].filter((p) => ask[p] !== null)).toEqual(parts);
    res = await put(env, {
      ...body,
      employerChange: { revision: ask.revision, ...reasons },
    });
  }
  expect(res.statusCode, res.body).toBe(200);
  return res.json() as Record<string, unknown>;
}
/** As a step of pay-304e-cases.ts. */
export const changeOnPage = async (env: Env222, to: Label, reasons: Reasons): Promise<void> =>
  void (await savePage(env, to, reasons));

/** The marks of all profile saves, oldest first; "none" = not marked. */
export const marks = async (env: Env222): Promise<unknown[]> =>
  (await companyAudits(env)).map((a) =>
    "employerChange" in a.after ? a.after.employerChange : "none",
  );
