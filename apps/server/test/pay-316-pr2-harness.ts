/**
 * PAY-316 PR 2 (page, email and texts) — payroll-calc-auditor test helpers for
 * the real server. Fail-first: written against cd998872 (PR 1), before the
 * change. Test-only; the implementer may not edit this file. Synthetic data only.
 *
 * Contract: pay-316-pr2-contract.md, A to G. People, amounts and days are those
 * of pay-316-harness.ts: filed on January 12, 2027, the change on the 14th.
 *
 * Stages, by hand from the due date February 1, 2027:
 *   2027-01-24   8 days left   first        2027-02-01   0            0
 *   2027-01-25   7             7            2027-02-02   1 day late   late
 *   2027-01-30   2             7            2027-03-03   30 days late late
 *   2027-01-31   1             1            2027-03-04   31 days late late, only if never mailed
 */

import { expect } from "vitest";
import { inviteAndOnboard } from "./flow-helpers.js";
import { type Env222, mailOf, readablePii, setBanned, visible } from "./pay-222-harness.js";
import {
  addRuns,
  boot316,
  electronic,
  fileEinNotRecorded,
  fileIt,
  goTo,
  JUNE,
  MARCH,
  onPaper,
  type Person,
  voidPay,
} from "./pay-316-harness.js";
import type { Situation } from "./pay-316-pr2-copy.js";

export const EVENT = "w2_not_sent";

/** boot316 with a second admin and a banned one. */
export async function bootAdmins(logs: string[] = []): Promise<Env222> {
  const env = await boot316(logs);
  const b = await inviteAndOnboard(env.t, { email: "pay316-b@example.com", role: "admin" });
  const c = await inviteAndOnboard(env.t, { email: "pay316-c@example.com", role: "admin" });
  await setBanned(env, c.userId, true);
  return { ...env, admins: { a: env.admins.a, b: b.userId, banned: c.userId } };
}

interface Notice {
  sendW2NotSentNotices(deps: Env222["deps"], opts: { today: string }): Promise<{ sent: number }>;
}
/** The daily step alone, at noon of `day`. Loaded here, so a missing module fails the test. */
export async function send(env: Env222, day: string): Promise<{ sent: number }> {
  const mod = (await import("../src/filings/w2-not-sent-notice.js" as string)) as Notice;
  await goTo(env, day);
  return mod.sendW2NotSentNotices(env.deps, { today: day });
}

export interface Mail {
  id: number;
  userId: string;
  subject: string;
  bodyHtml: string;
}
export const notSentMail = (env: Env222): Promise<Mail[]> => mailOf(env, EVENT);
/** Of admin A, oldest first. */
export const mailsOfA = async (env: Env222): Promise<Mail[]> =>
  (await notSentMail(env)).filter((m) => m.userId === env.admins.a);
/** What the reader sees between the company's name on top and the footer. */
export function bodyOfMail(html: string): string {
  const all = visible(html).trim();
  const [top, end] = ["Example Corp ", " Sent by "];
  expect(all.startsWith(top) && all.includes(end), all.slice(0, 80)).toBe(true);
  return all.slice(top.length, all.lastIndexOf(end)).trim();
}
/** The trailing HTML comment. */
export function markerOf(m: Mail): string {
  const found = /<!--((?:(?!-->)[\s\S])*)-->$/.exec(m.bodyHtml);
  if (!found) throw new Error("the email doesn't end with a marker");
  return found[0];
}

/** With an SSN on file when the W-2 can be printed as it was filed (PAY-317). */
async function hired(env: Env222, w: Situation["people"][number]): Promise<Person> {
  const p = await electronic(env, w.name, w.reason === "not_in_filing" ? [] : [MARCH]);
  if (w.asFiled === "print") await readablePii(env, p.employeeId);
  return p;
}

/**
 * The people of a situation, by name, each changed as their reason says. Pat,
 * on paper, is in the filing when nobody else would be; her W-2 differs when
 * Recompute isn't safe.
 */
export async function make(env: Env222, s: Situation): Promise<Record<string, Person>> {
  const out: Record<string, Person> = {};
  for (const p of s.people) {
    out[p.name] = await hired(env, p);
  }
  const missing = s.people.every((p) => p.reason === "not_in_filing");
  const pat = missing ? await onPaper(env, "Pat Paper") : null;
  const noEin = s.people.some((p) => p.reason === "ein_not_recorded");
  await (noEin ? fileEinNotRecorded(env) : fileIt(env));
  await goTo(env, 14);
  for (const { name, reason, noW2Now } of s.people) {
    const p = out[name] as Person;
    if (noW2Now) await voidPay(env, p);
    else if (reason === "not_in_filing") await addRuns(env, p, [MARCH]);
    else if (reason === "differs") await addRuns(env, p, [JUNE]);
  }
  if (pat && !s.safe) await addRuns(env, pat, [JUNE]);
  return out;
}
