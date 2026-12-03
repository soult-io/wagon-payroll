/**
 * PAY-275 B2 review round 1: the auto-issued digest marker is keyed on the
 * runs issued in the tick, so a run issued by a second tick on the same day
 * gets its own digest; and the pay_period_filed refusal copy (plural forms,
 * unparseable-forms fallback). Synthetic data only (public repo).
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { asc, eq } from "drizzle-orm";
import { emailOutbox, employees } from "@payroll/db";
import * as n from "@payroll/notifications";
import { autoIssueTick } from "../src/payroll/auto-issue.js";
import { transitionRun } from "../src/payroll/runs.js";
import { inviteAndOnboard } from "./flow-helpers.js";
import {
  bootL4,
  type Emp,
  type L4Env,
  makeEmployee,
  resetL4,
  runStatus,
} from "./pay-193-l4-harness.js";
import { dayBefore, gen, monthPeriod, withClock } from "./pay-date-helpers.js";

let env: L4Env;
let admins: string[];

beforeAll(async () => {
  env = await bootL4({ adminEmail: "pay-275-b2-digest-a@test.dev" });
  const b = await inviteAndOnboard(env.t, { email: "pay-275-b2-digest-b@test.dev", role: "admin" });
  admins = [env.adminId, b.userId].sort();
}, 120_000);

afterAll(async () => {
  await env.t.close();
});

beforeEach(async () => {
  await resetL4(env.t);
  env.setNow("2026-12-03T10:00:00Z");
});

const deps = () => ({ db: env.t.db, config: env.t.config });

function employee(): Promise<Emp> {
  return makeEmployee(env.t, {
    grossCents: 400_000,
    state: "TX",
    withUser: true,
    label: "PAY275D",
  });
}

/** Generated and approved at 10:00Z on the day before the pay date: approve only. */
async function approvedRun(emp: Emp, ym: string, payDate: string): Promise<string> {
  const at = `${dayBefore(payDate)}T10:00:00Z`;
  const { run } = await withClock(at, () => gen(env.t, emp.id, monthPeriod(ym, payDate)));
  const approved = await transitionRun(
    { ...deps(), clock: () => new Date(at) },
    { publicId: run.publicId, action: "approve", actorId: env.adminId },
  );
  expect(approved.status).toBe("approved");
  return run.publicId;
}

async function nameOf(emp: Emp): Promise<string> {
  const r = await env.t.db
    .select({ n: employees.legalName })
    .from(employees)
    .where(eq(employees.id, emp.id));
  return `<strong>${r[0]!.n}</strong>`;
}

const digests = () =>
  env.t.db
    .select()
    .from(emailOutbox)
    .where(eq(emailOutbox.eventType, "payroll_auto_issued"))
    .orderBy(asc(emailOutbox.id));

describe("auto-issued digest marker per issued set", () => {
  it("D2 a same-day second tick that issues another run sends a second digest listing only that run", async () => {
    const x = await employee();
    const y = await employee();
    const xDec = await approvedRun(x, "2026-12", "2026-12-15");
    const yNov = await approvedRun(y, "2026-11", "2026-11-15");
    const yDec = await approvedRun(y, "2026-12", "2026-12-15");

    const first = await autoIssueTick(deps(), { now: new Date("2026-12-15T06:41:00Z") });
    expect({ issued: first.issued, refused: first.refusedRunIds }).toEqual({
      issued: 1,
      refused: [yDec],
    });
    const afterFirst = await digests();
    expect(afterFirst.map((m) => m.userId).sort()).toEqual(admins);

    await transitionRun(
      { ...deps(), clock: () => new Date("2026-12-15T09:00:00Z") },
      { publicId: yNov, action: "void", actorId: env.adminId, reason: "synthetic void" },
    );
    const second = await autoIssueTick(deps(), { now: new Date("2026-12-15T10:00:00Z") });
    expect(second.issued).toBe(1);
    expect(await runStatus(env.t, xDec)).toBe("issued");
    expect(await runStatus(env.t, yDec)).toBe("issued");

    const all = await digests();
    const added = all.slice(afterFirst.length);
    expect(added.map((m) => m.userId).sort()).toEqual(admins);
    const [xName, yName] = [await nameOf(x), await nameOf(y)];
    for (const m of afterFirst) {
      expect(m.bodyHtml).toContain(xName);
      expect(m.bodyHtml).not.toContain(yName);
    }
    for (const m of added) {
      expect(m.subject).toMatch(/ — payroll issued — make sure the payment went out$/);
      expect(m.bodyHtml).toContain(yName);
      expect(m.bodyHtml).not.toContain(xName);
      expect(m.bodyHtml).toContain("auto-issued:2026-12-15:");
    }

    // A third tick issues nothing: no further digest.
    const third = await autoIssueTick(deps(), { now: new Date("2026-12-15T11:00:00Z") });
    expect({ issued: third.issued, digests: (await digests()).length }).toEqual({
      issued: 0,
      digests: all.length,
    });
  });
});

describe("pay_period_filed refusal copy", () => {
  const CTX = { companyName: "Test Co", brandName: "Wagon Payroll", appUrl: "http://localhost" };

  it("C1 several filed forms: 'they cover' and 'the filed returns'", () => {
    const r = n.payrollAutoIssueRefused(CTX, {
      employeeName: "Ann Test",
      payDate: "2026-12-15",
      reasonCode: "pay_period_filed",
      filed: {
        forms: "Form 941 for Q4 2026 and Form 940 for 2026",
        corrections: "Form 941-X and an amended Form 940",
        plural: true,
      },
    });
    expect(r.text).toContain(
      "You've marked Form 941 for Q4 2026 and Form 940 for 2026 as filed in Wagon Payroll, and they cover this pay date, so this payroll can't be issued here.",
    );
    expect(r.text).toContain(
      "Correct the filed returns with Form 941-X and an amended Form 940, and keep your own record of the payment.",
    );
  });

  it("C2 one filed form: 'it covers' and 'the filed return with'", () => {
    const r = n.payrollAutoIssueRefused(CTX, {
      employeeName: "Ann Test",
      payDate: "2026-12-15",
      reasonCode: "pay_period_filed",
      filed: { forms: "Form 941 for Q4 2026", corrections: "Form 941-X", plural: false },
    });
    expect(r.text).toContain("and it covers this pay date");
    expect(r.text).toContain("Correct the filed return with Form 941-X,");
  });

  it("C3 forms not readable: generic return, no 'with' phrase", () => {
    const r = n.payrollAutoIssueRefused(CTX, {
      employeeName: "Ann Test",
      payDate: "2026-12-15",
      reasonCode: "pay_period_filed",
    });
    expect(r.text).toContain(
      "You've marked a tax return as filed in Wagon Payroll, and it covers this pay date,",
    );
    expect(r.text).toContain("Correct the filed return, and keep your own record of the payment.");
    expect(r.text).not.toContain("Correct the filed return with");
  });

  it("C4 the code list is the single source: every code has text", () => {
    for (const code of n.AUTO_ISSUE_REFUSAL_CODES) {
      expect(typeof n.AUTO_ISSUE_REFUSAL_TEXT[code]).toBe("function");
    }
  });
});
