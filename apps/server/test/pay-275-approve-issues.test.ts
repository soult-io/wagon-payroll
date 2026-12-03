/**
 * PAY-275 part B1: approve on or after the pay date issues the run in the
 * same transaction (spec decision S1; owner rule brain #4726). Written
 * fail-first by the payroll-calc-auditor; the coder may not edit it.
 * Synthetic data only (public repo).
 *
 * Contract (spec PAY-275 "Server changes" runs.ts, "API", "Tests"):
 *  - "Today" = localDate(clock(), APP_TZ); APP_TZ Europe/Madrid here.
 *  - POST /approve with run.payDate <= today: approve AND issue in one
 *    transaction. Audit rows run.approve then run.issue, the run.issue row
 *    with after.trigger = "approve". One payslip_issued outbox row.
 *  - Any issue refusal rolls the approval back too: status stays
 *    awaiting_approval (as generated), no
 *    run.approve audit, no outbox row. 409 codes as on issue:
 *    late_payment_confirmation_required, late_payment_amount_mismatch (plus
 *    run.late_issue_refused, written after the rollback), pay_period_filed.
 *  - The approve body is the strict issue schema: { reason?, latePayment? };
 *    an unknown key -> 400 { error: "invalid_body" }. A valid latePayment on
 *    a late run -> issued, response lateIssue, run.issued_late audit.
 *  - payDate > today: approved only (as before).
 *  - GET /api/admin/payroll-runs/:publicId adds `today` (company-local ISO).
 *
 * Fixture employee (every test): TX work state (no state income tax), no
 * Form W-4 on file, 4,000.00 monthly salary, a login (so a payslip_issued
 * row is written on issue).
 *
 * Amounts: the auditor's oracle, never the engine (scratch Python decimal,
 * half-up to the cent):
 *  - FIT: Pub 15-T (2026), Worksheet 1A (automated systems, annual
 *    percentage method), 2020+ W-4 rules; an employee with no W-4 is
 *    withheld as Single with no Step 2/3/4 entries (Pub 15-T 2026, "Employees
 *    who don't furnish Form W-4"). Monthly = 12 periods. 1a 4,000.00;
 *    1c 48,000.00; 1g 8,600 (box 2 unchecked, not MFJ); 1i 39,400.00.
 *    STANDARD Single annual row A 19,900 / C 1,240.00 / 12%:
 *    2g = 1,240.00 + 0.12 x 19,500.00 = 3,580.00; 2h = 3,580.00 / 12 =
 *    298.333 -> 298.33.
 *  - Social Security 6.2% employee + 6.2% employer (Pub 15 (2026) s.9,
 *    wage base 184,500, not reached): 248.00 each.
 *  - Medicare 1.45% employee + 1.45% employer, no Additional Medicare
 *    (YTD < 200,000): 58.00 each.
 *  - Texas: no state income tax withholding.
 *  - Net pay = 4,000.00 - 298.33 - 248.00 - 58.00 = 3,395.67 (339567 cents).
 *  - Federal monthly deposit for the run (Pub 15 (2026) s.11, monthly
 *    schedule: FIT + employee and employer SS + employee and employer
 *    Medicare) = 298.33 + 2 x 248.00 + 2 x 58.00 = 910.33, due the 15th of
 *    the following month (2027-01-15, a Friday, for December 2026).
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, asc, eq, ne } from "drizzle-orm";
import { auditEvents, emailOutbox, taxDeposits, taxFilings } from "@payroll/db";
import { syncDeposits } from "../src/deposits/service.js";
import {
  audits,
  bootL4,
  draft,
  type Emp,
  type L4Env,
  latePayment,
  makeEmployee,
  notFiled,
  type Res,
  resetL4,
  runStatus,
} from "./pay-193-l4-harness.js";

// ---------------------------------------------------------------- oracle (cents)

const GROSS = 400_000;
const FIT = 29_833;
const SS = 24_800;
const MEDICARE = 5_800;
const NET = GROSS - FIT - SS - MEDICARE; // 339_567
const FEDERAL_DEPOSIT = FIT + 2 * SS + 2 * MEDICARE; // 91_033

// ---------------------------------------------------------------- harness

let env: L4Env;

beforeAll(async () => {
  env = await bootL4({ adminEmail: "pay-275-b1-admin@test.dev" });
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
    label: "PAY275 Synthetic",
  });
}

/** Draft for month `ym` paid `payDate`, generated with the clock at 2026-12-03. */
async function draftFor(ym: string, payDate: string): Promise<string> {
  const emp = await employee();
  return (await draft(env.t, emp, ym, payDate)).publicId;
}

async function act(
  publicId: string,
  action: "approve" | "issue",
  payload: unknown = {},
): Promise<Res> {
  const res = await env.t.app.inject({
    method: "POST",
    url: `/api/admin/payroll-runs/${publicId}/${action}`,
    headers: env.admin,
    payload: payload as Record<string, unknown>,
  });
  return { status: res.statusCode, body: res.json() as Record<string, unknown>, raw: res.body };
}

function statusOf(res: Res): unknown {
  return (res.body.run as { status?: string } | undefined)?.status;
}

async function outboxRows(eventType?: string) {
  const rows = await env.t.db.select().from(emailOutbox).orderBy(asc(emailOutbox.id));
  return eventType ? rows.filter((r) => r.eventType === eventType) : rows;
}

/** run.* audit actions for the run, in write order. */
async function runAuditActions(publicId: string): Promise<string[]> {
  const rows = await env.t.db
    .select({ action: auditEvents.action })
    .from(auditEvents)
    .where(eq(auditEvents.entityId, publicId))
    .orderBy(asc(auditEvents.id));
  return rows.map((r) => r.action);
}

async function federalDeposit(periodStart: string) {
  const rows = await env.t.db
    .select()
    .from(taxDeposits)
    .where(
      and(
        eq(taxDeposits.jurisdiction, "federal"),
        eq(taxDeposits.periodStart, periodStart),
        ne(taxDeposits.status, "superseded"),
      ),
    );
  return rows;
}

/** The status generateDraft leaves a new run in; "unchanged" means still this. */
const GENERATED = "awaiting_approval";

const DEC = { ym: "2026-12", payDate: "2026-12-15" } as const;
const SEP = { ym: "2026-09", payDate: "2026-09-15" } as const;

// ---------------------------------------------------------------- approve vs pay date

describe("approve vs pay date (pay date 2026-12-15, APP_TZ Europe/Madrid)", () => {
  it("approve at local 2026-12-14 (before the pay date): approved only, no payslip_issued row (unchanged behaviour)", async () => {
    const id = await draftFor(DEC.ym, DEC.payDate);
    env.setNow("2026-12-14T10:00:00Z");
    const res = await act(id, "approve");
    expect({
      http: res.status,
      status: statusOf(res),
      db: await runStatus(env.t, id),
      payslips: (await outboxRows("payslip_issued")).length,
      actions: await runAuditActions(id),
    }).toEqual({
      http: 200,
      status: "approved",
      db: "approved",
      payslips: 0,
      actions: ["run.approve"],
    });
  });

  it("approve at local 2026-12-15 (the pay date): issued; audit run.approve then run.issue (trigger approve); one payslip_issued row", async () => {
    const id = await draftFor(DEC.ym, DEC.payDate);
    env.setNow("2026-12-15T10:00:00Z");
    const res = await act(id, "approve");
    const approveRow = (await audits(env.t, "run.approve", id))[0];
    const issueRow = (await audits(env.t, "run.issue", id))[0];
    expect({
      http: res.status,
      status: statusOf(res),
      db: await runStatus(env.t, id),
      actions: await runAuditActions(id),
      approveAfter: approveRow?.after,
      issueBefore: issueRow?.before,
      issueAfter: issueRow?.after,
      issueActor: issueRow?.actorId,
      payslips: (await outboxRows("payslip_issued")).length,
      lateKey: "lateIssue" in res.body,
    }).toEqual({
      http: 200,
      status: "issued",
      db: "issued",
      actions: ["run.approve", "run.issue"],
      approveAfter: { status: "approved" },
      issueBefore: { status: "approved" },
      issueAfter: { status: "issued", trigger: "approve" },
      issueActor: env.adminId,
      payslips: 1,
      lateKey: false,
    });
  });

  it("approve at local 2026-12-20 (after the pay date, same quarter, not late): issued", async () => {
    const id = await draftFor(DEC.ym, DEC.payDate);
    env.setNow("2026-12-20T10:00:00Z");
    const res = await act(id, "approve");
    expect({
      http: res.status,
      status: statusOf(res),
      db: await runStatus(env.t, id),
      actions: await runAuditActions(id),
      payslips: (await outboxRows("payslip_issued")).length,
    }).toEqual({
      http: 200,
      status: "issued",
      db: "issued",
      actions: ["run.approve", "run.issue"],
      payslips: 1,
    });
  });
});

// ---------------------------------------------------------------- Madrid timezone edge

describe("timezone edge: 'today' is the Madrid date, not the UTC date", () => {
  it("2026-12-14T22:30Z (23:30 on 12-14 in Madrid) -> approved; 2026-12-14T23:30Z (00:30 on 12-15) -> issued; detail.today follows Madrid", async () => {
    const before = await draftFor(DEC.ym, DEC.payDate);
    const after = await draftFor(DEC.ym, DEC.payDate);

    env.setNow("2026-12-14T22:30:00Z");
    const a = await act(before, "approve");
    const detailA = await env.t.app.inject({
      method: "GET",
      url: `/api/admin/payroll-runs/${before}`,
      headers: env.admin,
    });

    env.setNow("2026-12-14T23:30:00Z");
    const b = await act(after, "approve");
    const detailB = await env.t.app.inject({
      method: "GET",
      url: `/api/admin/payroll-runs/${after}`,
      headers: env.admin,
    });

    expect({
      a: statusOf(a),
      aDb: await runStatus(env.t, before),
      aToday: (detailA.json() as { today?: string }).today,
      b: statusOf(b),
      bDb: await runStatus(env.t, after),
      bToday: (detailB.json() as { today?: string }).today,
      payslips: (await outboxRows("payslip_issued")).length,
    }).toEqual({
      a: "approved",
      aDb: "approved",
      aToday: "2026-12-14",
      b: "issued",
      bDb: "issued",
      bToday: "2026-12-15",
      payslips: 1,
    });
  });
});

// ---------------------------------------------------------------- late path (pay date 2026-09-15, today 2026-12-03)

describe("approve with the late path (pay date 2026-09-15, Q3 ended; today 2026-12-03)", () => {
  it("no latePayment: 409 late_payment_confirmation_required; rolled back (awaiting_approval, no run.approve audit, no outbox row)", async () => {
    const id = await draftFor(SEP.ym, SEP.payDate);
    const outboxBefore = (await outboxRows()).length;
    env.setNow("2026-12-03T10:00:00Z");
    const res = await act(id, "approve");
    expect({
      http: res.status,
      error: res.body.error,
      states: res.body.stateJurisdictions,
      db: await runStatus(env.t, id),
      approveAudits: (await audits(env.t, "run.approve", id)).length,
      issueAudits: (await audits(env.t, "run.issue", id)).length,
      outbox: (await outboxRows()).length - outboxBefore,
      sepDeposit: (await federalDeposit("2026-09-01")).length,
    }).toEqual({
      http: 409,
      error: "late_payment_confirmation_required",
      states: ["TX"],
      db: GENERATED,
      approveAudits: 0,
      issueAudits: 0,
      outbox: 0,
      sepDeposit: 0,
    });
  });

  it("valid latePayment on approve (net 3,395.67): issued, lateIssue in the response, run.issued_late audit, September federal row 910.33", async () => {
    const id = await draftFor(SEP.ym, SEP.payDate);
    env.setNow("2026-12-03T10:00:00Z");
    const res = await act(id, "approve", latePayment(NET, [notFiled("TX")]));
    const late = (await audits(env.t, "run.issued_late", id))[0];
    const issueRow = (await audits(env.t, "run.issue", id))[0];
    const sep = await federalDeposit("2026-09-01");
    expect({
      http: res.status,
      status: statusOf(res),
      taxYear: (res.body.lateIssue as { taxYear?: number } | undefined)?.taxYear,
      db: await runStatus(env.t, id),
      actions: (await runAuditActions(id)).filter((a) => a.startsWith("run.")),
      issueAfter: issueRow?.after,
      lateNet: (late?.after as { netPayCents?: number } | undefined)?.netPayCents,
      lateTrigger: (late?.after as { trigger?: string } | undefined)?.trigger,
      payslips: (await outboxRows("payslip_issued")).length,
      sepRows: sep.length,
      sepAmount: sep[0]?.amount,
    }).toEqual({
      http: 200,
      status: "issued",
      taxYear: 2026,
      db: "issued",
      actions: ["run.approve", "run.issue", "run.issued_late"],
      issueAfter: { status: "issued", late: true, trigger: "approve" },
      lateNet: NET,
      lateTrigger: "quarter_ended",
      payslips: 1,
      sepRows: 1,
      sepAmount: (FEDERAL_DEPOSIT / 100).toFixed(2),
    });
  });

  it("wrong netPayCents (net + 1 cent): 409 late_payment_amount_mismatch; awaiting_approval; run.late_issue_refused written; no run.approve; no outbox row", async () => {
    const id = await draftFor(SEP.ym, SEP.payDate);
    const outboxBefore = (await outboxRows()).length;
    env.setNow("2026-12-03T10:00:00Z");
    const res = await act(id, "approve", latePayment(NET + 1, [notFiled("TX")]));
    const refused = await audits(env.t, "run.late_issue_refused", id);
    expect({
      http: res.status,
      error: res.body.error,
      db: await runStatus(env.t, id),
      refused: refused.map((r) => r.after),
      refusedActor: refused[0]?.actorId,
      approveAudits: (await audits(env.t, "run.approve", id)).length,
      outbox: (await outboxRows()).length - outboxBefore,
    }).toEqual({
      http: 409,
      error: "late_payment_amount_mismatch",
      db: GENERATED,
      refused: [{ payDate: SEP.payDate, reason: "late_payment_amount_mismatch" }],
      refusedActor: env.adminId,
      approveAudits: 0,
      outbox: 0,
    });
  });
});

// ---------------------------------------------------------------- period closed

describe("approve when the period is closed", () => {
  it("Q3 2026 Form 941 marked filed; approve on 2026-12-03 of a run paid 2026-09-15 -> 409 pay_period_filed (before the late check); awaiting_approval; no run.approve", async () => {
    const id = await draftFor(SEP.ym, SEP.payDate);
    await env.t.db.insert(taxFilings).values({
      formType: "941",
      year: 2026,
      quarter: 3,
      dueDate: "2026-11-02",
      status: "filed",
      worksheet: null,
      worksheetHash: null,
      createdBy: "pay-275-b1-test",
      filedOn: "2026-10-30",
      filingMethod: "synthetic",
      filingReference: null,
    });
    env.setNow("2026-12-03T10:00:00Z");
    const res = await act(id, "approve", latePayment(NET, [notFiled("TX")]));
    expect({
      http: res.status,
      error: res.body.error,
      forms: res.body.forms,
      db: await runStatus(env.t, id),
      approveAudits: (await audits(env.t, "run.approve", id)).length,
      payslips: (await outboxRows("payslip_issued")).length,
    }).toEqual({
      http: 409,
      error: "pay_period_filed",
      forms: ["941:2026-Q3"],
      db: GENERATED,
      approveAudits: 0,
      payslips: 0,
    });
  });
});

// ---------------------------------------------------------------- deposit inclusion

describe("deposit inclusion after approve-and-issue on the pay date", () => {
  it("approve at local 2026-12-15, then syncDeposits(today 2026-12-15): December federal row = 910.33 (auditor oracle), pending, due 2027-01-15", async () => {
    const id = await draftFor(DEC.ym, DEC.payDate);
    env.setNow("2026-12-15T10:00:00Z");
    const res = await act(id, "approve");
    expect(res.status, res.raw).toBe(200);
    await syncDeposits({ db: env.t.db, config: env.t.config }, { today: "2026-12-15" });
    const dec = await federalDeposit("2026-12-01");
    expect({
      rows: dec.length,
      amount: dec[0]?.amount,
      status: dec[0]?.status,
      dueDate: dec[0]?.dueDate,
    }).toEqual({
      rows: 1,
      amount: (FEDERAL_DEPOSIT / 100).toFixed(2),
      status: "pending",
      dueDate: "2027-01-15",
    });
  });
});

// ---------------------------------------------------------------- HTTP route

describe("HTTP route: approve body schema", () => {
  it("approve accepts { reason, latePayment } on a non-late run (latePayment ignored) and refuses an unknown key with 400 invalid_body", async () => {
    const ok = await draftFor(DEC.ym, DEC.payDate);
    const bad = await draftFor(DEC.ym, DEC.payDate);
    env.setNow("2026-12-15T10:00:00Z");
    const a = await act(ok, "approve", {
      reason: "synthetic",
      ...latePayment(NET, [notFiled("TX")]),
    });
    const b = await act(bad, "approve", { unexpected: true });
    expect({
      a: a.status,
      aStatus: statusOf(a),
      aLateKey: "lateIssue" in a.body,
      b: b.status,
      bBody: b.body,
      bDb: await runStatus(env.t, bad),
      bAudits: await runAuditActions(bad),
    }).toEqual({
      a: 200,
      aStatus: "issued",
      aLateKey: false,
      b: 400,
      bBody: { error: "invalid_body" },
      bDb: GENERATED,
      bAudits: [],
    });
  });
});
