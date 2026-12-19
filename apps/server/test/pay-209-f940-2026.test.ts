/**
 * PAY-209 — the official 2026 Form 940 (FUTA): template, field placement,
 * filled values, and the route, plus proof that 2025 output did not change
 * except for the zero lines that PAY-287 leaves blank.
 * Written by the payroll-calc-auditor, independent of the implementation.
 * Synthetic data only (EIN prefix 00 is never issued).
 *
 * Sources (read 2026-12-17):
 *  - Form 940 for 2026: https://www.irs.gov/pub/irs-pdf/f940.pdf
 *    SHA-256 595e06a3c9cdc8a11dbacd0e7c7c6c8d6b07404a9c956115bc1fa00f151f6874
 *  - Instructions for Form 940 (2026): https://www.irs.gov/pub/irs-pdf/i940.pdf
 *      line 5  = payments to each employee over $7,000 (the FUTA wage base)
 *      line 6  = line 4 + line 5;  line 7 = line 3 - line 6
 *      line 8  = line 7 x 0.006
 *      line 9  = line 7 x 0.054 when ALL taxable FUTA wages were excluded from
 *                state unemployment tax (lines 10 and 11 then stay blank)
 *      line 10 = the worksheet amount when only SOME were excluded / paid late
 *      line 12 = lines 8 + 9 + 10 + 11;  line 14 = line 12 - line 13
 *      Part 5  = only when line 12 is more than $500
 *      "If you have a line with the value of zero, leave it blank."
 *
 * Every 2026 field name and rectangle in FORM_2026 comes from the auditor's
 * own widget dump (pypdf: full /T chain, page, /Rect), matched to the printed
 * label beside each box, not from the app's map.
 */

import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import {
  company,
  compensation,
  employees,
  type payrollRuns,
  seedDatabase,
  taxFilings,
  type SeedDb,
} from "@payroll/db";
import {
  F940_REVISION_DATE,
  type F940FieldMap,
  f940FieldMap,
  type F940Input,
  hasTemplate,
  pdfStructure,
  prepareF940,
  renderF940Pdf,
  templateBytes,
} from "@payroll/documents";
import { TAX_CONFIG } from "@payroll/engine";
import { encryptField } from "../src/crypto/field-encryption.js";
import { syncAnnualFilings } from "../src/filings/annual.js";
import { f940PdfInputFor } from "../src/filings/form-940-pdf.js";
import {
  pageContent,
  pageXObjectStrings,
  pdfLib,
  shownStrings,
} from "./annual-w2-corrected-harness.js";
import { createTestApp, type TestContext } from "./helpers.js";
import { inviteAndOnboard, login, sessionHeader, TEST_PASSWORD } from "./flow-helpers.js";
import { approveThenIssueIfNeeded } from "./pay-date-helpers.js";

const F940_2026_SHA256 = "595e06a3c9cdc8a11dbacd0e7c7c6c8d6b07404a9c956115bc1fa00f151f6874";

// ---------------------------------------------------------------------------
// The 2026 form, box by box: [name below topmostSubform[0], page, /Rect]
// ---------------------------------------------------------------------------

type Rect = readonly [number, number, number, number];
type Box = readonly [name: string, page: number, rect: Rect];

const FORM_2026: Record<string, Box> = {
  einFirst2: ["Page1[0].EntityArea[0].f1_1[0]", 1, [151.2, 707.969, 197.776, 725.969]],
  einLast7: ["Page1[0].EntityArea[0].f1_2[0]", 1, [216.856, 707.969, 388.97, 725.969]],
  legalName: ["Page1[0].EntityArea[0].f1_3[0]", 1, [136.8, 683.968, 388.8, 701.968]],
  tradeName: ["Page1[0].EntityArea[0].f1_4[0]", 1, [115.2, 659.967, 388.8, 677.967]],
  street: ["Page1[0].EntityArea[0].f1_5[0]", 1, [79.2, 635.97, 388.8, 653.969]],
  city: ["Page1[0].EntityArea[0].f1_6[0]", 1, [79.2, 599.97, 266.4, 617.969]],
  state: ["Page1[0].EntityArea[0].f1_7[0]", 1, [273.6, 599.97, 309.6, 617.969]],
  zip: ["Page1[0].EntityArea[0].f1_8[0]", 1, [316.8, 599.97, 388.8, 617.969]],

  line1aStateFirst: ["Page1[0].f1_12[0]", 1, [453.6, 506.967, 475.2, 524.967]],
  line1aStateSecond: ["Page1[0].f1_13[0]", 1, [489.6, 506.967, 511.2, 524.967]],
  line1bMultiState: ["Page1[0].c1_6[0]", 1, [454.0, 487.967, 464.0, 497.967]],
  line2CreditReduction: ["Page1[0].c1_7[0]", 1, [454.0, 465.969, 464.0, 475.969]],

  "line3TotalPayments.dollars": ["Page1[0].f1_14[0]", 1, [453.6, 425.967, 545.2, 443.967]],
  "line3TotalPayments.cents": ["Page1[0].f1_15[0]", 1, [554.4, 425.967, 575.0, 443.967]],
  "line4ExemptPayments.dollars": ["Page1[0].f1_16[0]", 1, [309.6, 407.967, 401.2, 425.967]],
  "line4ExemptPayments.cents": ["Page1[0].f1_17[0]", 1, [410.4, 407.967, 431.0, 425.967]],
  "line5ExcessWages.dollars": ["Page1[0].f1_18[0]", 1, [309.6, 353.967, 401.2, 371.967]],
  "line5ExcessWages.cents": ["Page1[0].f1_19[0]", 1, [410.4, 353.967, 431.0, 371.967]],
  "line6Subtotal.dollars": ["Page1[0].f1_20[0]", 1, [453.6, 335.967, 545.2, 353.967]],
  "line6Subtotal.cents": ["Page1[0].f1_21[0]", 1, [554.4, 335.967, 575.0, 353.967]],
  "line7FutaTaxableWages.dollars": ["Page1[0].f1_22[0]", 1, [453.6, 314.968, 545.2, 332.968]],
  "line7FutaTaxableWages.cents": ["Page1[0].f1_23[0]", 1, [554.4, 314.968, 575.0, 332.968]],
  "line8FutaTax.dollars": ["Page1[0].f1_24[0]", 1, [453.6, 293.969, 545.2, 311.969]],
  "line8FutaTax.cents": ["Page1[0].f1_25[0]", 1, [554.4, 293.969, 575.0, 311.969]],

  "line9AllExcludedFromSuta.dollars": ["Page1[0].f1_26[0]", 1, [453.6, 254.967, 545.2, 272.967]],
  "line9AllExcludedFromSuta.cents": ["Page1[0].f1_27[0]", 1, [554.4, 254.967, 575.0, 272.967]],
  "line10SomeExcludedOrLateSuta.dollars": [
    "Page1[0].f1_28[0]",
    1,
    [453.6, 224.968, 545.2, 242.968],
  ],
  "line10SomeExcludedOrLateSuta.cents": ["Page1[0].f1_29[0]", 1, [554.4, 224.968, 575.0, 242.968]],
  "line11CreditReduction.dollars": ["Page1[0].f1_30[0]", 1, [453.6, 203.969, 545.2, 221.969]],
  "line11CreditReduction.cents": ["Page1[0].f1_31[0]", 1, [554.4, 203.969, 575.0, 221.969]],

  "line12TotalFutaTax.dollars": ["Page1[0].f1_32[0]", 1, [453.6, 167.969, 545.2, 185.969]],
  "line12TotalFutaTax.cents": ["Page1[0].f1_33[0]", 1, [554.4, 167.969, 575.0, 185.969]],
  "line13Deposited.dollars": ["Page1[0].f1_34[0]", 1, [453.6, 146.967, 545.2, 164.967]],
  "line13Deposited.cents": ["Page1[0].f1_35[0]", 1, [554.4, 146.967, 575.0, 164.967]],
  "line14BalanceDue.dollars": ["Page1[0].f1_36[0]", 1, [453.6, 107.968, 545.2, 125.968]],
  "line14BalanceDue.cents": ["Page1[0].f1_37[0]", 1, [554.4, 107.968, 575.0, 125.968]],
  // 2025 names: f1_48 / f1_49 and c1_2[0] / c1_2[1].
  "line15aOverpayment.dollars": ["Page1[0].f1_38[0]", 1, [309.6, 83.967, 381.6, 101.967]],
  "line15aOverpayment.cents": ["Page1[0].f1_39[0]", 1, [388.8, 83.967, 409.4, 101.967]],
  overpaymentApplyToNext: ["Page1[0].c1_13[0]", 1, [475.2, 85.967, 485.2, 95.967]],
  overpaymentSendRefund: ["Page1[0].c1_13[1]", 1, [532.8, 85.967, 542.8, 95.967]],

  // 2025 names: f1_3 / f1_1 / f1_2 under Page2.
  page2Name: ["Page2[0].f2_1[0]", 2, [36.0, 719.968, 288.0, 733.969]],
  page2EinFirst2: ["Page2[0].f2_2[0]", 2, [410.4, 719.968, 432.0, 733.968]],
  page2EinLast7: ["Page2[0].f2_3[0]", 2, [438.0, 719.968, 489.6, 733.968]],
  // Part 5: three numbers higher than 2025 (f2_1..f2_10).
  "line16aQ1.dollars": ["Page2[0].f2_4[0]", 2, [345.6, 653.969, 437.2, 671.969]],
  "line16aQ1.cents": ["Page2[0].f2_5[0]", 2, [446.4, 653.969, 467.0, 671.969]],
  "line16bQ2.dollars": ["Page2[0].f2_6[0]", 2, [345.6, 629.968, 437.2, 647.968]],
  "line16bQ2.cents": ["Page2[0].f2_7[0]", 2, [446.4, 629.968, 467.0, 647.968]],
  "line16cQ3.dollars": ["Page2[0].f2_8[0]", 2, [345.6, 605.967, 437.2, 623.967]],
  "line16cQ3.cents": ["Page2[0].f2_9[0]", 2, [446.4, 605.967, 467.0, 623.967]],
  "line16dQ4.dollars": ["Page2[0].f2_10[0]", 2, [345.6, 581.969, 437.2, 599.969]],
  "line16dQ4.cents": ["Page2[0].f2_11[0]", 2, [446.4, 581.969, 467.0, 599.969]],
  "line17TotalLiability.dollars": ["Page2[0].f2_12[0]", 2, [345.6, 557.968, 437.2, 575.968]],
  "line17TotalLiability.cents": ["Page2[0].f2_13[0]", 2, [446.4, 557.968, 467.0, 575.968]],

  // 940-V. 2025 names: f1_1 / f1_2, f3_1 / f3_2, f1_3, f3_4, f3_5.
  voucherEinFirst2: ["Page3[0].Line1ReadOrder[0].f3_1[0]", 3, [57.6, 149.969, 79.2, 165.968]],
  voucherEinLast7: ["Page3[0].Line1ReadOrder[0].f3_2[0]", 3, [86.4, 149.969, 134.8, 165.968]],
  "voucherAmount.dollars": ["Page3[0].f3_3[0]", 3, [434.0, 150.969, 539.25, 175.969]],
  "voucherAmount.cents": ["Page3[0].f3_4[0]", 3, [540.0, 150.969, 574.0, 175.969]],
  voucherName: ["Page3[0].f3_5[0]", 3, [230.4, 125.968, 481.4, 139.969]],
  voucherStreet: ["Page3[0].f3_6[0]", 3, [230.4, 101.967, 576.0, 115.968]],
  voucherCityStateZip: ["Page3[0].f3_7[0]", 3, [230.4, 77.966, 576.0, 91.967]],
};

const CHECKBOX_KEYS = new Set([
  "line1bMultiState",
  "line2CreditReduction",
  "overpaymentApplyToNext",
  "overpaymentSendRefund",
]);

const ROOT = "topmostSubform[0].";

/** The app's map as `key` / `key.dollars` / `key.cents` -> full field name. */
function flatMap(map: F940FieldMap): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, v] of Object.entries(map) as [string, string | Record<string, string>][]) {
    if (typeof v === "string") out[key] = v;
    else for (const [part, name] of Object.entries(v)) out[`${key}.${part}`] = name;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Reading a PDF without the app's map
// ---------------------------------------------------------------------------

interface Widget {
  page: number;
  rect: number[];
  type: string;
}

/** Every widget on every page: full field name -> page, rectangle, /FT. */
async function widgetsOf(year: number): Promise<Map<string, Widget>> {
  const doc = await pdfLib.PDFDocument.load(templateBytes(year, "f940"));
  const { PDFName, PDFDict, PDFArray } = pdfLib;
  const out = new Map<string, Widget>();
  for (let p = 0; p < doc.getPageCount(); p++) {
    const annots = doc.getPage(p).node.Annots();
    for (let i = 0; i < (annots?.size() ?? 0); i++) {
      const widget = annots.lookup(i, PDFDict);
      if (widget.get(PDFName.of("Subtype"))?.toString() !== "/Widget") continue;
      const parts: string[] = [];
      let type = "";
      for (let node = widget; node; node = node.lookup(PDFName.of("Parent"))) {
        const title = node.lookup(PDFName.of("T"));
        if (title) parts.unshift(title.decodeText());
        type ||= node.get(PDFName.of("FT"))?.toString() ?? "";
      }
      const name = parts.join(".");
      expect(out.has(name), `${name} has one widget`).toBe(false);
      const rect = widget
        .lookup(PDFName.of("Rect"), PDFArray)
        .asArray()
        .map((n: { asNumber(): number }) => n.asNumber());
      out.set(name, { page: p + 1, rect, type });
    }
  }
  return out;
}

function expectRect(actual: readonly number[] | undefined, expected: Rect, label: string) {
  expect(actual, label).toHaveLength(4);
  expected.forEach((n, i) => {
    expect(actual?.[i], `${label} rect[${i}]`).toBeCloseTo(n, 2);
  });
}

type Prepared = Awaited<ReturnType<typeof prepareF940>>;

/** Every non-empty text field (name below the root -> text). */
function filledText(doc: Prepared): Record<string, string> {
  const out: Record<string, string> = {};
  const form = doc.getForm();
  for (const field of form.getFields()) {
    if (!(field instanceof pdfLib.PDFTextField)) continue;
    const text = form.getTextField(field.getName()).getText();
    if (text) out[field.getName().replace(ROOT, "")] = text;
  }
  return out;
}

function checkedBoxes(doc: Prepared): string[] {
  const form = doc.getForm();
  return form
    .getFields()
    .filter((f) => f instanceof pdfLib.PDFCheckBox && form.getCheckBox(f.getName()).isChecked())
    .map((f) => f.getName());
}

/** Expected fills keyed by FORM_2026 key; money keys are split at the point. */
function expectedText(values: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  const put = (key: string, text: string) => {
    const box = FORM_2026[key];
    if (!box) throw new Error(`no box ${key}`);
    out[box[0]] = text;
  };
  for (const [key, value] of Object.entries(values)) {
    if (FORM_2026[key]) {
      put(key, value);
      continue;
    }
    const [dollars, cents] = value.split(".") as [string, string];
    put(`${key}.dollars`, dollars);
    put(`${key}.cents`, cents);
  }
  return out;
}

/** The whole form: exactly these text fields are filled and no box is checked. */
function expectExactly(doc: Prepared, values: Record<string, string>) {
  expect(filledText(doc)).toEqual(expectedText(values));
  expect(checkedBoxes(doc)).toEqual([]);
}

// ---------------------------------------------------------------------------
// Synthetic inputs
// ---------------------------------------------------------------------------

const EMPLOYER = {
  legalName: "Synthetic Widgets LLC",
  ein: "00-1234567",
  address: {
    line1: "200 Sample Ave",
    line2: "Suite 5",
    city: "Testville",
    state: "TX",
    zip: "75001",
    country: "US",
  },
};

const HEADER = {
  einFirst2: "00",
  einLast7: "1234567",
  legalName: "Synthetic Widgets LLC",
  street: "200 Sample Ave Suite 5",
  city: "Testville",
  state: "TX",
  zip: "75001",
  page2Name: "Synthetic Widgets LLC",
  page2EinFirst2: "00",
  page2EinLast7: "1234567",
};

const voucher = (amount: string) => ({
  voucherEinFirst2: "00",
  voucherEinLast7: "1234567",
  voucherAmount: amount,
  voucherName: "Synthetic Widgets LLC",
  voucherStreet: "200 Sample Ave Suite 5",
  voucherCityStateZip: "Testville, TX 75001",
});

/**
 * Two employees in 2026, paid $9,250.50 and $1,000.00:
 *   line 3 = 10,250.50; line 5 = 9,250.50 - 7,000 = 2,250.50 = line 6;
 *   line 7 = 10,250.50 - 2,250.50 = 8,000.00; line 8 = 8,000 x 0.006 = 48.00.
 */
const PART_2 = {
  line3TotalPayments: "10250.50",
  line5ExcessWages: "2250.50",
  line6Subtotal: "2250.50",
  line7FutaTaxableWages: "8000.00",
  line8FutaTax: "48.00",
};

function input2026(sutaCreditRate: string, line12: string, balanceDue = line12): F940Input {
  return {
    taxYear: 2026,
    employer: EMPLOYER,
    sutaCreditRate,
    line3TotalPayments: "10250.50",
    line7FutaTaxableWages: "8000.00",
    line12TotalFutaTax: line12,
    balanceDue,
  };
}

// ---------------------------------------------------------------------------
// 1. Template
// ---------------------------------------------------------------------------

describe("2026 Form 940 template", () => {
  it("is the official file, by checksum", () => {
    const sha = createHash("sha256").update(templateBytes(2026, "f940")).digest("hex");
    expect(sha).toBe(F940_2026_SHA256);
    expect(hasTemplate(2026, "f940")).toBe(true);
  });

  it("has 3 pages, each printed for 2026", async () => {
    const doc = await pdfLib.PDFDocument.load(templateBytes(2026, "f940"));
    expect(doc.getPageCount()).toBe(3);
    const printed = [0, 1, 2].map((p) => shownStrings(pageContent(doc, p)).join("\n"));
    expect(printed[0]).toContain("940 for 2026:");
    expect(printed[1]).toContain("(2026)");
    expect(printed[2]).toContain("make your payment with your 2026");
    for (const page of printed) expect(page).not.toContain("2025");
  });

  it("pins the PDF metadata date to the 2026 revision", async () => {
    expect(F940_REVISION_DATE[2026]).toBe("2026-01-01T00:00:00Z");
    expect(F940_REVISION_DATE[2025]).toBe("2025-01-01T00:00:00Z");
    const pdf = await renderF940Pdf(input2026("0.054", "48.00"));
    const doc = await pdfLib.PDFDocument.load(pdf, { updateMetadata: false });
    expect(doc.getCreationDate()?.toISOString()).toBe("2026-01-01T00:00:00.000Z");
    expect(doc.getModificationDate()?.toISOString()).toBe("2026-01-01T00:00:00.000Z");
  });
});

// ---------------------------------------------------------------------------
// 2. Field maps
// ---------------------------------------------------------------------------

describe("f940FieldMap", () => {
  it.each([2025, 2026])("%i: every name exists once, with the right type", async (year) => {
    const map = flatMap(f940FieldMap(year));
    const widgets = await widgetsOf(year);
    expect(Object.keys(map).sort()).toEqual(Object.keys(FORM_2026).sort());
    for (const [key, name] of Object.entries(map)) {
      expect(widgets.get(name)?.type, `${key} -> ${name}`).toBe(
        CHECKBOX_KEYS.has(key) ? "/Btn" : "/Tx",
      );
    }
    expect(new Set(Object.values(map)).size).toBe(Object.keys(map).length);
  });

  it("2026: every key is the box the form prints for it (name, page, rectangle)", async () => {
    const map = flatMap(f940FieldMap(2026));
    const widgets = await widgetsOf(2026);
    for (const [key, [name, page, rect]] of Object.entries(FORM_2026)) {
      expect(map[key], key).toBe(`${ROOT}${name}`);
      const widget = widgets.get(map[key] ?? "");
      expect(widget?.page, key).toBe(page);
      expectRect(widget?.rect, rect, key);
    }
  });

  it("2025: every key sits at the same place as in 2026 (the IRS moved no mapped box)", async () => {
    const map = flatMap(f940FieldMap(2025));
    const widgets = await widgetsOf(2025);
    for (const [key, [, page, rect]] of Object.entries(FORM_2026)) {
      const widget = widgets.get(map[key] ?? "");
      expect(widget?.page, key).toBe(page);
      expectRect(widget?.rect, rect, key);
    }
  });

  it.each([2024, 2027])("%i: throws, never another year's map", (year) => {
    expect(() => f940FieldMap(year)).toThrow(`no Form 940 field map for tax year ${year}`);
  });
});

// ---------------------------------------------------------------------------
// 3. Filled 2026 values: exact set of filled boxes
// ---------------------------------------------------------------------------

describe("filled 2026 form: exactly the expected boxes", () => {
  it("full 5.4% credit: no Part 3 line, line 12 = line 8", async () => {
    const doc = await prepareF940(input2026("0.054", "48.00"));
    expectExactly(doc, {
      ...HEADER,
      ...PART_2,
      line12TotalFutaTax: "48.00",
      line14BalanceDue: "48.00",
      ...voucher("48.00"),
    });
  });

  it("no credit: line 9 = 8,000 x 0.054 = 432.00, line 12 = 48 + 432 = 480.00", async () => {
    const doc = await prepareF940(input2026("0", "480.00"));
    expectExactly(doc, {
      ...HEADER,
      ...PART_2,
      line9AllExcludedFromSuta: "432.00",
      line12TotalFutaTax: "480.00",
      line14BalanceDue: "480.00",
      ...voucher("480.00"),
    });
  });

  it("partial 5.1% credit: line 10 = 8,000 x (0.054 - 0.051) = 24.00, line 12 = 72.00", async () => {
    const doc = await prepareF940(input2026("0.051", "72.00"));
    expectExactly(doc, {
      ...HEADER,
      ...PART_2,
      line10SomeExcludedOrLateSuta: "24.00",
      line12TotalFutaTax: "72.00",
      line14BalanceDue: "72.00",
      ...voucher("72.00"),
    });
  });

  it("no balance due: line 13 = line 12 and the 940-V is blank", async () => {
    const doc = await prepareF940(input2026("0.054", "48.00", "0.00"));
    expectExactly(doc, {
      ...HEADER,
      ...PART_2,
      line12TotalFutaTax: "48.00",
      line13Deposited: "48.00",
    });
  });

  it("leaves the signing-time and not-tracked boxes blank", async () => {
    const filled = filledText(await prepareF940(input2026("0", "480.00")));
    const blankKeys = [
      "tradeName",
      "line1aStateFirst",
      "line1aStateSecond",
      ...["line4ExemptPayments", "line11CreditReduction", "line15aOverpayment"].flatMap((k) => [
        `${k}.dollars`,
        `${k}.cents`,
      ]),
      ...["line16aQ1", "line16bQ2", "line16cQ3", "line16dQ4", "line17TotalLiability"].flatMap(
        (k) => [`${k}.dollars`, `${k}.cents`],
      ),
    ];
    for (const key of blankKeys) {
      expect(filled[FORM_2026[key]?.[0] ?? "missing"], key).toBeUndefined();
    }
    // 15c/15e bank numbers; designee f2_14-16; Part 7 f2_17-19; preparer f2_20-28.
    expect(filled["Page1[0].RoutingNo[0].f1_40[0]"]).toBeUndefined();
    expect(filled["Page1[0].AccountNo[0].f1_41[0]"]).toBeUndefined();
    for (let n = 14; n <= 28; n++) expect(filled[`Page2[0].f2_${n}[0]`], `f2_${n}`).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// 4. 2025 unchanged
// ---------------------------------------------------------------------------

/**
 * The 2025 form filled by this file from a list of values, saved the way the
 * renderer saves it. With the old values it gives the old SHA-256, which proves
 * that this builder stands in for the old output.
 */
async function build2025(values: Record<string, string>): Promise<Buffer> {
  const doc = await pdfLib.PDFDocument.load(templateBytes(2025, "f940"));
  const form = doc.getForm();
  const names = flatMap(f940FieldMap(2025));
  const put = (key: string, text: string) => {
    const name = names[key];
    if (!name) throw new Error(`no 2025 box ${key}`);
    form.getTextField(name).setText(text);
  };
  for (const [key, value] of Object.entries(values)) {
    if (names[key]) {
      put(key, value);
      continue;
    }
    const [dollars, cents] = value.split(".") as [string, string];
    put(`${key}.dollars`, dollars);
    put(`${key}.cents`, cents);
  }
  form.flatten();
  doc.setCreationDate(new Date("2025-01-01T00:00:00Z"));
  doc.setModificationDate(new Date("2025-01-01T00:00:00Z"));
  return Buffer.from(await doc.save());
}

/** One $9,900.00 employee: line 5 = 2,900.00; line 7 = 7,000.00; line 8 = 42.00. */
const PART_2_2025 = {
  line3TotalPayments: "9900.00",
  line5ExcessWages: "2900.00",
  line6Subtotal: "2900.00",
  line7FutaTaxableWages: "7000.00",
  line8FutaTax: "42.00",
};

describe("2025 output is the output before PAY-209, less the zero line (PAY-287)", () => {
  // `sha`: SHA-256 of renderF940Pdf on origin/main b58802d. A pdf-lib upgrade can move these.
  it.each([
    {
      credit: "0",
      line12: "420.00",
      balanceDue: "420.00",
      part3: { line9AllExcludedFromSuta: "378.00" },
      part4: { line14BalanceDue: "420.00" },
      zeroLine: "line13Deposited",
      sha: "656bccf9628aacfcbbe3376e9e02c91c7c928807f20670f612f19474f2454bef",
    },
    {
      credit: "0.054",
      line12: "42.00",
      balanceDue: "42.00",
      part3: {},
      part4: { line14BalanceDue: "42.00" },
      zeroLine: "line13Deposited",
      sha: "fe10e0558535ce4630d2eefe1548873faf1155e9d2b02cbdab4e9c6c8382c16c",
    },
    {
      credit: "0.051",
      line12: "63.00",
      balanceDue: "63.00",
      part3: { line10SomeExcludedOrLateSuta: "21.00" },
      part4: { line14BalanceDue: "63.00" },
      zeroLine: "line13Deposited",
      sha: "9cbe9f7c2a30a86e8cae1b03032044f26cb89c46a9f897e71a6c8cd988b0ed35",
    },
    {
      credit: "0.054",
      line12: "42.00",
      balanceDue: "0.00",
      part3: {},
      part4: { line13Deposited: "42.00" },
      zeroLine: "line14BalanceDue",
      sha: "809c67645aab392cbd6c4a2820e57b3d99770f743d68668b2fb7fa21125c078a",
    },
  ])("credit $credit, line 12 $line12, balance due $balanceDue: $zeroLine is blank", async (c) => {
    const values: Record<string, string> = {
      ...HEADER,
      ...PART_2_2025,
      ...c.part3,
      line12TotalFutaTax: c.line12,
      ...c.part4,
      ...(c.balanceDue === "0.00" ? {} : voucher(c.balanceDue)),
    };
    const before = await build2025({ ...values, [c.zeroLine]: "0.00" });
    expect(createHash("sha256").update(before).digest("hex")).toBe(c.sha);

    const pdf = await renderF940Pdf({
      taxYear: 2025,
      employer: EMPLOYER,
      sutaCreditRate: c.credit,
      line3TotalPayments: "9900.00",
      line7FutaTaxableWages: "7000.00",
      line12TotalFutaTax: c.line12,
      balanceDue: c.balanceDue,
    });
    expect(pdf.equals(await build2025(values))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 6. Years without a form
// ---------------------------------------------------------------------------

describe("a year without a bundled form", () => {
  it("2027: rendering throws and names the year", async () => {
    const input = { ...input2026("0.054", "48.00"), taxYear: 2027 };
    await expect(prepareF940(input)).rejects.toThrow(/no .*940 .*tax year 2027/i);
    await expect(renderF940Pdf(input)).rejects.toThrow(/no .*940 .*tax year 2027/i);
  });
});

// ---------------------------------------------------------------------------
// 5. End to end from issued 2026 runs
// ---------------------------------------------------------------------------

/**
 * One W-2 employee at $1,100.00 a month, January-September 2026 (9 runs).
 *   line 3 = 9 x 1,100 = 9,900.00
 *   FUTA wages: Jan-Jun 6 x 1,100 = 6,600; July 400 (the $7,000 cap); then 0
 *   line 7 = 7,000.00; line 5 = line 6 = 2,900.00; line 8 = 42.00
 * No credit: line 9 = 7,000 x 0.054 = 378.00; line 12 = 420.00. By run at
 *   6.0%: 6 x 66.00 + 24.00 = 420.00 (Q1 198, Q2 198, Q3 24; never over $500).
 * Full credit: line 12 = 42.00. By run at 0.6%: 6 x 6.60 + 2.40 = 42.00.
 */
const E2E_PART_2 = {
  line3TotalPayments: "9900.00",
  line5ExcessWages: "2900.00",
  line6Subtotal: "2900.00",
  line7FutaTaxableWages: "7000.00",
  line8FutaTax: "42.00",
};

interface Scenario {
  t: TestContext;
  admin: Record<string, string>;
  filingId: number;
  payDates: string[];
}

async function putCredit2026(
  t: TestContext,
  admin: Record<string, string>,
  sutaCreditRate: number,
): Promise<void> {
  const { year: taxYear, federalBrackets, futaRate: _derived, ...scalars } = TAX_CONFIG;
  const res = await t.app.inject({
    method: "PUT",
    url: "/api/admin/tax-config",
    headers: admin,
    payload: {
      jurisdiction: "federal",
      taxYear,
      config: { ...scalars, sutaCreditRate },
      brackets: federalBrackets.map((b, i) => ({
        ordinal: i + 1,
        minAmount: b.min,
        maxAmount: b.max === Infinity ? null : b.max,
        rate: b.rate,
      })),
    },
  });
  expect(res.statusCode, res.body).toBe(200);
}

/** A fresh company whose nine 2026 runs are each issued on their pay date. */
async function scenario2026(sutaCreditRate: number): Promise<Scenario> {
  let today = "2026-01-02";
  const t = await createTestApp({}, { clock: () => new Date(`${today}T12:00:00Z`) });
  await seedDatabase(t.db as unknown as SeedDb);
  const user = await inviteAndOnboard(t, { email: "pay209-admin@test.dev", role: "admin" });
  const admin = sessionHeader((await login(t, user.email, TEST_PASSWORD)).sessionCookie);

  const companyId = (await t.db.select({ id: company.id }).from(company).limit(1))[0]?.id ?? -1;
  await t.db
    .update(company)
    .set({
      legalName: EMPLOYER.legalName,
      ein: encryptField(EMPLOYER.ein, t.config.encryptionKey),
      address: EMPLOYER.address,
    })
    .where(eq(company.id, companyId));
  await putCredit2026(t, admin, sutaCreditRate);

  const inserted = await t.db
    .insert(employees)
    .values({ companyId, legalName: "Test Employee", hireDate: "2026-01-01" })
    .returning();
  const employeeId = inserted[0]?.id ?? -1;
  await t.db.insert(compensation).values({
    employeeId,
    periodAmount: "1100",
    frequency: "monthly",
    effectiveFrom: "2026-01-01",
    effectiveTo: null,
  });

  const payDates: string[] = [];
  for (let month = 1; month <= 9; month++) {
    const gen = await t.app.inject({
      method: "POST",
      url: "/api/admin/payroll-runs/generate",
      headers: admin,
      payload: { year: 2026, month, employeeId },
    });
    expect(gen.statusCode, gen.body).toBe(201);
    const run = (gen.json() as { generated: (typeof payrollRuns.$inferSelect)[] }).generated[0];
    if (!run) throw new Error(`no run generated: ${gen.body}`);
    payDates.push(run.payDate);
    today = run.payDate;
    await approveThenIssueIfNeeded(t, admin, run.publicId);
  }

  today = "2027-01-05";
  await syncAnnualFilings({ db: t.db, config: t.config }, { today });
  const rows = await t.db
    .select()
    .from(taxFilings)
    .where(and(eq(taxFilings.formType, "940"), eq(taxFilings.year, 2026)));
  expect(rows).toHaveLength(1);
  // i940 (2026): file by February 1, 2027 (January 31 is a Sunday).
  expect(rows[0]).toMatchObject({ status: "ready", dueDate: "2027-02-01" });
  return { t, admin, filingId: rows[0]?.id ?? -1, payDates };
}

const getPdf = (s: Scenario) =>
  s.t.app.inject({
    method: "GET",
    url: `/api/admin/tax-filings/${s.filingId}/940-pdf`,
    headers: s.admin,
  });

describe.each([
  { label: "no credit", credit: 0, rate: "0", line9: "378.00", line12: "420.00", other: 0.054 },
  { label: "full credit", credit: 0.054, rate: "0.054", line9: null, line12: "42.00", other: 0 },
])("2026 filing from issued runs: $label", ({ credit, rate, line9, line12, other }) => {
  let s: Scenario;

  beforeAll(async () => {
    s = await scenario2026(credit);
  }, 180_000);

  afterAll(async () => {
    await s?.t.close();
  });

  const handInput: F940Input = {
    taxYear: 2026,
    employer: EMPLOYER,
    sutaCreditRate: rate,
    line3TotalPayments: "9900.00",
    line7FutaTaxableWages: "7000.00",
    line12TotalFutaTax: line12,
    balanceDue: line12,
  };

  it("the runs span three quarters of 2026 and the input carries the hand figures", async () => {
    const quarters = s.payDates.map((d) => `${d.slice(0, 4)}Q${Math.ceil(+d.slice(5, 7) / 3)}`);
    expect(new Set(quarters)).toEqual(new Set(["2026Q1", "2026Q2", "2026Q3"]));
    const input = await f940PdfInputFor({ db: s.t.db, config: s.t.config }, s.filingId);
    expect(input).toMatchObject({ ...handInput, employer: { ein: EMPLOYER.ein } });
  });

  it("fills exactly the hand-computed boxes", async () => {
    const input = await f940PdfInputFor({ db: s.t.db, config: s.t.config }, s.filingId);
    expectExactly(await prepareF940(input), {
      ...HEADER,
      ...E2E_PART_2,
      ...(line9 ? { line9AllExcludedFromSuta: line9 } : {}),
      line12TotalFutaTax: line12,
      line14BalanceDue: line12,
      ...voucher(line12),
    });
  });

  it("GET 940-pdf serves the flattened 3-page form, byte-identical on a second read", async () => {
    const res = await getPdf(s);
    expect(res.statusCode, res.body.slice(0, 300)).toBe(200);
    expect(res.headers["content-type"]).toContain("application/pdf");
    expect(res.headers["content-disposition"]).toContain("f940-2026.pdf");
    expect(await pdfStructure(res.rawPayload)).toEqual({ pageCount: 3, fieldCount: 0 });

    const doc = await pdfLib.PDFDocument.load(res.rawPayload);
    expect(shownStrings(pageContent(doc, 0)).join("\n")).toContain("940 for 2026:");
    // The flattened 940-V shows the amount and nothing unexpected.
    expect(
      pageXObjectStrings(doc, 2)
        .filter((text) => text !== "")
        .sort(),
    ).toEqual(Object.values(expectedText(voucher(line12))).sort());

    expect((await getPdf(s)).rawPayload.equals(res.rawPayload)).toBe(true);
    expect((await renderF940Pdf(handInput)).equals(res.rawPayload)).toBe(true);
  });

  // Last: files the row, then changes the year's credit.
  it("a filed row renders its frozen worksheet after the year's credit changes", async () => {
    const before = await getPdf(s);
    expect(before.statusCode, before.body.slice(0, 300)).toBe(200);
    const filed = await s.t.app.inject({
      method: "POST",
      url: `/api/admin/tax-filings/${s.filingId}/file`,
      headers: s.admin,
      payload: { filedOn: "2026-12-01", filingMethod: "mail", filingReference: "TEST-940" },
    });
    expect(filed.statusCode, filed.body).toBe(200);
    await putCredit2026(s.t, s.admin, other);

    // A fresh computation now differs, so an unfrozen render would change.
    const preview = await s.t.app.inject({
      method: "GET",
      url: `/api/admin/tax-filings/${s.filingId}/recompute`,
      headers: s.admin,
    });
    expect(preview.statusCode, preview.body).toBe(200);
    const fresh = preview.json() as { afterWorksheet: { line12TotalFutaTax: string } };
    expect(fresh.afterWorksheet.line12TotalFutaTax).not.toBe(line12);

    const after = await getPdf(s);
    expect(after.statusCode).toBe(200);
    expect(after.rawPayload.equals(before.rawPayload)).toBe(true);
  });
});
