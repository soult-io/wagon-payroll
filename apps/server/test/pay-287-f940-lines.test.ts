/**
 * PAY-287 items 1 and 2 — Form 940: the screen shows the form's own lines, the
 * same figures as the PDF, and a zero line is left blank.
 * Test author: payroll-calc-auditor, independent of the coder, fail-first; the
 * coder may not edit this file. Synthetic data only (EIN prefix 00 is never issued).
 *
 * Source: Instructions for Form 940 (2026), https://www.irs.gov/pub/irs-pdf/i940.pdf
 * (read 2026-12-17):
 *   p.7       "If you have a line with the value of zero, leave it blank."
 *   p.10      line 5 = payments over $7,000 per employee; line 7 = line 3 - line 6;
 *             line 8 = line 7 x 0.006
 *   p.10-11   line 9 = line 7 x 0.054 when all taxable FUTA wages were excluded
 *             from state unemployment tax; lines 10 and 11 are then blank
 * Line 4 is not tracked, so line 6 = line 5 = line 3 - line 7.
 *
 * Not covered here, because this change keeps them as they are (other items of
 * PAY-287): a negative line 13, half-cent ties, line 12 versus lines 8 + 9.
 *
 * Every expected amount is worked out by hand from those rules.
 */

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  company,
  compensation,
  employees,
  seedDatabase,
  taxFilings,
  type SeedDb,
} from "@payroll/db";
import { f940FieldMap, type F940Input, type MoneyField, prepareF940 } from "@payroll/documents";
import { TAX_CONFIG } from "@payroll/engine";
import * as shared from "@payroll/shared";
import { encryptField } from "../src/crypto/field-encryption.js";
import { compute940Worksheet, syncAnnualFilings } from "../src/filings/annual.js";
import { f940PdfInputFor } from "../src/filings/form-940-pdf.js";
import { worksheetHash } from "../src/filings/service.js";
import { pdfLib, ROOT } from "./annual-w2-corrected-harness.js";
import { inviteAndOnboard, login, sessionHeader, TEST_PASSWORD } from "./flow-helpers.js";
import { createTestApp, type TestContext } from "./helpers.js";
import { approveThenIssueIfNeeded } from "./pay-date-helpers.js";

// ---------------------------------------------------------------- contract

interface LinesInput {
  line3TotalPayments: string;
  line7FutaTaxableWages: string;
  line12TotalFutaTax: string;
  balanceDue: string;
  sutaCreditRate?: string;
}
const LINE_NUMBERS = ["3", "5", "6", "7", "8", "9", "10", "12", "13", "14"] as const;
type LineNumber = (typeof LINE_NUMBERS)[number];
/** Non-blank form lines by number; a line that is absent must be blank. */
type Filled = Partial<Record<LineNumber, string>>;
type Row = { line: string; label: string; value: string };

function form940Lines(w: LinesInput): Record<string, string | null> {
  const fn = (shared as Record<string, unknown>)["form940Lines"];
  if (typeof fn !== "function") throw new Error("@payroll/shared has no export form940Lines");
  return fn(w) as Record<string, string | null>;
}

/** The full result for the filled lines given: every other line is null. */
const asLines = (filled: Filled) =>
  Object.fromEntries(LINE_NUMBERS.map((n) => [`line${n}`, filled[n] ?? null]));

const LABELS_FILE = "apps/web/src/lib/worksheet-labels.ts";
async function webExport<T>(name: string): Promise<T> {
  const mod = (await import(/* @vite-ignore */ resolve(ROOT, LABELS_FILE))) as Record<string, T>;
  const value = mod[name];
  if (value === undefined) throw new Error(`${LABELS_FILE} has no export ${name}`);
  return value;
}

const LABELS: Record<LineNumber, string> = {
  "3": "Total payments to all employees",
  "5": "Payments over $7,000 per employee",
  "6": "Subtotal (line 4 + line 5)",
  "7": "Total taxable FUTA wages (first $7,000 per employee)",
  "8": "FUTA tax before adjustments (line 7 × 0.006)",
  "9": "Adjustment: no wages covered by state unemployment tax (line 7 × 0.054)",
  "10": "Adjustment: partial state unemployment tax credit",
  "12": "Total FUTA tax after adjustments",
  "13": "FUTA tax deposited",
  "14": "Balance due",
};

/** "-1164567.89" -> "-$1,164,567.89" (text only, no number formatting under test). */
function dollars(amount: string): string {
  const sign = amount.startsWith("-") ? "-" : "";
  return `${sign}$${amount.slice(sign.length).replace(/\B(?=(\d{3})+\.)/g, ",")}`;
}

const asRows = (filled: Filled): Row[] =>
  LINE_NUMBERS.flatMap((line) => {
    const amount = filled[line];
    return amount === undefined ? [] : [{ line, label: LABELS[line], value: dollars(amount) }];
  });

// ------------------------------------------------------------------- cases

const input = (
  line3TotalPayments: string,
  line7FutaTaxableWages: string,
  line12TotalFutaTax: string,
  balanceDue: string,
  sutaCreditRate?: string,
): LinesInput => ({
  line3TotalPayments,
  line7FutaTaxableWages,
  line12TotalFutaTax,
  balanceDue,
  ...(sutaCreditRate === undefined ? {} : { sutaCreditRate }),
});

/** One employee paid $9,900: 2,900 over the base; 7,000 x 0.006 = 42.00. */
const PAID_9900: Filled = {
  "3": "9900.00",
  "5": "2900.00",
  "6": "2900.00",
  "7": "7000.00",
  "8": "42.00",
};

const CASES: { name: string; w: LinesInput; filled: Filled }[] = [
  {
    name: "no credit: line 9 = 7,000 x 0.054 = 378.00; 42.00 + 378.00 = 420.00",
    w: input("9900.00", "7000.00", "420.00", "420.00", "0"),
    filled: { ...PAID_9900, "9": "378.00", "12": "420.00", "14": "420.00" },
  },
  {
    name: "full credit: no Part 3 line",
    w: input("9900.00", "7000.00", "42.00", "42.00", "0.054"),
    filled: { ...PAID_9900, "12": "42.00", "14": "42.00" },
  },
  {
    name: "credit missing (worksheet from before v1.11): as full credit",
    w: input("9900.00", "7000.00", "42.00", "42.00"),
    filled: { ...PAID_9900, "12": "42.00", "14": "42.00" },
  },
  {
    name: "5.1% credit: line 12 = 7,000 x 0.009 = 63.00; line 10 = 63.00 - 42.00",
    w: input("9900.00", "7000.00", "63.00", "63.00", "0.051"),
    filled: { ...PAID_9900, "10": "21.00", "12": "63.00", "14": "63.00" },
  },
  {
    name: "wages under 7,000: lines 5 and 6 blank; 6,500 x 0.006 = 39.00, x 0.054 = 351.00",
    w: input("6500.00", "6500.00", "390.00", "390.00", "0"),
    filled: {
      "3": "6500.00",
      "7": "6500.00",
      "8": "39.00",
      "9": "351.00",
      "12": "390.00",
      "14": "390.00",
    },
  },
  {
    name: "wages exactly 7,000: lines 5 and 6 blank",
    w: input("7000.00", "7000.00", "42.00", "42.00", "0.054"),
    filled: { "3": "7000.00", "7": "7000.00", "8": "42.00", "12": "42.00", "14": "42.00" },
  },
  {
    name: "wages one cent over 7,000: lines 5 and 6 = 0.01",
    w: input("7000.01", "7000.00", "42.00", "42.00", "0.054"),
    filled: {
      ...PAID_9900,
      "3": "7000.01",
      "5": "0.01",
      "6": "0.01",
      "12": "42.00",
      "14": "42.00",
    },
  },
  {
    name: "ten employees, seven figures: 70,000 x 0.006 = 420.00, x 0.054 = 3,780.00",
    w: input("1234567.89", "70000.00", "4200.00", "4200.00", "0"),
    filled: {
      "3": "1234567.89",
      "5": "1164567.89",
      "6": "1164567.89",
      "7": "70000.00",
      "8": "420.00",
      "9": "3780.00",
      "12": "4200.00",
      "14": "4200.00",
    },
  },
  {
    name: "nothing left to pay: line 13 = line 12, line 14 blank",
    w: input("9900.00", "7000.00", "42.00", "0.00", "0.054"),
    filled: { ...PAID_9900, "12": "42.00", "13": "42.00" },
  },
  {
    name: "part paid: line 13 = 420.00 - 120.50 = 299.50",
    w: input("9900.00", "7000.00", "420.00", "120.50", "0"),
    filled: { ...PAID_9900, "9": "378.00", "12": "420.00", "13": "299.50", "14": "120.50" },
  },
  {
    name: "negative line 13 is kept: twelve payrolls of 1,234.56, 42.00 - 42.01 = -0.01",
    w: input("14814.72", "7000.00", "42.00", "42.01", "0.054"),
    filled: {
      "3": "14814.72",
      "5": "7814.72",
      "6": "7814.72",
      "7": "7000.00",
      "8": "42.00",
      "12": "42.00",
      "13": "-0.01",
      "14": "42.01",
    },
  },
  {
    name: "tax that rounds to zero is blank: 0.50 x 0.006 = 0.003; 0.50 x 0.054 = 0.027",
    w: input("0.50", "0.50", "0.03", "0.03", "0"),
    filled: { "3": "0.50", "7": "0.50", "9": "0.03", "12": "0.03", "14": "0.03" },
  },
  {
    // 100.67 x 0.009 = 0.90603; x 0.006 = 0.60402; x 0.003 alone would give 0.30.
    name: "line 10 is line 12 - line 8 = 0.91 - 0.60",
    w: input("100.67", "100.67", "0.91", "0.91", "0.051"),
    filled: { "3": "100.67", "7": "100.67", "8": "0.60", "10": "0.31", "12": "0.91", "14": "0.91" },
  },
  {
    name: "partial credit with a zero adjustment: line 10 blank",
    w: input("0.50", "0.50", "0.00", "0.00", "0.051"),
    filled: { "3": "0.50", "7": "0.50" },
  },
  ...["0", "0.054", "0.051", undefined].map((credit) => ({
    name: `all-zero year, credit ${credit ?? "missing"}: every line blank`,
    w: input("0.00", "0.00", "0.00", "0.00", credit),
    filled: {},
  })),
];

// ------------------------------------------------------------------- A

describe("A. form940Lines", () => {
  it.each(CASES)("$name", ({ w, filled }) => {
    expect(form940Lines(w)).toEqual(asLines(filled));
  });

  it("reads the credit as a number: 0.00000 is no credit, 0.05400 is full credit", () => {
    const none = form940Lines(input("9900.00", "7000.00", "420.00", "420.00", "0.00000"));
    const full = form940Lines(input("9900.00", "7000.00", "42.00", "42.00", "0.05400"));
    expect([none["line9"], none["line10"]]).toEqual(["378.00", null]);
    expect([full["line9"], full["line10"]]).toEqual([null, null]);
  });

  it("does not change its input", () => {
    const w = Object.freeze(input("9900.00", "7000.00", "420.00", "420.00", "0"));
    expect(form940Lines(w)["line8"]).toBe("42.00");
  });
});

/** Today's rounding: whole cents of the floating product, then two decimals. */
function roundedToday(line7: string, rate: number): string | null {
  const wholeCents = Math.round(Number(line7) * rate * 100);
  const text = (wholeCents / 100).toFixed(2);
  return text === "0.00" ? null : text;
}
const centsText = (c: number) => `${Math.floor(c / 100)}.${String(c % 100).padStart(2, "0")}`;

describe("A. rounding of lines 8 and 9 is today's", () => {
  // Ties computed apart from this file (Python doubles against exact fractions).
  // Exact half-up gives 1.04, 2.45, 64.37 and 4.19, 4.73, 512.06 for the "low" ones.
  it.each([
    ["line8", "172.50", "1.03"],
    ["line8", "407.50", "2.44"],
    ["line8", "10727.50", "64.36"],
    ["line8", "2.50", "0.02"],
    ["line9", "77.50", "4.18"],
    ["line9", "87.50", "4.72"],
    ["line9", "9482.50", "512.05"],
    ["line9", "2.50", "0.14"],
  ])("half-cent tie, %s of %s = %s", (line, line7, expected) => {
    expect(form940Lines(input(line7, line7, "1.00", "1.00", "0"))[line]).toBe(expected);
  });

  it("matches for every cent up to 7,000.00 and for a sample up to 100 million", () => {
    const wrong: unknown[] = [];
    const check = (c: number) => {
      const line7 = centsText(c);
      const got = form940Lines(input(line7, line7, "1.00", "1.00", "0"));
      const want = [roundedToday(line7, 0.006), roundedToday(line7, 0.054)];
      if (got["line8"] !== want[0] || got["line9"] !== want[1]) {
        wrong.push({ line7, got: [got["line8"], got["line9"]], want });
      }
    };
    for (let c = 0; c <= 700_000; c++) check(c);
    // Every tie is a multiple of 2.50 (odd multiples); then a prime stride.
    for (let c = 700_250; c <= 60_000_000; c += 500) check(c);
    for (let c = 700_001; c <= 10_000_000_000; c += 99_991) check(c);
    expect(wrong.slice(0, 5)).toEqual([]);
  });
});

// ------------------------------------------------------------------- B

const EMPLOYER = {
  legalName: "Synthetic Widgets LLC",
  ein: "00-1234567",
  address: { line1: "200 Sample Ave", city: "Testville", state: "TX", zip: "75001", country: "US" },
};

type FieldMap = ReturnType<typeof f940FieldMap>;
const moneyFields = (map: FieldMap): Record<LineNumber, MoneyField> => ({
  "3": map.line3TotalPayments,
  "5": map.line5ExcessWages,
  "6": map.line6Subtotal,
  "7": map.line7FutaTaxableWages,
  "8": map.line8FutaTax,
  "9": map.line9AllExcludedFromSuta,
  "10": map.line10SomeExcludedOrLateSuta,
  "12": map.line12TotalFutaTax,
  "13": map.line13Deposited,
  "14": map.line14BalanceDue,
});

/** Every text field the finished form must hold; anything else must be empty. */
function expectedFields(map: FieldMap, filled: Filled): Record<string, string> {
  const out: Record<string, string> = {
    [map.einFirst2]: "00",
    [map.einLast7]: "1234567",
    [map.legalName]: "Synthetic Widgets LLC",
    [map.street]: "200 Sample Ave",
    [map.city]: "Testville",
    [map.state]: "TX",
    [map.zip]: "75001",
    [map.page2Name]: "Synthetic Widgets LLC",
    [map.page2EinFirst2]: "00",
    [map.page2EinLast7]: "1234567",
  };
  const put = (field: MoneyField, amount: string) => {
    const [whole, cents] = amount.split(".") as [string, string];
    out[field.dollars] = whole;
    out[field.cents] = cents;
  };
  const fields = moneyFields(map);
  for (const line of LINE_NUMBERS) {
    const amount = filled[line];
    if (amount !== undefined) put(fields[line], amount);
  }
  if (filled["14"] !== undefined) {
    put(map.voucherAmount, filled["14"]);
    out[map.voucherEinFirst2] = "00";
    out[map.voucherEinLast7] = "1234567";
    out[map.voucherName] = "Synthetic Widgets LLC";
    out[map.voucherStreet] = "200 Sample Ave";
    out[map.voucherCityStateZip] = "Testville, TX 75001";
  }
  return out;
}

type Prepared = Awaited<ReturnType<typeof prepareF940>>;

function filledFields(doc: Prepared): Record<string, string> {
  const form = doc.getForm();
  const out: Record<string, string> = {};
  for (const field of form.getFields()) {
    if (!(field instanceof pdfLib.PDFTextField)) continue;
    const text = form.getTextField(field.getName()).getText();
    if (text) out[field.getName()] = text;
  }
  return out;
}

/** The PDF's lines read back as amounts. */
function pdfLines(doc: Prepared, year: number): Filled {
  const text = filledFields(doc);
  const out: Filled = {};
  for (const [line, f] of Object.entries(moneyFields(f940FieldMap(year)))) {
    const [whole, cents] = [text[f.dollars], text[f.cents]];
    if (whole !== undefined || cents !== undefined) {
      out[line as LineNumber] = `${whole ?? "?"}.${cents ?? "?"}`;
    }
  }
  return out;
}

const pdfInput = (w: LinesInput, taxYear: number) =>
  ({ taxYear, employer: EMPLOYER, ...w }) as F940Input;

describe.each([2025, 2026])("B. the %i PDF prints exactly the form lines", (year) => {
  it.each(CASES)("$name", async ({ w, filled }) => {
    const doc = await prepareF940(pdfInput(w, year));
    expect(filledFields(doc)).toEqual(expectedFields(f940FieldMap(year), filled));
  });
});

describe("B. screen and PDF agree on every line", () => {
  it.each(CASES)("$name", async ({ w }) => {
    const form940Rows = await webExport<(w: LinesInput) => Row[]>("form940Rows");
    const printed = pdfLines(await prepareF940(pdfInput(w, 2026)), 2026);
    expect(Object.fromEntries(form940Rows(w).map((r) => [r.line, r.value]))).toEqual(
      Object.fromEntries(Object.entries(printed).map(([line, v]) => [line, dollars(v)])),
    );
  });
});

// ------------------------------------------------------------------- D, E

describe("D. form940Rows", () => {
  it.each(CASES)("$name", async ({ w, filled }) => {
    const form940Rows = await webExport<(w: LinesInput) => Row[]>("form940Rows");
    expect(form940Rows(w)).toEqual(asRows(filled));
  });
});

describe("E. the stored key line8FutaTax is not form line 8", () => {
  it("has no line number and is labelled as the net-rate tax", async () => {
    const fields = await webExport<Record<string, unknown>>("WORKSHEET_940_FIELDS");
    expect(fields["line8FutaTax"]).toEqual({
      line: null,
      label: "FUTA tax at the net rate",
      kind: "money",
    });
  });

  it("the recompute dialog titles it without a line number", async () => {
    const diff =
      await webExport<(before: unknown, after: unknown) => unknown[]>("recomputeDiffRows");
    const before = { form: "940", year: 2026, line8FutaTax: "42.00", line12TotalFutaTax: "42.00" };
    const after = { ...before, line8FutaTax: "420.00", line12TotalFutaTax: "420.00" };
    expect(diff(before, after)).toEqual([
      {
        key: "line8FutaTax",
        title: "FUTA tax at the net rate",
        before: "$42.00",
        after: "$420.00",
      },
      {
        key: "line12TotalFutaTax",
        title: "Line 12 — Total FUTA tax after adjustments",
        before: "$42.00",
        after: "$420.00",
      },
    ]);
  });
});

// ------------------------------------------------------------------- F

const VIEW = "apps/web/src/views/admin/AdminFilingDetailView.vue";
/** The view with runs of white space collapsed, so a line wrap hides nothing. */
function viewSource(): string {
  const path = resolve(ROOT, VIEW);
  if (!existsSync(path)) throw new Error(`${VIEW} not found`);
  return readFileSync(path, "utf8").replace(/\s+/g, " ");
}
/** The text from `start` up to the next `end`; throws when either is missing. */
function between(text: string, start: string, end: string): string {
  const from = text.indexOf(start);
  const to = from < 0 ? -1 : text.indexOf(end, from + start.length);
  if (to < 0) throw new Error(`${VIEW}: no block from ${start} to ${end}`);
  return text.slice(from, to);
}

describe("F. the filing page shows the form lines", () => {
  it("the 940 table is built with form940Rows from worksheet-labels", () => {
    const view = viewSource();
    const imported =
      view.match(/import \{([^}]*)\} from "\.\.\/\.\.\/lib\/worksheet-labels"/)?.[1] ?? "";
    expect(imported).toMatch(/\bform940Rows\b/);
    const table = between(view, '<section v-if="worksheet940"', "</section>");
    const bound = table.match(/<DataTable[^>]*? :value="([^"]+)"/)?.[1] ?? "";
    const source = /^\w+$/.test(bound) ? between(view, `const ${bound} = computed`, "}); ") : bound;
    expect(source).toContain("form940Rows(");
  });

  it("the stored net-rate figure and the old line 12 sentence are gone", () => {
    const view = viewSource();
    expect(view).not.toContain("w.line8FutaTax");
    expect(view).not.toContain("F940.line8FutaTax");
    expect(view).not.toContain("line 12 equals line 8");
  });

  it("the 940 help points to the filled PDF, not to copying the screen", () => {
    const view = viewSource();
    expect(view).not.toContain(
      "Copy the worksheet figures above onto the official <strong>Form 940</strong>",
    );
    const help = between(view, `<div v-else-if="filing.formType === '940'"`, "<div v-else ");
    expect(help).toContain("Filled 940 PDF");
  });
});

// ------------------------------------------------------------------- C and end to end

/**
 * One employee at $4,300.50 a month.
 * 2025 (seeded full credit), January only:
 *   lines 3 and 7 = 4,300.50; tax = 4,300.50 x 0.006 = 25.803 = 25.80.
 * 2026 (no credit), January-March:
 *   line 3 = 3 x 4,300.50 = 12,901.50; line 7 = 7,000.00; line 5 = 5,901.50
 *   by run at 6.0%: 4,300.50 -> 258.03; 2,699.50 -> 161.97; 0 -> 0; sum 420.00
 *   line 8 = 42.00; line 9 = 378.00; line 12 = 420.00. Never over $500.
 */
const STORED = {
  2025: {
    form: "940",
    year: 2025,
    sutaCreditRate: "0.054",
    futaRate: "0.006",
    line3TotalPayments: "4300.50",
    line7FutaTaxableWages: "4300.50",
    line8FutaTax: "25.80",
    line12TotalFutaTax: "25.80",
    futaTaxPerFrozenEntries: "25.80",
    roundingDelta: "0.00",
    depositThresholdCrossedQuarter: null,
    depositDueBy: null,
    balanceDue: "25.80",
  },
  2026: {
    form: "940",
    year: 2026,
    sutaCreditRate: "0",
    futaRate: "0.06",
    line3TotalPayments: "12901.50",
    line7FutaTaxableWages: "7000.00",
    line8FutaTax: "420.00",
    line12TotalFutaTax: "420.00",
    futaTaxPerFrozenEntries: "420.00",
    roundingDelta: "0.00",
    depositThresholdCrossedQuarter: null,
    depositDueBy: null,
    balanceDue: "420.00",
  },
} as const;
/** SHA-256 of the sorted-key JSON of the objects above, computed in Python. */
const STORED_HASH = {
  2025: "c5ac6875ce32b5fed4020f60780fd094d5f8ae54839f8342029c91b2302d4e4d",
  2026: "58b347772ff4e6e3ecfeac5ac9f68182bb00270c8b8350d22bafa6912eaa1352",
} as const;

describe("stored worksheets and one filing from issued runs", () => {
  let t: TestContext;
  let admin: Record<string, string>;
  let today = "2025-01-02";

  async function setNoCredit2026() {
    const { year: taxYear, federalBrackets, futaRate: _derived, ...scalars } = TAX_CONFIG;
    const res = await t.app.inject({
      method: "PUT",
      url: "/api/admin/tax-config",
      headers: admin,
      payload: {
        jurisdiction: "federal",
        taxYear,
        config: { ...scalars, sutaCreditRate: 0 },
        brackets: federalBrackets.map((b, i) => ({
          ordinal: i + 1,
          minAmount: b.min,
          maxAmount: b.max === Infinity ? null : b.max,
          rate: b.rate,
        })),
      },
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(taxYear).toBe(2026);
  }

  async function issueRun(employeeId: number, year: number, month: number) {
    const gen = await t.app.inject({
      method: "POST",
      url: "/api/admin/payroll-runs/generate",
      headers: admin,
      payload: { year, month, employeeId },
    });
    expect(gen.statusCode, gen.body).toBe(201);
    const run = (gen.json() as { generated: { publicId: string; payDate: string }[] }).generated[0];
    if (!run) throw new Error(`no run generated: ${gen.body}`);
    today = run.payDate;
    await approveThenIssueIfNeeded(t, admin, run.publicId);
  }

  async function filing(year: number) {
    const rows = await t.db
      .select()
      .from(taxFilings)
      .where(and(eq(taxFilings.formType, "940"), eq(taxFilings.year, year)));
    expect(rows).toHaveLength(1);
    const row = rows[0];
    if (!row) throw new Error(`no 940 row for ${year}`);
    return row;
  }

  beforeAll(async () => {
    t = await createTestApp({}, { clock: () => new Date(`${today}T12:00:00Z`) });
    await seedDatabase(t.db as unknown as SeedDb);
    const user = await inviteAndOnboard(t, { email: "pay287-admin@test.dev", role: "admin" });
    admin = sessionHeader((await login(t, user.email, TEST_PASSWORD)).sessionCookie);
    const companyId = (await t.db.select({ id: company.id }).from(company).limit(1))[0]?.id ?? -1;
    await t.db
      .update(company)
      .set({
        legalName: EMPLOYER.legalName,
        ein: encryptField(EMPLOYER.ein, t.config.encryptionKey),
        address: EMPLOYER.address,
      })
      .where(eq(company.id, companyId));
    await setNoCredit2026();
    const inserted = await t.db
      .insert(employees)
      .values({ companyId, legalName: "Test Employee", hireDate: "2025-01-01" })
      .returning();
    const employeeId = inserted[0]?.id ?? -1;
    await t.db.insert(compensation).values({
      employeeId,
      periodAmount: "4300.50",
      frequency: "monthly",
      effectiveFrom: "2025-01-01",
      effectiveTo: null,
    });
    await issueRun(employeeId, 2025, 1);
    for (const month of [1, 2, 3]) await issueRun(employeeId, 2026, month);
    today = "2027-01-05";
    await syncAnnualFilings({ db: t.db, config: t.config }, { today });
  }, 180_000);

  afterAll(async () => {
    await t?.close();
  });

  it.each([2025, 2026] as const)("C. %i: worksheet, keys and hash are unchanged", async (year) => {
    const worksheet = await compute940Worksheet(t.db, year);
    expect(worksheet).toStrictEqual(STORED[year]);
    expect(worksheetHash(worksheet)).toBe(STORED_HASH[year]);
    const row = await filing(year);
    expect(row.worksheet).toStrictEqual(STORED[year]);
    expect(row.worksheetHash).toBe(STORED_HASH[year]);
  });

  it.each<[2025 | 2026, Filled]>([
    [2025, { "3": "4300.50", "7": "4300.50", "8": "25.80", "12": "25.80", "14": "25.80" }],
    [
      2026,
      {
        "3": "12901.50",
        "5": "5901.50",
        "6": "5901.50",
        "7": "7000.00",
        "8": "42.00",
        "9": "378.00",
        "12": "420.00",
        "14": "420.00",
      },
    ],
  ])("%i: the filing from the API gives the hand-computed rows and PDF", async (year, filled) => {
    const form940Rows = await webExport<(w: LinesInput) => Row[]>("form940Rows");
    const { id } = await filing(year);
    const res = await t.app.inject({
      method: "GET",
      url: `/api/admin/tax-filings/${id}`,
      headers: admin,
    });
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json() as { filing: { worksheet: LinesInput } };
    expect(form940Rows(body.filing.worksheet)).toEqual(asRows(filled));
    const doc = await prepareF940(await f940PdfInputFor({ db: t.db, config: t.config }, id));
    expect(filledFields(doc)).toEqual(expectedFields(f940FieldMap(year), filled));
  });
});
