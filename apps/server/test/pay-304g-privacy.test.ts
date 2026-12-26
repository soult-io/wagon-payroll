/**
 * PAY-304 item 3, PR 2 — the old and the new name and address stay out of
 * every refusal, header, log line, error and employee mail, also when a write
 * of the save fails; and a failed save leaves nothing behind. Design section
 * 6. Contract and helpers: pay-304g-harness.ts. Independent test author,
 * fail-first on 900f324; the implementer may not edit this file. Synthetic
 * data only.
 */

import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import type { Env222 } from "./pay-222-harness.js";
import { consoleOf } from "./pay-222-p2-pr1-harness.js";
import { mails } from "./pay-222-p2-pr2-harness.js";
import { EIN_B } from "./pay-299-harness.js";
import { failWrite, put } from "./pay-299b-harness.js";
import {
  BOX,
  boot304e,
  daily,
  hand,
  listed,
  noAmountMoves,
  onl,
  paper,
  reset304e,
  step,
} from "./pay-304e-harness.js";
import { allRows, because, bodyOf, marks, savePage } from "./pay-304g-harness.js";

const logs: string[] = [];
let env: Env222;
beforeAll(async () => {
  env = await boot304e(logs);
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset304e(env));
noAmountMoves(() => env);

const SECRETS = [
  ...Object.values(BOX).flatMap(({ name, address: a }) => [
    name,
    ...(a ? [a.line1, a.city, a.zip] : []),
  ]),
  "Suite 5",
  "••••",
];
const leaked = (texts: readonly string[]): string[] => [
  ...new Set(SECRETS.filter((s) => texts.some((t) => t.toLowerCase().includes(s.toLowerCase())))),
];
async function heard(fn: () => Promise<unknown>): Promise<string[]> {
  const from = logs.length;
  const printed = await consoleOf(fn);
  expect(logs.length).toBeGreaterThan(from); // the log really is captured
  return [...logs.slice(from), ...printed];
}

it("every kind of refusal and every save: nothing in the refusals, headers and logs", async () => {
  const pat = await paper(env, "Pat Paper");
  await hand(env, pat);
  await step(env);
  const codes: string[] = [];
  const texts: string[] = [];
  const send = async (body: Record<string, unknown>) => {
    const res = await put(env, body);
    codes.push(res.statusCode === 200 ? "200" : (res.json() as { error: string }).error);
    texts.push(JSON.stringify(res.headers));
    if (res.statusCode !== 200) texts.push(res.body);
  };
  const reasons = { name: "wrong", address: "changed" };
  const lines = await heard(async () => {
    await send(bodyOf("NB"));
    await send(bodyOf("NB", { ein: EIN_B }));
    await send(bodyOf("NB", { employerChange: { revision: 0, name: BOX.C.address.line1 } }));
    await send({ legalName: BOX.N.name, address: { ...BOX.B.address, city: "" } });
    await send(bodyOf("NB", { employerChange: { revision: 7, ...reasons } }));
    await send(bodyOf("NB", await because(env, reasons)));
    await send(bodyOf("NB", { employerChange: { revision: 0, ...reasons } }));
  });
  expect(codes).toEqual([
    "company_reasons_needed",
    "company_reasons_needed",
    "invalid_body",
    "company_address_incomplete",
    "company_reasons_needed",
    "200",
    "company_reasons_needed",
  ]);
  expect(leaked(texts)).toEqual([]);
  expect(leaked(lines)).toEqual([]);
});

it.each([
  ["the company row", "company", "UPDATE", "true"],
  ["the audit event", "audit_events", "INSERT", "NEW.action = 'company.update'"],
  ["the row of the EIN", "w2_eins", "INSERT", "true"],
] as const)(
  "%s can't be written: 500 with a fixed text, nothing saved, nothing shown; the same answer works then",
  async (_n, table, event, when) => {
    const pat = await paper(env, "Pat Paper");
    await hand(env, pat);
    await step(env);
    const reasons = { name: "wrong", address: "changed" };
    const body = bodyOf("NB", {
      ...(await because(env, reasons)),
      ein: EIN_B,
      einChangeReason: "typed_wrong",
    });
    const before = await allRows(env);
    const heal = await failWrite(env, table, event, when);
    let answer = "";
    let lines: string[];
    try {
      lines = await heard(async () => {
        const res = await put(env, body);
        expect(res.statusCode).toBe(500);
        answer = res.body;
      });
    } finally {
      await heal();
    }
    expect(await allRows(env)).toEqual(before);
    expect({ answer: leaked([answer]), log: leaked(lines) }).toEqual({ answer: [], log: [] });
    const again = await put(env, body);
    expect(again.statusCode, again.body).toBe(200);
    expect(await marks(env)).toEqual([reasons]);
    expect((await listed(env, pat)).owed).toBe(true);
  },
);

it("the mail about a corrected W-2 has the name of today, not the wrong one, and no old address", async () => {
  const olga = await onl(env, "Olga Online");
  await daily(env);
  await savePage(env, "NB", { name: "wrong", address: "wrong" });
  await daily(env);
  const [mail, ...more] = await mails(env, olga.userId as string, "w2_changed");
  expect(more).toEqual([]);
  const text = `${mail?.subject}\n${mail?.bodyHtml}`;
  expect(text).toContain(BOX.NB.name);
  for (const old of [BOX.A.name, BOX.A.address.line1]) expect(text).not.toContain(old);
});
