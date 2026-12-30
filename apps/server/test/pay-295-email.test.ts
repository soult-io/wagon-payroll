/**
 * PAY-295 item 15 — the owner's hold warning in a year already marked
 * notified says who we email when a hold clears and who still needs paper.
 * payroll-calc-auditor, fail-first on dd64df79. Text is copied from the
 * ticket. Due date of 2026 W-2s: Monday, February 1, 2027.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { w2HoldWarning } from "@payroll/notifications";
import {
  blockedEmployee,
  boot222,
  type Env222,
  hold,
  mailToA,
  markNotified,
  reset,
  visible,
  withoutFederalConfig,
} from "./pay-222-harness.js";

const FIRST = `The "your W-2 is ready" email for 2026 already went out, so this affects only the employees named above.`;
const BEFORE =
  "When a hold clears, we email that employee within a day if their Delivery shows electronic on the W-2/W-3 page. We don't send the W-2 to anyone else, so print it and give or mail it by February 1, 2027. If a hold clears only on February 1, 2027, print the W-2 and give it to them that day, even if their Delivery shows electronic.";
const DUE_DAY =
  "When a hold clears, print the W-2 and give it to them today, even if their Delivery shows electronic on the W-2/W-3 page.";
const LATE =
  "Fix the hold today. We then email that employee within a day if their Delivery shows electronic on the W-2/W-3 page. We don't send the W-2 to anyone else, so print it and give or mail it right away.";
const OLD = "tell that employee yourself";
const PRINT =
  "We don't mail paper W-2s. You can print any W-2 that isn't on hold now, and give or mail it yourself.";
const ALL = [FIRST, BEFORE, DUE_DAY, LATE, OLD];

const CTX = { companyName: "Test Co", brandName: "Wagon Payroll", appUrl: "https://pay.example" };

/** The email's paragraphs, from its text version. */
function paragraphs(
  daysLeft: number,
  names: string[],
  extra: { notified?: boolean; yearReasons?: string[]; waitAll?: boolean } = {},
): { list: string[]; html: string } {
  const r = w2HoldWarning(CTX, {
    taxYear: 2026,
    dueDate: "2027-02-01",
    targetDate: null,
    daysLeft,
    owed: names.length,
    notified: true,
    waitAll: false,
    yearReasons: [],
    employees: names.map((name, i) => ({ name, reasons: ["Fix it."], hasLogin: i % 2 === 0 })),
    ...extra,
  });
  return { list: r.text.split("\n\n"), html: visible(r.html) };
}

const STAGES: [string, number, string][] = [
  ["31 days before", 31, BEFORE],
  ["the day before", 1, BEFORE],
  ["on the due date", 0, DUE_DAY],
  ["1 day late", -1, LATE],
  ["30 days late", -30, LATE],
];

describe("15. the paragraph, word for word", () => {
  describe.each([
    ["one held employee", ["Ann Held"]],
    ["several held employees", ["Ann Held", "Bob Held", "Cy Held"]],
  ])("%s", (_, names) => {
    it.each(STAGES)("15: %s", (_when, daysLeft, tail) => {
      const { list, html } = paragraphs(daysLeft, names);
      const at = list.findIndex((p) => p.startsWith(FIRST));
      // The next paragraph (what can be printed now) is unchanged.
      expect(list.slice(at, at + 2)).toEqual([`${FIRST} ${tail}`, PRINT]);
      expect(html).toContain(`${FIRST} ${tail} ${PRINT}`);
      expect(html).not.toContain(OLD);
    });
  });

  it.each(STAGES)("15 guard: not shown with a year-level reason, %s", (_, daysLeft) => {
    const { html } = paragraphs(daysLeft, ["Ann Held"], {
      yearReasons: ["Something holds every W-2."],
      waitAll: true,
    });
    expect(ALL.filter((s) => html.includes(s))).toEqual([]);
  });

  it.each(STAGES)("15 guard: not shown before the year is notified, %s", (_, daysLeft) => {
    const { html } = paragraphs(daysLeft, ["Ann Held"], { notified: false });
    expect(ALL.filter((s) => html.includes(s))).toEqual([]);
  });
});

describe("15. through the daily warning step", () => {
  let env: Env222;
  beforeAll(async () => {
    env = await boot222();
  }, 180_000);
  afterAll(async () => env.close());
  beforeEach(async () => {
    await reset(env);
    await blockedEmployee(env, "Ann Held");
    await markNotified(env, [2026]);
  });

  async function body(today: string): Promise<string> {
    await env.t.pglite.exec("DELETE FROM email_outbox");
    await (await hold()).sendW2HoldWarnings(env.deps, { today });
    return visible((await mailToA(env)).bodyHtml);
  }

  it.each([
    ["2027-01-20", BEFORE],
    ["2027-01-31", BEFORE],
    ["2027-02-01", DUE_DAY],
    ["2027-02-02", LATE],
  ])("15: %s", async (today, tail) => {
    const text = await body(today);
    expect(text).toContain(`${FIRST} ${tail} ${PRINT}`);
    expect(text).not.toContain(OLD);
  });

  it("15 guard: missing federal tax settings hold every W-2: not shown", async () => {
    const text = await withoutFederalConfig(env, 2026, () => body("2027-01-20"));
    expect(ALL.filter((s) => text.includes(s))).toEqual([]);
  });
});
