/**
 * PAY-304 item 3, PR 1: W-2s of which the app can't tell the business name and
 * address they were given with. In a real browser: the note above the W-2
 * list, the tag on each row, the line under the W-3, the new paragraph of
 * "Mark as filed" and the line on the employee's pages. The lists and the
 * filing are answered here, so nothing is saved. All strings:
 * pay-304-item3-copy.md, section 2. Synthetic data only.
 */

import { type Browser, expect, type Locator, type Page, test } from "@playwright/test";
import {
  LIVE_QA,
  loadEphemeralState,
  newAuthedPage,
  QA_EMPLOYEE,
  retryOnRateLimit,
  submitPassword,
  submitTotp,
} from "./qa.js";

const ID = 990305;
const TAG = "Check business name and address";

const L1 =
  "Some W-2s below are marked \"Check business name and address\". Your business name or address may have changed here, and we can't tell which one those W-2s show. Look at the employee's copy, or at a copy you kept.";
const L2 = [
  "It was right when you gave out the W-2.",
  "For example, you moved or changed the name later, or it's only written differently. You don't have to do anything here about the name and address on that W-2. If you print it again, don't write CORRECTED on it.",
  "If your business moved or changed its legal name, also update it with each state agency where you have a payroll tax or unemployment account. This app doesn't do that for you.",
];
const L3 = [
  "It was wrong.",
  "The employee needs a corrected W-2. For the W-2s marked here, we don't make one automatically just because the name or address was wrong.",
  "First check that the name and address under Config → Company are right. Then print the employee's W-2 from the list below. If CORRECTED isn't printed on it, write it on Copies B, C and 2. Give it to the employee before you mark the W-2s as filed.",
  "If you already printed a paper Copy A (the SSA's copy) with the wrong details, check the VOID box at the top of it. Don't send it, unless a correct W-2 is on the same page. Then send the whole page.",
];
const L4 =
  "If you've already sent these W-2s to a state, ask that state whether it wants a correction.";
const L5 =
  "Already filed these W-2s with Social Security (SSA)? Mark them as filed first, then check this page again. If this note is still here, its steps are different. It can stay here even after you've given out a corrected copy.";
const L6 = [
  "It was wrong, and the employee hasn't been given a corrected copy yet.",
  "Give the employee a Form W-2c (a corrected W-2) with the right name and address. This app doesn't make Form W-2c. Don't write CORRECTED on a W-2 from this app instead.",
  "Ask a tax professional how to fill in the form, and whether anything has to go to SSA. If SSA might not recognize your business by the name you filed, call SSA at 800-772-6270.",
];
const L7 =
  "If you give employees a Form W-2c, ask each state on their W-2s whether it wants one too.";
const W1 =
  "We can't tell which business name and address were on file here on your filing date, January 20, 2027. The W-3 on this page shows the ones on file now. To see what you sent, use the copy you saved when you filed.";
const E1 =
  "The employer's name or address on this copy may be different from an earlier copy, for example if the employer has moved.";
const M1 =
  "Another exception: is only your business name or address different from what you sent? You can still record the filing. If they changed here after the filing date, Copy D shows the new ones. We record the ones that were here on the filing date, if we can tell. Keep your own copy of what you sent. If you also changed or added your EIN here after the filing date, the next two paragraphs tell you whether you can record the filing.";

/** The texts, in order; the browser may or may not put a space between two of them. */
const inOrder = (...texts: string[]): RegExp =>
  new RegExp(
    `^\\s*${texts.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s*")}\\s*$`,
  );

// ------------------------------------------------------------------ the filing page

type Row = Record<string, unknown>;
const line = (state: string, row = 1) => ({
  state,
  box16: "5123.47",
  box17: "187.31",
  form: 1,
  row,
  stateIdSource: "entered",
});
const w2Row = (employeeId: number, legalName: string, more: Row = {}): Row => ({
  employeeId,
  legalName,
  box1Wages: "5123.47",
  box2FederalWithheld: "611.29",
  box3SsWages: "5123.47",
  box4SsTax: "317.66",
  box5MedicareWages: "5123.47",
  box6MedicareTax: "74.29",
  stateLines: [],
  localLines: [],
  formCount: 1,
  issues: [],
  blocked: false,
  consented: false,
  consentOutdated: false,
  corrected: false,
  correctionToFurnish: false,
  furnished: "paper",
  furnishedOn: "2027-01-05",
  versions: [],
  ...more,
});
const FLAG = { employerNotKnown: true };

interface Setup {
  rows: Row[];
  filed?: boolean;
  formType?: "w2_w3" | "941";
  /** `employerNotKnown` of the filing. */
  filingNotKnown?: boolean;
  einNotRecorded?: boolean;
}

type Login = Parameters<typeof newAuthedPage>[1];

async function authedPage(browser: Browser, who: "admin" | "employee" | "former"): Promise<Page> {
  test.skip(LIVE_QA, "live QA is read-only (spec 14 §3)");
  const state = loadEphemeralState() as { admin: Login; former?: Login } | null;
  test.skip(!state?.former, "ephemeral state missing — run the journeys first");
  if (!state?.former) throw new Error("unreachable");
  if (who !== "former") {
    return newAuthedPage(browser, who === "admin" ? state.admin : QA_EMPLOYEE);
  }
  // A former employee has no dashboard, which newAuthedPage waits for.
  const { former } = state;
  const page = await (await browser.newContext()).newPage();
  await retryOnRateLimit(page, () => submitPassword(page, former));
  await retryOnRateLimit(page, () => submitTotp(page, former.totpSecret));
  await page.waitForURL(/\/my\/w2$/);
  return page;
}

async function openFiling(page: Page, s: Setup, width?: number): Promise<void> {
  const { rows, filed = false, formType = "w2_w3" } = s;
  await page.unrouteAll();
  await page.route("**/api/admin/annual-forms/w2?*", (route) =>
    route.fulfill({
      json: {
        year: 2026,
        available: true,
        availableOn: "2027-01-01",
        formAvailable: true,
        w2s: rows,
        yearIssues: [],
        notified: true,
        stateChecks: [],
        stateNumberGiven: [],
        einNotRecorded: s.einNotRecorded ?? false,
        reconsentNeeded: 0,
        contactReady: true,
        undeliveredNotices: [],
        formerEmployeeAccess: [],
      },
    }),
  );
  await page.route(`**/api/admin/tax-filings/${ID}/attachments**`, (route) =>
    route.fulfill({ json: { attachments: [] } }),
  );
  await page.route(`**/api/admin/tax-filings/${ID}`, (route) =>
    route.fulfill({
      json: {
        filing: {
          id: ID,
          formType,
          year: 2026,
          quarter: formType === "941" ? 4 : 0,
          dueDate: "2027-02-01",
          status: filed ? "filed" : "ready",
          worksheet:
            formType === "w2_w3"
              ? {
                  form: "w2_w3",
                  year: 2026,
                  employeeCount: rows.length,
                  box1Wages: "0.00",
                  box2FederalWithheld: "0.00",
                  box3SsWages: "0.00",
                  box4SsTax: "0.00",
                  box5MedicareWages: "0.00",
                  box6MedicareTax: "0.00",
                }
              : null,
          worksheetHash: null,
          fractionsOfCents: "0.00",
          filedOn: filed ? "2027-01-20" : null,
          filingMethod: filed ? "mail" : null,
          filingReference: null,
          remindersSent: [],
          createdAt: null,
          updatedAt: null,
        },
        adjustments: [],
        corrections: [],
        ...(s.filingNotKnown ? FLAG : {}),
      },
    }),
  );
  if (width) await page.setViewportSize({ width, height: 640 });
  await page.goto(`/admin/filings/${ID}`);
  if (formType === "w2_w3") {
    await expect(page.getByRole("heading", { name: "Employee W-2s" })).toBeVisible();
  }
}

const note = (page: Page) => page.getByTestId("w2-employer-not-known");
const rowOf = (page: Page, name: string) => page.locator("tbody tr", { hasText: name });

/** The paragraphs as a reader sees them; a bold start may stand on its own line or not. */
async function paragraphs(el: Locator, lead: string): Promise<string[]> {
  const lines = (await el.innerText())
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "");
  return lines[0] === lead ? [`${lead} ${lines[1]}`, ...lines.slice(2)] : lines;
}

/** Every text of the note: its first paragraphs, then the two items, with the bold parts. */
async function expectNote(page: Page, first: string[], items: string[][]): Promise<void> {
  const box = note(page);
  await expect(box).toBeVisible();
  await expect(box).toHaveText(inOrder(...first, ...items.flat()));
  const li = box.getByRole("listitem");
  await expect(li).toHaveCount(items.length);
  for (const [i, texts] of items.entries()) {
    const [lead = "", text, ...rest] = texts;
    expect(await paragraphs(li.nth(i), lead)).toEqual([`${lead} ${text}`, ...rest]);
    const bold = li.nth(i).locator("strong, b");
    await expect(bold).toHaveText([lead]);
    expect(
      await bold.evaluate((el) => Number(getComputedStyle(el).fontWeight)),
    ).toBeGreaterThanOrEqual(600);
  }
}

/** `a` stands before `b` in the page and above it on the screen. */
async function above(a: Locator, b: Locator): Promise<void> {
  const [x, y] = [await a.boundingBox(), await b.boundingBox()];
  if (!x || !y) throw new Error("not shown");
  expect(x.y + x.height).toBeLessThanOrEqual(y.y + 1);
}

/** The lowest contrast of any text and any list bullet in `el` with what is behind it (WCAG 2, relative luminance). */
async function lowestContrast(el: Locator): Promise<number> {
  return el.evaluate((root) => {
    const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("no canvas");
    /** The colours painted over each other on white, as the browser mixes them. */
    const painted = (colours: string[]): number => {
      for (const c of ["#fff", ...colours]) {
        ctx.fillStyle = c;
        ctx.fillRect(0, 0, 1, 1);
      }
      const [r = 0, g = 0, b = 0] = [...ctx.getImageData(0, 0, 1, 1).data].map((v) => {
        const s = v / 255;
        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ratios: number[] = [];
    // A bullet has the colour of its item, whatever the paragraphs in it have.
    const coloured = new Set<Element>(Array.from(root.querySelectorAll("li")));
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.parentElement && node.textContent?.trim()) coloured.add(node.parentElement);
    }
    for (const parent of coloured) {
      const behind: string[] = [];
      for (let e: Element | null = parent; e; e = e.parentElement) {
        behind.unshift(getComputedStyle(e).backgroundColor);
      }
      const back = painted(behind);
      const text = painted([...behind, getComputedStyle(parent).color]);
      ratios.push((Math.max(back, text) + 0.05) / (Math.min(back, text) + 0.05));
    }
    if (ratios.length === 0) throw new Error("no text");
    return Math.min(...ratios);
  });
}

/** The words the experts ruled out for these cases (rulings 9 and 31). */
const NEVER = /optional|recommended|not needed/i;

const PAT = "Pat Paper";
const QUINN = "Quinn Known";
const IL = { stateLines: [line("IL")] };
const CA = { stateLines: [line("CA")] };

for (const { name, rows, state, other } of [
  { name: "a state line", rows: [IL], state: true, other: true },
  { name: "only California", rows: [CA], state: true, other: false },
  { name: "no state line", rows: [{}], state: false, other: false },
  // The condition is about the year: another employee's W-2 counts too.
  { name: "a state line on another W-2 of the year", rows: [{}, IL], state: true, other: true },
  {
    name: "California and one more state",
    rows: [{ stateLines: [line("CA"), line("NY", 2)] }],
    state: true,
    other: true,
  },
]) {
  test(`the note above the list, ${name}: the steps of an open year, then of a filed one`, async ({
    browser,
  }) => {
    const page = await authedPage(browser, "admin");
    const list = [
      w2Row(1, PAT, { ...rows[0], ...FLAG }),
      ...rows.slice(1).map((r) => w2Row(2, QUINN, r)),
    ];
    try {
      await openFiling(page, { rows: list });
      await expectNote(page, [L1, L5], [L2, [...L3, ...(state ? [L4] : [])]]);
      await openFiling(page, { rows: list, filed: true });
      await expectNote(page, [L1], [L2, [...L6, ...(other ? [L7] : [])]]);
      expect(await note(page).innerText()).not.toMatch(NEVER);
    } finally {
      await page.close();
    }
  });
}

test("the note: once, between the heading and the table, not closable, and quiet for a screen reader", async ({
  browser,
}) => {
  const page = await authedPage(browser, "admin");
  try {
    await openFiling(page, {
      rows: [w2Row(1, PAT, FLAG), w2Row(2, "Olga Online", { ...FLAG, consented: true })],
    });
    await expect(note(page)).toHaveCount(1);
    await expect(note(page)).toHaveAttribute("role", "note");
    await expect(note(page)).toHaveAttribute("aria-live", "off");
    await expect(note(page).getByRole("button")).toHaveCount(0);
    await expect(note(page).locator('[role="alert"], [role="status"]')).toHaveCount(0);
    await above(page.getByRole("heading", { name: "Employee W-2s" }), note(page));
    await above(note(page), rowOf(page, PAT));
  } finally {
    await page.close();
  }
});

test("the notes on this page can be read: a contrast of at least 4.5 to 1 for every text", async ({
  browser,
}) => {
  const page = await authedPage(browser, "admin");
  try {
    for (const filed of [true, false]) {
      await openFiling(page, { rows: [w2Row(1, PAT, { ...IL, ...FLAG, corrected: true })], filed });
      await expect(note(page)).toBeVisible();
      expect(await lowestContrast(note(page))).toBeGreaterThanOrEqual(4.5);
    }
    const copyA = page.getByTestId("w2-corrected-ssa-note");
    expect(await lowestContrast(copyA)).toBeGreaterThanOrEqual(4.5);
    await page.getByRole("button", { name: "Mark as filed" }).click();
    const dialog = page.getByRole("dialog", { name: "Mark as filed" });
    await expect(dialog).not.toHaveClass(/p-dialog-enter-active/);
    const identity = dialog.getByTestId("mark-filed-identity-note");
    expect(await lowestContrast(identity)).toBeGreaterThanOrEqual(4.5);
  } finally {
    await page.close();
  }
});

test("the tag: only on the rows with the flag, last under Checks, and read out with the print button", async ({
  browser,
}) => {
  const page = await authedPage(browser, "admin");
  try {
    await openFiling(page, {
      rows: [
        w2Row(1, PAT, FLAG),
        w2Row(2, QUINN),
        w2Row(3, "Cora Corrected", {
          ...IL,
          ...FLAG,
          corrected: true,
          correctionToFurnish: true,
          issues: [{ code: "missing_state_id_zero_tax", severity: "warn", state: "IL" }],
        }),
      ],
    });
    await expect(page.locator("tbody").getByText(TAG, { exact: true })).toHaveCount(2);
    await expect(rowOf(page, QUINN).getByText(TAG)).toHaveCount(0);

    const header = page.getByRole("columnheader", { name: "Checks" });
    const column = await header.evaluate((th) => (th as HTMLTableCellElement).cellIndex);
    const checks = (name: string) => rowOf(page, name).locator("td").nth(column);
    await expect(checks(QUINN)).toHaveText("No problems found");
    for (const [name, button, tags] of [
      [PAT, "Print packet", 1],
      ["Cora Corrected", "Print corrected W-2", 2],
    ] as const) {
      const row = rowOf(page, name);
      await expect(checks(name).locator(".p-tag")).toHaveCount(tags);
      await expect(checks(name).locator(".p-tag").last()).toHaveText(TAG);
      await expect(checks(name)).not.toContainText("No problems found");
      const print = row.getByRole("button", { name: button });
      await expect(print).toHaveAccessibleDescription(TAG);
      // Copy D is for the owner's records: nothing to check first.
      await expect(
        row.getByRole("button", { name: "Download Copy D" }),
      ).toHaveAccessibleDescription("");
    }
    await expect(
      rowOf(page, QUINN).getByRole("button", { name: "Print packet" }),
    ).toHaveAccessibleDescription("");
    const ids = await page.locator("[id]").evaluateAll((els) => els.map((el) => el.id));
    expect(ids.length).toBe(new Set(ids).size);
  } finally {
    await page.close();
  }
});

test("the print button keeps the description it already had (PAY-304, the EIN not recorded)", async ({
  browser,
}) => {
  const page = await authedPage(browser, "admin");
  try {
    await openFiling(page, {
      rows: [w2Row(1, PAT, FLAG), w2Row(2, QUINN)],
      filed: true,
      einNotRecorded: true,
    });
    const compare = await page.locator("#w2-compare-1").innerText();
    const print = (name: string) => rowOf(page, name).getByRole("button", { name: "Print packet" });
    await expect(print(QUINN)).toHaveAccessibleDescription(compare);
    await expect(print(PAT)).toHaveAccessibleDescription(new RegExp(TAG));
    await expect(print(PAT)).toHaveAttribute("aria-describedby", /(^| )w2-compare-1( |$)/);
  } finally {
    await page.close();
  }
});

test("the older note on corrected W-2s says what to do with a printed Copy A (ruling 34)", async ({
  browser,
}) => {
  const page = await authedPage(browser, "admin");
  try {
    await openFiling(page, { rows: [w2Row(1, PAT, { corrected: true })] });
    await expect(page.getByTestId("w2-corrected-ssa-note")).toHaveText(
      "Some W-2s were corrected after employees got them. File the corrected figures with the SSA as normal W-2s. Don't mark them CORRECTED. If you already printed a paper Copy A (the SSA's copy) with the old figures, check the VOID box at the top of it. Don't send it, unless a correct W-2 is on the same page. Then send the whole page.",
    );
  } finally {
    await page.close();
  }
});

test("guard: no flag: no note, no tag, no line under the W-3, in an open and a filed year", async ({
  browser,
}) => {
  const page = await authedPage(browser, "admin");
  try {
    for (const filed of [false, true]) {
      await openFiling(page, { rows: [w2Row(1, PAT, IL)], filed });
      await expect(rowOf(page, PAT)).toBeVisible();
      await expect(note(page)).toHaveCount(0);
      await expect(page.getByText(TAG)).toHaveCount(0);
      await expect(page.getByText("We can't tell which business name")).toHaveCount(0);
    }
  } finally {
    await page.close();
  }
});

test("the filing itself is not known: the line under the W-3 with the filing date, also without a flag on any W-2", async ({
  browser,
}) => {
  const page = await authedPage(browser, "admin");
  try {
    await openFiling(page, { rows: [w2Row(1, PAT)], filed: true, filingNotKnown: true });
    const w1 = page.getByText(W1, { exact: true });
    await expect(w1).toBeVisible();
    await above(page.getByTestId("w3-records-note"), w1);
    await above(w1, page.getByRole("heading", { name: "Employee W-2s" }));
    await expect(note(page)).toHaveCount(0);

    await openFiling(page, { rows: [w2Row(1, PAT, FLAG)], filed: true });
    await expect(note(page)).toBeVisible();
    await expect(page.getByText(W1, { exact: true })).toHaveCount(0);
  } finally {
    await page.close();
  }
});

test("Mark as filed: the second paragraph of the note is about the name and address, and the note is quiet; not on Form 941", async ({
  browser,
}) => {
  const page = await authedPage(browser, "admin");
  try {
    await openFiling(page, { rows: [w2Row(1, PAT)] });
    await page.getByRole("button", { name: "Mark as filed" }).click();
    const dialog = page.getByRole("dialog", { name: "Mark as filed" });
    const identity = dialog.getByTestId("mark-filed-identity-note");
    await expect(identity).toHaveAttribute("role", "note");
    await expect(identity).toHaveAttribute("aria-live", "off");
    await expect(identity.locator("p")).toHaveCount(4);
    await expect(identity.locator("p").nth(0)).toContainText("One exception:");
    await expect(identity.locator("p").nth(1)).toHaveText(M1);
    // M1 says "the next two paragraphs": they are the ones on the EIN.
    await expect(identity.locator("p").nth(2)).toHaveText(
      /^\s*Was there an EIN here on the filing/,
    );
    await expect(identity.locator("p").nth(3)).toHaveText(
      /^\s*Was there no EIN here on the filing/,
    );

    await openFiling(page, { rows: [], formType: "941" });
    await page.getByRole("button", { name: "Mark as filed" }).click();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("only your business name")).toHaveCount(0);
  } finally {
    await page.close();
  }
});

// ------------------------------------------------------------------ the employee's pages

const year = (y: number, more: Row = {}): Row => ({
  year: y,
  availableOn: `${y + 1}-01-01`,
  ready: true,
  corrected: false,
  downloadable: true,
  formCount: 1,
  accessThrough: `${y + 1}-10-15`,
  versions: [],
  ...more,
});
const YEARS = [
  year(2026, FLAG),
  year(2025),
  // Can't be downloaded: there is no copy to say anything about.
  year(2024, { ...FLAG, downloadable: false }),
];

async function openMine(page: Page, path: string, more: Row = {}): Promise<void> {
  await page.route("**/api/my/w2", (route) =>
    route.fulfill({ json: { w2s: YEARS, upcomingYear: null, ...more } }),
  );
  await page.goto(path);
  await expect(page.getByText("2026 W-2", { exact: true })).toBeVisible();
}

for (const [who, path, more] of [
  ["employee", "/my/payslips", {}],
  ["former", "/my/w2", { former: { companyName: "Example Corp", contact: null } }],
] as const) {
  test(`${path}: one line under the W-2 with the flag that can be downloaded, also at 320 px`, async ({
    browser,
  }) => {
    const page = await authedPage(browser, who);
    try {
      for (const width of [1280, 320]) {
        await page.setViewportSize({ width, height: 800 });
        await openMine(page, path, more);
        const lines = page.getByText(E1, { exact: true });
        await expect(lines).toHaveCount(1);
        const row = page.locator(".w2-row", { has: page.getByText("2026 W-2", { exact: true }) });
        await expect(row.getByText(E1, { exact: true })).toBeVisible();
        await above(row.getByText("2026 W-2", { exact: true }), lines);
        await expect(row.getByText(E1, { exact: true })).toHaveClass(/muted/);
        await fits(page, lines, width);
      }
    } finally {
      await page.close();
    }
  });
}

// ------------------------------------------------------------------ 320 px

/** All of `el` is on the screen from left to right, and none of its text is cut off. */
async function fits(page: Page, el: Locator, width: number): Promise<void> {
  const box = await el.boundingBox();
  if (!box) throw new Error("not shown");
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(width);
  const cut = await el.evaluate((node) =>
    [node, ...Array.from(node.querySelectorAll("*"))].some(
      (e) => getComputedStyle(e).display !== "inline" && e.scrollWidth > e.clientWidth + 1,
    ),
  );
  expect(cut).toBe(false);
  expect(
    await page.evaluate(() => {
      const { scrollWidth, clientWidth } = document.documentElement;
      return scrollWidth - clientWidth;
    }),
    "the page doesn't scroll sideways",
  ).toBeLessThanOrEqual(0);
}

test("320 px: the note, the line under the W-3 and the paragraph in Mark as filed fit the screen", async ({
  browser,
}) => {
  const page = await authedPage(browser, "admin");
  try {
    const rows = [w2Row(1, PAT, { ...IL, ...FLAG })];
    await openFiling(page, { rows }, 320);
    await expectNote(page, [L1, L5], [L2, [...L3, L4]]);
    await fits(page, note(page), 320);
    await page.getByRole("button", { name: "Mark as filed" }).click();
    const dialog = page.getByRole("dialog", { name: "Mark as filed" });
    await expect(dialog).not.toHaveClass(/p-dialog-enter-active/);
    const m1 = dialog.getByText(M1, { exact: true });
    await m1.scrollIntoViewIfNeeded();
    await fits(page, m1, 320);

    await openFiling(page, { rows, filed: true, filingNotKnown: true }, 320);
    await expectNote(page, [L1], [L2, [...L6, L7]]);
    await fits(page, note(page), 320);
    await fits(page, page.getByText(W1, { exact: true }), 320);
  } finally {
    await page.close();
  }
});
