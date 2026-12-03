/**
 * PAY-275 part B1, review round 1 (synthetic data only, public repo):
 *  - expectIssue: the page sends whether it showed approve as issuing. A
 *    mismatch with the server's decision (payDate <= company-local today)
 *    is refused with 409 approve_outcome_changed and nothing is written.
 *    Omitted keeps the current behaviour.
 *  - The approve reason stays on run.approve; the run.issue row written by
 *    approve-and-issue carries no reason.
 *  - An employee session cannot approve (403), with nothing written.
 * APP_TZ Europe/Madrid; pay date 2026-12-15; TX employee (not late in Q4).
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { auditEvents, emailOutbox } from "@payroll/db";
import { inviteAndOnboard, login, sessionHeader, TEST_PASSWORD } from "./flow-helpers.js";
import {
  audits,
  bootL4,
  draft,
  type L4Env,
  makeEmployee,
  resetL4,
  runStatus,
} from "./pay-193-l4-harness.js";

let env: L4Env;
let employeeSession: Record<string, string>;

beforeAll(async () => {
  env = await bootL4({ adminEmail: "pay-275-b1-review-admin@test.dev" });
  const emp = await inviteAndOnboard(env.t, { email: "pay-275-b1-review-emp@test.dev" });
  employeeSession = sessionHeader((await login(env.t, emp.email, TEST_PASSWORD)).sessionCookie);
}, 120_000);

afterAll(async () => {
  await env.t.close();
});

beforeEach(async () => {
  await resetL4(env.t);
  env.setNow("2026-12-03T10:00:00Z");
});

const PAY_DATE = "2026-12-15";
const BEFORE = "2026-12-14T10:00:00Z"; // Madrid 2026-12-14: approve only
const ON_OR_AFTER = "2026-12-16T10:00:00Z"; // Madrid 2026-12-16: approve issues

async function decDraft(): Promise<string> {
  const emp = await makeEmployee(env.t, {
    grossCents: 400_000,
    state: "TX",
    withUser: true,
    label: "PAY275 Review",
  });
  return (await draft(env.t, emp, "2026-12", PAY_DATE)).publicId;
}

async function approve(
  publicId: string,
  payload: Record<string, unknown>,
  headers: Record<string, string> = env.admin,
) {
  const res = await env.t.app.inject({
    method: "POST",
    url: `/api/admin/payroll-runs/${publicId}/approve`,
    headers,
    payload,
  });
  return { status: res.statusCode, body: res.json() as Record<string, unknown> };
}

async function outboxCount(): Promise<number> {
  return (await env.t.db.select({ id: emailOutbox.id }).from(emailOutbox)).length;
}

/** Status, the run's audit actions, and outbox rows added since `outboxBefore`. */
async function nothingWritten(publicId: string, outboxBefore: number) {
  const auditRows = await env.t.db
    .select({ action: auditEvents.action })
    .from(auditEvents)
    .where(eq(auditEvents.entityId, publicId));
  return {
    db: await runStatus(env.t, publicId),
    audits: auditRows.map((r) => r.action),
    outbox: (await outboxCount()) - outboxBefore,
  };
}

describe("expectIssue: approve's outcome must match what the page showed", () => {
  it("pay date passed, expectIssue false -> 409 approve_outcome_changed; nothing written", async () => {
    const id = await decDraft();
    const outboxBefore = await outboxCount();
    env.setNow(ON_OR_AFTER);
    const res = await approve(id, { expectIssue: false });
    expect({
      http: res.status,
      error: res.body.error,
      ...(await nothingWritten(id, outboxBefore)),
    }).toEqual({
      http: 409,
      error: "approve_outcome_changed",
      db: "awaiting_approval",
      audits: [],
      outbox: 0,
    });
  });

  it("pay date ahead, expectIssue true -> 409 approve_outcome_changed; nothing written", async () => {
    const id = await decDraft();
    const outboxBefore = await outboxCount();
    env.setNow(BEFORE);
    const res = await approve(id, { expectIssue: true });
    expect({
      http: res.status,
      error: res.body.error,
      ...(await nothingWritten(id, outboxBefore)),
    }).toEqual({
      http: 409,
      error: "approve_outcome_changed",
      db: "awaiting_approval",
      audits: [],
      outbox: 0,
    });
  });

  it("matching expectIssue: true on/after the pay date issues; false before it approves", async () => {
    const issued = await decDraft();
    const approved = await decDraft();
    env.setNow(ON_OR_AFTER);
    const a = await approve(issued, { expectIssue: true });
    env.setNow(BEFORE);
    const b = await approve(approved, { expectIssue: false });
    expect({
      a: a.status,
      aDb: await runStatus(env.t, issued),
      b: b.status,
      bDb: await runStatus(env.t, approved),
    }).toEqual({ a: 200, aDb: "issued", b: 200, bDb: "approved" });
  });

  it("expectIssue omitted keeps the current behaviour (issued after the pay date, approved before)", async () => {
    const issued = await decDraft();
    const approved = await decDraft();
    env.setNow(ON_OR_AFTER);
    const a = await approve(issued, {});
    env.setNow(BEFORE);
    const b = await approve(approved, {});
    expect({
      a: a.status,
      aDb: await runStatus(env.t, issued),
      b: b.status,
      bDb: await runStatus(env.t, approved),
    }).toEqual({ a: 200, aDb: "issued", b: 200, bDb: "approved" });
  });

  it("a non-boolean expectIssue -> 400 invalid_body; nothing written", async () => {
    const id = await decDraft();
    const outboxBefore = await outboxCount();
    env.setNow(ON_OR_AFTER);
    const res = await approve(id, { expectIssue: "yes" });
    expect({
      http: res.status,
      body: res.body,
      ...(await nothingWritten(id, outboxBefore)),
    }).toEqual({
      http: 400,
      body: { error: "invalid_body" },
      db: "awaiting_approval",
      audits: [],
      outbox: 0,
    });
  });
});

describe("the approve reason is not carried into the run.issue audit row", () => {
  it("approve with a reason on/after the pay date: run.approve has it, run.issue has no reason", async () => {
    const id = await decDraft();
    env.setNow(ON_OR_AFTER);
    const res = await approve(id, { reason: "synthetic approve note" });
    const approveRow = (await audits(env.t, "run.approve", id))[0];
    const issueRow = (await audits(env.t, "run.issue", id))[0];
    expect({
      http: res.status,
      approveAfter: approveRow?.after,
      issueAfter: issueRow?.after,
    }).toEqual({
      http: 200,
      approveAfter: { status: "approved", reason: "synthetic approve note" },
      issueAfter: { status: "issued", trigger: "approve" },
    });
  });
});

describe("authorization", () => {
  it("an employee session POSTing approve on a past-pay-date run -> 403; nothing written", async () => {
    const id = await decDraft();
    const outboxBefore = await outboxCount();
    env.setNow(ON_OR_AFTER);
    const res = await approve(id, {}, employeeSession);
    expect({ http: res.status, ...(await nothingWritten(id, outboxBefore)) }).toEqual({
      http: 403,
      db: "awaiting_approval",
      audits: [],
      outbox: 0,
    });
  });
});
