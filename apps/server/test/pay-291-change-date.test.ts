/**
 * PAY-291 — a value changed on a later company-local day than the filing date
 * is not recorded (acceptance 5), and edits that land while the filing is
 * being recorded (acceptance 8). payroll-calc-auditor, fail-first against
 * 1defec1; the implementer may not edit this file. Synthetic data only.
 * Clock, time zones and moments: pay-291-harness.ts.
 *
 * Reading tested (S2.3): the day is the calendar day in config.appTz; a
 * change on the filing date itself counts as before the filing.
 *
 * PAY-299 PR 2 (rulings 2, 12, 13): an EIN changed after the filing date on
 * the company page is recorded as the one in force on that date. It is not
 * recorded only when an earlier release saved the change. PAY-304 ruling 1:
 * when it is the first EIN, the owner is asked, and answers "none" here.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Env } from "./pay-223-harness.js";
import {
  type FxEmp,
  type HookCall,
  insertFiling,
  openFiling,
  statementsOf,
  withTxHook,
} from "./pay-236-harness.js";
import {
  approveChange,
  asHeld,
  AT,
  boot291,
  denyChange,
  EIN_NEW,
  file291,
  FILED_ON,
  giveRuns,
  held,
  type Held,
  type IdRow,
  identity,
  idOf,
  idRows,
  NOT_RECORDED,
  open,
  patchEmployee,
  patchSsn,
  postFiledOn,
  putCompany,
  putEinBefore299,
  recorded,
  refusal,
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
  withdrawChange,
  moveClock,
} from "./pay-291-harness.js";
import { answer } from "./pay-304c-harness.js";
import { monthly } from "./w2-state-oracle.js";

const NAME_A = "Alder Synthetic";
const NAME_B = "Birch Synthetic";
const NAME_NEW = "Alder Newname";
const CHICAGO = "America/Chicago";

let env: Env;
let a: FxEmp;
let b: FxEmp;
/** Not paid in the year: never on this W-3. */
let outsider: FxEmp;

beforeAll(async () => {
  env = await boot291(AT.submit);
  a = await staff(env, { label: "Alder", ssn: SSN_A, login: true });
  b = await staff(env, { label: "Birch", ssn: SSN_B });
  outsider = await staff(env, { label: "Outsider", ssn: "900000084" });
}, 300_000);
afterAll(async () => env.close());

beforeEach(async () => {
  env.t.config.appTz = CHICAGO;
  await moveClock(env, AT.submit);
  await reset291(env);
  await storeSsn(env, a, sealed(env, SSN_A));
  await storeSsn(env, b, sealed(env, SSN_B));
  await storeName(env, a, NAME_A);
  await storeName(env, b, NAME_B);
  const run = monthly("2026-06", null, undefined, { grossCents: 123_435, fitCents: 6_410 });
  await giveRuns(env, a, [run]);
  await giveRuns(env, b, [run]);
});

/** The EIN belongs to every row, an SSN or name to one employee. */
type Path =
  | "admin PATCH"
  | "approved SSN request"
  | "approved name request"
  | "company PUT"
  | "company PUT before PAY-299";
const PATHS: Path[] = [
  "admin PATCH",
  "approved SSN request",
  "approved name request",
  "company PUT",
  "company PUT before PAY-299",
];
/** What was held before the change made by `change`. */
let einBefore: string | null;

/** Make the change at `at`; a request is submitted on January 18 with the opposite effective date. */
async function change(path: Path, at: string, later: boolean): Promise<void> {
  einBefore = (await held(env, a)).ein;
  const request = async (type: "tax_id" | "legal_name", value: string) => {
    await moveClock(env, AT.submit);
    const id = await submitChange(env, a, type, value, later ? "2026-12-01" : "2027-03-01");
    await moveClock(env, at);
    await approveChange(env, id);
  };
  if (path === "approved SSN request") return request("tax_id", SSN_NEW);
  if (path === "approved name request") return request("legal_name", NAME_NEW);
  await moveClock(env, at);
  if (path === "admin PATCH") return patchSsn(env, a, SSN_NEW);
  return path === "company PUT" ? putCompany(env, { ein: EIN_NEW }) : putEinBefore299(env, EIN_NEW);
}

/** The two rows the spec asks for after `path`, given what is held when filing. */
function expected(path: Path, later: boolean, ha: Held, hb: Held) {
  const asBefore = {
    ein_status: einBefore === null ? "missing" : "recorded",
    ein_ciphertext: einBefore,
  };
  const ein = !later
    ? {}
    : path === "company PUT"
      ? asBefore
      : path === "company PUT before PAY-299"
        ? UNKNOWN_EIN
        : {};
  const ssn = later && (path === "admin PATCH" || path === "approved SSN request");
  return [
    {
      ...asHeld(ha),
      ...ein,
      ...(ssn ? UNKNOWN_SSN : {}),
      ...(later && path === "approved name request" ? UNKNOWN_NAME : {}),
    },
    { ...asHeld(hb), ...ein },
  ];
}

async function fileAndCompare(path: Path, later: boolean): Promise<void> {
  const [ha, hb] = [await held(env, a), await held(env, b)];
  const value = {
    "admin PATCH": open(ha.ssn, env.t.config.encryptionKey),
    "approved SSN request": open(ha.ssn, env.t.config.encryptionKey),
    "approved name request": ha.name,
    "company PUT": open(ha.ein, env.t.config.encryptionKey),
    "company PUT before PAY-299": open(ha.ein, env.t.config.encryptionKey),
  }[path];
  expect([SSN_NEW, NAME_NEW, EIN_NEW]).toContain(value); // the edit did land
  await moveClock(env, AT.record);
  const asked = path === "company PUT" && later && einBefore === null;
  const sent = asked ? answer("none", {}, EIN_NEW) : undefined;
  const id = await file291(env, 2026, FILED_ON, sent);
  expect((await idRows(env, id)).map(identity)).toEqual(expected(path, later, ha, hb));
}

describe("5: the change day against the filing date (filed January 20, recorded January 22)", () => {
  const MOMENTS: [string, string, boolean][] = [
    ["the day before", AT.dayBefore, false],
    ["the same day", AT.sameDay, false],
    ["23:59:30 local on the filing date (the next day in UTC)", AT.lastMinute, false],
    ["00:00:30 local on the next day", AT.firstMinute, true],
    ["the day after", AT.dayAfter, true],
  ];
  it.each(MOMENTS.flatMap(([n, at, later]) => PATHS.map((p) => [p, n, at, later] as const)))(
    "%s, %s",
    async (path, _n, at, later) => {
      await change(path, at, later);
      await fileAndCompare(path, later);
    },
  );

  it.each(
    PATHS.flatMap((p) => [
      [p, "23:59:30 local on the filing date", "2027-01-20T22:59:30Z", false] as const,
      [
        p,
        "00:00:30 local on the next day (still the filing date in UTC)",
        "2027-01-20T23:00:30Z",
        true,
      ] as const,
    ]),
  )("Europe/Madrid: %s, %s", async (path, _n, at, later) => {
    env.t.config.appTz = "Europe/Madrid";
    await change(path, at, later);
    await fileAndCompare(path, later);
  });

  it.each([
    ["the EIN in force on the filing date", false],
    ["the EIN not recorded when an earlier release saved it", true],
  ])(
    "changed on both sides of the filing date: the SSN not recorded, %s",
    async (_n, before299) => {
      const saveEin = (ein: string) =>
        before299 ? putEinBefore299(env, ein) : putCompany(env, { ein });
      await change("admin PATCH", AT.dayBefore, false);
      await moveClock(env, AT.dayAfter);
      await patchSsn(env, a, "900000095");
      await moveClock(env, AT.dayBefore);
      await saveEin("00-0000003");
      const inForce = { ein_status: "recorded", ein_ciphertext: (await held(env, a)).ein };
      await moveClock(env, AT.dayAfter);
      await saveEin(EIN_NEW);
      await putCompany(env, {}); // the newest company event does not touch the EIN
      const [ha, hb] = [await held(env, a), await held(env, b)];
      await moveClock(env, AT.record);
      const id = await file291(env, 2026);
      expect((await idRows(env, id)).map(identity)).toEqual([
        { ...asHeld(ha), ...UNKNOWN_SSN, ...(before299 ? UNKNOWN_EIN : inForce) },
        { ...asHeld(hb), ...(before299 ? UNKNOWN_EIN : inForce) },
      ]);
    },
  );

  it.each([
    ["admin PATCH", AT.dayAfter, true],
    ["approved SSN request", AT.dayAfter, true],
    ["company PUT", AT.dayAfter, true],
    ["company PUT before PAY-299", AT.dayAfter, true],
    ["admin PATCH", AT.sameDay, false],
    ["company PUT", AT.sameDay, false],
  ] as [Path, string, boolean][])(
    "first entry of a missing value: %s at %s",
    async (path, at, later) => {
      if (path.startsWith("company PUT")) await storeEin(env, null);
      else await storeSsn(env, a, null);
      await change(path, at, later);
      await fileAndCompare(path, later);
    },
  );

  it("what is not a change of that field leaves it recorded: pending, denied and withdrawn requests, a mailing address, a company save without the EIN, another employee", async () => {
    await moveClock(env, AT.dayAfter);
    await denyChange(env, await submitChange(env, a, "tax_id", SSN_NEW, "2027-02-01"));
    await submitChange(env, a, "tax_id", SSN_NEW, "2027-02-01");
    await withdrawChange(env, a, await submitChange(env, a, "legal_name", NAME_NEW, "2027-02-01"));
    await submitChange(env, a, "legal_name", NAME_NEW, "2027-02-01");
    const mail = await patchEmployee(env, a, {
      mailingAddress: {
        line1: "1 Example Way",
        city: "Springfield",
        state: "IL",
        zip: "62701",
        country: "US",
      },
      effectiveFrom: "2027-01-21",
    });
    expect(mail.statusCode, mail.body).toBe(200);
    await putCompany(env, {});
    await patchSsn(env, outsider, "900000106");
    const ha = await held(env, a);
    await patchSsn(env, b, SSN_NEW);
    const hb = await held(env, b);
    await moveClock(env, AT.record);
    const id = await file291(env, 2026);
    expect((await idRows(env, id)).map(identity)).toEqual([
      asHeld(ha),
      { ...asHeld(hb), ...UNKNOWN_SSN },
    ]);
  });

  it("each W-3 has its own filing date: the same edit is before one filing and after the other", async () => {
    await giveRuns(env, a, [monthly("2025-06", null, undefined, { grossCents: 100_003 })]);
    await change("admin PATCH", AT.sameDay, false);
    const ha = await held(env, a);
    await moveClock(env, AT.record);
    const early = await file291(env, 2025, "2027-01-19");
    const late = await file291(env, 2026, "2027-01-20");
    expect([identity(await idOf(env, early, a)), identity(await idOf(env, late, a))]).toEqual([
      { ...asHeld(ha), ...UNKNOWN_SSN },
      asHeld(ha),
    ]);
  });

  it.each(["ssn", "ein"] as const)(
    "%s changed after the filing date and now unreadable: still refused",
    async (f) => {
      await change(f === "ssn" ? "admin PATCH" : "company PUT", AT.dayAfter, true);
      await moveClock(env, AT.record);
      const id = await insertFiling(env, { year: 2026 });
      const seen = await openFiling(env, id);
      if (f === "ssn") await storeSsn(env, a, sealed(env, "90000001"));
      else await storeEin(env, sealed(env, "90000001"));
      expect(refusal(await postFiledOn(env, id, seen))).toEqual({
        status: 409,
        error: "w2_not_ready",
        issues: [`${f}_unreadable`],
      });
      expect(await recorded(env, id)).toEqual(NOT_RECORDED);
    },
  );
});

describe("8: edits committed while the filing is being recorded", () => {
  /** Each edit with its event, as the write paths commit them: one SSN per path, a name, the EIN. */
  async function editAll(run: HookCall["run"]): Promise<void> {
    const at = AT.dayAfter;
    await run("UPDATE employees SET tax_id = $1, legal_name = $2 WHERE id = $3", [
      sealed(env, SSN_NEW),
      NAME_NEW,
      a.id,
    ]);
    await run("UPDATE employees SET tax_id = $1 WHERE id = $2", [sealed(env, "900000095"), b.id]);
    await run("UPDATE company SET ein = $1", [sealed(env, EIN_NEW)]);
    const audit =
      "INSERT INTO audit_events (actor_id, action, entity, entity_id, before, after, created_at) VALUES ('other-admin', $1, $2, $3, $4::jsonb, $5::jsonb, $6)";
    await run(audit, [
      "employee.set_tax_id",
      "employee",
      String(a.id),
      '{"taxIdMasked":"••••0017"}',
      '{"taxIdMasked":"••••0039"}',
      at,
    ]);
    await run(audit, [
      "company.update",
      "company",
      String(env.companyId),
      '{"legalName":"Example Corp","einMasked":"••••0001"}',
      '{"legalName":"Example Corp","einMasked":"••••0002"}',
      at,
    ]);
    const request =
      "INSERT INTO change_requests (employee_id, request_type, payload, effective_from, status, submitted_at, decided_by, decided_at, applied_at) VALUES ($1, $2, $3::jsonb, '2027-02-01', 'approved', $4, 'other-admin', $4, $4)";
    await run(request, [a.id, "legal_name", JSON.stringify({ legalName: NAME_NEW }), at]);
    await run(request, [b.id, "tax_id", JSON.stringify({ taxId: sealed(env, "900000095") }), at]);
  }

  const FIELDS = ["SSN by PATCH", "SSN by request", "name", "EIN row 1", "EIN row 2"] as const;

  /** Per field: the value held before the edit, not recorded, or anything else (NEW). */
  function kindsOf(rows: IdRow[], ha: Held, hb: Held): string[] {
    const [ra, rb] = rows;
    const got = [
      [ra?.ssn_ciphertext, ha.ssn],
      [rb?.ssn_ciphertext, hb.ssn],
      [ra?.legal_name, ha.name],
      [ra?.ein_ciphertext, ha.ein],
      [rb?.ein_ciphertext, hb.ein],
    ];
    const kind = (v: unknown, old: unknown): string => {
      if (v === old) return "old";
      return v === null ? "not recorded" : "NEW";
    };
    return got.map(([v, old], i) => `${FIELDS[i]}: ${kind(v, old)}`);
  }

  it("before ANY statement: each field is the value held before the edit, or not recorded; never the new one", async () => {
    await moveClock(env, AT.record);
    const id = await insertFiling(env, { year: 2026 });
    const seen = await openFiling(env, id);
    const [ha, hb] = [await held(env, a), await held(env, b)];
    const restore = async () => {
      await env.t.pglite.exec(
        `TRUNCATE w2_filed_figures; TRUNCATE change_requests CASCADE; DELETE FROM audit_events;
         UPDATE tax_filings SET status = 'ready', filed_on = NULL`,
      );
      await storeSsn(env, a, ha.ssn);
      await storeSsn(env, b, hb.ssn);
      await storeName(env, a, ha.name);
      await storeEin(env, ha.ein);
    };
    const total = (await statementsOf(env, () => postFiledOn(env, id, seen))).length;
    expect(total).toBeGreaterThan(5);
    const bad: unknown[] = [];
    const seenKinds = new Set<string>();
    // 0 = before the filing takes its lock.
    for (let at = 0; at < total; at += 1) {
      await restore();
      const res = await withTxHook(
        env,
        async ({ n, run }) => {
          if (n === at) await editAll(run);
        },
        () => postFiledOn(env, id, seen),
      );
      if (res.statusCode !== 200) {
        bad.push({ at, status: res.statusCode });
        continue;
      }
      const kinds = kindsOf(await idRows(env, id), ha, hb);
      for (const k of kinds) seenKinds.add(k);
      const wrong = kinds.filter((k) => k.endsWith("NEW"));
      if (wrong.length > 0) bad.push({ at, wrong });
    }
    expect(bad).toEqual([]);
    // Both outcomes occur for every field, so the sweep crossed every read.
    expect([...seenKinds].sort()).toEqual(
      FIELDS.flatMap((f) => [`${f}: not recorded`, `${f}: old`]).sort(),
    );
  }, 300_000);

  it("lock order: employees FOR SHARE in id order, then company FOR SHARE, then the change events and the name and address, then the insert", async () => {
    await moveClock(env, AT.record);
    const id = await insertFiling(env, { year: 2026 });
    const seen = await openFiling(env, id);
    const stmts = (await statementsOf(env, () => postFiledOn(env, id, seen))).map((s) =>
      s.toLowerCase().replaceAll('"', ""),
    );
    const first = (re: RegExp) => stmts.findIndex((s) => re.test(s));
    const people = first(/from employees\b[\s\S]*order by[\s\S]*\bid\b[\s\S]*for share/);
    const firm = first(/from company\b[\s\S]*for share/);
    // PAY-304: the history of the name and address is read in one statement with
    // the company row. It is also read for the checks before the lock; the last
    // read, before the insert, is the one that is stored (pay-304e-employer-race
    // proves that with a save in between). Every other read comes after the lock.
    const audits = stmts.map((s) => /\baudit_events\b(?![\s\S]*\bvalues\b)/.test(s));
    const employers = stmts.map((s, i) => audits[i] === true && /\bfrom company\b/.test(s));
    const events = stmts.findIndex((_s, i) => audits[i] === true && !employers[i]);
    const employer = employers.lastIndexOf(true);
    const requests = stmts
      .map((s) => /^(select|with)/.test(s) && /\bchange_requests\b/.test(s))
      .lastIndexOf(true);
    const insert = first(/insert into w2_filed_figures/);
    expect({
      employeesLocked: people > 0,
      companyAfterEmployees: firm > people,
      auditAfterLocks: events > firm,
      requestsAfterLocks: requests > firm,
      employerAfterLocks: employer > firm,
      insertLast: insert > events && insert > requests && insert > employer,
    }).toEqual({
      employeesLocked: true,
      companyAfterEmployees: true,
      auditAfterLocks: true,
      requestsAfterLocks: true,
      employerAfterLocks: true,
      insertLast: true,
    });
  });
});
