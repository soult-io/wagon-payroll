/**
 * PAY-222 part 1 — the pure parts: w2HoldStage, w2TargetDate, the
 * w2HoldWarning template, the event registration, and the filing page texts.
 * payroll-calc-auditor, fail-first; contract and hand-worked dates are in
 * pay-222-harness.ts. The exact copy of each case is in
 * pay-222-email-copy.test.ts.
 */

import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import * as notifications from "@payroll/notifications";
import { annualDueDate } from "../src/filings/annual.js";
import { dueAs, hold, hrefs, pageSentence, ROOT, visible, webIssues } from "./pay-222-harness.js";

interface Rendered {
  subject: string;
  html: string;
  text: string;
}
interface TemplateData {
  taxYear: number;
  dueDate: string;
  targetDate: string | null;
  daysLeft: number;
  owed: number;
  notified: boolean;
  yearReasons: string[];
  employees: { name: string; reasons: string[] }[];
}
interface NotificationsContract {
  EVENT_TYPE: Record<string, string>;
  WORKFLOW_EVENTS: readonly string[];
  EVENT_AUDIENCE: Record<string, string>;
  workflowEventsFor(v: { isAdmin: boolean; employmentType: string | null }): readonly string[];
  w2HoldWarning?: (ctx: object, data: TemplateData) => Rendered;
}
const n = notifications as unknown as NotificationsContract;

const CTX = {
  companyName: "Test & Co",
  brandName: "Wagon Payroll",
  appUrl: "https://pay.example.com",
};
const LINK = "https://pay.example.com/admin/filings?year=2026&form=w2_w3";

function render(over: Partial<TemplateData> = {}): Rendered {
  if (typeof n.w2HoldWarning !== "function") {
    throw new Error("@payroll/notifications does not export w2HoldWarning (PAY-222)");
  }
  return n.w2HoldWarning(CTX, {
    taxYear: 2026,
    dueDate: "2027-02-01",
    targetDate: null,
    daysLeft: 13,
    owed: 37,
    notified: false,
    yearReasons: [],
    employees: [{ name: "Ann Held", reasons: ["First fix sentence."] }],
    ...over,
  });
}

describe("w2HoldStage (spec item 4, by hand)", () => {
  const table: [number, string | null][] = [
    [400, "start"],
    [31, "start"],
    [15, "start"],
    [14, "14"],
    [13, "14"],
    [8, "14"],
    [7, "7"],
    [6, "7"],
    [4, "7"],
    [3, "3"],
    [2, "3"],
    [1, "1"],
    [0, "0"],
    [-1, "late-1"],
    [-7, "late-1"],
    [-8, "late-2"],
    [-14, "late-2"],
    [-15, "late-3"],
    [-21, "late-3"],
    [-22, "late-4"],
    [-28, "late-4"],
    [-29, "late-5"],
    [-30, "late-5"],
    [-31, null],
    [-32, null],
    [-332, null],
  ];
  it.each(table)("%i days left -> %s", async (daysLeft, stage) => {
    expect((await hold()).w2HoldStage(daysLeft)).toBe(stage);
  });
});

describe("dates from the calendar", () => {
  it("guard: due 2026 -> Monday 2027-02-01 (Jan 31 is a Sunday); 2025 -> 2026-02-02 (Saturday); 2024 and 2027 do not roll", () => {
    expect([2024, 2025, 2026, 2027].map(annualDueDate)).toEqual([
      "2025-01-31",
      "2026-02-02",
      "2027-02-01",
      "2028-01-31",
    ]);
  });

  // January 30 is: 2025 a Thursday, 2026 a Friday, 2027 a Saturday,
  // 2028 a Sunday, 2029 a Tuesday (2028 is a leap year, so +2 days).
  it.each([
    [2024, "2025-01-30"],
    [2025, "2026-01-30"],
    [2026, "2027-01-29"],
    [2027, "2028-01-28"],
    [2028, "2029-01-30"],
  ])("w2TargetDate(%i) -> %s", async (year, date) => {
    expect((await hold()).w2TargetDate(year)).toBe(date);
  });
});

describe("event w2_hold_warning (spec item 8)", () => {
  it("is a workflow event an admin can turn off, and only an admin sees", () => {
    expect(n.EVENT_TYPE.w2HoldWarning).toBe("w2_hold_warning");
    expect(n.WORKFLOW_EVENTS).toContain("w2_hold_warning");
    expect(n.EVENT_AUDIENCE.w2_hold_warning).toBe("admin");
    expect(n.workflowEventsFor({ isAdmin: true, employmentType: null })).toContain(
      "w2_hold_warning",
    );
    for (const employmentType of ["w2", "1099"]) {
      expect(n.workflowEventsFor({ isAdmin: false, employmentType })).not.toContain(
        "w2_hold_warning",
      );
    }
  });

  it("has its row, with the agreed copy, in the notification settings page", () => {
    const src = readFileSync(resolve(ROOT, "apps/web/src/views/my/MySettingsView.vue"), "utf8");
    expect(src).toMatch(/\bw2_hold_warning: \{/);
    const flat = src.replace(/\s+/g, " ");
    expect(flat).toContain('label: "W-2s on hold"');
    expect(flat).toContain(
      'blurb: "Reminders before and after the W-2 due date while a W-2 is on hold (admins)"',
    );
  });
});

describe("template w2HoldWarning", () => {
  it("html and text carry the due date, the days left, the number owed, every name and reason", () => {
    const r = render({
      yearReasons: ["Year reason one.", "Year reason two."],
      employees: [
        { name: "Ann Held", reasons: ["First fix sentence.", "Second fix sentence."] },
        { name: "Bob Held", reasons: ["Third fix sentence."] },
      ],
    });
    for (const body of [visible(r.html), r.text]) {
      expect(dueAs(body)).toContain("DUE");
      expect(body).toMatch(/\b13\b/);
      expect(body).toMatch(/\b37\b/);
      for (const s of [
        "Year reason one.",
        "Year reason two.",
        "Ann Held",
        "First fix sentence.",
        "Second fix sentence.",
        "Bob Held",
        "Third fix sentence.",
      ]) {
        expect(body).toContain(s);
      }
    }
  });

  it("the target date sentence is in both bodies when given, in neither when null", () => {
    const sentence =
      "Aim for Friday, January 29, 2027: a few states word their deadline a little earlier.";
    const on = render({ targetDate: "2027-01-29" });
    const off = render({ targetDate: null });
    expect([visible(on.html), on.text].map((b) => b.includes(sentence))).toEqual([true, true]);
    expect([visible(off.html), off.text].map((b) => b.includes("Aim for"))).toEqual([false, false]);
  });

  it.each([13, 1, 0, -1, -9])(
    "%i days left: singulars are right, no minus sign, nothing undefined",
    (daysLeft) => {
      const r = render({ daysLeft, owed: 1 });
      for (const body of [r.subject, visible(r.html), r.text]) {
        expect(body).not.toMatch(/undefined|\bnull\b|NaN/);
        expect(body).not.toMatch(/\b1 days\b|\b1 employees\b|\b1 W-2s\b/);
        expect(body).not.toMatch(/[-−]\d+ days?\b/);
      }
    },
  );

  it("links to the year's W-2/W-3 row (&amp; in the href); no other query string", () => {
    const r = render();
    const href = LINK.replaceAll("&", "&amp;");
    const links = hrefs(r.html);
    expect(links).toContain(href);
    expect(links.filter((h) => h.includes("?") && h !== href)).toEqual([]);
    expect(r.text).toContain(LINK);
  });

  it("escapes names and reasons in the html; the text body keeps them as typed", () => {
    const name = `Zoë <b>O"Neil</b> & <script>x()</script>`;
    const reason = `Fix ${name} now.`;
    const r = render({ yearReasons: [`Year ${name}`], employees: [{ name, reasons: [reason] }] });
    expect(r.html.toLowerCase()).not.toContain("<script");
    expect(r.html).not.toContain("<b>O");
    expect(r.html).toContain("&lt;script&gt;x()&lt;/script&gt;");
    expect(visible(r.html)).toContain(reason);
    expect(visible(r.html)).toContain(`Year ${name}`);
    expect(r.text).toContain(reason);
  });
});

/** Every W2IssueCode except box4_over_max, whose ending changes in this PR. */
const CODES = [
  "internal_mismatch",
  "negative_amount",
  "box4_without_box3",
  "box6_without_box5",
  "box4_off_rate",
  "box6_off_rate",
  "missing_state_id",
  "legacy_state_runs",
  "reconciliation_mismatch",
  "local_boxes_pending",
  "missing_state_id_zero_tax",
  "legacy_runs_without_state",
  "local_tax_md",
  "local_tax_ny",
  "exempt_reciprocity",
  "ny_all_wages",
  "period_spans_move",
  "state_id_unreadable",
  "ein_unreadable",
  "state_id_too_long",
  "ssn_unreadable",
  "address_unreadable",
];
/** sha256 of these sentences on origin/main 952a9c9. */
const SENTENCES_SHA = "71fb7fe9430238faf4342f7e96e8653e16aff8170b57d0e9173faafdea1759e0";

describe("the filing page sentences (spec item 7)", () => {
  it("guard: no other sentence changes", async () => {
    const web = await webIssues();
    const all = CODES.map((code) =>
      web.w2IssueText(
        { code, severity: "block", state: "CA", date: "2026-07-01" },
        { legalName: "Ann Held", year: 2026 },
      ),
    );
    all.push(web.missingTaxConfigText(2026), web.formNotAvailableText(2026));
    expect(all.every((s) => s.length > 20)).toBe(true);
    expect(createHash("sha256").update(all.join("\n")).digest("hex")).toBe(SENTENCES_SHA);
  });

  it("box4_over_max ends with this W-2, not every W-2", async () => {
    expect(await pageSentence({ code: "box4_over_max" }, "Ann Held")).toBe(
      "More Social Security tax was withheld from this employee than the yearly limit allows. Their W-2 is on hold so it doesn't go out wrong. Contact support to fix it before you hand out this W-2.",
    );
  });

  it("each sentence is written once, in packages/shared", () => {
    const read = (dir: string): string =>
      readdirSync(resolve(ROOT, dir), { recursive: true, encoding: "utf8" })
        .filter((f) => /\.(?:ts|vue)$/.test(f))
        .map((f) => readFileSync(resolve(ROOT, dir, f), "utf8"))
        .join("\n");
    const phrases = [
      "It's too long to fit in box 15 of the W-2", // ISSUE_TEXT
      "federal tax settings haven't been added yet", // missingTaxConfigText
      "W-2 form isn't in the app yet", // formNotAvailableText
    ];
    const found = (dir: string) => {
      const src = read(dir);
      return phrases.map((p) => src.includes(p));
    };
    expect(found("packages/shared/src")).toEqual([true, true, true]);
    for (const dir of ["apps/web/src", "apps/server/src", "packages/notifications/src"]) {
      expect(found(dir), dir).toEqual([false, false, false]);
    }
  });
});

describe("the filing page banner w2BlockedText", () => {
  const ON_HOLD = `Some 2026 W-2s are on hold. You'll find them under "W-2s that need attention" below.`;
  const OK_TO_PRINT = `${ON_HOLD} Until every one is fixed, you can't download the W-3 or record this filing, so don't file yet. You can still print and hand out any 2026 W-2 that isn't on hold.`;
  const WAIT = `${ON_HOLD} Until every one is fixed, you can't download the W-3 or record this filing. Don't file yet, and contact support before you hand out any 2026 W-2s.`;
  const NOTICE = {
    // PAY-222 part 2: with the year waiting for support, nobody has been emailed yet.
    no: `Employees haven't been told their 2026 W-2s are ready. We'll email the employees who get their W-2 online once this is fixed.`,
    // PAY-222 part 2 (R1): otherwise only the held employees wait for the email.
    held: "Employees whose W-2 is on hold get our email once the hold is fixed. We email the others who have a login. Anyone who didn't choose online W-2s, or has no login, needs a printed copy from you.",
    yes: `Employees already got the "your W-2 is ready" email for 2026. Anyone whose W-2 is on hold can't download it until it's fixed, so fix the items below soon.`,
  };
  const banner = async (notified: boolean, today: string, waitAll: boolean) =>
    dueAs(
      (await webIssues()).w2BlockedText(2026, notified, undefined, {
        dueDate: "2027-02-01",
        today,
        waitAll,
      }),
    );

  it.each([
    ["2027-01-20", "They're due to employees by DUE."],
    ["2027-02-01", "They're due to employees by DUE."],
    ["2027-02-02", "They were due to employees by DUE."],
  ])("a W-2 is held, on %s: the others can go out; %s", async (today, due) => {
    expect(await banner(false, today, false)).toBe(`${OK_TO_PRINT} ${due} ${NOTICE.held}`);
    expect(await banner(true, today, false)).toBe(`${OK_TO_PRINT} ${due} ${NOTICE.yes}`);
  });

  it("the other W-2s are unproven: contact support before handing out any", async () => {
    expect(await banner(false, "2027-01-20", true)).toBe(`${WAIT} ${NOTICE.no}`);
    expect(await banner(true, "2027-02-02", true)).toBe(`${WAIT} ${NOTICE.yes}`);
  });

  it("guard: the year-level-only banner does not change", async () => {
    const web = await webIssues();
    const body = `The California tax on your 2026 W-2s doesn't match your issued pay runs. Until that's fixed, you can't download the W-3 or record this filing. Each W-2 can still be downloaded, but don't file or hand out 2026 W-2s yet. You'll find the details under "W-2s that need attention" below.`;
    const opts = { dueDate: "2027-02-01", today: "2027-01-20", waitAll: true };
    expect(web.w2BlockedText(2026, false, "California", opts)).toBe(
      `${body} Employees haven't been told their 2026 W-2s are ready. We'll email the employees who get their W-2 online once this is fixed.`,
    );
    expect(web.w2BlockedText(2026, true, "California", opts)).toBe(
      `${body} Employees already got the "your W-2 is ready" email for 2026 and can still download their W-2s, so contact support soon.`,
    );
  });

  it("the filing page passes the due date and the wait-for-support case", () => {
    const src = readFileSync(
      resolve(ROOT, "apps/web/src/views/admin/AdminFilingDetailView.vue"),
      "utf8",
    );
    const call = /w2BlockedText\([\s\S]{0,500}?\}\}/.exec(src)?.[0] ?? "";
    expect(call).not.toBe("");
    expect(src).toMatch(/\bwaitAll\b/);
    expect(src).toMatch(/dueDate: (?:filing|props|row)[\w.?!]*dueDate/);
  });
});

describe("sendAdminEmailOnce (spec item 5)", () => {
  it("is exported by notify/admins.ts; auto-issue.ts keeps no copy", async () => {
    const admins = (await import("../src/notify/admins.js")) as Record<string, unknown>;
    expect(typeof admins.sendAdminEmailOnce).toBe("function");
    const src = readFileSync(resolve(ROOT, "apps/server/src/payroll/auto-issue.ts"), "utf8");
    expect(src).not.toMatch(/function sendAdminEmailOnce/);
  });
});
