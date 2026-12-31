/**
 * PAY-317 M2, test 33 — the employee sees that a paper W-2 was recorded as
 * given to them, with the year and the day and nothing else, and only their
 * own. Independent test author, fail-first; helpers in pay-317-o-harness.ts.
 * The implementer may not edit this file. Synthetic data only.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setPii, UNREADABLE } from "./pay-222-harness.js";
import { clearMail } from "./pay-295-harness.js";
import {
  addRuns,
  electronic,
  fileIt,
  goTo,
  JUNE,
  type Person,
  voidPay,
} from "./pay-316-harness.js";
import {
  ann,
  annDiffers,
  AUGUST,
  boot317,
  type Env317,
  filedThen,
  leaves,
  pat,
  request,
  type Res,
  reset317,
} from "./pay-317-harness.js";
import {
  bouncedAnn,
  DAY,
  MARKED,
  olderDownload,
  own,
  tookBack,
  unchanged,
} from "./pay-317-o-harness.js";

let env: Env317;
beforeAll(async () => {
  env = await boot317();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset317(env));

const read = (headers: Record<string, string>): Promise<Res> =>
  request(env, "GET", "/api/my/w2", { headers });
async function sees(headers: Record<string, string>): Promise<unknown> {
  const res = await unchanged(env, () => read(headers));
  expect([res.statusCode, res.headers["cache-control"]]).toEqual([200, "no-store"]);
  return (res.json() as { ownCopyGiven?: unknown }).ownCopyGiven;
}
const THE_15TH = [{ year: 2026, on: DAY }];

describe("O. 33. she works there", () => {
  it("the year and the day, and gone after it is taken back", async () => {
    const p = await annDiffers(env);
    expect(await sees(p.session)).toEqual([]);
    const id = await own(env, p);
    expect(await sees(p.session)).toEqual(THE_15TH);
    await tookBack(env, p, id);
    expect(await sees(p.session)).toEqual([]);
    await own(env, p, "2027-01-14");
    expect(await sees(p.session)).toEqual([{ year: 2026, on: "2027-01-14" }]);
  });

  it("no mark is told, also when the copies said CORRECTED", async () => {
    const p = await olderDownload(env, [AUGUST]);
    await own(env, p, DAY, MARKED);
    expect(await sees(p.session)).toEqual(THE_15TH);
  });

  it("on paper", async () => {
    const p = await pat(env);
    await filedThen(env, p);
    await own(env, p);
    expect(await sees(p.session)).toEqual(THE_15TH);
  });

  it.each([
    ["on hold", (p: Person) => setPii(env, p.employeeId, { taxId: UNREADABLE })],
    ["gone", (p: Person) => voidPay(env, p)],
  ])("her W-2 here is %s: still told", async (_n, change) => {
    const p = await annDiffers(env);
    await own(env, p);
    await change(p);
    expect(await sees(p.session)).toEqual(THE_15TH);
  });

  it("no email tells her", async () => {
    const p = await annDiffers(env);
    await clearMail(env);
    const id = await own(env, p);
    await tookBack(env, p, id);
    const { rows } = await env.t.pglite.query("SELECT event_type FROM email_outbox");
    expect(rows).toEqual([]);
  });
});

describe("O. 33. only her own", () => {
  it("two employees with own copies, and one without", async () => {
    const [p, lee, bob] = [
      await ann(env),
      await ann(env, undefined, "Lee Second"),
      await electronic(env, "Bob Matches"),
    ];
    await fileIt(env);
    await goTo(env, 14);
    for (const x of [p, lee]) await addRuns(env, x, [JUNE]);
    await goTo(env, 15);
    await own(env, p);
    await own(env, lee, "2027-01-12");
    expect(await sees(p.session)).toEqual(THE_15TH);
    expect(await sees(lee.session)).toEqual([{ year: 2026, on: "2027-01-12" }]);
    expect(await sees(bob.session)).toEqual([]);
  });

  it("an admin who isn't an employee: none; one who is: their own", async () => {
    const p = await annDiffers(env);
    await own(env, p, "2027-01-12");
    expect(await sees(env.admin)).toEqual([]);
    // The owner is on the payroll, too.
    const boss = await ann(env, undefined, "Olive Owner");
    await env.t.pglite.query("UPDATE employees SET user_id = $1 WHERE id = $2", [
      env.admins.a,
      boss.employeeId,
    ]);
    await env.t.pglite.query(
      `INSERT INTO w2_own_copies_given (employee_id, tax_year, filed_revision, handed_on, corrected, actor_id)
       VALUES ($1, 2026, 1, $2, false, $3)`,
      [boss.employeeId, DAY, env.admins.a],
    );
    expect(await sees(env.admin)).toEqual(THE_15TH);
    await env.t.pglite.query("UPDATE employees SET user_id = NULL WHERE id = $1", [
      boss.employeeId,
    ]);
    expect(await sees(env.admin)).toEqual([]);
  });
});

describe("O. 33. a former employee", () => {
  it("whose W-2 went online: the same, next to the list of a former employee", async () => {
    const p = await bouncedAnn(env);
    const id = await own(env, p);
    await leaves(env, p);
    const res = await read(p.session);
    expect(res.json()).toMatchObject({ former: expect.anything(), ownCopyGiven: THE_15TH });
    expect(await sees(p.session)).toEqual(THE_15TH);
    await tookBack(env, p, id);
    expect(await sees(p.session)).toEqual([]);
  });

  it("whose W-2 never went online: no access, as before", async () => {
    const p = await annDiffers(env);
    await own(env, p);
    await leaves(env, p);
    const res = await read(p.session);
    expect([res.statusCode, res.headers["cache-control"]]).toEqual([403, "no-store"]);
    expect(res.body).not.toContain(DAY);
  });
});

it("O. 33. nobody signed in: refused, and not stored", async () => {
  const res = await read({ origin: env.admin.origin ?? "" });
  expect([res.statusCode, res.headers["cache-control"]]).toEqual([401, "no-store"]);
});
