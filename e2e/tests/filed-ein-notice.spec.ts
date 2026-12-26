/**
 * PAY-304 item 1: the message after a W-2/W-3 is recorded with another EIN
 * than the one on file, in a real browser. The filing, the record route and
 * the upload are answered here, so nothing is saved. All strings:
 * apps/server/test/pay-304-web.test.ts.
 */

import { type Browser, expect, type Page, test } from "@playwright/test";
import { LIVE_QA, loadEphemeralState, newAuthedPage } from "./qa.js";

const ID = 990304;
const FILED_ON = "2027-01-20";
const CHECK = "Filing recorded. Check which EIN you sent.";
const WITHOUT = "Filing recorded without an EIN";
const KEEP = "Filing recorded. Keep a copy of what you sent.";
const NO_UPLOAD =
  "Your confirmation PDF didn't upload. After you close this window, add it under Attachments on this page.";

const DIFFERENT = { status: "different", filedMasked: "••••1234", currentMasked: "••••5678" };
const SAME_LAST_FOUR = { ...DIFFERENT, currentMasked: "••••1234" };
const MISSING = { status: "missing", filedMasked: null, currentMasked: "••••5678" };
const NOT_RECORDED = { ...MISSING, status: "not_recorded" };

type FormType = "w2_w3" | "940" | "941";
interface Setup {
  /** The record route's answer besides `filing`: `{}` = the field is absent. */
  answer: { einAsFiled?: object | null };
  formType?: FormType;
  uploadFails?: boolean;
  /** How the page's reload after the recording goes. */
  reload?: "ok" | "offline" | "no tax settings";
  /** The upload answers when this resolves. */
  held?: Promise<void>;
  /** Puts another page of the app after this one in the browser's history. */
  nextInHistory?: boolean;
}

const worksheet = {
  form: "w2_w3",
  year: 2026,
  employeeCount: 0,
  box1Wages: "0.00",
  box2FederalWithheld: "0.00",
  box3SsWages: "0.00",
  box4SsTax: "0.00",
  box5MedicareWages: "0.00",
  box6MedicareTax: "0.00",
};
const filingRow = (formType: FormType, filed: boolean) => ({
  id: ID,
  formType,
  year: 2026,
  quarter: formType === "941" ? 4 : 0,
  dueDate: "2027-02-01",
  status: filed ? "filed" : "ready",
  worksheet: formType === "w2_w3" ? worksheet : null,
  worksheetHash: null,
  fractionsOfCents: "0.00",
  filedOn: filed ? FILED_ON : null,
  filingMethod: filed ? "letterstream" : null,
  filingReference: null,
  remindersSent: [],
  createdAt: null,
  updatedAt: null,
});
const w2List = {
  year: 2026,
  available: true,
  availableOn: "2027-01-01",
  formAvailable: true,
  w2s: [],
  yearIssues: [],
  notified: false,
  stateChecks: [],
  reconsentNeeded: 0,
  contactReady: true,
  undeliveredNotices: [],
  formerEmployeeAccess: [],
  stateNumberGiven: [],
};

async function authedPage(browser: Browser): Promise<Page> {
  test.skip(LIVE_QA, "live QA is read-only (spec 14 §3)");
  const user = loadEphemeralState()?.admin;
  test.skip(!user, "ephemeral state missing — run the journeys first");
  if (!user) throw new Error("unreachable");
  return newAuthedPage(browser, user);
}

/** Opens the filing (one page load) and records it. */
async function record(page: Page, setup: Setup, width?: number) {
  const { answer, formType = "w2_w3", uploadFails = false, reload = "ok", held } = setup;
  const sent: { filedOn?: string }[] = [];
  let uploads = 0;
  await page.unrouteAll();
  await page.route("**/api/admin/annual-forms/w2?*", (route) => route.fulfill({ json: w2List }));
  await page.route(`**/api/admin/tax-filings/${ID}**`, (route) => {
    const filed = sent.length > 0;
    if (filed && reload === "offline") return route.abort();
    if (filed && reload === "no tax settings")
      return route.fulfill({ status: 409, json: { error: "missing_tax_config", year: 2026 } });
    return route.fulfill({
      json: { filing: filingRow(formType, filed), adjustments: [], corrections: [] },
    });
  });
  await page.route(`**/api/admin/tax-filings/${ID}/attachments**`, async (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: { attachments: [] } });
    uploads += 1;
    await held;
    return uploadFails
      ? route.fulfill({ status: 500, json: { error: "internal" } })
      : route.fulfill({ status: 201, json: { attachment: {} } });
  });
  await page.route(`**/api/admin/tax-filings/${ID}/file`, (route) => {
    sent.push(route.request().postDataJSON());
    return route.fulfill({ json: { filing: filingRow(formType, true), ...answer } });
  });

  await page.goto(`/admin/filings/${ID}`);
  const open = page.getByRole("button", { name: "Mark as filed" });
  await expect(open).toBeEnabled();
  if (setup.nextInHistory) {
    // Only after the filing shows: a click during the app's first navigation
    // replaces the history entry, and "back" no longer leads to the filing.
    await page.getByRole("link", { name: "Employees" }).first().click();
    await expect(page).toHaveURL(/\/admin\/employees/);
    await page.goBack();
    await expect(open).toBeEnabled();
  }
  if (width) await page.setViewportSize({ width, height: 640 });
  await open.click();
  const form = page.getByRole("dialog", { name: "Mark as filed" });
  await expect(form).not.toHaveClass(/p-dialog-enter-active/);
  const date = form.locator("#filedOn input");
  await date.fill(FILED_ON);
  await date.press("Tab"); // closes the calendar
  if (uploadFails) {
    await form.locator("#filedAttachment").setInputFiles({
      name: "receipt.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.4 synthetic"),
    });
  }
  await form.getByRole("button", { name: "Record filing" }).click();
  await expect.poll(() => sent.map((s) => s.filedOn)).toEqual([FILED_ON]);
  if (uploadFails) await expect.poll(() => uploads).toBe(1);
}

/** The message, once PrimeVue has moved focus to the title at the end of the animation. */
async function message(page: Page, title: string) {
  const dialog = page.getByRole("dialog", { name: title });
  await expect(dialog).toBeVisible();
  await expect(dialog).not.toHaveClass(/p-dialog-enter-active/);
  await expect(dialog.getByRole("heading", { name: title, level: 2 })).toBeFocused();
  return dialog;
}

/** Read once, without waiting: a toast goes away by itself. */
const toasts = (page: Page) => page.locator(".p-toast-message").allInnerTexts();

/** The whole description; a browser may put a space where a hidden text ends. */
function description(...paragraphs: string[]): RegExp {
  const escaped = paragraphs.join(" ").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^${escaped.replace(/,|\\\./g, "\\s*$&").replaceAll(" ", "\\s+")}$`);
}

const filedBox = (page: Page) => page.locator("#filing-filed");

test("different: focus, keyboard, what a screen reader gets, and it is not shown again", async ({
  browser,
}) => {
  const page = await authedPage(browser);
  try {
    await record(page, { answer: { einAsFiled: DIFFERENT } });
    const dialog = await message(page, CHECK);
    expect(await toasts(page)).toEqual([]);
    await page.keyboard.press("Enter");
    await expect(dialog.getByRole("heading", { name: CHECK })).toBeFocused();

    await expect(dialog).toHaveAccessibleDescription(
      description(
        "If you sent your 2026 W-2s to Social Security (SSA) with EIN ending in 1 2 3 4, and that was the right EIN for those wages, there's nothing to fix about the EIN.",
        "We recorded ending in 1 2 3 4 because it was on file here on January 20, 2027, your filing date. The EIN on file now is ending in 5 6 7 8.",
      ),
    );
    await expect(
      dialog.getByRole("heading", { name: "If that's not what happened", level: 3 }),
    ).toBeVisible();
    const items = dialog.getByRole("list").getByRole("listitem");
    await expect(items).toHaveCount(3);
    await expect(items.first()).toHaveText(
      /^You sent ••••1234\s*ending in 1 2 3 4\s*, but it was wrong\. You'll need two sets/,
    );
    await expect(dialog.getByTestId("filed-ein-dialog-body")).toContainText("on January 20, 2027");
    await expect(dialog.getByText(NO_UPLOAD)).toHaveCount(0);
    await expect(dialog.locator('[role="alert"], [role="status"], [aria-live]')).toHaveCount(0);

    // One button, no close icon; Tab goes to the text, then to the button.
    const close = dialog.getByRole("button");
    await expect(close).toHaveText(["Close"]);
    const text = dialog.getByRole("group", { name: CHECK });
    await page.keyboard.press("Tab");
    await expect(text).toBeFocused();
    // Chromium focuses a scrolling area by itself; not every browser does.
    await expect(text).toHaveAttribute("tabindex", "0");
    const ring = await text.evaluate((el) => {
      const { outlineStyle, boxShadow } = getComputedStyle(el);
      return outlineStyle !== "none" || boxShadow !== "none";
    });
    expect(ring, "the text area shows its focus").toBe(true);
    await page.keyboard.press("Tab");
    await expect(close).toBeFocused();

    await page.mouse.click(5, 5);
    await expect(dialog).not.toHaveClass(/p-dialog-leave-active/);
    await expect(dialog).toBeVisible();

    await close.click();
    await expect(dialog).toBeHidden();
    await expect(filedBox(page)).toBeFocused();
    await expect(filedBox(page)).toContainText("Filed 20 Jan 2027");
    const kept = await page.evaluate(() =>
      JSON.stringify([location.href, { ...localStorage }, { ...sessionStorage }, history.state]),
    );
    expect(decodeURIComponent(kept)).not.toContain("••••");

    await page.reload();
    await expect(filedBox(page)).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  } finally {
    await page.close();
  }
});

test("missing, and the upload failed: the message says so, no toast, Escape closes it", async ({
  browser,
}) => {
  const page = await authedPage(browser);
  try {
    await record(page, { answer: { einAsFiled: MISSING }, uploadFails: true });
    const dialog = await message(page, WITHOUT);
    expect(await toasts(page)).toEqual([]);
    const line = dialog.getByText(NO_UPLOAD);
    await expect(line).toBeVisible();
    const last = await dialog.getByRole("listitem").last().boundingBox();
    const box = await line.boundingBox();
    if (!last || !box) throw new Error("text not shown");
    expect(box.y).toBeGreaterThanOrEqual(last.y + last.height);

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(filedBox(page)).toBeFocused();
  } finally {
    await page.close();
  }
});

for (const reload of ["offline", "no tax settings"] as const) {
  test(`not recorded, and the page can't be read again (${reload}): the message still opens`, async ({
    browser,
  }) => {
    const page = await authedPage(browser);
    try {
      await record(page, { answer: { einAsFiled: NOT_RECORDED }, reload });
      const dialog = await message(page, KEEP);
      expect((await toasts(page)).join("\n")).not.toMatch(/Filing recorded|marked as filed|upload/);
      await dialog.getByRole("button", { name: "Close" }).click();
      await expect(dialog).toBeHidden();
      await expect(filedBox(page)).toHaveCount(0);
      await expect(page.locator("div.page.stack")).toBeFocused();
    } finally {
      await page.close();
    }
  });
}

test("while it saves the window can't be closed; leaving with the browser shows the short messages", async ({
  browser,
}) => {
  const page = await authedPage(browser);
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  try {
    await record(page, {
      answer: { einAsFiled: DIFFERENT },
      uploadFails: true,
      held,
      nextInHistory: true,
    });
    const form = page.getByRole("dialog", { name: "Mark as filed" });
    await expect(form.getByRole("button", { name: "Cancel" })).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(form).toBeVisible();

    await page.goForward();
    await expect(page).toHaveURL(/\/admin\/employees/);
    release();
    await expect(page.getByText("the confirmation PDF upload failed")).toBeVisible();
    await expect(page.getByText("Filing recorded", { exact: true })).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  } finally {
    await page.close();
  }
});

test("no message when there is nothing to say, and for Forms 940 and 941: the toasts as before", async ({
  browser,
}) => {
  const page = await authedPage(browser);
  const setups: Setup[] = [
    { answer: { einAsFiled: null }, uploadFails: true },
    { answer: {} },
    { answer: {}, formType: "940" },
    { answer: {}, formType: "941" },
  ];
  try {
    for (const setup of setups) {
      await record(page, setup);
      const toast = page.locator(".p-toast-message");
      await expect(toast.filter({ hasText: "marked as filed." })).toBeVisible();
      if (setup.uploadFails)
        await expect(toast.filter({ hasText: "the confirmation PDF upload failed" })).toBeVisible();
      await expect(page.getByText(/Filed 20 Jan 2027/)).toBeVisible();
      await expect(page.getByRole("dialog")).toHaveCount(0);
    }
  } finally {
    await page.close();
  }
});

test("320 px, same last four digits: no sideways scrolling, Close in view, the text scrolls by keyboard", async ({
  browser,
}) => {
  const page = await authedPage(browser);
  try {
    await record(page, { answer: { einAsFiled: SAME_LAST_FOUR } }, 320);
    const dialog = await message(page, CHECK);
    await expect(dialog).toHaveAccessibleDescription(
      description(
        "If you sent your 2026 W-2s to Social Security (SSA) with the EIN that was on file here on January 20, 2027, your filing date, and it was the right EIN for those wages, there's nothing to fix about the EIN.",
        "That's the EIN we recorded. It isn't the one on file now, but both end in 1 2 3 4. To see the whole number we recorded, close this window and select Download Copy D next to an employee. It's in box b.",
      ),
    );
    const sideways = await dialog.evaluate((el) =>
      [el, ...Array.from(el.querySelectorAll(".p-dialog-content, .p-dialog-footer"))].some(
        (e) => e.scrollWidth > e.clientWidth,
      ),
    );
    expect(sideways).toBe(false);
    expect((await dialog.boundingBox())?.width).toBeLessThanOrEqual(320 * 0.95);

    const close = dialog.getByRole("button", { name: "Close" });
    await expect(close).toBeInViewport({ ratio: 1 });
    const button = await close.boundingBox();
    const inner = await dialog.locator(".p-dialog-footer").evaluate((el) => {
      const { paddingLeft, paddingRight } = getComputedStyle(el);
      return el.clientWidth - Number.parseFloat(paddingLeft) - Number.parseFloat(paddingRight);
    });
    expect(button?.height).toBeGreaterThanOrEqual(44);
    expect(Math.abs((button?.width ?? 0) - inner)).toBeLessThanOrEqual(1);

    const text = dialog.getByRole("group", { name: CHECK });
    const top = () => text.evaluate((el) => el.scrollTop);
    expect(await top()).toBe(0);
    await page.keyboard.press("Tab");
    await expect(text).toBeFocused();
    await page.keyboard.press("End");
    await expect.poll(top).toBeGreaterThan(0);
    await expect(dialog.getByText("Compare every digit with Copy D here.")).toBeInViewport();
    await expect(dialog.getByRole("heading", { name: CHECK })).toBeInViewport({ ratio: 1 });
    await expect(close).toBeInViewport({ ratio: 1 });
  } finally {
    await page.close();
  }
});
