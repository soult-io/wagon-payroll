/**
 * PAY-291 — a worksheet correction carries the filed identity forward and
 * never reads today's values (acceptance 6), and the backfill of a filing
 * from an earlier release knows no identity (acceptance 7).
 * payroll-calc-auditor, fail-first against 1defec1; the implementer may not
 * edit this file. Synthetic data only.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { backfillFiledW2Figures } from "../src/filings/w2-filed.js";
import { deps, type Env } from "./pay-223-harness.js";
import {
  addRun,
  filedText,
  type FxEmp,
  insertLegacyFiled,
  recompute,
  voidPaid,
} from "./pay-236-harness.js";
import {
  ALL_UNKNOWN,
  approveChange,
  asHeld,
  AT,
  boot291,
  EIN_NEW,
  file291,
  giveRuns,
  held,
  type Held,
  identity,
  idOf,
  idRows,
  patchSsn,
  putCompany,
  putEinBefore299,
  reset291,
  sealed,
  SSN_A,
  SSN_B,
  SSN_NEW,
  staff,
  storeEin,
  storeName,
  storeSsn,
  submitChange,
  UNKNOWN_EIN,
  UNKNOWN_NAME,
  UNKNOWN_SSN,
  moveClock,
} from "./pay-291-harness.js";
import { type FxRun, monthly } from "./w2-state-oracle.js";

const run = (month: string, grossCents = 123_435): FxRun =>
  monthly(month, null, undefined, { grossCents, fitCents: 6_410 });
const NAME_A = "Cedar Synthetic";
const NAME_B = "Dogwood Synthetic";
const MISSING = {
  ssn_status: "missing",
  ssn_ciphertext: null,
  ein_status: "missing",
  ein_ciphertext: null,
};

let env: Env;
let a: FxEmp;
let b: FxEmp;

beforeAll(async () => {
  env = await boot291(AT.submit);
  a = await staff(env, { label: "Cedar", ssn: SSN_A, login: true });
  b = await staff(env, { label: "Dogwood", ssn: SSN_B });
}, 300_000);
afterAll(async () => env.close());

beforeEach(async () => {
  await moveClock(env, AT.sameDay);
  await reset291(env);
  await storeSsn(env, a, sealed(env, SSN_A));
  await storeSsn(env, b, sealed(env, SSN_B));
  await storeName(env, a, NAME_A);
  await storeName(env, b, NAME_B);
  await giveRuns(env, a, [run("2026-05"), run("2026-06")]);
  await giveRuns(env, b, [run("2026-05", 200_001), run("2026-06", 200_001)]);
});

/** Change A's SSN and name and the EIN through the write paths, on January 21. */
async function editIdentity(saveEin = () => putCompany(env, { ein: EIN_NEW })): Promise<void> {
  await moveClock(env, AT.dayAfter);
  await patchSsn(env, a, SSN_NEW);
  await approveChange(env, await submitChange(env, a, "legal_name", "Cedar Newname", "2027-02-01"));
  await saveEin();
}

/** A filing as an earlier release left it, with no figures. */
const legacy = async (emps: FxEmp[], year: number) => (await insertLegacyFiled(env, emps, year)).id;

describe("6: recompute", () => {
  it("after an SSN, name and EIN edit: revision 2 carries revision 1's identity, revision 1 is byte-identical", async () => {
    const [ha, hb] = [await held(env, a), await held(env, b)];
    const id = await file291(env, 2026);
    const one = await filedText(env);
    await editIdentity();
    expect(await held(env, a)).not.toEqual(ha);
    await voidPaid(env, b, "2026-05-25");
    await recompute(env, id);
    const rows = await idRows(env, id, 2);
    expect(rows.map((r) => [r.employee_id, r.source])).toEqual([
      [a.id, "corrected"],
      [b.id, "corrected"],
    ]);
    expect(rows.map(identity)).toEqual([asHeld(ha), asHeld(hb)]);
    expect(await filedText(env, "revision = 1")).toBe(one);
  });

  it("only the identity changed: no revision, also after a correction and after the same request again", async () => {
    const id = await file291(env, 2026);
    expect((await idOf(env, id, a)).ssn_status).toBe("recorded");
    await editIdentity();
    await recompute(env, id);
    await recompute(env, id);
    expect((await idRows(env, id)).map((r) => r.revision)).toEqual([1, 1]);
    await voidPaid(env, b, "2026-05-25");
    await recompute(env, id);
    await patchSsn(env, b, "900000095");
    await recompute(env, id);
    expect((await idRows(env, id)).map((r) => r.revision)).toEqual([1, 1, 2, 2]);
  });

  it("an employee added by the correction: SSN and name not recorded, the filing's EIN carried; the next revision keeps that", async () => {
    const ha = await held(env, a);
    const id = await file291(env, 2026);
    await putCompany(env, { ein: EIN_NEW });
    const c = await staff(env, { label: "Elm", ssn: "900000106", runs: [run("2026-07")] });
    const added = {
      ...UNKNOWN_NAME,
      ...UNKNOWN_SSN,
      ein_status: "recorded",
      ein_ciphertext: ha.ein,
    };
    await recompute(env, id);
    expect(identity(await idOf(env, id, c, 2))).toEqual(added);
    expect(identity(await idOf(env, id, a, 2))).toEqual(asHeld(ha));
    await addRun(env, c, run("2026-08"));
    await recompute(env, id);
    expect(identity(await idOf(env, id, c, 3))).toEqual(added);
  });

  it("an employee gone in revision 2 and back in revision 3: SSN and name from revision 1", async () => {
    const ha = await held(env, a);
    const id = await file291(env, 2026);
    await voidPaid(env, a, "2026-05-25");
    await voidPaid(env, a, "2026-06-25");
    await recompute(env, id);
    expect((await idRows(env, id, 2)).map((r) => r.employee_id)).toEqual([b.id]);
    await editIdentity();
    await addRun(env, a, run("2026-07"));
    await recompute(env, id);
    expect(identity(await idOf(env, id, a, 3))).toEqual(asHeld(ha));
  });

  /** A revision 2 with its own identity: no write path makes one, so it is inserted directly. */
  async function insertRevision2(id: number, e: FxEmp, h: Held): Promise<void> {
    await env.t.pglite.query(
      `INSERT INTO w2_filed_figures (filing_id, revision, employee_id, tax_year, hash_version,
         boxes_hash, figures, box15_ciphertexts, worksheet_hash, source,
         legal_name, ssn_status, ssn_ciphertext, ein_status, ein_ciphertext)
       SELECT filing_id, 2, employee_id, tax_year, hash_version, boxes_hash, figures,
         box15_ciphertexts, worksheet_hash, 'corrected', $3, 'recorded', $4, 'recorded', $5
         FROM w2_filed_figures WHERE filing_id = $1 AND employee_id = $2 AND revision = 1`,
      [id, e.id, h.name, h.ssn, h.ein],
    );
  }

  it("revisions that differ: name and SSN from the newest revision that holds the employee, the EIN from the latest revision for everyone", async () => {
    const ha = await held(env, a);
    const id = await file291(env, 2026);
    const two = { name: "Dogwood Second", ssn: sealed(env, SSN_NEW), ein: sealed(env, EIN_NEW) };
    await insertRevision2(id, b, two); // revision 2 holds B only
    await addRun(env, a, run("2026-07"));
    await recompute(env, id);
    expect((await idRows(env, id, 3)).map(identity)).toEqual([
      { ...asHeld(ha), ein_ciphertext: two.ein },
      asHeld(two),
    ]);
  });

  it("filed with an SSN and the EIN missing, both entered later: the correction still says missing", async () => {
    await storeSsn(env, a, null);
    await storeEin(env, null);
    const id = await file291(env, 2026);
    await editIdentity();
    await addRun(env, a, run("2026-07"));
    await recompute(env, id);
    expect(identity(await idOf(env, id, a, 2))).toEqual({ legal_name: NAME_A, ...MISSING });
  });

  it("not recorded at filing (changed the day after, the EIN by an earlier release): the correction stays not recorded although today's values are readable", async () => {
    await editIdentity(() => putEinBefore299(env, EIN_NEW));
    const id = await file291(env, 2026);
    await addRun(env, a, run("2026-07"));
    await recompute(env, id);
    expect((await idRows(env, id, 2)).map(identity)).toEqual([
      ALL_UNKNOWN,
      { ...asHeld(await held(env, b)), ...UNKNOWN_EIN },
    ]);
  });

  it("the same with the EIN changed on the company page (PAY-299): the EIN in force on the filing date is kept by the correction", async () => {
    const { ein } = await held(env, b);
    await editIdentity();
    const id = await file291(env, 2026);
    await addRun(env, a, run("2026-07"));
    await recompute(env, id);
    const filed = { ein_status: "recorded", ein_ciphertext: ein };
    expect((await idRows(env, id, 2)).map(identity)).toEqual([
      { ...ALL_UNKNOWN, ...filed },
      { ...asHeld(await held(env, b)), ...filed },
    ]);
  });

  it("a filing with no earlier revision: all not recorded, although another filing holds these employees", async () => {
    await giveRuns(env, a, [run("2025-06")]);
    const other = await file291(env, 2025);
    expect((await idOf(env, other, a)).ssn_status).toBe("recorded");
    await giveRuns(env, a, [run("2026-09")]);
    a.runs = [run("2026-05"), run("2026-06"), run("2026-09")] as never;
    const id = await legacy([b], 2026);
    await recompute(env, id);
    const rows = await idRows(env, id);
    expect(rows.map((r) => [r.revision, r.employee_id, r.source])).toEqual([
      [1, a.id, "corrected"],
      [1, b.id, "corrected"],
    ]);
    expect(rows.map(identity)).toEqual([ALL_UNKNOWN, ALL_UNKNOWN]);
  });

  it("today's SSN and EIN unreadable: the correction is still saved, with the filed identity", async () => {
    const [ha, hb] = [await held(env, a), await held(env, b)];
    const id = await file291(env, 2026);
    await storeSsn(env, a, "not a number");
    await storeEin(env, "not a number");
    await addRun(env, b, run("2026-07"));
    await recompute(env, id);
    expect((await idRows(env, id, 2)).map(identity)).toEqual([asHeld(ha), asHeld(hb)]);
  });
});

describe("7: backfill of a W-2/W-3 filed by an earlier release", () => {
  it("current SSN, name and EIN on file and no change logged: not recorded; a later correction keeps that", async () => {
    await giveRuns(env, a, [run("2025-06")]);
    const id = await legacy([a], 2025);
    const events = await env.t.pglite.query(
      "SELECT 1 FROM audit_events UNION ALL SELECT 1 FROM change_requests",
    );
    expect(events.rows).toEqual([]);
    expect(await backfillFiledW2Figures(deps(env))).toMatchObject({ frozen: 1, failed: 0 });
    const rows = await idRows(env, id);
    expect(rows.map((r) => [r.revision, r.employee_id, r.source])).toEqual([
      [1, a.id, "reconstructed"],
    ]);
    expect(rows.map(identity)).toEqual([ALL_UNKNOWN]);
    await recompute(env, id);
    expect(await idRows(env, id)).toHaveLength(1);
    await addRun(env, a, run("2025-07"));
    await recompute(env, id);
    expect(identity(await idOf(env, id, a, 2))).toEqual(ALL_UNKNOWN);
  });
});
