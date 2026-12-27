/**
 * PAY-304 item 3, PR 3 — `employerAsFiled` in the answer of marking a W-2/W-3
 * as filed and in the filing detail: which part on file now isn't the one as
 * filed, null when both are the same or for another form, "not_known" when
 * nobody can tell; booleans and codes only (design section 7). Contract and
 * helpers: pay-304g-harness.ts. Independent test author; the implementer may
 * not edit this file. Synthetic data only.
 */

import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import type { Env222 } from "./pay-222-harness.js";
import { filingId, postFile } from "./pay-299b-harness.js";
import {
  BOX,
  boot304e,
  goTo,
  hand,
  type Label,
  noAmountMoves,
  NY_RUN,
  NY_RUN_2025,
  paper,
  prints,
  reset304e,
  save,
  sqlBox,
  step,
  w3Prints,
} from "./pay-304e-harness.js";
import { savePage } from "./pay-304g-harness.js";

let env: Env222;
beforeAll(async () => {
  env = await boot304e();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset304e(env));
noAmountMoves(() => env);

const day = (d: number) => `2027-01-${String(d).padStart(2, "0")}T11:00:00Z`;
const DATE = (d: number) => day(d).slice(0, 10);
const NAME = { name: true, address: false };
const ADDRESS = { name: false, address: true };
const BOTH = { name: true, address: true };

type Body = Record<string, unknown>;
/** No name or address in an answer. */
function codesOnly(text: string): void {
  for (const { name, address: a } of Object.values(BOX)) {
    for (const s of [name, ...(a ? [a.line1, a.city] : [])]) expect(text).not.toContain(s);
  }
}
async function record(on: number, year = 2026): Promise<{ id: number; said: unknown }> {
  await step(env);
  const id = await filingId(env, year);
  const res = await postFile(env, id, DATE(on));
  expect(res.statusCode, res.body).toBe(200);
  codesOnly(res.body);
  const body = res.json() as Body;
  expect(body.filing).not.toHaveProperty("employerAsFiled");
  return { id, said: body.employerAsFiled };
}
/** [employerAsFiled, employerNotKnown] of the filing page. */
async function detail(id: number): Promise<unknown[]> {
  const res = await env.t.app.inject({
    method: "GET",
    url: `/api/admin/tax-filings/${id}`,
    headers: env.admin,
  });
  expect(res.statusCode, res.body).toBe(200);
  codesOnly(res.body);
  const body = res.json() as Body;
  expect(Object.keys(body)).toContain("employerAsFiled");
  return [body.employerAsFiled, body.employerNotKnown];
}
/** Pat has a W-2 with A (or `first`) since the 6th. */
async function given(first: Label = "A") {
  await goTo(env, day(5));
  await sqlBox(env, BOX[first]);
  const pat = await paper(env, "Pat Paper");
  await goTo(env, day(6));
  await hand(env, pat);
  return pat;
}

it.each([
  ["the name, filed before the change", "A", "N", { name: "changed" }, 7, NAME],
  ["the address, filed before the change", "A", "B", { address: "wrong" }, 7, ADDRESS],
  ["both, filed before the change", "A", "NB", { name: "wrong", address: "changed" }, 7, BOTH],
  ["no address when filed, added later", "none", "B", { address: "wrong" }, 7, ADDRESS],
  ["filed on the day of the change", "A", "NB", { name: "changed", address: "changed" }, 8, null],
  ["filed after the change", "A", "NB", { name: "changed", address: "changed" }, 9, null],
  ["only the way of writing it", "A", "a", {}, 7, null],
] as const)(
  "changed on January 8, recorded on the 12th: %s",
  async (_n, first, to, reasons, on, want) => {
    const pat = await given(first);
    await goTo(env, day(8));
    await savePage(env, to, reasons);
    await goTo(env, day(12));
    const { id, said } = await record(on);
    expect(said).toEqual(want);
    expect(await detail(id)).toEqual([want, undefined]);
    // The forms keep the value as filed.
    const box = on < 8 ? first : to;
    expect([await w3Prints(env), await prints(env, "copy D", pat)]).toEqual([box, box]);
  },
);

it("changed after the recording, one part after the other, and put back: the page follows what is on file", async () => {
  await given();
  await goTo(env, day(12));
  const { id, said } = await record(10);
  expect([said, await detail(id)]).toEqual([null, [null, undefined]]);
  for (const [to, want] of [
    ["N", NAME],
    ["NB", BOTH],
    ["B", ADDRESS],
    ["a", null],
    ["A", null],
  ] as [Label, unknown][]) {
    await savePage(env, to);
    expect([to, await detail(id)]).toEqual([to, [want, undefined]]);
  }
});

it("not filed yet, and Forms 941 and 940: null", async () => {
  await given();
  await savePage(env, "NB", { name: "changed", address: "changed" });
  expect(await detail(await filingId(env))).toEqual([null, undefined]);
  const { rows } = await env.t.pglite.query<{ id: number }>(
    "SELECT id FROM tax_filings WHERE form_type <> 'w2_w3' ORDER BY id",
  );
  expect(rows.length).toBeGreaterThan(4);
  for (const { id } of rows) expect(await detail(id)).toEqual([null, undefined]);
});

it("nobody can tell what was on file on the filing date: not_known, in the answer and on the page", async () => {
  await goTo(env, day(4));
  await paper(env, "Pat Paper");
  await savePage(env, "A");
  await goTo(env, day(5));
  await save(env, "B");
  await sqlBox(env, BOX.C); // past the page
  await goTo(env, day(9));
  await savePage(env, "NB");
  await goTo(env, day(12));
  const { id, said } = await record(7);
  expect(said).toBe("not_known");
  expect(await detail(id)).toEqual(["not_known", true]);
});

it("2025 filed before a change and 2026 after it: each year for itself", async () => {
  await goTo(env, day(5));
  const pat = await paper(env, "Pat Paper", [NY_RUN_2025, NY_RUN]);
  await hand(env, pat, 2025);
  await goTo(env, day(6));
  const first = await record(6, 2025);
  await goTo(env, day(8));
  await savePage(env, "B");
  await goTo(env, day(12));
  const second = await record(10, 2026);
  expect([first.said, second.said]).toEqual([null, null]);
  expect([await detail(first.id), await detail(second.id)]).toEqual([
    [ADDRESS, undefined],
    [null, undefined],
  ]);
});
