/**
 * PAY-236 — review follow-ups, written by the implementer (the auditor's
 * suites are the other pay-236 files). Synthetic data only.
 *  - A filed W-2/W-3 whose year has no W-2 employee left cannot be
 *    recomputed: an empty revision cannot be stored, so the old figures would
 *    stay "on file" beside an all-zero W-3.
 *  - The export API carries no figures hash of a filed W-2 (security LOW-1).
 *  - The backfill is audited, without figures (security LOW-3).
 */

import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { auditEvents } from "@payroll/db";
import { eq } from "drizzle-orm";
import { backfillFiledW2Figures } from "../src/filings/w2-filed.js";
import { boot217, deps, type Env } from "./pay-223-harness.js";
import {
  addEmp,
  auditCount,
  commitRecompute,
  errorCode,
  filedRows,
  filedText,
  fileYear,
  filingRow,
  insertLegacyFiled,
  previewHash,
  reset,
  voidPaid,
} from "./pay-236-harness.js";
import { monthly } from "./w2-state-oracle.js";

let env: Env;
beforeAll(async () => {
  env = await boot217("2027-01-20T16:00:00Z");
}, 300_000);
afterAll(async () => env.close());
beforeEach(async () => reset(env));

const run = (year: number) =>
  monthly(`${year}-06`, null, undefined, { grossCents: 123_435, fitCents: 6_410 });

it("every run voided after filing: the recompute is refused; worksheet, audit and figures stay", async () => {
  const e = await addEmp(env, "Only", [run(2026)]);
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

it("GET /api/export/tax-filings lists the filed W-2/W-3 without the table or a figures hash", async () => {
  await addEmp(env, "Exported", [run(2026)]);
  const id = await fileYear(env, 2026);
  const token = "synthetic-export-token-pay236-0123456789";
  env.t.config.exportToken = token;
  const res = await env.t.app.inject({
    method: "GET",
    url: "/api/export/tax-filings?year=2026",
    headers: { authorization: `Bearer ${token}` },
  });
  expect(res.statusCode, res.body).toBe(200);
  expect(res.body).toContain("w2_w3");
  const rows = await filedRows(env, id);
  expect(rows).toHaveLength(1);
  expect(res.body).not.toContain(rows[0]?.boxes_hash);
  expect(res.body).not.toMatch(/w2_filed_figures|boxesHash|boxes_hash|ciphertext/i);
});

it("the backfill writes one audit row per filing: the source only, no figure", async () => {
  const e = await addEmp(env, "Solo", [run(2025)]);
  const f = await insertLegacyFiled(env, [e], 2025);
  const audits = () =>
    env.t.db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.action, "tax_filing.reconstruct_w2_figures"));
  await backfillFiledW2Figures(deps(env));
  await backfillFiledW2Figures(deps(env));
  expect((await audits()).map((a) => [a.actorId, a.entity, a.entityId, a.before, a.after])).toEqual(
    [["scheduler", "tax_filing", String(f.id), null, { source: "reconstructed" }]],
  );
});
