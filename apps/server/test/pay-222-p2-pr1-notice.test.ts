/**
 * PAY-222 part 2, PR 1 — the "your W-2 is ready" year notice holds only the
 * blocked employee (R1, R2, R4, R5, C5, the double-mail guard, R7 unchanged,
 * scenario classes b/c/e). payroll-calc-auditor, fail-first on 134da55.
 * Rules and plan: see pay-222-p2-pr1-harness.ts. Expected values come from
 * the owner's rules, not from the code under change.
 *
 * "guard" in a test name: today's behaviour, which PR 1 must keep (green on
 * 134da55). Every other test is the new behaviour (red on 134da55).
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { taxFilings } from "@payroll/db";
import { w2FiguresWithYearIssues } from "../src/filings/annual.js";
import {
  boot222,
  CA,
  CA_ID,
  cleanRun,
  type Deps,
  type Env222,
  GROSS,
  FIT,
  markNotified,
  readablePii,
  reset,
  run,
  setPii,
  TX,
  UNREADABLE,
  withoutFederalConfig,
  withUnreadableFigures,
} from "./pay-222-harness.js";
import {
  advanceClock,
  allReadyMails,
  consoleOf,
  furnishings,
  notices,
  notifiedNow,
  onlineEmployee,
  paperEmployee,
  queueYearNotice,
  readyMails,
} from "./pay-222-p2-pr1-harness.js";
import { enterStateId, federalConfig, get, insertRuns, list } from "./w2-state-harness.js";
import { expBoxes, money } from "./w2-state-oracle.js";

let env: Env222;
beforeAll(async () => {
  env = await boot222("2027-01-05T12:00:00Z");
  await federalConfig(env, 2024);
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => {
  await reset(env);
  advanceClock();
});

const tick = (today = "2027-01-05") => notices(env.deps, today);
const ssnUnreadable = (id: number) => setPii(env, id, { taxId: UNREADABLE });

describe("R1 a block on one W-2 holds only that employee's notice", () => {
  it("R1: B has ssn_unreadable -> A gets the ready mail and a portal_notice row; B gets nothing; the year is not marked notified", async () => {
    const a = await onlineEmployee(env, "Ann Ready");
    const b = await onlineEmployee(env, "Ben Held");
    await insertRuns(env, a.employeeId, [cleanRun()]);
    await insertRuns(env, b.employeeId, [cleanRun()]);
    await ssnUnreadable(b.employeeId);

    await tick();
    expect(await readyMails(env, a.userId)).toBe(1);
    expect(await readyMails(env, b.userId)).toBe(0);
    expect(await furnishings(env)).toEqual([[a.employeeId, "portal_notice"]]);
    expect(await notifiedNow(env)).toEqual([]);
  });

  it("R1: a California state-ID block (no CA account number) holds only the CA employee", async () => {
    const tx = await onlineEmployee(env, "Tex Ready");
    const ca = await onlineEmployee(env, "Cal Held");
    const caPaper = await paperEmployee(env, "Cal Paper Held");
    await insertRuns(env, tx.employeeId, [cleanRun()]);
    await insertRuns(env, ca.employeeId, [run("2026-03", CA)]);
    await insertRuns(env, caPaper.employeeId, [run("2026-04", CA)]);

    await tick();
    expect(await readyMails(env, tx.userId)).toBe(1);
    expect(await readyMails(env, ca.userId)).toBe(0);
    expect(await readyMails(env, caPaper.userId)).toBe(0);
    expect(await furnishings(env)).toEqual([[tx.employeeId, "portal_notice"]]);
    expect(await notifiedNow(env)).toEqual([]);
  });
});

describe("R2 a year-level reason holds everyone", () => {
  /** One online and one paper employee with nothing on hold themselves. */
  async function twoClean(year = 2026) {
    const a = await onlineEmployee(env, "Ann Clean");
    const p = await paperEmployee(env, "Pat Clean");
    await insertRuns(env, a.employeeId, [cleanRun(year)]);
    await insertRuns(env, p.employeeId, [cleanRun(year)]);
    return { a, p };
  }

  it("R2 guard: no bundled W-2 form for the year (TY2024) -> 0 mails, nothing furnished, not notified", async () => {
    await twoClean(2024);
    await tick("2025-01-06");
    expect(await allReadyMails(env)).toEqual([]);
    expect(await furnishings(env, 2024)).toEqual([]);
    expect(await notifiedNow(env)).toEqual([]);
  });

  it("R2 guard: the year's federal tax settings are missing -> 0 mails", async () => {
    await twoClean();
    await withoutFederalConfig(env, 2026, () => tick());
    expect(await allReadyMails(env)).toEqual([]);
    expect(await furnishings(env)).toEqual([]);
    expect(await notifiedNow(env)).toEqual([]);
  });

  it("R2 guard: the year's figures cannot be computed (AnnualFiguresDefectError) -> 0 mails", async () => {
    await twoClean();
    await withUnreadableFigures(env, () => tick());
    expect(await allReadyMails(env)).toEqual([]);
    expect(await furnishings(env)).toEqual([]);
    expect(await notifiedNow(env)).toEqual([]);
  });

  it("R2: a year-level reason with an employee held as well still mails no one, and after the year reason clears only the held one waits", async () => {
    const { a, p } = await twoClean();
    const held = await onlineEmployee(env, "Hal Held");
    await insertRuns(env, held.employeeId, [cleanRun()]);
    await ssnUnreadable(held.employeeId);
    await withoutFederalConfig(env, 2026, () => tick());
    expect(await allReadyMails(env)).toEqual([]);
    await tick();
    expect([
      await readyMails(env, a.userId),
      await readyMails(env, p.userId),
      await readyMails(env, held.userId),
    ]).toEqual([1, 1, 0]);
  });
});

describe("R4 a held recipient is not a failure; it is mailed once the hold clears", () => {
  it("R4: tick 1 holds B (year not notified, no error logged); fix B; tick 2 mails B once, not A again, and marks the year notified", async () => {
    const a = await onlineEmployee(env, "Ann Ready");
    const b = await onlineEmployee(env, "Ben Held");
    await insertRuns(env, a.employeeId, [cleanRun()]);
    await insertRuns(env, b.employeeId, [cleanRun()]);
    await ssnUnreadable(b.employeeId);

    const lines1 = await consoleOf(() => tick("2027-01-05"));
    expect(await readyMails(env, a.userId)).toBe(1);
    expect(await readyMails(env, b.userId)).toBe(0);
    expect(await notifiedNow(env)).toEqual([]);
    expect(lines1.filter((l) => /fail/i.test(l))).toEqual([]);

    await readablePii(env, b.employeeId);
    await tick("2027-01-06");
    expect(await readyMails(env, a.userId)).toBe(1);
    expect(await readyMails(env, b.userId)).toBe(1);
    expect(await furnishings(env)).toEqual([
      [a.employeeId, "portal_notice"],
      [b.employeeId, "portal_notice"],
    ]);
    expect(await notifiedNow(env)).toEqual([2026]);

    await tick("2027-01-07");
    expect([await readyMails(env, a.userId), await readyMails(env, b.userId)]).toEqual([1, 1]);
  });

  it("R4 (c): two ticks at the same time -> one ready mail each to the clean online and paper employees, none to the held one", async () => {
    const a = await onlineEmployee(env, "Ann Ready");
    const p = await paperEmployee(env, "Pat Ready");
    const b = await paperEmployee(env, "Ben Held");
    await insertRuns(env, a.employeeId, [cleanRun()]);
    await insertRuns(env, p.employeeId, [cleanRun()]);
    await insertRuns(env, b.employeeId, [cleanRun()]);
    await ssnUnreadable(b.employeeId);

    await consoleOf(() => Promise.all([tick(), tick()]));
    expect([
      await readyMails(env, a.userId),
      await readyMails(env, p.userId),
      await readyMails(env, b.userId),
    ]).toEqual([1, 1, 0]);
    expect(await furnishings(env)).toEqual([[a.employeeId, "portal_notice"]]);
  });

  it("(c) repeated ticks while B stays held: A is mailed once, one furnishing row, the year stays un-notified", async () => {
    const a = await onlineEmployee(env, "Ann Ready");
    const b = await onlineEmployee(env, "Ben Held");
    await insertRuns(env, a.employeeId, [cleanRun()]);
    await insertRuns(env, b.employeeId, [run("2026-03", CA)]);
    for (const day of ["05", "06", "07", "08"]) await tick(`2027-01-${day}`);
    expect([await readyMails(env, a.userId), await readyMails(env, b.userId)]).toEqual([1, 0]);
    expect(await furnishings(env)).toEqual([[a.employeeId, "portal_notice"]]);
    expect(await notifiedNow(env)).toEqual([]);
  });
});

describe("R5 / C5 paper recipients", () => {
  it("R5: a blocked non-consenting employee gets no paper courtesy mail; the clean online one is mailed", async () => {
    const a = await onlineEmployee(env, "Ann Ready");
    const b = await paperEmployee(env, "Ben Paper Held");
    await insertRuns(env, a.employeeId, [cleanRun()]);
    await insertRuns(env, b.employeeId, [cleanRun()]);
    await ssnUnreadable(b.employeeId);
    await tick();
    expect(await readyMails(env, a.userId)).toBe(1);
    expect(await readyMails(env, b.userId)).toBe(0);
  });

  it("C5: a non-consenting employee who is NOT blocked gets the paper courtesy mail and no portal_notice row, while another W-2 is held", async () => {
    const p = await paperEmployee(env, "Pat Paper");
    const b = await onlineEmployee(env, "Ben Held");
    await insertRuns(env, p.employeeId, [cleanRun()]);
    await insertRuns(env, b.employeeId, [run("2026-03", CA)]);
    await tick();
    expect(await readyMails(env, p.userId)).toBe(1);
    expect(await readyMails(env, b.userId)).toBe(0);
    expect(await furnishings(env)).toEqual([]);
  });

  it("C5 guard: nothing held -> the paper employee gets the courtesy mail, no furnishing row, year notified", async () => {
    const p = await paperEmployee(env, "Pat Paper");
    await insertRuns(env, p.employeeId, [cleanRun()]);
    await tick();
    expect(await readyMails(env, p.userId)).toBe(1);
    expect(await furnishings(env)).toEqual([]);
    expect(await notifiedNow(env)).toEqual([2026]);
  });
});

describe("double-mail guard: a recipient whose year notice is already queued", () => {
  it("a consented employee whose notice is already in the outbox (older portal_notice on file) gets no second ready mail", async () => {
    const a = await onlineEmployee(env, "Ann Ready");
    await insertRuns(env, a.employeeId, [cleanRun()]);
    await queueYearNotice(env, a.userId);
    // An earlier portal_notice row whose hash no longer matches the figures.
    await env.t.pglite.query(
      `INSERT INTO w2_furnishings (employee_id, tax_year, boxes_hash, hash_version, corrected, method)
       VALUES ($1, 2026, $2, 2, false, 'portal_notice')`,
      [a.employeeId, "a".repeat(64)],
    );
    await tick();
    expect(await readyMails(env, a.userId)).toBe(1);
  });

  it("A notified while B is held; A's figures then change; the next tick sends A no second ready mail", async () => {
    const a = await onlineEmployee(env, "Ann Ready");
    const b = await onlineEmployee(env, "Ben Held");
    await insertRuns(env, a.employeeId, [cleanRun()]);
    await insertRuns(env, b.employeeId, [cleanRun()]);
    await ssnUnreadable(b.employeeId);
    await tick("2027-01-05");
    expect(await readyMails(env, a.userId)).toBe(1);
    await insertRuns(env, a.employeeId, [run("2026-05", TX, 0)]); // a late-issued 2026 run
    await tick("2027-01-06");
    expect(await readyMails(env, a.userId)).toBe(1);
    expect(await notifiedNow(env)).toEqual([]);
  });
});

describe("R7 unchanged: the W-3 and mark filed stay held while any W-2 is blocked", () => {
  it("R7 guard: an ssn_unreadable W-2 -> W-3 PDF and mark filed answer 409 w2_not_ready [ssn_unreadable]; nothing filed", async () => {
    const a = await onlineEmployee(env, "Ann Ready");
    const b = await onlineEmployee(env, "Ben Held");
    await insertRuns(env, a.employeeId, [cleanRun()]);
    await insertRuns(env, b.employeeId, [cleanRun()]);
    await readablePii(env, a.employeeId);
    await readablePii(env, b.employeeId);
    const [row] = await env.t.db
      .insert(taxFilings)
      .values({
        formType: "w2_w3",
        year: 2026,
        quarter: 0,
        dueDate: "2027-02-01",
        status: "ready",
      } as never)
      .returning({ id: taxFilings.id });
    const id = row?.id;
    if (id === undefined) throw new Error("filing insert failed");
    const open = await get(env, `/api/admin/tax-filings/${id}`);
    expect(open.statusCode, open.body).toBe(200);
    const hash = (open.json() as { filing: { worksheetHash: string } }).filing.worksheetHash;

    await ssnUnreadable(b.employeeId);
    await tick();
    const w3 = await get(env, "/api/admin/annual-forms/w3/pdf?year=2026");
    expect([w3.statusCode, w3.json()]).toEqual([
      409,
      { error: "w2_not_ready", issues: ["ssn_unreadable"] },
    ]);
    const filed = await env.t.app.inject({
      method: "POST",
      url: `/api/admin/tax-filings/${id}/file`,
      headers: env.admin,
      payload: {
        filedOn: "2027-01-05",
        filingMethod: "mail",
        filingReference: "SYNTH-222",
        expectedWorksheetHash: hash,
      },
    });
    expect(filed.statusCode, filed.body).toBe(409);
    expect(filed.json()).toMatchObject({ error: "w2_not_ready", issues: ["ssn_unreadable"] });
    const { rows } = await env.t.pglite.query<{ status: string }>(
      "SELECT status FROM tax_filings WHERE id = $1",
      [id],
    );
    expect(rows[0]?.status).toBe("ready");
  });
});

describe("scenario classes", () => {
  it("(b) guard: TY2025, notified by the previous release and with a held W-2, gets no mail; its figures are unchanged by the ticks and match the oracle", async () => {
    const a = await onlineEmployee(env, "Ann Both Years");
    const b = await onlineEmployee(env, "Ben 2025 Held");
    await insertRuns(env, a.employeeId, [cleanRun(2025), cleanRun(2026)]);
    await insertRuns(env, b.employeeId, [cleanRun(2025)]);
    await ssnUnreadable(b.employeeId);
    await markNotified(env, [2025]);

    const before = await list(env, 2025);
    const fig = await w2FiguresWithYearIssues(env.t.db, 2025);
    // Oracle: pre-2026 years have no state section and no year issue (Spec 24 W15);
    // A's federal boxes from the auditor's own sums (Pub 15 (2025) SS 6.2%, Medicare 1.45%).
    const exp = expBoxes([cleanRun(2025)], 2025);
    expect(exp.box1).toBe(GROSS);
    expect(exp.box2).toBe(FIT);
    expect({ yearIssues: fig.yearIssues, stateSection: fig.stateSection }).toEqual({
      yearIssues: [],
      stateSection: null,
    });
    const aRow = before.json.w2s.find((r) => r.employeeId === a.employeeId);
    expect(aRow?.box1Wages).toBe(money(exp.box1));

    for (const day of ["05", "06"]) await tick(`2027-01-${day}`);
    expect(await readyMails(env, a.userId, 2025)).toBe(0);
    expect(await readyMails(env, b.userId, 2025)).toBe(0);
    expect(await furnishings(env, 2025)).toEqual([]);
    const after = await list(env, 2025);
    expect(after.body).toBe(before.body);
    expect(await notifiedNow(env)).toEqual([2025, 2026]);
  });

  it("(e) the first notice tick: Dec 31 in the company time zone sends nothing; Jan 1 sends to the clean employee only", async () => {
    const a = await onlineEmployee(env, "Ann Ready");
    const b = await onlineEmployee(env, "Ben Held");
    await insertRuns(env, a.employeeId, [cleanRun()]);
    await insertRuns(env, b.employeeId, [run("2026-03", CA)]);
    /** 23:30 UTC Dec 31: Dec 31 in Chicago (UTC-6), Jan 1 in Madrid (UTC+1). */
    vi.setSystemTime(new Date("2026-12-31T23:30:00Z"));
    const inZone = (appTz: string): Deps => ({ db: env.t.db, config: { ...env.t.config, appTz } });
    const mod = await import("../src/filings/annual.js");
    await mod.sendW2AvailableNotices(inZone("America/Chicago"));
    expect(await allReadyMails(env)).toEqual([]);
    await mod.sendW2AvailableNotices(inZone("Europe/Madrid"));
    expect([await readyMails(env, a.userId), await readyMails(env, b.userId)]).toEqual([1, 0]);
    await enterStateId(env, "CA", CA_ID);
    await mod.sendW2AvailableNotices(inZone("Europe/Madrid"));
    expect([await readyMails(env, a.userId), await readyMails(env, b.userId)]).toEqual([1, 1]);
    expect(await notifiedNow(env)).toEqual([2026]);
  });
});
