/**
 * PAY-316 PR 2 — what an employee reads (contract E; copy 4.1 to 4.3 and 5.7):
 * one text for every W-2 that isn't ready, nothing that promises a W-2, and the
 * message after agreeing. payroll-calc-auditor, fail-first on cd998872. The
 * pages are really rendered (pay-316-pr2-page.ts). The implementer may not edit
 * this file. Synthetic data only. "guard:" = green before the change too.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { EMPLOYEE, notReady } from "./pay-316-pr2-copy.js";
import { FORMER_PAGE, PAYSLIPS_PAGE, today } from "./pay-316-pr2-fixtures.js";
import {
  all,
  byId,
  type El,
  openPages,
  type Page,
  type Pages,
  pressable,
  text,
  type Toast,
} from "./pay-316-pr2-page.js";

let pages: Pages;
beforeAll(async () => {
  pages = await openPages();
});
afterAll(async () => pages.close());
beforeEach(() => today("2027-01-25"));
afterEach(() => {
  vi.useRealTimers();
});

const COMPANY = "Example Corp";
const CONTACT = {
  name: "Casey Contact",
  phone: "555-0100",
  email: "w2@example.com",
  mailingAddress: {
    line1: "1 Fixture Way",
    city: "Austin",
    state: "TX",
    zip: "78701",
    country: "US",
  },
};
type State = "not ready" | "online" | "paper";
const year = (y: number, state: State) => ({
  year: y,
  availableOn: `${y + 1}-01-01`,
  ready: state !== "not ready",
  corrected: false,
  downloadable: state === "online",
  formCount: state === "not ready" ? null : 1,
  accessThrough: `${y + 1}-10-15`,
  versions: [],
});
type Year = ReturnType<typeof year>;
interface Mine {
  w2s: Year[];
  upcomingYear?: number | null;
}
const consent = (consented: boolean) => ({
  consented,
  outdated: false,
  consentedAt: consented ? "2027-01-06T11:00:00Z" : null,
  withdrawnAt: null,
  consentedVersion: consented ? "2026-10" : null,
  disclosureVersion: "2026-10",
  disclosures: ["Paper is the default: a synthetic term."],
  contactReady: true,
  contact: CONTACT,
  companyName: COMPANY,
});

/** The Payslips page; `after` is the list once the employee has agreed. */
function payslips(before: Mine, agreed: boolean, after: Mine = before): Promise<Page> {
  let list = before;
  return pages.show(PAYSLIPS_PAGE, {
    fetch: (path, { method }) => {
      if (path === "/api/my/w2") return { status: 200, body: { upcomingYear: null, ...list } };
      if (path === "/api/my/w2/consent" && method === "POST") list = after;
      if (path === "/api/my/w2/consent")
        return { status: 200, body: consent(agreed || method === "POST") };
      return { status: 200, body: { payslips: [] } };
    },
  });
}
const rowsOf = (p: Page): El[] =>
  all(p.root, (e) =>
    String(e.props.class ?? "")
      .split(" ")
      .includes("w2-row"),
  );

describe("a W-2 that isn't ready", () => {
  it.each([
    ["agreed to online W-2s", true],
    ["on paper", false],
  ])("%s: the year, and the one text", async (_n, agreed) => {
    const p = await payslips({ w2s: [year(2026, "not ready")] }, agreed);
    expect(rowsOf(p).map(text)).toEqual([`2026 W-2 ${notReady(2026)}`]);
  });

  it("nothing on the page says it is available, being finished, or coming", async () => {
    const p = await payslips({ w2s: [year(2026, "not ready")] }, true);
    expect(text(p.root)).not.toMatch(
      /available since|still finishing|check back|isn't ready|we'll email you/i,
    );
  });

  it("the page of a former employee: the same text", async () => {
    const p = await pages.show(FORMER_PAGE, {
      fetch: () => ({
        status: 200,
        body: {
          w2s: [year(2026, "not ready")],
          upcomingYear: null,
          former: { companyName: COMPANY, contact: CONTACT },
        },
      }),
    });
    const [shown] = rowsOf(p).map(text);
    expect(shown).toContain(notReady(2026));
    expect(shown).not.toMatch(/still finishing|check back/i);
  });
});

describe("a W-2 that is ready", () => {
  it("guard: online: since when, and the download", async () => {
    const p = await payslips({ w2s: [year(2026, "online")] }, true);
    const [shown] = rowsOf(p).map(text);
    expect(shown).toMatch(/^2026 W-2 · available since 1 Jan 2027/);
    expect(shown).toMatch(/Download PDF$/);
  });

  it("on paper, with the terms below: no promise that this one goes online", async () => {
    const p = await payslips({ w2s: [year(2026, "paper")] }, false);
    const [shown] = rowsOf(p).map(text);
    expect(shown).toContain(EMPLOYEE.paper(COMPANY));
    expect(shown).not.toContain("To get it online instead");
  });
});

describe("the message after agreeing", () => {
  async function agree(after: Mine): Promise<Toast[]> {
    const p = await payslips({ w2s: [year(2026, "paper")] }, false, after);
    await p.type(byId(p.root, "w2AccessCode"), "ABC123");
    await p.press(pressable(p.root, "I agree to get my W-2s online")[0]);
    expect(p.toasts).toHaveLength(1);
    return p.toasts;
  }
  const sticky = (detail: string): Toast[] => [
    { severity: "info", summary: EMPLOYEE.saved, detail },
  ];

  it("guard: every W-2 can be downloaded", async () => {
    expect(await agree({ w2s: [year(2026, "online"), year(2025, "online")] })).toEqual([
      {
        severity: "success",
        summary: "You'll get your W-2s online",
        detail: "Your W-2s are ready to download below.",
        life: 3500,
      },
    ]);
  });

  it("guard: no W-2 yet, only a coming year", async () => {
    expect(await agree({ w2s: [], upcomingYear: 2027 })).toEqual([
      {
        severity: "success",
        summary: "You'll get your W-2s online",
        detail: "We'll email you when your 2027 W-2 is posted.",
        life: 3500,
      },
    ]);
  });

  it("the only W-2 isn't ready: it stays until closed", async () => {
    expect(await agree({ w2s: [year(2026, "not ready")] })).toEqual(sticky(notReady(2026)));
  });

  it("one isn't ready, another can be downloaded", async () => {
    expect(await agree({ w2s: [year(2026, "not ready"), year(2025, "online")] })).toEqual(
      sticky(`${notReady(2026)} ${EMPLOYEE.others}`),
    );
  });

  it.each([
    [2026, 2025],
    [2025, 2026],
  ])("several aren't ready, listed %i then %i: newest first (W7)", async (one, two) => {
    expect(await agree({ w2s: [year(one, "not ready"), year(two, "not ready")] })).toEqual(
      sticky(EMPLOYEE.several("2026 and 2025")),
    );
  });

  it("not ready, and a coming year: no promise of an email", async () => {
    expect(await agree({ w2s: [year(2026, "not ready")], upcomingYear: 2027 })).toEqual(
      sticky(notReady(2026)),
    );
  });
});
