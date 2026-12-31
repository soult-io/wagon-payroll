/**
 * PAY-317 M1 — the emails to the owner: the one about W-2s that weren't sent
 * says how to print them as filed, or why that isn't possible, and the hold
 * warning names the new print (pay-317-m1-ux.md, 2.8 and 5: T82 to T87, T91 to
 * T93, T101). Independent test author, fail-first: written against a051f7f2,
 * before the page. The words come from pay-317-page-copy.ts. The implementer
 * may not edit this file. Synthetic data only. The hold warning word for word:
 * pay-316-pr2-hold.test.ts; each situation of the other email with the real
 * server: pay-316-pr2-email.test.ts.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type Env222, visible } from "./pay-222-harness.js";
import { clearMail } from "./pay-295-harness.js";
import {
  addRuns,
  damageFiledRow,
  fileIt,
  goTo,
  JUNE,
  MARCH,
  reset316,
  voidPay,
} from "./pay-316-harness.js";
import { emailParts, PHASES, type Situation, type Who, who } from "./pay-316-pr2-copy.js";
import { DAY } from "./pay-316-pr2-fixtures.js";
import { bodyOfMail, bootAdmins, mailsOfA, send } from "./pay-316-pr2-harness.js";
import { ann, type Env317 } from "./pay-317-harness.js";
import { insertGiven } from "./pay-317-i-harness.js";
import * as T from "./pay-317-page-copy.js";

let env: Env222;
beforeAll(async () => {
  env = await bootAdmins();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset316(env));

const AMY = "Amy Printable";
const BEA = "Bea Damaged";
const CAL = "Cal Printable";
const DOT = "Dot Voided";
const LEE = "Lee Missing";
const print = (name: string, noW2Now = false): Who => ({
  name,
  reason: "differs",
  asFiled: "print",
  noW2Now,
});
const damaged: Who = { name: BEA, reason: "differs", asFiled: "w2_filed_unreadable" };
/** Got the W-2 of now from this app after the filing (R5). */
const downloaded = (name: string): Who => ({
  name,
  reason: "differs",
  asFiled: "w2_changed_after_filing",
});

/** Everybody filed with MARCH except Lee; on the 14th each one changes. */
async function make(people: readonly Who[]): Promise<void> {
  const made = [];
  for (const w of people)
    made.push({ w, p: await ann(env, w.reason === "not_in_filing" ? [] : [MARCH], w.name) });
  await fileIt(env);
  await goTo(env, 14);
  for (const { w, p } of made) {
    if (w.noW2Now) await voidPay(env, p);
    else await addRuns(env, p, [w.reason === "not_in_filing" ? MARCH : JUNE]);
    if (w.asFiled === "w2_filed_unreadable") await damageFiledRow(env, p);
    if (w.asFiled === "w2_changed_after_filing")
      await insertGiven(env as Env317, p, {
        runs: [MARCH, JUNE],
        method: "employee_download",
        on: "2027-01-14",
      });
  }
}
async function mailOn(day: string): Promise<string> {
  await clearMail(env);
  await send(env, day);
  const [mail] = await mailsOfA(env);
  return bodyOfMail(mail?.bodyHtml ?? "");
}

describe("W-2s that weren't sent", () => {
  const CASES: [string, Situation][] = [
    [
      "one that can't be printed as filed: why, and the steps with the own copy",
      { people: [damaged] },
    ],
    [
      "two that can be printed, one of them without a W-2 now, and one that can't",
      { people: [print(AMY), damaged, print(DOT, true)] },
    ],
    [
      "one not in the filing, two that can be printed, and one that can't",
      { people: [print(AMY), damaged, print(CAL), ...who("not_in_filing", LEE)] },
    ],
    [
      "one who got a different W-2 after the filing: the reason and its next step, and no copies to give out",
      { people: [downloaded(DOT)] },
    ],
    [
      "one that can be printed, one that can't, and two only for support: each group has its own text",
      { people: [print(AMY), damaged, downloaded(CAL), downloaded(DOT)] },
    ],
  ];
  it.each(CASES)("%s", async (_n, s) => {
    await make(s.people);
    for (const phase of PHASES) {
      expect(await mailOn(DAY[phase]), phase).toBe(emailParts(s, phase).join(" "));
    }
  });

  it("each employee is in one block only", async () => {
    const s = CASES[2]?.[1] as Situation;
    await make(s.people);
    const body = await mailOn(DAY.before);
    // The lead names everybody; after it, each name is where its own steps are.
    const blocks = [LEE, `${AMY} and ${CAL}`, BEA].map((h) => body.indexOf(` ${h} `));
    expect(blocks).not.toContain(-1);
    expect(blocks).toEqual([...blocks].sort((a, b) => a - b));
    const [, printed = 0, refused = 0] = blocks;
    expect(body.slice(printed, refused)).toContain(T.printSteps([AMY, CAL], [], "email")[0]);
    expect(body.slice(printed, refused)).not.toContain(BEA);
    expect(body.slice(refused)).not.toMatch(new RegExp(`${AMY}|${CAL}|${LEE}`));
    expect(body.slice(refused)).not.toContain("Print W-2 as filed");
  });
});

describe("the hold warning, every W-2 of a filed year waits", () => {
  const CTX = { companyName: "Test Co", brandName: "Wagon Payroll", appUrl: "https://pay.example" };
  async function warning(over: Record<string, unknown>): Promise<{ text: string; html: string }> {
    const { w2HoldWarning } = await import("@payroll/notifications");
    const data = {
      taxYear: 2026,
      dueDate: "2027-02-01",
      targetDate: null,
      daysLeft: 7,
      owed: 1,
      notified: false,
      waitAll: true,
      filed: true,
      yearReasons: ["Something holds every W-2."],
      employees: [{ name: "Ann Held", hasLogin: true, reasons: ["Fix it."] }],
      ...over,
    };
    return w2HoldWarning(CTX, data as unknown as Parameters<typeof w2HoldWarning>[1]);
  }
  const WAIT = (year: number) =>
    `We don't mail paper W-2s. Contact support before you hand out any ${year} W-2s.`;

  it.each([7, 0, -1])(
    "%s days left: the exception, directly after that sentence",
    async (daysLeft) => {
      const { text, html } = await warning({ daysLeft });
      for (const body of [text, visible(html)]) {
        expect(body).toContain(`${WAIT(2026)} ${T.T101}`);
        expect(body.split(T.T101)).toHaveLength(2);
      }
    },
  );

  it.each([
    ["not filed", { filed: false }, 2026],
    ["2025, filed", { taxYear: 2025, dueDate: "2026-02-02" }, 2025],
  ])("guard: %s: no exception", async (_n, over, year) => {
    const { text, html } = await warning(over);
    for (const body of [text, visible(html)]) {
      expect(body).toContain(WAIT(year));
      expect(body).not.toContain("as filed");
    }
  });
});
