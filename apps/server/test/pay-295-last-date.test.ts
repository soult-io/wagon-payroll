/**
 * PAY-295 item 8 — in a notified year the legal notice stops after the last
 * day a W-2 stays online (26 CFR 31.6051-1(j)(6): October 15 of the next year;
 * 2027-10-15 is a Friday), counted on the company's own date (Europe/Madrid,
 * UTC+2 in October). payroll-calc-auditor, fail-first on dd64df79; see
 * pay-295-harness.ts. "guard" = today's behaviour, kept.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type Env222, run } from "./pay-222-harness.js";
import {
  bootPr2,
  CA_ID,
  caRun,
  NC,
  noLogin,
  online,
  paper,
  release,
} from "./pay-222-p2-pr2-harness.js";
import {
  clearMail,
  COURTESY,
  got,
  NOTHING,
  notifiedYear,
  oneNotice,
  reset295,
  tickAt,
} from "./pay-295-harness.js";
import { enterStateId } from "./w2-state-harness.js";

let env: Env222;
beforeAll(async () => {
  env = await bootPr2();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset295(env));

/** The last instant of October 15 in Madrid, and the first of October 16. */
const LAST = "2027-10-15T21:59:59Z";
const NEXT = "2027-10-15T22:00:00Z";

describe("8. without a state-number release", () => {
  async function heldUntilOctober() {
    const a = await online(env, "Ann Online", [caRun()]);
    await notifiedYear(env);
    await clearMail(env);
    await tickAt(env, "2027-10-14");
    expect(await got(env, a)).toEqual(NOTHING);
    await enterStateId(env, "CA", CA_ID);
    return a;
  }

  it.each(["2027-10-15", LAST])("8: a daily run at %s sends, once", async (instant) => {
    const a = await heldUntilOctober();
    await tickAt(env, instant);
    await tickAt(env, "2027-10-16");
    expect(await got(env, a)).toEqual(oneNotice());
  });

  it.each([NEXT, "2027-10-16"])("8 guard: a daily run at %s sends nothing", async (instant) => {
    const a = await heldUntilOctober();
    await tickAt(env, instant);
    await tickAt(env, "2027-10-17");
    expect(await got(env, a)).toEqual(NOTHING);
  });
});

describe("8. with a state-number release (California, for somebody else)", () => {
  /** An electronic and a paper employee, held for North Carolina until October. */
  async function heldUntilOctober() {
    await noLogin(env, "Cal Released", [caRun()]);
    const a = await online(env, "Ann Online", [run("2026-05", NC)]);
    const p = await paper(env, "Pat Paper", [run("2026-06", NC)]);
    await notifiedYear(env);
    await release(env);
    await clearMail(env);
    await tickAt(env, "2027-10-14");
    expect([await got(env, a), await got(env, p)]).toEqual([NOTHING, NOTHING]);
    await enterStateId(env, "NC", "00000004");
    return { a, p };
  }

  it.each(["2027-10-15", LAST])("8 guard: a daily run at %s sends, once", async (instant) => {
    const { a } = await heldUntilOctober();
    await tickAt(env, instant);
    await tickAt(env, "2027-10-16");
    expect(await got(env, a)).toEqual(oneNotice());
  });

  it.each([NEXT, "2027-10-16"])(
    "8: a daily run at %s sends no legal notice; the paper courtesy email goes out as today",
    async (instant) => {
      const { a, p } = await heldUntilOctober();
      await tickAt(env, instant);
      await tickAt(env, "2027-10-17");
      expect(await got(env, a)).toEqual(NOTHING);
      expect(await got(env, p)).toEqual({ mails: [COURTESY], rows: [] });
    },
  );
});
