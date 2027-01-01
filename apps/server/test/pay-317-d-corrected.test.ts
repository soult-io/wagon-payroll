/**
 * PAY-317 M1, tests 26 to 31 — the CORRECTED mark on the copy as filed. 2026
 * General Instructions for Forms W-2 and W-3, p. 28: marked when the employee
 * got another version before the filing; a version from after it is a matter
 * for Form W-2c, so nothing is printed. Rulings F1 to F3 and F8: a business
 * name or address counts only when it was called wrong by the filing date; a
 * name or SSN that changed between the download and the filing counts, also
 * when it changed back.
 * Independent test author, fail-first; contract, amounts and days in
 * pay-317-harness.ts. The implementer may not edit this file. Synthetic data
 * only.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { caRun, pdf, release, removeNumber, typeNumber } from "./pay-222-p2-pr2-harness.js";
import { expFrozen, expHash, insertFrozen, insertRawFurnishing } from "./pay-223-harness.js";
import { myW2 } from "./pay-299-harness.js";
import { file, setClock } from "./pay-299b-harness.js";
import { mailFails, mailWorks } from "./pay-295-harness.js";
import { BOX, type Label, type Reasons, save } from "./pay-304e-harness.js";
import {
  addRuns,
  download,
  fileIt,
  give,
  goTo,
  iso,
  JUNE,
  MARCH,
  type Person,
  theList,
} from "./pay-316-harness.js";
import {
  ann,
  approved,
  askOf,
  AUGUST,
  boot317,
  canPrint,
  cannot,
  copiesOf,
  details,
  type Env317,
  filedThen,
  given,
  handed,
  look,
  type Look,
  markGiven,
  NAME_NEW,
  offered,
  openLink,
  packetLook,
  pastGuard,
  PLACES,
  printed,
  recorded,
  refuses,
  refusesBoth,
  reset317,
  said,
  SSN_NEW,
  typeSsn,
} from "./pay-317-harness.js";
import type { FxRun } from "./w2-state-oracle.js";

let env: Env317;
beforeAll(async () => {
  env = await boot317();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset317(env));

const F2: Look = { runs: [MARCH, JUNE] };

/** Details, list, print and PDF agree on the mark. */
async function prints(p: Person, corrected: boolean, l: Look, ask = askOf()): Promise<number> {
  expect(said(await details(env, p))).toEqual([200, expect.objectContaining({ corrected, ask })]);
  expect(await offered(env, p)).toEqual(
    canPrint(p, { corrected, ask, ...(corrected ? { olderCopy: true as const } : {}) }),
  );
  const printId = await printed(env, p, { corrected, ask });
  expect(await look(await openLink(env, p, printId))).toEqual(packetLook(p, { ...l, corrected }));
  return printId;
}
/** A copy with the figures of `runs`, put in the database as given at `at`. */
async function insertCopy(p: Person, method: string, runs: FxRun[], at: string): Promise<void> {
  const key = {
    employeeId: p.employeeId,
    taxYear: 2026,
    hash: expHash(p.employeeId, runs, 2026),
  };
  const figures = expFrozen(runs, 2026);
  await insertFrozen(env as never, { ...key, version: 2, figures, box15: null });
  await insertRawFurnishing(env as never, { ...key, method, at });
}
/** She has 5,123.47 by `get`; filed with 6,123.47 for the 12th, recorded on the 15th; 8,123.47 now. */
async function gotMarchThenFiled(get: (p: Person) => Promise<unknown>): Promise<Person> {
  const p = await ann(env);
  await get(p);
  await goTo(env, 14);
  await addRuns(env, p, [JUNE]);
  await goTo(env, 15);
  await file(env, iso(12));
  await goTo(env, 16);
  await addRuns(env, p, [AUGUST]);
  return p;
}
const downloadAt = async (p: Person, instant: string) => {
  await setClock(env, instant);
  expect((await download(env, p)).statusCode).toBe(200);
};

describe("D. a download with other figures", () => {
  it.each([
    ["on the 11th", "2027-01-11T11:00:00Z"],
    ["on the filing date, the 12th", "2027-01-12T11:00:00Z"],
    ["on the 12th at 23:30 in Madrid", "2027-01-12T22:30:00Z"],
  ])("26. %s: CORRECTED", async (_n, at) => {
    const p = await gotMarchThenFiled((x) => downloadAt(x, at));
    await prints(p, true, F2);
  });

  it.each([
    ["on the 13th, after the filing date", "2027-01-13T11:00:00Z"],
    ["on the 13th at 00:30 in Madrid, still the 12th in UTC", "2027-01-12T23:30:00Z"],
  ])("26. %s: refused, although the filing was recorded later", async (_n, at) => {
    const p = await gotMarchThenFiled((x) => insertCopy(x, "employee_download", [MARCH], at));
    await refusesBoth(env, p, { error: "w2_changed_after_filing" });
    expect(await offered(env, p)).toEqual(cannot(p, "w2_changed_after_filing"));
  });

  it("26. one before and one after the filing date: refused", async () => {
    const p = await gotMarchThenFiled(async (x) => {
      await downloadAt(x, "2027-01-11T11:00:00Z");
      await insertCopy(x, "employee_download", [AUGUST], "2027-01-13T11:00:00Z");
    });
    await refusesBoth(env, p, { error: "w2_changed_after_filing" });
  });

  it.each([
    ["an opened print", (p: Person) => give(env, p, "admin_print")],
    [
      "a copy of which only the year is known",
      (p: Person) => insertCopy(p, "backfill", [MARCH], "2027-01-08T11:00:00Z"),
    ],
  ])("27. only %s with other figures: no mark", async (_n, get) => {
    await prints(await gotMarchThenFiled(get), false, F2);
  });
});

describe("D. the download had the filed figures", () => {
  /** Downloaded on the 8th, then `change` on `day`, filed on the 12th, another amount on the 14th. */
  async function changedOn(day: number, change: (p: Person) => Promise<unknown>): Promise<Person> {
    const p = await ann(env);
    await give(env, p, "employee_download");
    if (day <= 12) {
      await goTo(env, day);
      await change(p);
    }
    await fileIt(env);
    if (day > 12) {
      await goTo(env, day);
      await change(p);
    }
    await goTo(env, 14);
    await addRuns(env, p, [JUNE]);
    await goTo(env, 15);
    return p;
  }
  const rename = (p: Person) => approved(env, p, "legal_name", NAME_NEW);
  const CHANGES = [
    ["the name", rename, { name: NAME_NEW }],
    ["the SSN, by a request", (p) => approved(env, p, "tax_id", SSN_NEW), { ssn: SSN_NEW }],
    ["the SSN, typed by the owner", (p) => typeSsn(env, p, SSN_NEW), { ssn: SSN_NEW }],
  ] as [string, (p: Person) => Promise<void>, Look][];

  describe("28. [O2] a name or SSN changed", () => {
    it.each(CHANGES)("[O2] %s on the 10th: CORRECTED", async (_n, change, l) => {
      const p = await changedOn(10, change);
      expect(said(await details(env, p))).toEqual([
        200,
        expect.objectContaining({ corrected: true }),
      ]);
      const printId = await printed(env, p, { corrected: true });
      expect(await look(await openLink(env, p, printId))).toEqual(
        packetLook(p, { ...l, corrected: true }),
      );
    });

    it("[O2] on the filing day, before the filing: CORRECTED", async () => {
      await printed(env, await changedOn(12, rename), { corrected: true });
    });

    it("[O2] the SSN changed on the 9th and back on the 10th: CORRECTED", async () => {
      const p = await changedOn(10, async (x) => {
        await goTo(env, 9);
        await typeSsn(env, x, SSN_NEW);
        await goTo(env, 10);
        await typeSsn(env, x, "900-00-0017");
      });
      await prints(p, true, {});
    });

    it.each(CHANGES)("[O2] %s after the filing day: no mark", async (_n, change) => {
      const p = await changedOn(13, change);
      const printId = await printed(env, p);
      expect(await look(await openLink(env, p, printId))).toEqual(packetLook(p));
    });

    it("[O2] changed before the download: no mark", async () => {
      const p = await ann(env);
      await goTo(env, 7);
      await rename(p);
      await give(env, p, "employee_download");
      await filedThen(env, p);
      await printed(env, p);
    });

    it("[O2] changed after the filing day and downloaded after that: refused", async () => {
      const p = await ann(env);
      await fileIt(env);
      await goTo(env, 13);
      await rename(p);
      await give(env, p, "employee_download", 14);
      await addRuns(env, p, [JUNE]);
      await goTo(env, 15);
      await refusesBoth(env, p, { error: "w2_changed_after_filing" });
    });
  });

  it("28. nothing changed: no mark", async () => {
    await prints(await changedOn(10, async () => undefined), false, {});
  });

  it.each([
    ["the address was called wrong", "B", { address: "wrong" }, true],
    ["the name was called wrong", "N", { name: "wrong" }, true],
    ["the business moved", "B", { address: "changed" }, false],
    ["the business has a new name", "N", { name: "changed" }, false],
  ] as [string, Label, Reasons, boolean][])(
    "29. only the employer differs: %s (CORRECTED: %4$s)",
    async (_n, to, reasons, corrected) => {
      const p = await changedOn(9, () => save(env, to, reasons));
      await prints(p, corrected, { box: BOX[to] });
    },
  );

  it("29. [O1] nobody recorded why the business name changed after the download: no mark", async () => {
    const p = await changedOn(9, () => save(env, "N"));
    await prints(p, false, { box: BOX.N });
  });

  /** As changedOn, for a W-2 with a California line and number. */
  async function numberChanged(change: (p: Person) => Promise<unknown>): Promise<Person> {
    const p = await ann(env, [caRun()]);
    await typeNumber(env);
    await give(env, p, "employee_download");
    await goTo(env, 9);
    await change(p);
    await filedThen(env, p);
    return p;
  }

  it("29. only a state number that the filing doesn't have: no mark", async () => {
    const p = await numberChanged(async (x) => {
      await removeNumber(env);
      // The release would post her W-2 at once.
      await mailFails(env, x.userId, "w2_available");
      await release(env);
      await mailWorks(env);
    });
    const ask = askOf({ lines: true, blank: ["CA"] });
    await prints(p, false, { runs: [caRun()], numbers: {} }, ask);
  });

  it("29. only a state number that the filing has: CORRECTED", async () => {
    const p = await numberChanged(() => typeNumber(env, "11223344"));
    const l = { runs: [caRun()], numbers: { CA: "11223344" } };
    await prints(p, true, l, askOf({ lines: true }));
  });
});

describe("D. a download that can't be read", () => {
  const NOT_READY = { error: "w2_not_ready", issues: ["given_copy_unreadable"] };
  const LOST = "DELETE FROM w2_furnished_figures";
  const DAMAGED =
    "UPDATE w2_furnished_figures SET figures = jsonb_set(figures, '{box1Cents}', '1')";

  it.each([
    ["was never stored", LOST],
    ["no longer fits its hash", DAMAGED],
  ])("30. another W-2 whose figures %s: refused, and the list says so", async (_n, sql) => {
    const p = await gotMarchThenFiled((x) => give(env, x, "employee_download"));
    await pastGuard(env, "w2_furnished_figures", sql);
    await refusesBoth(env, p, NOT_READY);
    expect(await offered(env, p)).toMatchObject({ canPrint: false, reason: "w2_not_ready" });
  });

  it("30. its hash is the filed one, so it was the same: printed without a mark and recorded", async () => {
    const p = await ann(env);
    await give(env, p, "employee_download");
    await filedThen(env, p);
    await pastGuard(env, "w2_furnished_figures", LOST);
    await given(env, p, await printed(env, p), "2027-01-15");
    expect(await look(await PLACES["the own download"](env, p))).toEqual(packetLook(p));
  });

  it("30. the same, but the stored figures are damaged: the mark is refused and nothing stays", async () => {
    const p = await ann(env);
    await give(env, p, "employee_download");
    await filedThen(env, p);
    await pastGuard(env, "w2_furnished_figures", DAMAGED);
    const printId = await printed(env, p);
    await refuses(env, () => markGiven(env, p, printId, "2027-01-15"), 409, {
      error: "w2_filed_unreadable",
    });
  });
});

describe("D. every place agrees on the mark", () => {
  const versions = async (p: Person) =>
    (await theList(env)).w2s.find((r) => r.employeeId === p.employeeId)?.versions;

  /** Her own list of versions. */
  async function myKinds(p: Person): Promise<unknown[]> {
    const res = await env.t.app.inject({ method: "GET", url: "/api/my/w2", headers: p.session });
    expect(res.statusCode, res.body).toBe(200);
    type Version = { version: number; kind: string; postedOn: string };
    const { w2s } = res.json() as { w2s: { year: number; versions: Version[] }[] };
    const mine = w2s.find((w) => w.year === 2026)?.versions ?? [];
    return mine.map((v) => [v.version, v.kind, v.postedOn]);
  }

  it("31. CORRECTED: print, record, own download, reprint and version", async () => {
    const p = await gotMarchThenFiled((x) => give(env, x, "employee_download"));
    const printId = await prints(p, true, F2);
    await given(env, p, printId, "2027-01-16", true);
    expect((await copiesOf(env, p)).map((r) => [r.method, r.corrected])).toEqual([
      ["employee_download", false],
      ["paper_handed", true],
    ]);
    expect(await recorded(env, p)).toEqual(handed(p, "2027-01-16", { corrected: true }));
    for (const [place, open] of Object.entries(PLACES)) {
      expect(await look(await open(env, p)), place).toEqual(
        packetLook(p, { ...F2, corrected: true }),
      );
    }
    expect(await versions(p)).toEqual([
      expect.objectContaining({ version: 1, kind: "original", via: "online", current: false }),
      expect.objectContaining({ version: 2, kind: "corrected", via: "paper", current: true }),
    ]);
  });

  /** She downloaded the filed figures on the 8th; her SSN changed on the 10th. */
  async function otherSsn(): Promise<Person> {
    const p = await ann(env);
    await give(env, p, "employee_download");
    await goTo(env, 10);
    await typeSsn(env, p, SSN_NEW);
    await filedThen(env, p);
    return p;
  }

  it("61. the download had the same figures and another SSN: its version is marked as the paper copy is", async () => {
    const p = await otherSsn();
    await given(env, p, await printed(env, p, { corrected: true }), "2027-01-15", true);
    expect(await versions(p)).toEqual([
      expect.objectContaining({
        version: 1,
        kind: "corrected",
        postedOn: "2027-01-08",
        via: "online",
        current: true,
      }),
    ]);
    expect(await myKinds(p)).toEqual([[1, "corrected", "2027-01-08"]]);
    const want = packetLook(p, { ssn: SSN_NEW, corrected: true });
    expect(await look(await pdf(env, myW2(1), p.session)), "her version 1").toEqual(want);
    expect(await look(await PLACES["the own download"](env, p))).toEqual(want);
  });

  it("guard: 61. without the paper copy her version 1 is the original, without a mark", async () => {
    const p = await otherSsn();
    expect(await versions(p)).toEqual([
      expect.objectContaining({ version: 1, kind: "original", via: "online" }),
    ]);
    expect(await myKinds(p)).toEqual([[1, "original", "2027-01-08"]]);
    expect((await look(await pdf(env, myW2(1), p.session))).marked).toEqual([]);
  });
});
