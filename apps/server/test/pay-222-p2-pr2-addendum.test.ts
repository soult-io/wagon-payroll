/**
 * PAY-222 part 2, PR 2 + PR 3 — the extra tests of the architect's addendum
 * (pay-222-part2-pr2-addendum.md section 7, 2026-12-22; the numbers in the
 * test names are its numbers): copies in force, when a release ends, notified
 * years, the stale worksheet hash, and the data the page needs. Numbers 4, 5
 * and 12 are in the in-force and endpoint suites, 15 in the warning suite.
 * payroll-calc-auditor, fail-first on 22d3f2b. Contract:
 * pay-222-p2-pr2-harness.ts. Synthetic data only.
 */

import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { writeStateId } from "../src/company/state-ids.js";
import { type Env222, markNotified, ROOT, run } from "./pay-222-harness.js";
import { allReadyMails, consoleOf, notices, readyMails } from "./pay-222-p2-pr1-harness.js";
import {
  bootPr2,
  CA_AMOUNTS,
  CA_ID,
  caRun,
  copyD,
  corruptNumber,
  filingRow,
  held,
  holdFor,
  mails,
  markFiled,
  NC,
  noLogin,
  online,
  openFiling,
  packet,
  paper,
  pdf,
  type Person,
  release,
  RELEASED_CA,
  removeNumber,
  resetPr2,
  TOO_LONG,
  typeNumber,
  w2Row,
} from "./pay-222-p2-pr2-harness.js";
import { frozenRows, furnRows, markedPages, pageStrings } from "./pay-223-harness.js";
import { enterStateId, get, insertRuns, list, setEin } from "./w2-state-harness.js";
import { st } from "./w2-state-oracle.js";

let env: Env222;
beforeAll(async () => {
  env = await bootPr2();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => resetPr2(env));

const furn = (id: number) => furnRows(env as never, id, 2026);

/** An online employee whose W-2 went out with the California number. */
async function holder(name = "Holly Holder"): Promise<Person> {
  await typeNumber(env);
  const p = await online(env, name, [caRun()]);
  await notices(env.deps);
  expect((await furn(p.employeeId)).map((r) => r.method)).toEqual(["portal_notice"]);
  return p;
}

const givePaper = (id: number) =>
  env.t.app.inject({
    method: "POST",
    url: `/api/admin/annual-forms/w2/${id}/furnished-on-paper?year=2026`,
    headers: env.admin,
  });

describe("a W-2 in force: printing, marking given, damaged copy", () => {
  it.each([
    ["removed", removeNumber],
    ["unreadable", corruptNumber],
  ] as const)(
    "1. number %s: the print packet shows the number, is not CORRECTED, and adds a row with the old hash and no new frozen version",
    async (_n, lose) => {
      const p = await holder();
      const [first] = await furn(p.employeeId);
      await lose(env);
      await release(env);
      const res = await pdf(env, packet(p.employeeId));
      expect(res.statusCode, res.body.slice(0, 80)).toBe(200);
      expect(await markedPages(res.rawPayload)).toEqual([]);
      expect((await pageStrings(res.rawPayload))[0]).toEqual(
        expect.arrayContaining(["CA", CA_ID, ...CA_AMOUNTS]),
      );
      expect((await furn(p.employeeId)).map((r) => [r.method, r.corrected, r.boxes_hash])).toEqual([
        ["portal_notice", false, first?.boxes_hash],
        ["admin_print", false, first?.boxes_hash],
      ]);
      expect((await frozenRows(env as never, p.employeeId)).length).toBe(1);
    },
  );

  it("2. 'given on paper' after the number was removed -> 200, not corrected, the old hash", async () => {
    const p = await holder();
    const [first] = await furn(p.employeeId);
    await removeNumber(env);
    await release(env);
    const res = await givePaper(p.employeeId);
    expect([res.statusCode, res.json()]).toEqual([200, { furnished: "paper", corrected: false }]);
    const last = (await furn(p.employeeId)).at(-1);
    expect([last?.method, last?.boxes_hash]).toEqual(["paper_handed", first?.boxes_hash]);
  });

  it("3. the stored copy fails its integrity check -> 409 w2_not_ready for the employee and the admin, not 500", async () => {
    const p = await holder();
    await removeNumber(env);
    await release(env);
    await env.t.pglite.exec(`
      ALTER TABLE w2_furnished_figures DISABLE TRIGGER USER;
      UPDATE w2_furnished_figures SET box15_ciphertexts = '{"CA":"enc:v1:tampered"}';
      ALTER TABLE w2_furnished_figures ENABLE TRIGGER USER;`);
    const mine = await pdf(env, "/api/my/w2/2026/pdf", p.session);
    const admin = await pdf(env, packet(p.employeeId));
    expect([mine.statusCode, mine.json().error]).toEqual([409, "w2_not_ready"]);
    expect([admin.statusCode, admin.json().error]).toEqual([409, "w2_not_ready"]);
    expect((await furn(p.employeeId)).length).toBe(1);
  });
});

describe("when a release ends, and when it does not", () => {
  const stateIdIssues = async (id: number) =>
    (await held(env, id))[1].filter((i) => i.includes("state_id"));

  it("6. New York released with no EIN, then the EIN is saved -> box 15 prints the 9 EIN digits", async () => {
    await setEin(env, null);
    const id = await noLogin(env, "Nia York", [run("2026-03", st("NY"))]);
    expect((await held(env, id))[0]).toBe(true);
    await release(env, "NY");
    expect(await stateIdIssues(id)).toEqual(["warn state_id_released NY"]);
    await setEin(env, "00-0000001");
    expect(await stateIdIssues(id)).toEqual([]);
    const res = await pdf(env, copyD(id));
    expect((await pageStrings(res.rawPayload))[0]).toEqual(
      expect.arrayContaining(["NY", "000000001"]),
    );
  });

  it("6. New York: a number that is too long is released, then removed -> box 15 uses the EIN", async () => {
    const id = await noLogin(env, "Nia York", [run("2026-03", st("NY"))]);
    await enterStateId(env, "NY", TOO_LONG);
    await release(env, "NY");
    await removeNumber(env, "NY");
    expect(await stateIdIssues(id)).toEqual([]);
    expect((await w2Row(env, id)).stateLines).toMatchObject([
      { state: "NY", stateIdSource: "ein_default" },
    ]);
  });

  it("7. a California number saved from 2027 does not end the 2026 release", async () => {
    const id = await noLogin(env, "Cal Held", [caRun()]);
    await release(env);
    const res = await env.t.app.inject({
      method: "PUT",
      url: "/api/admin/company/state-ids/CA",
      headers: env.admin,
      payload: { stateId: CA_ID, fromTaxYear: 2027 },
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(await held(env, id)).toEqual([false, [RELEASED_CA]]);
  });

  it("8. the same too-long number is saved again (nothing written) -> still released", async () => {
    const id = await noLogin(env, "Cal Held", [caRun()]);
    await holdFor(env, "state_id_too_long");
    await release(env);
    const saved = await writeStateId(
      env.t.db,
      env.t.config.encryptionKey,
      { companyId: env.companyId, stateCode: "CA", fromTaxYear: 2026 },
      TOO_LONG,
      env.admins.a,
    );
    expect(saved).toMatchObject({ status: 200, unchanged: true });
    expect(await held(env, id)).toEqual([false, [RELEASED_CA]]);
  });

  it("16. an employee with no California tax: held for a too-long number, then only the warning state_id_released", async () => {
    const id = await noLogin(env, "Zed Zero", [run("2026-03", st("CA"), 0)]);
    await holdFor(env, "state_id_too_long");
    expect(await held(env, id)).toEqual([true, ["block state_id_too_long CA"]]);
    await release(env);
    expect(await held(env, id)).toEqual([false, [RELEASED_CA]]);
  });
});

describe("a year already notified", () => {
  it("9. the mail step fails at the release -> the next daily tick sends the legal notice, once", async () => {
    await markNotified(env, [2026]);
    const a = await online(env, "Late Cal", [caRun()]);
    await env.t.pglite.exec(`
      CREATE OR REPLACE FUNCTION pr2_mail_fail() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'pr2 synthetic failure'; END $$;
      CREATE TRIGGER pr2_mail_fail BEFORE INSERT ON email_outbox
        FOR EACH ROW EXECUTE FUNCTION pr2_mail_fail();`);
    try {
      await consoleOf(() => release(env));
    } finally {
      await env.t.pglite.exec("DROP TRIGGER pr2_mail_fail ON email_outbox");
    }
    expect(await readyMails(env, a.userId)).toBe(0);
    await notices(env.deps, "2027-01-06");
    await notices(env.deps, "2027-01-07");
    const sent = await mails(env, a.userId, "w2_available");
    expect(sent.map((m) => m.subject.includes("IMPORTANT TAX RETURN DOCUMENT AVAILABLE"))).toEqual([
      true,
    ]);
  });

  it("10. a coworker already given the W-2 on paper, with no queued notice, gets no mail", async () => {
    await typeNumber(env, "12345678", "MD");
    const p = await paper(env, "Pat Given", [run("2026-03", st("MD"))]);
    expect((await givePaper(p.employeeId)).statusCode).toBe(200);
    await markNotified(env, [2026]);
    const a = await online(env, "Late Cal", [caRun()]);
    await release(env);
    await notices(env.deps, "2027-01-06");
    expect((await allReadyMails(env)).map((m) => m.userId)).toEqual([a.userId]);
  });
});

describe("the worksheet hash the page loaded before the release", () => {
  it("11. mark filed with it -> 409 worksheet_changed; after a reload -> 200", async () => {
    await noLogin(env, "Cal Held", [caRun()]);
    const id = await filingRow(env);
    const { worksheetHash } = await openFiling(env, id);
    await release(env);
    const stale = await env.t.app.inject({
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
    expect([stale.statusCode, stale.json().error]).toEqual([409, "worksheet_changed"]);
    expect((await markFiled(env, id)).statusCode).toBe(200);
  });
});

describe("stateNumberGiven on the admin W-2 list", () => {
  const given = async (year = 2026) =>
    ((await list(env, year)).json as unknown as { stateNumberGiven: unknown }).stateNumberGiven;

  it("13. kept, changed and first W-2s, the same before and after the release; no number or digest in the body", async () => {
    const kept = await holder("Holly Kept");
    const changed = await online(env, "Chad Changed", [caRun("2026-04")]);
    expect((await givePaper(changed.employeeId)).statusCode).toBe(200);
    await insertRuns(env, changed.employeeId, [run("2026-06", st("CA"), 2_500)]);
    await noLogin(env, "Fay First", [caRun("2026-05")]);
    expect(await given()).toEqual([]); // the number is on file: no state-ID issue
    await removeNumber(env);
    expect(kept.employeeId).toBeLessThan(changed.employeeId);
    const want = [
      { state: "CA", employeeId: kept.employeeId, otherChange: false },
      { state: "CA", employeeId: changed.employeeId, otherChange: true },
    ];
    expect(await given()).toEqual(want);
    const heldBody = (await list(env, 2026)).body;
    await release(env); // no tick yet, so no corrected copy went out
    expect(await given()).toEqual(want);
    for (const body of [heldBody, (await list(env, 2026)).body]) {
      expect(body).not.toMatch(/[0-9a-f]{64}|enc:v1/i);
      expect(body).not.toContain(CA_ID);
    }
  });

  it("13. [] for 2025", async () => {
    await noLogin(env, "Old Year", [run("2025-03", st("CA"))]);
    expect(await given(2025)).toEqual([]);
  });
});

describe("the state account numbers page", () => {
  const page = async () => {
    const res = await get(env, "/api/admin/company/state-ids");
    expect(res.statusCode, res.body).toBe(200);
    return res.json() as Record<string, unknown>;
  };
  const RELEASED = { stateCode: "CA", taxYear: 2026, reason: "released" };

  it("14. needed: 'released' for the released state, the old reasons for others; once filed only the released entry stays", async () => {
    await noLogin(env, "Cal Held", [caRun()]);
    await noLogin(env, "Nora Zero", [run("2026-05", NC, 0)]);
    expect((await page()).needed).toEqual([
      { stateCode: "CA", taxYear: 2026, reason: "tax_withheld" },
      { stateCode: "NC", taxYear: 2026, reason: "wages_only" },
    ]);
    await release(env);
    expect((await page()).needed).toEqual([
      { ...RELEASED, filed: false, releasedNoRecord: 1 },
      { stateCode: "NC", taxYear: 2026, reason: "wages_only" },
    ]);
    expect((await markFiled(env, await filingRow(env))).statusCode).toBe(200);
    expect((await page()).needed).toEqual([{ ...RELEASED, filed: true, releasedNoRecord: 1 }]);
  });

  it("amendment 2. releasedNoRecord: three released W-2s, one of them given out -> 2, a count only", async () => {
    await online(env, "Cal Online", [caRun()]); // given online by the notice step
    await paper(env, "Pat Paper", [caRun("2026-04")]); // told, but nothing given yet
    await noLogin(env, "Nell Nologin", [caRun("2026-05")]);
    await release(env);
    const { needed } = await page();
    expect(needed).toEqual([{ ...RELEASED, filed: false, releasedNoRecord: 2 }]);
  });

  it("14. furnishedBlank: one copy with the number and one blank -> furnished 2, of which 1 blank", async () => {
    await holder();
    await removeNumber(env);
    await online(env, "Ned Blank", [caRun("2026-04")]);
    await release(env);
    const p = await page();
    const count = (employees: number) => [{ stateCode: "CA", taxYear: 2026, employees }];
    expect([p.furnished, p.furnishedBlank]).toEqual([count(2), count(1)]);
  });

  it("4.4 unreadable and hasEin: saved rows that do not decrypt, and whether the company has an EIN", async () => {
    await typeNumber(env);
    expect(await page()).toMatchObject({ unreadable: [], hasEin: true });
    await corruptNumber(env);
    await setEin(env, null);
    expect(await page()).toMatchObject({
      unreadable: [{ stateCode: "CA", fromTaxYear: 2026 }],
      hasEin: false,
    });
  });
});

describe("17 (data part). stateIdHolds groups the rows for the page, the email and the release", () => {
  type Row = { employeeId: number; issues: { code: string; severity: string; state?: string }[] };
  type Given = { state: string; employeeId: number; otherChange: boolean };
  async function holds(rows: Row[], given: Given[] = []): Promise<unknown> {
    const mod = (await import(resolve(ROOT, "packages/shared/src/index.ts"))) as {
      stateIdHolds?: (r: Row[], g: Given[]) => unknown;
    };
    if (!mod.stateIdHolds) throw new Error("@payroll/shared has no stateIdHolds");
    return mod.stateIdHolds(rows, given);
  }
  const block = (code: string, state?: string) => ({
    code,
    severity: "block",
    ...(state ? { state } : {}),
  });
  const row = (employeeId: number, ...issues: Row["issues"]): Row => ({ employeeId, issues });

  it("ready, waiting (another state too), kept and other", async () => {
    const ca = block("missing_state_id", "CA");
    const nc = block("missing_state_id", "NC");
    const got = await holds(
      [
        row(1, ca),
        row(2, ca, nc),
        row(3, ca),
        row(4, ca, block("ssn_unreadable")),
        row(5, ca), // its given copy has another change: it is released
        row(6, block("ssn_unreadable")),
        row(7, { code: "state_id_released", severity: "warn", state: "CA" }),
      ],
      [
        { state: "CA", employeeId: 3, otherChange: false },
        { state: "CA", employeeId: 5, otherChange: true },
      ],
    );
    expect(got).toEqual([
      {
        state: "CA",
        reason: "missing_state_id",
        ready: [1, 5],
        waiting: [2],
        kept: [3],
        other: [4],
      },
      { state: "NC", reason: "missing_state_id", ready: [], waiting: [2], kept: [], other: [] },
    ]);
  });

  it("only a W-2 that stays in force: the state is still listed, so the button shows", async () => {
    const got = await holds(
      [row(3, block("state_id_unreadable", "CA"))],
      [{ state: "CA", employeeId: 3, otherChange: false }],
    );
    expect(got).toEqual([
      { state: "CA", reason: "state_id_unreadable", ready: [], waiting: [], kept: [3], other: [] },
    ]);
  });
});
