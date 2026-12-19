/**
 * PAY-291 — two cases the test author raised without testing (rulings
 * 2026-12-19), written by the implementer. Synthetic data only.
 *  - An employee added in the app after the filing date: name and SSN are
 *    not recorded (they cannot be what was filed).
 *  - A readable ciphertext in another base64 form than the column CHECK
 *    accepts is encrypted again, never a failed insert.
 */

import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import type { Env } from "./pay-223-harness.js";
import type { FxEmp } from "./pay-236-harness.js";
import {
  AT,
  boot291,
  file291,
  giveRuns,
  idOf,
  moveClock,
  open,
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

/** POST /api/admin/employees at `at`, then give the new employee a 2026 run. */
async function hire(at: string): Promise<{ id: number }> {
  await moveClock(env, at);
  const res = await env.t.app.inject({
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
