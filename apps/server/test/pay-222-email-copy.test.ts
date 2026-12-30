/**
 * PAY-222 part 1 — what the warning email says in each case (spec "Copy" and
 * "State check"), through sendW2HoldWarnings. payroll-calc-auditor,
 * fail-first; contract in pay-222-harness.ts. Text is compared as a reader
 * sees it (tags removed, entities decoded); "DUE" stands for the due date,
 * whose format the spec leaves open.
 *
 * Doubles: stateWithholdingByYear can read one cent high (a reconciliation
 * mismatch), and parseCents rejects "4321.01", the amount of ONE run, so that
 * employee's W-2 becomes internal_mismatch (as in w2-state-defect.test.ts).
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ADDRESS,
  blockedEmployee,
  boot222,
  CA,
  CA_ID,
  cleanEmployee,
  corruptEin,
  dueAs,
  EIN,
  type Env222,
  hold,
  hrefs,
  type IssueRef,
  mailToA,
  markNotified,
  NC,
  pageSentence,
  readablePii,
  reset,
  run,
  setPii,
  SSN,
  TX,
  UNREADABLE,
  visible,
  webIssues,
  withoutFederalConfig,
  withUnreadableFigures,
} from "./pay-222-harness.js";
import { createEmployee, enterStateId, federalConfig, insertRuns } from "./w2-state-harness.js";

const bump = vi.hoisted(() => ({ states: [] as string[] }));
vi.mock("../src/deposits/service.js", async (importOriginal) => {
  const orig = await importOriginal<typeof import("../src/deposits/service.js")>();
  return {
    ...orig,
    stateWithholdingByYear: async (...args: Parameters<typeof orig.stateWithholdingByYear>) => {
      const m = new Map(await orig.stateWithholdingByYear(...args));
      for (const s of bump.states) m.set(s, (m.get(s) ?? 0) + 1);
      return m;
    },
  };
});
vi.mock("@payroll/shared", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@payroll/shared")>();
  return {
    ...orig,
    parseCents: (value: string) => {
      if (value === "4321.01") throw new Error("parseCents: not a money string");
      return orig.parseCents(value);
    },
  };
});

let env: Env222;
beforeAll(async () => {
  env = await boot222();
  await federalConfig(env, 2024);
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => {
  bump.states = [];
  await reset(env);
});

/** Send for `today` and return admin A's mail as a reader sees it. */
async function emailOn(today: string): Promise<{ subject: string; body: string; html: string }> {
  await env.t.pglite.exec("DELETE FROM email_outbox");
  await (await hold()).sendW2HoldWarnings(env.deps, { today });
  const mail = await mailToA(env);
  return { subject: mail.subject, body: dueAs(visible(mail.bodyHtml)), html: mail.bodyHtml };
}

async function internalMismatch(name: string): Promise<number> {
  const id = await createEmployee(env, name);
  await insertRuns(env, id, [
    run("2026-03", TX, 0, { grossCents: 432_101 }),
    run("2026-04", TX, 0, { grossCents: 100_000 }),
  ]);
  return id;
}

async function negativeAmount(name: string): Promise<number> {
  const id = await createEmployee(env, name);
  await insertRuns(env, id, [run("2026-03", TX, 0, { grossCents: -100 })]);
  return id;
}

// ------------------------------------------------------------------ the spec's sentences

const SUPPORT = "If a step above says to contact support, do it today.";
const TELL_THEM = `The "your W-2 is ready" email for 2026 already went out, so this affects only the employees named above.`;
// PAY-295: what happens when a hold clears, by the day the email goes out.
const TELL_THEM_BY = {
  before: `${TELL_THEM} When a hold clears, we email that employee within a day if their Delivery shows electronic on the W-2/W-3 page. We don't send the W-2 to anyone else, so print it and give or mail it by DUE. If a hold clears only on DUE, print the W-2 and give it to them that day, even if their Delivery shows electronic.`,
  dueDay: `${TELL_THEM} When a hold clears, print the W-2 and give it to them today, even if their Delivery shows electronic on the W-2/W-3 page.`,
  late: `${TELL_THEM} Fix the hold today. We then email that employee within a day if their Delivery shows electronic on the W-2/W-3 page. We don't send the W-2 to anyone else, so print it and give or mail it right away.`,
} as const;
/** Which version of the notified-year paragraph a body has; false when it has none. */
function tellThem(body: string): string | false {
  const found = Object.entries(TELL_THEM_BY).filter(([, text]) => body.includes(text));
  if (found.length === 0) return body.includes(TELL_THEM) ? "other text" : false;
  return found.map(([when]) => when).join("+");
}
const WAIT_ALL = "We don't mail paper W-2s. Contact support before you hand out any 2026 W-2s.";
const PRINT =
  "We don't mail paper W-2s. You can print any W-2 that isn't on hold now, and give or mail it yourself.";
// PAY-222 part 2 (R1): before the year notice only the held employees wait.
// The review round's copy: the notice needs a login, we never mail paper,
// and a held employee without a login (every fixture here) is never emailed.
const NOT_YET = "We email each employee whose W-2 is ready and who has a login.";
const PRINT_BY = (when: string) =>
  `We don't mail paper W-2s, so print the W-2 of everyone whose Delivery shows paper on the W-2/W-3 page (this includes anyone with no login), and give or mail it yourself ${when}.`;
const PAPER_BEFORE = (names: string, plural: boolean) =>
  `${NOT_YET} Employees whose Delivery shows electronic can download it; the others get a notice that a paper W-2 is coming. ${PRINT_BY("by DUE")} ${
    plural
      ? `${names} have no login, so we won't email them. Fix the hold, then print the W-2s and give or mail them by DUE.`
      : `${names} has no login, so we won't email them. Fix the hold, then print the W-2 and give or mail it by DUE.`
  } A W-2 on hold can't be printed, so fix the hold first. If it's fixed only on DUE, print it and give it to ${
    plural ? "each of them" : "them"
  } that day, even if their Delivery shows electronic. If it can't be fixed in time, contact support.`;
const PAPER_LATE = (names: string, plural: boolean) =>
  `${NOT_YET} ${PRINT_BY("now")} ${
    plural
      ? `${names} have no login and should already have a W-2. Fix the hold today, then print each W-2 and give it to them.`
      : `${names} has no login and should already have a W-2. Fix the hold today, then print it and give it to them.`
  } If it can't be fixed, contact support.`;
const EXTENSION =
  "If you can't get every W-2 out by DUE, you can ask the IRS for more time with Form 15397. Send it by that date. Approval isn't automatic.";
const OPEN = "Open Tax filings and select the W-2/W-3 row for 2026 to see what's on hold.";
const AIM = "Aim for Friday, January 29, 2027: a few states word their deadline a little earlier.";

/** Which of the optional paragraphs a body has (`names`: the held employees, as listed). */
function parts(body: string, names = "Ann Held", plural = false) {
  return {
    tellThem: tellThem(body),
    waitAll: body.includes(WAIT_ALL),
    paperBefore: body.includes(PAPER_BEFORE(names, plural)),
    paperLate: body.includes(PAPER_LATE(names, plural)),
    printOnly: body.includes(PRINT) && !body.includes(NOT_YET),
    extension: body.includes(EXTENSION),
    mentionsForm15397: body.includes("15397"),
    aim: body.includes(AIM),
  };
}
const NONE = {
  tellThem: false,
  waitAll: false,
  paperBefore: false,
  paperLate: false,
  printOnly: false,
  extension: false,
  mentionsForm15397: false,
  aim: false,
};
const EXT = { extension: true, mentionsForm15397: true };

describe("subject and first paragraph", () => {
  const LATE_TAIL =
    "Anyone who hasn't been given theirs still needs it, so please fix this as soon as you can.";
  const MUST = "You must give or mail employees their 2026 W-2 by";
  it.each([
    ["2027-01-20", "due in 12 days", `${MUST} DUE. That's 12 days away. ${AIM}`],
    ["2027-01-30", "due in 2 days", `${MUST} DUE. That's 2 days away.`],
    ["2027-01-31", "due tomorrow", `${MUST} DUE. That's tomorrow.`],
    ["2027-02-01", "due today", `${MUST} today, DUE.`],
    ["2027-02-02", "1 day late", `2026 W-2s were due to employees by DUE, 1 day ago. ${LATE_TAIL}`],
    [
      "2027-02-10",
      "9 days late",
      `2026 W-2s were due to employees by DUE, 9 days ago. ${LATE_TAIL}`,
    ],
  ])("%s: %s", async (today, when, sentence) => {
    await blockedEmployee(env, "Ann Held");
    const one = await emailOn(today);
    expect(one.subject.endsWith(` — 1 W-2 for 2026 is on hold, ${when}`), one.subject).toBe(true);
    expect(one.body).toContain(
      `Ann Held's 2026 W-2 is on hold, so it can't go out yet. ${sentence}`,
    );
    await blockedEmployee(env, "Bob Held");
    await cleanEmployee(env, "Clean Worker");
    const two = await emailOn(today);
    expect(two.subject.endsWith(` — 2 W-2s for 2026 are on hold, ${when}`), two.subject).toBe(true);
    expect(two.body).toContain(
      `2 of your 2026 W-2s are on hold, so they can't go out yet. ${sentence}`,
    );
  });

  it("a year-level reason names the year, not a number, even with a W-2 held too", async () => {
    await blockedEmployee(env, "Ann Held");
    bump.states = ["CA"];
    const m = await emailOn("2027-01-20");
    expect(m.subject.endsWith(" — your 2026 W-2s can't go out yet, due in 12 days")).toBe(true);
    expect(m.body).toContain(
      "Your 2026 W-2s can't go out yet. You must give or mail employees their 2026 W-2 by DUE.",
    );
    expect(m.body).toContain("Ann Held");
  });

  it("how many are still waiting, singular and plural", async () => {
    const brand = env.t.config.brandName;
    await blockedEmployee(env, "Ann Held");
    expect((await emailOn("2027-01-20")).body).toContain(
      `${brand} shows 1 employee still waiting for a W-2.`,
    );
    await cleanEmployee(env, "Clean Worker");
    await cleanEmployee(env, "Other Worker");
    expect((await emailOn("2027-01-20")).body).toContain(
      `${brand} shows 3 employees still waiting for a W-2.`,
    );
  });
});

describe("the earlier target date (spec State check)", () => {
  it("is there up to 2027-01-29 and gone on 2027-01-30, when the target has passed", async () => {
    await blockedEmployee(env, "Ann Held");
    expect((await emailOn("2027-01-01")).body).toContain(AIM);
    expect((await emailOn("2027-01-29")).body).toContain(AIM);
    expect((await emailOn("2027-01-30")).body).not.toContain("Aim for");
    expect((await emailOn("2027-02-10")).body).not.toContain("Aim for");
  });

  it("names no state: with a hold that is not about a state, no state name appears at all", async () => {
    await cleanEmployee(env, "Ann Held");
    await corruptEin(env);
    const { body, subject } = await emailOn("2027-01-20");
    expect(body).toContain(AIM);
    expect(`${subject} ${body}`).not.toMatch(
      /Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|Florida|Georgia|Hawaii|Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|Maine|Maryland|Massachusetts|Michigan|Minnesota|Mississippi|Missouri|Montana|Nebraska|Nevada|New Hampshire|New Jersey|New Mexico|New York|North Carolina|North Dakota|Ohio|Oklahoma|Oregon|Pennsylvania|Rhode Island|South Carolina|South Dakota|Tennessee|Texas|Utah|Vermont|Virginia|Washington|Wisconsin|Wyoming/,
    );
  });
});

describe("what to do, per case (paragraphs 5, 6 and 7)", () => {
  it.each([
    ["2027-01-20", { paperBefore: true, aim: true, ...EXT }],
    ["2027-01-31", { paperBefore: true, ...EXT }],
    ["2027-02-01", { paperBefore: true, ...EXT }],
    ["2027-02-02", { paperLate: true }],
  ])("year not notified, %s", async (today, expected) => {
    await blockedEmployee(env, "Ann Held");
    const { body } = await emailOn(today);
    expect(parts(body)).toEqual({ ...NONE, ...expected });
    for (const s of ["What to fix:", SUPPORT, OPEN]) expect(body).toContain(s);
  });

  it.each([
    ["2027-01-20", { tellThem: "before", printOnly: true, aim: true, ...EXT }],
    ["2027-02-01", { tellThem: "dueDay", printOnly: true, ...EXT }],
    ["2027-02-02", { tellThem: "late", printOnly: true }],
  ])("year already notified, %s", async (today, expected) => {
    await blockedEmployee(env, "Ann Held");
    await markNotified(env, [2026]);
    const { body } = await emailOn(today);
    expect(parts(body)).toEqual({ ...NONE, ...expected });
    for (const s of ["What to fix:", SUPPORT, OPEN]) expect(body).toContain(s);
  });

  it.each([
    ["internal_mismatch", internalMismatch],
    ["negative_amount", negativeAmount],
  ] as const)(
    "no wait for support: one W-2 with %s holds only itself (PAY-222 part 2, R3)",
    async (code, make) => {
      await make("Ann Held");
      await blockedEmployee(env, "Bob Held");
      const both = (body: string) => parts(body, "Ann Held and Bob Held", true);
      const before = await emailOn("2027-01-20");
      expect(before.body).toContain(await pageSentence({ code }, "Ann Held"));
      expect(both(before.body)).toEqual({ ...NONE, paperBefore: true, aim: true, ...EXT });
      expect(both((await emailOn("2027-02-02")).body)).toEqual({ ...NONE, paperLate: true });
      await markNotified(env, [2026]);
      expect(both((await emailOn("2027-02-02")).body)).toEqual({
        ...NONE,
        printOnly: true,
        tellThem: "late",
      });
    },
  );

  it.each(["reconciliation_mismatch", "missing_tax_config", "figures_unreadable"])(
    "wait for support: %s, before, late and already notified (never 'only the employees named above')",
    async (code) => {
      const id = await createEmployee(env, "Ann Worker");
      await insertRuns(env, id, [run("2026-03", CA)]);
      await enterStateId(env, "CA", CA_ID);
      const all = async () => {
        const before = parts((await emailOn("2027-01-20")).body);
        const late = parts((await emailOn("2027-02-02")).body);
        await markNotified(env, [2026]);
        return [before, late, parts((await emailOn("2027-02-02")).body)];
      };
      const through: Record<string, () => Promise<unknown>> = {
        reconciliation_mismatch: () => {
          bump.states = ["CA"];
          return all();
        },
        missing_tax_config: () => withoutFederalConfig(env, 2026, all),
        figures_unreadable: () => withUnreadableFigures(env, all),
      };
      expect(await through[code]?.()).toEqual([
        { ...NONE, waitAll: true, aim: true, ...EXT },
        { ...NONE, waitAll: true },
        { ...NONE, waitAll: true },
      ]);
    },
  );

  it("wait for support: form_not_available (tax year 2024)", async () => {
    await cleanEmployee(env, "Ann Worker", 2024);
    const { body } = await emailOn("2025-02-03");
    expect(body).toContain(
      "We don't mail paper W-2s. Contact support before you hand out any 2024 W-2s.",
    );
    expect(body).not.toContain("You can print any W-2");
  });
});

describe("what to fix", () => {
  it("the filing page's sentence for every block of every held employee; a clean employee is not named", async () => {
    const two = await createEmployee(env, "Two States");
    await insertRuns(env, two, [run("2026-03", CA), run("2026-04", NC)]);
    const legacy = await createEmployee(env, "Legacy Worker");
    await insertRuns(env, legacy, [run("2026-03", null)]);
    await setPii(env, await cleanEmployee(env, "Ssn Worker"), { taxId: UNREADABLE });
    await cleanEmployee(env, "Clean Worker");
    const { body } = await emailOn("2027-01-20");
    const expected: [IssueRef, string][] = [
      [{ code: "missing_state_id", state: "CA" }, "Two States"],
      [{ code: "missing_state_id", state: "NC" }, "Two States"],
      [{ code: "legacy_state_runs" }, "Legacy Worker"],
      [{ code: "ssn_unreadable" }, "Ssn Worker"],
    ];
    for (const [issue, name] of expected) {
      expect(body).toContain(await pageSentence(issue, name));
    }
    expect(body).toContain("California");
    expect(body).toContain("North Carolina");
    expect(body).not.toContain("Clean Worker");
    expect(body).not.toMatch(/missing_state_id|legacy_state_runs|ssn_unreadable/);
  });

  it("a name with HTML characters is escaped and the sentence still matches", async () => {
    const name = `Zoë <img src=x onerror=x()> & "Co"`;
    await blockedEmployee(env, name);
    const { html, body } = await emailOn("2027-01-20");
    expect(html).not.toContain("<img");
    expect(body).toContain(await pageSentence({ code: "missing_state_id", state: "CA" }, name));
  });

  it("(g) year-level: the page's own text for settings, form and each state; a sentence of its own for unreadable figures", async () => {
    const web = await webIssues();
    await cleanEmployee(env, "Clean Worker");
    await cleanEmployee(env, "Form Worker", 2024);
    const config = await withoutFederalConfig(env, 2026, () => emailOn("2027-01-20"));
    const figures = await withUnreadableFigures(env, () => emailOn("2027-01-20"));
    const form = await emailOn("2025-01-20");
    const two = await createEmployee(env, "Mismatch Worker");
    await insertRuns(env, two, [run("2026-03", CA), run("2026-04", NC)]);
    await enterStateId(env, "CA", CA_ID);
    await enterStateId(env, "NC", "00000002");
    bump.states = ["CA", "NC"];
    const mismatch = await emailOn("2027-01-20");

    const texts = {
      config: web.missingTaxConfigText(2026),
      form: web.formNotAvailableText(2024),
      ca: await pageSentence({ code: "reconciliation_mismatch", state: "CA" }, ""),
      nc: await pageSentence({ code: "reconciliation_mismatch", state: "NC" }, ""),
    };
    expect(config.body).toContain(texts.config);
    expect(form.body).toContain(texts.form);
    expect(mismatch.body).toContain(texts.ca);
    expect(mismatch.body).toContain(texts.nc);
    for (const t of Object.values(texts)) expect(figures.body).not.toContain(t);
    // "What to fix:" is followed by the new sentence, not by nothing.
    const fix = figures.body.split("What to fix:")[1]?.split(SUPPORT)[0] ?? "";
    expect(fix.trim().length).toBeGreaterThan(20);
    for (const { body } of [config, figures, form, mismatch]) {
      expect(body).not.toMatch(/missing_tax_config|figures_unreadable|_available|_mismatch/);
    }
  });
});

describe("what the email never holds", () => {
  it("links to the year's W-2/W-3 row and puts nothing else in a URL", async () => {
    await blockedEmployee(env, "Ann Held");
    const links = hrefs((await emailOn("2027-01-20")).html);
    const link = `${env.t.config.baseUrl}/admin/filings?year=2026&amp;form=w2_w3`;
    expect(links).toContain(link);
    expect(links.filter((h) => h.includes("?") && h !== link)).toEqual([]);
  });

  it("no amount, SSN, EIN, address, state account number or run id in the subject or body", async () => {
    const held = await createEmployee(env, "Ann Held");
    await readablePii(env, held);
    const runs = await insertRuns(env, held, [
      run("2026-03", CA),
      run("2026-04", NC),
      run("2026-05", null),
      run("2026-06", TX, 0),
    ]);
    await enterStateId(env, "CA", CA_ID);
    const longId = `7${"8".repeat(59)}`;
    await enterStateId(env, "NC", longId);
    bump.states = ["CA"];
    const { subject, body, html } = await emailOn("2027-01-20");
    // The fixture really has the two reasons that sit next to these values.
    expect(body).toContain(await pageSentence({ code: "legacy_state_runs" }, "Ann Held"));
    expect(body).toContain(
      await pageSentence({ code: "state_id_too_long", state: "NC" }, "Ann Held"),
    );
    const { rows } = await env.t.pglite.query<{ amount: string }>(
      `SELECT DISTINCT amount::text AS amount FROM payroll_entries WHERE amount <> 0
       UNION SELECT sum(amount)::text FROM payroll_entries GROUP BY category HAVING sum(amount) <> 0`,
    );
    expect(rows.length).toBeGreaterThan(5);
    const amounts = rows.flatMap(({ amount }) => [
      amount,
      amount.replace(".", ""),
      Number(amount).toLocaleString("en-US", { minimumFractionDigits: 2 }),
    ]);
    const secrets = [
      SSN,
      SSN.replaceAll("-", ""),
      EIN,
      EIN.replaceAll("-", ""),
      CA_ID,
      longId.slice(0, 12),
      ADDRESS.line1,
      ADDRESS.city,
      ADDRESS.zip,
      "enc:v1:",
      ...runs.map((r) => r.publicId),
    ];
    const all = `${subject}\n${html}\n${body}`;
    expect([...amounts, ...secrets].filter((s) => all.includes(s))).toEqual([]);
    expect(all).not.toContain("$");
  });
});
