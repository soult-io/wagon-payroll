/**
 * PAY-317 M1, tests 62 to 76 and 82 — "Print packet" and "Mark given on paper"
 * of a filed year for somebody who already has a W-2 (contract 10.3, ruling
 * F6). Allowed: the copy they hold again, the filed figures, a corrected copy
 * for a business name or address called wrong in time, and a W-2 that the
 * filing doesn't have. Anything else is a matter for Form W-2c (2026 General
 * Instructions for Forms W-2 and W-3, p. 28) and is refused.
 * Independent test author, fail-first; helpers in pay-317-i-harness.ts,
 * amounts and days in pay-317-harness.ts. The implementer may not edit this
 * file. Synthetic data only. "guard:" = green before the change too.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CA_ID, run, TX } from "./pay-222-harness.js";
import { caRun, copyD, pdf, release, removeNumber, typeNumber } from "./pay-222-p2-pr2-harness.js";
import { recompute } from "./pay-236-harness.js";
import { EIN_B, givePaper, shown } from "./pay-299-harness.js";
import { beforeTransaction, typo } from "./pay-299b-harness.js";
import { clearMail, got, notifiedYear } from "./pay-295-harness.js";
import { BOX, save } from "./pay-304e-harness.js";
import {
  addRuns,
  amounts,
  AS_FILED,
  damageFiledRow,
  download,
  electronic,
  fileEinNotRecorded,
  fileIt,
  give,
  goTo,
  JUNE,
  loseFiledRows,
  MARCH,
  mark,
  type Person,
  print,
  TODAY,
  twoRuns,
  voidPay,
} from "./pay-316-harness.js";
import {
  ann,
  AUGUST,
  boot317,
  type Env317,
  errorOf,
  methodsOf,
  pat,
  reset317,
  w2Mails,
} from "./pay-317-harness.js";
import {
  bothRefuse,
  bothWork,
  differing,
  entry,
  has,
  HOWS,
  insertGiven,
  lists,
  listsSay,
  receives,
  rowOf,
  thenFiled,
} from "./pay-317-i-harness.js";
import { consentViaApi } from "./w2-consent-fixture.js";
import { st } from "./w2-state-oracle.js";

let env: Env317;
beforeAll(async () => {
  env = await boot317();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset317(env));

const BOTH = [MARCH, JUNE];
const SETTLED = { corrected: false, correctionToFurnish: false };
const OWED = { corrected: true, correctionToFurnish: true };

describe.each(HOWS)("I. she has a W-2, %s", (how) => {
  it("62. another amount since the filing: refused, and nothing is called corrected or owed", async () => {
    const p = await has(env, how);
    await thenFiled(env, p);
    await bothRefuse(env, p);
    expect(await rowOf(env, p)).toMatchObject({ ...SETTLED, filedMismatch: "differs" });
    expect((await pdf(env, copyD(p.employeeId))).statusCode, "Copy D").toBe(200);
  });

  it("63. the filed amount is back: printed without a mark", async () => {
    const p = await has(env, how);
    await thenFiled(env, p);
    await voidPay(env, p, JUNE);
    await bothWork(env, p, {});
  });

  it('64. "Recompute worksheet" stored the new amount: refused, and listed for support (PAY-303)', async () => {
    const p = await has(env, how);
    const id = await thenFiled(env, p);
    await recompute(env as never, id);
    await bothRefuse(env, p);
    expect(await differing(env, p)).toMatchObject({ recordChanged: true });
  });

  /** She has 5,123.47; the filing has 6,123.47. */
  async function changedBefore(later: Parameters<typeof thenFiled>[2]): Promise<Person> {
    const p = await has(env, how);
    await goTo(env, 10);
    await addRuns(env, p, [JUNE]);
    await thenFiled(env, p, later);
    return p;
  }
  it("65. the amount changed before the filing: the corrected copy with the filed amount", async () => {
    const p = await changedBefore([]);
    expect(await rowOf(env, p)).toMatchObject(OWED);
    expect(await differing(env, p)).toBeUndefined();
    await bothWork(env, p, { runs: BOTH, corrected: true });
  });

  it("65. and changed again after it: refused", async () => {
    const p = await changedBefore([AUGUST]);
    await bothRefuse(env, p);
    expect(await rowOf(env, p)).toMatchObject(SETTLED);
    if (how !== HOWS[2]) expect(await differing(env, p)).toEqual(entry(p, "different_before"));
  });

  it("66. her copy has the EIN that was corrected after the filing date: that copy again", async () => {
    const p = await ann(env);
    await goTo(env, 9);
    await typo(env, EIN_B);
    await receives(env, p, how, 9);
    await thenFiled(env, p, [], (e) => fileIt(e, 8));
    if (how !== HOWS[2]) {
      expect(await differing(env, p)).toEqual(entry(p, "unknown", { canReprint: true }));
    }
    await bothWork(env, p, { ein: EIN_B });
  });

  it("66. a copy with that EIN was only printed: refused", async () => {
    const p = await has(env, how);
    await goTo(env, 9);
    await typo(env, EIN_B);
    expect((await shown((await print(env, p)).rawPayload)).ein).toEqual([EIN_B]);
    await thenFiled(env, p, [], (e) => fileIt(e, 8));
    for (const act of [print, mark]) {
      expect(errorOf(await act(env, p))).toEqual([409, "w2_not_as_filed"]);
    }
    expect(await methodsOf(env, p)).toHaveLength(2);
  });

  it("67. the business name was called wrong before the filing: the corrected copy", async () => {
    const p = await has(env, how);
    await goTo(env, 9);
    await save(env, "N", { name: "wrong" });
    await thenFiled(env, p, []);
    expect(await rowOf(env, p)).toMatchObject({ ...OWED, employerCorrectionOwed: true });
    await bothWork(env, p, { box: BOX.N, corrected: true });
  });

  it("67. and another amount since: not ready, with the flags of before", async () => {
    const p = await has(env, how);
    await goTo(env, 9);
    await save(env, "N", { name: "wrong" });
    await thenFiled(env, p);
    expect(await rowOf(env, p)).toMatchObject({ ...OWED, employerCorrectionBlocked: true });
    await bothRefuse(env, p, "w2_not_ready");
  });

  it("69. nobody knows the filed EIN, and the filed amounts are those of now: as before", async () => {
    const p = await has(env, how);
    await addRuns(env, p, [JUNE]);
    await thenFiled(env, p, [], fileEinNotRecorded);
    expect(await rowOf(env, p)).toMatchObject({ correctionToFurnish: true });
    expect((await print(env, p)).statusCode).toBe(200);
    expect((await mark(env, p)).statusCode).toBe(200);
  });

  it("69. nobody knows the filed EIN, and the amounts changed since: refused", async () => {
    const p = await has(env, how);
    await addRuns(env, p, [JUNE]);
    await thenFiled(env, p, [AUGUST], fileEinNotRecorded);
    expect(await rowOf(env, p)).toMatchObject({ correctionToFurnish: true });
    await bothRefuse(env, p);
  });

  it("70. she isn't in the filing: as before", async () => {
    await electronic(env, "Bob Matches");
    const p = await has(env, how);
    await goTo(env, 10);
    await voidPay(env, p);
    await thenFiled(env, p, [JUNE, AUGUST]);
    await bothWork(env, p, { runs: [JUNE, AUGUST], corrected: true });
  });

  it.each([
    ["her figures as filed are damaged", (p: Person) => damageFiledRow(env, p)],
    ["the filing has no figures", () => loseFiledRows(env)],
  ])("71. %s: only the copy she has", async (_n, spoil) => {
    const p = await has(env, how);
    await thenFiled(env, p);
    await spoil(p);
    await bothRefuse(env, p);
    await voidPay(env, p, JUNE);
    await bothWork(env, p, {});
  });

  it("73. today's figures were printed for her and never marked: the mark is refused", async () => {
    const p = await has(env, how);
    await thenFiled(env, p);
    const o = { runs: BOTH, method: "admin_print", on: "2027-01-14", corrected: true } as const;
    await insertGiven(env, p, o);
    for (const act of [mark, print]) {
      expect(errorOf(await act(env, p))).toEqual([409, "w2_not_as_filed"]);
    }
    expect(await methodsOf(env, p)).toHaveLength(2);
  });

  it.each([
    ["print", print],
    ["mark", mark],
  ])("74. the amount changes just before the %s locks her: refused, no row", async (_n, act) => {
    const p = await has(env, how);
    await thenFiled(env, p, []);
    const { result } = await beforeTransaction(
      env,
      0,
      () => addRuns(env, p, [JUNE]),
      () => act(env, p),
    );
    expect(errorOf(result as never)).toEqual([409, "w2_not_as_filed"]);
    expect(await methodsOf(env, p)).toHaveLength(1);
  });

  it("75. the year isn't filed: today's figures, CORRECTED, as before", async () => {
    const p = await has(env, how);
    await goTo(env, 10);
    await addRuns(env, p, [JUNE]);
    expect((await lists(env)).givenDiffers).toEqual([]);
    await bothWork(env, p, { runs: BOTH, corrected: true });
  });
});

describe("I. more about a W-2 she has", () => {
  it("82. the third way is on both lists, which say what the routes do", async () => {
    const [, , how] = HOWS as [string, string, (typeof HOWS)[number]];
    const p = await has(env, how);
    await thenFiled(env, p);
    expect(await listsSay(env, p)).toEqual({ canPrint: false, canMarkPaper: false });
    await voidPay(env, p, JUNE);
    expect(await listsSay(env, p)).toEqual({ canPrint: true, canMarkPaper: true });
  });

  it("67. the business address was called wrong before the filing: the corrected copy", async () => {
    const p = await has(env, "on paper");
    await goTo(env, 9);
    await save(env, "B", { address: "wrong" });
    await thenFiled(env, p, []);
    await bothWork(env, p, { box: BOX.B, corrected: true });
  });

  it("68. her copy has a state number that the filing has blank: that copy again", async () => {
    const p = await pat(env, [caRun()]);
    await typeNumber(env);
    await give(env, p, "paper_handed");
    await goTo(env, 9);
    await removeNumber(env);
    await release(env);
    await thenFiled(env, p, []);
    expect(await differing(env, p)).toBeUndefined();
    await bothWork(env, p, { runs: [caRun()], numbers: { CA: CA_ID } });
  });

  it("68. two states, and one of them has another amount: refused", async () => {
    const NC_RUN = run("2026-04", st("NC"), 4_500, { grossCents: 200_000 });
    const p = await pat(env, [caRun(), NC_RUN]);
    await typeNumber(env);
    await typeNumber(env, "123456789", "NC");
    await give(env, p, "paper_handed");
    // Another 10.00 of North Carolina tax; no wages.
    const more = { ...run("2026-05", st("NC"), 1_000, { grossCents: 0 }), fitCents: 0 };
    await thenFiled(env, p, [more]);
    await bothRefuse(env, p);
  });

  /** 6,123.47 is on record as given after the filing. */
  async function gotLater(): Promise<Person> {
    const p = await ann(env);
    await thenFiled(env, p);
    await insertGiven(env, p, { runs: BOTH, method: "paper_handed", on: "2027-01-14" });
    return p;
  }
  it("72. she was given today's figures after the filing: that copy again", async () => {
    const p = await gotLater();
    expect(await differing(env, p)).toEqual(entry(p, "unknown", { changedAfter: true }));
    await bothWork(env, p, { runs: BOTH });
  });

  it("72. and the amount changed again: refused", async () => {
    const p = await gotLater();
    await addRuns(env, p, [AUGUST]);
    expect(await differing(env, p)).toEqual(entry(p, "unknown", { changedAfter: true }));
    await bothRefuse(env, p);
  });

  it("75. 2025, filed: today's figures, CORRECTED, as before", async () => {
    const p = await ann(env, [run("2025-03", TX, 0)]);
    await goTo(env, 8);
    await givePaper(env, p.employeeId, 2025);
    await fileIt(env, 12, 2025);
    await goTo(env, 14);
    await addRuns(env, p, [run("2025-06", TX, 0, { grossCents: 100_000 })]);
    expect((await lists(env, 2025)).givenDiffers).toEqual([]);
    const res = await print(env, p, 2025);
    expect(await amounts(res)).toEqual([TODAY]);
    expect((await shown(res.rawPayload)).corrected).toBe(true);
    const marked = await mark(env, p, 2025);
    expect(marked.json()).toEqual({ furnished: "paper", corrected: true });
  });

  it("guard: 76. two daily runs and a new consent: no email, no row; her download is the copy she has", async () => {
    const p = await pat(env);
    await notifiedYear(env);
    await give(env, p, "paper_handed");
    await thenFiled(env, p);
    await clearMail(env);
    await twoRuns(env);
    expect(await got(env, p)).toEqual({ mails: [], rows: ["paper_handed"] });
    const res = await consentViaApi(env.t, p.session);
    expect(res.statusCode, res.body).toBe(200);
    expect(await w2Mails(env, p)).toEqual([]);
    expect(await methodsOf(env, p)).toEqual(["paper_handed"]);
    expect(await amounts(await download(env, p))).toEqual([AS_FILED]);
  });
});
