/**
 * PAY-303, part A — whom the W-2/W-3 page names because an email about their
 * W-2 didn't arrive: nobody whose later notice for the same year was sent. A
 * W-2 online is furnished once it is posted and the employee is notified
 * (26 CFR 31.6051-1(j)(5), https://www.law.cornell.edu/cfr/text/26/31.6051-1).
 * Independent test author; helpers in pay-317-harness.ts. The implementer may
 * not edit this file. Synthetic data only. "guard:" = holds without the rule too.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { clearMail } from "./pay-295-harness.js";
import { givePaper } from "./pay-299-harness.js";
import { save } from "./pay-304e-harness.js";
import { dailyRun, electronic, goTo, type Person } from "./pay-316-harness.js";
import { boot317, type Env317, reset317 } from "./pay-317-harness.js";
import { bounce, has, lists } from "./pay-317-i-harness.js";

let env: Env317;
beforeAll(async () => {
  env = await boot317();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset317(env));

const IMPORTANT = "IMPORTANT TAX RETURN DOCUMENT AVAILABLE: Your";
type Kind = "available" | "corrected" | "courtesy";
const NOTICE: Record<Kind, (year: number) => [string, string]> = {
  available: (y) => ["w2_available", `${IMPORTANT} ${y} W-2 from Example Corp`],
  corrected: (y) => ["w2_changed", `${IMPORTANT} corrected ${y} W-2 from Example Corp`],
  courtesy: (y) => ["w2_changed", `Example Corp — Your corrected ${y} W-2 will be given to you`],
};
interface MailOpts {
  kind?: Kind;
  year?: number;
  /** The day it was last tried. */
  tried?: string;
}
/** An email written on `day`, and last tried on that day unless said otherwise. */
async function mailed(
  p: Person,
  day: string,
  status: string,
  { kind = "available", year = 2026, tried = day }: MailOpts = {},
): Promise<void> {
  const at = `${day}T11:00:00Z`;
  const triedAt = status === "pending" ? null : `${tried}T11:00:00Z`;
  await env.t.pglite.query(
    `INSERT INTO email_outbox (user_id, event_type, subject, body_html, status, created_at, last_attempt_at)
     VALUES ($1, $2, $3, 'synthetic', $4, $5, $6)`,
    [p.userId, ...NOTICE[kind](year), status, at, triedAt],
  );
}
/** [name, the day the email failed] of everybody named. */
async function namedOn(year = 2026): Promise<[string, string][]> {
  const { undeliveredNotices } = await lists(env, year);
  return (undeliveredNotices as unknown as { legalName: string; failedOn: string }[]).map((e) => [
    e.legalName,
    e.failedOn,
  ]);
}

describe("PAY-303 A. a W-2 email failed on January 8", () => {
  async function failed(): Promise<Person> {
    const p = await electronic(env, "Ann Online");
    await clearMail(env);
    await mailed(p, "2027-01-08", "failed");
    await goTo(env, 25);
    return p;
  }
  const ANN_8 = [["Ann Online", "2027-01-08"]];

  it.each(["available", "corrected"] as const)(
    "a later notice (%s) was sent: not named",
    async (kind) => {
      const p = await failed();
      expect(await namedOn()).toEqual(ANN_8);
      await mailed(p, "2027-01-12", "sent", { kind });
      expect(await namedOn()).toEqual([]);
    },
  );

  it("a corrected notice failed, and a later one was sent: not named", async () => {
    const p = await failed();
    await mailed(p, "2027-01-10", "failed", { kind: "corrected" });
    expect(await namedOn()).toEqual([["Ann Online", "2027-01-10"]]);
    await mailed(p, "2027-01-12", "sent", { kind: "corrected" });
    expect(await namedOn()).toEqual([]);
  });

  it("guard: the later one is pending: named", async () => {
    await mailed(await failed(), "2027-01-12", "pending", { kind: "corrected" });
    expect(await namedOn()).toEqual(ANN_8);
  });

  it("guard: the later one failed too: named once, with its day", async () => {
    await mailed(await failed(), "2027-01-12", "failed", { kind: "corrected" });
    expect(await namedOn()).toEqual([["Ann Online", "2027-01-12"]]);
  });

  it("guard: one was sent before it: named", async () => {
    await mailed(await failed(), "2027-01-07", "sent");
    expect(await namedOn()).toEqual(ANN_8);
  });

  it("guard: one was sent in between, and the last one failed: named for the last one", async () => {
    const p = await failed();
    await mailed(p, "2027-01-12", "sent", { kind: "corrected" });
    await mailed(p, "2027-01-16", "failed", { kind: "corrected" });
    expect(await namedOn()).toEqual([["Ann Online", "2027-01-16"]]);
  });

  it("guard: the later one is about another year, or about a paper copy: named", async () => {
    const p = await failed();
    await mailed(p, "2027-01-12", "sent", { year: 2025 });
    await mailed(p, "2027-01-13", "sent", { kind: "corrected", year: 2025 });
    await mailed(p, "2027-01-14", "sent", { kind: "courtesy" });
    expect(await namedOn()).toEqual(ANN_8);
  });

  it("guard: a colleague's later one was sent: she is named, the colleague isn't", async () => {
    await failed();
    const bob = await electronic(env, "Bob Matches");
    await mailed(bob, "2027-01-12", "sent");
    expect(await namedOn()).toEqual(ANN_8);
  });

  it("the failed one was tried again after the later one was sent: not named", async () => {
    const p = await electronic(env, "Ann Online");
    await clearMail(env);
    await mailed(p, "2027-01-08", "failed", { tried: "2027-01-14" });
    await goTo(env, 25);
    expect(await namedOn()).toEqual([["Ann Online", "2027-01-14"]]);
    await mailed(p, "2027-01-12", "sent", { kind: "corrected" });
    expect(await namedOn()).toEqual([]);
  });

  it("guard: an older one was tried again and sent after hers failed: named", async () => {
    await mailed(await failed(), "2027-01-07", "sent", { tried: "2027-01-10" });
    expect(await namedOn()).toEqual(ANN_8);
  });

  it("a colleague's email failed too, and only hers was followed by one that was sent: the colleague is named", async () => {
    const p = await failed();
    const bob = await electronic(env, "Bob Matches");
    await mailed(bob, "2027-01-09", "failed");
    await mailed(p, "2027-01-12", "sent");
    expect(await namedOn()).toEqual([["Bob Matches", "2027-01-09"]]);
  });

  it("guard: a paper copy recorded after it: not named", async () => {
    const p = await failed();
    await givePaper(env, p.employeeId);
    expect(await namedOn()).toEqual([]);
  });

  it("guard: a paper copy recorded before the last failure: named", async () => {
    const p = await failed();
    await givePaper(env, p.employeeId);
    await mailed(p, "2027-01-26", "failed", { kind: "corrected" });
    await goTo(env, 27);
    expect(await namedOn()).toEqual([["Ann Online", "2027-01-26"]]);
  });
});

it("PAY-303 A. the daily step posts a corrected W-2 after a failed notice: named until its email was sent", async () => {
  const p = await has(env, "online");
  await bounce(env, p);
  await goTo(env, 9);
  await save(env, "N", { name: "wrong" });
  await dailyRun(env, 10);
  expect((await namedOn()).map(([name]) => name)).toEqual(["Ann Online"]);
  const { rows } = await env.t.pglite.query(
    `UPDATE email_outbox SET status = 'sent', last_attempt_at = created_at
      WHERE user_id = $1 AND event_type = 'w2_changed' RETURNING id`,
    [p.userId],
  );
  expect(rows, "one corrected notice").toHaveLength(1);
  expect(await namedOn()).toEqual([]);
});
