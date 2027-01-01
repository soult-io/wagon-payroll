/**
 * PAY-303, part A — which difference between two records of the filing stops an
 * employee's W-2: boxes 1 to 6, a state line or the EIN. Not the business name
 * or address, nor a state number that one of the two has blank. Years before
 * 2026 and years that aren't filed keep their rules.
 * Independent test author; rule, amounts and days in pay-303-a-harness.ts. The
 * implementer may not edit this file. Synthetic data only. "guard:" = holds
 * without the rule too.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { run, TX } from "./pay-222-harness.js";
import { CA_ID, caRun, sha256, typeNumber } from "./pay-222-p2-pr2-harness.js";
import { type FrozenLine, HEX64 } from "./pay-223-harness.js";
import { filedRows, recompute } from "./pay-236-harness.js";
import { type Frozen299, givePaper, shown } from "./pay-299-harness.js";
import { clearMail, got, oneNotice } from "./pay-295-harness.js";
import { BOX, type BoxC, keyOf, save } from "./pay-304e-harness.js";
import {
  addRuns,
  amounts,
  electronic,
  fileIt,
  give,
  goTo,
  JUNE,
  mark,
  MARCH,
  mismatch,
  onPaper,
  type Person,
  print,
  TODAY,
  twoRuns,
  voidPay,
} from "./pay-316-harness.js";
import {
  ann,
  arrays,
  boot317,
  type Env317,
  offered,
  pat,
  PEOPLE,
  reset317,
} from "./pay-317-harness.js";
import { bothRefuse, bothWork, lists } from "./pay-317-i-harness.js";
import { NONE, noFirstW2, onRecord, record, refused, twoRecords } from "./pay-303-a-harness.js";
import { type FxRun, st } from "./w2-state-oracle.js";

let env: Env317;
beforeAll(async () => {
  env = await boot317();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset317(env));

const NC_ID = "123456789";
async function numbers(): Promise<void> {
  await typeNumber(env);
  await typeNumber(env, NC_ID, "NC");
}

describe("PAY-303 A. stored by the app, boxes 1 to 6 as before unless said", () => {
  const CASES: [string, FxRun[], (p: Person) => Promise<unknown>][] = [
    [
      "another federal tax: box 2 621.29",
      [MARCH],
      (p) => addRuns(env, p, [{ ...run("2026-05", TX, 0, { grossCents: 0 }), fitCents: 1_000 }]),
    ],
    [
      "one cent more state tax: box 17 187.32",
      [caRun()],
      (p) => addRuns(env, p, [{ ...run("2026-05", st("CA"), 1, { grossCents: 0 }), fitCents: 0 }]),
    ],
    [
      "North Carolina in place of California",
      [caRun()],
      async (p) => {
        await voidPay(env, p);
        await addRuns(env, p, [run("2026-03", st("NC"))]);
      },
    ],
  ];
  const ALL = PEOPLE.flatMap(([channel, make]) =>
    CASES.map(([name, ...rest]) => [name, channel, make, ...rest] as const),
  );
  it.each(ALL)("%s, %s: no W-2", async (_n, channel, make, runs, change) => {
    await numbers();
    const p = await make(env, runs);
    const id = await fileIt(env);
    await goTo(env, 14);
    await change(p);
    await recompute(env as never, id);
    expect(await onRecord(env, id, p)).toEqual([512_347, 512_347]);
    await noFirstW2(env, p, { isElectronic: channel === "electronic" });
    await twoRuns(env);
    expect(await record(env, p)).toEqual(NONE);
  });
});

/** Electronic, one California line with a number; her W-2 of now is the latest record. */
async function filedInCalifornia(): Promise<{ p: Person; id: number }> {
  await typeNumber(env);
  const p = await ann(env, [caRun()]);
  const id = await fileIt(env);
  await goTo(env, 15);
  await clearMail(env);
  return { p, id };
}
const line = (change: Partial<FrozenLine>) => (f: Frozen299) => ({
  ...f,
  stateLines: f.stateLines.map((l) => ({ ...l, ...change })),
});
const BLANK = line({ stateIdSource: null, stateIdDigest: null });

describe("PAY-303 A. one detail of the first record is another one", () => {
  const box = (n: 1 | 2 | 3 | 4 | 5 | 6) => (f: Frozen299) => ({
    ...f,
    [`box${n}Cents`]: f[`box${n}Cents`] + 1,
  });
  const CASES: [string, (f: Frozen299) => Frozen299][] = [
    ...([1, 2, 3, 4, 5, 6] as const).map(
      (n) => [`box ${n}, by one cent`, box(n)] as [string, (f: Frozen299) => Frozen299],
    ),
    ["box 16, by one cent", (f) => line({ box16Cents: 512_348 })(f)],
    ["the state", line({ state: "NC" })],
    ["no state line", (f) => ({ ...f, stateLines: [] })],
    ["the state number", line({ stateIdDigest: sha256("another number") })],
    ["the EIN", (f) => ({ ...f, einDigest: sha256("another EIN") })],
  ];
  it.each(CASES)("%s: no W-2, and support", async (_n, change) => {
    const { p, id } = await filedInCalifornia();
    await twoRecords(env, id, p, change);
    await bothRefuse(env, p);
    expect(await mismatch(env, p)).toBe("differs");
    expect(await offered(env, p)).toEqual(refused(p));
    await twoRuns(env);
    expect(await got(env, p)).toEqual({ mails: [], rows: [] });
  });

  it("the first record doesn't fit its hash: nobody can tell, so no W-2", async () => {
    const { p, id } = await filedInCalifornia();
    await twoRecords(env, id, p, undefined, { hash: sha256("another hash") });
    await bothRefuse(env, p);
    expect(await offered(env, p)).toEqual(refused(p));
    await twoRuns(env);
    expect((await record(env, p)).copies).toEqual([]);
  });
});

describe("PAY-303 A. three records, and the first has other details for her than the other two", () => {
  it.each(PEOPLE)("%s: no W-2, and support", async (channel, make) => {
    const p = await make(env);
    const bob = await onPaper(env, "Bob Later");
    const id = await fileIt(env);
    await goTo(env, 14);
    for (const who of [p, bob]) {
      await addRuns(env, who, [JUNE]);
      await recompute(env as never, id);
    }
    expect(await onRecord(env, id, p)).toEqual([512_347, 612_347, 612_347]);
    await noFirstW2(env, p, { isElectronic: channel === "electronic", revision: 3 });
    await twoRuns(env);
    expect(await record(env, p)).toEqual(NONE);
  });
});

describe("PAY-303 A. two records with the same details for her", () => {
  type Change = Parameters<typeof twoRecords>[3];
  const CASES: [string, Change, 1 | 2, BoxC?][] = [
    ["nothing", undefined, 1],
    ["the business name in the first one", (f) => ({ ...f, employer: keyOf(BOX.N) }), 1, BOX.N],
    ["the state number, blank in the first one", BLANK, 1],
    ["the state number, blank in the second one", BLANK, 2],
  ];
  it.each(CASES)(
    "guard: %s differs: one notice, and the packet prints",
    async (_n, change, rev, box = BOX.A) => {
      const { p, id } = await filedInCalifornia();
      await twoRecords(env, id, p, change, { revision: rev });
      const rows = await filedRows(env as never, id);
      expect(rows.map((r) => [r.revision, HEX64.test(r.boxes_hash)])).toEqual([
        [1, true],
        [2, true],
      ]);
      expect(new Set(rows.map((r) => r.boxes_hash)).size).toBe(change ? 2 : 1);
      expect(await mismatch(env, p)).toBe("absent");
      expect(await offered(env, p)).toBeUndefined();
      await twoRuns(env);
      expect(await got(env, p)).toEqual(oneNotice());
      await bothWork(env, p, {
        runs: [caRun()],
        numbers: { CA: CA_ID },
        box,
      });
    },
  );

  it("guard: the company moved after the filing, then a recompute: one record, and her W-2 goes out", async () => {
    const { p, id } = await filedInCalifornia();
    await save(env, "B", { address: "changed" });
    await recompute(env as never, id);
    expect(await onRecord(env, id, p)).toEqual([512_347]);
    await clearMail(env);
    await twoRuns(env);
    expect((await record(env, p)).copies).toEqual(["portal_notice"]);
  });
});

describe("PAY-303 A. other years", () => {
  const MARCH_2025 = run("2025-03", TX, 0);
  const JUNE_2025 = run("2025-06", TX, 0, { grossCents: 100_000 });

  it.each([
    ["she has a W-2", true],
    ["she has none", false],
  ])(
    "guard: 2025, two records, %s: printed and marked with today's figures",
    async (_n, isGiven) => {
      const p = await ann(env, [MARCH_2025]);
      await goTo(env, 8);
      if (isGiven) await givePaper(env, p.employeeId, 2025);
      const id = await fileIt(env, 12, 2025);
      await goTo(env, 14);
      await addRuns(env, p, [JUNE_2025]);
      await recompute(env as never, id);
      expect(await onRecord(env, id, p)).toEqual([512_347, 612_347]);
      expect((await lists(env, 2025)).givenDiffers).toEqual([]);
      expect((await arrays(env, 2025)).asFiled).toEqual([]);
      expect(await mismatch(env, p, 2025)).toBe("absent");
      const res = await print(env, p, 2025);
      expect(await amounts(res)).toEqual([TODAY]);
      expect((await shown(res.rawPayload)).corrected).toBe(isGiven);
      const marked = await mark(env, p, 2025);
      expect([marked.statusCode, marked.json()]).toEqual([
        200,
        { furnished: "paper", corrected: isGiven },
      ]);
    },
  );

  it.each([
    ["one record", false],
    ["two records, box 1 differs by one cent", true],
  ])(
    "guard: 2025, %s, and the business name on her W-2 was wrong: the corrected one is marked as given",
    async (_n, isTwo) => {
      const p = await pat(env, [MARCH_2025]);
      await goTo(env, 8);
      await givePaper(env, p.employeeId, 2025);
      await goTo(env, 9);
      await save(env, "N", { name: "wrong" });
      const id = await fileIt(env, 12, 2025);
      if (isTwo) await twoRecords(env, id, p, (f) => ({ ...f, box1Cents: f.box1Cents + 1 }));
      await goTo(env, 15);
      const row = (await lists(env, 2025)).w2s.find((r) => r.employeeId === p.employeeId);
      expect(row).toMatchObject({ corrected: true, employerCorrectionOwed: true });
      expect(row).not.toHaveProperty("employerCorrectionBlocked");
      const marked = await mark(env, p, 2025);
      expect([marked.statusCode, marked.json()]).toEqual([
        200,
        { furnished: "paper", corrected: true },
      ]);
    },
  );

  it("guard: 2026 isn't filed: a changed amount goes out as a corrected W-2, once", async () => {
    const p = await electronic(env, "Ann Online");
    await give(env, p, "portal_notice");
    await goTo(env, 10);
    await addRuns(env, p, [JUNE]);
    await clearMail(env);
    await twoRuns(env);
    expect(await got(env, p)).toEqual({
      mails: ["w2_changed"],
      rows: ["portal_notice", "portal_notice"],
    });
  });
});
