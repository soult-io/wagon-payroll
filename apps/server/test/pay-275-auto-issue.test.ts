/**
 * PAY-275 part B2: the auto-issue job (autoIssueTick) and its place in the
 * daily tick. Written fail-first by the payroll-calc-auditor; the coder may
 * not edit it. Synthetic data only (public repo).
 *
 * Contract (spec PAY-275 S3-S8, "auto-issue.ts", "scheduler.ts", "Tests";
 * overridden by the Product Lead amendments in PAY-275-copy.md and brain
 * #4729):
 *  - autoIssueTick({ db, config }, { now }) -> { issued: number,
 *    refusedRunIds: string[], ... }. today = localDate(now, APP_TZ).
 *  - Eligible: status approved, pay_date <= today, lateTrigger(...) null AND
 *    (PL-4) payDate.slice(0, 7) === today.slice(0, 7). Older approved runs
 *    are not touched (no issue, no refusal); they stay in the reminder.
 *  - Issue = transitionRunDetailed(..., { action: "issue", actorId:
 *    "scheduler", trigger: "pay_date" }). run.issue audit: actor
 *    "scheduler", after.trigger "pay_date". One payslip_issued row.
 *  - S5: trigger "pay_date" with payDate > today -> PayrollServiceError
 *    issue_not_due, nothing written.
 *  - S6: the same employee has an earlier open run (draft, awaiting_approval
 *    or approved) by the D2 key in the same year -> refused earlier_run_open.
 *  - PL-1: payroll_auto_issued is ONE digest per admin per tick, written
 *    after the loop, listing every run issued in the tick; dedup marker
 *    `auto-issued:<today>`.
 *  - Refusal: audit run.auto_issue_refused (actor "scheduler", after exactly
 *    { payDate, reason }), plus one payroll_auto_issue_refused row per admin
 *    unless a row already carries `auto-issue-refused:<publicId>:<code>`.
 *    Always on; never err.message; no amounts.
 *  - dailyTick: refused runs of the tick are excluded from that tick's
 *    payroll_issue_pending digest (exclude = refusedRunIds).
 *
 * Fixture employee: TX (no state income tax), no Form W-4 on file, 4,000.00
 * monthly salary, a login (so payslip_issued is written). APP_TZ
 * Europe/Madrid unless stated. Two non-banned admins.
 *
 * Amounts: the auditor's oracle (scratch Python decimal, half-up to the
 * cent), never the engine:
 *  - FIT: Pub 15-T (2026) Worksheet 1A, annual percentage method; no W-4 ->
 *    Single, no Step 2/3/4 entries. 1a 4,000.00 x 12 = 1c 48,000.00; 1g
 *    8,600 (box 2 not checked, not MFJ); 1i 39,400.00. STANDARD Single row
 *    A 19,900 / B 57,900 / C 1,240.00 / D 12%: 2h = 1,240.00 + 0.12 x
 *    19,500.00 = 3,580.00 annual; / 12 = 298.333 -> 298.33.
 *  - Social Security 6.2% each side (Pub 15 (2026) s.9; YTD far below the
 *    2026 wage base): 248.00. Medicare 1.45% each side, no Additional
 *    Medicare (YTD < 200,000): 58.00.
 *  - Federal monthly deposit (Pub 15 (2026) s.11, monthly schedule: FIT +
 *    employee and employer SS + employee and employer Medicare; FUTA is
 *    Form 940, not in this row) = 298.33 + 2 x 248.00 + 2 x 58.00 = 910.33,
 *    due the 15th of the following month: 2027-01-15 (a Friday).
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, asc, eq, ne } from "drizzle-orm";
import { auditEvents, emailOutbox, employees, payrollRuns, taxDeposits } from "@payroll/db";
import type { AppConfig } from "../src/config.js";
import type { Db } from "../src/db.js";
import { autoIssueTick } from "../src/payroll/auto-issue.js";
import { dailyTick } from "../src/payroll/scheduler.js";
import { transitionRun, transitionRunDetailed } from "../src/payroll/runs.js";
import { PayrollServiceError } from "../src/payroll/errors.js";
import { inviteAndOnboard } from "./flow-helpers.js";
import {
  audits,
  bootL4,
  type Emp,
  hasAmount,
  type L4Env,
  makeEmployee,
  resetL4,
  runByPublicId,
  runStatus,
} from "./pay-193-l4-harness.js";
import {
  gen,
  insertIssuedHistoryRun,
  insertW4,
  monthPeriod,
  withClock,
} from "./pay-date-helpers.js";

// ---------------------------------------------------------------- oracle (cents)

const GROSS = 400_000;
const FIT = 29_833;
const SS = 24_800;
const MEDICARE = 5_800;
const NET = GROSS - FIT - SS - MEDICARE; // 339_567
const FEDERAL_DEPOSIT = FIT + 2 * SS + 2 * MEDICARE; // 91_033

/** Every money form of the run's figures that must never appear in an email. */
const MONEY_FORMS = [GROSS, FIT, SS, MEDICARE, NET, FEDERAL_DEPOSIT].flatMap((c) => [
  (c / 100).toFixed(2),
  (c / 100).toLocaleString("en-US", { minimumFractionDigits: 2 }),
]);

// ---------------------------------------------------------------- harness

interface Deps {
  db: Db;
  config: AppConfig;
}

type TickResult = { issued: number; refusedRunIds: string[] } & Record<string, unknown>;

let env: L4Env;
let deps: Deps;
let admins: string[];

beforeAll(async () => {
  env = await bootL4({ adminEmail: "pay-275-b2-admin-a@test.dev" });
  const b = await inviteAndOnboard(env.t, { email: "pay-275-b2-admin-b@test.dev", role: "admin" });
  admins = [env.adminId, b.userId].sort();
  deps = { db: env.t.db, config: env.t.config };
}, 120_000);

afterAll(async () => {
  await env.t.close();
});

beforeEach(async () => {
  await resetL4(env.t);
  env.setNow("2026-12-03T10:00:00Z");
});

function employee(): Promise<Emp> {
  return makeEmployee(env.t, {
    grossCents: GROSS,
    state: "TX",
    withUser: true,
    label: "PAY275B2 Synthetic",
  });
}

function dayBefore(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** An engine draft, generated at `at` (UTC instant). */
async function draftAt(emp: Emp, ym: string, payDate: string, at: string) {
  const { run } = await withClock(at, () => gen(env.t, emp.id, monthPeriod(ym, payDate)));
  return run;
}

/** Approve at `at` (UTC instant) through the service, as an admin. */
async function approveAt(publicId: string, at: string): Promise<string> {
  const run = await transitionRun(
    { ...deps, clock: () => new Date(at) },
    { publicId, action: "approve", actorId: env.adminId },
  );
  return run.status;
}

/**
 * A run generated and approved at 10:00Z on the day before its pay date (so
 * approve does not issue, S2). Returns publicId and the employee.
 */
async function approvedRun(
  ym: string,
  payDate: string,
  emp?: Emp,
): Promise<{ publicId: string; id: number; emp: Emp }> {
  const e = emp ?? (await employee());
  const at = `${dayBefore(payDate)}T10:00:00Z`;
  const run = await draftAt(e, ym, payDate, at);
  expect(await approveAt(run.publicId, at)).toBe("approved");
  return { publicId: run.publicId, id: run.id, emp: e };
}

function tick(now: string, config: AppConfig = env.t.config): Promise<TickResult> {
  return autoIssueTick({ db: env.t.db, config }, { now: new Date(now) }) as Promise<TickResult>;
}

async function outbox(eventType: string) {
  const rows = await env.t.db
    .select()
    .from(emailOutbox)
    .where(eq(emailOutbox.eventType, eventType))
    .orderBy(asc(emailOutbox.id));
  return rows;
}

async function countAll() {
  return {
    outbox: (await env.t.db.select({ id: emailOutbox.id }).from(emailOutbox)).length,
    audits: (await env.t.db.select({ id: auditEvents.id }).from(auditEvents)).length,
  };
}

/** The employee's name as the email templates render it (`<strong>{name}</strong>`). */
async function nameOf(emp: Emp): Promise<string> {
  const r = await env.t.db
    .select({ n: employees.legalName })
    .from(employees)
    .where(eq(employees.id, emp.id));
  return `<strong>${r[0]!.n}</strong>`;
}

async function federalDeposit(periodStart: string) {
  return env.t.db
    .select()
    .from(taxDeposits)
    .where(
      and(
        eq(taxDeposits.jurisdiction, "federal"),
        eq(taxDeposits.periodStart, periodStart),
        ne(taxDeposits.status, "superseded"),
      ),
    );
}

const sorted = (xs: string[]) => [...xs].sort();

// ---------------------------------------------------------------- the job on the pay date

describe("autoIssueTick on the pay date", () => {
  it("J1 approved, pay date today (12-15, Madrid 07:41): issued; run.issue actor scheduler, trigger pay_date; one payslip_issued; one auto-issued digest per admin listing the run", async () => {
    const { publicId, emp } = await approvedRun("2026-12", "2026-12-15");
    const r = await tick("2026-12-15T06:41:00Z");
    const issueRows = await audits(env.t, "run.issue", publicId);
    const digest = await outbox("payroll_auto_issued");
    const name = await nameOf(emp);
    expect({
      issued: r.issued,
      refusedRunIds: r.refusedRunIds,
      db: await runStatus(env.t, publicId),
      issueRows: issueRows.map((a) => ({ actor: a.actorId, before: a.before, after: a.after })),
      refused: (await audits(env.t, "run.auto_issue_refused")).length,
      payslips: (await outbox("payslip_issued")).length,
      digestTo: sorted(digest.map((m) => m.userId)),
    }).toEqual({
      issued: 1,
      refusedRunIds: [],
      db: "issued",
      issueRows: [
        {
          actor: "scheduler",
          before: { status: "approved" },
          after: { status: "issued", trigger: "pay_date" },
        },
      ],
      refused: 0,
      payslips: 1,
      digestTo: admins,
    });
    for (const m of digest) {
      expect(m.subject).toMatch(/ — payroll issued — make sure the payment went out$/);
      expect(m.bodyHtml).toContain(name);
      expect(m.bodyHtml).toContain("pay date 2026-12-15");
      expect(m.bodyHtml).toContain("auto-issued:2026-12-15");
      for (const f of MONEY_FORMS) expect(m.bodyHtml, f).not.toContain(f);
      expect(m.bodyHtml).not.toContain("$");
    }
  });

  it("J2 two runs issued in one tick: still ONE digest per admin (PL-1), listing both, plural subject", async () => {
    const a = await approvedRun("2026-12", "2026-12-15");
    const b = await approvedRun("2026-12", "2026-12-15");
    const r = await tick("2026-12-15T06:41:00Z");
    const digest = await outbox("payroll_auto_issued");
    expect({ issued: r.issued, to: sorted(digest.map((m) => m.userId)) }).toEqual({
      issued: 2,
      to: admins,
    });
    for (const m of digest) {
      expect(m.subject).toMatch(/ — 2 payrolls issued — make sure the payments went out$/);
      expect(m.bodyHtml).toContain(await nameOf(a.emp));
      expect(m.bodyHtml).toContain(await nameOf(b.emp));
    }
  });

  it("J3 a tick that issues nothing writes no auto-issued digest", async () => {
    await approvedRun("2026-12", "2026-12-20");
    const r = await tick("2026-12-15T06:41:00Z");
    expect({ issued: r.issued, digest: (await outbox("payroll_auto_issued")).length }).toEqual({
      issued: 0,
      digest: 0,
    });
  });
});

// ---------------------------------------------------------------- future pay date (S5)

describe("future pay date", () => {
  it("F1 the job leaves a run paid 12-16 approved on 12-15; no audit, no email", async () => {
    const { publicId } = await approvedRun("2026-12", "2026-12-16");
    const before = await countAll();
    const r = await tick("2026-12-15T06:41:00Z");
    expect({
      issued: r.issued,
      db: await runStatus(env.t, publicId),
      delta: await countAll(),
    }).toEqual({ issued: 0, db: "approved", delta: before });
  });

  it("F2 a direct transitionRunDetailed issue with trigger pay_date before the pay date -> issue_not_due; status and rows unchanged", async () => {
    const { publicId } = await approvedRun("2026-12", "2026-12-16");
    const before = await countAll();
    const err = await transitionRunDetailed(
      { ...deps, clock: () => new Date("2026-12-15T06:41:00Z") },
      // biome-ignore lint/suspicious/noExplicitAny: trigger is the new B2 input
      { publicId, action: "issue", actorId: "scheduler", trigger: "pay_date" } as any,
    ).then(
      () => null,
      (e: unknown) => e,
    );
    expect({
      isServiceError: err instanceof PayrollServiceError,
      code: (err as { code?: string } | null)?.code,
      db: await runStatus(env.t, publicId),
      payslips: (await outbox("payslip_issued")).length,
      issueAudits: (await audits(env.t, "run.issue", publicId)).length,
      outboxDelta: (await countAll()).outbox - before.outbox,
    }).toEqual({
      isServiceError: true,
      code: "issue_not_due",
      db: "approved",
      payslips: 0,
      issueAudits: 0,
      outboxDelta: 0,
    });
  });

  it("F3 manual early issue (no trigger) is unchanged: issued before the pay date", async () => {
    const { publicId } = await approvedRun("2026-12", "2026-12-16");
    const run = await transitionRun(
      { ...deps, clock: () => new Date("2026-12-15T06:41:00Z") },
      { publicId, action: "issue", actorId: env.adminId },
    );
    expect(run.status).toBe("issued");
  });
});

// ---------------------------------------------------------------- PL-4 month limit

describe("PL-4: only runs whose pay-date month is the current month", () => {
  it("M1 pay date 12-15, first tick 12-20 (same month, catch-up) -> issued", async () => {
    const { publicId } = await approvedRun("2026-12", "2026-12-15");
    const r = await tick("2026-12-20T06:41:00Z");
    expect({ issued: r.issued, db: await runStatus(env.t, publicId) }).toEqual({
      issued: 1,
      db: "issued",
    });
  });

  it("M2 pay date 11-15 (TX, not late), tick 12-03 -> not issued, not refused; listed in the same dailyTick's reminder", async () => {
    const { publicId, emp } = await approvedRun("2026-11", "2026-11-15");
    const r = await tick("2026-12-03T06:41:00Z");
    expect({
      issued: r.issued,
      refusedRunIds: r.refusedRunIds,
      db: await runStatus(env.t, publicId),
      refusedAudits: (await audits(env.t, "run.auto_issue_refused")).length,
      refusedMail: (await outbox("payroll_auto_issue_refused")).length,
      payslips: (await outbox("payslip_issued")).length,
    }).toEqual({
      issued: 0,
      refusedRunIds: [],
      db: "approved",
      refusedAudits: 0,
      refusedMail: 0,
      payslips: 0,
    });
    await dailyTick(deps, { now: new Date("2026-12-03T06:41:00Z") });
    expect(await runStatus(env.t, publicId)).toBe("approved");
    const reminder = await outbox("payroll_issue_pending");
    expect(sorted(reminder.map((m) => m.userId))).toEqual(admins);
    expect(reminder[0]!.bodyHtml).toContain(await nameOf(emp));
    expect(reminder[0]!.bodyHtml).not.toContain("confirm the payment to issue it");
  });
});

// ---------------------------------------------------------------- re-run (class c)

describe("re-run", () => {
  it("R1 dailyTick twice on 12-15: same statuses, no new outbox or audit rows on the second", async () => {
    const { publicId } = await approvedRun("2026-12", "2026-12-15");
    await dailyTick(deps, { now: new Date("2026-12-15T06:41:00Z") });
    const first = await countAll();
    expect(await runStatus(env.t, publicId)).toBe("issued");
    await dailyTick(deps, { now: new Date("2026-12-15T15:00:00Z") });
    expect({ db: await runStatus(env.t, publicId), rows: await countAll() }).toEqual({
      db: "issued",
      rows: first,
    });
    expect((await audits(env.t, "run.issue", publicId)).length).toBe(1);
    expect((await outbox("payroll_auto_issued")).length).toBe(admins.length);
  });

  it("R2 two concurrent autoIssueTick calls -> exactly one run.issue, one payslip, one digest per admin", async () => {
    const { publicId } = await approvedRun("2026-12", "2026-12-15");
    const [a, b] = await Promise.all([tick("2026-12-15T06:41:00Z"), tick("2026-12-15T06:41:00Z")]);
    expect({
      issued: a.issued + b.issued,
      refused: [...a.refusedRunIds, ...b.refusedRunIds],
      issueAudits: (await audits(env.t, "run.issue", publicId)).length,
      refusedAudits: (await audits(env.t, "run.auto_issue_refused")).length,
      payslips: (await outbox("payslip_issued")).length,
      digestTo: sorted((await outbox("payroll_auto_issued")).map((m) => m.userId)),
    }).toEqual({
      issued: 1,
      refused: [],
      issueAudits: 1,
      refusedAudits: 0,
      payslips: 1,
      digestTo: admins,
    });
  });
});

// ---------------------------------------------------------------- void (class d)

describe("void", () => {
  it("V1 a run voided before the tick stays void; no issue, no email, no refusal", async () => {
    const { publicId } = await approvedRun("2026-12", "2026-12-15");
    await transitionRun(
      { ...deps, clock: () => new Date("2026-12-14T10:00:00Z") },
      { publicId, action: "void", actorId: env.adminId, reason: "synthetic void" },
    );
    const before = await countAll();
    const r = await tick("2026-12-15T06:41:00Z");
    expect({
      issued: r.issued,
      refusedRunIds: r.refusedRunIds,
      db: await runStatus(env.t, publicId),
      rows: await countAll(),
    }).toEqual({ issued: 0, refusedRunIds: [], db: "void", rows: before });
  });
});

// ---------------------------------------------------------------- late runs (class e, g)

describe("late runs are never issued automatically", () => {
  it("L1 pay date 09-30, tick 10-02 (quarter ended): stays approved, not refused; reminder marks it 'confirm the payment'", async () => {
    const { publicId } = await approvedRun("2026-09", "2026-09-30");
    await dailyTick(deps, { now: new Date("2026-10-02T06:41:00Z") });
    const reminder = await outbox("payroll_issue_pending");
    expect({
      db: await runStatus(env.t, publicId),
      issueAudits: (await audits(env.t, "run.issue", publicId)).length,
      refusedAudits: (await audits(env.t, "run.auto_issue_refused")).length,
      lateRefusals: (await audits(env.t, "run.late_issue_refused")).length,
      reminderTo: sorted(reminder.map((m) => m.userId)),
    }).toEqual({
      db: "approved",
      issueAudits: 0,
      refusedAudits: 0,
      lateRefusals: 0,
      reminderTo: admins,
    });
    expect(reminder[0]!.bodyHtml).toContain("<em>confirm the payment to issue it</em>");
  });

  it("L2 pay date 11-15, tick 12-01: NY (month_ended) and TX both stay approved (PL-4); NY is marked 'confirm the payment', TX is not", async () => {
    const ny = await employee();
    const nyRun = await insertIssuedHistoryRun(
      env.t,
      ny.id,
      monthPeriod("2026-11", "2026-11-15"),
      {},
      { status: "approved", runSnapshot: { inputs: { state: { workState: "NY" } } } },
    );
    const tx = await approvedRun("2026-11", "2026-11-15");
    await dailyTick(deps, { now: new Date("2026-12-01T06:41:00Z") });
    const html = (await outbox("payroll_issue_pending"))[0]?.bodyHtml ?? "";
    const nyName = await nameOf(ny);
    const txName = await nameOf(tx.emp);
    const rowOf = (name: string) =>
      html.split("<li>").find((li) => li.includes(name)) ?? "(not listed)";
    expect({
      ny: await runStatus(env.t, nyRun.publicId),
      tx: await runStatus(env.t, tx.publicId),
      refusedAudits: (await audits(env.t, "run.auto_issue_refused")).length,
      nyLate: rowOf(nyName).includes("confirm the payment to issue it"),
      txListed: rowOf(txName) !== "(not listed)",
      txLate: rowOf(txName).includes("confirm the payment to issue it"),
    }).toEqual({
      ny: "approved",
      tx: "approved",
      refusedAudits: 0,
      nyLate: true,
      txListed: true,
      txLate: false,
    });
  });

  it("L3 pay date 12-31: the tick on 12-31 issues it", async () => {
    const { publicId } = await approvedRun("2026-12", "2026-12-31");
    const r = await tick("2026-12-31T06:41:00Z");
    expect({ issued: r.issued, db: await runStatus(env.t, publicId) }).toEqual({
      issued: 1,
      db: "issued",
    });
  });

  it("L4 pay date 12-31, first tick 2027-01-01: not issued, not refused; reminded with 'confirm the payment'", async () => {
    const { publicId } = await approvedRun("2026-12", "2026-12-31");
    await dailyTick(deps, { now: new Date("2027-01-01T06:41:00Z") });
    const reminder = await outbox("payroll_issue_pending");
    expect({
      db: await runStatus(env.t, publicId),
      refusedAudits: (await audits(env.t, "run.auto_issue_refused")).length,
      reminderTo: sorted(reminder.map((m) => m.userId)),
    }).toEqual({ db: "approved", refusedAudits: 0, reminderTo: admins });
    expect(reminder[0]!.bodyHtml).toContain("<em>confirm the payment to issue it</em>");
  });
});

// ---------------------------------------------------------------- refusal (class a)

describe("refusal emails the admins", () => {
  it("X1 W-4 filed after approval -> stale_draft: stays approved; run.stale_detected + run.auto_issue_refused (scheduler, {payDate, reason}); one refused email per admin, no amounts; excluded from this tick's reminder, which still lists the other run", async () => {
    const { publicId, emp } = await approvedRun("2026-12", "2026-12-15");
    const other = await approvedRun("2026-11", "2026-11-15"); // earlier month: reminder only
    await insertW4(env.t, emp.id, {
      taxYear: 2026,
      effectiveFrom: "2026-12-05",
      filedDate: "2026-12-05",
      extraWithholdingCents: 5_000,
    });
    await dailyTick(deps, { now: new Date("2026-12-15T06:41:00Z") });

    const refused = await audits(env.t, "run.auto_issue_refused", publicId);
    const stale = await audits(env.t, "run.stale_detected", publicId);
    const mail = await outbox("payroll_auto_issue_refused");
    const reminder = await outbox("payroll_issue_pending");
    expect({
      db: await runStatus(env.t, publicId),
      refused: refused.map((a) => ({ actor: a.actorId, after: a.after })),
      staleActor: stale.map((a) => a.actorId),
      mailTo: sorted(mail.map((m) => m.userId)),
      autoIssued: (await outbox("payroll_auto_issued")).length,
      payslips: (await outbox("payslip_issued")).length,
      reminderTo: sorted(reminder.map((m) => m.userId)),
    }).toEqual({
      db: "approved",
      refused: [{ actor: "scheduler", after: { payDate: "2026-12-15", reason: "stale_draft" } }],
      staleActor: ["scheduler"],
      mailTo: admins,
      autoIssued: 0,
      payslips: 0,
      reminderTo: admins,
    });
    const name = await nameOf(emp);
    for (const m of mail) {
      expect(m.subject).toMatch(/ — payroll not issued — action needed$/);
      expect(m.bodyHtml).toContain(name);
      expect(m.bodyHtml).toContain("pay date 2026-12-15");
      expect(m.bodyHtml).toContain(
        "Something this payroll depends on changed after it was approved",
      );
      expect(m.bodyHtml).toContain(`auto-issue-refused:${publicId}:stale_draft`);
      // Never err.message (it names the changed fields), never an amount.
      expect(m.bodyHtml).not.toContain("This draft is out of date");
      expect(m.bodyHtml).not.toContain("federalWithholding");
      expect(hasAmount(m.bodyHtml)).toBe(false);
      for (const f of MONEY_FORMS) expect(m.bodyHtml, f).not.toContain(f);
    }
    for (const m of reminder) {
      expect(m.bodyHtml).toContain(await nameOf(other.emp));
      expect(m.bodyHtml).not.toContain(name);
    }
  });

  it("X2 the next tick (12-16) refuses again but sends no new refused email; it sends the reminder digest listing the run", async () => {
    const { publicId, emp } = await approvedRun("2026-12", "2026-12-15");
    await insertW4(env.t, emp.id, {
      taxYear: 2026,
      effectiveFrom: "2026-12-05",
      filedDate: "2026-12-05",
      extraWithholdingCents: 5_000,
    });
    await dailyTick(deps, { now: new Date("2026-12-15T06:41:00Z") });
    const afterFirst = (await outbox("payroll_auto_issue_refused")).length;
    await dailyTick(deps, { now: new Date("2026-12-16T06:41:00Z") });
    const reminder = (await outbox("payroll_issue_pending")).filter((m) =>
      m.bodyHtml.includes("issue-reminder:2026-12-16"),
    );
    expect({
      db: await runStatus(env.t, publicId),
      firstMail: afterFirst,
      secondMail: (await outbox("payroll_auto_issue_refused")).length,
      reminderTo: sorted(reminder.map((m) => m.userId)),
    }).toEqual({
      db: "approved",
      firstMail: admins.length,
      secondMail: admins.length,
      reminderTo: admins,
    });
    expect(reminder[0]!.bodyHtml).toContain(await nameOf(emp));
  });

  it("X3 autoIssueTick returns the refused run in refusedRunIds", async () => {
    const { publicId, emp } = await approvedRun("2026-12", "2026-12-15");
    await insertW4(env.t, emp.id, {
      taxYear: 2026,
      effectiveFrom: "2026-12-05",
      filedDate: "2026-12-05",
      extraWithholdingCents: 5_000,
    });
    const r = await tick("2026-12-15T06:41:00Z");
    expect({ issued: r.issued, refusedRunIds: r.refusedRunIds }).toEqual({
      issued: 0,
      refusedRunIds: [publicId],
    });
  });
});

// ---------------------------------------------------------------- ordering, two runs of one employee (S6 + PL-4)

describe("ordering: two runs of one employee", () => {
  it("O1 Nov (11-15) and Dec (12-15) approved, Dec inserted first; tick 12-15: Nov not issued (PL-4), Dec refused earlier_run_open; neither issued", async () => {
    const emp = await employee();
    // Dec gets the lower id: the order must come from the D2 key, not the id.
    const dec = await draftAt(emp, "2026-12", "2026-12-15", "2026-11-10T10:00:00Z");
    const nov = await draftAt(emp, "2026-11", "2026-11-15", "2026-11-10T10:00:00Z");
    expect(dec.id).toBeLessThan(nov.id);
    expect(await approveAt(dec.publicId, "2026-11-10T10:00:00Z")).toBe("approved");
    expect(await approveAt(nov.publicId, "2026-11-10T10:00:00Z")).toBe("approved");
    const r = await tick("2026-12-15T06:41:00Z");
    expect({
      issued: r.issued,
      refusedRunIds: r.refusedRunIds,
      nov: await runStatus(env.t, nov.publicId),
      dec: await runStatus(env.t, dec.publicId),
      decRefused: (await audits(env.t, "run.auto_issue_refused", dec.publicId)).map((a) => a.after),
      novRefused: (await audits(env.t, "run.auto_issue_refused", nov.publicId)).length,
      mail: (await outbox("payroll_auto_issue_refused")).map((m) =>
        m.bodyHtml.includes(`auto-issue-refused:${dec.publicId}:earlier_run_open`),
      ),
    }).toEqual({
      issued: 0,
      refusedRunIds: [dec.publicId],
      nov: "approved",
      dec: "approved",
      decRefused: [{ payDate: "2026-12-15", reason: "earlier_run_open" }],
      novRefused: 0,
      mail: admins.map(() => true),
    });
    const body = (await outbox("payroll_auto_issue_refused"))[0]!.bodyHtml;
    expect(body).toContain("This employee has an earlier payroll that isn't issued yet");
  });

  it("O2 Nov still awaiting approval, Dec approved; tick 12-15: Dec refused earlier_run_open", async () => {
    const emp = await employee();
    const nov = await draftAt(emp, "2026-11", "2026-11-15", "2026-11-10T10:00:00Z");
    const dec = await draftAt(emp, "2026-12", "2026-12-15", "2026-11-10T10:00:00Z");
    expect(await approveAt(dec.publicId, "2026-11-10T10:00:00Z")).toBe("approved");
    const r = await tick("2026-12-15T06:41:00Z");
    expect({
      issued: r.issued,
      refusedRunIds: r.refusedRunIds,
      nov: await runStatus(env.t, nov.publicId),
      dec: await runStatus(env.t, dec.publicId),
      decRefused: (await audits(env.t, "run.auto_issue_refused", dec.publicId)).map((a) => ({
        actor: a.actorId,
        after: a.after,
      })),
      mailTo: sorted((await outbox("payroll_auto_issue_refused")).map((m) => m.userId)),
    }).toEqual({
      issued: 0,
      refusedRunIds: [dec.publicId],
      nov: "awaiting_approval",
      dec: "approved",
      decRefused: [
        { actor: "scheduler", after: { payDate: "2026-12-15", reason: "earlier_run_open" } },
      ],
      mailTo: admins,
    });
  });

  it("O3 an earlier run voided or issued is not open: Nov issued, Dec approved -> Dec issued on 12-15", async () => {
    const emp = await employee();
    const nov = await approvedRun("2026-11", "2026-11-15", emp);
    await transitionRun(
      { ...deps, clock: () => new Date("2026-11-15T10:00:00Z") },
      { publicId: nov.publicId, action: "issue", actorId: env.adminId },
    );
    const dec = await approvedRun("2026-12", "2026-12-15", emp);
    const r = await tick("2026-12-15T06:41:00Z");
    expect({ issued: r.issued, dec: await runStatus(env.t, dec.publicId) }).toEqual({
      issued: 1,
      dec: "issued",
    });
  });
});

// ---------------------------------------------------------------- timezone

describe("timezone: today is the company-local date", () => {
  it("Z1 Madrid, pay date 12-15: 2026-12-14T22:30Z (23:30 local 12-14) not issued; 23:30Z (00:30 local 12-15) issued", async () => {
    const { publicId } = await approvedRun("2026-12", "2026-12-15");
    const a = await tick("2026-12-14T22:30:00Z");
    const aDb = await runStatus(env.t, publicId);
    const b = await tick("2026-12-14T23:30:00Z");
    expect({
      a: a.issued,
      aDb,
      b: b.issued,
      bDb: await runStatus(env.t, publicId),
      digestMarker: (await outbox("payroll_auto_issued")).every((m) =>
        m.bodyHtml.includes("auto-issued:2026-12-15"),
      ),
    }).toEqual({ a: 0, aDb: "approved", b: 1, bDb: "issued", digestMarker: true });
  });

  it("Z2 New York at 2026-12-15T03:00Z (22:00 on 12-14): not issued although the UTC date is 12-15", async () => {
    const { publicId } = await approvedRun("2026-12", "2026-12-15");
    const config = { ...env.t.config, appTz: "America/New_York" };
    const r = await tick("2026-12-15T03:00:00Z", config);
    expect({ issued: r.issued, db: await runStatus(env.t, publicId) }).toEqual({
      issued: 0,
      db: "approved",
    });
  });
});

// ---------------------------------------------------------------- previous release data (class b)

describe("data written by the previous release", () => {
  it("P1 approved with no approve audit / trigger history, pay date 12-01 (same month), first tick 12-03 -> issued", async () => {
    const emp = await employee();
    const run = await draftAt(emp, "2026-12", "2026-12-01", "2026-11-25T10:00:00Z");
    await env.t.db
      .update(payrollRuns)
      .set({ status: "approved" })
      .where(eq(payrollRuns.id, run.id));
    const r = await tick("2026-12-03T06:41:00Z");
    const issue = await audits(env.t, "run.issue", run.publicId);
    expect({
      issued: r.issued,
      db: await runStatus(env.t, run.publicId),
      after: issue.map((a) => a.after),
    }).toEqual({
      issued: 1,
      db: "issued",
      after: [{ status: "issued", trigger: "pay_date" }],
    });
  });

  it("P2 the same with pay date 11-20 (earlier month), first tick 12-03 -> not issued, reminded", async () => {
    const emp = await employee();
    const run = await draftAt(emp, "2026-11", "2026-11-20", "2026-11-18T10:00:00Z");
    await env.t.db
      .update(payrollRuns)
      .set({ status: "approved" })
      .where(eq(payrollRuns.id, run.id));
    await dailyTick(deps, { now: new Date("2026-12-03T06:41:00Z") });
    const reminder = await outbox("payroll_issue_pending");
    expect({
      db: await runStatus(env.t, run.publicId),
      refused: (await audits(env.t, "run.auto_issue_refused")).length,
      reminderTo: sorted(reminder.map((m) => m.userId)),
    }).toEqual({ db: "approved", refused: 0, reminderTo: admins });
    expect(reminder[0]!.bodyHtml).toContain(await nameOf(emp));
  });
});

// ---------------------------------------------------------------- deposits (class f)

describe("deposits after dailyTick on the pay date", () => {
  it("D1 dailyTick at 2026-12-15T06:41Z: the run is auto-issued and the December federal row = 910.33 (auditor oracle), pending, due 2027-01-15", async () => {
    const { publicId } = await approvedRun("2026-12", "2026-12-15");
    await dailyTick(deps, { now: new Date("2026-12-15T06:41:00Z") });
    const dec = await federalDeposit("2026-12-01");
    expect({
      db: await runStatus(env.t, publicId),
      rows: dec.length,
      amount: dec[0]?.amount,
      status: dec[0]?.status,
      dueDate: dec[0]?.dueDate,
      payDate: (await runByPublicId(env.t, publicId)).payDate,
    }).toEqual({
      db: "issued",
      rows: 1,
      amount: (FEDERAL_DEPOSIT / 100).toFixed(2),
      status: "pending",
      dueDate: "2027-01-15",
      payDate: "2026-12-15",
    });
  });
});

// ---------------------------------------------------------------- reminder still sends

describe("the reminder digest after auto-issue", () => {
  it("Q1 tick 12-15: the issued run is not in the reminder; the remaining (earlier-month) run is", async () => {
    const issued = await approvedRun("2026-12", "2026-12-15");
    const remaining = await approvedRun("2026-11", "2026-11-15");
    await dailyTick(deps, { now: new Date("2026-12-15T06:41:00Z") });
    const reminder = await outbox("payroll_issue_pending");
    expect({
      issued: await runStatus(env.t, issued.publicId),
      remaining: await runStatus(env.t, remaining.publicId),
      reminderTo: sorted(reminder.map((m) => m.userId)),
    }).toEqual({ issued: "issued", remaining: "approved", reminderTo: admins });
    for (const m of reminder) {
      expect(m.bodyHtml).toContain(await nameOf(remaining.emp));
      expect(m.bodyHtml).not.toContain(await nameOf(issued.emp));
    }
  });

  it("Q2 nothing left after auto-issue -> no reminder", async () => {
    await approvedRun("2026-12", "2026-12-15");
    await dailyTick(deps, { now: new Date("2026-12-15T06:41:00Z") });
    expect(await outbox("payroll_issue_pending")).toEqual([]);
  });
});
