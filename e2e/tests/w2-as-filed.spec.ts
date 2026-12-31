/**
 * PAY-317: print a filed year's W-2 as it was filed, and record that it was
 * given. In a real browser, on a desktop and on a phone: one button per
 * employee, the two windows by keyboard and mouse, the date typed by hand, the
 * focus, and what fits on the screen. The lists and the answers are made here,
 * so nothing is saved. Texts: pay-317-m1-ux.md. Synthetic data only.
 */

import { type Browser, expect, type Locator, type Page, test } from "@playwright/test";
import { LIVE_QA, loadEphemeralState, newAuthedPage } from "./qa.js";
import { fits, lowestContrast } from "./support/look.js";

const FILING = 990317;
const PRINT = 4711;
const PAT = { employeeId: 1, legalName: "Pat Paper" };
const ANN = { employeeId: 2, legalName: "Ann Online" };
const SAM = { employeeId: 3, legalName: "Sam Ortiz" };
type Who = typeof PAT;

const PRINT_BUTTON = "Print W-2 as filed";
const MARK_BUTTON = "Mark given on paper";
const PRINTS_FILED = "This prints the details we recorded as filed, not today's.";
const SAME = "Does the W-2 you filed show the same?";
const EMPTY =
  "Were boxes 7 to 14 and boxes 18 to 20 empty on the W-2 you filed, with nothing checked in box 13?";
const CONFIRM = "Confirm and make the PDF";
const DATE = "Date you handed it over or mailed it";
const TRUE_COPY =
  "I gave or mailed Pat Paper copies B, C and 2. They have the name, Social Security number, EIN, amounts and state boxes that I filed.";
const GIVEN = "Yes, it's been given";
const EXAMPLE = "Year-month-day, for example 2027-01-20";
const FUTURE = "This date is in the future. Enter the day you handed it over or mailed it.";
const TOO_EARLY = "You printed this W-2 here on January 14, 2027. Enter that date or a later one.";
const LOST_COPY =
  "Did Pat Paper lose the copy you gave them? Write REISSUED STATEMENT on the new copies B, C and 2 before you hand them over.";

const row = (who: Who, more: object = {}) => ({
  ...who,
  box1Wages: "6123.47",
  box2FederalWithheld: "1222.58",
  box3SsWages: "6123.47",
  box4SsTax: "379.66",
  box5MedicareWages: "6123.47",
  box6MedicareTax: "88.79",
  stateLines: [],
  localLines: [],
  formCount: 1,
  issues: [],
  blocked: false,
  consented: false,
  consentOutdated: false,
  corrected: false,
  correctionToFurnish: false,
  furnished: "none",
  furnishedOn: null,
  versions: [],
  ...more,
});
const ASK = ["same_figures", "no_other_state", "nothing_in_7_to_14", "nothing_in_18_to_20"];
const offer = (who: Who, more: object = {}) => ({
  ...who,
  now: "differs",
  revision: 1,
  canPrint: true,
  corrected: false,
  ask: ASK,
  ...more,
});
const DIFFERS = { filedMismatch: "differs" };
/** Pat is on paper, Ann is named in the note, Sam has no W-2 now. */
const lists = () => ({
  einNotRecorded: false,
  w2s: [row(PAT, DIFFERS), row(ANN, { ...DIFFERS, consented: true })],
  notSent: [{ ...ANN, reason: "differs", noW2Now: false }],
  asFiled: [offer(ANN), offer(PAT), offer(SAM, { now: "no_w2_now" })] as object[],
  givenAsFiled: [] as object[],
  givenDiffers: [] as object[],
});
const printed = {
  print: { id: PRINT, on: "2027-01-25", earliest: "2027-01-14", corrected: false },
};
const place = (line1: string) => ({
  line1,
  city: "Austin",
  state: "TX",
  zip: "78701",
  country: "US",
});
const DETAILS = {
  revision: 1,
  corrected: false,
  ask: ASK,
  legalName: PAT.legalName,
  ssnMasked: "••••0017",
  einMasked: "••••4321",
  boxes: {
    box1Wages: "5123.47",
    box2FederalWithheld: "611.29",
    box3SsWages: "5123.47",
    box4SsTax: "317.66",
    box5MedicareWages: "5123.47",
    box6MedicareTax: "74.29",
  },
  stateLines: [],
  formCount: 1,
  employeeAddress: place("1 Long Synthetic Address With Many Words And NoBreaksInThisVeryLongPart"),
  employer: { name: "Example Corp", address: place("9 Sample Street") },
};

interface World {
  list: ReturnType<typeof lists>;
  /** The bodies that were sent, by route. */
  sent: { path: string; body: unknown }[];
}
/** The filing page on January 25, 2027, at this width. */
async function openFiling(browser: Browser, width: number): Promise<{ page: Page; w: World }> {
  test.skip(LIVE_QA, "live QA is read-only (spec 14 §3)");
  const state = loadEphemeralState();
  test.skip(!state, "ephemeral state missing — run the journeys first");
  if (!state) throw new Error("unreachable");
  const page = await newAuthedPage(browser, state.admin);
  const w: World = { list: lists(), sent: [] };
  await page.route("**/api/admin/annual-forms/w2?*", (route) =>
    route.fulfill({
      json: {
        year: 2026,
        available: true,
        availableOn: "2027-01-01",
        formAvailable: true,
        yearIssues: [],
        notified: true,
        stateChecks: [],
        stateNumberGiven: [],
        reconsentNeeded: 0,
        contactReady: true,
        undeliveredNotices: [],
        formerEmployeeAccess: [],
        recomputeSafe: false,
        ...w.list,
      },
    }),
  );
  await page.route("**/api/admin/annual-forms/w2/*/as-filed?*", (route) =>
    route.fulfill({ json: DETAILS }),
  );
  for (const [path, status, json] of [
    ["prints", 201, { printId: PRINT, corrected: false }],
    ["given-on-paper", 200, { furnished: "paper", corrected: false }],
  ] as const) {
    await page.route(`**/api/admin/annual-forms/w2/*/as-filed/${path}?*`, (route) => {
      const { pathname, search } = new URL(route.request().url());
      w.sent.push({ path: `${pathname}${search}`, body: route.request().postDataJSON() });
      return route.fulfill({ status, json });
    });
  }
  await page.route(`**/api/admin/tax-filings/${FILING}/attachments**`, (route) =>
    route.fulfill({ json: { attachments: [] } }),
  );
  await page.route(`**/api/admin/tax-filings/${FILING}`, (route) =>
    route.fulfill({
      json: {
        filing: {
          id: FILING,
          formType: "w2_w3",
          year: 2026,
          quarter: 0,
          dueDate: "2027-02-01",
          status: "filed",
          worksheet: null,
          worksheetHash: null,
          fractionsOfCents: "0.00",
          filedOn: "2027-01-12",
          filingMethod: "efile",
          filingReference: null,
          remindersSent: [],
          createdAt: null,
          updatedAt: null,
        },
        adjustments: [],
        corrections: [],
      },
    }),
  );
  await page.clock.setFixedTime(new Date("2027-01-25T11:00:00Z"));
  await page.setViewportSize({ width, height: 700 });
  await page.goto(`/admin/filings/${FILING}`);
  await expect(page.getByRole("heading", { name: "Employee W-2s" })).toBeVisible();
  return { page, w };
}

const box = async (el: Locator) => {
  const found = await el.boundingBox();
  if (!found) throw new Error("not shown");
  return found;
};
/** What can be seen of this text; the page may hold a second copy for the other widths. */
const shown = (page: Page, text: string) => page.getByText(text).filter({ visible: true });
const dialog = (page: Page, name: string) => page.getByRole("dialog", { name });
const printButton = (page: Page, who: Who) =>
  page.getByRole("button", { name: `${PRINT_BUTTON}: ${who.legalName}` });
const markButton = (page: Page, who: Who) =>
  page.getByRole("button", { name: `${MARK_BUTTON}: ${who.legalName}` });
/** Everything in the window can be read and reached at this width. */
async function readable(page: Page, d: Locator, width: number): Promise<void> {
  await expect(d).not.toHaveClass(/p-dialog-enter-active/);
  await fits(page, d, width);
  // The buttons have the colours of the theme.
  expect(await lowestContrast(d.locator(".p-dialog-content"))).toBeGreaterThanOrEqual(4.5);
}
/** On a phone the buttons are full width, and the main one is on top. */
async function stacked(main: Locator, other: Locator, d: Locator): Promise<void> {
  const [a, b, whole] = [await box(main), await box(other), await box(d)];
  expect(a.y + a.height).toBeLessThanOrEqual(b.y + 1);
  for (const { width, height } of [a, b]) {
    expect(width).toBeGreaterThan(whole.width * 0.8);
    expect(height).toBeGreaterThanOrEqual(43.5);
  }
}

for (const width of [1280, 375]) {
  const phone = width < 576;

  test(`print a W-2 as it was filed, give it and record it, at ${width} px`, async ({
    browser,
  }) => {
    const { page, w } = await openFiling(browser, width);
    try {
      // One button per employee, also for a screen reader and the Tab key.
      for (const who of [PAT, ANN, SAM]) await expect(printButton(page, who)).toHaveCount(1);
      await expect(printButton(page, PAT)).toHaveAccessibleDescription(PRINTS_FILED);
      const cell = page.locator("td").filter({ has: printButton(page, PAT) });
      await expect(cell.getByText("Download Copy D")).toHaveCount(1);
      await expect(cell.getByText(PRINTS_FILED)).toBeVisible();

      await printButton(page, PAT).click();
      const compare = dialog(page, "Print Pat Paper's 2026 W-2 as filed");
      await expect(compare.getByRole("heading", { level: 2 })).toBeFocused();
      await readable(page, compare, width);
      await expect(compare.getByRole("definition").filter({ hasText: "$5,123.47" })).toHaveCount(3);
      if (phone) {
        const [term, value] = [compare.locator("dt").first(), compare.locator("dd").first()];
        const at = await box(term);
        expect(at.y + at.height).toBeLessThanOrEqual((await box(value)).y + 1);
        await stacked(
          compare.getByRole("button", { name: CONFIRM }),
          compare.getByRole("button", { name: "Cancel" }),
          compare,
        );
      }

      // Nothing is chosen yet: the first question asks for an answer.
      await compare.getByRole("button", { name: CONFIRM }).click();
      const same = compare.getByRole("radiogroup", { name: SAME });
      const empty = compare.getByRole("radiogroup", { name: EMPTY });
      await expect(same).toHaveAccessibleDescription(/Choose an answer\.$/);
      const yes = same.getByRole("radio", { name: "Yes, all of it is the same" });
      await expect(yes).toBeFocused();
      for (const label of await compare.locator("label").all())
        expect((await box(label)).height).toBeGreaterThanOrEqual(43.5);
      await page.keyboard.press("Space");
      await expect(yes).toBeChecked();
      await expect(yes).toBeFocused();

      // Not sure: what to do comes into view, and there is nothing to confirm.
      await empty.getByRole("radio", { name: "I'm not sure" }).check();
      await expect(
        compare.getByText(/^Nothing was printed\. Find the W-2 you filed/),
      ).toBeInViewport();
      await expect(compare.getByRole("button", { name: CONFIRM })).toHaveCount(0);
      await fits(page, compare, width);
      expect(w.sent).toEqual([]);
      await empty.getByRole("radio", { name: "Yes, they were empty" }).check();
      await compare.getByRole("button", { name: CONFIRM }).click();

      const ready = dialog(page, "Pat Paper's W-2 is ready to print");
      await expect(ready.getByRole("heading", { level: 2 })).toBeFocused();
      await readable(page, ready, width);
      const link = ready.getByRole("link", { name: /^Open the PDF\s*\(opens in a new tab\)$/ });
      await expect(link).toHaveAttribute("target", "_blank");
      const href = new URL((await link.getAttribute("href")) ?? "", page.url());
      expect(href.pathname).toBe("/api/admin/annual-forms/w2/1/as-filed/print-packet");
      expect(href.searchParams.get("print")).toBe(String(PRINT));
      w.list.asFiled = [offer(ANN), offer(PAT, printed), offer(SAM, { now: "no_w2_now" })];
      await ready.getByRole("button", { name: "Close" }).last().click();

      await expect(markButton(page, PAT)).toHaveCount(1);
      await expect(markButton(page, PAT)).toBeFocused();
      await expect(
        shown(page, "Printed as filed 25 Jan 2027. Not marked as given yet"),
      ).toHaveCount(1);

      await page.keyboard.press("Enter");
      const mark = dialog(page, "Mark Pat Paper's 2026 W-2 as given?");
      await expect(mark.getByRole("heading", { level: 2 })).toBeFocused();
      await readable(page, mark, width);
      const date = mark.getByLabel(DATE, { exact: true });
      await expect(date).toHaveValue("");
      await expect(date).toHaveAccessibleDescription(new RegExp(EXAMPLE));
      await mark.getByRole("checkbox", { name: TRUE_COPY }).check();
      const give = mark.getByRole("button", { name: GIVEN });
      for (const [typed, error] of [
        ["2027-01-26", FUTURE],
        ["2027-01-13", TOO_EARLY],
      ] as const) {
        await date.fill(typed);
        await page.keyboard.press("Tab");
        await give.click();
        await expect(mark.getByText(error)).toBeVisible();
        await expect(date).toHaveAccessibleDescription(new RegExp(`${error}$`));
        await expect(date).toHaveAttribute("aria-invalid", "true");
        await expect(date).toBeFocused();
      }
      await fits(page, mark, width);
      await date.fill("2027-01-20");
      await page.keyboard.press("Tab");
      w.list.asFiled = [offer(ANN), offer(SAM, { now: "no_w2_now" })];
      w.list.givenAsFiled = [
        {
          ...PAT,
          noW2Now: false,
          on: "2027-01-20",
          corrected: false,
          differsNow: true,
          recordChanged: false,
        },
      ];
      w.list.w2s[0] = row(PAT, { furnished: "paper", furnishedOn: "2027-01-20" });
      await give.click();

      await expect(mark).toHaveCount(0);
      await expect(page.getByText("Pat Paper's 2026 W-2 is marked as given.")).toBeVisible();
      await expect(page.getByRole("heading", { name: "Employee W-2s" })).toBeFocused();
      await expect(shown(page, "Given on paper 20 Jan 2027, as filed")).toHaveCount(1);
      await expect(printButton(page, PAT)).toHaveCount(0);
      const again = page.getByRole("link", { name: "Print this copy again: Pat Paper" });
      await expect(again).toHaveCount(1);
      await expect(again).toHaveAccessibleDescription(LOST_COPY);
      expect(w.sent).toEqual([
        {
          path: "/api/admin/annual-forms/w2/1/as-filed/prints?year=2026",
          body: { revision: 1, confirmed: expect.arrayContaining(ASK), textVersion: 1 },
        },
        {
          path: "/api/admin/annual-forms/w2/1/as-filed/given-on-paper?year=2026",
          body: {
            printId: PRINT,
            handedOn: "2027-01-20",
            confirmed: ["copies_as_filed"],
            textVersion: 1,
          },
        },
      ]);
    } finally {
      await page.close();
    }
  });

  test(`the message for somebody without a W-2 now, and the one above the list, at ${width} px`, async ({
    browser,
  }) => {
    const { page, w } = await openFiling(browser, width);
    try {
      w.list = {
        ...lists(),
        w2s: [row(PAT, { ...DIFFERS, furnished: "paper", furnishedOn: "2027-01-08" })],
        notSent: [],
        asFiled: [offer(SAM, { now: "no_w2_now", ...printed })],
        givenDiffers: [
          { employeeId: PAT.employeeId, has: "filed", bounced: false, canReprint: false },
        ],
      };
      await page.reload();
      const apart = page.getByRole("note", { name: "Not in the W-2 list below" });
      const about = page.getByRole("note").filter({ hasText: "call SSA at 800-772-6270" });
      for (const el of [apart, about]) {
        await expect(el).toHaveCount(1);
        await expect(el).toHaveAttribute("aria-live", "off");
        await fits(page, el, width);
        for (const text of await el.locator("p").all())
          expect(await lowestContrast(text)).toBeGreaterThanOrEqual(4.5);
      }
      for (const b of [printButton(page, SAM), markButton(page, SAM)]) {
        await expect(b).toHaveCount(1);
        if (phone) expect((await box(b)).width).toBeGreaterThan((await box(apart)).width * 0.8);
      }
      // The text about her W-2 shows once at each width.
      const text = page.getByText(
        /^The W-2 here is different from the one you filed, so don't give it out\./,
      );
      await expect(text.filter({ visible: true })).toHaveCount(1);
      await printButton(page, SAM).focus();
      await page.keyboard.press("Enter");
      const d = page.getByRole("dialog");
      await expect(d.getByRole("heading", { level: 2 })).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(d).toHaveCount(0);
      await expect(printButton(page, SAM)).toBeFocused();
    } finally {
      await page.close();
    }
  });
}

// ------------------------------------------------------------------ the rows at each width

const QUINN = { employeeId: 4, legalName: "Quinn Ordinary" };
const LEE = { employeeId: 5, legalName: "Lee Refused" };
const MAY_NOT_MATCH =
  "The W-2 here may not match the one you filed, so don't give it out. Give them the one from Print W-2 as filed instead.";
const COMPARE =
  "We didn't record which EIN you filed with. Before you give this W-2 out, compare it with what you sent. If box b or any amount is different, don't give it out. Contact support.";
const NOT_RECORDED = (name: string) =>
  `We didn't record the name, Social Security number or EIN that was on ${name}'s W-2 when you filed it. We won't guess. Give ${name} copies B, C and 2 of the W-2 you filed instead. If you don't have your own copy, contact support.`;

/** Seen once, and all of it is on the screen without scrolling sideways. */
async function within(el: Locator, width: number): Promise<void> {
  await expect(el).toHaveCount(1);
  await el.scrollIntoViewIfNeeded();
  const { x, width: wide } = await box(el);
  expect(x).toBeGreaterThanOrEqual(0);
  expect(x + wide).toBeLessThanOrEqual(width);
}
/** The W-2 list wasn't scrolled sideways to show it. */
const sideways = (page: Page): Promise<number> =>
  page.evaluate(() =>
    Math.max(...Array.from(document.querySelectorAll("*")).map((e) => e.scrollLeft)),
  );
const packet = (page: Page, who: Who) =>
  page
    .getByRole("row", { name: new RegExp(`^${who.legalName}`) })
    .getByRole("link", { name: "Print packet" });

for (const width of [375, 575, 576, 1280]) {
  const phone = width < 576;

  test(`what a row says and offers is there once, ${phone ? "under the name" : "in its columns"}, at ${width} px`, async ({
    browser,
  }) => {
    const { page, w } = await openFiling(browser, width);
    const columns = async () => {
      for (const name of ["Delivery", "Documents"])
        await expect(page.getByRole("columnheader", { name, exact: true })).toHaveCount(
          phone ? 0 : 1,
        );
      const ids = await page.locator("[id]").evaluateAll((els) => els.map((e) => e.id));
      expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
    };
    try {
      // An ordinary W-2 on paper, and one that differs from the filing.
      w.list = {
        ...lists(),
        w2s: [row(QUINN), row(PAT, DIFFERS)],
        notSent: [],
        asFiled: [offer(PAT)],
      };
      await page.reload();
      await expect(page.getByRole("heading", { name: "Employee W-2s" })).toBeVisible();
      await columns();
      await expect(packet(page, QUINN)).toHaveCount(1);
      await expect(packet(page, PAT)).toHaveCount(0);
      await expect(printButton(page, PAT)).toHaveCount(1);
      await expect(shown(page, MAY_NOT_MATCH)).toHaveCount(1);
      await expect(shown(page, "Not yet given")).toHaveCount(2);
      if (phone) {
        for (const el of [packet(page, QUINN), shown(page, MAY_NOT_MATCH), printButton(page, PAT)])
          await within(el, width);
        await within(shown(page, "Not yet given").first(), width);
        expect(await sideways(page)).toBe(0);
        // Under the name, in the same cell.
        const cell = page
          .getByRole("cell")
          .filter({ hasText: QUINN.legalName })
          .getByRole("link", { name: "Print packet" });
        await expect(cell).toHaveCount(1);
      }

      // The EIN as filed isn't recorded: the filed amounts, and other amounts.
      const reason = "w2_identity_not_recorded";
      const refused = { canPrint: false, reason, corrected: undefined, ask: undefined };
      const einNotRecorded = { filedMismatch: "ein_not_recorded" };
      w.list = {
        ...lists(),
        einNotRecorded: true,
        w2s: [row(QUINN, einNotRecorded), row(LEE, einNotRecorded)],
        notSent: [],
        asFiled: [offer(LEE, refused), offer(QUINN, { ...refused, ordinary: true })],
      };
      await page.reload();
      await expect(page.getByRole("heading", { name: "Employee W-2s" })).toBeVisible();
      await columns();
      await expect(packet(page, QUINN)).toHaveCount(1);
      await expect(packet(page, QUINN)).toHaveAccessibleDescription(COMPARE);
      await expect(packet(page, LEE)).toHaveCount(0);
      for (const text of [COMPARE, NOT_RECORDED(LEE.legalName)]) {
        await expect(shown(page, text)).toHaveCount(1);
        if (phone) await within(shown(page, text), width);
      }
      if (phone) {
        await within(packet(page, QUINN), width);
        expect(await sideways(page)).toBe(0);
      }
    } finally {
      await page.close();
    }
  });
}
