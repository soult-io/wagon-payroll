/**
 * PAY-317 M2 — the W-2 online of somebody who left, or withdrew her consent
 * after a posting, in a filed year whose W-2 of now isn't the filed one: the
 * newest copy that went online, posted or downloaded, with the mark it has,
 * byte for byte, and nothing is recorded. An error found after the filing is
 * corrected with a Form W-2c (2026 General Instructions for Forms W-2 and W-3,
 * p. 28, https://www.irs.gov/pub/irs-pdf/iw2w3.pdf), and what went online stays
 * there (26 CFR 31.6051-1(j)(6)). Her list says the same as the download.
 * Independent test author; amounts and days in pay-317-harness.ts. The
 * implementer may not edit this file. Synthetic data only. "guard:" = holds
 * without the rule too.
 *
 * By hand, box 1: MARCH 5,123.47, MARCH + JUNE 6,123.47, MARCH + AUGUST
 * 7,123.47, all three 8,123.47. Every filing here has one record.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { run } from "./pay-222-harness.js";
import { pdf } from "./pay-222-p2-pr2-harness.js";
import {
  expFrozen,
  expHash,
  insertFrozen,
  insertRawFurnishing,
  markedPages,
} from "./pay-223-harness.js";
import { givePaper, myW2 } from "./pay-299-harness.js";
import { setClock } from "./pay-299b-harness.js";
import { BOTH, givesHerNothing, onRecord } from "./pay-303-a-harness.js";
import {
  addRuns,
  amounts,
  answer,
  AS_FILED,
  dailyRun,
  download,
  electronic,
  fileIt,
  give,
  goTo,
  JUNE,
  type Person,
  voidPay,
  withdraw,
} from "./pay-316-harness.js";
import {
  ann,
  AUGUST,
  boot317,
  copiesOf,
  type Env317,
  leaves,
  look,
  type Look,
  nothing,
  packetLook,
  reset317,
} from "./pay-317-harness.js";
import { downloadsOn } from "./pay-317-o-harness.js";
import { type FxRun, st } from "./w2-state-oracle.js";

let env: Env317;
beforeAll(async () => {
  env = await boot317();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset317(env));

// ------------------------------------------------------------------ who, and what she sees

type Act = (p: Person) => Promise<unknown>;
const LEFT = "she left";
const WITHDREW = "she withdrew";
const BY: Record<string, Act> = {
  [LEFT]: (p) => leaves(env, p, "2027-01-15"),
  [WITHDREW]: (p) => withdraw(env, p),
  "she withdrew and left": async (p) => {
    await withdraw(env, p);
    await leaves(env, p, "2027-01-15");
  },
};
const ENDS = Object.entries(BY);
/** ENDS with the title of a guard for those who withdrew and work there. */
const MARKED_ENDS = ENDS.map(
  ([who, end]) => [who === WITHDREW ? "guard: " : "", who, end] as const,
);

interface MyYear {
  year: number;
  ready: boolean;
  corrected: boolean;
  downloadable: boolean;
  versions: { version: number; current: boolean }[];
}
async function myYear(p: Person, year = 2026): Promise<MyYear | undefined> {
  const res = await pdf(env, "/api/my/w2", p.session);
  expect(res.statusCode, res.body).toBe(200);
  return (res.json() as { w2s: MyYear[] }).w2s.find((w) => w.year === year);
}
/** The list: ready, this mark, and version `n` is the current one. */
async function listSays(p: Person, n: number, corrected: boolean): Promise<void> {
  const mine = await nothing(env, () => myYear(p));
  expect(mine).toMatchObject({ ready: true, downloadable: true, corrected });
  expect(mine?.versions.filter((v) => v.current).map((v) => v.version)).toEqual([n]);
}
/** The download shows `l`, and nothing is recorded. */
const keeps = (p: Person, l: Look) =>
  nothing(env, async () => {
    const res = await download(env, p);
    expect(answer(res), "the download").toEqual([200, "PDF"]);
    expect(await look(res), "the download").toEqual(packetLook(p, l));
    return res;
  });
/** The download shows `l` and is the file of version `n`; the list agrees; nothing is recorded. */
async function getsVersion(p: Person, n: number, l: Look): Promise<void> {
  const main = await keeps(p, l);
  const version = await nothing(env, () => pdf(env, myW2(n), p.session));
  expect(version.statusCode, "the version").toBe(200);
  expect(main.rawPayload.equals(version.rawPayload), "the same file").toBe(true);
  await listSays(p, n, l.corrected === true);
}

// ------------------------------------------------------------------ the filing

const FIRST: Look = {};
const CORRECTED: Look = { runs: BOTH, corrected: true };
const posted: Act = () => dailyRun(env, 10);
const downloaded: Act = (p) => downloadsOn(env, p, 10);
const onPaper: Act = (p) => givePaper(env, p.employeeId);
const notGiven: Act = async () => undefined;

/** 5,123.47 went online on the 8th, by `first`; 6,123.47 since the 10th, given by `second`, and filed. */
async function filedWithJune(
  second: Act,
  first: "portal_notice" | "employee_download" = "portal_notice",
): Promise<[Person, number]> {
  const p = await ann(env);
  await give(env, p, first);
  await goTo(env, 10);
  await addRuns(env, p, [JUNE]);
  await second(p);
  return [p, await fileIt(env)];
}
/** Her pay changes on the 14th, without a recompute; then it is the 15th. */
async function paid(p: Person, id: number, change: Act, filed: number): Promise<void> {
  await goTo(env, 14);
  await change(p);
  expect(await onRecord(env, id, p), "one record of the filing").toEqual([filed]);
  await goTo(env, 15);
}
const juneVoided: Act = (p) => voidPay(env, p, JUNE);
const another: Act = (p) => addRuns(env, p, [AUGUST]);
/** After the filing her W-2 is the first one again, or a third one. */
const NOW: [string, Act][] = [
  ["the first one again", juneVoided],
  ["a third one", another],
];

describe("O. left or withdrew: two W-2s went online, and the newest is the filed one", () => {
  it.each(MARKED_ENDS)(
    "%sboth posted, her W-2 is the first one again, %s: the CORRECTED one that was posted",
    async (_g, _w, end) => {
      const [p, id] = await filedWithJune(posted);
      expect((await copiesOf(env, p)).map((r) => [r.method, r.corrected])).toEqual([
        ["portal_notice", false],
        ["portal_notice", true],
      ]);
      await paid(p, id, juneVoided, 612_347);
      await end(p);
      await getsVersion(p, 2, CORRECTED);
      await givesHerNothing(env, p, () => dailyRun(env, 16));
      await getsVersion(p, 2, CORRECTED);
    },
  );

  it.each(MARKED_ENDS)(
    "%sboth posted, her W-2 is a third one, %s: the CORRECTED one that was posted",
    async (_g, _w, end) => {
      const [p, id] = await filedWithJune(posted);
      await paid(p, id, another, 612_347);
      await end(p);
      await getsVersion(p, 2, CORRECTED);
    },
  );

  const DOWNLOADS = (["portal_notice", "employee_download"] as const).flatMap((first) =>
    NOW.flatMap(([now, change]) =>
      MARKED_ENDS.map(([g, who, end]) => [g, first, now, who, change, end] as const),
    ),
  );
  it.each(DOWNLOADS)(
    "%sthe first by %s, the newest only downloaded, her W-2 is %s, %s: the one downloaded, CORRECTED",
    async (_g, first, _n, _w, change, end) => {
      const [p, id] = await filedWithJune(downloaded, first);
      expect((await copiesOf(env, p)).map((r) => r.method)).toEqual([first, "employee_download"]);
      await paid(p, id, change, 612_347);
      await end(p);
      await getsVersion(p, 2, CORRECTED);
    },
  );

  it.each(MARKED_ENDS)(
    "%sthe first W-2 was posted again as CORRECTED and filed, %s: that one",
    async (_g, _w, end) => {
      const p = await ann(env);
      await give(env, p, "portal_notice");
      await goTo(env, 9);
      await addRuns(env, p, [JUNE]);
      await dailyRun(env, 9);
      await voidPay(env, p, JUNE);
      await dailyRun(env, 10);
      expect((await copiesOf(env, p)).map((r) => r.corrected)).toEqual([false, true, true]);
      await paid(p, await fileIt(env), (q) => addRuns(env, q, [JUNE]), 512_347);
      await end(p);
      await keeps(p, { corrected: true });
      await listSays(p, 1, true);
    },
  );
});

describe("O. left or withdrew: one W-2 went online", () => {
  const ONE = (["portal_notice", "employee_download"] as const).flatMap((how) =>
    MARKED_ENDS.map(([g, who, end]) => [g, how, who, end] as const),
  );
  it.each(ONE)(
    "%sby %s, it is the filed one, and her W-2 is another one, %s: the one online, without a mark",
    async (_g, how, _w, end) => {
      const p = await ann(env);
      await give(env, p, how);
      await paid(p, await fileIt(env), (q) => addRuns(env, q, [JUNE]), 512_347);
      await end(p);
      await getsVersion(p, 1, FIRST);
      await givesHerNothing(env, p, () => dailyRun(env, 16));
      await getsVersion(p, 1, FIRST);
    },
  );

  const OTHER = NOW.flatMap(([now, change]) =>
    MARKED_ENDS.map(([g, who, end]) => [g, now, who, change, end] as const),
  );
  it.each(OTHER)(
    "%sit isn't the filed one, and her W-2 is %s, %s: the one online, without a mark",
    async (_g, _n, _w, change, end) => {
      const [p, id] = await filedWithJune(notGiven);
      await paid(p, id, change, 612_347);
      await end(p);
      await getsVersion(p, 1, FIRST);
    },
  );

  const PAPER = NOW.flatMap(([now, change]) =>
    ENDS.map(([who, end]) => [now, who, change, end] as const),
  );
  it.each(PAPER)(
    "a CORRECTED one came later on paper, her W-2 is %s, %s: the one online, without a mark",
    async (_n, _w, change, end) => {
      const [p, id] = await filedWithJune(onPaper);
      await paid(p, id, change, 612_347);
      await end(p);
      await getsVersion(p, 1, FIRST);
    },
  );
});

describe("O. left or withdrew: no W-2 went online", () => {
  const NONE = (["nothing was given", "only on paper"] as const).flatMap((how) =>
    ENDS.map(([who, end]) => [how, who, end] as const),
  );
  it.each(NONE)("guard: %s, %s: refused, and her list offers none", async (how, who, end) => {
    const p = await ann(env);
    if (how === "only on paper") await give(env, p, "paper_handed");
    await paid(p, await fileIt(env), (q) => addRuns(env, q, [JUNE]), 512_347);
    await end(p);
    const res = await nothing(env, () => download(env, p));
    expect(answer(res)).toEqual(
      who === WITHDREW ? [409, "consent_required"] : [403, "account_disabled"],
    );
    if (who === WITHDREW) {
      expect(await myYear(p)).toMatchObject({ downloadable: false, versions: [] });
    } else {
      expect((await pdf(env, "/api/my/w2", p.session)).statusCode).toBe(403);
    }
  });
});

describe("O. left or withdrew: after the last day online", () => {
  /** October 15, 2027 ends at 22:00 UTC in Madrid. */
  it.each([
    [LEFT, [403, "account_disabled"]],
    [WITHDREW, [409, "consent_required"]],
  ] as const)("guard: %s: refused on October 16, 2027", async (who, refused) => {
    const [p, id] = await filedWithJune(posted);
    await paid(p, id, juneVoided, 612_347);
    await BY[who]?.(p);
    await setClock(env, "2027-10-15T22:30:00Z");
    expect(answer(await nothing(env, () => download(env, p)))).toEqual(refused);
  });
});

// ------------------------------------------------------------------ where the rule doesn't apply

describe("O. she works there, and her consent is in force", () => {
  it.each(NOW)("guard: two posted, her W-2 is %s: the CORRECTED one", async (_n, change) => {
    const [p, id] = await filedWithJune(posted);
    await paid(p, id, change, 612_347);
    await getsVersion(p, 2, CORRECTED);
  });

  it("guard: one posted, and her W-2 is another one: the one online", async () => {
    const p = await ann(env);
    await give(env, p, "portal_notice");
    await paid(p, await fileIt(env), (q) => addRuns(env, q, [JUNE]), 512_347);
    await getsVersion(p, 1, FIRST);
  });
});

describe("O. left or withdrew: her W-2 is the filed one", () => {
  it.each(ENDS)("guard: two posted, %s: the CORRECTED one", async (_w, end) => {
    const [p] = await filedWithJune(posted);
    await goTo(env, 15);
    await end(p);
    expect(await look(await download(env, p))).toEqual(packetLook(p, CORRECTED));
    await listSays(p, 2, true);
  });

  it.each([
    ["not given", notGiven],
    ["given on paper", onPaper],
  ])("guard: the filed one was %s, she left: refused, not the older one", async (_n, second) => {
    const [p] = await filedWithJune(second);
    await goTo(env, 15);
    await leaves(env, p, "2027-01-15");
    expect(answer(await nothing(env, () => download(env, p)))).toEqual([409, "w2_not_available"]);
    expect(await myYear(p)).toMatchObject({ downloadable: false });
  });
});

describe("O. left or withdrew: a year that isn't filed", () => {
  it.each(ENDS)(
    "guard: two posted, her W-2 is the first one again, %s: that one, CORRECTED",
    async (_w, end) => {
      const p = await ann(env);
      await give(env, p, "portal_notice");
      await goTo(env, 10);
      await addRuns(env, p, [JUNE]);
      await posted(p);
      await goTo(env, 14);
      await juneVoided(p);
      await goTo(env, 15);
      await end(p);
      expect(await look(await download(env, p))).toEqual(packetLook(p, { corrected: true }));
      await listSays(p, 1, true);
    },
  );
});

describe("O. left or withdrew: 2025, filed", () => {
  const old = (month: string, o = {}): FxRun => run(`2025-${month}`, st("TX", "none"), 0, o);
  const [OLD_MARCH, OLD_JUNE] = [old("03"), old("06", { grossCents: 100_000 })];
  /** A copy of 2025, posted on that day. */
  async function postedOld(p: Person, runs: FxRun[], on: string, corrected: boolean) {
    const key = {
      employeeId: p.employeeId,
      taxYear: 2025,
      hash: expHash(p.employeeId, runs, 2025),
      version: 1,
    };
    await insertFrozen(env as never, { ...key, figures: expFrozen(runs, 2025), box15: null });
    await insertRawFurnishing(env as never, {
      ...key,
      method: "portal_notice",
      corrected,
      at: `${on}T11:00:00Z`,
    });
  }

  it.each(ENDS)(
    "guard: two posted, her W-2 is the first one again, %s: that one, CORRECTED",
    async (_w, end) => {
      const p = await electronic(env, "Ann Online", [OLD_MARCH, OLD_JUNE]);
      await postedOld(p, [OLD_MARCH], "2026-01-20", false);
      await postedOld(p, [OLD_MARCH, OLD_JUNE], "2027-01-08", true);
      await fileIt(env, 12, 2025);
      await goTo(env, 14);
      await voidPay(env, p, OLD_JUNE);
      await goTo(env, 15);
      await end(p);
      const res = await download(env, p, 2025);
      expect(await amounts(res)).toEqual([AS_FILED]);
      expect(await markedPages(res.rawPayload)).not.toEqual([]);
      const mine = await myYear(p, 2025);
      expect(mine).toMatchObject({ ready: true, downloadable: true, corrected: true });
      expect(mine?.versions.filter((v) => v.current).map((v) => v.version)).toEqual([1]);
    },
  );
});
