/**
 * PAY-236 — a filed W-2/W-3 whose year has no W-2 employee left cannot be
 * recomputed: an empty revision cannot be stored, so the old figures would
 * stay "on file" beside an all-zero W-3. Synthetic data only.
 */

import { afterAll, beforeAll, expect, it } from "vitest";
import { boot217, type Env } from "./pay-223-harness.js";
import {
  addEmp,
  auditCount,
  commitRecompute,
  errorCode,
  filedText,
  fileYear,
  filingRow,
  previewHash,
  reset,
  voidPaid,
} from "./pay-236-harness.js";
import { monthly } from "./w2-state-oracle.js";

let env: Env;
beforeAll(async () => {
  env = await boot217("2027-01-20T16:00:00Z");
  await reset(env);
}, 300_000);
afterAll(async () => env.close());

it("every run voided after filing: the recompute is refused; worksheet, audit and figures stay", async () => {
  const e = await addEmp(env, "Only", [
    monthly("2026-06", null, undefined, { grossCents: 123_435, fitCents: 6_410 }),
  ]);
  const id = await fileYear(env, 2026);
  const row = await filingRow(env, id);
  const figures = await filedText(env);
  await voidPaid(env, e, "2026-06-25");
  const res = await commitRecompute(env, id, await previewHash(env, id));
  expect([res.statusCode, errorCode(res)]).toEqual([409, "invalid_transition"]);
  expect(await filingRow(env, id)).toEqual(row);
  expect(await filedText(env)).toBe(figures);
  expect(await auditCount(env, "tax_filing.correct_worksheet", id)).toBe(0);
});
