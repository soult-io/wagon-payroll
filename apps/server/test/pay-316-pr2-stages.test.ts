/**
 * PAY-316 PR 2 — when the email about W-2s that were not sent goes out, and for
 * whom (contract C1 to C6; tests 3 and 7). payroll-calc-auditor, fail-first on
 * cd998872; helpers and the stages worked out by hand in pay-316-pr2-harness.ts.
 * The implementer may not edit this file. Synthetic data only. "guard:" = green
 * before the change too.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { emailOutbox, notificationSettings } from "@payroll/db";
import * as notifications from "@payroll/notifications";
import { drainOutbox } from "../src/notify/outbox.js";
import { annualTick } from "../src/payroll/scheduler.js";
import {
  blockedEmployee,
  type Env222,
  furnish,
  holdMail,
  run,
  setBanned,
  setPii,
  UNREADABLE,
} from "./pay-222-harness.js";
import { consoleOf } from "./pay-222-p2-pr1-harness.js";
import { caRun, noLogin, typeNumber, yearMismatch } from "./pay-222-p2-pr2-harness.js";
import { setClock } from "./pay-299b-harness.js";
import {
  clearMail,
  got,
  mailFails,
  mailWorks,
  notifiedYear,
  oneNotice,
} from "./pay-295-harness.js";
import {
  addRuns,
  electronic,
  fileIt,
  goTo,
  JUNE,
  loseFiledRows,
  MARCH,
  onPaper,
  type Person,
  reset316,
  voidPay,
  withdraw,
} from "./pay-316-harness.js";
import { DANA, LEE, subject, who } from "./pay-316-pr2-copy.js";
import {
  bodyOfMail,
  bootAdmins,
  EVENT,
  mailsOfA,
  make,
  markerOf,
  notSentMail,
  send,
} from "./pay-316-pr2-harness.js";
import { st } from "./w2-state-oracle.js";

let env: Env222;
beforeAll(async () => {
  env = await bootAdmins();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset316(env));

/** Dana, whose W-2 differs since January 14. */
const dana = async (): Promise<Person> =>
  (await make(env, { people: who("differs", DANA) }))[DANA] as Person;
/** A second one later on: in the filing, matches until her June run is added. */
async function danaAndLee(): Promise<{ dana: Person; lee: Person }> {
  const [d, l] = [await electronic(env, DANA), await electronic(env, LEE)];
  await fileIt(env);
  await goTo(env, 14);
  await addRuns(env, d, [JUNE]);
  return { dana: d, lee: l };
}
/** The subjects of the emails written on `day`; the company's name is left out. */
async function on(day: string): Promise<string[]> {
  const before = (await mailsOfA(env)).length;
  await send(env, day);
  return (await mailsOfA(env)).slice(before).map((m) => m.subject);
}
const last = async () => {
  const mail = (await mailsOfA(env)).at(-1);
  if (!mail) throw new Error("no email");
  return mail;
};
/** Who the last email names in its first sentence. */
const namedLast = async () =>
  /^Please give (.+?) their 2026/.exec(bodyOfMail((await last()).bodyHtml))?.[1];
const setStatus = (status: string, userId?: string) =>
  env.t.pglite.query(
    "UPDATE email_outbox SET status = $1 WHERE event_type = $2 AND user_id::text = coalesce($3, user_id::text)",
    [status, EVENT, userId ?? null],
  );
const dayAfter = (day: string) => new Date(Date.parse(day) + 86_400_000).toISOString().slice(0, 10);

describe("the stages of one employee", () => {
  it("a run on every day from January 15 to March 10: five emails, each once", async () => {
    await dana();
    const log: [string, string][] = [];
    for (let day = "2027-01-15"; day <= "2027-03-10"; day = dayAfter(day))
      for (const s of await on(day)) log.push([day, s]);
    expect(log).toEqual([
      ["2027-01-15", subject(1, "due in 17 days")],
      ["2027-01-25", subject(1, "due in 7 days", true)],
      ["2027-01-31", subject(1, "due tomorrow", true)],
      ["2027-02-01", subject(1, "due today", true)],
      ["2027-02-02", subject(1, "1 day late", true)],
    ]);
  });

  it.each([
    ["2027-01-24", "first", "due in 8 days"],
    ["2027-01-25", "7", "due in 7 days"],
    ["2027-01-30", "7", "due in 2 days"],
    ["2027-01-31", "1", "due tomorrow"],
    ["2027-02-01", "0", "due today"],
    ["2027-02-02", "late", "1 day late"],
    ["2027-03-03", "late", "30 days late"],
    ["2027-03-04", "late", "31 days late"],
    ["2027-10-16", "late", "257 days late"],
  ])(
    "named for the first time on %s: stage %s, no reminder, and once",
    async (day, stage, when) => {
      const { employeeId } = await dana();
      expect(await on(day)).toEqual([subject(1, when)]);
      const marker = markerOf(await last());
      expect(marker).toMatch(new RegExp(`\\b2026\\b.*\\b${stage}\\b`));
      expect(marker).toContain(`${employeeId}-differs`);
      expect(await on(day), "a second run on the same day").toEqual([]);
      expect(await on(dayAfter(day)).then((s) => s.length)).toBe(
        ["2027-01-24", "2027-01-30", "2027-01-31", "2027-02-01"].includes(day) ? 1 : 0,
      );
    },
  );

  it("missed runs are caught up inside their stage", async () => {
    await dana();
    expect(await on("2027-01-20")).toHaveLength(1);
    expect(await on("2027-01-28")).toEqual([subject(1, "due in 4 days", true)]);
    expect(await on("2027-01-30")).toEqual([]);
    // Not on the last day before, nor on the due date.
    expect(await on("2027-02-10")).toEqual([subject(1, "9 days late", true)]);
    expect(await on("2027-02-11")).toEqual([]);
  });

  it("more than 30 days late: nothing for somebody who was mailed in an earlier stage", async () => {
    await dana();
    expect(await on("2027-01-20")).toHaveLength(1);
    expect(await on("2027-03-04")).toEqual([]);
    expect(await on("2027-10-16")).toEqual([]);
  });

  it("two runs at the same time: one email for each admin", async () => {
    await dana();
    await Promise.all([send(env, "2027-01-20"), send(env, "2027-01-20")]);
    expect(await notSentMail(env)).toHaveLength(2);
  });

  it("the number it returns is the number of emails written", async () => {
    await dana();
    expect(await send(env, "2027-01-20")).toEqual({ sent: 2 });
    expect(await send(env, "2027-01-20")).toEqual({ sent: 0 });
  });
});

describe("who is in an email", () => {
  it("a new name inside a stage: an email for them alone; both in the next stage", async () => {
    const { lee } = await danaAndLee();
    expect(await on("2027-01-20")).toEqual([subject(1, "due in 12 days")]);
    await addRuns(env, lee, [JUNE]);
    expect(await on("2027-01-22")).toEqual([subject(1, "due in 10 days")]);
    expect(await namedLast()).toBe(LEE);
    expect(await on("2027-01-23")).toEqual([]);
    expect(await on("2027-01-25")).toEqual([subject(2, "due in 7 days", true)]);
    expect(await namedLast()).toBe(`${DANA} and ${LEE}`);
  });

  it("one mailed before and one new in the same email: not a reminder", async () => {
    const { lee } = await danaAndLee();
    await on("2027-01-20");
    await addRuns(env, lee, [JUNE]);
    expect(await on("2027-01-25")).toEqual([subject(2, "due in 7 days")]);
    const { employeeId } = lee;
    expect(markerOf(await last())).toContain(`${employeeId}-differs`);
  });

  it("more than 30 days late: only the one who was never mailed", async () => {
    const { lee } = await danaAndLee();
    await on("2027-02-02");
    await addRuns(env, lee, [JUNE]);
    expect(await on("2027-03-04")).toEqual([subject(1, "31 days late")]);
    expect(await namedLast()).toBe(LEE);
  });

  it.each([
    ["inside a stage", "2027-01-22", "due in 10 days"],
    ["more than 30 days late", "2027-03-04", "31 days late"],
  ])(
    "another reason, %s: mailed again, once, and it is no reminder (W1)",
    async (_n, day, when) => {
      const lee = (await make(env, { people: who("not_in_filing", LEE), safe: true }))[
        LEE
      ] as Person;
      await on("2027-01-20");
      expect(markerOf(await last())).toContain(`${lee.employeeId}-not_in_filing`);
      await loseFiledRows(env); // nobody can tell any more: "differs"
      expect(await on(day)).toEqual([subject(1, when)]);
      expect(markerOf(await last())).toContain(`${lee.employeeId}-differs`);
      expect(await namedLast()).toBe(LEE);
      expect(await on(dayAfter(day))).toEqual([]);
    },
  );

  it("W1: another reason, then the next stage: a reminder", async () => {
    await make(env, { people: who("not_in_filing", LEE), safe: true });
    await on("2027-01-20");
    await loseFiledRows(env);
    expect(await on("2027-01-22")).toHaveLength(1);
    expect(await on("2027-01-25")).toEqual([subject(1, "due in 7 days", true)]);
  });

  it("W1: one with the reason of before, one with another: not a reminder", async () => {
    await make(env, { people: [...who("differs", DANA), ...who("not_in_filing", LEE)] });
    await on("2027-01-20");
    await loseFiledRows(env); // Dana's reason stays "differs", Lee's becomes it
    expect(await on("2027-01-25")).toEqual([subject(2, "due in 7 days")]);
    expect(await on("2027-01-31")).toEqual([subject(2, "due tomorrow", true)]);
  });

  it("repaired, then broken again in the same stage: no second email until the next stage", async () => {
    const p = await dana();
    await on("2027-01-20");
    await voidPay(env, p, JUNE);
    expect(await on("2027-01-21")).toEqual([]);
    await addRuns(env, p, [JUNE]);
    expect(await on("2027-01-22")).toEqual([]);
    expect(await on("2027-01-25")).toEqual([subject(1, "due in 7 days", true)]);
  });

  it("given on paper in between: no more emails", async () => {
    const p = await dana();
    await on("2027-01-20");
    await furnish(env, p.employeeId, "paper_handed");
    expect(await on("2027-01-25")).toEqual([]);
    expect(await on("2027-02-02")).toEqual([]);
  });

  it("G5: consent withdrawn, or the job has ended: no longer named", async () => {
    const { dana: d, lee } = await danaAndLee();
    await addRuns(env, lee, [JUNE]);
    expect(await on("2027-01-20")).toEqual([subject(2, "due in 12 days")]);
    await withdraw(env, d);
    expect(await on("2027-01-25")).toEqual([subject(1, "due in 7 days", true)]);
    expect(await namedLast()).toBe(LEE);
    await env.t.pglite.query(
      "UPDATE employees SET status = 'terminated', termination_date = '2027-01-26' WHERE id = $1",
      [lee.employeeId],
    );
    expect(await on("2027-01-31")).toEqual([]);
  });

  it("nobody: every W-2 matches, on paper, on hold, or the whole year on hold", async () => {
    await typeNumber(env);
    await noLogin(env, "Cal Paper", [caRun()]);
    const [ann, pat] = [await electronic(env, "Ann Online"), await onPaper(env, "Pat Paper")];
    await fileIt(env);
    await goTo(env, 14);
    expect(await on("2027-01-20")).toEqual([]);
    await addRuns(env, pat, [JUNE]);
    expect(await on("2027-01-20")).toEqual([]);
    await addRuns(env, ann, [JUNE]);
    await setPii(env, ann.employeeId, { taxId: UNREADABLE });
    expect(await on("2027-01-20")).toEqual([]);
    await yearMismatch(env);
    expect(await on("2027-01-20")).toEqual([]);
  });

  it("nobody: the year is not filed", async () => {
    const ann = await electronic(env, "Ann Online");
    await addRuns(env, ann, [JUNE]);
    expect(await on("2027-01-20")).toEqual([]);
  });

  it("nobody: 2025, filed, and a W-2 differs", async () => {
    const old = (month: string) => run(month, st("TX", "none"), 0);
    const ann = await electronic(env, "Ann Online", [old("2025-03")]);
    await fileIt(env, 12, 2025);
    await addRuns(env, ann, [old("2025-06")]);
    expect(await on("2026-02-02")).toEqual([]);
  });
});

describe("a failed send doesn't use up its stage", () => {
  it("every email failed: sent again in the same stage, and it is still the first", async () => {
    await dana();
    await on("2027-01-20");
    await setStatus("failed");
    expect(await on("2027-01-21")).toEqual([subject(1, "due in 11 days")]);
    expect(await notSentMail(env)).toHaveLength(4);
    expect(await on("2027-01-22")).toEqual([]);
  });

  it("one of two failed: it counts", async () => {
    await dana();
    await on("2027-01-20");
    await setStatus("failed", env.admins.a);
    expect(await on("2027-01-21")).toEqual([]);
    expect(await on("2027-01-25")).toEqual([subject(1, "due in 7 days", true)]);
  });

  it("no admin can get it: nothing is used up", async () => {
    await dana();
    await setBanned(env, env.admins.a, true);
    await setBanned(env, env.admins.b, true);
    expect(await send(env, "2027-01-20")).toEqual({ sent: 0 });
    expect(await notSentMail(env)).toEqual([]);
    await setBanned(env, env.admins.a, false);
    expect(await on("2027-01-21")).toEqual([subject(1, "due in 11 days")]);
    expect(await notSentMail(env)).toHaveLength(1);
  });

  it("the emails can't be queued: none is lost, the rest of the daily run goes on", async () => {
    await dana();
    await notifiedYear(env);
    await blockedEmployee(env, "Hal Held");
    await clearMail(env);
    await mailFails(env, env.admins.a, EVENT);
    await goTo(env, "2027-01-20");
    const lines = await consoleOf(() => annualTick(env.deps, { today: "2027-01-20" }));
    await mailWorks(env);
    expect(await notSentMail(env)).toEqual([]);
    expect(await holdMail(env)).toHaveLength(2);
    expect(lines.filter((l) => /fail/i.test(l))).toHaveLength(1);
    expect(lines.join("\n")).not.toContain(DANA);
    expect(await on("2027-01-21")).toEqual([subject(1, "due in 11 days")]);
  });
});

describe("other emails", () => {
  /** An outbox row of admin A that ends with `end`. */
  const old = (eventType: string, end: string) =>
    env.t.db.insert(emailOutbox).values({
      userId: env.admins.a,
      eventType,
      subject: "synthetic",
      bodyHtml: `<p>synthetic</p>${end}`,
      status: "sent",
    });

  it("a hold warning, as v1.43.2 wrote it or with the same marker, blocks nothing", async () => {
    await dana();
    await on("2027-01-20");
    const marker = markerOf(await last());
    await clearMail(env);
    await old("w2_hold_warning", "<!-- w2-hold:2026:start -->");
    await old("w2_hold_warning", marker);
    expect(await on("2027-01-21")).toEqual([subject(1, "due in 11 days")]);
  });

  it("a marker counts only at the end", async () => {
    await dana();
    await on("2027-01-20");
    const marker = markerOf(await last());
    await clearMail(env);
    await old(EVENT, `${marker}<p>more</p>`);
    expect(await on("2027-01-21")).toEqual([subject(1, "due in 11 days")]);
  });

  it("the new email doesn't use up a hold warning, and nobody on hold is in it", async () => {
    await dana();
    await notifiedYear(env);
    await blockedEmployee(env, "Hal Held");
    await clearMail(env);
    await goTo(env, "2027-01-20");
    await annualTick(env.deps, { today: "2027-01-20" });
    expect(await holdMail(env)).toHaveLength(2);
    expect(await namedLast()).toBe(DANA);
  });
});

describe("the daily run", () => {
  it("sends it for the day it is given, not for the clock's", async () => {
    await dana();
    await notifiedYear(env);
    await clearMail(env);
    await goTo(env, "2027-01-20");
    await annualTick(env.deps, { today: "2027-01-25" });
    expect((await mailsOfA(env)).map((m) => m.subject)).toEqual([subject(1, "due in 7 days")]);
  });

  it("without a day: today in the company's time zone", async () => {
    await dana();
    await notifiedYear(env);
    await clearMail(env);
    // Half past midnight on February 1 in Madrid.
    await setClock(env, "2027-01-31T23:30:00Z");
    await annualTick(env.deps);
    expect((await mailsOfA(env)).map((m) => m.subject)).toEqual([subject(1, "due today")]);
  });

  it("after the year's notices: who matches gets theirs, who doesn't is named", async () => {
    const { lee } = await danaAndLee();
    await clearMail(env);
    await goTo(env, "2027-01-20");
    await annualTick(env.deps, { today: "2027-01-20" });
    expect(await got(env, lee)).toEqual(oneNotice());
    expect(await namedLast()).toBe(DANA);
  });

  it("a year notice that can't be queued doesn't stop it", async () => {
    const { lee } = await danaAndLee();
    await clearMail(env);
    await mailFails(env, lee.userId, "w2_available");
    await goTo(env, "2027-01-20");
    await consoleOf(() => annualTick(env.deps, { today: "2027-01-20" }));
    await mailWorks(env);
    expect(await namedLast()).toBe(DANA);
  });
});

describe("the event", () => {
  it("is always on: not a setting, and sent although a stored setting says no", async () => {
    const { EVENT_TYPE, WORKFLOW_EVENTS } = notifications as unknown as {
      EVENT_TYPE: Record<string, string>;
      WORKFLOW_EVENTS: readonly string[];
    };
    expect(EVENT_TYPE.w2NotSent).toBe(EVENT);
    expect(WORKFLOW_EVENTS).not.toContain(EVENT);
    await dana();
    await send(env, "2027-01-20");
    await env.t.db
      .insert(notificationSettings)
      .values({ userId: env.admins.a, eventType: EVENT, enabled: false });
    await drainOutbox({ ...env.deps, resolveRecipientEmail: async () => "admin@example.com" });
    const rows = await env.t.db.select().from(emailOutbox).where(eq(emailOutbox.eventType, EVENT));
    expect(rows.map((r) => r.status)).toEqual(["sent", "sent"]);
  });
});

it("guard: MARCH is in the filing and JUNE is not (the setup of this file)", async () => {
  const p = await electronic(env, "Ann Online", [MARCH]);
  await fileIt(env);
  const { rows } = await env.t.pglite.query(
    "SELECT 1 FROM w2_filed_figures WHERE employee_id = $1",
    [p.employeeId],
  );
  expect(rows).toHaveLength(1);
});
