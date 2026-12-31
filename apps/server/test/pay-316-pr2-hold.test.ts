/**
 * PAY-316 PR 2 — the hold warning in a filed year: a W-2 is printed or handed
 * out only when it matches what was sent (contract D; copy 3.1 to 3.4 and 5.8).
 * payroll-calc-auditor, fail-first on cd998872; strings of 3.4, HM and HF in
 * pay-316-pr2-copy.ts. In an open year, and before 2026, every string stays as
 * it is. The implementer may not edit this file. Synthetic data only.
 * "guard:" = green before the change too.
 */

import { createHash } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { w2HoldWarning } from "@payroll/notifications";
import { type Env222, hold, mailToA, setPii, UNREADABLE, visible } from "./pay-222-harness.js";
import { noLogin } from "./pay-222-p2-pr2-harness.js";
import { clearMail, notifiedYear } from "./pay-295-harness.js";
import {
  boot316,
  electronic,
  fileEinNotRecorded,
  fileIt,
  goTo,
  MARCH,
  reset316,
} from "./pay-316-harness.js";
import { DUE, join, PENDING, type Phase, saysWrongly } from "./pay-316-pr2-copy.js";
import { T92, T93, T101 } from "./pay-317-page-copy.js";

const CTX = { companyName: "Test Co", brandName: "Wagon Payroll", appUrl: "https://pay.example" };
interface Held {
  name: string;
  hasLogin: boolean;
}
interface Given {
  daysLeft: number;
  held: readonly Held[];
  notified?: boolean;
  waitAll?: boolean;
  filed?: boolean;
  einNotRecorded?: boolean;
  taxYear?: number;
}
/** The email; `einNotRecorded` is the field the contract names. */
function email({ held, waitAll = false, taxYear = 2026, ...rest }: Given) {
  const data = {
    taxYear,
    dueDate: taxYear === 2026 ? "2027-02-01" : "2026-02-02",
    targetDate: null,
    owed: held.length,
    notified: false,
    waitAll,
    yearReasons: waitAll ? ["Something holds every W-2."] : [],
    employees: held.map((e) => ({ ...e, reasons: ["Fix it."] })),
    ...rest,
  };
  return w2HoldWarning(CTX, data as Parameters<typeof w2HoldWarning>[1]);
}
const SUPPORT = "If a step above says to contact support, do it today.";
/** The paragraphs between the list of holds and the link. */
function advice(g: Given): string[] {
  const { text, html } = email(g);
  const all = text.split("\n\n");
  const from = all.indexOf(SUPPORT) + 1;
  const to = all.findIndex((p) => p.startsWith("Open Tax filings"));
  const out = all.slice(from, to);
  expect(from).toBeGreaterThan(0);
  expect(visible(html), "the HTML says the same").toContain([SUPPORT, ...out].join(" "));
  return out;
}

const DAYS: Record<Phase, number> = { before: 7, on: 0, late: -1 };
const PHASES: Phase[] = ["before", "on", "late"];
const MORE_TIME = `If you can't get every W-2 out by ${DUE}, you can ask the IRS for more time with Form 15397. Send it by that date. Approval isn't automatic.`;
const COMPARE_OWN =
  "compare the W-2 here with your own copy of what you sent to Social Security (SSA)";
const ONLINE = "if their Delivery shows electronic on the W-2/W-3 page";
const ending = (phase: Phase): string[] => [
  PENDING.HM(phase),
  PENDING.HF(phase),
  ...(phase === "late" ? [] : [MORE_TIME]),
];

const ANN: Held = { name: "Ann Held", hasLogin: true };
const BOB: Held = { name: "Bob Held", hasLogin: true };
const CY: Held = { name: "Cy Nologin", hasLogin: false };
const DEE: Held = { name: "Dee Nologin", hasLogin: false };
const GROUPS: [string, Held[]][] = [
  ["one with a login", [ANN]],
  ["two with a login", [ANN, BOB]],
  ["one without a login", [CY]],
  ["two without a login", [CY, DEE]],
  ["one with and one without", [ANN, CY]],
];

describe("3.1 and 3.2: the year's notices went out", () => {
  const FIRST =
    'The "your W-2 is ready" email for 2026 already went out, so this affects only the employees named above.';
  const CLEARS: Record<Phase, string> = {
    before: `When a hold clears, ${COMPARE_OWN}. If they match, we email that employee within a day ${ONLINE}. We don't send the W-2 to anyone else, so if it matches, print it and give or mail it by ${DUE}. If a hold clears only on ${DUE} and the W-2 matches, print it and give it to them that day, even if their Delivery shows electronic.`,
    on: `When a hold clears, ${COMPARE_OWN}. If they match, print it and give it to them today, even if their Delivery shows electronic on the W-2/W-3 page.`,
    late: `Fix the hold today. Then ${COMPARE_OWN}. If they match, we email that employee within a day ${ONLINE}. We don't send the W-2 to anyone else, so if it matches, print it and give or mail it right away.`,
  };
  const STEPS =
    "We don't mail paper W-2s. If a W-2 isn't on hold and matches what you sent to SSA, you can print it now, and give or mail it yourself.";

  it.each(PHASES)("phase %s", (phase) => {
    const shown = advice({ daysLeft: DAYS[phase], held: [ANN, CY], notified: true, filed: true });
    expect(shown).toEqual([`${FIRST} ${CLEARS[phase]}`, STEPS, ...ending(phase)]);
    expect(
      saysWrongly([CLEARS[phase], STEPS, PENDING.HM(phase), PENDING.HF(phase)].join(" ")),
    ).toEqual([]);
  });

  it.each(PHASES)("3.4: the EIN as filed isn't recorded, phase %s", (phase) => {
    const shown = advice({
      daysLeft: DAYS[phase],
      held: [ANN, CY],
      notified: true,
      filed: true,
      einNotRecorded: true,
    });
    // Copy 3.4 lists EIN-ONLINE before and after the due date; "On" is "the same".
    const clears = `${PENDING.EIN_CLEARS(phase)} ${PENDING.EIN_ONLINE}`;
    expect(shown).toEqual([`${FIRST} ${clears}`, PENDING.EIN_STEPS, ...ending(phase)]);
  });
});

describe("3.3: the year's notices are still to come", () => {
  const PAPER = (ending: string) =>
    `We don't mail paper W-2s. For everyone whose Delivery shows paper on the W-2/W-3 page (this includes anyone with no login), ${COMPARE_OWN}. If they match, print it and give or mail it yourself ${ending}.`;

  const START =
    "We email each employee whose W-2 is ready and who has a login. If their Delivery shows electronic, we do that only if the W-2 matches what you filed.";
  /** "Cy has no login …": the subject with its verb, and "the W-2" or "a W-2". */
  const noLoginOf = (names: string[]): [string, string] =>
    names.length === 1
      ? [`${join(names)} has no login`, "the W-2"]
      : [`${join(names)} have no login`, "a W-2"];

  function lateText(yes: string[], no: string[], noEin: boolean): string[] {
    const withLogin = noEin
      ? PENDING.EIN_LATE_NAMES(join(yes))
      : `${join(yes)} should already have a W-2. ${T93} If the W-2 then matches what you sent, we email them if their Delivery shows electronic; print the others' copies.`;
    const [who, w2] = noLoginOf(no);
    return [
      PAPER("now"),
      yes.length > 0 ? withLogin : "",
      no.length > 0
        ? `${who} and should already have a W-2. Fix the hold today. If ${w2} then matches what you sent, print it and give it to them.`
        : "",
      "If it can't be fixed, contact support.",
    ];
  }
  function earlyText(yes: string[], no: string[], noEin: boolean): string[] {
    const [who, w2] = noLoginOf(no);
    const them = yes.length + no.length > 1 ? "each of them" : "them";
    return [
      noEin
        ? PENDING.EIN_NOTICE
        : "Those employees can download it. Employees with a login whose Delivery shows paper get a notice that a paper W-2 is coming.",
      PAPER(`by ${DUE}`),
      yes.length > 0
        ? `${join(yes)} must get a W-2 by ${DUE}, even if the hold isn't fixed by then.`
        : "",
      no.length > 0
        ? `${who}, so we won't email them. Fix the hold. If ${w2} then matches what you sent, print it and give or mail it by ${DUE}.`
        : "",
      T92,
      noEin
        ? ""
        : `If it's fixed only on ${DUE} and the W-2 matches what you sent, print it and give it to ${them} that day, even if their Delivery shows electronic.`,
      "If it can't be fixed in time, contact support.",
    ];
  }
  function wanted(held: readonly Held[], phase: Phase, noEin: boolean): string {
    const names = (login: boolean) => held.filter((e) => e.hasLogin === login).map((e) => e.name);
    const rest = phase === "late" ? lateText : earlyText;
    return [noEin ? PENDING.EIN_ONLINE : START, ...rest(names(true), names(false), noEin)]
      .filter((s) => s !== "")
      .join(" ");
  }

  describe.each(PHASES)("phase %s", (phase) => {
    it.each(GROUPS)("%s", (_n, held) => {
      expect(advice({ daysLeft: DAYS[phase], held, filed: true })).toEqual([
        wanted(held, phase, false),
        ...ending(phase),
      ]);
    });
    it.each(GROUPS)("3.4: the EIN as filed isn't recorded, %s", (_n, held) => {
      expect(advice({ daysLeft: DAYS[phase], held, filed: true, einNotRecorded: true })).toEqual([
        wanted(held, phase, true),
        ...ending(phase),
      ]);
    });
  });
});

describe("what stays", () => {
  const every = (over: Partial<Given>): string => {
    const all: unknown[] = [];
    for (const notified of [false, true])
      for (const daysLeft of [31, 7, 1, 0, -1, -30])
        for (const [, held] of GROUPS) all.push(email({ daysLeft, held, notified, ...over }));
    return JSON.stringify(all);
  };
  const sha = (s: string) => createHash("sha256").update(s).digest("hex");

  it.each([true, false])(
    "every W-2 waits (EIN not recorded: %s): as in an open year, with the one exception (PAY-317, T101)",
    (einNotRecorded) => {
      const filed = every({ waitAll: true, filed: true, einNotRecorded });
      const wait = "Contact support before you hand out any 2026 W-2s.";
      expect(filed.split(`${wait} ${T101}`)).toHaveLength(filed.split(wait).length);
      expect(filed.replaceAll(` ${T101}`, "")).toBe(every({ waitAll: true }));
      expect(filed).toContain("Contact support before you hand out any 2026 W-2s.");
      expect(filed).not.toContain("If you didn't send SSA a W-2 for an employee");
    },
  );

  // SHA-256 of these 60 emails (subject, HTML and text) on cd998872.
  const SHA_2026 = "ed52047b6c35f00ec35dc920242e63ed38371f248d414e40f997b049ded4e751";
  const SHA_2025 = "bc068dc9687dc757101ca05713ec37bfc4d84f96452ae70064cd016af4af82bf";
  it.each([
    ["2026, not filed", { filed: false }, SHA_2026],
    ["2026, not filed, whatever the EIN", { filed: false, einNotRecorded: true }, SHA_2026],
    ["2025, not filed", { taxYear: 2025 }, SHA_2025],
    ["2025, filed", { taxYear: 2025, filed: true }, SHA_2025],
  ] as [string, Partial<Given>, string][])(
    "guard: %s: byte for byte as before",
    (_n, over, want) => {
      expect(sha(every(over))).toBe(want);
    },
  );
});

describe("through the daily step", () => {
  let env: Env222;
  beforeAll(async () => {
    env = await boot316();
  }, 180_000);
  afterAll(async () => env.close());
  beforeEach(async () => reset316(env));

  /** Ann's W-2 is on hold (unreadable SSN); Lou has no login. */
  async function body(how: (env: Env222) => Promise<unknown>, notified: boolean): Promise<string> {
    const ann = await electronic(env, "Ann Online");
    await noLogin(env, "Lou Paper", [MARCH]);
    if (notified) await notifiedYear(env);
    await how(env);
    await setPii(env, ann.employeeId, { taxId: UNREADABLE });
    await clearMail(env);
    await goTo(env, 25);
    await (await hold()).sendW2HoldWarnings(env.deps, { today: "2027-01-25" });
    return visible((await mailToA(env)).bodyHtml);
  }

  it.each([true, false])("filed, the year's notices went out: %s", async (notified) => {
    const shown = await body(fileIt, notified);
    expect(shown).toContain(PENDING.HM("before"));
    expect(shown).toContain(PENDING.HF("before"));
    expect(shown).not.toContain(PENDING.EIN_ONLINE);
    expect(shown).not.toContain("You can print any W-2 that isn't on hold now");
  });

  it.each([true, false])(
    "filed, the EIN isn't recorded, the year's notices went out: %s",
    async (notified) => {
      const shown = await body(fileEinNotRecorded, notified);
      for (const s of [PENDING.EIN_ONLINE, PENDING.HM("before"), PENDING.HF("before")])
        expect(shown).toContain(s);
      expect(shown).not.toMatch(/we email (?:that|each) employee/i);
    },
  );

  it("guard: not filed: none of the new sentences", async () => {
    const shown = await body(async () => {}, true);
    expect(shown).toContain("You can print any W-2 that isn't on hold now");
    expect(shown).not.toMatch(/doesn't match what you sent|If you didn't send SSA/);
  });
});
