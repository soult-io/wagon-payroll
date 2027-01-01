/**
 * PAY-303, part B — the figures of a posted correction, to the cent. Each W-2
 * goes online with its first figures, changes before the filing, and the first
 * daily run after the filing posts the filed one: the same boxes 1 to 6, state
 * lines, EIN and hash as the filed row. Independent test author; rule and days
 * in pay-303-b-harness.ts. The implementer may not edit this file. Synthetic
 * data only.
 *
 * The cents are typed out, worked out by hand for tax year 2026, per run and
 * half up: Social Security 6.2% up to the wage base of $184,500, Medicare 1.45%
 * plus 0.9% of what is paid above $200,000 in the year (2026 General
 * Instructions for Forms W-2 and W-3, boxes 3 to 6,
 * https://www.irs.gov/pub/irs-pdf/iw2w3.pdf;
 * https://www.irs.gov/taxtopics/tc751). A wage belongs to the year it is paid.
 * New York's box 16 has all wages of the year (NYS TSB-M-02(3)I). SMALL is
 * 4,123.47: box 2 611.29, box 4 255.66 (255.65514), box 6 59.79 (59.79003).
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { run, TX } from "./pay-222-harness.js";
import { CA_ID, typeNumber } from "./pay-222-p2-pr2-harness.js";
import { type Frozen, frozenRows, insertRunWithEntries } from "./pay-223-harness.js";
import { filedRows, paid } from "./pay-236-harness.js";
import { digits, EIN_A, EIN_B } from "./pay-299-harness.js";
import { filedEin, typo } from "./pay-299b-harness.js";
import { record } from "./pay-303-a-harness.js";
import {
  boot303b,
  changedMails,
  type Change,
  gap,
  notice,
  posted,
  says,
  SMALL,
} from "./pay-303-b-harness.js";
import {
  addRuns,
  dailyRun,
  download,
  fileIt,
  goTo,
  JUNE,
  type Person,
  voidPay,
} from "./pay-316-harness.js";
import {
  copiesOf,
  copyDLook,
  type Env317,
  look,
  reset317,
  versionCopyD,
} from "./pay-317-harness.js";
import { type FxRun, money, st } from "./w2-state-oracle.js";

let env: Env317;
beforeAll(async () => {
  env = await boot303b();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset317(env));

/** Boxes 1 to 6, in cents. */
type Six = readonly [number, number, number, number, number, number];
/** State, form, row, box 16 and box 17. */
type Line = readonly [string, number, number, number, number];
const sixOf = (f: Frozen): number[] => [
  f.box1Cents,
  f.box2Cents,
  f.box3Cents,
  f.box4Cents,
  f.box5Cents,
  f.box6Cents,
];
const linesOf = (f: Frozen) =>
  f.stateLines.map((l) => [l.state, l.form, l.row, l.box16Cents, l.box17Cents]);

/** The figures of her last copy, which is a posting. */
async function online(p: Person): Promise<{ figures: Frozen; hash: string; corrected: boolean }> {
  const last = (await copiesOf(env, p)).at(-1);
  expect(last?.method).toBe("portal_notice");
  const row = (await frozenRows(env as never, p.employeeId)).find(
    (r) => r.tax_year === 2026 && r.boxes_hash === last?.boxes_hash,
  );
  if (!last || !row) throw new Error("no stored figures of the posting");
  return { figures: row.figures as Frozen, hash: last.boxes_hash, corrected: last.corrected };
}
async function filedOf(id: number, p: Person) {
  const row = (await filedRows(env as never, id)).find((r) => r.employee_id === p.employeeId);
  if (!row) throw new Error("the employee is not in the filing");
  return row;
}

interface Expected {
  before: Six;
  filed: Six;
  lines?: readonly Line[];
  forms?: number;
}
/**
 * The run of the 13th posts the filed W-2, marked CORRECTED and with one notice;
 * the next two nothing. Returns the hash of every posting.
 */
async function postsFiled(p: Person, id: number, o: Expected): Promise<string[]> {
  const { before, filed, lines = [], forms = 1 } = o;
  expect(sixOf((await online(p)).figures), "online first").toEqual(before);
  const row = await filedOf(id, p);
  expect(sixOf(row.figures as Frozen), "filed").toEqual(filed);
  expect(await says(env, p)).toBe("to_post");
  const was = await record(env, p);
  const mailed = (await changedMails(env, p)).length;
  for (const day of [13, 14, 15]) {
    await dailyRun(env, day);
    expect([day, (await record(env, p)).copies]).toEqual([day, [...was.copies, "portal_notice"]]);
    expect([day, (await changedMails(env, p)).length]).toEqual([day, mailed + 1]);
  }
  const now = await online(p);
  expect(sixOf(now.figures), "posted").toEqual(filed);
  expect([linesOf(now.figures), now.figures.formCount]).toEqual([lines, forms]);
  expect(now.figures, "posted and filed").toEqual(row.figures);
  expect([now.hash, now.corrected]).toEqual([row.boxes_hash, true]);
  const { pages, marked } = await look(await download(env, p));
  const shown = pages.flat();
  const amounts = [...filed, ...lines.flatMap(([, , , wages, tax]) => [wages, tax])];
  for (const cents of amounts) expect(shown).toContain(money(cents));
  expect(marked.length, "CORRECTED").toBeGreaterThan(0);
  const postings = (await copiesOf(env, p)).filter((c) => c.method === "portal_notice");
  return postings.map((c) => c.boxes_hash);
}

/** Runs with Social Security up to the wage base and Additional Medicare Tax, after `earlier`. */
async function addPaid(p: Person, earlier: readonly FxRun[], runs: readonly FxRun[]) {
  for (const r of paid([...earlier, ...runs]).slice(earlier.length)) {
    await insertRunWithEntries(env as never, p.employeeId, r, r.entries);
  }
}
const pay = (month: string, state: FxRun["state"], gross: number, fit: number, swh = 0): FxRun => ({
  ...run(month, state, swh, { grossCents: gross }),
  fitCents: fit,
});
const SMALL_SIX: Six = [412_347, 61_129, 412_347, 25_566, 412_347, 5_979];

// 20,000,000 more: 18,037,653 of it up to the base, 1,118,334.486; Medicare 290,000, and 0.9% of 412,347, 3,711.123.
const BIG = pay("2026-06", TX, 20_000_000, 5_000_000);
const BASE_SIX: Six = [20_412_347, 5_061_129, 18_450_000, 1_143_900, 20_412_347, 299_690];
const CENT = { ...SMALL, fitCents: 61_130 };
const CENT_SIX: Six = [412_347, 61_130, 412_347, 25_566, 412_347, 5_979];

describe("PAY-303 B. the figures of the posting are the filed ones: boxes 1 to 6", () => {
  it("box 2 alone, by one cent", async () => {
    const { p, id } = await gap(env, {
      change: async (q) => {
        await voidPay(env, q, SMALL);
        await addRuns(env, q, [CENT]);
      },
    });
    await postsFiled(p, id, { before: SMALL_SIX, filed: CENT_SIX });
  });

  it("only boxes 4 and 6: the same pay in three runs, each rounded", async () => {
    // 1,000.00: 62.00 and 14.50 in one run. In three, 200.25 twice and 599.50:
    // 12.4155, 12.4155 and 37.169 are 62.01; 2.903625 twice and 8.69275 are 14.49.
    const once = pay("2026-04", TX, 100_000, 9_000);
    const split = [
      pay("2026-04", TX, 20_025, 3_000),
      pay("2026-05", TX, 20_025, 3_000),
      pay("2026-06", TX, 59_950, 3_000),
    ];
    const { p, id } = await gap(env, {
      runs: [SMALL, once],
      change: async (q) => {
        await voidPay(env, q, once);
        await addRuns(env, q, split);
      },
    });
    await postsFiled(p, id, {
      before: [512_347, 70_129, 512_347, 31_766, 512_347, 7_429],
      filed: [512_347, 70_129, 512_347, 31_767, 512_347, 7_428],
    });
  });

  it("paid on December 31, 2026 counts; on December 31, 2025 and January 1, 2027 it doesn't", async () => {
    const on = (month: string, payDate: string, gross: number, fit: number): FxRun => ({
      ...pay(month, TX, gross, fit),
      payDate,
    });
    const { p, id } = await gap(env, {
      change: (q) =>
        addRuns(env, q, [
          on("2026-01", "2025-12-31", 300_000, 11_100),
          on("2026-11", "2026-12-31", 100_000, 7_000),
          on("2026-12", "2027-01-01", 200_000, 22_200),
        ]),
    });
    await postsFiled(p, id, {
      before: SMALL_SIX,
      filed: [512_347, 68_129, 512_347, 31_766, 512_347, 7_429],
    });
  });

  it("above the wage base, and above $200,000", async () => {
    const { p, id } = await gap(env, { change: (q) => addPaid(q, [SMALL], [BIG]) });
    await postsFiled(p, id, { before: SMALL_SIX, filed: BASE_SIX });
  });

  it("A online, then B, and A again before the filing: A once more", async () => {
    const p = await posted(env);
    const a = (await online(p)).hash;
    await goTo(env, 9);
    await addRuns(env, p, [JUNE]);
    await dailyRun(env, 9);
    await notice(env, p, "sent");
    await goTo(env, 10);
    await voidPay(env, p, JUNE);
    const id = await fileIt(env);
    const b = (await online(p)).hash;
    const hashes = await postsFiled(p, id, {
      before: [512_347, 122_258, 512_347, 31_766, 512_347, 7_429],
      filed: SMALL_SIX,
    });
    expect(hashes).toEqual([a, b, a]);
  });
});

describe("PAY-303 B. the figures of the posting are the filed ones: state lines and the EIN", () => {
  it("a third state: a second form", async () => {
    await typeNumber(env, CA_ID, "CA");
    await typeNumber(env, "1234567AB", "GA");
    await typeNumber(env, "123456789", "NC");
    const ca = pay("2026-03", st("CA"), 300_000, 20_000, 9_000);
    const ga = pay("2026-05", st("GA"), 100_000, 5_000, 4_321);
    const nc = pay("2026-07", st("NC"), 200_000, 10_000, 8_000);
    const { p, id } = await gap(env, { runs: [ca, nc], change: (q) => addRuns(env, q, [ga]) });
    await postsFiled(p, id, {
      before: [500_000, 30_000, 500_000, 31_000, 500_000, 7_250],
      filed: [600_000, 35_000, 600_000, 37_200, 600_000, 8_700],
      lines: [
        ["CA", 1, 1, 300_000, 9_000],
        ["GA", 1, 2, 100_000, 4_321],
        ["NC", 2, 1, 200_000, 8_000],
      ],
      forms: 2,
    });
  });

  it("New York, and pay in Texas: box 16 has all wages", async () => {
    const ny = pay("2026-03", st("NY"), 300_000, 20_000, 9_000);
    const tx = pay("2026-05", TX, 100_000, 5_000);
    const { p, id } = await gap(env, { runs: [ny], change: (q) => addRuns(env, q, [tx]) });
    await postsFiled(p, id, {
      before: [300_000, 20_000, 300_000, 18_600, 300_000, 4_350],
      filed: [400_000, 25_000, 400_000, 24_800, 400_000, 5_800],
      lines: [["NY", 1, 1, 400_000, 9_000]],
    });
  });

  it("Illinois, where box 15 is the EIN, and the EIN was wrong: boxes b and 15 have the filed one", async () => {
    const il = [pay("2026-03", st("IL"), 300_000, 20_000, 14_850)];
    const six: Six = [300_000, 20_000, 300_000, 18_600, 300_000, 4_350];
    const change: Change = () => typo(env, EIN_B);
    const { p, id } = await gap(env, { runs: il, change });
    await postsFiled(p, id, { before: six, filed: six, lines: [["IL", 1, 1, 300_000, 14_850]] });
    expect((await filedEin(env, id)).map((r) => r.ein)).toEqual([digits(EIN_B)]);
    for (const [version, ein] of [
      [1, EIN_A],
      [2, EIN_B],
    ] as const) {
      const shows = copyDLook(p, { runs: il, ein, numbers: { IL: digits(ein) } });
      expect(await look(await versionCopyD(env, p, version))).toEqual(shows);
    }
  });
});

describe("PAY-303 B. a state number in another written form", () => {
  it("Missouri, with hyphens online and without them in the filing: the filed form, once", async () => {
    const [online, filed] = ["776-6554-4", "77665544"];
    await typeNumber(env, online, "MO");
    const mo = [pay("2026-03", st("MO"), 300_000, 20_000, 9_000)];
    const six: Six = [300_000, 20_000, 300_000, 18_600, 300_000, 4_350];
    const change: Change = () => typeNumber(env, filed, "MO");
    const { p, id } = await gap(env, { runs: mo, change });
    await postsFiled(p, id, { before: six, filed: six, lines: [["MO", 1, 1, 300_000, 9_000]] });
    for (const [version, number] of [
      [1, online],
      [2, filed],
    ] as const) {
      const shows = copyDLook(p, { runs: mo, numbers: { MO: number } });
      expect(await look(await versionCopyD(env, p, version))).toEqual(shows);
    }
  });
});

describe("PAY-303 B. the postings and the W-3", () => {
  it("three employees: the postings add up to the filed W-3", async () => {
    const ann = await posted(env);
    const bea = await posted(env, [SMALL], { name: "Bea Online" });
    const cal = await posted(env, [SMALL], { name: "Cal Online" });
    await goTo(env, 10);
    await addRuns(env, ann, [JUNE]);
    await voidPay(env, bea, SMALL);
    await addRuns(env, bea, [CENT]);
    await addPaid(cal, [SMALL], [BIG]);
    const id = await fileIt(env);
    for (const day of [13, 14]) await dailyRun(env, day);
    const all: number[][] = [];
    for (const p of [ann, bea, cal]) {
      expect((await record(env, p)).copies).toEqual(["portal_notice", "portal_notice"]);
      expect(await changedMails(env, p)).toHaveLength(1);
      const now = await online(p);
      expect([now.hash, now.corrected]).toEqual([(await filedOf(id, p)).boxes_hash, true]);
      all.push(sixOf(now.figures));
    }
    expect(all).toEqual([
      [512_347, 122_258, 512_347, 31_766, 512_347, 7_429],
      [...CENT_SIX],
      [...BASE_SIX],
    ]);
    const sum = [21_337_041, 5_244_517, 19_374_694, 1_201_232, 21_337_041, 313_098];
    expect([0, 1, 2, 3, 4, 5].map((i) => all.reduce((t, s) => t + (s[i] ?? 0), 0))).toEqual(sum);
    const { rows } = await env.t.pglite.query<{ w: Record<string, unknown> }>(
      "SELECT worksheet AS w FROM tax_filings WHERE id = $1",
      [id],
    );
    const [box1, box2, box3, box4, box5, box6] = sum.map(money);
    expect(rows[0]?.w).toMatchObject({
      employeeCount: 3,
      box1Wages: box1,
      box2FederalWithheld: box2,
      box3SsWages: box3,
      box4SsTax: box4,
      box5MedicareWages: box5,
      box6MedicareTax: box6,
    });
  });
});
