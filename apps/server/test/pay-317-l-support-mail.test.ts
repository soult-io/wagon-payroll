/**
 * PAY-317, contract section 14, D9 (b) — the email about W-2s that were not
 * sent, when an employee whose W-2 can be printed as it was filed becomes one
 * for support only, and back: one new email at once, and never a second one for
 * the same state in the same stage. For support only are the employee whom the
 * latest record of the filing no longer has (R4) and the one who got a
 * different W-2 after the filing (R5).
 * Independent test author; amounts, days and sources in pay-317-harness.ts, the
 * stages in pay-316-pr2-harness.ts. The implementer may not edit this file.
 * Synthetic data only.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { recompute } from "./pay-236-harness.js";
import {
  addRuns,
  electronic,
  fileIt,
  goTo,
  JUNE,
  MARCH,
  type Person,
  voidPay,
} from "./pay-316-harness.js";
import { emailParts, type Phase, subject, type Who } from "./pay-316-pr2-copy.js";
import { bodyOfMail, EVENT, mailsOfA, send } from "./pay-316-pr2-harness.js";
import { ann, boot317, type Env317, offered, reset317 } from "./pay-317-harness.js";
import { T210 } from "./pay-303-a-copy.js";
import { insertGiven } from "./pay-317-i-harness.js";

let env: Env317;
beforeAll(async () => {
  env = await boot317();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset317(env));

type AsFiled = NonNullable<Who["asFiled"]>;
const LEFT_OUT = "w2_revisions_differ";
const GOT_ANOTHER = "w2_changed_after_filing";

interface Cast {
  p: Person;
  id: number;
}
/** Ann is filed with 5,123.47; JUNE is added on the 14th, so her W-2 can be printed as filed. */
async function cast(): Promise<Cast> {
  const p = await ann(env);
  await electronic(env, "Bob Matches");
  const id = await fileIt(env);
  await goTo(env, 14);
  await addRuns(env, p, [JUNE]);
  return { p, id };
}
/** The latest record has her no longer, and she is paid again. */
async function leave({ p, id }: Cast): Promise<void> {
  await voidPay(env, p);
  await recompute(env as never, id);
  await addRuns(env, p, [MARCH]);
  expect(await offered(env, p)).toMatchObject({ canPrint: false, reason: LEFT_OUT });
}
/** The latest record has her again, with 5,123.47; then JUNE is added. */
async function comeBack({ p, id }: Cast): Promise<void> {
  await recompute(env as never, id);
  await addRuns(env, p, [JUNE]);
  expect(await offered(env, p)).toMatchObject({ canPrint: true, revision: 3 });
}
/** She downloaded today's 6,123.47 after the filing. */
async function getAnother({ p }: Cast): Promise<void> {
  await insertGiven(env, p, {
    runs: [MARCH, JUNE],
    method: "employee_download",
    on: "2027-01-14",
  });
  expect(await offered(env, p)).toMatchObject({ canPrint: false, reason: GOT_ANOTHER });
}

interface Got {
  subject: string;
  body: string;
}
/** The emails that admin A gets on `day`. */
async function on(day: string): Promise<Got[]> {
  const before = (await mailsOfA(env)).length;
  await send(env, day);
  return (await mailsOfA(env))
    .slice(before)
    .map((m) => ({ subject: m.subject, body: bodyOfMail(m.bodyHtml) }));
}
const bodyFor = (asFiled: AsFiled, phase: Phase): string =>
  emailParts({ people: [{ name: "Ann Online", reason: "differs", asFiled }] }, phase).join(" ");
const mail = (asFiled: AsFiled, phase: Phase, when: string, reminder = false): Got => ({
  // PAY-303: she is alone in it, and for support.
  subject: T210(1, when, reminder),
  body: bodyFor(asFiled, phase),
});
const bodies = async (day: string): Promise<string[]> => (await on(day)).map((m) => m.body);
const dayAfter = (day: string, n = 1) =>
  new Date(Date.parse(day) + n * 86_400_000).toISOString().slice(0, 10);

/** The day of the first email, and the words for the day after it. */
const STAGES: [string, string, Phase, string][] = [
  ["first", "2027-01-16", "before", "due in 15 days"],
  ["7", "2027-01-25", "before", "due in 6 days"],
  ["late", "2027-02-02", "late", "2 days late"],
];

describe.each(STAGES)("L. in the stage %s", (_s, day, phase, when) => {
  it("mailed as printable, then left out of the record, then back in it: one email each time", async () => {
    const c = await cast();
    expect(await bodies(day)).toEqual([bodyFor("print", phase)]);
    await leave(c);
    expect(await on(dayAfter(day))).toEqual([mail(LEFT_OUT, phase, when)]);
    expect(await on(dayAfter(day)), "again on the same day").toEqual([]);
    expect(await on(dayAfter(day, 2))).toEqual([]);
    await comeBack(c);
    expect(await bodies(dayAfter(day, 3))).toEqual([bodyFor("print", phase)]);
    expect(await on(dayAfter(day, 4))).toEqual([]);
  });

  it("mailed as printable, then she got another W-2: one email with the reason", async () => {
    const c = await cast();
    expect(await on(day)).toHaveLength(1);
    await getAnother(c);
    expect(await on(dayAfter(day))).toEqual([mail(GOT_ANOTHER, phase, when)]);
    expect(await on(dayAfter(day, 2))).toEqual([]);
  });
});

describe("L. the next stage, and the other employees", () => {
  it("left out in the first stage: a reminder in the last week, with the same reason", async () => {
    const c = await cast();
    await on("2027-01-16");
    await leave(c);
    expect(await on("2027-01-17")).toHaveLength(1);
    expect(await on("2027-01-25")).toEqual([mail(LEFT_OUT, "before", "due in 7 days", true)]);
    expect(await on("2027-01-26")).toEqual([]);
  });

  it("left out more than 30 days after the due date: one email", async () => {
    const c = await cast();
    await on("2027-02-02");
    await leave(c);
    expect(await on("2027-03-04")).toEqual([mail(LEFT_OUT, "late", "31 days late")]);
    expect(await on("2027-03-05")).toEqual([]);
  });

  it("two were mailed and one is left out: the new email is about her alone", async () => {
    const lee = await ann(env, [MARCH], "Lee Park");
    const c = await cast();
    await addRuns(env, lee, [JUNE]);
    expect((await on("2027-01-16")).map((m) => m.subject)).toEqual([subject(2, "due in 16 days")]);
    // Lee is as filed while the record is stored again, and differs after it.
    await voidPay(env, lee, JUNE);
    await leave(c);
    await addRuns(env, lee, [JUNE]);
    expect(await on("2027-01-17")).toEqual([mail(LEFT_OUT, "before", "due in 15 days")]);
    expect(await on("2027-01-18")).toEqual([]);
  });
});

/** Emails whose last line has the stage, and each employee with the reason alone. */
describe("L. an email that says only the reason in its last line", () => {
  async function withReasonOnly(p: Person, stage: string): Promise<void> {
    const end = `<!-- w2-not-sent:2026:${stage}:${p.employeeId}-differs -->`;
    const { rows } = await env.t.pglite.query<{ body: string }>(
      `UPDATE email_outbox SET body_html = regexp_replace(body_html, '<!-- [^<>]* -->$', $1)
        WHERE event_type = $2 RETURNING body_html AS body`,
      [end, EVENT],
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const { body } of rows) expect(body.endsWith(end)).toBe(true);
  }
  const STATES: [string, (c: Cast) => Promise<void>, AsFiled][] = [
    ["it can be printed", async () => undefined, "print"],
    ["she is left out", leave, LEFT_OUT],
    ["she got another W-2", getAnother, GOT_ANOTHER],
  ];
  const KEPT = STATES.flatMap(([state, make, asFiled]) =>
    STAGES.map(([stage, day, phase]) => [state, stage, make, asFiled, day, phase] as const),
  );
  it.each(KEPT)(
    "%s, stage %s, and nothing changed: no second email",
    async (_n, stage, make, asFiled, day, phase) => {
      const c = await cast();
      await make(c);
      expect(await bodies(day)).toEqual([bodyFor(asFiled, phase)]);
      await withReasonOnly(c.p, stage);
      expect(await on(day)).toEqual([]);
      expect(await on(dayAfter(day))).toEqual([]);
    },
  );

  it.each(STATES.slice(1))(
    "it could be printed, and now %s: one email",
    async (_n, change, asFiled) => {
      const c = await cast();
      await on("2027-01-16");
      await withReasonOnly(c.p, "first");
      await change(c);
      expect(await on("2027-01-17")).toEqual([mail(asFiled, "before", "due in 15 days")]);
      expect(await on("2027-01-18")).toEqual([]);
    },
  );
});
