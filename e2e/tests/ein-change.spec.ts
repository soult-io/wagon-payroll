/**
 * PAY-299 part 2: the dialog for a changed company EIN, in a real browser. The
 * profile API is answered here, so no test depends on W-2s being given out and
 * nothing is saved. Strings: apps/server/test/pay-299b-web.test.ts.
 */

import { type Browser, expect, type Page, test } from "@playwright/test";
import { LIVE_QA, loadEphemeralState, newAuthedPage } from "./qa.js";

const EIN = "00-1234567";
const MASK = "••••4321";
const NEW_MASK = "••••4567";
const TITLE = "Why are you changing your EIN?";
const TYPED_WRONG = "The old number was typed wrong";
const GIVEN = [{ taxYear: 2026, employees: 3, filed: false }];

type Answer = { status: number; json: unknown } | "offline";

const profile = (over = {}) => ({
  id: 1,
  legalName: "Example Co",
  einMasked: MASK,
  address: { line1: "1 Main St", city: "Springfield", state: "IL", zip: "62701", country: "US" },
  einStatus: "readable",
  w2sGiven: GIVEN,
  ...over,
});
const refused: Answer = {
  status: 409,
  json: { error: "ein_reason_required", einStatus: "readable", w2sGiven: GIVEN },
};
const saved = (einChanged = true): Answer => ({
  status: 200,
  json: { company: profile({ einMasked: NEW_MASK }), einChanged },
});

/** Opens the Company tab; each PUT takes the next answer. */
async function openCompany(browser: Browser, answers: Answer[]) {
  test.skip(LIVE_QA, "live QA is read-only (spec 14 §3)");
  const user = loadEphemeralState()?.admin;
  test.skip(!user, "ephemeral state missing — run the journeys first");
  if (!user) throw new Error("unreachable");
  const page = await newAuthedPage(browser, user);
  const sent: Record<string, unknown>[] = [];
  // What is on file; a test may change it, as another save would.
  const server = { mask: MASK, down: false };
  await page.route("**/api/admin/company", async (route) => {
    if (route.request().method() === "GET") {
      if (server.down) return route.abort();
      return route.fulfill({ json: { company: profile({ einMasked: server.mask }) } });
    }
    sent.push(route.request().postDataJSON());
    const answer = answers.shift();
    if (!answer || answer === "offline") return route.abort();
    if (answer.status === 200) server.mask = NEW_MASK;
    return route.fulfill(answer);
  });
  await page.route("**/api/admin/company/state-ids", (route) =>
    route.fulfill({
      json: {
        stateIds: [],
        defaults: [{ stateCode: "IL", idMasked: server.mask, source: "ein_default" }],
        needed: [],
        furnished: [],
        furnishedBlank: [],
        unreadable: [],
      },
    }),
  );
  await page.goto("/admin/config");
  await page.getByRole("tab", { name: "Company" }).click();
  await expect(page.locator("#legalName")).toHaveValue("Example Co");
  return { page, sent, server };
}

const saveButton = (page: Page) => page.getByRole("button", { name: "Save company profile" });

async function saveEin(page: Page) {
  await page.locator("#ein").fill(EIN);
  await saveButton(page).click();
  const dialog = page.getByRole("dialog");
  // PrimeVue moves focus to the title again when the opening animation ends.
  await expect(dialog).not.toHaveClass(/p-dialog-enter-active/);
  await expect(dialog.getByRole("heading", { name: TITLE })).toBeFocused();
  return dialog;
}

test("typed wrong: keyboard, the reason, the new mask, and focus back on Save", async ({
  browser,
}) => {
  const { page, sent } = await openCompany(browser, [refused, saved()]);
  try {
    await page.locator("#stateIdValue").fill("00000417");
    const dialog = await saveEin(page);
    const radios = dialog.getByRole("radio");
    await expect(dialog.getByRole("radio", { checked: true })).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: /^(Save|Keep)/ })).toHaveCount(0);

    await radios.first().focus();
    await expect(radios.first()).not.toBeChecked();
    await page.keyboard.press("Space");
    await expect(radios.first()).toBeChecked();
    await page.keyboard.press("Enter");
    await page.keyboard.press("ArrowDown");
    await expect(radios.nth(1)).toBeChecked();
    await expect(dialog.getByRole("button", { name: "Keep the current EIN" })).toBeVisible();
    await page.keyboard.press("ArrowUp");
    await expect(radios.first()).toBeFocused();
    expect(sent).toHaveLength(1);
    for (const digits of ["1234567", "4321"]) await expect(dialog).not.toContainText(digits);

    await dialog.getByRole("button", { name: "Save and correct W-2s" }).click();
    await expect(dialog).toBeHidden();
    await expect(saveButton(page)).toBeFocused();
    expect(sent[1]).toEqual({ ...sent[0], einChangeReason: "typed_wrong" });
    await expect(page.locator("#ein")).toHaveValue("");
    await expect(page.locator("#einHelp1")).toContainText(NEW_MASK);
    await expect(page.getByTestId("state-id-default")).toContainText(NEW_MASK);
    await expect(page.locator("#stateIdValue")).toHaveValue("00000417");
  } finally {
    await page.close();
  }
});

test("Escape keeps what was typed; Keep clears only the EIN", async ({ browser }) => {
  const { page, sent } = await openCompany(browser, [refused, refused]);
  try {
    await page.locator("#legalName").fill("Example Company");
    let dialog = await saveEin(page);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(saveButton(page)).toBeFocused();
    await expect(page.locator("#ein")).toHaveValue(EIN);
    await expect(page.getByText("Everything you typed is still here.")).toBeVisible();

    dialog = await saveEin(page);
    await dialog.getByText("We got a new EIN, or the business changed").click();
    await dialog.getByRole("button", { name: "Keep the current EIN" }).click();
    await expect(dialog).toBeHidden();
    await expect(saveButton(page)).toBeFocused();
    await expect(page.locator("#ein")).toHaveValue("");
    await expect(page.locator("#legalName")).toHaveValue("Example Company");
    const note = page.getByText("Your other changes aren't saved yet.");
    await expect(note).toBeVisible();
    await page.locator("#legalName").fill("Example Co");
    await expect(note).toBeHidden();
    expect(sent).toHaveLength(2);
  } finally {
    await page.close();
  }
});

test("no answer: the error takes focus, and a retry that finds it saved says so", async ({
  browser,
}) => {
  const { page } = await openCompany(browser, [refused, "offline", saved(false)]);
  try {
    const dialog = await saveEin(page);
    await dialog.getByText(TYPED_WRONG).click();
    await dialog.getByRole("button", { name: "Save and correct W-2s" }).click();
    await expect(dialog.getByTestId("ein-error")).toBeFocused();
    await dialog.getByRole("button", { name: "Try again" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText("We make a corrected W-2 for everyone")).toBeVisible();
    await expect(page.getByText("No W-2s were corrected")).toHaveCount(0);
  } finally {
    await page.close();
  }
});

test("no answer, then Cancel: the page keeps the EIN and shows what is on file", async ({
  browser,
}) => {
  const { page } = await openCompany(browser, [refused, "offline"]);
  try {
    const dialog = await saveEin(page);
    await dialog.getByText(TYPED_WRONG).click();
    await dialog.getByRole("button", { name: "Save and correct W-2s" }).click();
    await expect(dialog.getByTestId("ein-error")).toBeFocused();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByText("We can't tell whether your changes were saved.")).toBeVisible();
    await expect(page.locator("#ein")).toHaveValue(EIN);
    await expect(saveButton(page)).toBeFocused();
  } finally {
    await page.close();
  }
});

// Ruling 23: the first try may have gone through, so nothing may say it did not.
const UNSURE =
  "We can't tell whether your changes were saved. Check the current EIN under the EIN field before you try again.";
for (const [name, unclear, refusal] of [
  ["no answer, then a 400", "offline", { status: 400, json: { error: "invalid_body" } }],
  [
    "a 500, then a 403",
    { status: 500, json: { error: "internal" } },
    { status: 403, json: { error: "forbidden" } },
  ],
] as [string, Answer, Answer][]) {
  test(`${name}: the choices are off, and the refusal says we can't tell`, async ({ browser }) => {
    const { page, sent, server } = await openCompany(browser, [refused, unclear, refusal]);
    try {
      const dialog = await saveEin(page);
      const buttons = dialog.locator(".p-dialog-footer").getByRole("button");
      const error = dialog.getByTestId("ein-error");
      const choicesOff = async () => {
        await expect(dialog.getByRole("radio")).toHaveCount(3);
        for (const radio of await dialog.getByRole("radio").all())
          await expect.soft(radio).toBeDisabled();
      };
      await dialog.getByText(TYPED_WRONG).click();
      await dialog.getByRole("button", { name: "Save and correct W-2s" }).click();
      await expect(error).toBeFocused();
      await expect(buttons).toHaveText(["Cancel", "Try again"]);
      await choicesOff();

      server.mask = NEW_MASK; // the first try did go through
      await buttons.filter({ hasText: "Try again" }).click();
      await expect(error).toHaveText(UNSURE);
      await expect(error).toBeFocused();
      await expect(buttons).toHaveText(["Close"]);
      await choicesOff();
      await expect(page.getByText("Nothing was saved")).toHaveCount(0);
      expect(sent[2]).toEqual(sent[1]);

      await buttons.click();
      await expect(dialog).toBeHidden();
      await expect(page.getByText(UNSURE)).toBeVisible();
      await expect(page.getByText("Nothing was saved")).toHaveCount(0);
      await expect(page.locator("#einHelp1")).toContainText(NEW_MASK);
      await expect(page.locator("#ein")).toHaveValue(EIN);
    } finally {
      await page.close();
    }
  });
}

test("no answer, and the profile can't be read again: the note asks to reload the page", async ({
  browser,
}) => {
  const { page, server } = await openCompany(browser, [refused, "offline"]);
  try {
    const dialog = await saveEin(page);
    await dialog.getByText(TYPED_WRONG).click();
    await dialog.getByRole("button", { name: "Save and correct W-2s" }).click();
    await expect(dialog.getByTestId("ein-error")).toBeFocused();
    server.down = true;
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(
      page.getByText(
        "We can't tell whether your changes were saved. Reload this page, open the Company tab, then check the current EIN under the EIN field before you try again.",
      ),
    ).toBeVisible();
    await expect(page.locator("#ein")).toHaveValue(EIN);
  } finally {
    await page.close();
  }
});

test("the page was left before the refusal: a message says that nothing was saved", async ({
  browser,
}) => {
  const { page } = await openCompany(browser, []);
  let answer = () => {};
  const held = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route("**/api/admin/company", async (route) => {
    await held;
    await route.fulfill(refused as { status: number; json: unknown });
  });
  try {
    await page.locator("#ein").fill(EIN);
    await saveButton(page).click();
    await page.getByRole("link", { name: "Employees" }).first().click();
    await expect(page).toHaveURL(/\/admin\/employees/);
    answer();
    await expect(page.getByText("Nothing was saved.")).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  } finally {
    await page.close();
  }
});

test("an answer that is older than a newer save is dropped", async ({ browser }) => {
  const { page, server } = await openCompany(browser, [refused, saved()]);
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  try {
    const dialog = await saveEin(page);
    await page.route("**/api/admin/company", async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      await held;
      await route.fulfill({ json: { company: profile({ einMasked: MASK }) } });
    });
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
    await saveButton(page).click();
    await expect(page.locator("#einHelp1")).toContainText(NEW_MASK);
    const late = page.waitForResponse(
      (r) => r.url().endsWith("/api/admin/company") && r.request().method() === "GET",
    );
    release();
    await (await late).finished();
    await page.evaluate(() => new Promise((done) => setTimeout(done, 100)));
    await expect(page.locator("#einHelp1")).toContainText(NEW_MASK);
    await expect(page.getByText("Nothing was saved")).toHaveCount(0);
    expect(server.mask).toBe(NEW_MASK);
  } finally {
    await page.close();
  }
});

// Ruling 24: another save may have changed the EIN while the dialog was open.
for (const [button, choice, kept] of [
  ["Cancel", TYPED_WRONG, EIN],
  ["Keep the current EIN", "I'm not sure", ""],
] as const) {
  test(`${button}: the help shows the EIN on file now, and the form is kept`, async ({
    browser,
  }) => {
    const { page, server } = await openCompany(browser, [refused]);
    try {
      await page.locator("#legalName").fill("Example Company");
      const dialog = await saveEin(page);
      await dialog.getByText(choice).click();
      server.mask = NEW_MASK;
      await dialog.getByRole("button", { name: button }).click();
      await expect(dialog).toBeHidden();
      await expect(page.locator("#einHelp1")).toContainText(NEW_MASK);
      await expect(page.locator("#ein")).toHaveValue(kept);
      await expect(page.locator("#legalName")).toHaveValue("Example Company");
    } finally {
      await page.close();
    }
  });
}

test("refused again with another EIN status: the dialog and the reason follow the new answer", async ({
  browser,
}) => {
  const missing = {
    status: 409,
    json: { error: "ein_reason_required", einStatus: "missing", w2sGiven: GIVEN },
  };
  const { page, sent } = await openCompany(browser, [refused, missing, saved()]);
  try {
    const dialog = await saveEin(page);
    await dialog.getByText(TYPED_WRONG).click();
    await dialog.getByRole("button", { name: "Save and correct W-2s" }).click();
    await expect(dialog.getByTestId("ein-error")).toBeFocused();
    await expect(
      dialog.getByRole("heading", { name: "Add your EIN to W-2s already given out?" }),
    ).toBeVisible();
    await expect(dialog.getByRole("radio")).toHaveCount(0);
    await dialog.getByRole("button", { name: "Save and correct W-2s" }).click();
    await expect(dialog).toBeHidden();
    expect(sent.map((s) => s["einChangeReason"])).toEqual([
      undefined,
      "typed_wrong",
      "not_on_file",
    ]);
  } finally {
    await page.close();
  }
});

test("no answer, then refused again: nothing was saved, and the owner can choose again", async ({
  browser,
}) => {
  const { page } = await openCompany(browser, [refused, "offline", refused]);
  try {
    const dialog = await saveEin(page);
    await dialog.getByText(TYPED_WRONG).click();
    await dialog.getByRole("button", { name: "Save and correct W-2s" }).click();
    await dialog.getByRole("button", { name: "Try again" }).click();
    await expect(dialog.getByTestId("ein-error")).toContainText("Nothing was saved.");
    await dialog.getByText("I'm not sure").click();
    await expect(dialog.getByRole("button", { name: "Keep the current EIN" })).toBeEnabled();
  } finally {
    await page.close();
  }
});

for (const width of [375, 320]) {
  test(`${width} px: nothing scrolls sideways, buttons stacked with Save on top`, async ({
    browser,
  }) => {
    const { page } = await openCompany(browser, [refused]);
    try {
      await page.setViewportSize({ width, height: 640 });
      const dialog = await saveEin(page);
      await dialog.getByText(TYPED_WRONG).click();
      await expect(dialog.getByText("Did you already file your 2026 W-2s")).toBeInViewport();
      const overflow = await dialog.evaluate((el) =>
        [el, ...Array.from(el.querySelectorAll(".p-dialog-content, .p-dialog-footer"))].some(
          (e) => e.scrollWidth > e.clientWidth,
        ),
      );
      expect(overflow).toBe(false);
      const save = await dialog.getByRole("button", { name: /^Save and/ }).boundingBox();
      const cancel = await dialog.getByRole("button", { name: "Cancel" }).boundingBox();
      if (!save || !cancel) throw new Error("buttons not shown");
      expect(save.y + save.height).toBeLessThanOrEqual(cancel.y);
      expect(save.width).toBe(cancel.width);
      expect(Math.min(save.height, cancel.height)).toBeGreaterThanOrEqual(44);
    } finally {
      await page.close();
    }
  });
}
