/**
 * PAY-299 PR 2, ruling 14 — employees were corrected to a new EIN before the
 * year was marked filed with an earlier date. The copy an employee holds
 * then differs from the filing only in the EIN: it stays in force (no flag,
 * no mail, a reprint shows that copy with its own mark), while the W-3,
 * Copy D and the figures as filed show the EIN as filed. A copy with an
 * older EIN than the filing is not covered: the list still flags it (spec
 * "4. Filed years"). Ruling 21 replaces the EIN condition: the timeline after
 * the filing date decides, see the last block. payroll-calc-auditor,
 * fail-first on 3c5b1e5 (ruling 21: on 3cf3ed8); the implementer may not edit
 * this file. Synthetic data only. "guard:" = green before the change too.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { cleanRun, type Env222, run } from "./pay-222-harness.js";
import {
  CA_ID,
  caRun,
  copyD,
  mails,
  noLogin,
  online,
  packet,
  paper,
  pdf,
  release,
  removeNumber,
  sha256,
  typeNumber,
  w2Row,
  w3Url,
} from "./pay-222-p2-pr2-harness.js";
import { pageStrings } from "./pay-223-harness.js";
import {
  companyEin,
  copies,
  daily,
  digits,
  EIN_A,
  EIN_B,
  EIN_C,
  filedDigests,
  givePaper,
  myW2,
  owed,
  shownAt,
  showing,
  versionD,
} from "./pay-299-harness.js";
import {
  boot299b,
  file,
  filedEin,
  reached,
  reset299b,
  saveEin,
  setClock,
  typo,
} from "./pay-299b-harness.js";
import { answer } from "./pay-304c-harness.js";
import { insertRuns, setEin } from "./w2-state-harness.js";
import { st } from "./w2-state-oracle.js";

let env: Env222;
beforeAll(async () => {
  env = await boot299b();
}, 180_000);
afterAll(async () => env.close());

const NY = [run("2026-03", st("NY"))];
const D = { box15: true };
const marked = (ein: string, o: object = D) => showing(ein, { ...o, corrected: true });

/** The clock only moves forward: day n counts from the start of the test. */
let start: number;
const dateOf = (n: number) => new Date(start + n * 86_400_000).toISOString().slice(0, 10);
const goTo = (n: number) => setClock(env, `${dateOf(n)}T11:00:00Z`);
beforeEach(async () => {
  await reset299b(env);
  start = Date.now() + 86_400_000;
  await goTo(0);
});

/** Print the packet and record it as handed over. */
async function hand(id: number, year = 2026): Promise<void> {
  await shownAt(env, packet(id, year));
  await givePaper(env, id, year);
}
/** The W-3 and Copy D print `ein`; the figures as filed name it (`digest`: not the original). */
async function filedShows(
  filing: number,
  ids: readonly number[],
  ein: string | null,
  o: { box15?: boolean; w3Box15?: boolean; year?: number; digest?: string } = {},
): Promise<void> {
  const box15 = o.box15 ?? true;
  const w3 = showing(ein, { box15: o.w3Box15 ?? box15 });
  expect(await shownAt(env, w3Url(o.year))).toEqual(w3);
  for (const url of ids.map((id) => copyD(id, o.year))) {
    expect([url, await shownAt(env, url)]).toEqual([url, showing(ein, { box15 })]);
  }
  expect((await filedEin(env, filing)).map((r) => r.ein)).toEqual(
    (await filedEin(env, filing)).map(() => (ein === null ? null : digits(ein))),
  );
  for (const [, digest, agrees] of await filedDigests(env, filing)) {
    expect([digest, agrees]).toEqual([o.digest, true]);
  }
}

it("online, paper and a first W-2 with the new EIN: no flag, copy or mail; reprints show each own copy; the filing shows the old EIN", async () => {
  const onl = await online(env, "Olga Online", NY);
  const pap = await paper(env, "Pat Paper", NY);
  const old = await paper(env, "Ola Old", NY); // never got the corrected copy
  const nell = await noLogin(env, "Nell New", NY); // her first W-2 has the new EIN
  await daily(env);
  for (const p of [pap, old]) await hand(p.employeeId);
  await goTo(2);
  await typo(env, EIN_B);
  await daily(env);
  await hand(pap.employeeId);
  await hand(nell);
  const ids = [onl.employeeId, pap.employeeId, nell, old.employeeId];
  const before = await Promise.all(ids.map((id) => copies(env, id)));
  const mailed = [await reached(env, onl), await reached(env, pap)];
  expect([await owed(env, old.employeeId), mailed[0]]).toEqual([true, [2, 1, false]]);

  await goTo(5);
  const filing = await file(env, dateOf(1));
  await daily(env);
  await daily(env);
  expect(await Promise.all(ids.map((id) => copies(env, id)))).toEqual(before);
  expect([await reached(env, onl), await reached(env, pap)]).toEqual(mailed);
  const flags = await Promise.all(
    ids.map(async (id) => {
      const r = await w2Row(env, id);
      return [r.blocked, r.corrected, r.correctionToFurnish];
    }),
  );
  expect(flags).toEqual([
    [false, true, false],
    [false, true, false],
    [false, false, false],
    [false, false, false],
  ]);
  await filedShows(filing, ids, EIN_A);

  expect(await shownAt(env, myW2(), onl.session)).toEqual(marked(EIN_B));
  expect(await shownAt(env, packet(pap.employeeId))).toEqual(marked(EIN_B));
  expect(await shownAt(env, packet(nell))).toEqual(showing(EIN_B, D));
  expect(await shownAt(env, packet(old.employeeId))).toEqual(showing(EIN_A, D));
  // A reprint is recorded as the copy they hold, and changes nothing.
  for (const [i, id] of ids.entries()) {
    const hash = before[i]?.at(-1)?.[2];
    expect((await copies(env, id)).at(-1)?.[2]).toBe(hash);
    expect(await owed(env, id)).toBe(false);
  }
  const versions = (await w2Row(env, onl.employeeId)).versions as Record<string, unknown>[];
  expect(versions.map((v) => [v.version, v.kind, v.current])).toEqual([
    [1, "original", false],
    [2, "corrected", true],
  ]);
  expect(await shownAt(env, versionD(onl.employeeId, 1))).toEqual(showing(EIN_A, D));
  expect(await shownAt(env, versionD(onl.employeeId, 2))).toEqual(showing(EIN_B, D));
}, 180_000);

it("2025, a year without state boxes: the same", async () => {
  const pap = await paper(env, "Pat Paper", [run("2025-03", st("NY"))]);
  const id = pap.employeeId;
  await hand(id, 2025);
  await goTo(2);
  await typo(env, EIN_B);
  await daily(env);
  await hand(id, 2025);
  await goTo(5);
  const filing = await file(env, dateOf(1), 2025);
  const before = await copies(env, id, 2025);
  await daily(env);
  expect([await owed(env, id, 2025), await copies(env, id, 2025)]).toEqual([false, before]);
  expect(await shownAt(env, packet(id, 2025))).toEqual(marked(EIN_B, {}));
  await filedShows(filing, [id], EIN_A, { year: 2025, box15: false });
});

it("a later change after the filing: the copy still stands", async () => {
  const id = await noLogin(env, "Pat Paper", NY);
  await hand(id);
  await goTo(2);
  await typo(env, EIN_B);
  await hand(id);
  await goTo(5);
  const filing = await file(env, dateOf(1));
  await saveEin(env, EIN_C);
  await daily(env);
  expect(await owed(env, id)).toBe(false);
  expect(await shownAt(env, packet(id))).toEqual(marked(EIN_B));
  await filedShows(filing, [id], EIN_A);
});

it("together with a number left blank (PAY-222): the given copy keeps its number and its EIN; the filing has the old EIN and no number", async () => {
  const runs = [caRun(), run("2026-05", st("NY"))];
  await typeNumber(env);
  const onl = await online(env, "Holly Holder", runs);
  await daily(env);
  await goTo(2);
  await typo(env, EIN_B);
  await daily(env);
  await removeNumber(env);
  await release(env);
  await goTo(5);
  const filing = await file(env, dateOf(1));
  await daily(env);
  const id = onl.employeeId;
  expect([(await copies(env, id)).length, await owed(env, id)]).toEqual([2, false]);
  expect((await mails(env, onl.userId, "w2_changed")).length).toBe(1);
  const page = async (url: string, headers = env.admin) => {
    const res = await pdf(env, url, headers);
    expect([url, res.statusCode]).toEqual([url, 200]);
    const [first] = await pageStrings(res.rawPayload);
    return first ?? [];
  };
  expect(await page(myW2(), onl.session)).toEqual(
    expect.arrayContaining([EIN_B, "CA", CA_ID, "NY", digits(EIN_B)]),
  );
  const mine = await page(copyD(id));
  expect(mine).toEqual(expect.arrayContaining([EIN_A, "CA", "NY", digits(EIN_A)]));
  expect(mine).not.toContain(CA_ID);
  // Two states: box 15 of the W-3 is "X" without a number.
  await filedShows(filing, [id], EIN_A, { w3Box15: false });
});

it.each([
  ["no state line", [cleanRun()], false],
  ["New York left blank", NY, true],
] as const)(
  "filed without an EIN (the owner's answer, PAY-304), corrected to the one added later (%s): the copy keeps it, the filing stays blank",
  async (_n, runs, box15) => {
    await setEin(env, null);
    const id = await noLogin(env, "Noah None", runs);
    if (box15) await release(env, "NY");
    await hand(id);
    await goTo(2);
    await saveEin(env, EIN_A, "not_on_file");
    await hand(id);
    await goTo(5);
    const sent = answer("none", box15 ? { NY: "blank" } : {});
    const filing = await file(env, dateOf(1), 2026, sent);
    await daily(env);
    expect(await owed(env, id)).toBe(false);
    expect(await shownAt(env, packet(id))).toEqual(marked(EIN_A, { box15 }));
    await filedShows(filing, [id], null);
  },
);

describe("the copy does not stand", () => {
  it("an amount differs too: flagged, and the reprint is a corrected copy as filed", async () => {
    const id = await noLogin(env, "Pat Paper", NY);
    await hand(id);
    await goTo(2);
    await typo(env, EIN_B);
    await hand(id);
    await insertRuns(env, id, [run("2026-06", st("NY"), 2_500, { grossCents: 100_000 })]);
    await goTo(5);
    await file(env, dateOf(1));
    expect(await owed(env, id)).toBe(true);
    const res = await pdf(env, packet(id));
    // 5,123.47 + 1,000.00
    expect((await pageStrings(res.rawPayload))[0]).toEqual(
      expect.arrayContaining([EIN_A, "6123.47"]),
    );
  });

  it("the copy has the older EIN, filed with the new one before the daily step: flagged, the reprint has the new EIN", async () => {
    const id = await noLogin(env, "Pat Paper", NY);
    await hand(id);
    await goTo(2);
    await typo(env, EIN_B);
    const digest = sha256((await companyEin(env)) as string);
    const filing = await file(env, dateOf(2));
    await daily(env);
    expect(await owed(env, id)).toBe(true);
    expect(await shownAt(env, packet(id))).toEqual(marked(EIN_B));
    await filedShows(filing, [id], EIN_B, { digest });
  });

  it("A to B to A, filed on the day of the return: whoever holds B is flagged", async () => {
    const id = await noLogin(env, "Bea First", NY);
    await goTo(1);
    await typo(env, EIN_B);
    await hand(id);
    await goTo(2);
    await typo(env, EIN_A);
    await goTo(5);
    const filing = await file(env, dateOf(2));
    expect(await owed(env, id)).toBe(true);
    expect(await shownAt(env, packet(id))).toEqual(marked(EIN_A));
    await filedShows(filing, [id], EIN_A);
  });
});

/**
 * Ruling 21. Of the changes after the filing date, drop everything up to and
 * including the last one that put the filed EIN back. A copy that differs from
 * the filing only in the EIN stands when it shows one of the EINs left. EIN_A
 * is the original in every case.
 */
describe("ruling 21: the EIN timeline after the filing date decides which copy stands", () => {
  type Step = readonly [day: number, what: "give" | typeof EIN_A | typeof EIN_B | typeof EIN_C];
  interface Case {
    steps: Step[];
    /** The filing date, and the EIN in force then. */
    filed: readonly [day: number, ein: string];
    stands: boolean;
    /** What a reprint shows, and whether it is marked CORRECTED. */
    reprint: readonly [ein: string, corrected: boolean];
  }
  const CASES: [string, Case][] = [
    [
      "filed A, then B, A; holds B: flagged",
      {
        steps: [
          [0, "give"],
          [2, EIN_B],
          [2, "give"],
          [4, EIN_A],
        ],
        filed: [1, EIN_A],
        stands: false,
        reprint: [EIN_A, true],
      },
    ],
    [
      "filed A, then B, A, C; holds B: flagged",
      {
        steps: [
          [2, EIN_B],
          [2, "give"],
          [3, EIN_A],
          [4, EIN_C],
        ],
        filed: [1, EIN_A],
        stands: false,
        reprint: [EIN_A, true],
      },
    ],
    [
      "guard: filed A, then B, A, C; holds C: stands",
      {
        steps: [
          [2, EIN_B],
          [3, EIN_A],
          [4, EIN_C],
          [4, "give"],
        ],
        filed: [1, EIN_A],
        stands: true,
        reprint: [EIN_C, false],
      },
    ],
    [
      "guard: filed A, then B, A, B; holds B: stands",
      {
        steps: [
          [2, EIN_B],
          [2, "give"],
          [3, EIN_A],
          [4, EIN_B],
        ],
        filed: [1, EIN_A],
        stands: true,
        reprint: [EIN_B, false],
      },
    ],
    [
      "guard: filed A, then B, C; holds B: stands",
      {
        steps: [
          [0, "give"],
          [2, EIN_B],
          [2, "give"],
          [3, EIN_C],
        ],
        filed: [1, EIN_A],
        stands: true,
        reprint: [EIN_B, true],
      },
    ],
    [
      "filed B, then A; holds A from before B: stands",
      {
        steps: [
          [0, "give"],
          [2, EIN_B],
          [4, EIN_A],
        ],
        filed: [2, EIN_B],
        stands: true,
        reprint: [EIN_A, false],
      },
    ],
    [
      "filed B, then A; first given A after it came back: stands",
      {
        steps: [
          [2, EIN_B],
          [4, EIN_A],
          [4, "give"],
        ],
        filed: [2, EIN_B],
        stands: true,
        reprint: [EIN_A, false],
      },
    ],
    [
      "filed B, then A, C; holds A: stands",
      {
        steps: [
          [0, "give"],
          [2, EIN_B],
          [3, EIN_A],
          [4, EIN_C],
        ],
        filed: [2, EIN_B],
        stands: true,
        reprint: [EIN_A, false],
      },
    ],
    [
      "guard: filed B, then C back; holds C, not the original, from before B: stands",
      {
        steps: [
          [1, EIN_C],
          [1, "give"],
          [2, EIN_B],
          [4, EIN_C],
        ],
        filed: [2, EIN_B],
        stands: true,
        reprint: [EIN_C, false],
      },
    ],
    [
      "guard: filed B, then C; holds the original A, never put back: flagged",
      {
        steps: [
          [0, "give"],
          [2, EIN_B],
          [4, EIN_C],
        ],
        filed: [2, EIN_B],
        stands: false,
        reprint: [EIN_B, true],
      },
    ],
    [
      "guard: filed B, then A, B; holds the original A: flagged",
      {
        steps: [
          [0, "give"],
          [2, EIN_B],
          [3, EIN_A],
          [4, EIN_B],
        ],
        filed: [2, EIN_B],
        stands: false,
        reprint: [EIN_B, true],
      },
    ],
  ];

  it.each(CASES)("%s", async (_n, { steps, filed: [on, asFiled], stands, reprint }) => {
    const id = await noLogin(env, "Tim Line", NY);
    const cts = new Map([[EIN_A, (await companyEin(env)) as string]]);
    for (const [d, what] of steps) {
      await goTo(d);
      if (what === "give") await hand(id);
      else {
        await typo(env, what);
        cts.set(what, (await companyEin(env)) as string);
      }
    }
    await goTo(6);
    const filing = await file(env, dateOf(on));
    const before = await copies(env, id);
    await daily(env);
    expect([await owed(env, id), await copies(env, id)]).toEqual([!stands, before]);
    const [ein, corrected] = reprint;
    expect(await shownAt(env, packet(id))).toEqual(showing(ein, { ...D, corrected }));
    await filedShows(
      filing,
      [id],
      asFiled,
      asFiled === EIN_A ? {} : { digest: sha256(cts.get(asFiled) as string) },
    );
    await givePaper(env, id);
    expect(await owed(env, id)).toBe(false);
  });

  it("online, filed A, then B, A, marked filed before the daily step: flagged, no mail, the download shows A marked CORRECTED", async () => {
    const onl = await online(env, "Olga Online", NY);
    await daily(env);
    await goTo(2);
    await typo(env, EIN_B);
    await daily(env);
    await goTo(5);
    await typo(env, EIN_A);
    const filing = await file(env, dateOf(1));
    await daily(env);
    expect(await reached(env, onl)).toEqual([2, 1, true]);
    await filedShows(filing, [onl.employeeId], EIN_A);
    expect(await shownAt(env, myW2(), onl.session)).toEqual(marked(EIN_A));
  });

  it("online, filed B, then A, corrected back to A: stands, no further mail, the download shows A", async () => {
    const onl = await online(env, "Olga Online", NY);
    await daily(env);
    await goTo(2);
    await typo(env, EIN_B);
    const digest = sha256((await companyEin(env)) as string);
    await daily(env);
    await goTo(5);
    await typo(env, EIN_A);
    await daily(env);
    expect(await reached(env, onl)).toEqual([3, 2, false]);
    await goTo(8);
    const filing = await file(env, dateOf(2));
    await daily(env);
    expect(await reached(env, onl)).toEqual([3, 2, false]);
    await filedShows(filing, [onl.employeeId], EIN_B, { digest });
    expect(await shownAt(env, myW2(), onl.session)).toEqual(marked(EIN_A));
  });
});
