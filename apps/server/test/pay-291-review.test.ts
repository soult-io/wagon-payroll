/**
 * PAY-291 — cases raised by the test author and the reviewers (rulings
 * 2026-12-19), written by the implementer. Synthetic data only.
 *  - An employee added in the app after the filing date: name and SSN are
 *    not recorded (they cannot be what was filed).
 *  - A readable ciphertext in another base64 form than the column CHECK
 *    accepts is encrypted again, never a failed insert.
 *  - Adding an employee and its audit row commit together.
 *  - A filing date after today (company time zone) is refused.
 *  - The page says what to fix when an SSN or the EIN cannot be read (the web
 *    app has no test runner: the pure text module plus a source check).
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { ROOT } from "./annual-w2-corrected-harness.js";
import type { Env } from "./pay-223-harness.js";
import { errorCode, failOn, type FxEmp, insertFiling, openFiling } from "./pay-236-harness.js";
import {
  AT,
  boot291,
  file291,
  giveRuns,
  idOf,
  moveClock,
  NOT_RECORDED,
  open,
  postFiledOn,
  recorded,
  reset291,
  sealed,
  SSN_A,
  SSN_B,
  staff,
  storeSsn,
  UNKNOWN_NAME,
  UNKNOWN_SSN,
} from "./pay-291-harness.js";
import { monthly } from "./w2-state-oracle.js";

const runs = [monthly("2026-06", null, undefined, { grossCents: 123_435, fitCents: 6_410 })];

let env: Env;
beforeAll(async () => {
  env = await boot291(AT.submit);
}, 300_000);
afterAll(async () => env.close());
beforeEach(async () => {
  await moveClock(env, AT.submit);
  await reset291(env);
});

function create() {
  return env.t.app.inject({
    method: "POST",
    url: "/api/admin/employees",
    headers: env.admin,
    payload: {
      legalName: "Synthetic Hire",
      employmentType: "w2",
      hireDate: "2026-01-01",
      taxId: SSN_B,
    },
  });
}

/** POST /api/admin/employees at `at`, then give the new employee a 2026 run. */
async function hire(at: string): Promise<{ id: number }> {
  await moveClock(env, at);
  const res = await create();
  expect(res.statusCode, res.body).toBe(201);
  const { id } = (res.json() as { employee: { id: number } }).employee;
  await giveRuns(env, { id } as FxEmp, runs);
  return { id };
}

it("an employee added after the filing date: name and SSN not recorded; the EIN is kept", async () => {
  const before = await staff(env, { label: "Known", ssn: SSN_A, runs });
  const added = await hire(AT.dayAfter);
  await moveClock(env, AT.record);
  const id = await file291(env, 2026);
  expect(await idOf(env, id, added)).toMatchObject({
    ...UNKNOWN_NAME,
    ...UNKNOWN_SSN,
    ein_status: "recorded",
  });
  expect(await idOf(env, id, before)).toMatchObject({ ssn_status: "recorded" });
});

it("an employee added on the filing date is recorded", async () => {
  const added = await hire(AT.sameDay);
  await moveClock(env, AT.record);
  const row = await idOf(env, await file291(env, 2026), added);
  expect(row).toMatchObject({ legal_name: "Synthetic Hire", ssn_status: "recorded" });
  expect(open(row.ssn_ciphertext, env.t.config.encryptionKey)).toBe(SSN_B);
});

it("a readable ciphertext with base64 padding is encrypted again and the filing succeeds", async () => {
  const e = await staff(env, { label: "Padded", ssn: SSN_A, runs });
  const padded = `${sealed(env, SSN_A)}=`;
  await storeSsn(env, e, padded);
  await moveClock(env, AT.record);
  const row = await idOf(env, await file291(env, 2026), e);
  expect(row.ssn_status).toBe("recorded");
  expect(row.ssn_ciphertext).not.toBe(padded);
  expect(open(row.ssn_ciphertext, env.t.config.encryptionKey)).toBe(SSN_A);
});

it("the audit insert of a new employee fails: no employee is added", async () => {
  const count = async () =>
    (await env.t.pglite.query<{ n: number }>("SELECT count(*)::int AS n FROM employees")).rows[0]
      ?.n;
  const before = await count();
  const heal = await failOn(env, "audit_events", "INSERT", "NEW.action = 'employee.create'");
  const res = await create().finally(heal);
  expect(res.statusCode).toBe(500);
  expect(await count()).toBe(before);
});

it("a filing date after today in the company's time zone is refused; today is accepted", async () => {
  await staff(env, { label: "Dated", ssn: SSN_A, runs });
  // January 21 in UTC, still January 20 in Chicago.
  await moveClock(env, AT.lastMinute);
  const id = await insertFiling(env, { year: 2026 });
  const hash = await openFiling(env, id);
  const late = await postFiledOn(env, id, hash, "2027-01-21");
  expect([late.statusCode, errorCode(late)]).toEqual([400, "invalid_input"]);
  expect(await recorded(env, id)).toEqual(NOT_RECORDED);
  expect((await postFiledOn(env, id, hash, "2027-01-20")).statusCode).toBe(200);
});

it("a filing date after today is refused for Form 941 too", async () => {
  await staff(env, { label: "Quarter", ssn: SSN_A, runs });
  const id = await insertFiling(env, { year: 2026, formType: "941", quarter: 2 });
  const hash = await openFiling(env, id);
  const late = await postFiledOn(env, id, hash, "2028-01-20");
  expect([late.statusCode, errorCode(late)]).toEqual([400, "invalid_input"]);
  expect(await recorded(env, id)).toEqual(NOT_RECORDED);
});

it("web: a refusal names the number to fix, and the dialog shows it", async () => {
  const { markFiledRefusalText } = (await import(
    resolve(ROOT, "apps/web/src/lib/w2-issues.ts")
  )) as { markFiledRefusalText: (issues: unknown, year: number) => string | null };
  expect(markFiledRefusalText(["ssn_unreadable"], 2026)).toContain("Social Security number");
  expect(markFiledRefusalText(["ein_unreadable"], 2026)).toContain("EIN saved for your company");
  expect(markFiledRefusalText(["negative_amount"], 2026)).toBeNull();
  expect(markFiledRefusalText(undefined, 2026)).toBeNull();
  const view = readFileSync(
    resolve(ROOT, "apps/web/src/views/admin/AdminFilingDetailView.vue"),
    "utf8",
  );
  // PAY-304: with the filing's year.
  expect(view).toMatch(
    /fileRefusal\.value = markFiledRefusalText\(\s*err\.body\?\.\["issues"\],[^;]*\byear\b/i,
  );
  expect(view).toContain("{{ fileRefusal }}");
  // Opening the dialog again starts without the last attempt's message.
  expect(view).toMatch(/function openFileDialog\(\) \{\s*fileRefusal\.value = null;/);
  expect(view).toContain('@click="openFileDialog"');
  // The page no longer says that no SSN is stored.
  expect(view).not.toMatch(/never stored|nothing\s+with SSNs/);
});
