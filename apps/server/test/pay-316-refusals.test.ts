/**
 * PAY-316 PR 1 — rules D, E and F: in a filed year no W-2 that differs from
 * the filing goes out by a late consent, an own download, a print packet or
 * "Mark given on paper". A refused try leaves every table as it was.
 * payroll-calc-auditor, fail-first on fc4c1ef1; rules, amounts and days in
 * pay-316-harness.ts. The implementer may not edit this file. Synthetic data
 * only. "guard:" = green before the change too.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { appSettings } from "@payroll/db";
import { eq } from "drizzle-orm";
import { backfillW2Furnishings } from "../src/filings/w2-furnish.js";
import { type Env222, run } from "./pay-222-harness.js";
import { copyD, pdf } from "./pay-222-p2-pr2-harness.js";
import {
  expFrozen,
  expHash,
  furnRows,
  insertFrozen,
  insertRawFurnishing,
  markedPages,
} from "./pay-223-harness.js";
import { EIN_A, EIN_B, shown } from "./pay-299-harness.js";
import { beforeTransaction, filedEin, savedByOldImage, typo } from "./pay-299b-harness.js";
import { clearMail, got, legalNotice, notifiedYear } from "./pay-295-harness.js";
import { allRows } from "./pay-304g-harness.js";
import {
  addRuns,
  amounts,
  answer,
  AS_FILED,
  boot316,
  build,
  CASES,
  dailyRun,
  damageFiledRow,
  download,
  electronic,
  fileEinNotRecorded,
  fileIt,
  type Give,
  give,
  goTo,
  JUNE,
  MARCH,
  mark,
  mine,
  named,
  notSent,
  onPaper,
  type Person,
  print,
  type Reason,
  reset316,
  TODAY,
  twoRuns,
  voidPay,
  withdraw,
} from "./pay-316-harness.js";
import { consentViaApi } from "./w2-consent-fixture.js";
import { type FxRun, st } from "./w2-state-oracle.js";

let env: Env222;
beforeAll(async () => {
  env = await boot316();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset316(env));

const WITH_W2 = CASES.filter((c) => !c.noW2Now);
const table = (cases = WITH_W2) => cases.map((c) => [c.name, c] as const);
const run2025 = (month: string): FxRun =>
  run(`2025-${month}`, st("TX", "none"), 0, month === "03" ? {} : { grossCents: 100_000 });

type Res = Awaited<ReturnType<typeof print>>;
/** Refused with this answer, and no row of any table changes. */
async function refused(fn: () => Promise<Res>, error: string, status = 409): Promise<void> {
  const before = await allRows(env);
  const res = await fn();
  expect([res.statusCode, res.statusCode === 200 ? "PDF" : res.json()]).toEqual([
    status,
    { error },
  ]);
  expect(await allRows(env)).toEqual(before);
}
const rows = async (p: Person, year = 2026) => (await got(env, p, year)).rows;

// ------------------------------------------------------------------ D

async function agrees(p: Person): Promise<void> {
  const res = await consentViaApi(env.t, p.session);
  expect([res.statusCode, res.json()]).toEqual([200, expect.objectContaining({ consented: true })]);
  const { rows: stored } = await env.t.pglite.query<{ w: unknown }>(
    "SELECT withdrawn_at AS w FROM w2_delivery_consents WHERE employee_id = $1",
    [p.employeeId],
  );
  expect(stored).toEqual([{ w: null }]);
}

describe("D. a paper employee agrees after the year was notified and filed", () => {
  const LATE: [string, Reason, readonly FxRun[], (p: Person) => Promise<unknown>][] = [
    [
      "not in the filing",
      "not_in_filing",
      [],
      async (p) => {
        await fileIt(env);
        await addRuns(env, p, [MARCH]);
      },
    ],
    [
      "the EIN as filed is not recorded",
      "ein_not_recorded",
      [MARCH],
      () => fileEinNotRecorded(env),
    ],
    [
      "another amount",
      "differs",
      [MARCH],
      async (p) => {
        await fileIt(env);
        await addRuns(env, p, [JUNE]);
      },
    ],
    [
      "the row in the filing fails its hash",
      "differs",
      [MARCH],
      async (p) => {
        await fileIt(env);
        await damageFiledRow(env, p);
      },
    ],
  ];
  it.each(LATE)(
    "%s: the consent is stored, nothing is posted or mailed, and then they are named",
    async (_n, reason, runs, make) => {
      const pat = await onPaper(env, "Pat Paper", runs);
      await electronic(env, "Bob Matches");
      await notifiedYear(env);
      await make(pat);
      await goTo(env, 14);
      await clearMail(env);
      await agrees(pat);
      expect(await got(env, pat)).toEqual({ mails: [], rows: [] });
      const mineOf = (l: Awaited<ReturnType<typeof notSent>>) =>
        l === "missing" ? l : l.filter((n) => n.employeeId === pat.employeeId);
      expect(mineOf(await notSent(env))).toEqual([named(pat, reason)]);
      await twoRuns(env);
      expect(await got(env, pat)).toEqual({ mails: [], rows: [] });
    },
  );

  it.each(["paper_handed", "admin_print"] as Give[])(
    "%s before the filing, then the amount changes: nothing is posted or mailed",
    async (how) => {
      const pat = await onPaper(env, "Pat Paper");
      await notifiedYear(env);
      await give(env, pat, how);
      await fileIt(env);
      await goTo(env, 14);
      await addRuns(env, pat, [JUNE]);
      await clearMail(env);
      await agrees(pat);
      expect(await got(env, pat)).toEqual({ mails: [], rows: [how] });
      expect(await notSent(env)).toEqual(how === "admin_print" ? [named(pat, "differs")] : []);
    },
  );

  describe("ruling 84: the copy shows the EIN corrected after the filing date", () => {
    /** On the 9th the EIN is corrected and `how` gives that copy; filed as of the 8th. */
    async function hasNewEin(how: Give): Promise<Person> {
      const pat = await (how === "employee_download" ? electronic : onPaper)(env, "Pat Paper");
      await notifiedYear(env);
      await goTo(env, 9);
      await typo(env, EIN_B);
      await give(env, pat, how, 9);
      if (how === "employee_download") await withdraw(env, pat);
      await fileIt(env, 8);
      await goTo(env, 14);
      await clearMail(env);
      return pat;
    }

    it.each(["paper_handed", "employee_download"] as Give[])(
      "guard: %s, otherwise as filed: that copy is posted with one notice",
      async (how) => {
        const pat = await hasNewEin(how);
        await agrees(pat);
        expect(await got(env, pat)).toEqual({
          mails: [legalNotice()],
          rows: [how, "portal_notice"],
        });
        const [was, posted] = await furnRows(env as never, pat.employeeId, 2026);
        expect(posted?.boxes_hash).toBe(was?.boxes_hash);
      },
    );

    it("guard: it was posted before the filing was recorded, then withdrawn and agreed again: nothing new", async () => {
      const ann = await electronic(env, "Ann Online");
      await goTo(env, 9);
      await typo(env, EIN_B);
      await give(env, ann, "portal_notice", 9);
      await withdraw(env, ann);
      await fileIt(env, 8);
      await goTo(env, 14);
      await clearMail(env);
      await agrees(ann);
      expect(await got(env, ann)).toEqual({ mails: [], rows: ["portal_notice"] });
    });

    it("only printed: nothing is posted, and then they are named", async () => {
      const pat = await hasNewEin("admin_print");
      await agrees(pat);
      expect(await got(env, pat)).toEqual({ mails: [], rows: ["admin_print"] });
      expect(await notSent(env)).toEqual([named(pat, "differs")]);
    });

    it("handed over, but an amount changed too: nothing is posted", async () => {
      const pat = await hasNewEin("paper_handed");
      await addRuns(env, pat, [JUNE]);
      await agrees(pat);
      expect(await got(env, pat)).toEqual({ mails: [], rows: ["paper_handed"] });
    });
  });

  it.each([
    ["handed over with the EIN of before", "paper_handed", 8],
    ["handed over with the new EIN", "paper_handed", 9],
    ["downloaded with the new EIN", "employee_download", 9],
  ] as [string, Give, number][])(
    "V7: %s, and the EIN as filed is not recorded: nothing is posted or mailed",
    async (_n, how, on) => {
      const pat = await (how === "employee_download" ? electronic : onPaper)(env, "Pat Paper");
      await notifiedYear(env);
      if (on === 8) await give(env, pat, how, 8);
      await goTo(env, 9);
      await savedByOldImage(env, EIN_B);
      if (on === 9) await give(env, pat, how, 9);
      if (how === "employee_download") await withdraw(env, pat);
      const id = await fileIt(env, 8);
      expect((await filedEin(env, id)).map((r) => r.status)).toEqual(["not_recorded"]);
      await goTo(env, 14);
      await clearMail(env);
      await agrees(pat);
      expect(await got(env, pat)).toEqual({ mails: [], rows: [how] });
      const isNamed = how === "employee_download";
      expect(await notSent(env)).toEqual(isNamed ? [named(pat, "ein_not_recorded")] : []);
      await twoRuns(env);
      expect(await got(env, pat)).toEqual({ mails: [], rows: [how] });
    },
  );

  it.each([
    ["a year that is not filed, and the amount changed", false],
    ["a filed year in which the W-2 matches", true],
  ])("guard: %s: posted with one notice", async (_n, filed) => {
    const pat = await onPaper(env, "Pat Paper");
    await notifiedYear(env);
    if (filed) await fileIt(env);
    else await addRuns(env, pat, [JUNE]);
    await goTo(env, 14);
    await clearMail(env);
    await agrees(pat);
    expect(await got(env, pat)).toEqual({ mails: [legalNotice()], rows: ["portal_notice"] });
  });

  it("guard: 2025, filed, and the amount changed: nothing, as before", async () => {
    const pat = await onPaper(env, "Pat Paper", [run2025("03")]);
    await notifiedYear(env, [2025]);
    await fileIt(env, 12, 2025);
    await addRuns(env, pat, [run2025("06")]);
    await goTo(env, 14);
    await clearMail(env);
    await agrees(pat);
    expect(await got(env, pat, 2025)).toEqual({ mails: [], rows: [] });
  });
});

// ------------------------------------------------------------------ E

const NOT_READY = { ready: false, downloadable: false, formCount: null };
const READY = { ready: true, downloadable: true, formCount: 1 };

describe("E. the first own download", () => {
  it.each(table())("%s: not ready on her list, refused, nothing recorded", async (_n, c) => {
    const { ann } = await build(env, c);
    expect(await mine(env, ann)).toEqual(NOT_READY);
    await refused(() => download(env, ann), "w2_not_ready");
    expect(await rows(ann)).toEqual(c.rows);
  });

  it.each(["admin_print", "backfill"])(
    "only %s with the amount as filed, then it changes: refused too",
    async (how) => {
      const ann = await electronic(env, "Ann Online");
      if (how === "admin_print") await give(env, ann, how);
      else {
        await notifiedYear(env);
        await env.t.db.delete(appSettings).where(eq(appSettings.key, "w2_furnishings_backfilled"));
        await backfillW2Furnishings(env.deps);
      }
      expect(await rows(ann)).toEqual([how]);
      await fileIt(env);
      await goTo(env, 14);
      await addRuns(env, ann, [JUNE]);
      expect(await mine(env, ann)).toEqual(NOT_READY);
      await refused(() => download(env, ann), "w2_not_ready");
    },
  );

  it("guard: the W-2 matches the filing: ready and downloaded", async () => {
    const ann = await electronic(env, "Ann Online");
    await fileIt(env);
    await goTo(env, 14);
    expect(await mine(env, ann)).toEqual(READY);
    expect(await amounts(await download(env, ann))).toEqual([AS_FILED]);
    expect(await rows(ann)).toEqual(["employee_download"]);
  });

  it.each([
    ["2026, not filed", 2026, false],
    ["2025, filed", 2025, true],
  ])("guard: %s, and the amount changed: the W-2 of now", async (_n, year, filed) => {
    const ann = await electronic(env, "Ann Online", [year === 2025 ? run2025("03") : MARCH]);
    if (filed) await fileIt(env, 12, year);
    await goTo(env, 14);
    await addRuns(env, ann, [year === 2025 ? run2025("06") : JUNE]);
    expect(await mine(env, ann, year)).toEqual(READY);
    expect(await amounts(await download(env, ann, year))).toEqual([TODAY]);
    expect(await rows(ann, year)).toEqual(["employee_download"]);
  });
});

describe("E. an employee who holds a copy gets that version, not today's figures", () => {
  /** The hash of every copy on record. */
  const hashes = async (p: Person) =>
    new Set((await furnRows(env as never, p.employeeId, 2026)).map((r) => r.boxes_hash));

  it.each(["portal_notice", "employee_download", "paper_handed"] as Give[])(
    "%s before the filing, then the amount changes",
    async (how) => {
      const ann = await electronic(env, "Ann Online");
      await give(env, ann, how);
      await fileIt(env);
      await goTo(env, 14);
      await addRuns(env, ann, [JUNE]);
      expect(await mine(env, ann)).toEqual(READY);
      const before = await allRows(env);
      const res = await download(env, ann);
      expect(await allRows(env), "V10: no row").toEqual(before);
      expect(await amounts(res)).toEqual([AS_FILED]);
      expect((await shown(res.rawPayload)).corrected).toBe(false);
      expect(await hashes(ann)).toEqual(new Set([expHash(ann.employeeId, [MARCH], 2026)]));
    },
  );

  it("(b) downloaded on v1.43.2 after the filing with another amount; then the amount changes again", async () => {
    const ann = await electronic(env, "Ann Online");
    await fileIt(env);
    await goTo(env, 13);
    await addRuns(env, ann, [JUNE]);
    const held = [MARCH, JUNE];
    const hash = expHash(ann.employeeId, held, 2026);
    const key = { employeeId: ann.employeeId, taxYear: 2026, hash };
    const figures = expFrozen(held, 2026);
    await insertFrozen(env as never, { ...key, version: 2, figures, box15: null });
    const method = "employee_download";
    await insertRawFurnishing(env as never, { ...key, method, at: "2027-01-13T11:00:00Z" });
    await goTo(env, 14);
    await addRuns(env, ann, [run("2026-08", st("TX", "none"), 0, { grossCents: 200_000 })]);
    expect(await mine(env, ann)).toEqual(READY);
    const before = await allRows(env);
    expect(await amounts(await download(env, ann))).toEqual([TODAY]);
    expect(await allRows(env), "V10: no row").toEqual(before);
    expect(await hashes(ann)).toEqual(new Set([hash]));
  });

  const AUGUST = run("2026-08", st("TX", "none"), 0, { grossCents: 200_000 });
  it("V5: posted as CORRECTED before the filing, then the amount changes: that copy, CORRECTED", async () => {
    const ann = await electronic(env, "Ann Online");
    await give(env, ann, "portal_notice");
    await addRuns(env, ann, [JUNE]);
    await dailyRun(env, 9);
    expect(await rows(ann)).toEqual(["portal_notice", "portal_notice"]);
    await fileIt(env);
    await goTo(env, 14);
    await addRuns(env, ann, [AUGUST]);
    const res = await download(env, ann);
    expect(await amounts(res)).toEqual([TODAY]);
    expect((await shown(res.rawPayload)).corrected).toBe(true);
  });

  it("V5: first posted unmarked, then another one, then posted again as CORRECTED: the mark of the last time", async () => {
    const ann = await electronic(env, "Ann Online");
    await give(env, ann, "portal_notice");
    await addRuns(env, ann, [JUNE]);
    await dailyRun(env, 9);
    await voidPay(env, ann, JUNE);
    await dailyRun(env, 10);
    const given = (await furnRows(env as never, ann.employeeId, 2026)).map((r) => r.corrected);
    expect(given).toEqual([false, true, true]);
    await fileIt(env);
    await goTo(env, 14);
    await addRuns(env, ann, [AUGUST]);
    const res = await download(env, ann);
    expect(await amounts(res)).toEqual([AS_FILED]);
    expect((await shown(res.rawPayload)).corrected).toBe(true);
  });

  it("guard: she was posted the copy with the EIN corrected after the filing date: she keeps it", async () => {
    const ann = await electronic(env, "Ann Online");
    await goTo(env, 9);
    await typo(env, EIN_B);
    await give(env, ann, "portal_notice", 9);
    await fileIt(env, 8);
    await goTo(env, 14);
    expect(await mine(env, ann)).toEqual(READY);
    const res = await download(env, ann);
    expect((await shown(res.rawPayload)).ein).toEqual([EIN_B]);
  });
});

describe("V4: a former employee keeps the checks of PAY-217", () => {
  async function leaves(p: Person): Promise<void> {
    await env.t.pglite.query(
      "UPDATE employees SET status = 'terminated', termination_date = '2027-01-13' WHERE id = $1",
      [p.employeeId],
    );
  }

  // PAY-317: what went online stays there through the access period (26 CFR 31.6051-1(j)(6)).
  it.each(["portal_notice", "employee_download"] as const)(
    "%s before the filing, then the amount changes: that copy, without a mark, nothing recorded",
    async (how) => {
      const ann = await electronic(env, "Ann Online");
      await give(env, ann, how);
      await fileIt(env);
      await goTo(env, 14);
      await addRuns(env, ann, [JUNE]);
      await leaves(ann);
      const before = await allRows(env);
      const res = await download(env, ann);
      expect(answer(res)).toEqual([200, "PDF"]);
      expect(await amounts(res)).toEqual([AS_FILED]);
      expect(await markedPages(res.rawPayload)).toEqual([]);
      expect(await allRows(env)).toEqual(before);
    },
  );

  // Without any W-2 online there is no window, so the sign-in guard answers first (guards.ts).
  it.each([
    ["paper_handed", 403, "account_disabled"],
    ["admin_print", 403, "account_disabled"],
  ] as [Give, number, string][])(
    "guard: %s before the filing, then the amount changes: %i %s, nothing recorded",
    async (how, status, error) => {
      const ann = await electronic(env, "Ann Online");
      await give(env, ann, how);
      await fileIt(env);
      await goTo(env, 14);
      await addRuns(env, ann, [JUNE]);
      await leaves(ann);
      await refused(() => download(env, ann), error, status);
    },
  );

  it("guard: posted, and it matches the filing: downloaded; after October 15, 2027 refused", async () => {
    const ann = await electronic(env, "Ann Online");
    await give(env, ann, "portal_notice");
    await fileIt(env);
    await leaves(ann);
    await goTo(env, "2027-10-15");
    expect(await amounts(await download(env, ann))).toEqual([AS_FILED]);
    await goTo(env, "2027-10-16");
    await refused(() => download(env, ann), "account_disabled", 403);
  });
});

// ------------------------------------------------------------------ F

describe("V8: all her runs were voided, so there is no W-2 now", () => {
  it.each(table(CASES.filter((c) => c.noW2Now)))(
    "%s: print and mark answer not_found, the download w2_not_ready; nothing recorded",
    async (_n, c) => {
      const { ann } = await build(env, c);
      const before = await allRows(env);
      expect(answer(await print(env, ann))).toEqual([404, "not_found"]);
      expect(answer(await mark(env, ann))).toEqual([404, "not_found"]);
      expect(answer(await download(env, ann))).toEqual([409, "w2_not_ready"]);
      expect(await allRows(env)).toEqual(before);
      expect(await mine(env, ann)).toBeUndefined();
    },
  );
});

describe("F. Mark given on paper and the print packet, for a not-sent employee", () => {
  it.each(table())("Mark given on paper; %s: refused, nothing recorded", async (_n, c) => {
    const { ann } = await build(env, c);
    await refused(() => mark(env, ann), "w2_not_as_filed");
  });

  it.each(table(WITH_W2.filter((c) => c.reason !== "not_in_filing")))(
    "print packet; %s: refused, nothing recorded",
    async (_n, c) => {
      const { ann } = await build(env, c);
      await refused(() => print(env, ann), "w2_not_as_filed");
    },
  );

  it.each(table(WITH_W2.filter((c) => c.reason === "not_in_filing")))(
    "print packet; %s: allowed and recorded, and she is still named",
    async (_n, c) => {
      const { ann } = await build(env, c);
      expect(await amounts(await print(env, ann))).toEqual([AS_FILED]);
      expect(await rows(ann)).toEqual(["admin_print"]);
      expect(await notSent(env)).toEqual(expect.arrayContaining([named(ann, "not_in_filing")]));
    },
  );

  it.each(table())("guard: Copy D; %s: as before", async (_n, c) => {
    const { ann } = await build(env, c);
    expect((await pdf(env, copyD(ann.employeeId))).statusCode).toBe(200);
  });

  it.each([
    ["Mark given on paper", mark],
    ["print packet", print],
  ])("%s: the amount changes just before the employee is locked: refused", async (_n, act) => {
    const ann = await electronic(env, "Ann Online");
    await fileIt(env);
    await goTo(env, 14);
    const { result } = await beforeTransaction(
      env,
      0,
      () => addRuns(env, ann, [JUNE]),
      () => act(env, ann),
    );
    expect(answer(result as Res)).toEqual([409, "w2_not_as_filed"]);
    expect(await rows(ann)).toEqual([]);
  });
});

// PAY-317: today's figures go to nobody while they differ from the filing (its rulings L8 and F6).
describe("F. PAY-317: nor for anybody else whose W-2 differs", () => {
  it("a paper employee", async () => {
    const pat = await onPaper(env, "Pat Paper");
    await fileIt(env);
    await addRuns(env, pat, [JUNE]);
    for (const act of [print, mark]) await refused(() => act(env, pat), "w2_not_as_filed");
    expect(await rows(pat)).toEqual([]);
  });

  it("an electronic employee who was given a W-2 before the amount changed", async () => {
    const ann = await electronic(env, "Ann Online");
    await give(env, ann, "portal_notice");
    await fileIt(env);
    await goTo(env, 14);
    await addRuns(env, ann, [JUNE]);
    for (const act of [print, mark]) await refused(() => act(env, ann), "w2_not_as_filed");
    expect(await rows(ann)).toEqual(["portal_notice"]);
  });
});

describe("F. everyone else, as before", () => {
  /** Both work, with the amount of now. */
  async function bothWork(p: Person, year = 2026): Promise<void> {
    expect(await amounts(await print(env, p, year))).toEqual([TODAY]);
    expect((await mark(env, p, year)).statusCode).toBe(200);
    expect(await rows(p, year)).toEqual(["admin_print", "paper_handed"]);
  }

  it("guard: a paper employee who is not in the filing", async () => {
    const pat = await onPaper(env, "Pat Paper", []);
    await electronic(env, "Bob Matches");
    await fileIt(env);
    await addRuns(env, pat, [MARCH, JUNE]);
    await bothWork(pat);
  });

  it("guard: a paper employee, the EIN as filed is not recorded", async () => {
    const pat = await onPaper(env, "Pat Paper", [MARCH, JUNE]);
    await fileEinNotRecorded(env);
    await bothWork(pat);
  });

  it("guard: an electronic employee whose W-2 matches the filing", async () => {
    const ann = await electronic(env, "Ann Online", [MARCH, JUNE]);
    await fileIt(env);
    await goTo(env, 14);
    await bothWork(ann);
    expect((await shown((await print(env, ann)).rawPayload)).ein).toEqual([EIN_A]);
  });

  it.each([
    ["2026, not filed", 2026, false],
    ["2025, filed", 2025, true],
  ])("guard: %s, and the amount changed", async (_n, year, filed) => {
    const ann = await electronic(env, "Ann Online", [year === 2025 ? run2025("03") : MARCH]);
    if (filed) await fileIt(env, 12, year);
    await goTo(env, 14);
    await addRuns(env, ann, [year === 2025 ? run2025("06") : JUNE]);
    await bothWork(ann, year);
  });
});
