/**
 * PAY-317: the owner records that they gave an employee their own copies of the
 * W-2 they filed, and takes that back. In a real browser, on a phone and on a
 * desktop: one button per employee, the two windows by keyboard and mouse, the
 * days the calendar offers, the focus, and what fits on the screen. The lists
 * and the answers are made here, so nothing is saved. Synthetic data only.
 */

import { type Browser, expect, type Locator, type Page, test } from "@playwright/test";
import { LIVE_QA, loadEphemeralState, newAuthedPage } from "./qa.js";
import { fits, lowestContrast } from "./support/look.js";

const FILING = 990318;
const PAT = { employeeId: 1, legalName: "Pat Paper" };
const SAM = { employeeId: 3, legalName: "Sam Ortiz" };
type Who = typeof PAT;

const RECORD = "Mark own copies as given";
const BACK = "Take back this record";
const TITLE = "Mark your own copies of Pat Paper's 2026 W-2 as given?";
const DATE = "Date you handed it over or mailed it";
const GAVE =
  "I gave or mailed Pat Paper my own copies B, C and 2. They have the name, Social Security number, EIN, amounts and state boxes that I filed.";
const WROTE = "I wrote CORRECTED on copies B, C and 2 before I gave or mailed them.";
const IF_NOT =
  "If you didn't, select Cancel. Give Pat Paper a new set with CORRECTED written on it, and record the day you do that.";
const YES = "Yes, I gave or mailed them";
const FUTURE = "This date is in the future. Enter the day you handed it over or mailed it.";
const TOO_EARLY =
  "Our record of Pat Paper's earlier W-2 from this app is from January 8, 2027. Your copies replace that W-2, so enter that date or a later one.";
const OLDER =
  "Pat Paper got a W-2 from this app before you filed, and it may have shown different details. Write CORRECTED on your own copies B, C and 2 before you give or mail them.";
const RECORD_HERE = (name: string) =>
  `Gave or mailed ${name} your own copies of the W-2 you filed? Record it here.`;
const HAS_YOURS = (name: string) =>
  `You recorded that you gave ${name} your own copies of the W-2 you filed. We don't have a copy of them, so keep yours. Don't give ${name} another W-2 from this app.`;
const WITHOUT_ROW = "Own copies given to employees who aren't in the W-2 list";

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
/** Pat has an older W-2 that differed; Sam has none here now. */
const before = () => ({
  w2s: [row(PAT, { filedMismatch: "differs" })],
  asFiled: [
    {
      ...PAT,
      now: "differs",
      revision: 1,
      canPrint: true,
      corrected: true,
      olderCopy: true,
      ask: ["same_figures", "no_other_state", "nothing_in_7_to_14", "nothing_in_18_to_20"],
    },
    { ...SAM, now: "no_w2_now", revision: 1, canPrint: false, reason: "w2_identity_missing" },
  ] as object[],
  ownCopy: [
    { ...PAT, ask: ["own_copies_as_filed", "corrected_written"], earliest: "2027-01-08" },
    { ...SAM, ask: ["own_copies_as_filed"], earliest: "2026-12-01" },
  ] as object[],
  ownCopyGiven: [] as object[],
});
const given = (who: Who, id: number, more: object = {}) => ({
  id,
  ...who,
  on: "2027-01-20",
  corrected: false,
  now: "differs",
  recordChanged: false,
  canRecordAgain: true,
  ...more,
});

interface World {
  list: ReturnType<typeof before>;
  sent: { path: string; body: unknown }[];
}
/** The filing page on January 25, 2027, at this width. */
async function openFiling(browser: Browser, width: number): Promise<{ page: Page; w: World }> {
  test.skip(LIVE_QA, "live QA is read-only (spec 14 §3)");
  const state = loadEphemeralState();
  test.skip(!state, "ephemeral state missing — run the journeys first");
  if (!state) throw new Error("unreachable");
  const page = await newAuthedPage(browser, state.admin);
  const w: World = { list: before(), sent: [] };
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
        einNotRecorded: false,
        reconsentNeeded: 0,
        contactReady: true,
        undeliveredNotices: [],
        formerEmployeeAccess: [],
        recomputeSafe: false,
        notSent: [],
        givenAsFiled: [],
        givenDiffers: [],
        ...w.list,
      },
    }),
  );
  await page.route("**/api/admin/annual-forms/w2/*/own-copy-given**", (route) => {
    const { pathname, search } = new URL(route.request().url());
    w.sent.push({ path: `${pathname}${search}`, body: route.request().postDataJSON() });
    const json = pathname.endsWith("/take-back") ? { takenBack: true } : { id: 7, corrected: true };
    return route.fulfill({ json });
  });
  await page.route(`**/api/admin/tax-filings/${FILING}/attachments**`, (route) =>
    route.fulfill({ json: { attachments: [] } }),
  );
  await page.route(`**/api/admin/tax-filings/${FILING}`, (route) =>
    route.fulfill({
      json: {
        timeZone: "Europe/Madrid",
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
const shown = (page: Page, text: string) => page.getByText(text).filter({ visible: true });
/** By its full name, so it is there once for a screen reader and the Tab key. */
const named = (page: Page, label: string, who: Who) =>
  page.getByRole("button", { name: `${label}: ${who.legalName}`, exact: true });
async function readable(page: Page, d: Locator, width: number): Promise<void> {
  await expect(d).not.toHaveClass(/p-dialog-enter-active/);
  await fits(page, d, width);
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
/** Once; on a phone under the name, as wide as the cell and easy to hit, without scrolling sideways. */
async function inPlace(page: Page, button: Locator, who: Who, phone: boolean): Promise<void> {
  await expect(button).toHaveCount(1);
  const cell = page.locator("td").filter({ has: button });
  await expect(cell).toHaveCount(1);
  const name = (await cell.innerText()).includes(who.legalName);
  await expect(page.getByRole("columnheader", { name: "Documents", exact: true })).toHaveCount(
    phone ? 0 : 1,
  );
  if (!phone) return;
  expect(name, "under the name").toBe(true);
  const at = await box(button);
  expect(at.height).toBeGreaterThanOrEqual(43.5);
  expect(at.width).toBeGreaterThan((await box(cell)).width * 0.7);
  const sideways = await page.evaluate(() =>
    Math.max(...Array.from(document.querySelectorAll("*")).map((e) => e.scrollLeft)),
  );
  expect(sideways).toBe(0);
}

for (const width of [375, 575, 576, 1280]) {
  const phone = width < 576;

  test(`record the own copies and take that back, at ${width} px`, async ({ browser }) => {
    const { page, w } = await openFiling(browser, width);
    try {
      const open = named(page, RECORD, PAT);
      await inPlace(page, open, PAT, phone);
      await expect(open).toHaveAccessibleDescription(`${OLDER} ${RECORD_HERE(PAT.legalName)}`);
      for (const text of [OLDER, RECORD_HERE(PAT.legalName)])
        await expect(shown(page, text)).toHaveCount(1);

      await open.focus();
      await page.keyboard.press("Enter");
      const d = page.getByRole("dialog", { name: TITLE });
      await expect(d.getByRole("heading", { level: 2 })).toBeFocused();
      await readable(page, d, width);
      const date = d.getByLabel(DATE, { exact: true });
      const [gave, wrote] = [GAVE, WROTE].map((name) => d.getByRole("checkbox", { name })) as [
        Locator,
        Locator,
      ];
      const yes = d.getByRole("button", { name: YES });
      await expect(wrote).toHaveAccessibleDescription(IF_NOT);
      if (phone) {
        for (const label of [GAVE, WROTE]) {
          const { height } = await box(d.locator("label", { hasText: label }));
          expect(height).toBeGreaterThanOrEqual(43.5);
        }
        await stacked(yes, d.getByRole("button", { name: "Cancel" }), d);
      }

      // Nothing filled in: every error at once, and the focus on the first one.
      await yes.click();
      await expect(date).toBeFocused();
      await expect(d.getByText("Enter the date you handed it over or mailed it.")).toBeVisible();
      await expect(gave).toHaveAccessibleDescription(/^Check this box only if it's true\./);
      await expect(wrote).toHaveAccessibleDescription(/If they don't, don't record them\.$/);
      await fits(page, d, width);

      // The calendar offers the days from the older W-2 to today.
      await d.getByRole("button", { name: /choose date/i }).click();
      const calendar = page
        .getByRole("dialog", { name: /choose date/i })
        .or(page.locator(".p-datepicker-panel"));
      const day = (n: number) =>
        calendar
          .first()
          .locator("td:not(.p-datepicker-other-month) .p-datepicker-day")
          .filter({ hasText: new RegExp(`^${n}$`) });
      for (const [n, offered] of [
        [7, false],
        [8, true],
        [25, true],
        [26, false],
      ] as const)
        await expect(day(n)).toHaveClass(offered ? /^(?!.*p-disabled)/ : /p-disabled/);
      await d.getByRole("button", { name: /choose date/i }).click();
      await expect(calendar.first()).toBeHidden();

      await gave.check();
      await wrote.check();
      for (const [typed, error] of [
        ["2027-01-26", FUTURE],
        ["2027-01-07", TOO_EARLY],
      ] as const) {
        await date.fill(typed);
        await page.keyboard.press("Tab");
        await yes.click();
        await expect(d.getByText(error)).toBeVisible();
        await expect(date).toHaveAccessibleDescription(new RegExp(`${error}$`));
        await expect(date).toBeFocused();
      }
      expect(w.sent).toEqual([]);
      await date.fill("2027-01-20");
      await page.keyboard.press("Tab");
      w.list = {
        ...before(),
        w2s: [row(PAT)],
        asFiled: before().asFiled.slice(1),
        ownCopy: before().ownCopy.slice(1),
        ownCopyGiven: [given(PAT, 7, { corrected: true })],
      };
      await yes.click();
      await expect(d).toHaveCount(0);
      await expect(
        page.getByText("Your own copies of Pat Paper's 2026 W-2 are marked as given."),
      ).toBeVisible();
      await expect(page.getByRole("heading", { name: "Employee W-2s" })).toBeFocused();
      await expect(shown(page, "Own copies given 20 Jan 2027")).toHaveCount(1);
      await expect(shown(page, "May not match what you filed").first()).toBeVisible();

      const back = named(page, BACK, PAT);
      await inPlace(page, back, PAT, phone);
      await expect(back).toHaveAccessibleDescription(HAS_YOURS(PAT.legalName));
      await back.click();
      const undo = page.getByRole("dialog", { name: "Take back the record for Pat Paper?" });
      await expect(undo.getByRole("heading", { level: 2 })).toBeFocused();
      await readable(page, undo, width);
      const [keep, take] = ["Keep the record", "Take it back"].map((name) =>
        undo.getByRole("button", { name }),
      ) as [Locator, Locator];
      if (phone) await stacked(take, keep, undo);
      await page.keyboard.press("Escape");
      await expect(undo).toHaveCount(0);
      await expect(back).toBeFocused();
      await page.keyboard.press("Enter");
      w.list = before();
      await take.click();
      await expect(undo).toHaveCount(0);
      await expect(page.getByText("The record for Pat Paper is taken back.")).toBeVisible();
      await expect(named(page, RECORD, PAT)).toBeFocused();
      expect(w.sent).toEqual([
        {
          path: "/api/admin/annual-forms/w2/1/own-copy-given?year=2026",
          body: {
            handedOn: "2027-01-20",
            confirmed: ["own_copies_as_filed", "corrected_written"],
            textVersion: 1,
          },
        },
        {
          path: "/api/admin/annual-forms/w2/1/own-copy-given/take-back?year=2026",
          body: { id: 7 },
        },
      ]);
    } finally {
      await page.close();
    }
  });

  test(`somebody who isn't in the W-2 list, at ${width} px`, async ({ browser }) => {
    const { page, w } = await openFiling(browser, width);
    try {
      const apart = page.getByRole("note", { name: "Not in the W-2 list below" });
      await expect(named(page, RECORD, SAM)).toHaveCount(1);
      await expect(
        apart.getByRole("button", { name: `${RECORD}: ${SAM.legalName}` }),
      ).toBeVisible();
      await fits(page, apart, width);
      if (phone) {
        const wide = (await box(named(page, RECORD, SAM))).width;
        expect(wide).toBeGreaterThan((await box(apart)).width * 0.8);
      }

      w.list = {
        ...before(),
        asFiled: before().asFiled.slice(0, 1),
        ownCopy: before().ownCopy.slice(0, 1),
        ownCopyGiven: [given(SAM, 8, { now: "no_w2_now", canRecordAgain: false })],
      };
      await page.reload();
      const heading = page.getByRole("heading", { name: WITHOUT_ROW });
      await expect(heading).toBeVisible();
      const back = named(page, BACK, SAM);
      await expect(back).toHaveCount(1);
      // Above the list, and all of it can be read.
      const list = page.getByRole("heading", { name: "Employee W-2s" });
      expect((await box(heading)).y).toBeLessThan((await box(back)).y);
      expect((await box(back)).y).toBeLessThan((await box(list)).y);
      for (const text of [HAS_YOURS(SAM.legalName), "Own copies given 20 Jan 2027"])
        await fits(page, shown(page, text), width);

      await back.click();
      const undo = page.getByRole("dialog", { name: "Take back the record for Sam Ortiz?" });
      await readable(page, undo, width);
      const never =
        "If you take this back, you can't record your own copies again, not even with another date.";
      await expect(undo.getByText(never)).toBeVisible();
      await expect(undo.getByRole("button", { name: "Take it back" })).toHaveAccessibleDescription(
        never,
      );
    } finally {
      await page.close();
    }
  });
}
