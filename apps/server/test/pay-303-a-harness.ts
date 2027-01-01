/**
 * PAY-303, part A — helpers of the independent test author. Once "Recompute
 * worksheet" stored other details of an employee's W-2 (boxes 1 to 6, state
 * lines, EIN) in the record of a filed year, nobody can tell which W-2 SSA has:
 * the error can be in the first record, or a Form W-2c was filed (2026 General
 * Instructions for Forms W-2 and W-3, p. 27 and 28,
 * https://www.irs.gov/pub/irs-pdf/iw2w3.pdf). So the employee gets no new W-2.
 * Test-only; the implementer may not edit this file. Synthetic data only.
 *
 * People, amounts and days: pay-317-harness.ts. By hand:
 *   MARCH                  box 1 5,123.47   the first record, January 12, 2027
 *   MARCH + JUNE           box 1 6,123.47   the second one, January 15
 *   MARCH + JUNE + AUGUST  box 1 8,123.47
 */

import { expect } from "vitest";
import { frozenRows } from "./pay-223-harness.js";
import { filedRows, recompute } from "./pay-236-harness.js";
import { COURTESY, got } from "./pay-295-harness.js";
import type { Frozen299 } from "./pay-299-harness.js";
import { hashWith } from "./pay-304e-harness.js";
import {
  addRuns,
  answer,
  download,
  type fileEinNotRecorded,
  fileIt,
  JUNE,
  MARCH,
  mismatch,
  named,
  notSent,
  type Person,
  voidPay,
  withdraw,
} from "./pay-316-harness.js";
import {
  ASK,
  AUGUST,
  cannot,
  type Env317,
  methodsOf,
  nothing,
  offered,
  pastGuard,
  plainCopyD,
  refusesBoth,
  said,
} from "./pay-317-harness.js";
import { bothRefuse, rowOf, thenFiled } from "./pay-317-i-harness.js";
import { consentViaApi } from "./w2-consent-fixture.js";
import type { FxRun } from "./w2-state-oracle.js";

export const BOTH = [MARCH, JUNE];
/** The reason that sends the owner to support. */
export const DIFFERENT = "w2_revisions_differ";

// ------------------------------------------------------------------ the record of the filing

/** Box 1 of `p` in every revision, in cents; null: not in it. */
export async function onRecord(env: Env317, id: number, p: Person): Promise<(number | null)[]> {
  const rows = await filedRows(env as never, id);
  const last = Math.max(...rows.map((r) => r.revision));
  return Array.from({ length: last }, (_, i) => {
    const row = rows.find((r) => r.revision === i + 1 && r.employee_id === p.employeeId);
    return row?.figures.box1Cents ?? null;
  });
}

/** Filed on the 12th, JUNE added on the 14th, and stored as revision 2 on the 15th. */
export async function storedWithJune(
  env: Env317,
  p: Person,
  filing: typeof fileEinNotRecorded = fileIt,
): Promise<number> {
  const id = await thenFiled(env, p, [JUNE], filing);
  await recompute(env as never, id);
  expect(await onRecord(env, id, p)).toEqual([512_347, 612_347]);
  return id;
}

/** What happens after revision 2. `isNow`: her W-2 of now is the latest one on record. */
export interface Next {
  name: string;
  revision: number;
  isNow: boolean;
  runs: FxRun[];
  make(env: Env317, p: Person, id: number): Promise<unknown>;
}
export const NEXT: Next[] = [
  {
    name: "her W-2 is the one of the second record",
    revision: 2,
    isNow: true,
    runs: BOTH,
    make: async () => undefined,
  },
  {
    name: "her pay is the one of the first record again",
    revision: 2,
    isNow: false,
    runs: [MARCH],
    make: (env, p) => voidPay(env, p, JUNE),
  },
  {
    name: "her pay and the record are the first ones again",
    revision: 3,
    isNow: true,
    runs: [MARCH],
    make: async (env, p, id) => {
      await voidPay(env, p, JUNE);
      await recompute(env as never, id);
      expect(await onRecord(env, id, p)).toEqual([512_347, 612_347, 512_347]);
    },
  },
  {
    name: "her pay changed once more",
    revision: 2,
    isNow: false,
    runs: [...BOTH, AUGUST],
    make: (env, p) => addRuns(env, p, [AUGUST]),
  },
];

/**
 * The filing's first record becomes revision 2, and revision 1 is a copy of it.
 * `change` alters the figures of `p` in `revision`, with the hash of the
 * altered figures; `hash` puts another one on the row instead.
 */
export async function twoRecords(
  env: Env317,
  id: number,
  p: Person,
  change: (f: Frozen299) => Frozen299 = (f) => f,
  { revision = 1, hash }: { revision?: 1 | 2; hash?: string } = {},
): Promise<void> {
  const row = (await filedRows(env as never, id)).find((r) => r.employee_id === p.employeeId);
  if (row === undefined) throw new Error("the employee is not in the filing");
  const figures = change(structuredClone(row.figures) as Frozen299);
  const boxesHash = hash ?? hashWith(p.employeeId, row.tax_year, figures);
  const columns = `filing_id, employee_id, tax_year, hash_version, worksheet_hash, legal_name,
    ssn_status, ssn_ciphertext, ein_status, ein_ciphertext, boxes_hash, figures, box15_ciphertexts`;
  await pastGuard(
    env,
    "w2_filed_figures",
    `UPDATE w2_filed_figures SET revision = 2, source = 'corrected' WHERE filing_id = ${id};
     INSERT INTO w2_filed_figures (revision, source, ${columns})
       SELECT 1, 'filed', ${columns} FROM w2_filed_figures WHERE filing_id = ${id};
     UPDATE w2_filed_figures
        SET figures = '${JSON.stringify(figures)}'::jsonb, boxes_hash = '${boxesHash}'
      WHERE filing_id = ${id} AND employee_id = ${p.employeeId} AND revision = ${revision}`,
  );
}

// ------------------------------------------------------------------ what she got

const W2_MAIL = /^w2_(available|changed)/;
/**
 * Every copy, stored figure, email about a W-2 of hers, and event about a copy.
 * The courtesy email that a W-2 will come on paper gives out none.
 */
export async function record(env: Env317, p: Person) {
  const { rows } = await env.t.pglite.query<{ a: string }>(
    `SELECT action AS a FROM audit_events
      WHERE entity = 'employee' AND entity_id = $1 AND action LIKE 'w2\\_furnishing%' ORDER BY id`,
    [String(p.employeeId)],
  );
  return {
    copies: await methodsOf(env, p),
    figures: (await frozenRows(env as never, p.employeeId)).length,
    mails: (await got(env, p)).mails.filter((m) => W2_MAIL.test(m) && m !== COURTESY),
    events: rows.map((r) => r.a),
  };
}
export const NONE = { copies: [], figures: 0, mails: [], events: [] };

/** `act` gives her nothing: no copy, no figures, no email about a W-2, no event. */
export async function givesHerNothing(
  env: Env317,
  p: Person,
  act: () => Promise<unknown>,
): Promise<void> {
  const before = await record(env, p);
  await act();
  expect(await record(env, p)).toEqual(before);
}
export async function agrees(env: Env317, p: Person): Promise<void> {
  const res = await consentViaApi(env.t, p.session);
  expect(res.statusCode, res.body).toBe(200);
}
export async function agreesAgain(env: Env317, p: Person): Promise<void> {
  await withdraw(env, p);
  await agrees(env, p);
}

// ------------------------------------------------------------------ what the owner sees

/** Her entry of the list of those whose W-2 differs from the filing. */
export const refused = (p: Person, o: Parameters<typeof cannot>[2] = {}) =>
  cannot(p, DIFFERENT, { revision: 2, ...o });

/** Somebody without a W-2: no route gives her one, nothing is written, and support is the way. */
export async function noFirstW2(
  env: Env317,
  p: Person,
  o: { isElectronic: boolean; revision?: number },
): Promise<void> {
  const { isElectronic, revision = 2 } = o;
  await bothRefuse(env, p);
  await refusesBoth(env, p, { error: DIFFERENT }, ASK, revision);
  const res = await nothing(env, () => download(env, p));
  expect(answer(res)[0], "download").toBeGreaterThanOrEqual(400);
  expect(await offered(env, p)).toEqual(refused(p, { revision }));
  expect(await mismatch(env, p)).toBe("differs");
  expect(await notSent(env)).toEqual(isElectronic ? [named(p, "differs")] : []);
  expect(await rowOf(env, p)).toMatchObject({ corrected: false, correctionToFurnish: false });
  expect(said(await plainCopyD(env, p)), "Copy D").toEqual([200, "PDF"]);
}
