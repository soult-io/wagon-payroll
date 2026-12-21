/**
 * PAY-222 part 2, PR 1 — Product Lead ruling 4 (2026-12-21): a tax year
 * before STATE_BOXES_FROM_YEAR (2026) keeps the whole-year notice gate. One
 * held W-2 in an un-notified 2025 holds every 2025 notice, as before.
 * Synthetic data only.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { boot222, cleanRun, type Env222, reset, setPii, UNREADABLE } from "./pay-222-harness.js";
import {
  advanceClock,
  allReadyMails,
  furnishings,
  notices,
  notifiedNow,
  onlineEmployee,
  paperEmployee,
} from "./pay-222-p2-pr1-harness.js";
import { insertRuns } from "./w2-state-harness.js";

let env: Env222;
beforeAll(async () => {
  env = await boot222("2027-01-05T12:00:00Z");
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => {
  await reset(env);
  advanceClock();
});

describe("ruling 4: TY2025 keeps the whole-year notice gate", () => {
  it("un-notified 2025 with one held W-2 -> 0 ready mails, nothing furnished, not notified", async () => {
    const a = await onlineEmployee(env, "Ann Clean");
    const p = await paperEmployee(env, "Pat Clean");
    const b = await onlineEmployee(env, "Ben Held");
    for (const e of [a, p, b]) await insertRuns(env, e.employeeId, [cleanRun(2025)]);
    await setPii(env, b.employeeId, { taxId: UNREADABLE });

    await notices(env.deps, "2026-01-06");
    expect(await allReadyMails(env)).toEqual([]);
    expect(await furnishings(env, 2025)).toEqual([]);
    expect(await notifiedNow(env)).toEqual([]);
  });
});
