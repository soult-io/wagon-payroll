/**
 * PAY-304 item 2: the questions about the W-2s as filed, in a real browser.
 * The filing, its W-2 list and the record route are answered here, so nothing
 * is saved. All strings: apps/server/test/pay-304c-web.test.ts. The message
 * that opens after recording: also filed-ein-notice.spec.ts.
 */

import { type Browser, expect, type Locator, type Page, test } from "@playwright/test";
import { LIVE_QA, loadEphemeralState, newAuthedPage } from "./qa.js";
import { shownText } from "./support/look.js";

const ID = 990305;
const FILED_ON = "2027-01-20";
const MASK = "••••1234";

const FORM = "Mark as filed";
const QUESTIONS = "What did you send to SSA?";
const CHECK = "Check your answers";
const RECORDED = "Filing recorded";
const WITHOUT = "Filing recorded without an EIN";
const KEEP = "Filing recorded. Keep a copy of what you sent.";

const ON_FILE = `EIN ${MASK}, the one on file here now. All 9 digits match.`;
const NONE = 'No EIN, or "Applied For"';
const OTHER = "A different EIN";
const UNSURE = "I'm not sure, or my W-2s don't all show the same";
const SAME_EIN = `The same EIN as in box b, ${MASK}, with nothing after it`;
const NO_NUMBER = 'No number, or "Applied For"';
const ELSE = "Something else, or I'm not sure";
const A_NUMBER =
  "It showed a number Any number: your EIN, an EIN plus extra digits, or another one.";
const UNSURE_15 = "I'm not sure, or these W-2s don't all show the same";

const COPY_D_HELP =
  "To compare all 9 digits, open a Copy D from this app. It shows the EIN on file here now, not what you sent.";
const DATE_CHANGED =
  "You changed the filing date, so we cleared your answers. If we still need them, we'll ask again.";
const ANSWER_AGAIN =
  "Nothing was recorded. Something changed while this window was open, so please answer again.";
const NOT_NEEDED =
  "Nothing was recorded. We don't need those answers any more. Check the details above, then select Record filing again.";
const CANT_TELL =
  'We can\'t tell whether that was recorded. Close this window and reload the page. If it says "Filed" at the top, it was recorded.';
const COMPARE =
  "We didn't record which EIN you filed with. Before you give this W-2 out, compare it with what you sent. If box b or any amount is different, don't give it out. Contact support.";

type Answer = { status: number; json: object } | "offline";
interface Setup {
  /** The record route's answers, in order. */
  answers?: Answer[];
  w2s?: object[];
  former?: object[];
  /** The filing is recorded already; the W-2 list says whether its EIN is known. */
  filed?: { einNotRecorded: boolean };
  /** The record route answers from the second request on when this resolves. */
  held?: Promise<void>;
  /** How long the page's reload of a recorded filing takes, in ms. */
  reloadMs?: number;
}

const worksheet = {
  form: "w2_w3",
  year: 2026,
  employeeCount: 1,
  box1Wages: "100.00",
  box2FederalWithheld: "0.00",
  box3SsWages: "100.00",
  box4SsTax: "6.20",
  box5MedicareWages: "100.00",
  box6MedicareTax: "1.45",
};
const filingRow = (filed: boolean) => ({
  id: ID,
  formType: "w2_w3",
  year: 2026,
  quarter: 0,
  dueDate: "2027-02-01",
  status: filed ? "filed" : "ready",
  worksheet,
  worksheetHash: null,
  fractionsOfCents: "0.00",
  filedOn: filed ? FILED_ON : null,
  filingMethod: filed ? "letterstream" : null,
  filingReference: null,
  remindersSent: [],
  createdAt: null,
  updatedAt: null,
});
const w2 = (employeeId: number, legalName: string, over = {}) => ({
  employeeId,
  legalName,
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
  ...over,
});
const ONE_W2 = [w2(71, "Ana One")];

const refused = (error: string, more: object): Answer => ({
  status: 409,
  json: { error, ...more },
});
const needed = (...states: string[]): Answer =>
  refused("filing_answers_needed", { ask: { einMasked: MASK, states } });
/** Another tab or admin recorded the filing meanwhile: the page finds it filed. */
const ALREADY_FILED = refused("invalid_transition", { message: "filing is already recorded" });
const recorded = (status: "missing" | "not_recorded" | null): Answer => ({
  status: 200,
  json: {
    filing: filingRow(true),
    einAsFiled: status && { status, filedMasked: null, currentMasked: MASK },
  },
});

/** Opens the filing with everything answered here; `sent` holds each record request. */
async function openFiling(browser: Browser, setup: Setup) {
  test.skip(LIVE_QA, "live QA is read-only (spec 14 §3)");
  const user = loadEphemeralState()?.admin;
  test.skip(!user, "ephemeral state missing — run the journeys first");
  if (!user) throw new Error("unreachable");
  const page = await newAuthedPage(browser, user);
  const answers = [...(setup.answers ?? [])];
  const sent: Record<string, unknown>[] = [];
  let filed = setup.filed !== undefined;
  await page.route("**/api/admin/annual-forms/w2?*", (route) =>
    route.fulfill({
      json: {
        year: 2026,
        available: true,
        availableOn: "2027-01-01",
        formAvailable: true,
        w2s: setup.w2s ?? [],
        yearIssues: [],
        notified: false,
        stateChecks: [],
        reconsentNeeded: 0,
        contactReady: true,
        undeliveredNotices: [],
        formerEmployeeAccess: setup.former ?? [],
        stateNumberGiven: [],
        einNotRecorded: setup.filed?.einNotRecorded ?? false,
      },
    }),
  );
  await page.route(`**/api/admin/tax-filings/${ID}**`, async (route) => {
    if (filed && setup.reloadMs) await new Promise((r) => setTimeout(r, setup.reloadMs));
    return route.fulfill({
      json: { filing: filingRow(filed), adjustments: [], corrections: [] },
    });
  });
  await page.route(`**/api/admin/tax-filings/${ID}/attachments**`, (route) =>
    route.fulfill({ json: { attachments: [] } }),
  );
  await page.route(`**/api/admin/tax-filings/${ID}/file`, async (route) => {
    sent.push(route.request().postDataJSON());
    if (sent.length > 1) await setup.held;
    const answer = answers.shift();
    if (!answer || answer === "offline") return route.abort();
    if (answer.status === 200 || answer === ALREADY_FILED) filed = true;
    return route.fulfill(answer);
  });
  await page.goto(`/admin/filings/${ID}`);
  await expect(page.getByRole("heading", { name: "Employee W-2s" })).toBeVisible();
  return { page, sent };
}

/** The visible text as a screen reader gets it: the digits in place of each mask. */
function spoken(text: string): RegExp {
  const heard = text.replace(/••••(\d)(\d)(\d)(\d)/g, "ending in $1 $2 $3 $4");
  const escaped = heard.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // A browser may put a space where a hidden text ends.
  return new RegExp(`^${escaped.replaceAll(",", "\\s*,").replaceAll(" ", "\\s+")}$`);
}

/** The window at one of its steps, or the message: named by its title, which has the focus. */
async function at(page: Page, title: string): Promise<Locator> {
  const dialog = page.getByRole("dialog", { name: title, exact: true });
  await expect(dialog).toBeVisible();
  await expect(dialog).not.toHaveClass(/p-dialog-enter-active/);
  await expect(dialog.getByRole("heading", { name: title, exact: true, level: 2 })).toBeFocused();
  return dialog;
}

const press = (dialog: Locator, name: string) =>
  dialog.getByRole("button", { name, exact: true }).click();
const question = (dialog: Locator, id: "ein" | "IL" | "NY") => dialog.getByTestId(`question-${id}`);
const choice = (dialog: Locator, id: "ein" | "IL" | "NY", label: string) =>
  question(dialog, id).getByRole("radio", { name: spoken(label) });
/** The button with the word Close, not the close icon. */
const closeButton = (dialog: Locator) =>
  dialog.getByRole("button", { name: "Close", exact: true }).filter({ hasText: "Close" });
const toasts = (page: Page) => page.locator(".p-toast-message");
const openButton = (page: Page) => page.getByRole("button", { name: FORM, exact: true });
const focusedText = (page: Page) =>
  page.evaluate(() => document.activeElement?.textContent?.replace(/\s+/g, " ").trim() ?? "");

/** Fills the form in the open window and sends it. */
async function sendForm(page: Page, date = FILED_ON): Promise<void> {
  const form = page.getByRole("dialog", { name: FORM, exact: true });
  await expect(form).not.toHaveClass(/p-dialog-enter-active/);
  const field = form.locator("#filedOn input");
  await field.fill(date);
  await field.press("Tab"); // closes the calendar
  await press(form, "Record filing");
}

/** From the page to step 2. */
async function toQuestions(page: Page): Promise<Locator> {
  await openButton(page).click();
  await sendForm(page);
  return at(page, QUESTIONS);
}

async function sideways(dialog: Locator): Promise<boolean> {
  return dialog.evaluate((el) =>
    [el, ...Array.from(el.querySelectorAll(".p-dialog-content, .p-dialog-footer"))].some(
      (e) => e.scrollWidth > e.clientWidth,
    ),
  );
}

test("the refusal opens the questions, not an error; keyboard, names, and Continue with nothing chosen", async ({
  browser,
}) => {
  const { page, sent } = await openFiling(browser, {
    w2s: ONE_W2,
    answers: [needed("IL", "NY")],
  });
  try {
    const dialog = await toQuestions(page);
    expect(await toasts(page).allInnerTexts()).toEqual([]);
    await expect(page.getByTestId("mark-filed-refusal")).toHaveCount(0);
    await expect(dialog.getByTestId("filing-questions")).toContainText(
      "We're asking because we had no EIN on file on January 20, 2027, your filing date.",
    );
    await expect(dialog.getByRole("radiogroup")).toHaveCount(1);
    await expect(dialog.getByRole("radio", { checked: true })).toHaveCount(0);
    // A second Enter does nothing.
    await page.keyboard.press("Enter");
    await expect(dialog.getByRole("heading", { name: QUESTIONS })).toBeFocused();

    const boxB = question(dialog, "ein");
    await expect(boxB).toHaveAttribute("role", "radiogroup");
    await expect(boxB).toHaveAttribute("aria-required", "true");
    await expect(boxB).toHaveAccessibleName("Which EIN was in box b of those W-2s?");
    await expect(boxB).toHaveAccessibleDescription(/^Box b is called "Employer identification/);
    for (const label of [ON_FILE, NONE, OTHER, UNSURE])
      await expect(choice(dialog, "ein", label)).toBeVisible();

    await press(dialog, "Continue");
    const first = boxB.getByRole("radio").first();
    await expect(first).toBeFocused();
    await expect(first).not.toBeChecked();
    await expect(boxB).toHaveAttribute("aria-invalid", "true");
    await expect(boxB).toHaveAccessibleDescription(/Choose an answer for box b\./);

    // Tab order: the Copy D link, box b, then each state.
    const link = dialog.getByRole("link", { name: "Open a Copy D (new tab)" });
    await expect(link).toHaveAttribute("href", "/api/admin/annual-forms/w2/71/pdf?year=2026");
    await expect(link).toHaveAttribute("target", "_blank");
    await link.focus();
    await page.keyboard.press("Tab");
    await expect(first).toBeFocused();
    await page.keyboard.press("Space");
    await expect(first).toBeChecked();
    await expect(first).toBeFocused();
    await expect(dialog.getByRole("status")).toHaveText("The next question is shown below.");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await expect(question(dialog, "IL").getByRole("radio").first()).toBeFocused();

    await press(dialog, "Continue");
    await expect(question(dialog, "IL").getByRole("radio").first()).toBeFocused();
    // Every open question says so; the focus is at the first.
    for (const [state, name] of [
      ["IL", "Illinois"],
      ["NY", "New York"],
    ] as const) {
      await expect(question(dialog, state)).toHaveAttribute("aria-invalid", "true");
      await expect(question(dialog, state)).toHaveAccessibleDescription(
        new RegExp(`Choose an answer for ${name}\\.`),
      );
    }
    await expect(dialog.getByTestId("filing-check")).toHaveCount(0);
    expect(sent).toEqual([
      { filedOn: FILED_ON, filingMethod: "letterstream", filingReference: "" },
    ]);
  } finally {
    await page.close();
  }
});

test("box 15 follows box b: its choices, what is cleared, and guidance with Close for not sure", async ({
  browser,
}) => {
  const { page, sent } = await openFiling(browser, { answers: [needed("IL", "NY")] });
  try {
    const dialog = await toQuestions(page);
    await choice(dialog, "ein", ON_FILE).check();
    await expect(dialog.getByRole("radiogroup")).toHaveCount(3);
    const names = await dialog.getByRole("heading", { level: 3 }).allInnerTexts();
    expect(names).toEqual([
      "Which EIN was in box b of those W-2s?",
      "What was in box 15 for Illinois?",
      "What was in box 15 for New York?",
    ]);
    for (const label of [SAME_EIN, NO_NUMBER, ELSE])
      await expect(choice(dialog, "IL", label)).toBeVisible();

    await choice(dialog, "IL", SAME_EIN).check();
    await choice(dialog, "NY", ELSE).check();
    await expect(dialog.getByTestId("guidance-NY")).toContainText(
      "What to do depends on what box 15 shows for New York.",
    );
    await expect(dialog.getByTestId("guidance-IL")).toHaveCount(0);
    await expect(dialog.getByRole("status")).toHaveText(
      "We can't record this answer yet. What to do next is shown below the choices.",
    );
    await expect(dialog.getByRole("button", { name: "Continue" })).toHaveCount(0);
    await expect(closeButton(dialog)).toBeVisible();
    await choice(dialog, "NY", NO_NUMBER).check();
    await expect(dialog.getByTestId("guidance-NY")).toHaveCount(0);
    await expect(closeButton(dialog)).toHaveCount(0);

    // Arrow keys pass through "not sure": the answers below are hidden, not lost.
    await choice(dialog, "ein", ON_FILE).focus();
    await page.keyboard.press("ArrowUp");
    await expect(choice(dialog, "ein", UNSURE)).toBeChecked();
    await expect(dialog.getByTestId("guidance-ein")).toContainText(
      "We can't record this yet, and that's OK.",
    );
    await expect(dialog.getByRole("radiogroup")).toHaveCount(1);
    await expect(dialog.getByRole("button", { name: "Continue" })).toHaveCount(0);
    await expect(closeButton(dialog)).toBeVisible();
    await page.keyboard.press("ArrowDown");
    await expect(choice(dialog, "ein", ON_FILE)).toBeFocused();
    await expect(choice(dialog, "IL", SAME_EIN)).toBeChecked();
    await expect(choice(dialog, "NY", NO_NUMBER)).toBeChecked();

    // Another answer to box b: "the same EIN" no longer fits, "no number" does.
    await choice(dialog, "ein", OTHER).check();
    for (const label of [A_NUMBER, NO_NUMBER, UNSURE_15])
      await expect(choice(dialog, "IL", label)).toBeVisible();
    await expect(question(dialog, "IL").getByRole("radio", { checked: true })).toHaveCount(0);
    await expect(choice(dialog, "NY", NO_NUMBER)).toBeChecked();
    await choice(dialog, "IL", UNSURE_15).check();
    await expect(dialog.getByTestId("guidance-IL")).toContainText(
      "The W-2s with Illinois on them don't all show the same.",
    );
    expect(sent).toHaveLength(1);
  } finally {
    await page.close();
  }
});

test("box b none: check both boxes, and the online warning follows the method in the form", async ({
  browser,
}) => {
  const { page, sent } = await openFiling(browser, { answers: [needed("NY")] });
  const online = (method: string) =>
    `Did you send these W-2s online? SSA asks for an EIN when W-2s are sent online, so look at your saved copy once more. The method you chose is ${method}. If that's not right, select Back and change it.`;
  try {
    let dialog = await toQuestions(page);
    await choice(dialog, "ein", NONE).check();
    // A new question and a warning at once: both are said, the question first.
    await expect(dialog.getByRole("status")).toHaveText(
      "The next question is shown below. Please check this answer. The reason is shown below the choices.",
    );
    await choice(dialog, "ein", OTHER).check();
    await expect(dialog.getByText(online("Mail (Letterstream)"))).toHaveCount(0);
    await choice(dialog, "ein", NONE).check();
    await expect(dialog.getByText(online("Mail (Letterstream)"))).toBeVisible();

    const both = dialog.getByText(/^\s*Check both boxes again\. You said box b had no EIN/);
    await choice(dialog, "NY", NO_NUMBER).check();
    await expect(both).toHaveCount(0);
    await choice(dialog, "NY", A_NUMBER).check();
    await expect(both).toContainText("but box 15 for New York showed a number.");
    await expect(dialog.getByRole("status")).toHaveText(
      "Please check this answer. The reason is shown below the choices.",
    );
    await expect(dialog.getByRole("button", { name: "Continue" })).toBeEnabled();

    for (const [method, text] of [
      ["E-file (IRS authorized provider)", "You chose E-file as the method. SSA asks for an EIN"],
      ["Other", online("Other")],
    ] as const) {
      await press(dialog, "Back");
      const form = await at(page, FORM);
      await form.locator("#filingMethod").click();
      await page.getByRole("option", { name: method, exact: true }).click();
      await press(form, "Record filing");
      dialog = await at(page, QUESTIONS);
      await expect(dialog.getByText(text)).toBeVisible();
      await expect(choice(dialog, "NY", A_NUMBER)).toBeChecked();
    }
    // The same date: the answers are still there, and nothing was asked again.
    expect(sent).toHaveLength(1);
  } finally {
    await page.close();
  }
});

test("none: the check step, what is sent, the message with a note per state, nothing kept", async ({
  browser,
}) => {
  const { page, sent } = await openFiling(browser, {
    answers: [needed("IL", "NY"), recorded("missing")],
  });
  const kept = () =>
    page.evaluate(() =>
      JSON.stringify([location.href, { ...localStorage }, { ...sessionStorage }, history.state]),
    );
  try {
    const before = await kept();
    await openButton(page).click();
    await page.locator("#filingReference").fill("Job 0417");
    await sendForm(page);
    let dialog = await at(page, QUESTIONS);
    await choice(dialog, "ein", NONE).check();
    await choice(dialog, "IL", NO_NUMBER).check();
    await choice(dialog, "NY", A_NUMBER).check();
    await press(dialog, "Continue");

    dialog = await at(page, CHECK);
    await page.keyboard.press("Enter");
    expect(sent).toHaveLength(1);
    const check = dialog.getByTestId("filing-check");
    await expect(check).toContainText("you can't change these answers in the app.");
    await expect(check.locator("dt")).toHaveText([
      "Filing date",
      "Method",
      "Reference",
      "Box b, EIN",
      "Box 15, Illinois",
      "Box 15, New York",
    ]);
    await expect(check.locator("dd")).toHaveText([
      "January 20, 2027",
      "Mail (Letterstream)",
      "Job 0417",
      'No EIN, or "Applied For"',
      "No number",
      "A number. We don't record which one.",
    ]);
    expect(await kept()).toBe(before);
    await press(dialog, "Record filing");

    dialog = await at(page, WITHOUT);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual({
      ...sent[0],
      sent: { einMasked: MASK, ein: "none", box15: { IL: "blank", NY: "other" } },
    });
    expect(await toasts(page).allInnerTexts()).toEqual([]);
    await expect(dialog.getByRole("heading", { level: 3 })).toHaveText([
      "What to do now",
      "Illinois number in box 15",
      "New York number in box 15",
    ]);
    await expect(dialog).toContainText("If you used a temporary New York number");
    await expect(dialog).toHaveAccessibleDescription(/^There's one more thing to do\./);
    expect(await kept()).toBe(before);
    await press(dialog, "Close");
    await expect(dialog).toBeHidden();
    await expect(page.locator("#filing-filed")).toBeFocused();
  } finally {
    await page.close();
  }
});

for (const [name, ein, box15, status, title] of [
  ["the EIN on file", ON_FILE, { IL: SAME_EIN, NY: NO_NUMBER }, null, RECORDED],
  ["a different EIN", OTHER, { IL: A_NUMBER, NY: NO_NUMBER }, "not_recorded", KEEP],
] as const) {
  test(`recorded after ${name}: the message says what was recorded`, async ({ browser }) => {
    const { page, sent } = await openFiling(browser, {
      answers: [needed("IL", "NY"), recorded(status)],
    });
    try {
      let dialog = await toQuestions(page);
      // No W-2 on the page, so there is no Copy D to open.
      await expect(dialog.getByText(COPY_D_HELP)).toHaveCount(0);
      await expect(dialog.getByRole("link")).toHaveCount(0);
      await choice(dialog, "ein", ein).check();
      await choice(dialog, "IL", box15.IL).check();
      await choice(dialog, "NY", box15.NY).check();
      await press(dialog, "Continue");
      dialog = await at(page, CHECK);
      const values = dialog.getByTestId("filing-check").locator("dd");
      if (ein === ON_FILE) {
        await expect(values.nth(2)).toContainText(MASK);
        await expect(values.nth(2)).toContainText("ending in 1 2 3 4");
      } else {
        await expect(values.nth(2)).toHaveText("A different EIN. We don't record the number.");
      }
      await press(dialog, "Record filing");

      dialog = await at(page, title);
      const notes = dialog.getByRole("heading", { name: /number in box 15$/, level: 3 });
      if (ein === ON_FILE) {
        expect(sent[1]?.sent).toMatchObject({ ein: "on_file", box15: { IL: "ein", NY: "blank" } });
        await expect(notes).toHaveText(["New York number in box 15"]);
        await expect(dialog).toContainText(
          "We also recorded the same number in box 15 for Illinois.",
        );
        await expect(dialog).toHaveAccessibleDescription(/with EIN\s+ending in 1 2 3 4\s+in box b/);
      } else {
        expect(sent[1]?.sent).toMatchObject({ ein: "other", box15: { IL: "other", NY: "blank" } });
        await expect(notes).toHaveText(["Illinois number in box 15", "New York number in box 15"]);
        // The closing paragraph stands between the list and the notes.
        const text = await dialog.innerText();
        const closing = text.indexOf("Some employees may have a W-2 from this app with no EIN");
        expect(closing).toBeGreaterThan(text.indexOf("It was the EIN of a payroll agent"));
        expect(closing).toBeLessThan(text.indexOf("Illinois number in box 15"));
      }
    } finally {
      await page.close();
    }
  });
}

test("Back keeps the answers; another filing date clears them and asks the server again", async ({
  browser,
}) => {
  const { page, sent } = await openFiling(browser, { answers: [needed("NY"), needed("NY")] });
  try {
    let dialog = await toQuestions(page);
    await choice(dialog, "ein", ON_FILE).check();
    await choice(dialog, "NY", SAME_EIN).check();
    await press(dialog, "Continue");
    await press(await at(page, CHECK), "Back");
    dialog = await at(page, QUESTIONS);
    await expect(choice(dialog, "ein", ON_FILE)).toBeChecked();
    await expect(choice(dialog, "NY", SAME_EIN)).toBeChecked();
    await press(dialog, "Back");

    const form = await at(page, FORM);
    await expect(form.getByText(DATE_CHANGED)).toHaveCount(0);
    const date = form.locator("#filedOn input");
    await expect(date).toHaveValue(FILED_ON);
    await date.fill("2027-01-21");
    await date.press("Tab");
    await expect(form.getByText(DATE_CHANGED)).toBeVisible();
    await press(form, "Record filing");

    dialog = await at(page, QUESTIONS);
    await expect(dialog.getByTestId("filing-questions")).toContainText("on January 21, 2027, your");
    await expect(dialog.getByRole("radio", { checked: true })).toHaveCount(0);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual({ ...sent[0], filedOn: "2027-01-21" });
  } finally {
    await page.close();
  }
});

test("refused from the check step: other questions, then none needed any more", async ({
  browser,
}) => {
  const { page, sent } = await openFiling(browser, {
    answers: [
      needed("IL", "NY"),
      needed("NY"),
      refused("filing_answers_needed", { ask: null }),
      recorded(null),
    ],
  });
  try {
    let dialog = await toQuestions(page);
    await choice(dialog, "ein", ON_FILE).check();
    await choice(dialog, "IL", NO_NUMBER).check();
    await choice(dialog, "NY", NO_NUMBER).check();
    await press(dialog, "Continue");
    await press(await at(page, CHECK), "Record filing");

    dialog = page.getByRole("dialog", { name: QUESTIONS, exact: true });
    await expect(dialog.getByTestId("filing-questions-error")).toContainText(ANSWER_AGAIN);
    await expect.poll(() => focusedText(page)).toBe(ANSWER_AGAIN);
    await expect(dialog.getByRole("radio", { checked: true })).toHaveCount(0);
    await choice(dialog, "ein", NONE).check();
    await expect(question(dialog, "IL")).toHaveCount(0);
    await choice(dialog, "NY", NO_NUMBER).check();
    await press(dialog, "Continue");
    await press(await at(page, CHECK), "Record filing");

    const form = page.getByRole("dialog", { name: FORM, exact: true });
    await expect(form.getByTestId("mark-filed-refusal")).toContainText(NOT_NEEDED);
    await expect.poll(() => focusedText(page)).toBe(NOT_NEEDED);
    expect(await toasts(page).allInnerTexts()).toEqual([]);
    await expect(form.getByRole("radio")).toHaveCount(0);
    await press(form, "Record filing");
    // Nothing was asked in the end, so the toast as before.
    await expect(toasts(page).filter({ hasText: "marked as filed." })).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(sent.map((s) => s.sent)).toEqual([
      undefined,
      { einMasked: MASK, ein: "on_file", box15: { IL: "blank", NY: "blank" } },
      { einMasked: MASK, ein: "none", box15: { NY: "blank" } },
      undefined,
    ]);
  } finally {
    await page.close();
  }
});

test("a W-2 that isn't ready, refused from the check step: back on the form with the reason", async ({
  browser,
}) => {
  const { page } = await openFiling(browser, {
    answers: [needed(), refused("w2_not_ready", { issues: ["missing_state_id"] })],
  });
  try {
    const dialog = await toQuestions(page);
    await choice(dialog, "ein", ON_FILE).check();
    await expect(dialog.getByRole("radiogroup")).toHaveCount(1);
    await press(dialog, "Continue");
    await press(await at(page, CHECK), "Record filing");
    const form = page.getByRole("dialog", { name: FORM, exact: true });
    await expect(form.getByTestId("mark-filed-refusal")).toContainText(
      'with "Use from tax year" set to 2026, even if that page says',
    );
    await expect.poll(() => focusedText(page)).toMatch(/^Not marked as filed\. A state account/);
    expect(await toasts(page).allInnerTexts()).toEqual([]);
  } finally {
    await page.close();
  }
});

for (const [name, reloadMs] of [
  ["before the window is gone", 0],
  ["after the window is gone", 1000],
] as const) {
  test(`recorded meanwhile in another tab, reloaded ${name}: an error, and the page shows it as filed`, async ({
    browser,
  }) => {
    const { page, sent } = await openFiling(browser, {
      answers: [needed("NY"), ALREADY_FILED],
      reloadMs,
    });
    try {
      const dialog = await toQuestions(page);
      await choice(dialog, "ein", ON_FILE).check();
      await choice(dialog, "NY", SAME_EIN).check();
      await press(dialog, "Continue");
      await press(await at(page, CHECK), "Record filing");

      await expect(
        page.locator(".p-toast-message-error").filter({ hasText: "Could not record the filing" }),
      ).toBeVisible();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(page.locator("#filing-filed")).toBeVisible();
      await expect(openButton(page)).toHaveCount(0);
      await expect(page.locator("#filing-filed")).toBeFocused();
      const said = await toasts(page).allInnerTexts();
      expect(said).toHaveLength(1);
      expect(said.join()).not.toContain("Filing not recorded");
      expect(sent).toHaveLength(2);
      // Nothing moves the focus away later.
      await page.waitForTimeout(500);
      await expect(page.locator("#filing-filed")).toBeFocused({ timeout: 1 });
    } finally {
      await page.close();
    }
  });
}

test("the page was left while the answers were sent, and they are refused: not recorded, and what to do", async ({
  browser,
}) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const OUT_OF_DATE =
    "Nothing was recorded. This page is out of date. Reload it, then mark the form as filed again.";
  const { page, sent } = await openFiling(browser, {
    answers: [
      needed("NY"),
      refused("filing_answers_needed", {
        message: OUT_OF_DATE,
        ask: { einMasked: MASK, states: ["IL", "NY"] },
      }),
    ],
    held,
  });
  try {
    // A page after this one in the history, to leave to while the window is open.
    await page.getByRole("link", { name: "Employees" }).first().click();
    await expect(page).toHaveURL(/\/admin\/employees/);
    await page.goBack();
    const dialog = await toQuestions(page);
    await choice(dialog, "ein", ON_FILE).check();
    await choice(dialog, "NY", SAME_EIN).check();
    await press(dialog, "Continue");
    await press(await at(page, CHECK), "Record filing");
    await expect.poll(() => sent.length).toBe(2);
    await page.goForward();
    await expect(page).toHaveURL(/\/admin\/employees/);
    await expect(page.locator("#filing-page")).toHaveCount(0);
    expect(await toasts(page).allInnerTexts()).toEqual([]);

    release();
    const toast = toasts(page).filter({ hasText: "Filing not recorded" });
    await expect(toast).toContainText("When you're ready, select Mark as filed.");
    await expect(toasts(page)).toHaveCount(1);
    await expect(page.locator(".p-toast-message-error")).toHaveCount(0);
    await expect(page.getByText("This page is out of date")).toHaveCount(0);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  } finally {
    release();
    await page.close();
  }
});

test("while it sends the window stays; with no clear answer it says so, and only Close is left", async ({
  browser,
}) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const failed: Answer = { status: 500, json: { error: "internal" } };
  const { page, sent } = await openFiling(browser, {
    answers: [needed("NY"), "offline", needed("NY"), failed],
    held,
  });
  const record = async () => {
    const questions = await toQuestions(page);
    await choice(questions, "ein", OTHER).check();
    await choice(questions, "NY", A_NUMBER).check();
    await press(questions, "Continue");
    const check = await at(page, CHECK);
    await press(check, "Record filing");
    return check;
  };
  const cantTell = async (dialog: Locator) => {
    await expect(dialog.getByTestId("filing-questions-error")).toContainText(CANT_TELL);
    await expect.poll(() => focusedText(page)).toBe(CANT_TELL);
    await expect(dialog.getByRole("button", { name: /^(Back|Record filing)$/ })).toHaveCount(0);
    await closeButton(dialog).click();
    await expect(dialog).toBeHidden();
    // "Not recorded" could be false now.
    expect((await toasts(page).allInnerTexts()).join()).not.toContain("Filing not recorded");
  };
  try {
    const dialog = await record();
    await expect.poll(() => sent.length).toBe(2);
    await expect(dialog.getByRole("button", { name: "Back" })).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(dialog).not.toHaveClass(/p-dialog-leave-active/);
    await expect(dialog).toBeVisible();

    release();
    await cantTell(dialog);
    // The server's own error is no clearer.
    await cantTell(await record());
    expect(sent).toHaveLength(4);
  } finally {
    release();
    await page.close();
  }
});

test("closing without recording: a toast, focus on the button, the form kept and the answers gone", async ({
  browser,
}) => {
  const { page, sent } = await openFiling(browser, { answers: [needed("NY"), needed("NY")] });
  const closed = async (dialog: Locator) => {
    await expect(dialog).toBeHidden();
    await expect(openButton(page)).toBeFocused();
    const toast = toasts(page).filter({ hasText: "Filing not recorded" }).last();
    await expect(toast).toContainText("When you're ready, select Mark as filed.");
  };
  try {
    await openButton(page).click();
    await page.locator("#filingReference").fill("Job 0417");
    await sendForm(page);
    let dialog = await at(page, QUESTIONS);
    await choice(dialog, "ein", ON_FILE).check();
    await choice(dialog, "NY", SAME_EIN).check();
    await press(dialog, "Continue");
    dialog = await at(page, CHECK);
    await page.mouse.click(5, 5);
    await expect(dialog).not.toHaveClass(/p-dialog-leave-active/);
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await closed(dialog);

    // The button has the focus, so Enter opens the form again.
    await page.keyboard.press("Enter");
    const form = page.getByRole("dialog", { name: FORM, exact: true });
    await expect(form).not.toHaveClass(/p-dialog-enter-active/);
    await expect(form.locator("#filedOn input")).toHaveValue(FILED_ON);
    await expect(form.locator("#filingReference")).toHaveValue("Job 0417");
    await press(form, "Record filing");
    dialog = await at(page, QUESTIONS);
    await expect(dialog.getByRole("radio", { checked: true })).toHaveCount(0);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(sent[0]);

    await choice(dialog, "ein", UNSURE).check();
    await closeButton(dialog).click();
    await closed(dialog);
  } finally {
    await page.close();
  }
});

test("320 px: nothing scrolls sideways, whole rows can be tapped, the buttons stack and stay in view", async ({
  browser,
}) => {
  const { page } = await openFiling(browser, { w2s: ONE_W2, answers: [needed("IL", "NY")] });
  const box = async (locator: Locator) => {
    const got = await locator.boundingBox();
    if (!got) throw new Error("not shown");
    return got;
  };
  /** The main button above Back, both as wide as each other and easy to tap. */
  const stacked = async (dialog: Locator, main: Locator) => {
    const back = dialog.getByRole("button", { name: "Back", exact: true });
    const [top, bottom] = [await box(main), await box(back)];
    expect(top.y + top.height).toBeLessThanOrEqual(bottom.y);
    expect(Math.abs(top.width - bottom.width)).toBeLessThanOrEqual(1);
    expect(top.width).toBeGreaterThan(200);
    expect(Math.min(top.height, bottom.height)).toBeGreaterThanOrEqual(44);
    await expect(main).toBeInViewport({ ratio: 1 });
    await expect(back).toBeInViewport({ ratio: 1 });
  };
  try {
    await page.setViewportSize({ width: 320, height: 640 });
    let dialog = await toQuestions(page);
    const next = dialog.getByRole("button", { name: "Continue", exact: true });
    expect((await box(dialog)).width).toBeLessThanOrEqual(320 * 0.95);
    expect(await sideways(dialog)).toBe(false);
    await stacked(dialog, next);
    await expect(dialog.getByRole("heading", { name: QUESTIONS })).toBeInViewport({ ratio: 1 });

    const labels = question(dialog, "ein").locator("label");
    await expect(labels).toHaveCount(4);
    for (const label of await labels.all())
      expect((await box(label)).height).toBeGreaterThanOrEqual(44);
    const row = labels.first();
    const size = await box(row);
    await row.click({ position: { x: size.width - 4, y: size.height / 2 } });
    await expect(choice(dialog, "ein", ON_FILE)).toBeChecked();

    // The longest text on the page; the title and the buttons don't move.
    await choice(dialog, "IL", ELSE).check();
    await expect(dialog.getByTestId("guidance-IL")).toBeInViewport();
    expect(await sideways(dialog)).toBe(false);
    await expect(dialog.getByRole("heading", { name: QUESTIONS })).toBeInViewport({ ratio: 1 });
    await stacked(dialog, closeButton(dialog));

    await choice(dialog, "IL", SAME_EIN).check();
    await choice(dialog, "NY", SAME_EIN).check();
    await press(dialog, "Continue");
    dialog = await at(page, CHECK);
    await expect(dialog.getByText("Please read this once more.")).toBeInViewport();
    expect(await sideways(dialog)).toBe(false);
    await stacked(dialog, dialog.getByRole("button", { name: "Record filing", exact: true }));
    const list = dialog.getByTestId("filing-check");
    const [term, value] = [
      await box(list.locator("dt").last()),
      await box(list.locator("dd").last()),
    ];
    expect(term.y + term.height).toBeLessThanOrEqual(value.y + 1);
  } finally {
    await page.close();
  }
});

test("a filed year whose EIN isn't known: changed W-2s go to support, the others are compared first", async ({
  browser,
}) => {
  const changed = { corrected: true, correctionToFurnish: true, furnished: "printed" };
  const former = (employeeId: number, legalName: string) => ({
    employeeId,
    legalName,
    terminationDate: "2026-06-30",
    accessThrough: "2027-10-15",
    signIn: "can_sign_in",
    paperHandedOn: null,
  });
  const setup = {
    w2s: [
      w2(71, "Ana One", changed),
      w2(72, "Ben Two", { ...changed, furnished: "online", consented: true }),
      w2(73, "Cal Three"),
      w2(74, "Dee Four", { corrected: true, furnished: "paper" }),
    ],
    former: [former(72, "Ben Two"), former(73, "Cal Three")],
  };
  const TAG = "W-2 changed: contact support";
  const rowOf = (page: Page, name: string) =>
    page.locator(".w2-table tbody tr").filter({ hasText: name });
  const formerRow = (page: Page, name: string) =>
    page.getByTestId("w2-former-access").getByRole("listitem").filter({ hasText: name });

  const { page } = await openFiling(browser, { ...setup, filed: { einNotRecorded: true } });
  try {
    const banner = page.getByTestId("w2-paper-correction-banner");
    await expect(banner).toContainText(
      "2 employees' 2026 W-2s changed after they got them. Don't give them new copies from this app.",
    );
    for (const name of ["Ana One", "Ben Two"]) {
      const row = rowOf(page, name);
      await expect(shownText(row, TAG)).toBeVisible();
      await expect(shownText(row, "Don't print a new copy. Contact support.")).toBeVisible();
      await expect(row.getByRole("button")).toHaveText(["Download Copy D"]);
      await expect(row.getByText(COMPARE)).toHaveCount(0);
    }
    for (const [name, label] of [
      ["Cal Three", "Print packet"],
      ["Dee Four", "Print corrected W-2"],
    ] as const) {
      const row = rowOf(page, name);
      await expect(shownText(row, COMPARE)).toBeVisible();
      await expect(row.getByRole("button", { name: label })).toHaveAccessibleDescription(COMPARE);
      await expect(row.getByText(TAG)).toHaveCount(0);
    }
    const ben = formerRow(page, "Ben Two");
    await expect(ben.getByText("Contact support", { exact: true })).toBeVisible();
    await expect(ben.getByRole("button")).toHaveCount(0);
    await expect(
      formerRow(page, "Cal Three").getByRole("button", { name: /^Mark handed on paper/ }),
    ).toBeVisible();
  } finally {
    await page.close();
  }

  // guard: the EIN is known, so the page is as before.
  const { page: known } = await openFiling(browser, { ...setup, filed: { einNotRecorded: false } });
  try {
    await expect(known.getByTestId("w2-paper-correction-banner")).toContainText(
      "1 employee needs a corrected paper W-2 for 2026.",
    );
    await expect(shownText(rowOf(known, "Ana One"), "Corrected copy needed")).toBeVisible();
    await expect(rowOf(known, "Ana One").getByRole("button")).toHaveCount(3);
    await expect(rowOf(known, "Ben Two").getByText("Corrected copy needed")).toHaveCount(0);
    await expect(formerRow(known, "Ben Two").getByRole("button")).toHaveCount(1);
    await expect(known.getByText(COMPARE)).toHaveCount(0);
  } finally {
    await known.close();
  }
});
