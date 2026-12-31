/**
 * PAY-316 PR 2 — the text of the email about W-2s that were not sent, word for
 * word, for each situation and phase (contract A and C7; copy 2 and 5.6). The
 * people, the filing and the change are real rows; the job writes the email.
 * payroll-calc-auditor, fail-first on cd998872; helpers in pay-316-pr2-harness.ts,
 * strings in pay-316-pr2-copy.ts. The implementer may not edit this file.
 * Synthetic data only.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { type Env222, hrefs } from "./pay-222-harness.js";
import { clearMail } from "./pay-295-harness.js";
import { reset316 } from "./pay-316-harness.js";
import {
  DANA,
  emailParts,
  LEE,
  saysWrongly,
  SITUATIONS,
  type Situation,
  subject,
  who,
} from "./pay-316-pr2-copy.js";
import { DAY } from "./pay-316-pr2-fixtures.js";
import {
  bodyOfMail,
  bootAdmins,
  mailsOfA,
  make,
  notSentMail,
  send,
} from "./pay-316-pr2-harness.js";

/** What the template returned, whatever its arguments are: its text version is not stored. */
const rendered = vi.hoisted(() => [] as { subject: string; html: string; text: string }[]);
vi.mock("@payroll/notifications", async (importOriginal) => {
  const orig = (await importOriginal()) as Record<string, unknown>;
  const real = orig.w2NotSent as ((...a: unknown[]) => (typeof rendered)[number]) | undefined;
  if (!real) return orig;
  return {
    ...orig,
    w2NotSent: (...args: unknown[]) => {
      const out = real(...args);
      rendered.push(out);
      return out;
    },
  };
});

let env: Env222;
beforeAll(async () => {
  env = await bootAdmins();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset316(env));

const WHEN = { before: "due in 7 days", on: "due today", late: "1 day late" } as const;

/** The only email of admin A when the job runs on `day` for the first time. */
async function first(day: string) {
  await clearMail(env);
  await send(env, day);
  const [mail, ...more] = await mailsOfA(env);
  expect(more).toEqual([]);
  if (!mail) throw new Error("no email");
  return mail;
}

describe("subject and body, before, on and after the due date", () => {
  it.each(SITUATIONS)("%s", async (_n, s) => {
    await make(env, s);
    for (const phase of ["before", "on", "late"] as const) {
      const mail = await first(DAY[phase]);
      expect(mail.subject).toBe(subject(s.people.length, WHEN[phase]));
      const body = bodyOfMail(mail.bodyHtml);
      expect(body).toBe(emailParts(s, phase).join(" "));
      expect(saysWrongly(body)).toEqual([]);
    }
  });
});

const TWO: Situation = { people: [...who("differs", DANA), ...who("not_in_filing", LEE)] };

it("the text version says the same, in the same order", async () => {
  await make(env, TWO);
  rendered.length = 0;
  await first(DAY.before);
  expect(rendered).toHaveLength(1);
  const plain = (rendered[0]?.text ?? "").replace(/\s+/g, " ");
  let from = 0;
  for (const part of emailParts(TWO, "before").slice(0, -1)) {
    const at = plain.indexOf(part, from);
    expect(at, `missing or out of order: ${part}`).toBeGreaterThanOrEqual(0);
    from = at + part.length;
  }
  expect(plain).not.toMatch(/<\/?\w|<!--/);
});

it("the reminder has the same text, another subject", async () => {
  await make(env, TWO);
  await send(env, "2027-01-20");
  await send(env, DAY.before);
  const [one, two] = await mailsOfA(env);
  expect(one?.subject).toBe(subject(2, "due in 12 days"));
  expect(two?.subject).toBe(subject(2, WHEN.before, true));
  expect(bodyOfMail(two?.bodyHtml ?? "")).toBe(bodyOfMail(one?.bodyHtml ?? ""));
});

it("two reasons: steps are numbered lists, and the names of each block are bold", async () => {
  await make(env, TWO);
  const { bodyHtml } = await first(DAY.before);
  expect(bodyHtml.match(/<ol\b/g)).toHaveLength(2);
  expect(bodyHtml.match(/<li\b/g)).toHaveLength(5 + 4);
  for (const name of [DANA, LEE])
    expect(bodyHtml).toMatch(new RegExp(`<(strong|b|h\\d)\\b[^>]*>${name}</\\1>`));
});

it("the link opens Tax filings and names nobody", async () => {
  const people = await make(env, TWO);
  const { bodyHtml } = await first(DAY.before);
  const links = hrefs(bodyHtml);
  expect(links.length).toBeGreaterThan(0);
  for (const href of links) {
    expect(href.startsWith(`${env.t.config.baseUrl}/admin/filings`), href).toBe(true);
    expect(href).not.toMatch(/employee|name|reason/i);
  }
  expect(Object.keys(people)).toHaveLength(2);
});

it("every admin gets the same email, a banned one none", async () => {
  await make(env, TWO);
  await clearMail(env);
  await send(env, DAY.before);
  const mails = await notSentMail(env);
  expect(mails.map((m) => m.userId).sort()).toEqual([env.admins.a, env.admins.b].sort());
  expect(new Set(mails.map((m) => m.subject + m.bodyHtml)).size).toBe(1);
});
