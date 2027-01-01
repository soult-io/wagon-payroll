/**
 * PAY-299 PR 1 — a year whose W-2/W-3 is marked filed keeps the EIN it was
 * filed with, in the hash and in print (spec "4. Filed years"). SME
 * acceptance case 5 and scenario class e. After filing, a wrong EIN is
 * corrected with Forms W-2c and W-3c, not with a CORRECTED copy (2026
 * General Instructions for Forms W-2 and W-3,
 * https://www.irs.gov/instructions/iw2w3). payroll-calc-auditor, fail-first
 * on 5fa4e21; the implementer may not edit this file. Synthetic data only.
 * "guard:" = green before the change too.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { backfillFiledW2Figures } from "../src/filings/w2-filed.js";
import { corruptEin, type Env222, run } from "./pay-222-harness.js";
import {
  bootPr2,
  CA_ID,
  caRun,
  ciphertext,
  copyD,
  filingRow,
  held,
  mails,
  markFiled,
  noLogin,
  online,
  packet,
  paper,
  pdf,
  type Person,
  release,
  removeNumber,
  sha256,
  typeNumber,
  w2Row,
  w3Url,
} from "./pay-222-p2-pr2-harness.js";
import { type Ids, pageStrings } from "./pay-223-harness.js";
import { expWorksheet, insertLegacyFiled, recompute } from "./pay-236-harness.js";
import {
  changeEin,
  companyEin,
  copies,
  daily,
  digits,
  EIN_A,
  EIN_B,
  EIN_C,
  einHash,
  filedDigests,
  givePaper,
  myW2,
  owed,
  reset299,
  resetEins,
  shownAt,
  showing,
  storeCompanyEin,
  storeEinRows,
  versionD,
} from "./pay-299-harness.js";
import { insertRuns, setEin, voidRun } from "./w2-state-harness.js";
import { st } from "./w2-state-oracle.js";

let env: Env222;
beforeAll(async () => {
  env = await bootPr2();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset299(env));

const ON_DEFAULT: Ids = { NY: { source: "ein_default" } };
const NY = [run("2026-03", st("NY"))];
const NY_2025 = [run("2025-03", st("NY"))];
const D = { box15: true };

/** Mark the year's W-2/W-3 filed through the route; the filing's id. */
async function file(year = 2026): Promise<number> {
  const { rows } = await env.t.pglite.query<{ id: number }>(
    "SELECT id FROM tax_filings WHERE form_type = 'w2_w3' AND year = $1",
    [year],
  );
  const id = rows[0]?.id ?? (await filingRow(env, year));
  const res = await markFiled(env, id);
  expect(res.statusCode, res.body).toBe(200);
  return id;
}

/** The EIN typed on Config → Company (the real route). */
async function putEin(ein: string): Promise<void> {
  const res = await env.t.app.inject({
    method: "PUT",
    url: "/api/admin/company",
    headers: env.admin,
    payload: { legalName: "Example Corp", ein },
  });
  expect(res.statusCode, res.body).toBe(200);
}

/** The filing's identity rows: [revision, status, ciphertext]. */
async function filedEins(filingId: number) {
  const { rows } = await env.t.pglite.query<Record<string, unknown>>(
    `SELECT revision, ein_status, ein_ciphertext FROM w2_filed_figures
      WHERE filing_id = $1 ORDER BY revision, employee_id`,
    [filingId],
  );
  return rows.map((r) => [r.revision, r.ein_status, r.ein_ciphertext]);
}

/** Every W-2 and W-3 PDF of a year for one employee shows `ein` and no CORRECTED mark. */
async function allShow(id: number, ein: string | null, year = 2026): Promise<void> {
  const want = showing(ein, { box15: year >= 2026 });
  for (const url of [packet(id, year), copyD(id, year), w3Url(year)]) {
    expect([url, await shownAt(env, url)]).toEqual([url, want]);
  }
}

describe("case 5: 2026 is filed, then the EIN changes", () => {
  it.each([
    ["typed on the company page", (ein: string) => putEin(ein), false],
    ["as changeEin leaves it", (ein: string) => changeEin(env, ein), true],
  ] as const)(
    "%s: no copy, mail or flag; a re-download, the reprint, Copy D and the W-3 print the EIN as filed",
    async (_n, change, recordsOriginal) => {
      const onl: Person = await online(env, "Olga Online", NY);
      const pap = await paper(env, "Pat Paper", NY);
      const nell = await noLogin(env, "Nell New", NY);
      await daily(env);
      await givePaper(env, pap.employeeId);
      const id = await file();
      await change(EIN_B);
      await daily(env);
      await daily(env);
      for (const p of [onl, pap]) {
        expect((await copies(env, p.employeeId)).length).toBe(1);
        expect((await mails(env, p.userId, "w2_changed")).length).toBe(0);
        const row = await w2Row(env, p.employeeId);
        expect([row.corrected, row.correctionToFurnish, row.blocked]).toEqual([
          false,
          false,
          false,
        ]);
      }
      expect(await shownAt(env, myW2(), onl.session)).toEqual(showing(EIN_A, D));
      await allShow(pap.employeeId, EIN_A);
      await allShow(nell, EIN_A); // her first copy, after the filing
      expect(await copies(env, nell)).toEqual([
        ["admin_print", false, einHash(nell, NY, null, { ids: ON_DEFAULT })],
      ]);
      expect((await filedDigests(env, id)).map((r) => r[1])).toEqual([
        undefined,
        undefined,
        undefined,
      ]);
      if (!recordsOriginal) return; // before PR 2 the company page keeps no original
      expect(await shownAt(env, myW2(1), onl.session)).toEqual(showing(EIN_A, D));
      expect(await shownAt(env, versionD(pap.employeeId, 1))).toEqual(showing(EIN_A, D));
    },
  );
});

describe("(e) one year filed, the next one open", () => {
  it("only 2026 is corrected; 2025 keeps the EIN as filed on its W-2s and its W-3", async () => {
    const pap = await paper(env, "Pat Paper", [...NY_2025, ...NY]);
    const id = pap.employeeId;
    await givePaper(env, id, 2025);
    await givePaper(env, id, 2026);
    await file(2025);
    await changeEin(env, EIN_B);
    await daily(env);
    await daily(env);
    expect([await owed(env, id, 2025), await owed(env, id, 2026)]).toEqual([false, true]);
    expect((await mails(env, pap.userId, "w2_changed")).length).toBe(1);
    await allShow(id, EIN_A, 2025);
    expect(await shownAt(env, versionD(id, 1, 2025))).toEqual(showing(EIN_A));
    expect(await shownAt(env, packet(id))).toEqual(showing(EIN_B, { ...D, corrected: true }));
    expect(await shownAt(env, w3Url())).toEqual(showing(EIN_B, D));
  });

  it("filed after a change, then changed again: the figures as filed name the second EIN, and it is the one printed", async () => {
    const id = await noLogin(env, "Fil Ed", NY);
    await givePaper(env, id);
    const b = await changeEin(env, EIN_B);
    await shownAt(env, packet(id));
    await givePaper(env, id);
    const filing = await file();
    expect(await filedDigests(env, filing)).toEqual([[1, sha256(b), true]]);
    expect(await filedEins(filing)).toEqual([[1, "recorded", b]]);
    await changeEin(env, EIN_C);
    await daily(env);
    expect(await owed(env, id)).toBe(false);
    // She once held a copy with the first EIN, so this one stays CORRECTED.
    expect(await shownAt(env, packet(id))).toEqual(showing(EIN_B, { ...D, corrected: true }));
    expect(await shownAt(env, w3Url())).toEqual(showing(EIN_B, D));
    expect(await shownAt(env, versionD(id, 1))).toEqual(showing(EIN_A, D));
    expect(await shownAt(env, versionD(id, 2))).toEqual(showing(EIN_B, D));
  });

  it.each([
    ["the original", false],
    ["a changed EIN", true],
  ])("filed with %s: a corrected worksheet keeps the EIN as filed", async (_n, second) => {
    const id = await noLogin(env, "Fil Ed", NY);
    const [extra] = await insertRuns(env, id, [run("2026-06", st("NY"), 2_500)]);
    if (second) await changeEin(env, EIN_B);
    const ct = (await companyEin(env)) as string;
    const digest = second ? sha256(ct) : undefined;
    const filing = await file();
    await changeEin(env, EIN_C);
    await voidRun(env, extra?.id as number);
    await recompute(env as never, filing);
    expect(await filedDigests(env, filing)).toEqual([
      [1, digest, true],
      [2, digest, true],
    ]);
    expect(await filedEins(filing)).toEqual([
      [1, "recorded", ct],
      [2, "recorded", ct],
    ]);
    for (const url of [copyD(id), w3Url()]) {
      expect([url, await shownAt(env, url)]).toEqual([url, showing(second ? EIN_B : EIN_A, D)]);
    }
    // PAY-303: the record has two W-2s for them, so the employee's copies aren't printed.
    expect((await pdf(env, packet(id))).statusCode, "the packet").toBe(409);
  });

  it("guard: a worksheet correction that changes no amount adds no revision only for the EIN", async () => {
    await noLogin(env, "Fil Ed", NY);
    const filing = await file();
    await changeEin(env, EIN_B);
    await recompute(env as never, filing);
    expect(await filedDigests(env, filing)).toEqual([[1, undefined, true]]);
  });

  it("filed without an EIN, New York left blank, then an EIN is added: the filed W-2 and W-3 stay blank", async () => {
    await setEin(env, null);
    const id = await noLogin(env, "Noah None", NY);
    await release(env, "NY");
    await givePaper(env, id);
    await file();
    const before = await w2Row(env, id);
    expect(before.stateLines).toMatchObject([{ state: "NY", stateIdSource: null }]);
    await changeEin(env, EIN_A); // leaves [missing, recorded]
    await daily(env);
    expect(await w2Row(env, id)).toEqual(before);
    await allShow(id, null);
    expect(await shownAt(env, versionD(id, 1))).toEqual(showing(null));
    expect((await copies(env, id)).map((c) => c[2])).toEqual([
      einHash(id, NY, null),
      einHash(id, NY, null),
    ]);
  });

  it("filed without an EIN and with no W-2 given: a first copy printed after one is added is blank too", async () => {
    await setEin(env, null);
    const id = await noLogin(env, "Noah None", NY);
    await release(env, "NY");
    await file();
    await changeEin(env, EIN_A); // no W-2 given: [missing, recorded] too
    await allShow(id, null);
    expect(await copies(env, id)).toEqual([["admin_print", false, einHash(id, NY, null)]]);
    // Product Lead ruling 1: the version's digest equals the year's, so it
    // prints the year's EIN (none), not the one added later.
    expect(await shownAt(env, versionD(id, 1))).toEqual(showing(null));
  });
});

describe("(b) a year filed by an earlier release", () => {
  it.each([
    ["no figures as filed", false],
    ["figures rebuilt from the worksheet, EIN not recorded", true],
  ])("2025, %s: prints the original EIN after a change; no flag", async (_n, rebuild) => {
    const pap = await paper(env, "Pat Paper", NY_2025);
    const id = pap.employeeId;
    await givePaper(env, id, 2025);
    if (rebuild) {
      const { rows } = await env.t.pglite.query("SELECT 1 FROM w2_filed_figures");
      expect(rows).toEqual([]);
      const legacy = await insertLegacyFiled(env as never, [legacyEmp(id)], 2025);
      expect(await backfillFiledW2Figures(env.deps)).toMatchObject({ frozen: 1 });
      expect(await filedEins(legacy.id)).toEqual([[1, "not_recorded", null]]);
    } else await filingRow(env, 2025, "filed");
    await allShow(id, EIN_A, 2025);
    await changeEin(env, EIN_B);
    const { reconcileW2Furnishings } = await import("../src/filings/w2-furnish.js");
    await reconcileW2Furnishings(env.deps, { today: "2027-01-07" });
    expect(await owed(env, id, 2025)).toBe(false);
    expect((await mails(env, pap.userId, "w2_changed")).length).toBe(0);
    await allShow(id, EIN_A, 2025);
    expect(await shownAt(env, versionD(id, 1, 2025))).toEqual(showing(EIN_A));
  });

  /** NY_2025 with its entries, for the pay-236 worksheet oracle. */
  function legacyEmp(id: number) {
    const [r] = NY_2025;
    if (!r) throw new Error("no run");
    // 5,123.47 x 6.2% = 317.655 -> 317.66; x 1.45% = 74.290 -> 74.29.
    const entries = {
      gross_pay: 512_347,
      federal_withholding: 61_129,
      social_security: 31_766,
      medicare: 7_429,
    };
    const emp = { id, runs: [{ ...r, entries }] };
    expect(expWorksheet([emp], 2025)).toMatchObject({
      box4SsTax: "317.66",
      box6MedicareTax: "74.29",
    });
    return emp as unknown as Parameters<typeof insertLegacyFiled>[1][number];
  }

  it("the original could not be read and the filing kept no EIN: the W-2s are on hold, the list still answers", async () => {
    // Product Lead ruling 2.
    const id = await noLogin(env, "Fil Ed", [...NY_2025, ...NY]);
    await filingRow(env, 2025, "filed");
    const ct = await changeEin(env, EIN_B);
    await onlyUnknownBefore(ct);
    const row = await w2Row(env, id, 2025);
    expect([row.blocked, row.issues]).toEqual([
      true,
      [{ code: "ein_unreadable", severity: "block" }],
    ]);
    for (const url of [packet(id, 2025), copyD(id, 2025), w3Url(2025)]) {
      const res = await pdf(env, url);
      expect([url, res.statusCode, res.json()]).toEqual([
        url,
        409,
        { error: "w2_not_ready", issues: ["ein_unreadable"] },
      ]);
    }
    expect((await held(env, id))[0]).toBe(false); // 2026 prints the EIN on file
  });

  it.each(["NY", "IL"])(
    "2026 filed with a %s line on the default, no recorded EIN, unknown original: the line stays on the default, the W-2 is on hold for the EIN only",
    async (state) => {
      const id = await noLogin(env, "Fil Ed", [run("2026-03", st(state))]);
      await givePaper(env, id);
      const before = await w2Row(env, id);
      await filingRow(env, 2026, "filed");
      await onlyUnknownBefore(await changeEin(env, EIN_B));
      const row = await w2Row(env, id); // throws unless the list answers 200
      expect(row.stateLines).toMatchObject([{ state, stateIdSource: "ein_default" }]);
      expect(row.stateLines).toEqual(before.stateLines);
      const [blocked, issues] = await held(env, id);
      expect(blocked).toBe(true);
      expect(issues.filter((i) => i.startsWith("block"))).toEqual(["block ein_unreadable -"]);
      expect(issues.join()).not.toContain("missing_state_id");
      expect([row.corrected, row.correctionToFurnish]).toEqual([false, false]);
      for (const url of [packet(id), copyD(id), w3Url()]) {
        const res = await pdf(env, url);
        expect([url, res.statusCode, res.json()]).toEqual([
          url,
          409,
          { error: "w2_not_ready", issues: ["ein_unreadable"] },
        ]);
      }
      await daily(env);
      expect((await copies(env, id)).length).toBe(1);
    },
  );

  /** [unknown, recorded ct] with `ct` on file. */
  async function onlyUnknownBefore(ct: string): Promise<void> {
    await resetEins(env);
    await storeEinRows(env, [
      { status: "unknown", ct: null },
      { status: "recorded", ct },
    ]);
    await storeCompanyEin(env, ct);
  }
});

describe("the EIN on file can't be read any more", () => {
  it("the filed year still prints the EIN as filed; the open year is on hold", async () => {
    const id = await noLogin(env, "Fil Ed", [...NY_2025, ...NY]);
    await file(2025);
    await corruptEin(env);
    await allShow(id, EIN_A, 2025);
    expect((await w2Row(env, id, 2025)).blocked).toBe(false);
    expect((await held(env, id))[1]).toContain("block ein_unreadable -");
    expect((await pdf(env, packet(id))).statusCode).toBe(409);
  });
});

it("filed with a number left blank: the given W-2 that stays in force prints its number and its EIN after a change", async () => {
  const runs = [caRun(), run("2026-05", st("NY"))];
  await typeNumber(env);
  const ids: Ids = { ...ON_DEFAULT, CA: { source: "entered", ct: await ciphertext(env) } };
  const onl = await online(env, "Holly Holder", runs);
  await daily(env);
  await removeNumber(env);
  await release(env);
  const filing = await file();
  await changeEin(env, EIN_B);
  await daily(env);
  const id = onl.employeeId;
  expect(await copies(env, id)).toEqual([
    ["portal_notice", false, einHash(id, runs, null, { ids })],
  ]);
  const res = await pdf(env, myW2(), onl.session);
  expect(res.statusCode).toBe(200);
  const [page] = await pageStrings(res.rawPayload);
  expect(page).toEqual(expect.arrayContaining([EIN_A, "CA", CA_ID, "NY", digits(EIN_A)]));
  expect(await shownAt(env, copyD(id))).toEqual(showing(EIN_A, D));
  expect(await filedDigests(env, filing)).toEqual([[1, undefined, true]]);
});
