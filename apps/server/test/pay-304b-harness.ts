/**
 * PAY-304 item 2, PR 1 (a filed year reads "no number") — test helpers of the
 * independent test author. Fail-first: written against 3ef1428 (v1.40.0).
 * Test-only; the implementer may not edit this file. Synthetic data only (EIN
 * prefix 00, never issued; employees without an SSN).
 *
 * Published method, tax year 2026: General Instructions for Forms W-2 and W-3,
 * https://www.irs.gov/instructions/iw2w3 — box 15: the state and the
 * employer's state ID number; a third state goes on a second Form W-2; W-3
 * box 15: "X" and no number for more than one state; W-3 amounts are the
 * totals of the Forms W-2. New York box 16 is the year's whole wage
 * (TSB-M-02(3)I). Leaving a number blank changes no amount.
 *
 * Rule under test (design pay-304-item2-design.md, section 6): "no number" is
 * a line with stateIdSource null and stateIdDigest null for New York or
 * Illinois in REVISION 1 of the filing's w2_filed_figures. The year's forms
 * then leave that state's number blank, whatever EIN is on file. An entered
 * number wins; other states are not affected.
 *
 * HOW THE STATE UNDER TEST GETS INTO THE DATABASE. Nothing in the app writes
 * such a line for a year with an EIN yet: that is PR 2. `fileAnswered` writes
 * exactly the rows that "mark as filed" will leave: tax_filings filed with the
 * worksheet hash the page showed, one w2_filed_figures row per W-2, one audit
 * event. The figures, both hashes and the EIN digest are the auditor's own
 * (expFrozen, hashOf, canonicalSha), never the app's; it stops when its W-3
 * hash is not the one the app shows. Everything before it (employees, runs,
 * EIN changes, copies given) goes through the app's own routes and jobs, and
 * it refuses what PR 2 refuses: a filing with no first EIN saved after the
 * filing date, "my EIN" while box b does not show it, an answer for a state
 * with an entered number. The first test of pay-304b-guards.test.ts files the
 * same year through the real route and compares every column with these rows.
 *
 * What box b showed, and what is recorded (rulings 2, 3 and 5):
 *   on_file  recorded, the EIN on file and its digest
 *   none     missing, no digest
 *   other    not_recorded, no ciphertext, but the digest of the EIN on file
 */

import { expect, vi } from "vitest";
import type { Env222 } from "./pay-222-harness.js";
import { copyD, noLogin, openFiling, packet, pdf, w2Row, w3Url } from "./pay-222-p2-pr2-harness.js";
import {
  expBox15,
  expFrozen,
  formStrings,
  type Ids,
  markedPages,
  pageStrings,
  sha256,
} from "./pay-223-harness.js";
import { insertFiling, previewHash } from "./pay-236-harness.js";
import { companyEin, daily, EIN_A, hashOf, versionD, withEin } from "./pay-299-harness.js";
import {
  ADDRESS_OLD,
  filingId,
  NAME,
  reset299b,
  saveEin,
  setClock,
  storedEins,
} from "./pay-299b-harness.js";
import { setEin } from "./w2-state-harness.js";
import { canonicalSha, expLines, expW3, type FxRun } from "./w2-state-oracle.js";

export type BoxB = "on_file" | "none" | "other";
/** "other" (PR 2, rulings 16 and 20): it showed a number we don't have; stored like "blank". */
export type Box15 = Partial<Record<"IL" | "NY", "ein" | "blank" | "other">>;
export interface Filer {
  employeeId: number;
  runs: readonly FxRun[];
}

/** January 2027. */
export const day = (d: number) => `2027-01-${String(d).padStart(2, "0")}`;
export const noon = (env: Env222, d: number) => setClock(env, `${day(d)}T11:00:00Z`);
/** Filed on the 9th, first EIN on the 10th, recorded in the app on the 12th. */
export const FILED_ON = day(9);

/** No EIN on file, and filing ids that no w2_filed_figures id can equal by chance. */
export async function reset304b(env: Env222): Promise<void> {
  // First: the harness clock never goes back, so a test in 2028 would move every later login.
  vi.setSystemTime(new Date(`${day(6)}T11:00:00Z`));
  await reset299b(env);
  await setEin(env, null);
  await noon(env, 6);
  await insertFiling(env as never, { year: 2026, formType: "940" });
  for (const quarter of [1, 2, 3, 4]) {
    await insertFiling(env as never, { year: 2026, formType: "941", quarter, status: "filed" });
  }
  await env.t.pglite.exec("SELECT setval('tax_filings_id_seq', 500)");
}

/** The clock moved on its own (a login, the daily job): every session stays active. */
export const touch = (env: Env222) => setClock(env, new Date().toISOString());
/** One run of the daily job. */
export async function dailyJob(env: Env222): Promise<void> {
  await daily(env);
  await touch(env);
}

/** The first EIN is saved on the 10th, after the filing date; the clock then shows the 12th. */
export async function firstEin(env: Env222, ein = EIN_A): Promise<string> {
  await noon(env, 10);
  // Asked only when a W-2 was already given out; sent always.
  await saveEin(env, ein, "not_on_file");
  await noon(env, 12);
  return (await companyEin(env)) as string;
}

// ------------------------------------------------------------------ the filing

/** How box 15 of each state is filled: the answers, and the entered numbers' ciphertexts. */
export function idsOf(box15: Box15, entered: Readonly<Record<string, string>> = {}): Ids {
  const ids: Ids = {};
  for (const [state, answer] of Object.entries(box15)) {
    ids[state] = { source: answer === "ein" ? "ein_default" : null };
  }
  for (const [state, ct] of Object.entries(entered)) ids[state] = { source: "entered", ct };
  return ids;
}

export interface Answers {
  ein: BoxB;
  box15: Box15;
  entered?: Readonly<Record<string, string>>;
  year?: number;
  filedOn?: string;
}

const linesOf = (people: readonly Filer[], year: number) =>
  people.flatMap((p) => (year < 2026 ? [] : expLines(p.runs, year)));

/** What PR 2 refuses to record stops the test. */
function refuseImpossible(people: readonly Filer[], a: Answers, year: number): void {
  const states = new Set(linesOf(people, year).map((l) => l.state));
  const asked = ["IL", "NY"].filter((s) => states.has(s) && !(s in (a.entered ?? {})));
  expect(Object.keys(a.box15).sort(), "one answer per asked state").toEqual(asked);
  expect(Object.values(a.box15)).not.toContain(a.ein === "on_file" ? "other" : "ein");
}

interface StoredRow {
  employeeId: number;
  revision: number;
  source: "filed" | "corrected";
  einStatus: string;
  einCiphertext: string | null;
  ids: Ids;
  digestOf: string | null;
}

async function insertFiledRow(
  env: Env222,
  filing: { id: number; year: number; worksheetHash: string },
  p: Filer,
  r: StoredRow,
): Promise<void> {
  const figures = withEin(expFrozen(p.runs, filing.year, r.ids), r.digestOf);
  const box15 = expBox15(figures, r.ids);
  await env.t.pglite.query(
    `INSERT INTO w2_filed_figures (filing_id, revision, employee_id, tax_year, hash_version,
       boxes_hash, figures, box15_ciphertexts, worksheet_hash, source, legal_name, ssn_status,
       ein_status, ein_ciphertext)
     SELECT $1, $2, e.id, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9, e.legal_name, 'missing', $10, $11
       FROM employees e WHERE e.id = $12 AND e.tax_id IS NULL`,
    [
      filing.id,
      r.revision,
      filing.year,
      filing.year >= 2026 ? 2 : 1,
      hashOf(p.employeeId, filing.year, figures),
      JSON.stringify(figures),
      box15 === null ? null : JSON.stringify(box15),
      filing.worksheetHash,
      r.source,
      r.einStatus,
      r.einCiphertext,
      p.employeeId,
    ],
  );
}

/** The W-3 worksheet hash of these W-2s, worked out here. */
export const w3Hash = (people: readonly Filer[], year = 2026): string => {
  const w3 = expW3(
    year,
    people.map((p) => ({ runs: [...p.runs] })),
  );
  if (year >= 2026) return canonicalSha(w3);
  const { form, employeeCount } = w3;
  const boxes = Object.fromEntries(Object.entries(w3).filter(([k]) => /^box[1-6][A-Z]/.test(k)));
  return canonicalSha({ form, year, employeeCount, ...boxes });
};

/** The year is filed with the owner's answers (header). Returns the filing's id. */
export async function fileAnswered(
  env: Env222,
  people: readonly Filer[],
  a: Answers,
): Promise<number> {
  const year = a.year ?? 2026;
  const filedOn = a.filedOn ?? FILED_ON;
  refuseImpossible(people, a, year);
  const [original] = await storedEins(env);
  expect(original?.status, "no EIN was on file on the filing date").toBe("missing");
  const onFile = (await companyEin(env)) as string;

  const id = await filingId(env, year);
  const { worksheetHash } = await openFiling(env, id);
  expect(worksheetHash, "the W-3 the page shows").toBe(w3Hash(people, year));
  for (const p of people) {
    await insertFiledRow(env, { id, year, worksheetHash }, p, {
      employeeId: p.employeeId,
      revision: 1,
      source: "filed",
      einStatus: { on_file: "recorded", none: "missing", other: "not_recorded" }[a.ein],
      einCiphertext: a.ein === "on_file" ? onFile : null,
      ids: idsOf(a.box15, a.entered),
      digestOf: a.ein === "none" ? null : onFile,
    });
  }
  const { rows } = await env.t.pglite.query<{ due: string }>(
    `UPDATE tax_filings SET status = 'filed', filed_on = $2, filing_method = 'mail',
       filing_reference = 'SYNTH-299', updated_at = now() WHERE id = $1
     RETURNING due_date::text AS due`,
    [id, filedOn],
  );
  await env.t.pglite.query(
    `INSERT INTO audit_events (actor_id, action, entity, entity_id, before, after)
     VALUES ($1, 'tax_filing.file', 'tax_filing', $2, $3::jsonb, $4::jsonb)`,
    [
      env.admins.a,
      String(id),
      JSON.stringify({ status: "ready", dueDate: rows[0]?.due }),
      JSON.stringify({
        status: "filed",
        filedOn,
        filingMethod: "mail",
        filingReference: "SYNTH-299",
        w2Identities: {
          employees: people.length,
          incomplete: a.ein === "other" ? people.length : 0,
        },
        w2OwnerAnswers: { ein: a.ein, box15: a.box15 },
      }),
    ],
  );
  return id;
}

/**
 * Revision 2 as v1.40.0 writes it when the worksheet is corrected there: it
 * can't read the answer, so every asked state is back on the EIN of the year,
 * with the identities carried forward (`identitiesCarriedForward`).
 */
export async function correctedByOldImage(
  env: Env222,
  id: number,
  people: readonly Filer[],
  states: readonly ("IL" | "NY")[],
): Promise<void> {
  const { rows } = await env.t.pglite.query<{ digest: string | null; status: string; ct: string }>(
    `SELECT figures ->> 'einDigest' AS digest, ein_status AS status, ein_ciphertext AS ct
       FROM w2_filed_figures WHERE filing_id = $1 AND revision = 1 LIMIT 1`,
    [id],
  );
  const [first] = rows;
  const named = (await storedEins(env)).find((r) => r.ct && sha256(r.ct) === first?.digest);
  if (!first || !named) throw new Error("only a year with an EIN goes wrong in v1.40.0");
  const worksheetHash = w3Hash(people);
  for (const p of people) {
    await insertFiledRow(env, { id, year: 2026, worksheetHash }, p, {
      employeeId: p.employeeId,
      revision: 2,
      source: "corrected",
      einStatus: first.status,
      einCiphertext: first.ct,
      ids: Object.fromEntries(states.map((s) => [s, { source: "ein_default" }])),
      digestOf: named.ct,
    });
  }
  await env.t.pglite.query(
    `UPDATE tax_filings SET worksheet = $2::jsonb, worksheet_hash = $3 WHERE id = $1`,
    [
      id,
      JSON.stringify(
        expW3(
          2026,
          people.map((p) => ({ runs: [...p.runs] })),
        ),
      ),
      worksheetHash,
    ],
  );
}

// ------------------------------------------------------------------ what is stored

/** [state, source] of each line of one W-2 in one revision; the hash must agree. */
export async function filedLines(env: Env222, id: number, employeeId: number, revision = 1) {
  const { rows } = await env.t.pglite.query<{ figures: never; hash: string; year: number }>(
    `SELECT figures, boxes_hash AS hash, tax_year AS year FROM w2_filed_figures
      WHERE filing_id = $1 AND employee_id = $2 AND revision = $3`,
    [id, employeeId, revision],
  );
  const [row] = rows;
  if (!row) return null;
  expect(row.hash, "the stored hash covers the stored figures").toBe(
    hashOf(employeeId, row.year, row.figures),
  );
  const { stateLines } = row.figures as { stateLines: { state: string; stateIdSource: string }[] };
  return stateLines.map((l) => [l.state, l.stateIdSource]);
}

/** Every column of every row of `table`, without the ids and times in `skip`. */
export async function rowsOf(env: Env222, table: string, skip: string[] = []): Promise<string[]> {
  const { rows } = await env.t.pglite.query<{ j: string }>(
    `SELECT (to_jsonb(x) - $1::text[])::text AS j FROM ${table} x ORDER BY id`,
    [skip],
  );
  return rows.map((r) => r.j);
}

// ------------------------------------------------------------------ what the forms show

/** Box 15 as printed per state: an entered number, the nine digits of an EIN, or null = blank. */
export type Printed = Record<string, string | null>;
export interface Named extends Filer {
  name: string;
}

const EMPLOYER = [NAME, ADDRESS_OLD.line1, "Springfield, IL 62701"];
const NOBODY = { ssn: "", ein: "", employer: "", control: "", first: "", last: "", address: [] };

/** Every string of a W-2, one page per form: the same for Copies B, C, D and 2. */
export function w2Pages(p: Named, ein: string | null, ids: Printed, year = 2026): string[][] {
  const f = expFrozen(p.runs, year);
  const who = [...(ein === null ? [] : [ein]), ...EMPLOYER, String(p.employeeId)];
  return Array.from({ length: f.formCount }, (_, i) => [
    ...who,
    ...p.name.split(" "),
    ...formStrings(NOBODY, f, ids, i + 1).slice(6),
  ]);
}

/** Every string of the W-3 ("4" = a ticked box: kind of payer and kind of employer). */
export function w3Page(people: readonly Filer[], ein: string | null, ids: Printed): string[] {
  const w3 = expW3(
    2026,
    people.map((p) => ({ runs: [...p.runs] })),
  );
  const state = w3.box15State ?? null;
  const id = state === null || state === "X" ? null : (ids[state] ?? null);
  return [
    ...["4", "4", String(w3.w2FormCount)],
    ...(ein === null ? [] : [ein]),
    ...EMPLOYER,
    ...[w3.box1Wages, w3.box2FederalWithheld, w3.box3SsWages],
    ...[w3.box4SsTax, w3.box5MedicareWages, w3.box6MedicareTax],
    ...(state === null ? [] : [state]),
    ...(id === null ? [] : [id]),
    ...(state === null ? [] : [w3.box16StateWages, w3.box17StateTax]),
  ];
}

/** GET a PDF (200): the strings of its filled pages, and whether an employee copy says CORRECTED. */
export async function form(env: Env222, url: string, headers = env.admin) {
  const res = await pdf(env, url, headers);
  expect(res.statusCode, `${url} ${res.body.slice(0, 160)}`).toBe(200);
  const all = await pageStrings(res.rawPayload);
  return {
    pages: all.filter((p) => p.length > 0),
    corrected: (await markedPages(res.rawPayload)).length > 0,
  };
}
export const plain = (pages: string[][]) => ({ pages, corrected: false });
/** An employee packet: Copies B, C and 2 (the notice and instruction pages have no field). */
export const packetOf = (pages: string[][], corrected = false) => ({
  pages: [...pages, ...pages, ...pages],
  corrected,
});

/** Every form of the year at once; Copy D before the packet, which records a copy. */
export async function allForms(env: Env222, people: readonly Named[], year = 2026) {
  const out: Record<string, unknown> = { w3: await form(env, w3Url(year)) };
  for (const { employeeId, name } of people) {
    out[`${name}: Copy D`] = await form(env, copyD(employeeId, year));
    out[`${name}: packet`] = await form(env, packet(employeeId, year));
    out[`${name}: version 1`] = await form(env, versionD(employeeId, 1, year));
  }
  return out;
}
export function expForms(people: readonly Named[], ein: string | null, ids: Printed) {
  const out: Record<string, unknown> = { w3: plain([w3Page(people, ein, ids)]) };
  for (const p of people) {
    const w2 = w2Pages(p, ein, ids);
    out[`${p.name}: Copy D`] = plain(w2);
    out[`${p.name}: packet`] = packetOf(w2);
    out[`${p.name}: version 1`] = plain(w2);
  }
  return out;
}

/** The admin W-2 list: on hold or not, the number source per state, the issues about a state number. */
export async function onList(env: Env222, employeeId: number, year = 2026) {
  const row = await w2Row(env, employeeId, year);
  const lines = row.stateLines as { state: string; stateIdSource: string | null }[];
  const issues = row.issues as { code: string; severity: string; state?: string }[];
  return {
    blocked: row.blocked,
    sources: Object.fromEntries(lines.map((l) => [l.state, l.stateIdSource])),
    numbers: issues
      .filter((i) => i.code.includes("state_id"))
      .map((i) => `${i.severity} ${i.code} ${i.state}`)
      .sort(),
  };
}

/** An employee without a login, with `runs`. */
export async function person(env: Env222, name: string, runs: readonly FxRun[]): Promise<Named> {
  return { employeeId: await noLogin(env, name, runs), name, runs };
}

/** The filing's stored worksheet hash, and the one a correction would store now. */
export async function worksheetHashes(env: Env222, id: number): Promise<string[]> {
  const { worksheetHash } = await openFiling(env, id);
  return [worksheetHash, await previewHash(env as never, id)];
}
