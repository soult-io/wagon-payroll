/**
 * PAY-195: the app looks the same whether the system asks for a light or a dark
 * color scheme. Read-only. The filing is answered here, so nothing is saved.
 * The source check is apps/server/test/pay-195-web.test.ts.
 */

import { type Browser, expect, type Locator, type Page, test } from "@playwright/test";
import { LIVE_QA, loadEphemeralState, newAuthedPage, QA_EMPLOYEE } from "./qa.js";
import { newContext } from "./support/walkthrough.js";

type Scheme = "light" | "dark";
type User = Parameters<typeof newAuthedPage>[1];

/** Text: surface.900 of the Material theme's light scheme, slate.900 (#0f172a). */
const TEXT = "rgb(15, 23, 42)";
/** style.css: the page is #f7f7f9. */
const BODY = { background: "rgb(247, 247, 249)", color: TEXT };
/** surface.0 of the theme's light scheme: fields, table rows, windows and calendars. */
const WHITE = { background: "rgb(255, 255, 255)", color: TEXT };

const ID = 990195;
const filing = {
  id: ID,
  formType: "w2_w3",
  year: 2026,
  quarter: 0,
  dueDate: "2027-02-01",
  status: "ready",
  worksheet: {
    form: "w2_w3",
    year: 2026,
    employeeCount: 1,
    box1Wages: "100.00",
    box2FederalWithheld: "0.00",
    box3SsWages: "100.00",
    box4SsTax: "6.20",
    box5MedicareWages: "100.00",
    box6MedicareTax: "1.45",
  },
  worksheetHash: null,
  fractionsOfCents: "0.00",
  filedOn: null,
  filingMethod: null,
  filingReference: null,
  remindersSent: [],
  createdAt: null,
  updatedAt: null,
};
const w2s = {
  year: 2026,
  available: true,
  availableOn: "2027-01-01",
  formAvailable: true,
  w2s: [
    {
      employeeId: 71,
      legalName: "Ana One",
      box1Wages: "100.00",
      box2FederalWithheld: "0.00",
      box3SsWages: "100.00",
      box4SsTax: "6.20",
      box5MedicareWages: "100.00",
      box6MedicareTax: "1.45",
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
    },
  ],
  yearIssues: [],
  notified: false,
  stateChecks: [],
  reconsentNeeded: 0,
  contactReady: true,
  undeliveredNotices: [],
  formerEmployeeAccess: [],
  stateNumberGiven: [],
  einNotRecorded: false,
};

/** A page in a system with this color scheme, signed in as `user` if given. */
async function openIn(browser: Browser, colorScheme: Scheme, user?: User): Promise<Page> {
  if (!user) return (await newContext(browser, { colorScheme })).newPage();
  const signedIn = await newAuthedPage(browser, user);
  const storageState = await signedIn.context().storageState();
  await signedIn.context().close();
  return (await newContext(browser, { colorScheme, storageState })).newPage();
}

async function look(el: Locator): Promise<{ background: string; color: string }> {
  await expect(el).toBeVisible();
  return el.evaluate((node) => {
    const { backgroundColor, color } = getComputedStyle(node);
    return { background: backgroundColor, color };
  });
}

/** `show` opens a page and names what to look at; each part has its `design` look in both systems. */
async function sameInBoth(
  browser: Browser,
  user: User | undefined,
  design: Record<string, typeof WHITE>,
  show: (page: Page) => Promise<Record<string, Locator>>,
): Promise<void> {
  const seen: Record<Scheme, Record<string, typeof WHITE>> = { light: {}, dark: {} };
  for (const scheme of ["light", "dark"] as const) {
    const page = await openIn(browser, scheme, user);
    const parts = await show(page);
    expect(
      await page.evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches),
      "the system's color scheme",
    ).toBe(scheme === "dark");
    for (const [name, el] of Object.entries(parts)) seen[scheme][name] = await look(el);
    await expect.soft(page.locator("html"), scheme).toHaveCSS("color-scheme", "light");
    if (parts.input) await expect.soft(parts.input, scheme).toHaveCSS("color-scheme", "light");
    await page.context().close();
  }
  expect.soft(seen.light, "in a light system").toEqual(design);
  expect.soft(seen.dark, "in a dark system as in a light one").toEqual(seen.light);
}

test("the login page looks the same in a light and a dark system", async ({ browser }) => {
  await sameInBoth(browser, undefined, { body: BODY, input: WHITE }, async (page) => {
    await page.goto("/login");
    return { body: page.locator("body"), input: page.locator("#email") };
  });
});

test("Mark as filed and its calendar look the same in a light and a dark system", async ({
  browser,
}) => {
  test.skip(LIVE_QA, "live QA is read-only (spec 14 §3)");
  const admin = loadEphemeralState()?.admin;
  if (!admin) throw new Error("ephemeral state missing: e2e:serve writes it");
  const design = { body: BODY, row: WHITE, dialog: WHITE, input: WHITE, calendar: WHITE };
  await sameInBoth(browser, admin, design, async (page) => {
    await page.route("**/api/admin/annual-forms/w2?*", (route) => route.fulfill({ json: w2s }));
    await page.route(`**/api/admin/tax-filings/${ID}**`, (route) =>
      route.fulfill({ json: { filing, adjustments: [], corrections: [] } }),
    );
    await page.route(`**/api/admin/tax-filings/${ID}/attachments**`, (route) =>
      route.fulfill({ json: { attachments: [] } }),
    );
    await page.goto(`/admin/filings/${ID}`);
    await page.getByRole("button", { name: "Mark as filed", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Mark as filed", exact: true });
    await expect(dialog).toBeVisible();
    await expect(dialog).not.toHaveClass(/p-dialog-enter-active/);
    const input = dialog.locator("#filedOn input");
    await dialog.getByRole("button", { name: /choose date/i }).click();
    return {
      body: page.locator("body"),
      row: page.locator(".w2-table .p-datatable-tbody > tr").first(),
      dialog,
      input,
      calendar: page.locator(".p-datepicker-panel"),
    };
  });
});

test("an employee's payslips look the same in a light and a dark system", async ({ browser }) => {
  await sameInBoth(browser, QA_EMPLOYEE, { body: BODY, row: WHITE }, async (page) => {
    await page.goto("/my/payslips");
    const row = page.locator(".p-datatable-tbody > tr").filter({ hasText: "$" }).first();
    return { body: page.locator("body"), row };
  });
});
