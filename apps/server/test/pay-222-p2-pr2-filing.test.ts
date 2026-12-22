/**
 * PAY-222 part 2, PR 3 (and R7) — the W-3 PDF and "mark filed" once the only
 * blocks left are released; every other block still refuses. Filed 2025 data
 * stays byte-identical (scenario class b). payroll-calc-auditor, fail-first
 * on 22d3f2b. Contract and sources: pay-222-p2-pr2-harness.ts.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type Env222, markNotified, run, setPii, UNREADABLE } from "./pay-222-harness.js";
import { allReadyMails, notices } from "./pay-222-p2-pr1-harness.js";
import {
  bootPr2,
  caRun,
  ciphertext,
  filingRow,
  holdFor,
  markFiled,
  NC,
  noLogin,
  online,
  openFiling,
  pdf,
  postRelease,
  type Reason,
  REASONS,
  release,
  resetPr2,
  typeNumber,
  w3Url,
  yearMismatch,
} from "./pay-222-p2-pr2-harness.js";
import { expBox15, expFrozen, expHash, type Ids, keysOf } from "./pay-223-harness.js";
import { filedRows, filedText } from "./pay-236-harness.js";
import { enterStateId, insertRuns, list } from "./w2-state-harness.js";
import { canonicalSha, expBoxes, expW3, hashV1, st } from "./w2-state-oracle.js";

let env: Env222;
beforeAll(async () => {
  env = await bootPr2();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => resetPr2(env));

const status = async (id: number): Promise<string | undefined> =>
  (
    await env.t.pglite.query<{ status: string }>("SELECT status FROM tax_filings WHERE id = $1", [
      id,
    ])
  ).rows[0]?.status;

/** W-3 PDF and mark filed both refuse with exactly `issues`; the row stays open. */
async function bothRefuse(id: number, issues: string[]): Promise<void> {
  const w3 = await pdf(env, w3Url());
  expect([w3.statusCode, w3.json()]).toEqual([409, { error: "w2_not_ready", issues }]);
  const filed = await markFiled(env, id);
  expect(filed.statusCode, filed.body).toBe(409);
  expect(filed.json()).toMatchObject({ error: "w2_not_ready", issues });
  expect(await status(id)).toBe("ready");
  expect(await filedRows(env as never)).toEqual([]);
}

describe("PR 3: only released blocks left", () => {
  it.each(REASONS)(
    "%s: W-3 PDF 200, mark filed 200; the figures as filed have no source, digest or ciphertext for CA",
    async (reason: Reason) => {
      const a = await noLogin(env, "Cal Filed", [caRun()]);
      await holdFor(env, reason);
      await release(env);
      expect((await pdf(env, w3Url())).statusCode).toBe(200);
      const id = await filingRow(env);
      const filed = await markFiled(env, id);
      expect(filed.statusCode, filed.body).toBe(200);
      expect(await status(id)).toBe("filed");
      const rows = await filedRows(env as never, id);
      expect(
        rows.map((r) => [r.employee_id, r.source, r.figures, r.box15_ciphertexts, r.boxes_hash]),
      ).toEqual([
        [a, "filed", expFrozen([caRun()], 2026, {}), null, expHash(a, [caRun()], 2026, {})],
      ]);
    },
  );

  it("the W-3 worksheet's totals and hash are the auditor's; the release changes only the count of held W-2s", async () => {
    const emps = [{ runs: [caRun()] }, { runs: [caRun("2026-07")] }];
    for (const [i, e] of emps.entries()) await noLogin(env, `Cal ${i}`, e.runs);
    const id = await filingRow(env);
    const before = await openFiling(env, id);
    expect(before.worksheet).toEqual(
      expW3(
        2026,
        emps.map((e) => ({ ...e, blocked: true })),
      ),
    );
    await release(env);
    const after = await openFiling(env, id);
    const want = expW3(2026, emps);
    expect(after.worksheet).toEqual(want);
    expect(after.worksheetHash).toBe(canonicalSha(want));
    expect({ ...before.worksheet, blockedEmployees: 0 }).toEqual(after.worksheet);
  });

  it("(a) the number is typed between the release and the filing: filed with the number's digest and ciphertext", async () => {
    const a = await noLogin(env, "Cal Filed", [caRun()]);
    await release(env);
    await typeNumber(env);
    const id = await filingRow(env);
    expect((await markFiled(env, id)).statusCode).toBe(200);
    const ids: Ids = { CA: { source: "entered", ct: await ciphertext(env) } };
    const want = expFrozen([caRun()], 2026, ids);
    const rows = await filedRows(env as never, id);
    expect(rows.map((r) => [r.employee_id, r.figures, r.box15_ciphertexts])).toEqual([
      [a, want, expBox15(want, ids)],
    ]);
  });

  it("(g) two states, CA released and NC with a number: only NC has a ciphertext in the figures as filed", async () => {
    const runs = [caRun(), run("2026-05", NC, 9_907)];
    await noLogin(env, "Two Filed", runs);
    await enterStateId(env, "NC", "00000004");
    await release(env);
    const id = await filingRow(env);
    const filed = await markFiled(env, id);
    expect(filed.statusCode, filed.body).toBe(200);
    const ids: Ids = { NC: { source: "entered", ct: await ciphertext(env, "NC") } };
    const [row] = await filedRows(env as never, id);
    expect(row?.figures).toEqual(expFrozen(runs, 2026, ids));
    expect(keysOf(row?.box15_ciphertexts)).toEqual(["NC"]);
  });

  it("after the filing the year cannot be released again", async () => {
    await noLogin(env, "Cal Filed", [caRun()]);
    await release(env);
    expect((await markFiled(env, await filingRow(env))).statusCode).toBe(200);
    expect((await postRelease(env)).statusCode).toBe(409);
  });
});

describe("R7: any other block still refuses the W-3 and mark filed", () => {
  it.each([
    ["ssn_unreadable", { taxId: UNREADABLE }],
    ["address_unreadable", { address: UNREADABLE }],
  ])(
    "CA released, another W-2 has %s -> 409 w2_not_ready with that code only",
    async (code, pii) => {
      await noLogin(env, "Cal Released", [caRun()]);
      const b = await noLogin(env, "Bea Blocked", [caRun("2026-04")]);
      await release(env);
      await setPii(env, b, pii);
      await bothRefuse(await filingRow(env), [code]);
    },
  );

  it("CA released, NC still missing -> 409 [missing_state_id]", async () => {
    await noLogin(env, "Cal Released", [caRun()]);
    await noLogin(env, "Nora Held", [run("2026-05", NC)]);
    await release(env);
    await bothRefuse(await filingRow(env), ["missing_state_id"]);
  });

  it("CA released, then the state tax no longer matches the issued runs -> 409 [reconciliation_mismatch]", async () => {
    await noLogin(env, "Cal Released", [caRun()]);
    await release(env);
    await yearMismatch(env);
    await bothRefuse(await filingRow(env), ["reconciliation_mismatch"]);
  });

  it.each(REASONS)("guard: %s without a release -> 409 with that code", async (reason) => {
    await noLogin(env, "Cal Held", [caRun()]);
    await holdFor(env, reason);
    await bothRefuse(await filingRow(env), [reason]);
  });
});

describe("(b) filed 2025 data written by the previous release", () => {
  /** 2025 filed and furnished; returns everything stored and shown for 2025. */
  async function filed2025() {
    const a = await online(env, "Ann Both Years", [run("2025-03", st("CA"))]);
    await insertRuns(env, a.employeeId, [caRun()]);
    const paid = await env.t.app.inject({
      method: "POST",
      url: `/api/admin/annual-forms/w2/${a.employeeId}/furnished-on-paper?year=2025`,
      headers: env.admin,
    });
    expect(paid.statusCode, paid.body).toBe(200);
    const id = await filingRow(env, 2025);
    const res = await markFiled(env, id);
    expect(res.statusCode, res.body).toBe(200);
    await markNotified(env, [2025]);
    const read = async () => {
      const dump = async (sql: string) => JSON.stringify((await env.t.pglite.query(sql)).rows);
      return {
        filing: await dump("SELECT * FROM tax_filings WHERE year = 2025"),
        figures: await filedText(env as never, "tax_year = 2025"),
        furnishings: await dump("SELECT * FROM w2_furnishings WHERE tax_year = 2025 ORDER BY id"),
        frozen: await dump("SELECT * FROM w2_furnished_figures WHERE tax_year = 2025 ORDER BY id"),
        list: (await list(env, 2025)).body,
        w3: (await pdf(env, w3Url(2025))).statusCode,
      };
    };
    return { a, id, read };
  }

  it("a 2026 California release, its notices and later ticks change no stored or shown 2025 byte and send no 2025 mail", async () => {
    const { read } = await filed2025();
    const before = await read();
    await release(env);
    await notices(env.deps, "2027-01-06");
    expect(await read()).toEqual(before);
    const y2025 = (await allReadyMails(env)).filter((m) =>
      m.bodyHtml.includes("w2-available:2025"),
    );
    expect(y2025).toEqual([]);
  });

  it("a release for 2025 is refused and changes nothing", async () => {
    const { read } = await filed2025();
    const before = await read();
    expect((await postRelease(env, { state: "CA" }, { year: 2025 })).statusCode).toBe(409);
    expect(await read()).toEqual(before);
  });

  it("guard: the 2025 figures as filed carry the version 1 hash and no state line", async () => {
    const { a, id } = await filed2025();
    const [row] = await filedRows(env as never, id);
    const boxes = expBoxes([run("2025-03", st("CA"))], 2025);
    expect([row?.hash_version, row?.boxes_hash, row?.figures.stateLines]).toEqual([
      1,
      hashV1(a.employeeId, 2025, boxes),
      [],
    ]);
  });
});
