/**
 * PAY-222 part 2, PR 1 — review round 2 (coder's tests; the auditor's files
 * are pay-222-p2-pr1-{harness,notice,reconcile,hold-warning,web}*).
 *  1. A W-2 freed from withheld boxes but with a state mismatch holds the
 *     whole year again: no mail to it, reconciliation_mismatch, W-3 PDF and
 *     mark filed 409; the employee already mailed keeps exactly one mail.
 *  2. A recipient (login, issued run) with no W-2 figure for the year is not
 *     a failure: no mail to them, no error line, the year can be notified.
 *  3. R3 excludes only the withheld employees' runs: the run withholding of
 *     an employee with no W-2 figure (moved to 1099) still counts.
 *  4. Owner copy: hold warning paragraph for 1, 2, 3 held names with and
 *     without a login, before and after the due date; filing page banner;
 *     the pre-2026 banner waits for every W-2.
 *
 * Doubles as in pay-222-p2-pr1-reconcile.test.ts: stateWithholdingByYear can
 * read one cent high for a state (`bump`), and parseCents rejects "4321.01"
 * (one run's gross) while `defect.on`, which gives that W-2 withheld boxes.
 * Synthetic data only.
 */

import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { employees, payrollRuns, taxFilings } from "@payroll/db";
import { w2HoldWarning } from "@payroll/notifications";
import { eq } from "drizzle-orm";
import { w2FiguresWithYearIssues } from "../src/filings/annual.js";
import { snapshotHash } from "../src/payroll/snapshot.js";
import {
  blockedEmployee,
  boot222,
  CA,
  CA_ID,
  cleanRun,
  type Env222,
  hold,
  mailToA,
  readablePii,
  reset,
  ROOT,
  run,
  visible,
} from "./pay-222-harness.js";
import {
  advanceClock,
  consoleOf,
  furnishings,
  notices,
  notifiedNow,
  onlineEmployee,
  paperEmployee,
  readyMails,
} from "./pay-222-p2-pr1-harness.js";
import { createEmployee, enterStateId, get, insertRuns, snapshotOf } from "./w2-state-harness.js";

const bump = vi.hoisted(() => ({ states: [] as string[] }));
const defect = vi.hoisted(() => ({ on: true }));
vi.mock("../src/deposits/service.js", async (importOriginal) => {
  const orig = await importOriginal<typeof import("../src/deposits/service.js")>();
  return {
    ...orig,
    stateWithholdingByYear: async (...args: Parameters<typeof orig.stateWithholdingByYear>) => {
      const m = new Map(await orig.stateWithholdingByYear(...args));
      for (const s of bump.states) m.set(s, (m.get(s) ?? 0) + 1);
      return m;
    },
  };
});
vi.mock("@payroll/shared", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@payroll/shared")>();
  return {
    ...orig,
    parseCents: (value: string) => {
      if (defect.on && value === "4321.01") throw new Error("parseCents: not a money string");
      return orig.parseCents(value);
    },
  };
});

let env: Env222;
beforeAll(async () => {
  env = await boot222("2027-01-05T12:00:00Z");
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => {
  bump.states = [];
  defect.on = true;
  await reset(env);
  advanceClock();
});

const tick = (today = "2027-01-05") => notices(env.deps, today);

/** Runs whose W-2 has withheld boxes (internal_mismatch) while `defect.on`; California tax. */
const withheldRuns = () => [
  run("2026-03", CA, 20_000, { grossCents: 432_101 }),
  run("2026-04", CA, 20_000, { grossCents: 100_000 }),
];

/** An open W-2/W-3 filing of 2026 and its worksheet hash. */
async function openFiling(): Promise<{ id: number; hash: string }> {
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
  if (open.statusCode !== 200) throw new Error(`filing -> ${open.statusCode}`);
  return { id, hash: (open.json() as { filing: { worksheetHash: string } }).filing.worksheetHash };
}

describe("1. a W-2 freed from withheld boxes, with a state mismatch", () => {
  it("B's boxes become readable but CA no longer reconciles -> B gets no mail, reconciliation_mismatch, W-3 PDF and mark filed 409; A keeps one mail", async () => {
    await enterStateId(env, "CA", CA_ID);
    const a = await onlineEmployee(env, "Ann Clean");
    const b = await onlineEmployee(env, "Ben Held");
    await insertRuns(env, a.employeeId, [run("2026-03", CA)]);
    await insertRuns(env, b.employeeId, withheldRuns());
    await readablePii(env, a.employeeId);
    await readablePii(env, b.employeeId);

    await tick();
    expect([await readyMails(env, a.userId), await readyMails(env, b.userId)]).toEqual([1, 0]);

    // B's boxes are readable now; B's box 17 no longer matches the CA run tax.
    defect.on = false;
    bump.states = ["CA"];
    const { id, hash } = await openFiling();
    await tick("2027-01-06");
    expect([await readyMails(env, a.userId), await readyMails(env, b.userId)]).toEqual([1, 0]);
    expect(await furnishings(env)).toEqual([[a.employeeId, "portal_notice"]]);
    expect(await notifiedNow(env)).toEqual([]);
    const got = await w2FiguresWithYearIssues(env.t.db, 2026);
    expect(got.figures.find((f) => f.employeeId === b.employeeId)?.box1Cents).not.toBeNull();
    expect(got.yearIssues).toEqual([
      { code: "reconciliation_mismatch", severity: "block", state: "CA" },
    ]);

    const w3 = await get(env, "/api/admin/annual-forms/w3/pdf?year=2026");
    expect(w3.statusCode).toBe(409);
    expect(w3.json()).toMatchObject({ error: "w2_not_ready" });
    expect((w3.json() as { issues: string[] }).issues).toContain("reconciliation_mismatch");
    const filed = await env.t.app.inject({
      method: "POST",
      url: `/api/admin/tax-filings/${id}/file`,
      headers: env.admin,
      payload: {
        filedOn: "2027-01-05",
        filingMethod: "mail",
        filingReference: "SYNTH-222-R2",
        expectedWorksheetHash: hash,
      },
    });
    expect(filed.statusCode, filed.body).toBe(409);
    expect(filed.json()).toMatchObject({ error: "w2_not_ready" });
    expect((filed.json() as { issues: string[] }).issues).toContain("reconciliation_mismatch");
  });
});

describe("2. a recipient with no W-2 figure", () => {
  /** An issued 2026 run with no entries: the employee is a recipient but has no W-2 figure. */
  async function runWithoutEntries(employeeId: number): Promise<void> {
    const r = cleanRun();
    const snapshot = snapshotOf(r);
    await env.t.db.insert(payrollRuns).values({
      employeeId,
      periodStart: r.periodStart,
      periodEnd: r.periodEnd,
      payDate: r.payDate,
      status: "issued",
      runSnapshot: snapshot,
      snapshotHash: snapshotHash(snapshot as never),
      createdBy: "test",
    });
  }

  it("no failure and no mail for them; the others are mailed and the year is notified", async () => {
    const a = await onlineEmployee(env, "Ann Clean");
    await insertRuns(env, a.employeeId, [cleanRun()]);
    const z = await paperEmployee(env, "Zed No Wages");
    await runWithoutEntries(z.employeeId);
    const { figures } = await w2FiguresWithYearIssues(env.t.db, 2026);
    expect(figures.map((f) => f.employeeId)).toEqual([a.employeeId]);

    const lines = await consoleOf(() => tick());
    expect(lines.filter((l) => l.includes("W-2 notices"))).toEqual([]);
    expect([await readyMails(env, a.userId), await readyMails(env, z.userId)]).toEqual([1, 0]);
    expect(await notifiedNow(env)).toEqual([2026]);
  });
});

describe("3. R3 excludes only the withheld employees' runs", () => {
  it("CA tax on the runs of an employee with no W-2 figure (moved to 1099) still counts -> reconciliation_mismatch, no mail", async () => {
    await enterStateId(env, "CA", CA_ID);
    const a = await onlineEmployee(env, "Ann Readable");
    await insertRuns(env, a.employeeId, [run("2026-03", CA)]);
    const b = await createEmployee(env, "Ben Withheld");
    await insertRuns(env, b, withheldRuns());
    const c = await createEmployee(env, "Cy Contractor");
    await insertRuns(env, c, [run("2026-05", CA)]);

    // Control: with C still a W-2 employee, C's W-2 carries its own CA tax.
    expect((await w2FiguresWithYearIssues(env.t.db, 2026)).yearIssues).toEqual([]);

    await env.t.db.update(employees).set({ employmentType: "1099" }).where(eq(employees.id, c));
    const got = await w2FiguresWithYearIssues(env.t.db, 2026);
    expect(got.figures.map((f) => f.employeeId).sort()).toEqual([a.employeeId, b].sort());
    expect({ yearIssues: got.yearIssues, stateSection: got.stateSection }).toEqual({
      yearIssues: [{ code: "reconciliation_mismatch", severity: "block", state: "CA" }],
      stateSection: null,
    });
    await tick();
    expect(await readyMails(env, a.userId)).toBe(0);
  });
});

// ------------------------------------------------------------------ 4. copy

const CTX = { companyName: "Test Co", brandName: "Wagon Payroll", appUrl: "https://pay.example" };

/** The hold warning's "what to do" paragraph (it starts "We email each employee"). */
function heldParagraph(daysLeft: number, people: [string, boolean][]): string {
  const r = w2HoldWarning(CTX, {
    taxYear: 2026,
    dueDate: "2027-02-01",
    targetDate: null,
    daysLeft,
    owed: 9,
    notified: false,
    waitAll: false,
    yearReasons: [],
    employees: people.map(([name, hasLogin]) => ({ name, reasons: ["Fix it."], hasLogin })),
  });
  const fromText = r.text.split("\n\n").filter((p) => p.startsWith("We email each employee"));
  const fromHtml = visible(r.html);
  expect(fromText).toHaveLength(1);
  const [p = ""] = fromText;
  expect(fromHtml).toContain(p);
  return p;
}

const BEFORE =
  "We email each employee whose W-2 is ready and who has a login. Employees whose Delivery shows electronic can download it; the others get a notice that a paper W-2 is coming. We don't mail paper W-2s, so print the W-2 of everyone whose Delivery shows paper on the W-2/W-3 page (this includes anyone with no login), and give or mail it yourself by February 1, 2027.";
const BEFORE_END = (each: boolean) =>
  `A W-2 on hold can't be printed, so fix the hold first. If it's fixed only on February 1, 2027, print it and give it to ${each ? "each of them" : "them"} that day, even if their Delivery shows electronic. If it can't be fixed in time, contact support.`;
const LATE =
  "We email each employee whose W-2 is ready and who has a login. We don't mail paper W-2s, so print the W-2 of everyone whose Delivery shows paper on the W-2/W-3 page (this includes anyone with no login), and give or mail it yourself now.";
const LATE_END = "If it can't be fixed, contact support.";

describe("4. hold warning paragraph, year not notified, not waiting for all", () => {
  it.each([
    [
      "1 held, login",
      [["Ann Held", true]],
      "Ann Held gets the email once the hold is fixed, but must still get a W-2 by February 1, 2027.",
      false,
    ],
    [
      "2 held, logins",
      [
        ["Ann Held", true],
        ["Bob Held", true],
      ],
      "Ann Held and Bob Held get the email once the hold is fixed, but must still get a W-2 by February 1, 2027.",
      true,
    ],
    [
      "3 held, logins",
      [
        ["Ann Held", true],
        ["Bob Held", true],
        ["Cy Held", true],
      ],
      "Ann Held, Bob Held and Cy Held get the email once the hold is fixed, but must still get a W-2 by February 1, 2027.",
      true,
    ],
    [
      "1 held, no login",
      [["Ann Held", false]],
      "Ann Held has no login, so we won't email them. Fix the hold, then print the W-2 and give or mail it by February 1, 2027.",
      false,
    ],
    [
      "2 held, one without a login",
      [
        ["Ann Held", true],
        ["Bob Held", false],
      ],
      "Ann Held gets the email once the hold is fixed, but must still get a W-2 by February 1, 2027. Bob Held has no login, so we won't email them. Fix the hold, then print the W-2 and give or mail it by February 1, 2027.",
      true,
    ],
    [
      "3 held, none with a login",
      [
        ["Ann Held", false],
        ["Bob Held", false],
        ["Cy Held", false],
      ],
      "Ann Held, Bob Held and Cy Held have no login, so we won't email them. Fix the hold, then print the W-2s and give or mail them by February 1, 2027.",
      true,
    ],
    [
      "3 held, two without a login",
      [
        ["Ann Held", true],
        ["Bob Held", false],
        ["Cy Held", false],
      ],
      "Ann Held gets the email once the hold is fixed, but must still get a W-2 by February 1, 2027. Bob Held and Cy Held have no login, so we won't email them. Fix the hold, then print the W-2s and give or mail them by February 1, 2027.",
      true,
    ],
  ] as [string, [string, boolean][], string, boolean][])(
    "before the due date: %s",
    (_, people, middle, each) => {
      for (const daysLeft of [12, 0]) {
        expect(heldParagraph(daysLeft, people)).toBe(`${BEFORE} ${middle} ${BEFORE_END(each)}`);
      }
    },
  );

  it.each([
    [
      "1 held, login",
      [["Ann Held", true]],
      "Ann Held should already have a W-2. A W-2 on hold can't be printed, so fix the hold today: we then email them if their Delivery shows electronic; print the others' copies.",
    ],
    [
      "3 held, logins",
      [
        ["Ann Held", true],
        ["Bob Held", true],
        ["Cy Held", true],
      ],
      "Ann Held, Bob Held and Cy Held should already have a W-2. A W-2 on hold can't be printed, so fix the hold today: we then email them if their Delivery shows electronic; print the others' copies.",
    ],
    [
      "1 held, no login",
      [["Ann Held", false]],
      "Ann Held has no login and should already have a W-2. Fix the hold today, then print it and give it to them.",
    ],
    [
      "2 held, one without a login",
      [
        ["Ann Held", true],
        ["Bob Held", false],
      ],
      "Ann Held should already have a W-2. A W-2 on hold can't be printed, so fix the hold today: we then email them if their Delivery shows electronic; print the others' copies. Bob Held has no login and should already have a W-2. Fix the hold today, then print it and give it to them.",
    ],
    [
      "2 held, none with a login",
      [
        ["Ann Held", false],
        ["Bob Held", false],
      ],
      "Ann Held and Bob Held have no login and should already have a W-2. Fix the hold today, then print each W-2 and give it to them.",
    ],
  ] as [string, [string, boolean][], string][])("after the due date: %s", (_, people, middle) => {
    for (const daysLeft of [-1, -9]) {
      expect(heldParagraph(daysLeft, people)).toBe(`${LATE} ${middle} ${LATE_END}`);
    }
  });

  it("the login flag comes from the employee's login: a held paper recipient gets the email, a held employee with no login does not", async () => {
    // No California account number: both W-2s are held (missing_state_id).
    const p = await paperEmployee(env, "Pat Held");
    await insertRuns(env, p.employeeId, [run("2026-03", CA)]);
    await blockedEmployee(env, "Zoe Held");
    await (await hold()).sendW2HoldWarnings(env.deps, { today: "2027-01-20" });
    const body = visible((await mailToA(env)).bodyHtml);
    expect(body).toContain(
      `${BEFORE} Pat Held gets the email once the hold is fixed, but must still get a W-2 by February 1, 2027. Zoe Held has no login, so we won't email them. Fix the hold, then print the W-2 and give or mail it by February 1, 2027. ${BEFORE_END(true)}`,
    );
  });
});

interface WebLib {
  mustWaitForAll(list: {
    w2s: { issues: { code: string; severity: string }[] }[];
    yearIssues: { code: string; severity: string }[];
    formAvailable: boolean;
    year?: number;
    notified?: boolean;
  }): boolean;
  w2BlockedText(
    year: number,
    notified: boolean,
    yearOnlyStates?: string,
    opts?: { dueDate: string; today: string; waitAll: boolean },
  ): string;
}
const web = async () =>
  (await import(resolve(ROOT, "apps/web/src/lib/w2-issues.ts"))) as unknown as WebLib;

describe("4. filing page banner", () => {
  const HELD_NOTICE =
    "Employees whose W-2 is on hold get our email once the hold is fixed. We email the others who have a login. Anyone whose Delivery shows paper needs a printed copy from you.";

  it("year not notified, not waiting for all: ends with the held-employee notice", async () => {
    const { w2BlockedText } = await web();
    const opts = { dueDate: "2027-02-01", today: "2027-01-20", waitAll: false };
    expect(w2BlockedText(2026, false, undefined, opts).endsWith(` ${HELD_NOTICE}`)).toBe(true);
    expect(w2BlockedText(2026, true, undefined, opts)).not.toContain(HELD_NOTICE);
    expect(w2BlockedText(2026, false, undefined, { ...opts, waitAll: true })).not.toContain(
      HELD_NOTICE,
    );
  });

  it("before 2026, a year not notified with any blocked W-2 waits for every W-2 (the server holds the year notice)", async () => {
    const { mustWaitForAll, w2BlockedText } = await web();
    const blocked = { issues: [{ code: "ssn_unreadable", severity: "block" }] };
    const clean = { issues: [] };
    const list = { w2s: [blocked, clean], yearIssues: [], formAvailable: true };
    expect(mustWaitForAll({ ...list, year: 2025, notified: false })).toBe(true);
    expect(mustWaitForAll({ ...list, year: 2025, notified: true })).toBe(false);
    expect(mustWaitForAll({ ...list, year: 2026, notified: false })).toBe(false);
    expect(mustWaitForAll({ ...list, w2s: [clean], year: 2025, notified: false })).toBe(false);
    const warnOnly = { issues: [{ code: "box4_off_rate", severity: "warn" }] };
    expect(mustWaitForAll({ ...list, w2s: [warnOnly], year: 2025, notified: false })).toBe(false);

    const text = w2BlockedText(2025, false, undefined, {
      dueDate: "2026-02-02",
      today: "2026-01-20",
      waitAll: true,
    });
    expect(text).toContain(
      "Don't file yet, and contact support before you hand out any 2025 W-2s.",
    );
    expect(text).toContain(
      "Employees haven't been told their 2025 W-2s are ready. We'll email the employees who get their W-2 online once this is fixed.",
    );
    expect(text).not.toContain(HELD_NOTICE);
  });
});
