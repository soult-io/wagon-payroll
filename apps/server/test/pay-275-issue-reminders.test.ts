/**
 * PAY-275 part A: the approved-not-issued reminder (daily digest email to
 * admins), the GET /api/admin/payroll-runs/not-issued endpoint and the
 * dashboard banner. Fail-first; synthetic data only (public repo).
 *
 * Contract assumed (spec PAY-275 "Server changes", "API", "Web changes";
 * copy PAY-275 items 1, 4, 6):
 *   apps/server/src/notify/admins.ts
 *     adminUserIds(db) → ids of every non-banned admin.
 *   apps/server/src/payroll/auto-issue.ts
 *     notIssuedRuns(db, today) → approved runs with pay_date <= today, in the
 *       D2 order (pay_date, period_start, id), each
 *       { publicId, employeeId, periodStart, periodEnd, payDate, late }
 *       with late = lateTrigger(payDate, today, snapshot workState).
 *     sendIssueReminders({ db, config }, { now, exclude? }) → { sent }
 *       today = localDate(now, config.appTz). Runs minus `exclude` (public
 *       ids). Non-empty and no outbox row carries `issue-reminder:<today>` →
 *       one payroll_issue_pending row per admin, marker in an HTML comment.
 *       sent = number of rows written.
 *   packages/notifications: EVENT_TYPE.payrollIssuePending =
 *     "payroll_issue_pending", in WORKFLOW_EVENTS, audience "admin";
 *     template payrollIssuePending(ctx, { runs: [{ employeeName,
 *     periodStart, periodEnd, payDate, needsLateConfirmation }] }).
 *   GET /api/admin/payroll-runs/not-issued (admin) →
 *     { today, runs: [{ publicId, employeeId, periodStart, periodEnd,
 *       payDate, needsLateConfirmation }] }.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { asc, eq } from "drizzle-orm";
import {
  authUser,
  emailOutbox,
  notificationSettings,
  payrollEntries,
  payrollRuns,
  seedDatabase,
  type SeedDb,
} from "@payroll/db";
import * as notifications from "@payroll/notifications";
import { parseCents } from "@payroll/shared";
import type { AppConfig } from "../src/config.js";
import type { Db } from "../src/db.js";
import { drainOutbox } from "../src/notify/outbox.js";
import { localDate } from "../src/payroll/run-dates.js";
import { createTestApp, workspaceRoot, type TestContext } from "./helpers.js";
import { inviteAndOnboard, login, sessionHeader, TEST_PASSWORD } from "./flow-helpers.js";
import {
  createEmployee,
  gen,
  insertIssuedHistoryRun,
  monthPeriod,
  transition,
  withClock,
} from "./pay-date-helpers.js";

// biome-ignore lint/suspicious/noExplicitAny: contract-shaped dynamic import
type Any = any;

interface Deps {
  db: Db;
  config: AppConfig;
}
interface NotIssuedRun {
  publicId: string;
  employeeId: number;
  periodStart: string;
  periodEnd: string;
  payDate: string;
  late: "quarter_ended" | "month_ended" | null;
}
interface AutoIssueModule {
  notIssuedRuns(db: Db, today: string): Promise<NotIssuedRun[]>;
  sendIssueReminders(
    deps: Deps,
    opts: { now: Date; exclude?: readonly string[] },
  ): Promise<{ sent: number }>;
}

async function autoIssue(): Promise<AutoIssueModule> {
  return (await import("../src/payroll/auto-issue.js")) as unknown as AutoIssueModule;
}

const ROOT = workspaceRoot(resolve(import.meta.dirname));
const CTX = { companyName: "Test Co", brandName: "Wagon Payroll", appUrl: "http://localhost" };

// ---------------------------------------------------------------------------
// Fixture
// ---------------------------------------------------------------------------

interface Fixture {
  t: TestContext;
  deps: Deps;
  admins: { a: string; b: string; banned: string };
  adminCookie: string;
  employeeCookie: string;
  setNow: (iso: string) => void;
}

async function boot(): Promise<Fixture> {
  let now = new Date("2026-12-03T09:00:00Z");
  const t = await createTestApp({ appTz: "Europe/Madrid", emailMode: "log" }, { clock: () => now });
  await seedDatabase(t.db as unknown as SeedDb);
  const a = await inviteAndOnboard(t, {
    email: "pay275-a@example.com",
    name: "Reminder Admin Alpha",
    role: "admin",
  });
  const b = await inviteAndOnboard(t, {
    email: "pay275-b@example.com",
    name: "Reminder Admin Bravo",
    role: "admin",
  });
  const banned = await inviteAndOnboard(t, {
    email: "pay275-c@example.com",
    name: "Reminder Admin Charlie",
    role: "admin",
  });
  await t.db.update(authUser).set({ banned: true }).where(eq(authUser.id, banned.userId));
  await inviteAndOnboard(t, { email: "pay275-e@example.com", role: "employee" });
  const adminCookie = (await login(t, "pay275-a@example.com", TEST_PASSWORD)).sessionCookie;
  const employeeCookie = (await login(t, "pay275-e@example.com", TEST_PASSWORD)).sessionCookie;
  return {
    t,
    deps: { db: t.db, config: t.config },
    admins: { a: a.userId, b: b.userId, banned: banned.userId },
    adminCookie,
    employeeCookie,
    setNow: (iso) => {
      now = new Date(iso);
    },
  };
}

/** An approved (or other status) run inserted directly; no entries. */
async function insertRun(
  f: Fixture,
  employeeId: number,
  ym: string,
  payDate: string,
  opts: { status?: string; workState?: string } = {},
) {
  return insertIssuedHistoryRun(
    f.t,
    employeeId,
    monthPeriod(ym, payDate),
    {},
    {
      status: opts.status ?? "approved",
      runSnapshot: opts.workState ? { inputs: { state: { workState: opts.workState } } } : {},
    },
  );
}

async function reminderMail(f: Fixture) {
  return f.t.db
    .select()
    .from(emailOutbox)
    .where(eq(emailOutbox.eventType, "payroll_issue_pending"))
    .orderBy(asc(emailOutbox.id));
}

/**
 * Every non-zero entry amount of a run as it could be written: dollars with
 * and without thousands separators, whole dollars, and cents (4+ digits, so
 * small numbers in the page markup do not collide).
 */
async function amountForms(f: Fixture, runId: number): Promise<string[]> {
  const rows = await f.t.db.select().from(payrollEntries).where(eq(payrollEntries.runId, runId));
  const forms = new Set<string>();
  for (const r of rows) {
    const c = parseCents(r.amount);
    if (c === 0) continue;
    const abs = Math.abs(c);
    const dollars = (abs / 100).toFixed(2);
    forms.add(dollars);
    forms.add((abs / 100).toLocaleString("en-US", { minimumFractionDigits: 2 }));
    if (abs % 100 === 0 && abs >= 100_000) {
      forms.add(String(abs / 100));
      forms.add((abs / 100).toLocaleString("en-US"));
    }
    if (abs >= 1000) forms.add(String(abs));
  }
  return [...forms];
}

function expectNoAmounts(body: string, forms: string[]): void {
  expect(forms.length).toBeGreaterThan(0);
  for (const form of forms) {
    const escaped = form.replace(/[.,$]/g, (ch) => `\\${ch}`);
    expect(body, form).not.toMatch(new RegExp(`(?<![\\d.,])${escaped}(?![\\d])`));
  }
}

async function reset(f: Fixture) {
  await f.t.db.delete(emailOutbox);
  await f.t.db.delete(notificationSettings);
  await f.t.db.delete(payrollEntries);
  await f.t.db.delete(payrollRuns);
}

const sortIds = (ids: string[]) => [...ids].sort();

let f: Fixture;
beforeAll(async () => {
  f = await boot();
}, 180_000);
afterAll(async () => f.t.close());

// ---------------------------------------------------------------------------
// Admin helper
// ---------------------------------------------------------------------------

describe("notify/admins.ts adminUserIds", () => {
  it("A1 returns every non-banned admin and no employee", async () => {
    const mod = (await import("../src/notify/admins.js")) as Any;
    expect(typeof mod.adminUserIds).toBe("function");
    const ids: string[] = await mod.adminUserIds(f.t.db);
    expect(sortIds(ids)).toEqual(sortIds([f.admins.a, f.admins.b]));
  });

  it("A2 the deposit and filing services use it instead of private copies", () => {
    for (const file of ["deposits/service.ts", "filings/service.ts"]) {
      const src = readFileSync(resolve(ROOT, "apps/server/src", file), "utf8");
      expect(src, file).not.toMatch(/async function adminUserIds/);
      expect(src, file).toMatch(/from "\.\.\/notify\/admins\.js"/);
    }
  });
});

// ---------------------------------------------------------------------------
// notIssuedRuns
// ---------------------------------------------------------------------------

describe("notIssuedRuns(db, today)", () => {
  beforeEach(async () => reset(f));

  it("N1 approved runs with a pay date on or before today, in D2 order, exact fields", async () => {
    const e1 = await createEmployee(f.t, 400000, "Reminder Worker");
    const e2 = await createEmployee(f.t, 400000, "Reminder Worker");
    // Inserted out of D2 order: the later pay date gets the lower id.
    const dec = await insertRun(f, e1, "2026-12", "2026-12-01");
    const nov = await insertRun(f, e2, "2026-11", "2026-11-15");
    const rows = await (await autoIssue()).notIssuedRuns(f.t.db, "2026-12-01");
    expect(rows).toEqual([
      {
        publicId: nov.publicId,
        employeeId: e2,
        periodStart: "2026-11-01",
        periodEnd: "2026-11-30",
        payDate: "2026-11-15",
        late: null,
      },
      {
        publicId: dec.publicId,
        employeeId: e1,
        periodStart: "2026-12-01",
        periodEnd: "2026-12-31",
        payDate: "2026-12-01",
        late: null,
      },
    ]);
  });

  it("N2 a future pay date is excluded", async () => {
    const e = await createEmployee(f.t, 400000, "Reminder Worker");
    await insertRun(f, e, "2026-12", "2026-12-15");
    expect(await (await autoIssue()).notIssuedRuns(f.t.db, "2026-12-14")).toEqual([]);
    expect(await (await autoIssue()).notIssuedRuns(f.t.db, "2026-12-15")).toHaveLength(1);
  });

  it("N3 draft, awaiting_approval, issued and void runs are excluded", async () => {
    const e = await createEmployee(f.t, 400000, "Reminder Worker");
    await insertRun(f, e, "2026-07", "2026-07-15", { status: "draft" });
    await insertRun(f, e, "2026-08", "2026-08-15", { status: "awaiting_approval" });
    await insertRun(f, e, "2026-09", "2026-09-15", { status: "issued" });
    await insertRun(f, e, "2026-10", "2026-10-15", { status: "void" });
    expect(await (await autoIssue()).notIssuedRuns(f.t.db, "2026-12-03")).toEqual([]);
  });

  it("N4 late: quarter ended; NY month ended; TX in the same month is not late", async () => {
    const q = await createEmployee(f.t, 400000, "Reminder Worker");
    const ny = await createEmployee(f.t, 400000, "Reminder Worker");
    const tx = await createEmployee(f.t, 400000, "Reminder Worker");
    const sep = await insertRun(f, q, "2026-09", "2026-09-30");
    const nyRun = await insertRun(f, ny, "2026-11", "2026-11-15", { workState: "NY" });
    const txRun = await insertRun(f, tx, "2026-11", "2026-11-15", { workState: "TX" });
    const byId = new Map(
      (await (await autoIssue()).notIssuedRuns(f.t.db, "2026-12-01")).map((r) => [
        r.publicId,
        r.late,
      ]),
    );
    expect(byId.get(sep.publicId)).toBe("quarter_ended");
    expect(byId.get(nyRun.publicId)).toBe("month_ended");
    expect(byId.get(txRun.publicId)).toBeNull();
  });

  it("N5 pay date 2026-09-30, today 2026-10-02: quarter ended", async () => {
    const e = await createEmployee(f.t, 400000, "Reminder Worker");
    await insertRun(f, e, "2026-09", "2026-09-30");
    const rows = await (await autoIssue()).notIssuedRuns(f.t.db, "2026-10-02");
    expect(rows.map((r) => r.late)).toEqual(["quarter_ended"]);
  });

  it("N6 same pay date: ordered by period start, not by id", async () => {
    const e1 = await createEmployee(f.t, 400000, "Reminder Worker");
    const e2 = await createEmployee(f.t, 400000, "Reminder Worker");
    const nov = await insertRun(f, e1, "2026-11", "2026-11-15");
    const oct = await insertRun(f, e2, "2026-10", "2026-11-15");
    const rows = await (await autoIssue()).notIssuedRuns(f.t.db, "2026-12-01");
    expect(rows.map((r) => [r.publicId, r.periodStart])).toEqual([
      [oct.publicId, "2026-10-01"],
      [nov.publicId, "2026-11-01"],
    ]);
  });

  it("N7 same pay date and period start: ordered by id", async () => {
    const e1 = await createEmployee(f.t, 400000, "Reminder Worker");
    const e2 = await createEmployee(f.t, 400000, "Reminder Worker");
    const first = await insertRun(f, e1, "2026-11", "2026-11-15");
    const second = await insertRun(f, e2, "2026-11", "2026-11-15");
    // An UPDATE moves the first row to the end of the heap, so an unordered
    // scan would return it last.
    await f.t.db
      .update(payrollRuns)
      .set({ createdBy: "test-moved" })
      .where(eq(payrollRuns.id, first.id));
    const rows = await (await autoIssue()).notIssuedRuns(f.t.db, "2026-12-01");
    expect(first.id).toBeLessThan(second.id);
    expect(rows.map((r) => r.publicId)).toEqual([first.publicId, second.publicId]);
  });

  it("N8 pay date 2026-12-31: not late on 2026-12-31, quarter_ended on 2027-01-01", async () => {
    const e = await createEmployee(f.t, 400000, "Reminder Worker");
    await insertRun(f, e, "2026-12", "2026-12-31");
    const mod = await autoIssue();
    expect((await mod.notIssuedRuns(f.t.db, "2026-12-31")).map((r) => r.late)).toEqual([null]);
    expect((await mod.notIssuedRuns(f.t.db, "2027-01-01")).map((r) => r.late)).toEqual([
      "quarter_ended",
    ]);
  });

  it("N9 today is the quarter end (or NY month end): not late yet", async () => {
    const q = await createEmployee(f.t, 400000, "Reminder Worker");
    const ny = await createEmployee(f.t, 400000, "Reminder Worker");
    await insertRun(f, q, "2026-09", "2026-09-15");
    await insertRun(f, ny, "2026-11", "2026-11-15", { workState: "NY" });
    const mod = await autoIssue();
    expect((await mod.notIssuedRuns(f.t.db, "2026-09-30")).map((r) => r.late)).toEqual([null]);
    const nov = (await mod.notIssuedRuns(f.t.db, "2026-11-30")).filter(
      (r) => r.payDate === "2026-11-15",
    );
    expect(nov.map((r) => r.late)).toEqual([null]);
  });
});

// ---------------------------------------------------------------------------
// sendIssueReminders
// ---------------------------------------------------------------------------

describe("sendIssueReminders — daily digest", () => {
  beforeEach(async () => reset(f));

  it("R1 an empty list sends nothing", async () => {
    const r = await (await autoIssue()).sendIssueReminders(f.deps, {
      now: new Date("2026-12-03T06:41:00Z"),
    });
    expect(r.sent).toBe(0);
    expect(await reminderMail(f)).toEqual([]);
  });

  it("R2 two ticks on one day → one digest per non-banned admin, with the day marker", async () => {
    const e = await createEmployee(f.t, 400000, "Reminder Worker");
    await insertRun(f, e, "2026-11", "2026-11-15");
    const mod = await autoIssue();
    const first = await mod.sendIssueReminders(f.deps, { now: new Date("2026-12-03T06:41:00Z") });
    const second = await mod.sendIssueReminders(f.deps, { now: new Date("2026-12-03T15:00:00Z") });
    expect(first.sent).toBe(2);
    expect(second.sent).toBe(0);
    const mail = await reminderMail(f);
    expect(sortIds(mail.map((m) => m.userId))).toEqual(sortIds([f.admins.a, f.admins.b]));
    for (const m of mail) {
      expect(m.bodyHtml).toContain("<!-- issue-reminder:2026-12-03 -->");
      expect(m.subject).toMatch(/ — payroll not issued yet$/);
    }
  });

  it("R3 the next day sends a new digest", async () => {
    const e = await createEmployee(f.t, 400000, "Reminder Worker");
    await insertRun(f, e, "2026-11", "2026-11-15");
    const mod = await autoIssue();
    await mod.sendIssueReminders(f.deps, { now: new Date("2026-12-03T06:41:00Z") });
    const next = await mod.sendIssueReminders(f.deps, { now: new Date("2026-12-04T06:41:00Z") });
    expect(next.sent).toBe(2);
    const mail = await reminderMail(f);
    expect(mail).toHaveLength(4);
    expect(mail.filter((m) => m.bodyHtml.includes("issue-reminder:2026-12-04"))).toHaveLength(2);
  });

  it("R4 an issued or voided run is dropped from the next digest", async () => {
    const e1 = await createEmployee(f.t, 400000, "Reminder Dropped");
    const e2 = await createEmployee(f.t, 400000, "Reminder Kept");
    const e3 = await createEmployee(f.t, 400000, "Reminder Voided");
    const issued = await insertRun(f, e1, "2026-11", "2026-11-15");
    await insertRun(f, e2, "2026-11", "2026-11-15");
    const voided = await insertRun(f, e3, "2026-11", "2026-11-15");
    const mod = await autoIssue();
    await mod.sendIssueReminders(f.deps, { now: new Date("2026-12-03T06:41:00Z") });
    const day1 = (await reminderMail(f))[0]!;
    expect(day1.subject).toMatch(/ — 3 payrolls not issued yet$/);
    await f.t.db.update(payrollRuns).set({ status: "issued" }).where(eq(payrollRuns.id, issued.id));
    await f.t.db.update(payrollRuns).set({ status: "void" }).where(eq(payrollRuns.id, voided.id));
    await mod.sendIssueReminders(f.deps, { now: new Date("2026-12-04T06:41:00Z") });
    const day2 = (await reminderMail(f)).find((m) => m.bodyHtml.includes("2026-12-04"))!;
    expect(day2.subject).toMatch(/ — payroll not issued yet$/);
    expect(day2.bodyHtml).toContain("Reminder Kept");
    expect(day2.bodyHtml).not.toContain("Reminder Dropped");
    expect(day2.bodyHtml).not.toContain("Reminder Voided");
  });

  it("R5 `exclude` drops runs; nothing left → no email", async () => {
    const e = await createEmployee(f.t, 400000, "Reminder Worker");
    const run = await insertRun(f, e, "2026-11", "2026-11-15");
    const r = await (await autoIssue()).sendIssueReminders(f.deps, {
      now: new Date("2026-12-03T06:41:00Z"),
      exclude: [run.publicId],
    });
    expect(r.sent).toBe(0);
    expect(await reminderMail(f)).toEqual([]);
  });

  it("R6 an admin who turned it off gets the row drained as suppressed", async () => {
    const e = await createEmployee(f.t, 400000, "Reminder Worker");
    await insertRun(f, e, "2026-11", "2026-11-15");
    await f.t.db
      .insert(notificationSettings)
      .values({ userId: f.admins.a, eventType: "payroll_issue_pending", enabled: false });
    await (await autoIssue()).sendIssueReminders(f.deps, {
      now: new Date("2026-12-03T06:41:00Z"),
    });
    await drainOutbox({
      db: f.t.db,
      config: f.t.config,
      resolveRecipientEmail: async () => null,
      log: () => {},
    });
    const mail = await reminderMail(f);
    expect(mail.find((m) => m.userId === f.admins.a)?.status).toBe("suppressed");
    expect(mail.find((m) => m.userId === f.admins.b)?.status).not.toBe("suppressed");
  });

  it("R7 a quarter-ended run is marked 'confirm the payment' in the digest", async () => {
    const e = await createEmployee(f.t, 400000, "Reminder Late");
    await insertRun(f, e, "2026-09", "2026-09-30");
    await (await autoIssue()).sendIssueReminders(f.deps, {
      now: new Date("2026-10-02T06:41:00Z"),
    });
    const m = (await reminderMail(f))[0]!;
    expect(m.bodyHtml).toContain("<em>confirm the payment to issue it</em>");
    expect(m.bodyHtml).toContain("only you can confirm the payment was made");
    expect(m.bodyHtml).toContain("pay date 2026-09-30");
  });

  it("R8 the digest carries no amounts", async () => {
    const e = await createEmployee(f.t, 412345, "Reminder Money");
    const { run: draft } = await withClock("2026-11-10T09:00:00Z", () =>
      gen(f.t, e, monthPeriod("2026-11", "2026-11-15")),
    );
    await withClock("2026-11-10T09:00:00Z", () => transition(f.t, draft.publicId, "approve"));
    await (await autoIssue()).sendIssueReminders(f.deps, {
      now: new Date("2026-12-03T06:41:00Z"),
    });
    const m = (await reminderMail(f))[0]!;
    expect(m.bodyHtml).toContain("Reminder Money");
    expect(m.bodyHtml).not.toContain("$");
    expectNoAmounts(m.bodyHtml, await amountForms(f, draft.id));
  });

  it("R9 the marker text in another event's email does not block the digest", async () => {
    const e = await createEmployee(f.t, 400000, "Reminder Worker");
    await insertRun(f, e, "2026-11", "2026-11-15");
    await f.t.db.insert(emailOutbox).values({
      userId: f.admins.a,
      eventType: "payroll_draft_ready",
      subject: "Test Co — payroll draft ready",
      bodyHtml: "<p>issue-reminder:2026-12-03</p><!-- issue-reminder:2026-12-03 -->",
    });
    const r = await (await autoIssue()).sendIssueReminders(f.deps, {
      now: new Date("2026-12-03T06:41:00Z"),
    });
    expect(r.sent).toBe(2);
    expect(await reminderMail(f)).toHaveLength(2);
  });

  it("R10 an employee name holding the marker text does not block the next day's digest", async () => {
    const e = await createEmployee(f.t, 400000, "Name <!-- issue-reminder:2026-12-04 -->");
    await insertRun(f, e, "2026-11", "2026-11-15");
    const mod = await autoIssue();
    expect(
      (await mod.sendIssueReminders(f.deps, { now: new Date("2026-12-03T06:41:00Z") })).sent,
    ).toBe(2);
    expect(
      (await mod.sendIssueReminders(f.deps, { now: new Date("2026-12-04T06:41:00Z") })).sent,
    ).toBe(2);
  });

  it("R11 two concurrent calls send exactly one digest per admin", async () => {
    const e = await createEmployee(f.t, 400000, "Reminder Worker");
    await insertRun(f, e, "2026-11", "2026-11-15");
    const mod = await autoIssue();
    const now = new Date("2026-12-03T06:41:00Z");
    const [a, b] = await Promise.all([
      mod.sendIssueReminders(f.deps, { now }),
      mod.sendIssueReminders(f.deps, { now }),
    ]);
    expect(a.sent + b.sent).toBe(2);
    const mail = await reminderMail(f);
    expect(sortIds(mail.map((m) => m.userId))).toEqual(sortIds([f.admins.a, f.admins.b]));
  });
});

// ---------------------------------------------------------------------------
// Timezone boundary
// ---------------------------------------------------------------------------

describe("today is the company-local date, never the UTC date", () => {
  beforeEach(async () => reset(f));

  it("T1 Madrid: 00:30 local on 12-15 (23:30Z on 12-14) → due; 23:30 local on 12-14 → not", async () => {
    const e = await createEmployee(f.t, 400000, "Reminder Worker");
    await insertRun(f, e, "2026-12", "2026-12-15");
    const mod = await autoIssue();
    const notYet = await mod.sendIssueReminders(f.deps, {
      now: new Date("2026-12-14T22:30:00Z"),
    });
    expect(notYet.sent).toBe(0);
    const due = await mod.sendIssueReminders(f.deps, { now: new Date("2026-12-14T23:30:00Z") });
    expect(due.sent).toBe(2);
    expect((await reminderMail(f))[0]!.bodyHtml).toContain("issue-reminder:2026-12-15");
  });

  it("T2 New York at 2026-12-15T03:00Z (22:00 on 12-14) → not due", async () => {
    const e = await createEmployee(f.t, 400000, "Reminder Worker");
    await insertRun(f, e, "2026-12", "2026-12-15");
    const config = { ...f.t.config, appTz: "America/New_York" };
    expect(localDate(new Date("2026-12-15T03:00:00Z"), config.appTz)).toBe("2026-12-14");
    const r = await (await autoIssue()).sendIssueReminders(
      { db: f.t.db, config },
      { now: new Date("2026-12-15T03:00:00Z") },
    );
    expect(r.sent).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Endpoint
// ---------------------------------------------------------------------------

describe("GET /api/admin/payroll-runs/not-issued", () => {
  beforeEach(async () => reset(f));

  const get = (cookie: string) =>
    f.t.app.inject({
      method: "GET",
      url: "/api/admin/payroll-runs/not-issued",
      headers: sessionHeader(cookie),
    });

  it("E1 a non-admin gets 403", async () => {
    const res = await get(f.employeeCookie);
    expect(res.statusCode).toBe(403);
  });

  it("E2 admin: today + runs with needsLateConfirmation; no amounts, no names", async () => {
    f.setNow("2026-12-03T09:00:00Z");
    const e = await createEmployee(f.t, 412345, "Endpoint Person");
    const { run: draft } = await withClock("2026-11-10T09:00:00Z", () =>
      gen(f.t, e, monthPeriod("2026-11", "2026-11-15")),
    );
    await withClock("2026-11-10T09:00:00Z", () => transition(f.t, draft.publicId, "approve"));
    const late = await insertRun(f, e, "2026-09", "2026-09-30");
    await insertRun(f, e, "2026-12", "2026-12-15"); // future: not listed
    const res = await get(f.adminCookie);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toEqual({
      today: "2026-12-03",
      runs: [
        {
          publicId: late.publicId,
          employeeId: e,
          periodStart: "2026-09-01",
          periodEnd: "2026-09-30",
          payDate: "2026-09-30",
          needsLateConfirmation: true,
        },
        {
          publicId: draft.publicId,
          employeeId: e,
          periodStart: "2026-11-01",
          periodEnd: "2026-11-30",
          payDate: "2026-11-15",
          needsLateConfirmation: false,
        },
      ],
    });
    expect(res.body).not.toContain("Endpoint Person");
    expect(res.body).not.toMatch(/runSnapshot|amount/);
    // Public ids are random hex; drop them so a digit run inside one cannot match.
    const body = res.body.replaceAll(draft.publicId, "").replaceAll(late.publicId, "");
    expectNoAmounts(body, await amountForms(f, draft.id));
  });
});

// ---------------------------------------------------------------------------
// Notifications package + settings label
// ---------------------------------------------------------------------------

describe("payroll_issue_pending event and template", () => {
  const n = notifications as Any;

  it("P1 EVENT_TYPE, WORKFLOW_EVENTS and admin audience", () => {
    expect(n.EVENT_TYPE.payrollIssuePending).toBe("payroll_issue_pending");
    expect(n.WORKFLOW_EVENTS).toContain("payroll_issue_pending");
    expect(n.EVENT_AUDIENCE.payroll_issue_pending).toBe("admin");
    expect(n.workflowEventsFor({ isAdmin: false, employmentType: "w2" })).not.toContain(
      "payroll_issue_pending",
    );
  });

  it("P2 every WORKFLOW_EVENTS entry has a MySettingsView label; the new one has the exact copy", () => {
    const src = readFileSync(resolve(ROOT, "apps/web/src/views/my/MySettingsView.vue"), "utf8");
    for (const ev of n.WORKFLOW_EVENTS as string[]) {
      expect(src, ev).toMatch(new RegExp(`\\b${ev}: \\{`));
    }
    const flat = src.replace(/\s+/g, " ");
    expect(flat).toContain('label: "Payroll not issued"');
    expect(flat).toContain(
      `blurb: "Daily reminder when an approved payroll's pay date has passed and it isn't issued yet (admins)"`,
    );
  });

  it("P3 one run: exact subject, HTML and text", () => {
    const r = n.payrollIssuePending(CTX, {
      runs: [
        {
          employeeName: "Ann <Test>",
          periodStart: "2026-11-01",
          periodEnd: "2026-11-30",
          payDate: "2026-11-15",
          needsLateConfirmation: false,
        },
      ],
    });
    expect(r.subject).toBe("Test Co — payroll not issued yet");
    expect(r.html).toContain(
      "<p>These payrolls are approved, but their pay date has come or passed and they haven't been issued yet:</p>",
    );
    expect(r.html).toContain(
      "<li><strong>Ann &lt;Test&gt;</strong> — period 2026-11-01 → 2026-11-30, pay date 2026-11-15</li>",
    );
    expect(r.html).toContain(
      "<p>Until a payroll is issued, the employee has no payslip for it, and it isn't counted in your tax deposits or filings in Wagon Payroll.</p>",
    );
    expect(r.html).not.toContain("confirm the payment");
    expect(r.html).toContain('<p><a href="http://localhost">Log in to issue them</a>.</p>');
    expect(r.text).toContain(
      "These payrolls are approved, but their pay date has come or passed and they haven't been issued yet:\n\n- Ann <Test> — period 2026-11-01 to 2026-11-30, pay date 2026-11-15\n\nUntil a payroll is issued, the employee has no payslip for it, and it isn't counted in your tax deposits or filings in Wagon Payroll.\n\nLog in to issue them: http://localhost",
    );
  });

  it("P4 several runs, one late: plural subject, late marker and note", () => {
    const r = n.payrollIssuePending(CTX, {
      runs: [
        {
          employeeName: "Ann Test",
          periodStart: "2026-09-01",
          periodEnd: "2026-09-30",
          payDate: "2026-09-30",
          needsLateConfirmation: true,
        },
        {
          employeeName: "Bob Test",
          periodStart: "2026-11-01",
          periodEnd: "2026-11-30",
          payDate: "2026-11-15",
          needsLateConfirmation: false,
        },
      ],
    });
    expect(r.subject).toBe("Test Co — 2 payrolls not issued yet");
    expect(r.html).toContain(
      "<li><strong>Ann Test</strong> — period 2026-09-01 → 2026-09-30, pay date 2026-09-30 — <em>confirm the payment to issue it</em></li>",
    );
    expect(r.html).toContain(
      `<p>Payrolls marked "confirm the payment" can't be issued automatically, because their tax period has ended and only you can confirm the payment was made.</p>`,
    );
    expect(r.text).toContain(
      "- Ann Test — period 2026-09-01 to 2026-09-30, pay date 2026-09-30 (confirm the payment to issue it)\n- Bob Test — period 2026-11-01 to 2026-11-30, pay date 2026-11-15",
    );
    expect(r.text).toContain(
      `\n\nPayrolls marked "confirm the payment" can't be issued automatically, because their tax period has ended and only you can confirm the payment was made.\n\nLog in to issue them: http://localhost`,
    );
  });
});

// ---------------------------------------------------------------------------
// Web: API client + dashboard banner (source checks; the web app has no runner)
// ---------------------------------------------------------------------------

describe("web: notIssued client and dashboard banner", () => {
  const api = () => readFileSync(resolve(ROOT, "apps/web/src/lib/api.ts"), "utf8");
  const dash = () =>
    readFileSync(resolve(ROOT, "apps/web/src/views/admin/AdminDashboardView.vue"), "utf8");

  it("W1 adminPayrollApi.notIssued() calls GET /api/admin/payroll-runs/not-issued", () => {
    expect(api()).toMatch(
      /notIssued: \(\) =>\s*get<[^>]+>\("\/api\/admin\/payroll-runs\/not-issued"\)/,
    );
  });

  it("W2 the dashboard loads it, hides the banner on failure, and shows the exact copy", () => {
    const src = dash();
    const flat = src.replace(/\s+/g, " ");
    expect(src).toContain("adminPayrollApi.notIssued()");
    // A failed fetch must not fail the dashboard: it resolves to null.
    expect(flat).toMatch(/adminPayrollApi\.notIssued\(\)\.catch\(\(\) => null\)/);
    expect(flat).toContain('severity="warn"');
    expect(flat).toContain("A payroll is approved but not issued.");
    expect(flat).toContain("payrolls are approved but not issued.");
    expect(flat).toContain(
      "Their pay date has come or passed. Until a payroll is issued, the employee has no payslip for it and it isn't counted in your tax deposits or filings. Open each one to issue it.",
    );
    expect(flat).toContain(
      "— its tax period has ended, so you'll need to confirm the payment to issue it",
    );
    expect(flat).toMatch(/name: 'admin-payroll-run'/);
    expect(flat).toContain("— pay date {{ date(");
  });
});
