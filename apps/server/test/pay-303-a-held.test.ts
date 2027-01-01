/**
 * PAY-303, part A — "Recompute worksheet" stored other details for an employee
 * of a filed year who has a W-2: they keep that copy, no new one is printed,
 * marked, posted or offered for download, and the owner is sent to support. The
 * same when the business name was called wrong before the filing.
 * Independent test author; rule, amounts and days in pay-303-a-harness.ts. The
 * implementer may not edit this file. Synthetic data only. "guard:" = holds
 * without the rule too.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { furnishCorrectionIfNeeded } from "../src/filings/w2-furnish.js";
import { recompute } from "./pay-236-harness.js";
import { clearMail, notifiedYear } from "./pay-295-harness.js";
import { givePaper } from "./pay-299-harness.js";
import { filingId } from "./pay-299b-harness.js";
import { BOX, save } from "./pay-304e-harness.js";
import {
  addRuns,
  download,
  dailyRun,
  electronic,
  fileEinNotRecorded,
  fileIt,
  type Give,
  give,
  goTo,
  JUNE,
  MARCH,
  named,
  notSent,
  type Person,
  theList,
  twoRuns,
  voidPay,
} from "./pay-316-harness.js";
import {
  ann,
  AUGUST,
  boot317,
  copyDLook,
  type Env317,
  leaves,
  look,
  methodsOf,
  nothing,
  offered,
  packetLook,
  pat,
  refusesBoth,
  request,
  reset317,
  versionCopyD,
} from "./pay-317-harness.js";
import {
  bothRefuse,
  bothWork,
  differing,
  has,
  type How,
  HOWS,
  insertGiven,
  lists,
  rowOf,
  thenFiled,
} from "./pay-317-i-harness.js";
import { docs, seen } from "./pay-317-page-driver.js";
import { cells, FILING_PAGE, tags } from "./pay-316-pr2-fixtures.js";
import { openPages, type Page, type Pages } from "./pay-316-pr2-page.js";
import { T206 } from "./pay-303-a-copy.js";
import type { FxRun } from "./w2-state-oracle.js";
import {
  agrees,
  agreesAgain,
  BOTH,
  givesHerNothing,
  NEXT,
  type Next,
  noFirstW2,
  onRecord,
  record,
  storedWithJune,
} from "./pay-303-a-harness.js";

let env: Env317;
beforeAll(async () => {
  env = await boot317();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset317(env));

const [LATEST, FIRST, FIRST_AGAIN, OTHER] = NEXT as [Next, Next, Next, Next];
const BOUNCED = HOWS[2];
const NOT_OWED = { filedMismatch: "differs", corrected: false, correctionToFurnish: false };

/** Two daily runs, a late issue and, unless she left, a consent given again. */
async function sendsNothing(p: Person, how?: How): Promise<void> {
  await givesHerNothing(env, p, () => twoRuns(env));
  await givesHerNothing(env, p, () =>
    env.t.db.transaction((tx) =>
      furnishCorrectionIfNeeded(tx as never, env.t.config, p.employeeId, 2026, "2027-01-22"),
    ),
  );
  if (how === BOUNCED) return;
  await givesHerNothing(env, p, () => agreesAgain(env, p));
  await givesHerNothing(env, p, () => twoRuns(env));
}

describe.each(HOWS)("PAY-303 A. she has the W-2 of the first record, %s", (how) => {
  const changed = async (next: Next): Promise<Person> => {
    const p = await has(env, how);
    const id = await storedWithJune(env, p);
    await next.make(env, p, id);
    return p;
  };
  /** Listed for support, and nothing is called corrected or owed. */
  async function forSupport(p: Person, bounced = how === BOUNCED): Promise<void> {
    expect(await differing(env, p)).toMatchObject({ recordChanged: true, bounced });
    expect(await rowOf(env, p)).toMatchObject(NOT_OWED);
    expect(await offered(env, p)).toBeUndefined();
    expect(await notSent(env)).toEqual([]);
    expect((await theList(env)).recomputeSafe).toBe(false);
  }

  it.each([LATEST, OTHER].map((next) => [next.name, next] as const))(
    "%s: no print and no mark, and support",
    async (_n, next) => {
      const p = await changed(next);
      await bothRefuse(env, p);
      await refusesBoth(env, p, { error: "w2_already_given" }, undefined, 2);
      await forSupport(p);
    },
  );

  it.each([FIRST, FIRST_AGAIN].map((next) => [next.name, next] as const))(
    "%s: still support, and the copy she has can be printed again",
    async (_n, next) => {
      const p = await changed(next);
      await forSupport(p);
      await bothWork(env, p, {});
      // Paper settles the email that failed, not the record.
      await forSupport(p, false);
    },
  );

  it(`${how === BOUNCED ? "guard: " : ""}nothing is sent at any step`, async () => {
    const p = await has(env, how);
    await notifiedYear(env);
    const id = await storedWithJune(env, p);
    await sendsNothing(p, how);
    await FIRST_AGAIN.make(env, p, id);
    await sendsNothing(p, how);
  });

  if (how === "on paper") {
    it("her W-2 never went online, so no download at any step", async () => {
      const p = await has(env, how);
      const id = await storedWithJune(env, p);
      const none = async () =>
        expect((await nothing(env, () => download(env, p))).statusCode).toBe(409);
      await none();
      await voidPay(env, p, JUNE);
      await none();
      await recompute(env as never, id);
      expect(await onRecord(env, id, p)).toEqual([512_347, 612_347, 512_347]);
      await none();
    });
  }

  if (how === "online") {
    it("her download is the copy she has at every step", async () => {
      const p = await has(env, how);
      const id = await storedWithJune(env, p);
      const before = await record(env, p);
      expect(await look(await download(env, p))).toEqual(packetLook(p));
      await voidPay(env, p, JUNE);
      expect(await look(await download(env, p))).toEqual(packetLook(p));
      await recompute(env as never, id);
      expect(await onRecord(env, id, p)).toEqual([512_347, 612_347, 512_347]);
      expect(await look(await download(env, p))).toEqual(packetLook(p));
      expect(await look(await versionCopyD(env, p))).toEqual(copyDLook(p));
      expect((await record(env, p)).copies.filter((m) => m === "portal_notice")).toEqual(
        before.copies.filter((m) => m === "portal_notice"),
      );
    });
  }

  it("the EIN as filed is not recorded: the changed record is the reason", async () => {
    const p = await has(env, how);
    await storedWithJune(env, p, fileEinNotRecorded);
    await bothRefuse(env, p);
    await forSupport(p);
  });
});

describe("PAY-303 A. more about a W-2 she has", () => {
  it("online, and she left: not printed or marked; the download and the version are the copy she has", async () => {
    const p = await has(env, "online");
    await storedWithJune(env, p);
    await leaves(env, p);
    const former = (await lists(env)).formerEmployeeAccess;
    expect(former.map((e) => [e.employeeId, e.canMarkPaper])).toEqual([[p.employeeId, false]]);
    await bothRefuse(env, p);
    expect(await look(await nothing(env, () => download(env, p)))).toEqual(packetLook(p));
    expect(await look(await versionCopyD(env, p))).toEqual(copyDLook(p));
  });

  it("only downloaded: named for support, the download stays that copy, nothing is sent", async () => {
    const p = await ann(env);
    await notifiedYear(env);
    await give(env, p, "employee_download");
    await storedWithJune(env, p);
    await bothRefuse(env, p);
    expect(await notSent(env)).toEqual([named(p, "differs")]);
    expect(await differing(env, p)).toBeUndefined();
    expect(await look(await download(env, p))).toEqual(packetLook(p));
    expect(new Set(await methodsOf(env, p))).toEqual(new Set(["employee_download"]));
    await sendsNothing(p);
  });

  it.each(HOWS)(
    "%s, a corrected W-2 was due before the recompute: no longer, and nothing goes out",
    async (how) => {
      // She has 5,123.47; filed are 6,123.47, then 8,123.47.
      const p = await has(env, how);
      await goTo(env, 10);
      await addRuns(env, p, [JUNE]);
      const id = await thenFiled(env, p, []);
      expect(await rowOf(env, p)).toMatchObject({ corrected: true, correctionToFurnish: true });
      await addRuns(env, p, [AUGUST]);
      await recompute(env as never, id);
      expect(await onRecord(env, id, p)).toEqual([612_347, 812_347]);
      await bothRefuse(env, p);
      expect(await rowOf(env, p)).toMatchObject(NOT_OWED);
      expect(await differing(env, p)).toMatchObject({ recordChanged: true });
      await sendsNothing(p, how);
    },
  );

  it("on paper, also a CORRECTED copy of the second record: support, and that copy can be printed again", async () => {
    const p = await has(env, "on paper");
    await storedWithJune(env, p);
    const o = { runs: BOTH, method: "paper_handed", on: "2027-01-15", corrected: true } as const;
    await insertGiven(env, p, o);
    expect(await differing(env, p)).toMatchObject({ recordChanged: true });
    expect(await rowOf(env, p)).toMatchObject(NOT_OWED);
    await bothWork(env, p, { runs: BOTH, corrected: true });
    await sendsNothing(p);
  });
});

describe.each(HOWS)("PAY-303 A. the business name on her W-2 was called wrong, %s", (how) => {
  const BLOCKED = {
    corrected: true,
    correctionToFurnish: true,
    employerCorrectionOwed: true,
    employerCorrectionBlocked: true,
  };
  /** A W-2 with the wrong name on the 8th; the right one is filed on the 12th. */
  async function wrongName(): Promise<Person> {
    const p = await has(env, how);
    await goTo(env, 9);
    await save(env, "N", { name: "wrong" });
    return p;
  }

  it("an amount changed and was stored: blocked, no print, no mark, nothing sent", async () => {
    const p = await wrongName();
    const id = await storedWithJune(env, p);
    expect(await rowOf(env, p)).toMatchObject(BLOCKED);
    await bothRefuse(env, p, "w2_not_ready");
    await sendsNothing(p, how);
    await FIRST_AGAIN.make(env, p, id);
    expect(await rowOf(env, p)).toMatchObject(BLOCKED);
    await bothRefuse(env, p, "w2_not_ready");
    await sendsNothing(p, how);
  });

  it("guard: only a colleague's record changed: the corrected W-2 as filed, once", async () => {
    const bob = await electronic(env, "Bob Changes");
    const p = await wrongName();
    const id = await thenFiled(env, p, []);
    await addRuns(env, bob, [JUNE]);
    await recompute(env as never, id);
    expect(await onRecord(env, id, p)).toEqual([512_347, 512_347]);
    expect(await onRecord(env, id, bob)).toEqual([512_347, 612_347]);
    expect(await rowOf(env, p)).toMatchObject({ corrected: true, employerCorrectionOwed: true });
    if (how === "on paper") {
      await bothWork(env, p, { box: BOX.N, corrected: true });
      return;
    }
    await clearMail(env);
    await twoRuns(env);
    const { copies, mails } = await record(env, p);
    expect({ copies, mails }).toEqual({
      copies: ["portal_notice", "portal_notice"],
      mails: ["w2_changed"],
    });
    expect(await look(await versionCopyD(env, p, 2))).toEqual(copyDLook(p, { box: BOX.N }));
  });
});

describe("PAY-303 A. she is only in the first record, and has its CORRECTED W-2", () => {
  let pages: Pages;
  beforeAll(async () => {
    pages = await openPages();
  });
  afterAll(async () => pages.close());

  /** Her pay is voided, revision 2 stored with Bob alone, then she is paid `again`; the 15th. */
  async function onlyFirst(p: Person, again: readonly FxRun[]): Promise<void> {
    await electronic(env, "Bob Matches");
    const id = await fileIt(env);
    await goTo(env, 14);
    await voidPay(env, p);
    await recompute(env as never, id);
    const box1 = again === BOTH ? 612_347 : 512_347;
    expect(await onRecord(env, id, p)).toEqual([box1, null]);
    await addRuns(env, p, again);
    await goTo(env, 15);
  }
  const page = async (): Promise<Page> =>
    pages.show(FILING_PAGE, {
      params: { id: String(await filingId(env)) },
      fetch: async (path, { method, body }) => {
        const res = await request(env, method as "GET", path, {
          ...(body === undefined ? {} : { body: JSON.parse(body) }),
        });
        return { status: res.statusCode, body: res.json() as unknown };
      },
    });

  type Make = typeof ann;
  const byPost = () => dailyRun(env, 10);
  const byHand = async (p: Person) => void (await givePaper(env, p.employeeId));
  /** How she got 5,123.47 on the 8th, and the CORRECTED 6,123.47 on the 10th, both before the filing. */
  const WAYS: [string, Make, Give, (p: Person) => Promise<unknown>][] = [
    ["on paper", pat, "paper_handed", byHand],
    ["online", ann, "portal_notice", byPost],
    ["online, the corrected one on paper", ann, "portal_notice", byHand],
  ];
  it.each(WAYS)(
    "%s: support, no corrected W-2 in the list or on the page, and her copy can be printed again",
    async (_n, make, first, second) => {
      const p = await make(env);
      await give(env, p, first);
      await goTo(env, 10);
      await addRuns(env, p, [JUNE]);
      await second(p);
      expect(await methodsOf(env, p)).toHaveLength(2);
      await onlyFirst(p, BOTH);

      expect(await differing(env, p)).toMatchObject({ recordChanged: true });
      expect(await rowOf(env, p)).toMatchObject(NOT_OWED);
      const shown = await page();
      const { Employee, Checks, Delivery } = cells(shown, p.name);
      expect(seen(Employee)).toContain(p.name);
      for (const cell of [Employee, Checks, Delivery])
        expect(tags(cell).map(([label]) => label)).not.toContain("Corrected");
      expect(seen(shown.root)).not.toContain("Corrected copy needed");
      expect(seen(shown.root)).not.toContain("corrected paper W-2");
      expect(seen(docs(shown, p.name))).toContain(T206(p.name));

      await bothWork(env, p, { runs: BOTH, corrected: true });
      expect(await rowOf(env, p)).toMatchObject(NOT_OWED);
      if (make === ann) return sendsNothing(p);
      // On paper she agrees for the first time.
      await givesHerNothing(env, p, () => twoRuns(env));
      await givesHerNothing(env, p, () => agrees(env, p));
      await givesHerNothing(env, p, () => twoRuns(env));
    },
  );

  it.each([
    ["on paper", "on paper"],
    ["online", "online"],
  ] as [string, How][])(
    "guard: %s, the business name on it was called wrong: blocked, as before",
    async (_n, how) => {
      const p = await has(env, how);
      await goTo(env, 9);
      await save(env, "N", { name: "wrong" });
      await onlyFirst(p, [MARCH]);
      expect(await rowOf(env, p)).toMatchObject({
        corrected: true,
        correctionToFurnish: true,
        employerCorrectionOwed: true,
        employerCorrectionBlocked: true,
      });
      await bothRefuse(env, p, "w2_not_ready");
    },
  );
});

it("PAY-303 A. a colleague who has no W-2 is refused one, next to somebody who keeps hers", async () => {
  const p = await has(env, "on paper", [MARCH]);
  const bob = await ann(env, [MARCH], "Bob Changes");
  const id = await thenFiled(env, p, []);
  await addRuns(env, bob, [JUNE]);
  await recompute(env as never, id);
  await noFirstW2(env, bob, { isElectronic: true });
  expect(await differing(env, p)).toBeUndefined();
  await bothWork(env, p, {});
});
