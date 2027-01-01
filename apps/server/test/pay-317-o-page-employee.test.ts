/**
 * PAY-317 M2, test 36 — the employee's own page: that the employer recorded
 * giving them a paper W-2, and when; on the Payslips page and on the page of a
 * former employee. Independent test author, fail-first; strings in
 * pay-317-o-page-copy.ts. The implementer may not edit this file. Synthetic data
 * only.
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
} from "./pay-316-pr2-page.js";
import * as O from "./pay-317-o-page-copy.js";

let pages: Pages;
beforeAll(async () => {
  pages = await openPages();
});
afterAll(async () => pages.close());
beforeEach(() => today("2027-02-01"));
afterEach(() => {
  vi.useRealTimers();
});

const COMPANY = "Example Corp";
const CONTACT = {
  name: "Casey Contact",
  phone: "555-0100",
  email: "w2@example.com",
  mailingAddress: null,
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
interface Mine {
  w2s: ReturnType<typeof year>[];
  ownCopyGiven?: { year: number; on: string }[];
}
const GIVEN = [{ year: 2026, on: "2027-01-20" }];
const ON = "January 20, 2027";
const TOLD = O.T180(COMPANY, ON);
const BESIDE = O.T220(COMPANY, ON);
const REPLACES = /This replaces any earlier 2026 W-2|Use this one for your tax return/;

function payslips(list: Mine, agreed = false, companyName: string | null = COMPANY): Promise<Page> {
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
    companyName,
  });
  return pages.show(PAYSLIPS_PAGE, {
    fetch: (path, { method }) => {
      if (path === "/api/my/w2") return { status: 200, body: { upcomingYear: null, ...list } };
      if (path === "/api/my/w2/consent")
        return { status: 200, body: consent(agreed || method === "POST") };
      return { status: 200, body: { payslips: [] } };
    },
  });
}
const formerPage = (list: Mine): Promise<Page> =>
  pages.show(FORMER_PAGE, {
    fetch: () => ({
      status: 200,
      body: { upcomingYear: null, former: { companyName: COMPANY, contact: CONTACT }, ...list },
    }),
  });
const rowsOf = (p: Page): El[] =>
  all(p.root, (e) =>
    String(e.props.class ?? "")
      .split(" ")
      .includes("w2-row"),
  );
const rowTexts = (p: Page): string[] => rowsOf(p).map(text);
/** T220 is the last text of the only row, in normal type, and the button's description. */
function besideDownload(p: Page): void {
  const [shown = ""] = rowTexts(p);
  expect(shown.endsWith(`${BESIDE} Download PDF`)).toBe(true);
  for (const other of [TOLD, O.T181()]) expect(shown).not.toContain(other);
  const holders = all(p.root, (e) => text(e) === BESIDE);
  for (const e of holders) expect(String(e.props.class ?? "")).not.toMatch(/\bmuted\b/);
  const links = all(p.root, (e) => /^(a|button)$/.test(e.tag) && text(e) === "Download PDF");
  const ids = links.flatMap((e) => String(e.props["aria-describedby"] ?? "").split(" "));
  expect(ids.map((id) => text(byId(p.root, id)))).toContain(BESIDE);
}

describe("O. 36. the Payslips page", () => {
  it("it can be downloaded: the row as before, and that there is a paper one last, said with the button", async () => {
    const p = await payslips({ w2s: [year(2026, "online")], ownCopyGiven: GIVEN }, true);
    const [shown = ""] = rowTexts(p);
    expect(shown).toMatch(/^2026 W-2 · available since 1 Jan 2027/);
    besideDownload(p);
  });

  it("the download is a corrected one: its label stays, and nobody says which W-2 to use", async () => {
    const w2 = { ...year(2026, "online"), corrected: true };
    const p = await payslips({ w2s: [w2], ownCopyGiven: GIVEN }, true);
    const [shown = ""] = rowTexts(p);
    expect(shown).toContain("2026 W-2 (CORRECTED)");
    expect(shown).toContain(BESIDE);
    expect(shown).not.toMatch(REPLACES);
    const before = await payslips({ w2s: [w2], ownCopyGiven: [] }, true);
    expect(rowTexts(before)[0]).toMatch(REPLACES);
  });

  it("on paper: it was given, so nobody says that it will be; the terms stay", async () => {
    const p = await payslips({ w2s: [year(2026, "paper")], ownCopyGiven: GIVEN });
    const [shown = ""] = rowTexts(p);
    expect(shown.endsWith(`${O.T181()} ${TOLD}`)).toBe(true);
    expect(shown).not.toContain("will give you this W-2 on paper");
    expect(pressable(p.root, "I agree to get my W-2s online")).toHaveLength(1);
  });

  it("it isn't ready: it can't be downloaded here, and it was given; no message box", async () => {
    const p = await payslips({ w2s: [year(2026, "not ready")], ownCopyGiven: GIVEN });
    expect(rowTexts(p)).toEqual([`2026 W-2 ${O.T181()} ${TOLD}`]);
    expect(all(rowsOf(p)[0] as El, (e) => e.props.severity !== undefined)).toEqual([]);
    expect(text(p.root)).not.toContain(notReady(2026));
  });

  it("the year isn't in the list: a row of its own, newest first", async () => {
    const list = {
      w2s: [year(2025, "online")],
      ownCopyGiven: [...GIVEN, { year: 2024, on: "2025-01-20" }],
    };
    const shown = rowTexts(await payslips(list, true));
    expect(shown).toHaveLength(3);
    expect(shown[0]).toBe(`2026 W-2 ${TOLD}`);
    expect(shown[1]).toMatch(/^2025 W-2 · available since/);
    expect(shown[2]).toBe(`2024 W-2 ${O.T180(COMPANY, "January 20, 2025", 2024)}`);
  });

  it("no year in the list at all: the card shows for it", async () => {
    const p = await payslips({ w2s: [], ownCopyGiven: GIVEN });
    expect(rowTexts(p)).toEqual([`2026 W-2 ${TOLD}`]);
  });

  it("the company's name isn't on file", async () => {
    const p = await payslips({ w2s: [], ownCopyGiven: GIVEN }, false, null);
    expect(rowTexts(p)).toEqual([`2026 W-2 ${O.T180(null, ON)}`]);
  });

  it("normal text, not muted, and plain", async () => {
    const p = await payslips({ w2s: [], ownCopyGiven: GIVEN });
    const holders = all(p.root, (e) => text(e) === TOLD);
    expect(holders.length).toBeGreaterThan(0);
    for (const e of holders) {
      expect(String(e.props.class ?? "")).not.toMatch(/\bmuted\b/);
      expect(e.props.role).toBeUndefined();
    }
  });

  it.each([
    ["an empty list", { ownCopyGiven: [] }],
    ["an older server", {}],
  ] as [string, Partial<Mine>][])("guard: nothing recorded, %s: as before", async (_n, more) => {
    const p = await payslips({ w2s: [year(2026, "not ready")], ...more });
    expect(rowTexts(p)).toEqual([`2026 W-2 ${notReady(2026)}`]);
  });

  describe("the message after agreeing", () => {
    async function agree(list: Mine) {
      const p = await payslips(list);
      await p.type(byId(p.root, "w2AccessCode"), "ABC123");
      await p.press(pressable(p.root, "I agree to get my W-2s online")[0]);
      expect(p.toasts).toHaveLength(1);
      return p.toasts[0];
    }
    it("a year that was given isn't among those to ask about", async () => {
      const w2s = [year(2026, "not ready"), year(2025, "online")];
      expect(JSON.stringify(await agree({ w2s, ownCopyGiven: GIVEN }))).not.toMatch(
        /2026|ask your employer/,
      );
    });
    it("another year still is", async () => {
      const w2s = [year(2026, "not ready"), year(2025, "not ready")];
      const toast = await agree({ w2s, ownCopyGiven: GIVEN });
      expect(toast).toMatchObject({ summary: EMPLOYEE.saved, detail: notReady(2025) });
    });
  });
});

describe("O. 36. the page of a former employee", () => {
  it("it can be downloaded: the last day stays, then the paper one; nobody says which W-2 to use", async () => {
    const w2 = { ...year(2026, "online"), corrected: true };
    const p = await formerPage({ w2s: [w2], ownCopyGiven: GIVEN });
    expect(rowTexts(p)[0]).toContain("Available here through October 15, 2027.");
    expect(rowTexts(p)[0]).not.toMatch(REPLACES);
    besideDownload(p);
  });

  it.each(["not ready", "paper"] as State[])(
    "it can't be (%s): that line in place of the others, and no last day",
    async (state) => {
      const p = await formerPage({ w2s: [year(2026, state)], ownCopyGiven: GIVEN });
      expect(rowTexts(p)).toEqual([`2026 W-2 ${O.T181()} ${TOLD}`]);
      expect(text(p.root)).not.toMatch(/is being updated|Please ask your employer/);
      expect(text(p.root)).toContain("Questions or need a paper copy? Contact Casey Contact");
    },
  );

  it("no W-2 online any more: that sentence stays, and the row comes below it", async () => {
    const shown = text((await formerPage({ w2s: [], ownCopyGiven: GIVEN })).root);
    const none = "There are no W-2s to download here right now.";
    expect(shown).toContain(none);
    expect(shown.indexOf(TOLD)).toBeGreaterThan(shown.indexOf(none));
  });

  it("guard: nothing recorded: as before", async () => {
    const p = await formerPage({ w2s: [year(2026, "paper")], ownCopyGiven: [] });
    expect(rowTexts(p)[0]).toContain("Available here through October 15, 2027.");
    expect(rowTexts(p)[0]).toContain("is being updated");
  });
});
