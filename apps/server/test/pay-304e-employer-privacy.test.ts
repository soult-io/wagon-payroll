/**
 * PAY-304 item 3, PR 1 — the employer's name and address stay where design
 * section 6 allows them (the company profile, the audit log, the PDFs, and
 * today's name in the mails): not in a list, a version, a filing answer, a
 * refusal, a header, a log line or an error, also when a write fails.
 * Contract and helpers: pay-304e-harness.ts. Independent test author,
 * fail-first on bfd303a; the implementer may not edit this file. Synthetic
 * data only.
 */

import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { annualTick } from "../src/payroll/scheduler.js";
import type { Env222 } from "./pay-222-harness.js";
import { consoleOf } from "./pay-222-p2-pr1-harness.js";
import { copyD, openFiling, packet, pdf, w3Url } from "./pay-222-p2-pr2-harness.js";
import { myW2, versionD } from "./pay-299-harness.js";
import { failWrite, filingId, postFile } from "./pay-299b-harness.js";
import {
  BOX,
  boot304e,
  change,
  daily,
  filedKeys,
  given,
  goTo,
  hand,
  listed,
  localDay,
  noAmountMoves,
  onl,
  paper,
  prints,
  reset304e,
  step,
} from "./pay-304e-harness.js";

const logs: string[] = [];
let env: Env222;
beforeAll(async () => {
  env = await boot304e(logs);
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset304e(env));
noAmountMoves(() => env);

/** Every word of box c that no other text of these answers has. */
const SECRETS = [
  ...Object.values(BOX).flatMap(({ name, address: a }) => [
    name,
    ...(a ? [a.line1, a.city, a.zip] : []),
  ]),
  "Suite 5",
  '"employer"',
  "employerChange",
];
const leaked = (texts: readonly string[]): string[] => [
  ...new Set(SECRETS.filter((s) => texts.some((t) => t.toLowerCase().includes(s.toLowerCase())))),
];
/** Everything written to the log and the console while `fn` runs. */
async function heard(fn: () => Promise<unknown>): Promise<string[]> {
  const from = logs.length;
  const printed = await consoleOf(fn);
  expect(logs.length).toBeGreaterThan(from); // the log really is captured
  return [...logs.slice(from), ...printed];
}

it.each([
  { what: "an open year", filed: false, who: "the employee" },
  { what: "an open year", filed: false, who: "the admin" },
  { what: "a filed year, and recording it", filed: true, who: "the employee" },
  { what: "a filed year, and recording it", filed: true, who: "the admin" },
])("lists, versions, refusals, headers and logs of $who: $what", async ({ filed, who }) => {
  const texts: string[] = [];
  const get = async (url: string, headers = env.admin, status = 200) => {
    const res = await env.t.app.inject({ method: "GET", url, headers });
    expect([url, res.statusCode]).toEqual([url, status]);
    texts.push(res.body, JSON.stringify(res.headers));
  };
  /** A PDF may show box c; its headers and a refusal may not. */
  const file = async (url: string, headers = env.admin, status = 200) => {
    const res = await pdf(env, url, headers);
    expect([url, res.statusCode]).toEqual([url, status]);
    texts.push(JSON.stringify(res.headers), ...(status === 200 ? [] : [res.body]));
  };
  const lines = await heard(async () => {
    const olga = await onl(env, "Olga Online");
    const pat = await paper(env, "Pat Paper");
    const newt = await paper(env, "Newt First");
    await daily(env);
    await hand(env, pat);
    await change(env, "B");
    await hand(env, newt);
    await change(env, "NB", { name: "wrong", address: "changed" });
    const everywhere = async () => {
      if (who === "the employee") {
        await get("/api/my/w2", olga.session as never);
        await file(myW2(), olga.session as never);
        await file(myW2(1), olga.session as never);
        await file(myW2(9), olga.session as never, 409);
        return;
      }
      for (const url of [
        "/api/admin/annual-forms/w2?year=2026",
        "/api/admin/tax-filings?year=2026",
        `/api/admin/tax-filings/${await filingId(env)}`,
        "/api/admin/company/state-ids",
      ]) {
        await get(url);
      }
      for (const p of [pat, newt]) {
        await file(packet(p.employeeId));
        await file(copyD(p.employeeId));
        await file(versionD(p.employeeId, 1));
        await file(versionD(p.employeeId, 9), env.admin, 404);
      }
      await file(w3Url());
    };
    if (!filed) await everywhere();
    await daily(env);
    // The case is the one meant: not known, corrected and owed are all there.
    expect((await listed(env, olga)).versions).toEqual([true]);
    expect((await listed(env, newt)).owed).toBe(true);
    if (!filed) return;
    await change(env, "C", { name: "changed", address: "changed" });
    await step(env);
    const id = await filingId(env);
    const { worksheetHash } = await openFiling(env, id);
    for (const hash of ["0".repeat(64), worksheetHash]) {
      const res = await postFile(env, id, localDay(), hash);
      expect(res.statusCode).toBe(hash === worksheetHash ? 200 : 409);
      texts.push(res.body);
    }
    await everywhere();
    await daily(env);
  });
  expect(leaked(texts)).toEqual([]);
  expect(leaked(lines)).toEqual([]);
});

it("the figures with a name and an address can't be written: a fixed error, nothing shown, nothing left behind; the next try works", async () => {
  const newt = await paper(env, "Newt First");
  const olga = await onl(env, "Olga Online");
  await daily(env);
  await change(env, "B", { address: "wrong" });
  const heal = await failWrite(env, "w2_furnished_figures", "INSERT");
  const texts: string[] = [];
  const lines = await heard(async () => {
    await step(env);
    const res = await pdf(env, packet(newt.employeeId));
    expect(res.statusCode).toBe(500);
    texts.push(res.body);
    await annualTick(env.deps);
  });
  await heal();
  expect(leaked([...texts, ...lines])).toEqual([]);
  expect([await given(env, newt), await given(env, olga)]).toEqual([[], ["portal_notice no key"]]);
  await daily(env);
  expect(await prints(env, "packet", newt)).toBe("B");
  expect(await given(env, olga)).toEqual(["portal_notice no key", "portal_notice B CORRECTED"]);
});

it("the figures as filed can't be written: a fixed error, not filed; the next try works", async () => {
  await goTo(env, "2027-01-06T11:00:00Z");
  const pat = await paper(env, "Pat Paper");
  await hand(env, pat);
  await goTo(env, "2027-01-09T11:00:00Z");
  await change(env, "NB");
  await goTo(env, "2027-01-12T11:00:00Z");
  const id = await filingId(env);
  const { worksheetHash } = await openFiling(env, id);
  const heal = await failWrite(env, "w2_filed_figures", "INSERT");
  let body = "";
  const lines = await heard(async () => {
    const res = await postFile(env, id, "2027-01-07", worksheetHash);
    expect(res.statusCode).toBe(500);
    body = res.body;
  });
  await heal();
  expect(leaked([body, ...lines])).toEqual([]);
  expect(await filedKeys(env, id)).toEqual([]);
  const again = await postFile(env, id, "2027-01-07", worksheetHash);
  expect([again.statusCode, leaked([again.body])]).toEqual([200, []]);
  expect(await filedKeys(env, id)).toEqual(["1 A"]);
});
