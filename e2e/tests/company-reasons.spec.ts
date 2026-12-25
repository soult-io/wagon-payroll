/**
 * PAY-304 item 3, PR 2: the window that asks whether the old business name or
 * address was wrong on the W-2s given out, alone and together with the EIN; the
 * messages after it; and the address that can't be left incomplete. In a real
 * browser, with the profile API answered here, so nothing is saved. Strings
 * typed out from pay-304-item3-copy.md, sections 3, 5 and 7, and for the EIN
 * from the PAY-299 copy. Independent test author. Synthetic data only.
 */

import { type Browser, expect, type Locator, type Page, test } from "@playwright/test";
import { LIVE_QA, loadEphemeralState, newAuthedPage } from "./qa.js";
import { fits, lowestContrast } from "./support/look.js";

// ------------------------------------------------------------------ the texts

const T1 = "Before we save: W-2s you already gave out";
const Q_NAME = "Was the old business name wrong on the W-2s, or did it change later?";
const Q_ADDRESS = "Was the old address wrong on the W-2s, or did it change later?";
const Q_MISSING = "Add your address to W-2s already given out?";
const Q_EIN = "Why are you changing your EIN?";
const WRONG = "It was wrong on the W-2s";
const RIGHT = "It was right when I gave them out";
const UNSURE = "I'm not sure";
const TYPED_WRONG = "The old number was typed wrong";
const NEW_EIN = "We got a new EIN, or the business changed";
const HELP = {
  name: [
    "For example, a typo, or your trade name without your legal name.",
    "For example, the name changed later, or you're only changing how it's written.",
  ],
  address: [
    "For example, a typo, or you'd already moved.",
    'For example, you moved later, or you\'re only changing how it\'s written, like "St" to "Street".',
  ],
};
const H2 = "Answer each question to see what happens next.";
const G_NAME =
  'Nothing has been saved. Look at the letter the IRS sent when you got your EIN, or at your business registration papers. If you\'re a sole proprietor, your legal name is your own name, not your trade name. If the old name here was your legal name when you gave out the W-2s, choose "It was right when I gave them out". If not, choose "It was wrong on the W-2s". If the papers don\'t agree, ask a tax professional.';
const G_ADDRESS =
  'Nothing has been saved. Think back to the day you gave out the W-2s. If the old address was your business address then, choose "It was right when I gave them out". If it never was, or you\'d already moved, choose "It was wrong on the W-2s".';
const G2 =
  "If it was right for some employees and wrong for others, contact support before you save.";

const B1 =
  "Did you already file your 2026 W-2s with Social Security (SSA)? If so, select Cancel and mark them as filed first. Your employees need Form W-2c, not the corrected W-2s this app makes. If you can't mark them as filed, or if SSA got the right name and address, contact support before you save.";
const B1_YEARS =
  "Did you already file any of your 2025 and 2026 W-2s with Social Security (SSA)? If so, select Cancel and mark those years as filed first. Those employees need Form W-2c, not the corrected W-2s this app makes. If you can't mark a year as filed, or if SSA got the right name and address, contact support before you save.";
const EIN_BOX = (problem: string) =>
  `Did you already file your 2026 W-2s with Social Security (SSA) ${problem}? If so, select Cancel and mark them as filed first. Your employees need Form W-2c, not the corrected W-2s this app makes. If you can't mark them as filed, or if SSA got the right EIN, contact support before you save.`;

const ONLINE =
  "Employees who get their W-2 online usually have the corrected one by the next morning, and we email them.";
const R1 = (which: string) =>
  `We make a corrected W-2, marked CORRECTED, for everyone who was given one ${which}. ${ONLINE}`;
const R2 = `We make a corrected W-2, marked CORRECTED, for everyone whose W-2 needs one. ${ONLINE}`;
const R2_UNREADABLE = `Some employees may need a corrected W-2. If so, we make one, marked CORRECTED. ${ONLINE}`;
const R3 = (parts: string) => `Corrected W-2s also show your new ${parts}.`;
const R4 = "Other W-2s you already gave out stay as they are.";
const R5 =
  "W-2s you already gave out stay as they are. Nobody gets a corrected W-2 for this change.";
const R6 = (parts: string) =>
  `New W-2s, and the W-3 for years you haven't marked as filed, show the new ${parts}.`;
const R7 =
  "Where we can't tell what a W-2 shows, we don't correct it automatically just because the name or address was wrong. After you save, look at the employee's copy. If it's wrong, print their W-2, write CORRECTED on Copies B, C and 2 if it isn't printed there, and give it to them. The W-2 list marks these W-2s \"Check business name and address\". If you already printed a paper Copy A (the SSA's copy) with the wrong details, check the VOID box at the top of it. Don't send it, unless a correct W-2 is on the same page. Then send the whole page.";
const R8 = "Your 2025 W-2s are marked as filed, so this doesn't change or correct them.";
const STATE_DEFAULTS =
  "If you left your New York or Illinois account number blank, we use your EIN there. Corrected W-2s will show the EIN you just typed there too. A state number you typed in yourself stays as it is.";

const D1 =
  "Print the corrected copies for employees who get their W-2 on paper, and give or mail them. We don't mail paper W-2s.";
const D1_ONE =
  "If the employee gets their W-2 on paper, print the corrected copy and give or mail it to them. We don't mail paper W-2s.";
const D2 =
  "Wait until everyone has their corrected copy before you mark the W-2s as filed in this app. After that, we don't send any more corrected copies. Your SSA due date stays the same.";
const D2_ONE =
  "Wait until the employee has the corrected copy before you mark the W-2s as filed in this app. After that, we don't send any more corrected copies. Your SSA due date stays the same.";
const D1_ANY =
  "If anyone needs a corrected copy on paper, print it and give or mail it to them. We don't mail paper W-2s.";
const D1_ANY_ONE =
  "If the employee needs a corrected copy on paper, print it and give or mail it to them. We don't mail paper W-2s.";
/** No corrected copy is certain. */
const D2_ANY =
  "If anyone needs a corrected copy, wait until they have it before you mark the W-2s as filed in this app. After that, we don't send any more corrected copies. Your SSA due date stays the same.";
const D3 =
  "If you've already sent these W-2s to a state, ask that state whether it wants a correction.";
const D4 = (years = "2026") =>
  `When you file your ${years} W-2s with SSA, use the business name on the Forms 941 (quarterly payroll tax returns) you sent to the IRS for the same year. Check your own copies: the Forms 941 and the W-3 in this app show the name on file now. If the ones you sent show more than one name, ask a tax professional.`;
const D5 = "If your business moved, tell the IRS on Form 8822-B.";
const D6 = "If your business changed its legal name, write to the IRS to tell them.";
const D7 =
  "If your business moved or changed its legal name, also update it with each state agency where you have a payroll tax or unemployment account. This app doesn't do that for you.";
const STATE_FOLLOW_UP =
  "If you typed in a state number that includes the wrong EIN, change it under State tax account numbers right after you save. If you sent W-2s, payroll tax returns or unemployment reports to a state with the wrong EIN, ask the state agency you sent them to how to correct them.";
const FEDERAL_FOLLOW_UP =
  'If you filed Forms 941 (your quarterly payroll tax returns) or other federal tax forms with a wrong EIN, ask the IRS or a tax professional how to fix them. If a Form 941 for the same year has a wrong EIN, also enter that EIN in box h of your Form W-3, "Other EIN used this year".';
const STATE_WITHOUT_EIN =
  "If you already sent W-2s to a state without an EIN, ask that state how to correct them.";
const OLD_EIN_WAGES =
  "Use the EIN your business had when it paid these wages. If you've gotten a new EIN since then, don't enter the new one here yet.";

const SHOWN_BELOW = "What to do next is shown below the choices.";
const SR1 = "Answer the next question.";
const SR2 = "This can't be saved yet. What to do is shown below the choices.";

const SAVE = "Save company profile";
const SAVE_AND_CORRECT = "Save and correct W-2s";
const KEEP = "Keep what's on file";

const X1 =
  "Nothing was saved. You've already given out W-2s, so your business address can't be left incomplete. Fill in address line 1, city, state, ZIP and country, then save again.";
const X2 = "Your company profile is saved. The name and address on file are the ones you typed.";
const X3 =
  "Nothing was saved. The company profile changed while the window was open. Check what you typed, then select Save company profile again.";
const X4 =
  "We can't tell whether your changes were saved. Reload this page, open the Company tab, and check your company profile before you try again.";
const X5 =
  "Nothing was saved. This page is out of date. Reload it, then make your change and save again.";
const CHANGED_MEANWHILE =
  "Nothing was saved. Something changed while this window was open. Read this again, then choose what to do.";
const NO_ANSWER =
  "We can't tell whether that was saved. Check your connection and try again. Trying again is safe.";
const N1 = "Nothing was saved. Everything you typed is still here.";
const N2 = "Nothing was saved. The form shows what's on file.";
const N3 =
  "Nothing was saved. We took out the changes that can't be saved yet. Your other changes are still here. To save them, select Save company profile.";
const H1 =
  "This business name and address go on your W-2s. If you change them after you've given out W-2s, we may ask you about it before we save.";

const SAVED = "Company profile saved";
const S1 = `We make a corrected W-2 for everyone whose W-2 needs one. ${ONLINE}`;
const S1_KNOWN = `We make a corrected W-2 for everyone we know was given one with the wrong details. ${ONLINE}`;
const S1_UNREADABLE = `Some employees may need a corrected W-2. ${ONLINE}`;
const OTHERS =
  'Some other W-2s may need one too, but we can\'t tell. Look for "Check business name and address" in the same list, and check them before you mark the W-2s as filed.';
const C2 =
  "To see who needs a paper copy, open Tax filings, set the year to 2026, and select the W-2/W-3 row. Wait until everyone has their corrected copy before you mark the W-2s as filed.";
const S2 = "W-2s you already gave out stay as they are.";
const S2B =
  'Some W-2s need a check. Open Tax filings, set the year to 2026, and select the W-2/W-3 row. Look for "Check business name and address". Do this before you mark the W-2s as filed.';
const S2B_YEARS =
  'Some W-2s need a check. Open Tax filings. For each of 2025 and 2026, set the year and select the W-2/W-3 row. Look for "Check business name and address". Do this before you mark the W-2s as filed.';
const S3 =
  'Chose "It was wrong on the W-2s" by mistake? Fix it now, before corrected W-2s go out overnight. Put the old name or address back and save. If we ask about that, choose "It was right when I gave them out". Then make your change again and choose the right answer. If corrected W-2s have already gone out, contact support.';
const S4 =
  'Chose the wrong answer? You can fix it until you mark the W-2s as filed. Put the old name or address back and save. If we ask about that, choose "It was right when I gave them out". Then make your change again and choose the right answer.';
const S5 =
  "Your 2025 W-2s are marked as filed, so this didn't change or correct them. If the old name or address was wrong or missing on them, open Tax filings, set the year to 2025, and select the W-2/W-3 row to see what to do.";
const S5_YEARS =
  "Your 2024 and 2025 W-2s are marked as filed, so this didn't change or correct them. If the old name or address was wrong or missing on them, open Tax filings. For each of 2024 and 2025, set the year and select the W-2/W-3 row to see what to do.";

// ------------------------------------------------------------------ the API

const EIN = "00-1234567";
const OLD = {
  legalName: "Example Co",
  address: { line1: "1 Main St", city: "Springfield", state: "IL", zip: "62701", country: "US" },
};
const NEW = { name: "Renamed Fixture Inc", line1: "22 Moved Road" };
/** Nothing of these may show in the window, a message, a note or an error. */
const SECRETS = [OLD.legalName, NEW.name, OLD.address.line1, NEW.line1, "Springfield", "62701"];

interface Year {
  taxYear: number;
  employees: number;
  notKnown: number;
  stateLines: boolean;
}
const year = (o: Partial<Year> = {}): Year => ({
  taxYear: 2026,
  employees: 3,
  notKnown: 0,
  stateLines: true,
  ...o,
});
const asked = (...years: Year[]) => ({ was: "readable", years: years.length ? years : [year()] });
const missing = (...years: Year[]) => ({ was: "missing", years: years.length ? years : [year()] });
interface Ask {
  revision?: number;
  ein?: { status: string } | null;
  name?: object | null;
  address?: object | null;
}
type Given = { taxYear: number; employees: number; filed: boolean }[];
const GIVEN: Given = [{ taxYear: 2026, employees: 3, filed: false }];
const FILED_2025 = { taxYear: 2025, employees: 2, filed: true };

type Answer = { status: number; json: object } | "offline";
const refused = (ask: Ask, w2sGiven = GIVEN): Answer => ({
  status: 409,
  json: {
    error: "company_reasons_needed",
    message: X5,
    ask: { revision: 412, ein: null, name: null, address: null, ...ask },
    w2sGiven,
  },
});
const NOTHING_LEFT = refused({ revision: 413 });
const INCOMPLETE: Answer = {
  status: 409,
  json: { error: "company_address_incomplete", message: X1 },
};
const ok = (
  employerChanged = { name: true, address: true },
  o: { einChanged?: boolean; w2sGiven?: Given } = {},
): Answer => ({
  status: 200,
  json: { einChanged: o.einChanged ?? false, employerChanged, w2sGiven: o.w2sGiven ?? GIVEN },
});

type Sent = Record<string, unknown> & { legalName: string; address: object };

/** Opens the Company tab; each PUT takes the next answer. A 200 saves what was sent. */
async function openCompany(
  browser: Browser,
  answers: Answer[],
  width?: number,
  address: object | null = OLD.address,
) {
  test.skip(LIVE_QA, "live QA is read-only (spec 14 §3)");
  const user = loadEphemeralState()?.admin;
  test.skip(!user, "ephemeral state missing — run the journeys first");
  if (!user) throw new Error("unreachable");
  const page = await newAuthedPage(browser, user);
  if (width) await page.setViewportSize({ width, height: 640 });
  const sent: Sent[] = [];
  const server = { ...OLD, address, down: false };
  const profile = (w2sGiven: Given = GIVEN) => ({
    id: 1,
    legalName: server.legalName,
    address: server.address,
    einMasked: "••••4321",
    einStatus: "readable",
    w2sGiven,
  });
  await page.route("**/api/admin/company", async (route) => {
    if (route.request().method() === "GET") {
      if (server.down) return route.abort();
      return route.fulfill({ json: { company: profile() } });
    }
    const body = route.request().postDataJSON() as Sent;
    sent.push(body);
    const answer = answers.shift();
    if (!answer || answer === "offline") return route.abort();
    if (answer.status !== 200) return route.fulfill(answer);
    Object.assign(server, { legalName: body.legalName, address: body.address });
    const { w2sGiven, ...rest } = answer.json as { w2sGiven: Given };
    return route.fulfill({ json: { company: profile(w2sGiven), ...rest } });
  });
  await page.goto("/admin/config");
  await page.getByRole("tab", { name: "Company" }).click();
  await expect(page.locator("#legalName")).toHaveValue(OLD.legalName);
  return { page, sent, server };
}

const saveButton = (page: Page) => page.getByRole("button", { name: SAVE });
interface Typed {
  name?: boolean;
  address?: boolean;
  ein?: boolean;
}
async function type(page: Page, { name = true, address = true, ein = false }: Typed = {}) {
  if (name) await page.locator("#legalName").fill(NEW.name);
  if (address) await page.locator("#cLine1").fill(NEW.line1);
  if (ein) await page.locator("#ein").fill(EIN);
}
/** Type, save and wait for the window. */
async function openWindow(page: Page, typed?: Typed): Promise<Locator> {
  await type(page, typed);
  await page.getByRole("tabpanel").getByRole("button", { name: SAVE }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).not.toHaveClass(/p-dialog-enter-active/);
  await expect(dialog.getByRole("heading", { name: T1 })).toBeFocused();
  return dialog;
}

const group = (dialog: Locator, question: string) =>
  dialog.getByRole("radiogroup", { name: question, exact: true });
const choice = (dialog: Locator, question: string, answer: string) =>
  group(dialog, question).getByRole("radio", { name: answer });
const answerWith = (dialog: Locator, question: string, answer: string) =>
  group(dialog, question).getByText(answer, { exact: true }).click();
const buttons = (dialog: Locator) => dialog.locator(".p-dialog-footer").getByRole("button");
const items = (dialog: Locator, heading: string) =>
  dialog
    .getByRole("heading", { name: heading, exact: true })
    .locator("xpath=following-sibling::ul[1]/li");
const failure = (dialog: Locator) => dialog.getByTestId("ein-error");
/** The note under the form: it stands in a status container. */
const noteUnder = (page: Page, text: string) =>
  page.getByRole("tabpanel").getByRole("status").getByText(text, { exact: true });

const toasts = (page: Page) => page.locator(".p-toast-message");
/** Exactly these messages: [summary, detail], in order; sticky ones have waited. */
async function expectToasts(page: Page, ...want: [string, string?][]): Promise<void> {
  await expect(toasts(page)).toHaveCount(want.length);
  for (const [i, [summary, detail]] of want.entries()) {
    const toast = toasts(page).nth(i);
    // The success message goes by itself after some seconds; the others stay.
    if (detail === undefined) await expect(toast).toHaveText(summary);
    else {
      await expect(toast.locator(".p-toast-summary")).toHaveText(summary);
      await expect(toast.locator(".p-toast-detail")).toHaveText(detail);
    }
  }
}
async function noSecrets(...where: Locator[]): Promise<void> {
  for (const el of where) for (const s of SECRETS) await expect(el).not.toContainText(s);
}

// ------------------------------------------------------------------ the questions

test("three questions in one window, in the order name, address, EIN; nothing chosen, only Cancel", async ({
  browser,
}) => {
  const { page } = await openCompany(browser, [
    refused({ name: asked(), address: asked(), ein: { status: "readable" } }),
  ]);
  try {
    const dialog = await openWindow(page, { ein: true });
    await expect(dialog).toHaveAccessibleName(T1);
    await expect(dialog.getByRole("heading", { level: 3 })).toHaveText([Q_NAME, Q_ADDRESS, Q_EIN]);
    await expect(dialog.getByRole("radiogroup")).toHaveCount(3);
    await expect(dialog.getByRole("radio", { checked: true })).toHaveCount(0);
    for (const [q, part] of [
      [Q_NAME, "name"],
      [Q_ADDRESS, "address"],
    ] as const) {
      const [wrong, right] = HELP[part];
      await expect(group(dialog, q).getByRole("radio")).toHaveCount(3);
      const labels = await group(dialog, q).locator("label").allInnerTexts();
      expect(labels.map((l) => l.replace(/\s*\n\s*/g, " | "))).toEqual([
        `${WRONG} | ${wrong}`,
        `${RIGHT} | ${right}`,
        UNSURE,
      ]);
    }
    for (const label of [TYPED_WRONG, NEW_EIN, UNSURE]) {
      await expect(choice(dialog, Q_EIN, label)).toBeVisible();
    }
    // One name per group, so the browser keeps the answers apart.
    const names = await dialog
      .getByRole("radio")
      .evaluateAll((els) => [...new Set(els.map((e) => (e as HTMLInputElement).name))]);
    expect(names).toHaveLength(3);
    const hint = dialog.locator(".p-dialog-footer").getByText(H2, { exact: true });
    await expect(hint).toBeVisible();
    await expect(buttons(dialog)).toHaveText(["Cancel"]);
    const [text, cancel] = [await hint.boundingBox(), await buttons(dialog).boundingBox()];
    expect((text?.y ?? 0) + (text?.height ?? 0)).toBeLessThanOrEqual(cancel?.y ?? 0);
    expect(await lowestContrast(hint)).toBeGreaterThanOrEqual(4.5);
    await expect(dialog.getByRole("heading", { name: "When you save" })).toHaveCount(0);
    await noSecrets(dialog);
  } finally {
    await page.close();
  }
});

for (const { title, part, years, texts } of [
  {
    title: "one employee",
    part: "name",
    years: [year({ employees: 1 })],
    texts: ["By our records, you gave 1 employee a 2026 W-2 with the old business name."],
  },
  {
    title: "several, and one not known",
    part: "name",
    years: [year({ notKnown: 1 })],
    texts: [
      "By our records, you gave 3 employees a 2026 W-2 with the old business name.",
      "For 1 employee, we can't tell which business name is on their 2026 W-2.",
    ],
  },
  {
    title: "only not known",
    part: "name",
    years: [year({ employees: 0, notKnown: 2 })],
    texts: ["For 2 employees, we can't tell which business name is on their 2026 W-2."],
  },
  {
    title: "two years",
    part: "address",
    years: [year({ taxYear: 2025, employees: 1, notKnown: 1 }), year({ notKnown: 2 })],
    texts: [
      "By our records, you gave 1 employee a 2025 W-2 with the old address.",
      "For 1 employee, we can't tell which address is on their 2025 W-2.",
      "By our records, you gave 3 employees a 2026 W-2 with the old address.",
      "For 2 employees, we can't tell which address is on their 2026 W-2.",
    ],
  },
] as const) {
  test(`the count of the question on the ${part}: ${title}`, async ({ browser }) => {
    const { page } = await openCompany(browser, [refused({ [part]: asked(...years) })]);
    try {
      const dialog = await openWindow(page, { name: part === "name", address: part !== "name" });
      const question = part === "name" ? Q_NAME : Q_ADDRESS;
      await expect(dialog.getByRole("heading", { level: 3 })).toHaveText([question]);
      for (const t of texts) await expect(dialog.getByText(t, { exact: true })).toBeVisible();
      expect((await dialog.innerText()).match(/By our records|For \d+ employee/g)).toHaveLength(
        texts.length,
      );
      await expect(group(dialog, question)).toHaveAccessibleDescription(texts.join(" "));
    } finally {
      await page.close();
    }
  });
}

// ------------------------------------------------------------------ what happens, for every answer

interface Result {
  title: string;
  ask: Ask;
  given?: Given;
  answers: [question: string, answer: string][];
  box?: string;
  save: string[];
  todo: string[];
  button?: string;
  sent: Record<string, unknown>;
}
const WITH_EIN = { status: "readable" };
const NO_ONE = { taxYear: 2026, employees: 1, filed: false };
const RESULTS: Result[] = [
  {
    title: "the name was wrong",
    ask: { name: asked() },
    answers: [[Q_NAME, WRONG]],
    box: B1,
    save: [R1("with the wrong name")],
    todo: [D1, D2, D3, D7],
    sent: { employerChange: { revision: 412, name: "wrong" } },
  },
  {
    title: "the address was wrong, one employee, no state line",
    ask: { address: asked(year({ employees: 1, stateLines: false })) },
    given: [NO_ONE],
    answers: [[Q_ADDRESS, WRONG]],
    box: B1,
    save: [R1("with the wrong address")],
    todo: [D1_ONE, D2_ONE, D7],
    sent: { employerChange: { revision: 412, address: "wrong" } },
  },
  {
    title: "both were wrong, in two years",
    ask: {
      name: asked(year({ taxYear: 2025, stateLines: false }), year()),
      address: asked(year({ taxYear: 2025, stateLines: false }), year()),
    },
    given: [{ taxYear: 2025, employees: 3, filed: false }, ...GIVEN],
    answers: [
      [Q_NAME, WRONG],
      [Q_ADDRESS, WRONG],
    ],
    box: B1_YEARS,
    save: [R1("with the wrong name or address")],
    todo: [D1, D2, D3, D7],
    sent: { employerChange: { revision: 412, name: "wrong", address: "wrong" } },
  },
  {
    title: "the name was right",
    ask: { name: asked() },
    answers: [[Q_NAME, RIGHT]],
    save: [R5, R6("name")],
    todo: [D4(), `${D6} ${D7}`],
    button: SAVE,
    sent: { employerChange: { revision: 412, name: "changed" } },
  },
  {
    title: "the address was right",
    ask: { address: asked() },
    answers: [[Q_ADDRESS, RIGHT]],
    save: [R5, R6("address")],
    todo: [`${D5} ${D7}`],
    button: SAVE,
    sent: { employerChange: { revision: 412, address: "changed" } },
  },
  {
    title: "both were right, with a filed year",
    ask: { name: asked(), address: asked() },
    given: [FILED_2025, ...GIVEN],
    answers: [
      [Q_NAME, RIGHT],
      [Q_ADDRESS, RIGHT],
    ],
    save: [R5, R6("name and address")],
    todo: [D4(), `${D5} ${D6} ${D7}`],
    button: SAVE,
    sent: { employerChange: { revision: 412, name: "changed", address: "changed" } },
  },
  {
    title: "the name was wrong, the address right, with a filed year",
    ask: { name: asked(), address: asked() },
    given: [FILED_2025, ...GIVEN],
    answers: [
      [Q_NAME, WRONG],
      [Q_ADDRESS, RIGHT],
    ],
    box: B1,
    save: [R1("with the wrong name"), R3("address"), R4, R8],
    todo: [D1, D2, D3, `${D5} ${D7}`],
    sent: { employerChange: { revision: 412, name: "wrong", address: "changed" } },
  },
  {
    title: "no address on the W-2s: nothing to choose",
    ask: { address: missing(year({ notKnown: 0 })) },
    answers: [],
    box: B1,
    save: [R1("without your address")],
    todo: [D1, D2, D3],
    sent: { employerChange: { revision: 412, address: "wrong" } },
  },
  {
    title: "no address, and the name was wrong",
    ask: { name: asked(), address: missing() },
    answers: [[Q_NAME, WRONG]],
    box: B1,
    save: [R1("with the wrong name or without your address")],
    todo: [D1, D2, D3, D7],
    sent: { employerChange: { revision: 412, name: "wrong", address: "wrong" } },
  },
  {
    title: "no address, and the name was right",
    ask: { name: asked(), address: missing() },
    answers: [[Q_NAME, RIGHT]],
    box: B1,
    save: [R1("without your address"), R3("name"), R4],
    todo: [D1, D2, D3, D4(), `${D6} ${D7}`],
    sent: { employerChange: { revision: 412, name: "changed", address: "wrong" } },
  },
  {
    title: "wrong, but nobody's W-2 is known to show it",
    ask: { name: asked(year({ employees: 0, notKnown: 3 })) },
    given: [FILED_2025, ...GIVEN],
    answers: [[Q_NAME, WRONG]],
    box: B1,
    save: [R7, R8],
    todo: [D2_ANY, D3, D7],
    button: SAVE,
    sent: { employerChange: { revision: 412, name: "wrong" } },
  },
  {
    title: "wrong, and some W-2s are not known",
    ask: { address: asked(year({ employees: 2, notKnown: 1 })) },
    answers: [[Q_ADDRESS, WRONG]],
    box: B1,
    save: [R1("with the wrong address"), R7],
    todo: [D1, D2, D3, D7],
    sent: { employerChange: { revision: 412, address: "wrong" } },
  },
  {
    title: "right, and some W-2s are not known: nothing to check",
    ask: { address: asked(year({ employees: 2, notKnown: 1 })) },
    answers: [[Q_ADDRESS, RIGHT]],
    save: [R5, R6("address")],
    todo: [`${D5} ${D7}`],
    button: SAVE,
    sent: { employerChange: { revision: 412, address: "changed" } },
  },
  {
    title: "the EIN was typed wrong, name and address right",
    ask: { name: asked(), address: asked(), ein: WITH_EIN },
    answers: [
      [Q_NAME, RIGHT],
      [Q_ADDRESS, RIGHT],
      [Q_EIN, TYPED_WRONG],
    ],
    box: EIN_BOX("under a wrong EIN"),
    save: [R2, R3("name and address"), R6("name and address"), STATE_DEFAULTS],
    todo: [D1, D2, D4(), `${D5} ${D6} ${D7}`, STATE_FOLLOW_UP, FEDERAL_FOLLOW_UP],
    sent: {
      einChangeReason: "typed_wrong",
      employerChange: { revision: 412, name: "changed", address: "changed" },
    },
  },
  {
    title: "the EIN was typed wrong, and the address was wrong",
    ask: { address: asked(), ein: WITH_EIN },
    given: [FILED_2025, ...GIVEN],
    answers: [
      [Q_ADDRESS, WRONG],
      [Q_EIN, TYPED_WRONG],
    ],
    box: EIN_BOX("under a wrong EIN"),
    save: [R2, STATE_DEFAULTS, R8],
    todo: [D1, D2, D3, D7, STATE_FOLLOW_UP, FEDERAL_FOLLOW_UP],
    sent: {
      einChangeReason: "typed_wrong",
      employerChange: { revision: 412, address: "wrong" },
    },
  },
  {
    title: "no EIN on file, the name was right",
    ask: { name: asked(), ein: { status: "missing" } },
    answers: [[Q_NAME, RIGHT]],
    box: EIN_BOX("with no EIN or a wrong one"),
    save: [R2, R3("name"), R6("name")],
    todo: [D1, D2, D4(), `${D6} ${D7}`, STATE_WITHOUT_EIN],
    sent: {
      einChangeReason: "not_on_file",
      employerChange: { revision: 412, name: "changed" },
    },
  },
  {
    title: "an unreadable EIN is the only thing to correct",
    ask: { address: asked(), ein: { status: "unreadable" } },
    answers: [[Q_ADDRESS, RIGHT]],
    box: EIN_BOX("under a wrong EIN"),
    save: [R2_UNREADABLE, R3("address"), R6("address"), STATE_DEFAULTS],
    todo: [D1_ANY, D2_ANY, `${D5} ${D7}`, STATE_FOLLOW_UP, FEDERAL_FOLLOW_UP],
    button: SAVE,
    sent: {
      einChangeReason: "not_on_file",
      employerChange: { revision: 412, address: "changed" },
    },
  },
  {
    title: "an unreadable EIN is the only thing to correct, one employee",
    ask: { name: asked(year({ employees: 1 })), ein: { status: "unreadable" } },
    given: [NO_ONE],
    answers: [[Q_NAME, RIGHT]],
    box: EIN_BOX("under a wrong EIN"),
    save: [R2_UNREADABLE, R3("name"), R6("name"), STATE_DEFAULTS],
    todo: [D1_ANY_ONE, D2_ANY, D4(), `${D6} ${D7}`, STATE_FOLLOW_UP, FEDERAL_FOLLOW_UP],
    button: SAVE,
    sent: {
      einChangeReason: "not_on_file",
      employerChange: { revision: 412, name: "changed" },
    },
  },
  {
    title: "no address on file, but nobody's W-2 is known to be without one",
    ask: { address: missing(year({ employees: 0, notKnown: 3 })) },
    answers: [],
    box: B1,
    save: [R7],
    todo: [D2_ANY, D3],
    button: SAVE,
    sent: { employerChange: { revision: 412, address: "wrong" } },
  },
  {
    title: "the same, and the name was wrong on W-2s we know: only the name is certain",
    ask: { name: asked(), address: missing(year({ employees: 0, notKnown: 1 })) },
    answers: [[Q_NAME, WRONG]],
    box: B1,
    save: [R1("with the wrong name"), R7],
    todo: [D1, D2, D3, D7],
    sent: { employerChange: { revision: 412, name: "wrong", address: "wrong" } },
  },
];

for (const c of RESULTS) {
  test(`what happens: ${c.title}`, async ({ browser }) => {
    const { page, sent } = await openCompany(browser, [
      refused(c.ask, c.given),
      ok(undefined, { einChanged: Boolean(c.ask.ein) }),
    ]);
    try {
      const dialog = await openWindow(page, {
        name: Boolean(c.ask.name),
        address: Boolean(c.ask.address),
        ein: Boolean(c.ask.ein),
      });
      for (const [i, [question, answer]] of c.answers.entries()) {
        // Nothing can be saved while a question is open.
        await expect(buttons(dialog)).toHaveText(["Cancel"]);
        await expect(dialog.getByText(H2, { exact: true })).toBeVisible();
        await answerWith(dialog, question, answer);
        await expect(choice(dialog, question, answer)).toBeChecked();
        const last = i === c.answers.length - 1;
        await expect(dialog.getByRole("status")).toHaveText(last ? SHOWN_BELOW : SR1);
      }
      await expect(dialog.getByText(H2)).toHaveCount(0);
      const box = dialog.locator(".p-message-warn");
      await expect(box).toHaveText(c.box ? [c.box] : []);
      if (c.box) {
        await expect(box).toHaveAttribute("role", "note");
        await expect(box).toHaveAttribute("aria-live", "off");
      }
      await expect.soft(items(dialog, "When you save")).toHaveText(c.save);
      await expect.soft(items(dialog, "What you need to do")).toHaveText(c.todo);
      await expect(buttons(dialog)).toHaveText(["Cancel", c.button ?? SAVE_AND_CORRECT]);
      await noSecrets(dialog);
      await buttons(dialog).last().click();
      await expect(dialog).toBeHidden();
      await expect(saveButton(page)).toBeFocused();
      expect(sent).toHaveLength(2);
      expect(sent[1]).toEqual({ ...sent[0], ...c.sent });
      await noSecrets(toasts(page).first());
    } finally {
      await page.close();
    }
  });
}

test("no address on the W-2s, and an EIN that is missing: both stand there without a choice", async ({
  browser,
}) => {
  const { page } = await openCompany(browser, [
    refused({
      address: missing(year({ employees: 1, notKnown: 2 })),
      ein: { status: "missing" },
    }),
  ]);
  try {
    const dialog = await openWindow(page, { name: false, ein: true });
    await expect(dialog.getByRole("heading", { level: 3 })).toHaveText([
      Q_MISSING,
      "Add your EIN to W-2s already given out?",
      "When you save",
      "What you need to do",
    ]);
    for (const t of [
      "By our records, you gave 1 employee a 2026 W-2 with no business address.",
      "For 2 employees, we can't tell which address is on their 2026 W-2.",
      "3 employees already have their 2026 W-2 with the EIN left blank.",
      OLD_EIN_WAGES,
    ]) {
      await expect(dialog.getByText(t, { exact: true })).toBeVisible();
    }
    await expect(dialog.getByRole("radio")).toHaveCount(0);
    await expect(buttons(dialog)).toHaveText(["Cancel", SAVE_AND_CORRECT]);
  } finally {
    await page.close();
  }
});

// ------------------------------------------------------------------ not sure

for (const { title, ask, typed, answers, guidance, left, note } of [
  {
    title: "the name",
    ask: { name: asked() },
    typed: { address: false },
    answers: [[Q_NAME, UNSURE]],
    guidance: [G_NAME, G2],
    left: [OLD.legalName, OLD.address.line1, ""],
    note: N2,
  },
  {
    title: "the address, after the name was answered: the name stays typed",
    ask: { name: asked(), address: asked() },
    typed: {},
    answers: [
      [Q_NAME, RIGHT],
      [Q_ADDRESS, UNSURE],
    ],
    guidance: [G_ADDRESS, G2],
    left: [NEW.name, OLD.address.line1, ""],
    note: N3,
  },
  {
    title: "a new EIN: name and address stay typed",
    ask: { name: asked(), address: asked(), ein: WITH_EIN },
    typed: { ein: true },
    answers: [
      [Q_NAME, RIGHT],
      [Q_ADDRESS, WRONG],
      [Q_EIN, NEW_EIN],
    ],
    guidance: [],
    left: [NEW.name, NEW.line1, ""],
    note: N3,
  },
] as const) {
  test(`not sure: ${title}`, async ({ browser }) => {
    const { page, sent } = await openCompany(browser, [refused(ask)]);
    try {
      const dialog = await openWindow(page, typed);
      for (const [q, a] of answers) await answerWith(dialog, q, a);
      await expect(dialog.getByRole("status")).toHaveText(SR2);
      for (const t of guidance) await expect(dialog.getByText(t, { exact: true })).toBeVisible();
      await expect(dialog.getByText(G2, { exact: true })).toHaveCount(guidance.length ? 1 : 0);
      await expect(buttons(dialog)).toHaveText([KEEP]);
      await expect(dialog.getByRole("heading", { name: "When you save" })).toHaveCount(0);
      await buttons(dialog).click();
      await expect(dialog).toBeHidden();
      await expect(saveButton(page)).toBeFocused();
      await expect(noteUnder(page, note)).toBeVisible();
      const fields = ["#legalName", "#cLine1", "#ein"];
      for (const [i, id] of fields.entries()) {
        await expect(page.locator(id)).toHaveValue(left[i] as string);
      }
      expect(sent).toHaveLength(1);
    } finally {
      await page.close();
    }
  });
}

test("not sure, then another answer: the guidance goes, the results come", async ({ browser }) => {
  const { page } = await openCompany(browser, [refused({ name: asked() })]);
  try {
    const dialog = await openWindow(page, { address: false });
    await answerWith(dialog, Q_NAME, UNSURE);
    await expect(dialog.getByText(G_NAME, { exact: true })).toBeVisible();
    await answerWith(dialog, Q_NAME, WRONG);
    await expect(dialog.getByText(G_NAME, { exact: true })).toHaveCount(0);
    await expect(items(dialog, "When you save")).toHaveText([R1("with the wrong name")]);
    await answerWith(dialog, Q_NAME, RIGHT);
    await expect(items(dialog, "When you save")).toHaveText([R5, R6("name")]);
    await expect(buttons(dialog)).toHaveText(["Cancel", SAVE]);
  } finally {
    await page.close();
  }
});

// ------------------------------------------------------------------ closed without saving

for (const how of ["Cancel", "Escape", "the close icon"]) {
  test(`${how}: nothing is saved, everything typed stays`, async ({ browser }) => {
    const { page, sent } = await openCompany(browser, [
      refused({ name: asked(), address: asked(), ein: WITH_EIN }),
    ]);
    try {
      const dialog = await openWindow(page, { ein: true });
      await answerWith(dialog, Q_NAME, WRONG);
      if (how === "Escape") await page.keyboard.press("Escape");
      else if (how === "Cancel") await buttons(dialog).filter({ hasText: "Cancel" }).click();
      else await dialog.locator(".p-dialog-header").getByRole("button").click();
      await expect(dialog).toBeHidden();
      await expect(saveButton(page)).toBeFocused();
      await expect(noteUnder(page, N1)).toBeVisible();
      await expect(page.locator("#legalName")).toHaveValue(NEW.name);
      await expect(page.locator("#cLine1")).toHaveValue(NEW.line1);
      await expect(page.locator("#ein")).toHaveValue(EIN);
      expect(sent).toHaveLength(1);
      await page.locator("#cCity").fill("Peoria");
      await expect(page.getByText(N1)).toHaveCount(0);
    } finally {
      await page.close();
    }
  });
}

// ------------------------------------------------------------------ refused again, no answer

test("refused again: rebuilt from the new answer, the choices cleared, the new revision is sent", async ({
  browser,
}) => {
  const { page, sent } = await openCompany(browser, [
    refused({ name: asked(), address: asked() }),
    refused({ revision: 420, address: asked(year({ employees: 1 })) }),
    ok(),
  ]);
  try {
    const dialog = await openWindow(page);
    await answerWith(dialog, Q_NAME, RIGHT);
    await answerWith(dialog, Q_ADDRESS, RIGHT);
    await buttons(dialog).filter({ hasText: SAVE }).click();
    await expect(failure(dialog)).toHaveText(CHANGED_MEANWHILE);
    await expect(failure(dialog)).toBeFocused();
    await expect(dialog.getByRole("heading", { level: 3 })).toHaveText([Q_ADDRESS]);
    await expect(dialog.getByRole("radio", { checked: true })).toHaveCount(0);
    await expect(buttons(dialog)).toHaveText(["Cancel"]);
    await answerWith(dialog, Q_ADDRESS, WRONG);
    await expect(failure(dialog)).toHaveText(CHANGED_MEANWHILE); // until the next save
    await buttons(dialog).filter({ hasText: SAVE_AND_CORRECT }).click();
    await expect(dialog).toBeHidden();
    expect(sent.map((s) => s.employerChange)).toEqual([
      undefined,
      { revision: 412, name: "changed", address: "changed" },
      { revision: 420, address: "wrong" },
    ]);
  } finally {
    await page.close();
  }
});

test("no answer: the choices are off, Try again sends the same, and it is saved", async ({
  browser,
}) => {
  const { page, sent } = await openCompany(browser, [
    refused({ name: asked() }),
    "offline",
    { status: 503, json: { error: "unavailable" } },
    ok(),
  ]);
  try {
    const dialog = await openWindow(page, { address: false });
    await answerWith(dialog, Q_NAME, WRONG);
    await buttons(dialog).last().click();
    for (const n of [2, 3]) {
      await expect.poll(() => sent.length).toBe(n);
      await expect(failure(dialog)).toHaveText(NO_ANSWER);
      await expect(failure(dialog)).toBeFocused();
      await expect(buttons(dialog)).toHaveText(["Cancel", "Try again"]);
      for (const radio of await dialog.getByRole("radio").all()) await expect(radio).toBeDisabled();
      await expect(page.getByText("Nothing was saved")).toHaveCount(0);
      await buttons(dialog).last().click();
    }
    await expect(dialog).toBeHidden();
    expect(sent.slice(2)).toEqual([sent[1], sent[1]]);
    await expect(toasts(page).first()).toContainText(SAVED);
  } finally {
    await page.close();
  }
});

for (const c of [
  { title: "no answer, but it was saved", lost: true, onFile: "typed", ein: false, note: X2 },
  {
    title: "no answer, and something else is there",
    lost: true,
    onFile: "other",
    ein: false,
    note: X4,
  },
  { title: "no answer, and the old one is there", lost: true, onFile: "old", ein: false, note: X4 },
  { title: "the other admin saved the same", lost: false, onFile: "typed", ein: false, note: X2 },
  {
    title: "the other admin saved something else",
    lost: false,
    onFile: "other",
    ein: false,
    note: X3,
  },
  { title: "no answer, with an EIN", lost: true, onFile: "typed", ein: true, note: X4 },
  { title: "the other admin, with an EIN", lost: false, onFile: "other", ein: true, note: X4 },
  { title: "the profile can't be read", lost: false, onFile: "down", ein: false, note: X4 },
] as const) {
  test(`nothing is left to ask, ${c.title}: the window closes and the page says what it knows`, async ({
    browser,
  }) => {
    const { page, server, sent } = await openCompany(browser, [
      refused({ name: asked(), address: asked(), ...(c.ein ? { ein: WITH_EIN } : {}) }),
      ...(c.lost ? (["offline"] as const) : []),
      NOTHING_LEFT,
    ]);
    try {
      const dialog = await openWindow(page, { ein: c.ein });
      await answerWith(dialog, Q_NAME, RIGHT);
      await answerWith(dialog, Q_ADDRESS, WRONG);
      if (c.ein) await answerWith(dialog, Q_EIN, TYPED_WRONG);
      if (c.onFile === "down") server.down = true;
      if (c.onFile === "typed") {
        Object.assign(server, {
          legalName: NEW.name,
          address: { ...OLD.address, line1: NEW.line1 },
        });
      }
      if (c.onFile === "other") server.legalName = "Third Fixture LLC";
      await buttons(dialog).last().click();
      if (c.lost) {
        await expect(buttons(dialog)).toHaveText(["Cancel", "Try again"]);
        await buttons(dialog).last().click();
      }
      await expect(dialog).toBeHidden();
      await expect(noteUnder(page, c.note)).toBeVisible();
      if (c.note !== X3) await expect(page.getByText("Nothing was saved")).toHaveCount(0);
      await expect(saveButton(page)).toBeFocused();
      // What was typed is still there.
      await expect(page.locator("#legalName")).toHaveValue(NEW.name);
      await expect(page.locator("#cLine1")).toHaveValue(NEW.line1);
      expect(sent).toHaveLength(c.lost ? 3 : 2);
    } finally {
      await page.close();
    }
  });
}

test("no answer, then Cancel; and no answer, then a refusal: nobody says that nothing was saved", async ({
  browser,
}) => {
  const { page } = await openCompany(browser, [
    refused({ name: asked() }),
    "offline",
    refused({ name: asked() }),
    "offline",
    { status: 400, json: { error: "invalid_body" } },
  ]);
  try {
    let dialog = await openWindow(page, { address: false });
    await answerWith(dialog, Q_NAME, RIGHT);
    await buttons(dialog).last().click();
    await expect(failure(dialog)).toBeFocused();
    await buttons(dialog).filter({ hasText: "Cancel" }).click();
    await expect(noteUnder(page, X4)).toBeVisible();
    await expect(page.locator("#legalName")).toHaveValue(NEW.name);

    dialog = await openWindow(page, { address: false });
    await answerWith(dialog, Q_NAME, RIGHT);
    await buttons(dialog).last().click();
    await expect(failure(dialog)).toHaveText(NO_ANSWER);
    await buttons(dialog).filter({ hasText: "Try again" }).click();
    await expect(failure(dialog)).toHaveText(X4);
    await expect(buttons(dialog)).toHaveText(["Close"]);
    await expect(page.getByText("Nothing was saved")).toHaveCount(0);
    await buttons(dialog).click();
    await expect(noteUnder(page, X4)).toBeVisible();
  } finally {
    await page.close();
  }
});

for (const [status, text] of [
  [400, "Nothing was saved. Close this window, check the company profile, and try again."],
  [
    403,
    "Nothing was saved. Close this window and try again. If this keeps happening, contact support.",
  ],
] as const) {
  test(`a ${status} in the window`, async ({ browser }) => {
    const { page } = await openCompany(browser, [
      refused({ name: asked() }),
      { status, json: { error: status === 400 ? "invalid_body" : "forbidden" } },
    ]);
    try {
      const dialog = await openWindow(page, { address: false });
      await answerWith(dialog, Q_NAME, RIGHT);
      await buttons(dialog).last().click();
      await expect(failure(dialog)).toHaveText(text);
      await expect(failure(dialog)).toBeFocused();
      await expect(buttons(dialog)).toHaveText(["Close"]);
      await buttons(dialog).click();
      await expect(noteUnder(page, N1)).toBeVisible();
    } finally {
      await page.close();
    }
  });
}

test("guard: the page was left before the refusal: no window, a message that nothing was saved", async ({
  browser,
}) => {
  const { page } = await openCompany(browser, []);
  let answer = () => {};
  const held = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route("**/api/admin/company", async (route) => {
    await held;
    await route.fulfill(refused({ name: asked() }) as { status: number; json: object });
  });
  try {
    await type(page, { address: false });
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

// ------------------------------------------------------------------ the incomplete address

test("an incomplete address: no window, the error takes focus, the empty fields are marked, and it can be fixed", async ({
  browser,
}) => {
  const { page, sent } = await openCompany(browser, [INCOMPLETE, ok()]);
  try {
    await type(page);
    await page.locator("#cCity").fill("");
    await page.locator("#cZip").fill("  ");
    await saveButton(page).click();
    const error = page.getByRole("tabpanel").getByText(X1, { exact: true });
    await expect(error).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(toasts(page)).toHaveCount(0);
    const focused = await page.evaluate(() => ({
      text: document.activeElement?.textContent?.trim(),
      tab: document.activeElement?.getAttribute("tabindex"),
    }));
    expect(focused).toEqual({ text: X1, tab: "-1" });
    const invalid = () =>
      page
        .locator('[role="tabpanel"] input[aria-invalid="true"]')
        .evaluateAll((els) => els.map((e) => e.id));
    // Line 2 is empty too, and may be.
    expect(await invalid()).toEqual(["cCity", "cZip"]);
    // To be seen as well, not only heard.
    const marked = await page
      .locator('[role="tabpanel"] input.p-invalid')
      .evaluateAll((els) => els.map((e) => e.id));
    expect(marked).toEqual(["cCity", "cZip"]);
    const border = (id: string) =>
      page.locator(id).evaluate((e) => getComputedStyle(e).borderTopColor);
    await expect.poll(() => border("#cCity")).not.toBe(await border("#cState"));
    await expect(page.locator("#legalName")).toHaveValue(NEW.name);
    await expect(page.locator("#cLine1")).toHaveValue(NEW.line1);
    // Under the button.
    const [button, box] = [await saveButton(page).boundingBox(), await error.boundingBox()];
    expect(box?.y).toBeGreaterThanOrEqual((button?.y ?? 0) + (button?.height ?? 0));
    expect(await lowestContrast(error)).toBeGreaterThanOrEqual(4.5);

    await page.locator("#cCity").fill("Peoria");
    await page.locator("#cZip").fill("61602");
    expect(await invalid()).toEqual([]);
    await saveButton(page).click();
    await expect(error).toHaveCount(0);
    expect(sent).toHaveLength(2);
  } finally {
    await page.close();
  }
});

// ------------------------------------------------------------------ the messages after a save

interface Message {
  title: string;
  /** null: saved at once. */
  ask: Ask | null;
  answers?: [string, string][];
  given?: Given;
  changed?: { name: boolean; address: boolean };
  want: [string, string?][];
}
const TWO_OPEN: Given = [{ taxYear: 2025, employees: 1, filed: false }, ...GIVEN];
const EIN_FILED =
  "Your 2025 W-2s are marked as filed, so this didn't correct them. If you filed them with a wrong EIN, you'll need two sets of Forms W-2c and W-3c, and each employee needs copies of their Forms W-2c. This app doesn't make those forms. See the IRS instructions for Forms W-2 and W-3, or ask a tax professional. If you also sent W-2s, payroll tax returns or unemployment reports to a state with the wrong EIN, ask the state agency you sent them to how to correct them. If your Forms 941 also had the wrong EIN, ask the IRS or a tax professional how to fix them. If your business got a new EIN, that alone isn't a reason to correct them.";
const MESSAGES: Message[] = [
  {
    title: "wrong",
    ask: { name: asked() },
    answers: [[Q_NAME, WRONG]],
    want: [[SAVED, `${S1} ${C2} ${S3}`]],
  },
  {
    title: "right",
    ask: { address: asked() },
    answers: [[Q_ADDRESS, RIGHT]],
    want: [[SAVED, `${S2} ${S4}`]],
  },
  {
    title: "wrong, but only W-2s that are not known",
    ask: { name: asked(year({ employees: 0, notKnown: 1 })) },
    answers: [[Q_NAME, WRONG]],
    want: [[SAVED, `${S2B} ${S4}`]],
  },
  {
    title: "wrong, and some W-2s are not known",
    ask: { name: asked(year({ employees: 2, notKnown: 1 })) },
    answers: [[Q_NAME, WRONG]],
    want: [[SAVED, `${S1_KNOWN} ${C2} ${OTHERS} ${S3}`]],
  },
  {
    title: "the same with an EIN typed wrong: everyone gets a corrected one",
    ask: { name: asked(year({ employees: 2, notKnown: 1 })), ein: WITH_EIN },
    answers: [
      [Q_NAME, WRONG],
      [Q_EIN, TYPED_WRONG],
    ],
    want: [[SAVED, `${S1} ${C2} ${S3}`]],
  },
  {
    title: "an unreadable EIN, and wrong on W-2s that are not known",
    ask: {
      name: asked(year({ employees: 0, notKnown: 1 })),
      ein: { status: "unreadable" },
    },
    answers: [[Q_NAME, WRONG]],
    want: [[SAVED, `${S1_UNREADABLE} ${C2} ${OTHERS} ${S3}`]],
  },
  {
    title: "no address on file, nobody's W-2 is known to be without one: no answer to repair",
    ask: { address: missing(year({ employees: 0, notKnown: 1 })) },
    answers: [],
    want: [[SAVED, S2B]],
  },
  {
    title: "wrong in two open years, only on W-2s that are not known",
    ask: {
      name: asked(
        year({ taxYear: 2025, employees: 0, notKnown: 1 }),
        year({ employees: 0, notKnown: 1 }),
      ),
    },
    answers: [[Q_NAME, WRONG]],
    given: TWO_OPEN,
    want: [[SAVED, `${S2B_YEARS} ${S4}`]],
  },
  {
    title: "wrong, with a filed year",
    ask: { address: asked() },
    answers: [[Q_ADDRESS, WRONG]],
    given: [FILED_2025, ...GIVEN],
    want: [
      [SAVED, `${S1} ${C2} ${S3}`],
      ["Your 2025 W-2s", S5],
    ],
  },
  {
    title: "right, with a filed year: nothing about it",
    ask: { address: asked() },
    answers: [[Q_ADDRESS, RIGHT]],
    given: [FILED_2025, ...GIVEN],
    want: [[SAVED, `${S2} ${S4}`]],
  },
  {
    title: "the EIN and the name were wrong, with a filed year: two messages, the second for both",
    ask: { name: asked(), ein: WITH_EIN },
    answers: [
      [Q_NAME, WRONG],
      [Q_EIN, TYPED_WRONG],
    ],
    given: [FILED_2025, ...GIVEN],
    want: [
      [SAVED, `${S1} ${C2} ${S3}`],
      ["Your 2025 W-2s", `${EIN_FILED} ${S5}`],
    ],
  },
  {
    title: "saved at once, every year is filed",
    ask: null,
    given: [FILED_2025],
    want: [[SAVED], ["Your 2025 W-2s", S5]],
  },
  {
    title: "saved at once, two filed years",
    ask: null,
    given: [{ taxYear: 2024, employees: 1, filed: true }, FILED_2025],
    want: [[SAVED], ["Your 2024 and 2025 W-2s", S5_YEARS]],
  },
  {
    title: "guard: saved at once, a filed year, but neither the name nor the address changed",
    ask: null,
    given: [FILED_2025],
    changed: { name: false, address: false },
    want: [[SAVED]],
  },
  { title: "guard: saved at once, no W-2 given out", ask: null, given: [], want: [[SAVED]] },
];
for (const m of MESSAGES) {
  test(`after saving: ${m.title}`, async ({ browser }) => {
    const ein = Boolean(m.ask?.ein);
    const { page } = await openCompany(browser, [
      ...(m.ask ? [refused(m.ask, m.given)] : []),
      ok(m.changed, { einChanged: ein, ...(m.given ? { w2sGiven: m.given } : {}) }),
    ]);
    try {
      if (m.ask) {
        const dialog = await openWindow(page, { ein });
        for (const [q, a] of m.answers ?? []) await answerWith(dialog, q, a);
        await buttons(dialog).last().click();
        await expect(dialog).toBeHidden();
      } else {
        await type(page);
        await saveButton(page).click();
      }
      await expectToasts(page, ...m.want);
      await noSecrets(...(await toasts(page).all()));
    } finally {
      await page.close();
    }
  });
}

test("no address on the W-2s: the message as for a wrong one, without how to repair an answer", async ({
  browser,
}) => {
  const { page } = await openCompany(browser, [refused({ address: missing() }), ok()]);
  try {
    const dialog = await openWindow(page, { name: false });
    await buttons(dialog).last().click();
    await expectToasts(page, [SAVED, `${S1} ${C2}`]); // no answer to repair
  } finally {
    await page.close();
  }
});

test("the line above the fields of the company profile", async ({ browser }) => {
  const { page } = await openCompany(browser, []);
  try {
    const h1 = page.getByRole("tabpanel").getByText(H1, { exact: true });
    await expect(h1).toBeVisible();
    await expect(h1).toHaveClass(/muted/);
    const [line, field] = [await h1.boundingBox(), await page.locator("#legalName").boundingBox()];
    if (!line || !field) throw new Error("not shown");
    expect(line.y + line.height).toBeLessThanOrEqual(field.y);
    expect(await lowestContrast(h1)).toBeGreaterThanOrEqual(4.5);
  } finally {
    await page.close();
  }
});

test("no address on file: the country starts as US", async ({ browser }) => {
  const { page } = await openCompany(browser, [], undefined, null);
  try {
    await expect(page.locator("#cLine1")).toHaveValue("");
    await expect(page.locator("#cCountry")).toHaveValue("US");
  } finally {
    await page.close();
  }
});

test("320 x 568: two long messages at once can each be read and closed", async ({ browser }) => {
  const given = [FILED_2025, ...GIVEN];
  const { page } = await openCompany(
    browser,
    [
      refused({ name: asked(year({ employees: 2, notKnown: 1 })), ein: WITH_EIN }, given),
      ok({ name: true, address: false }, { einChanged: true, w2sGiven: given }),
    ],
    320,
  );
  try {
    await page.setViewportSize({ width: 320, height: 568 });
    const dialog = await openWindow(page, { address: false, ein: true });
    await answerWith(dialog, Q_NAME, WRONG);
    await answerWith(dialog, Q_EIN, TYPED_WRONG);
    await buttons(dialog).last().click();
    await expect(dialog).toBeHidden();
    await expect(toasts(page)).toHaveCount(2);
    const stack = page.locator(".p-toast");
    await expect
      .poll(async () => {
        const b = await stack.boundingBox();
        return b !== null && b.y >= 0 && b.y + b.height <= 568;
      })
      .toBe(true);
    for (const toast of await toasts(page).all()) {
      for (const part of [toast.locator(".p-toast-summary"), toast.getByRole("button")]) {
        await part.scrollIntoViewIfNeeded();
        await expect(part).toBeInViewport({ ratio: 1 });
      }
      // The last words too: scrolled to the end, the bottom of the text is on the screen.
      const detail = toast.locator(".p-toast-detail");
      await detail.evaluate((e) => e.scrollIntoView({ block: "end" }));
      const box = await detail.boundingBox();
      expect((box?.y ?? 999) + (box?.height ?? 999)).toBeLessThanOrEqual(568);
    }
    for (const left of [1, 0]) {
      await toasts(page).first().getByRole("button").click();
      await expect(toasts(page)).toHaveCount(left);
    }
  } finally {
    await page.close();
  }
});

// ------------------------------------------------------------------ keyboard, focus, small screens

test("the same status text is read again after the next choice", async ({ browser }) => {
  const { page } = await openCompany(browser, [refused({ name: asked(), address: asked() })]);
  try {
    const dialog = await openWindow(page);
    const status = dialog.getByRole("status");
    await status.evaluate((el) => {
      const said: string[] = [];
      Object.assign(window, { said });
      // What the line says each time it has changed; the page may write a text twice at once.
      new MutationObserver(() => said.push(el.textContent ?? "")).observe(el, { childList: true });
    });
    for (const a of [WRONG, RIGHT]) await answerWith(dialog, Q_NAME, a);
    await expect(status).toHaveText(SR1);
    for (const a of [UNSURE, WRONG, RIGHT]) await answerWith(dialog, Q_ADDRESS, a);
    await expect(status).toHaveText(SHOWN_BELOW);
    const said = await page.evaluate(() => (window as unknown as { said: string[] }).said);
    expect(said).toEqual([SR1, "", SR1, "", SR2, "", SHOWN_BELOW, "", SHOWN_BELOW]);
  } finally {
    await page.close();
  }
});

test("320 px: 'I'm not sure' brings its own guidance into view, for each question", async ({
  browser,
}) => {
  const { page } = await openCompany(
    browser,
    [refused({ name: asked(), address: asked(), ein: WITH_EIN })],
    320,
  );
  try {
    const dialog = await openWindow(page, { ein: true });
    for (const [q, guidance] of [
      [Q_NAME, G_NAME],
      [Q_ADDRESS, G_ADDRESS],
    ] as const) {
      await answerWith(dialog, q, UNSURE);
      await expect(dialog.getByText(guidance, { exact: true })).toBeInViewport();
      await expect(choice(dialog, q, UNSURE)).toBeChecked();
    }
  } finally {
    await page.close();
  }
});

test("a line between the questions and before the results; none in the window for the EIN alone", async ({
  browser,
}) => {
  const einOnly: Answer = {
    status: 409,
    json: { error: "ein_reason_required", einStatus: "readable", w2sGiven: GIVEN },
  };
  const { page } = await openCompany(browser, [
    refused({ name: asked(), address: asked() }),
    einOnly,
  ]);
  try {
    let dialog = await openWindow(page);
    const line = (id: string) =>
      dialog
        .getByTestId(id)
        .evaluate((e) => Number.parseFloat(getComputedStyle(e).borderTopWidth) > 0);
    await answerWith(dialog, Q_NAME, RIGHT);
    await answerWith(dialog, Q_ADDRESS, RIGHT);
    expect([
      await line("question-name"),
      await line("question-address"),
      await line("ein-follow-up"),
    ]).toEqual([false, true, true]);
    await buttons(dialog).filter({ hasText: "Cancel" }).click();
    await expect(dialog).toBeHidden();

    await page.locator("#ein").fill(EIN);
    await saveButton(page).click();
    dialog = page.getByRole("dialog");
    await dialog.getByText(TYPED_WRONG, { exact: true }).click();
    expect([await line("question-ein"), await line("ein-follow-up")]).toEqual([false, false]);
  } finally {
    await page.close();
  }
});

test("keyboard: Tab goes from question to question without choosing, Space and the arrows choose, focus stays, Enter doesn't save", async ({
  browser,
}) => {
  const { page, sent } = await openCompany(browser, [
    refused({ name: asked(), address: asked() }),
    ok(),
  ]);
  try {
    const dialog = await openWindow(page);
    const radio = (q: string, a: string) => choice(dialog, q, a);
    await radio(Q_NAME, WRONG).focus();
    await expect(radio(Q_NAME, WRONG)).not.toBeChecked();
    await page.keyboard.press("Space");
    await expect(radio(Q_NAME, WRONG)).toBeChecked();
    await expect(dialog.getByRole("status")).toHaveText(SR1);
    await page.keyboard.press("ArrowDown");
    await expect(radio(Q_NAME, RIGHT)).toBeChecked();
    await expect(radio(Q_NAME, RIGHT)).toBeFocused();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await expect(radio(Q_ADDRESS, WRONG)).toBeFocused();
    await expect(group(dialog, Q_ADDRESS).getByRole("radio", { checked: true })).toHaveCount(0);
    await page.keyboard.press("Space");
    await expect(radio(Q_ADDRESS, WRONG)).toBeFocused();
    await expect(dialog.getByRole("status")).toHaveText(SHOWN_BELOW);
    // The answer to the first question is still there.
    await expect(radio(Q_NAME, RIGHT)).toBeChecked();
    await page.keyboard.press("Enter");
    expect(sent).toHaveLength(1);
    await page.keyboard.press("Tab");
    await expect(buttons(dialog).filter({ hasText: "Cancel" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(buttons(dialog).filter({ hasText: SAVE_AND_CORRECT })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(dialog).toBeHidden();
    await expect(saveButton(page)).toBeFocused();
    expect(sent[1]?.employerChange).toEqual({ revision: 412, name: "changed", address: "wrong" });
  } finally {
    await page.close();
  }
});

test("the help of a choice belongs to it: a tap on it chooses", async ({ browser }) => {
  const { page } = await openCompany(browser, [refused({ address: asked() })]);
  try {
    const dialog = await openWindow(page, { name: false });
    await dialog.getByText(HELP.address[1] as string, { exact: true }).click();
    await expect(choice(dialog, Q_ADDRESS, RIGHT)).toBeChecked();
  } finally {
    await page.close();
  }
});

test("everything in the window can be read: a contrast of at least 4.5 to 1", async ({
  browser,
}) => {
  const { page } = await openCompany(browser, [
    refused({ name: asked(year({ notKnown: 1 })), address: asked() }),
    "offline",
  ]);
  try {
    const dialog = await openWindow(page);
    const content = dialog.locator(".p-dialog-content");
    expect(await lowestContrast(content)).toBeGreaterThanOrEqual(4.5);
    await answerWith(dialog, Q_NAME, WRONG);
    await answerWith(dialog, Q_ADDRESS, UNSURE);
    expect(await lowestContrast(content)).toBeGreaterThanOrEqual(4.5);
    await answerWith(dialog, Q_ADDRESS, RIGHT);
    expect(await lowestContrast(content)).toBeGreaterThanOrEqual(4.5);
    await buttons(dialog).last().click();
    await expect(failure(dialog)).toBeFocused();
    expect(await lowestContrast(failure(dialog))).toBeGreaterThanOrEqual(4.5);
  } finally {
    await page.close();
  }
});

test("320 px, three questions: title and buttons stay visible, nothing is cut off, rows and buttons are 44 px high", async ({
  browser,
}) => {
  const { page } = await openCompany(
    browser,
    [refused({ name: asked(year({ notKnown: 1 })), address: asked(), ein: WITH_EIN })],
    320,
  );
  try {
    const dialog = await openWindow(page, { ein: true });
    const content = dialog.locator(".p-dialog-content");
    await expect(dialog.getByText(H2, { exact: true })).toBeInViewport({ ratio: 1 });
    const frame = async () => {
      await expect(dialog.getByRole("heading", { name: T1 })).toBeInViewport({ ratio: 1 });
      for (const b of await buttons(dialog).all()) {
        await expect(b).toBeInViewport({ ratio: 1 });
        expect((await b.boundingBox())?.height).toBeGreaterThanOrEqual(44);
      }
      await fits(page, content, 320);
    };
    await frame();
    for (const label of await dialog.locator("label").all()) {
      expect((await label.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    }
    // The body scrolls, not the page.
    expect(await content.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
    await answerWith(dialog, Q_NAME, WRONG);
    await answerWith(dialog, Q_ADDRESS, RIGHT);
    await answerWith(dialog, Q_EIN, TYPED_WRONG);
    await expect(dialog.locator(".p-message-warn")).toBeInViewport();
    await frame();
    const [cancel, save] = [
      await buttons(dialog).filter({ hasText: "Cancel" }).boundingBox(),
      await buttons(dialog).filter({ hasText: SAVE_AND_CORRECT }).boundingBox(),
    ];
    if (!cancel || !save) throw new Error("buttons not shown");
    expect(save.y + save.height).toBeLessThanOrEqual(cancel.y);
    expect(save.width).toBe(cancel.width);
  } finally {
    await page.close();
  }
});

test("320 px: the address error and the line above the fields fit the screen", async ({
  browser,
}) => {
  const { page } = await openCompany(browser, [INCOMPLETE], 320);
  try {
    await page.locator("#cCity").fill("");
    await saveButton(page).click();
    const error = page.getByRole("tabpanel").getByText(X1, { exact: true });
    await fits(page, error, 320);
    await fits(page, page.getByText(H1, { exact: true }), 320);
  } finally {
    await page.close();
  }
});
