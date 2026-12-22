/**
 * PAY-222 part 2, PR 2 + PR 3 — C6 as amended: the admins' hold warning
 * offers the release, and keeps saying that a released number is missing.
 * payroll-calc-auditor, fail-first on 22d3f2b. Contract and sources:
 * pay-222-p2-pr2-harness.ts. Synthetic data only.
 *
 * Copy drafts: pay-222-part2-pr2-copy-final.md, -federal.md, -addendum.md (2026-12-22).
 * The copy is not final: every phrase this file relies on is in PHRASE, and
 * each is a fact the text must state, not a sentence. Change a pattern here
 * only with the approved copy.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  cleanRun,
  type Env222,
  hold,
  holdMail,
  run,
  setPii,
  UNREADABLE,
  visible,
  webIssues,
} from "./pay-222-harness.js";
import { notices } from "./pay-222-p2-pr1-harness.js";
import {
  bootPr2,
  caRun,
  filingRow,
  held,
  holdFor,
  markFiled,
  NC,
  noLogin,
  online,
  paper,
  REASONS,
  release,
  removeNumber,
  resetPr2,
  sha256,
  typeNumber,
  yearMismatch,
} from "./pay-222-p2-pr2-harness.js";

const PHRASE = {
  /** The offer: a W-2 can be sent without the {state} number. */
  offer: (state: string) =>
    new RegExp(`\\bsend\\b[^.]*without the ${state} (account )?number`, "i"),
  /** The number of a released state is still missing. */
  missing: (state: string) =>
    new RegExp(
      `${state} (state )?account number[^.]*(missing|blank)|without (your|the) ${state} (state )?(account )?number`,
      "i",
    ),
  /** A released employee has no W-2 on record. */
  noRecord: /no record/i,
  /** Where to add it. */
  where: "Config → Company → State tax account numbers",
  /** Ask the state whether it wants a corrected W-2. */
  ask: (state: string) => new RegExp(`ask ${state} whether[^.]*corrected`, "i"),
  /** C6 as amended: nothing says that the SSA filing is blocked. */
  ssaBlocked:
    /(\bSSA\b|Social Security Administration|\bCopy A\b)[^.]*(blocked|on hold|can't be (filed|sent)|stays? (blocked|held))/i,
};

let env: Env222;
beforeAll(async () => {
  env = await bootPr2();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => resetPr2(env));

/** Every warning mail sent by one run for `today`: visible subject and text. */
async function warn(
  today = "2027-01-20",
): Promise<{ subject: string; text: string; html: string }[]> {
  const before = (await holdMail(env)).length;
  await (await hold()).sendW2HoldWarnings(env.deps, { today });
  return (await holdMail(env)).slice(before).map((m) => ({
    subject: m.subject,
    text: visible(m.bodyHtml),
    html: m.bodyHtml,
  }));
}

async function onlyMail(today?: string) {
  const all = await warn(today);
  const [mail] = all;
  if (!mail || all.length !== 1) throw new Error(`expected one warning mail, got ${all.length}`);
  return mail;
}

describe("the release offer", () => {
  it.each(REASONS)(
    "%s is the only block -> the mail offers to send without the California number",
    async (reason) => {
      await noLogin(env, "Cal Held", [caRun()]);
      await holdFor(env, reason);
      const { text } = await onlyMail();
      expect(text).toContain("Cal Held");
      expect(text).toMatch(PHRASE.offer("California"));
      expect(text).not.toMatch(PHRASE.ssaBlocked);
    },
  );

  it("two states without a number -> an offer for each", async () => {
    await noLogin(env, "Two Held", [caRun(), run("2026-05", NC)]);
    const { text } = await onlyMail();
    expect(text).toMatch(PHRASE.offer("California"));
    expect(text).toMatch(PHRASE.offer("North Carolina"));
  });

  it("the W-2 has another block too -> no offer", async () => {
    const a = await noLogin(env, "Cal Held", [caRun()]);
    await setPii(env, a, { taxId: UNREADABLE });
    const { text } = await onlyMail();
    expect(text).toContain("Cal Held");
    expect(text).not.toMatch(PHRASE.offer("California"));
  });

  it("guard: held for the SSN only -> no offer", async () => {
    const a = await noLogin(env, "Tex Held", [cleanRun()]);
    await setPii(env, a, { taxId: UNREADABLE });
    expect((await onlyMail()).text).not.toMatch(/without the \w+ (account )?number/i);
  });

  it("C1: a year-level reason stands -> no offer (the release would be refused)", async () => {
    await noLogin(env, "Cal Held", [caRun()]);
    await yearMismatch(env);
    expect((await onlyMail()).text).not.toMatch(PHRASE.offer("California"));
  });
});

describe("the number is still missing after a release", () => {
  it("nobody is owed a W-2 -> the mail still goes out, names the employee, the state, where to add it and to ask the state", async () => {
    const a = await online(env, "Cal Online", [caRun()]);
    await release(env); // the notice step furnishes it online: nobody is owed
    expect((await held(env, a.employeeId))[0]).toBe(false);
    const { subject, text } = await onlyMail();
    expect(text).toContain("Cal Online");
    expect(text).toMatch(PHRASE.missing("California"));
    expect(text).toContain(PHRASE.where);
    expect(text).toMatch(PHRASE.ask("California"));
    expect(text).not.toMatch(PHRASE.ssaBlocked);
    expect(text).not.toMatch(PHRASE.offer("California"));
    // Nothing is on hold and nobody waits: the mail must not say so.
    expect(`${subject} ${text}`).not.toMatch(/\b0 (W-2s|employees)\b|(is|are) on hold/i);
  });

  it("one mail per admin per stage; the next stage sends again", async () => {
    await online(env, "Cal Online", [caRun()]);
    await release(env);
    expect([
      (await warn("2027-01-20")).length,
      (await warn("2027-01-21")).length,
      (await warn("2027-01-25")).length,
    ]).toEqual([1, 0, 1]);
  });

  it("another W-2 is still held -> one mail with both: the held one and the released number", async () => {
    await online(env, "Cal Online", [caRun()]);
    await release(env);
    await noLogin(env, "Nora Held", [run("2026-05", NC)]);
    const { text } = await onlyMail();
    expect(text).toContain("Nora Held");
    expect(text).toMatch(PHRASE.offer("North Carolina"));
    expect(text).toContain("Cal Online");
    expect(text).toMatch(PHRASE.missing("California"));
  });

  it("a released paper employee who still waits for the W-2 -> the number is reported missing, the W-2 not as on hold", async () => {
    await paper(env, "Pat Paper", [caRun()]);
    await release(env);
    const { subject, text } = await onlyMail();
    expect(text).toContain("Pat Paper");
    expect(text).toMatch(PHRASE.missing("California"));
    expect(`${subject} ${text}`).not.toMatch(/\b0 W-2s\b|(is|are) on hold/i);
  });

  it("only W-2s given out with the number are in the state -> no number reminder (their copies are not blank)", async () => {
    await typeNumber(env);
    await online(env, "Holly Holder", [caRun()]);
    await notices(env.deps);
    await removeNumber(env);
    await release(env);
    expect(await warn()).toEqual([]);
  });

  it("15. a reminder for the number alone does not use up the stage: a new hold the next day is still reported", async () => {
    await online(env, "Cal Online", [caRun()]);
    await release(env);
    expect((await warn("2027-01-18")).length).toBe(1);
    await noLogin(env, "Nora Held", [run("2026-05", NC)]);
    const { text } = await onlyMail("2027-01-19");
    expect(text).toContain("Nora Held");
    expect(await warn("2027-01-20")).toEqual([]);
  });

  it("amendment 1. 'no record that they have their W-2' names the released employee who is owed one, not one still held for another reason", async () => {
    await noLogin(env, "Olga Owed", [caRun()]);
    const s = await noLogin(env, "Sam Stillheld", [caRun("2026-04")]);
    await setPii(env, s, { taxId: UNREADABLE });
    expect(await release(env)).toEqual({ released: 1, stillHeld: 1 });
    const { text } = await onlyMail();
    const sentences = text.split(/(?<=\.)\s/).filter((t) => PHRASE.noRecord.test(t));
    expect(sentences.length).toBeGreaterThan(0);
    expect(sentences.join(" ")).toContain("Olga Owed");
    expect(sentences.join(" ")).not.toContain("Sam Stillheld");
    expect(text).toContain("Sam Stillheld"); // in the held list
  });

  it("the number is typed -> no more warning", async () => {
    await online(env, "Cal Online", [caRun()]);
    await release(env);
    expect((await warn("2027-01-20")).length).toBe(1);
    await typeNumber(env);
    expect(await warn("2027-01-25")).toEqual([]);
  });

  it("a number that is too long is typed over the release and nobody is owed -> reported", async () => {
    await online(env, "Cal Online", [caRun()]);
    await release(env);
    await holdFor(env, "state_id_too_long");
    const { text } = await onlyMail();
    expect(text).toContain("Cal Online");
    expect(text).toContain("California");
  });

  it("(e) due date 2027-02-01: sent on that day and through 2027-03-03, not on 2027-03-04", async () => {
    await online(env, "Cal Online", [caRun()]);
    await release(env);
    expect([
      (await warn("2027-02-01")).length,
      (await warn("2027-03-03")).length,
      (await warn("2027-03-04")).length,
    ]).toEqual([1, 1, 0]);
  });

  it("the W-2/W-3 is marked filed -> a Form W-2c, not 'add it' (the app refuses a number for a filed year)", async () => {
    await online(env, "Cal Online", [caRun()]);
    await release(env);
    expect((await markFiled(env, await filingRow(env))).statusCode).toBe(200);
    const { text } = await onlyMail();
    expect(text).toMatch(PHRASE.missing("California"));
    expect(text).toContain("W-2c");
    expect(text).not.toContain(PHRASE.where);
    expect(text).not.toMatch(PHRASE.ssaBlocked);
  });

  it("no digest, number or amount in the mail", async () => {
    await online(env, "Cal Online", [caRun()]);
    const stored = await holdFor(env, "state_id_too_long");
    await release(env);
    const { html } = await onlyMail();
    expect(html).not.toMatch(/[0-9a-f]{64}|\d+\.\d{2}/i);
    expect(html).not.toContain(sha256(stored as string));
    expect(html).not.toContain("1234567890");
  });

  it("guard: nothing held and nothing released -> no mail", async () => {
    await noLogin(env, "Tex Clean", [cleanRun()]);
    expect(await warn()).toEqual([]);
  });
});

describe("the filing page's sentence for state_id_released", () => {
  it("names the employee and the state, says the number is blank or missing, and does not say on hold", async () => {
    const text = (await webIssues()).w2IssueText(
      { code: "state_id_released", severity: "warn", state: "CA" },
      { legalName: "Cal Released", year: 2026 },
    );
    expect(text).toContain("Cal Released");
    expect(text).toContain("California");
    expect(text).toMatch(/without|blank|missing/i);
    expect(text).not.toMatch(/\b(is|are) on hold/i);
  });
});
