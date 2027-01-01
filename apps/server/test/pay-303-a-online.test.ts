/**
 * PAY-303, part A — which W-2 somebody gets when two records of the filing have
 * other details for them: only a copy they already hold, with the mark it has,
 * or none. Online that is the newest one that went online, the same file as its
 * version; a paper copy is none. And every other route and job that renders or
 * records a W-2, one after the other, for each kind of copy.
 * Independent test author; rule, amounts and days in pay-303-a-harness.ts. The
 * implementer may not edit this file. Synthetic data only. "guard:" = holds
 * without the rule too.
 *
 * MARCH is box 1 5,123.47, MARCH + JUNE 6,123.47, MARCH + AUGUST 7,123.47.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { furnishCorrectionIfNeeded } from "../src/filings/w2-furnish.js";
import { notices } from "./pay-222-p2-pr1-harness.js";
import { pdf } from "./pay-222-p2-pr2-harness.js";
import { recompute } from "./pay-236-harness.js";
import { notifiedYear } from "./pay-295-harness.js";
import { givePaper, myW2 } from "./pay-299-harness.js";
import { agrees, BOTH, givesHerNothing, onRecord, record } from "./pay-303-a-harness.js";
import {
  addRuns,
  dailyRun,
  download,
  electronic,
  fileIt,
  give,
  goTo,
  JUNE,
  MARCH,
  mark,
  type Person,
  print,
  voidPay,
  withdraw,
} from "./pay-316-harness.js";
import {
  ann,
  ASK,
  AUGUST,
  boot317,
  confirm,
  copiesOf,
  type Env317,
  errorOf,
  given,
  leaves,
  look,
  type Look,
  methodsOf,
  nothing,
  openLink,
  packetLook,
  printed,
  reset317,
  type Res,
  said,
} from "./pay-317-harness.js";
import { bothRefuse, bothWork, differing } from "./pay-317-i-harness.js";
import type { FxRun } from "./w2-state-oracle.js";

let env: Env317;
beforeAll(async () => {
  env = await boot317();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset317(env));

/** By hand, in cents. */
const box1 = (runs: readonly FxRun[]): number => (runs === BOTH ? 612_347 : 512_347);

// ------------------------------------------------------------------ 1. the download

interface MyYear {
  ready: boolean;
  corrected: boolean;
  downloadable: boolean;
  versions: { version: number; current: boolean; downloadable: boolean }[];
}
async function myYear(p: Person): Promise<MyYear | undefined> {
  const res = await env.t.app.inject({ method: "GET", url: "/api/my/w2", headers: p.session });
  expect(res.statusCode, res.body).toBe(200);
  return (res.json() as { w2s: (MyYear & { year: number })[] }).w2s.find((w) => w.year === 2026);
}
/** Her download is version `n`, which shows `l`, byte for byte; the list says so; nothing is written. */
async function getsVersion(p: Person, n: number, l: Look): Promise<void> {
  const main = await nothing(env, () => download(env, p));
  expect(await look(main), "the download").toEqual(packetLook(p, l));
  const version = await nothing(env, () => pdf(env, myW2(n), p.session));
  expect(version.statusCode, "the version").toBe(200);
  expect(main.rawPayload.equals(version.rawPayload), "the same file").toBe(true);
  const mine = await myYear(p);
  expect(mine).toMatchObject({ ready: true, downloadable: true, corrected: l.corrected === true });
  expect(mine?.versions.filter((v) => v.current).map((v) => v.version)).toEqual([n]);
}

/** A title of a test that holds without the rule too. */
const guard = (isGuard: boolean) => (isGuard ? "guard: " : "");
type Who = (p: Person) => Promise<unknown>;
const LEFT = "she left";
const PEOPLE: [string, Who][] = [
  ["she works there", async () => undefined],
  [LEFT, (p) => leaves(env, p, "2027-01-13")],
  [
    "she withdrew after it",
    async (p) => {
      await goTo(env, 13);
      await withdraw(env, p);
    },
  ],
];

/** 5,123.47 was posted on the 8th; 6,123.47 went to her on the 10th, by `second`; 6,123.47 is filed. */
async function filedWithJune(second: (p: Person) => Promise<unknown>): Promise<[Person, number]> {
  const p = await ann(env);
  await give(env, p, "portal_notice");
  await goTo(env, 10);
  await addRuns(env, p, [JUNE]);
  await second(p);
  return [p, await fileIt(env)];
}
/** JUNE is voided and the worksheet recomputed: her W-2 of now is 5,123.47, the latest record. */
async function backToMarch(p: Person, id: number): Promise<void> {
  await goTo(env, 14);
  await voidPay(env, p, JUNE);
  await recompute(env as never, id);
  expect(await onRecord(env, id, p)).toEqual([612_347, 512_347]);
  await goTo(env, 15);
}
const posts = () => dailyRun(env, 10);
const downloads = async (p: Person) => expect((await download(env, p)).statusCode).toBe(200);
const CORRECTED: Look = { runs: BOTH, corrected: true };

describe("PAY-303 A. the download, when two W-2s went online", () => {
  const SECOND: [string, (p: Person) => Promise<unknown>][] = [
    ["posted", posts],
    ["only downloaded", downloads],
  ];
  const CASES = SECOND.flatMap(([how, second]) =>
    PEOPLE.map(([who, change]) => [guard(who !== LEFT), how, who, second, change] as const),
  );
  it.each(CASES)(
    "%sthe corrected one was %s, and the record went back to the first; %s: the corrected one",
    async (_g, _h, _w, second, change) => {
      const [p, id] = await filedWithJune(second);
      await change(p);
      await backToMarch(p, id);
      await getsVersion(p, 2, CORRECTED);
      await givesHerNothing(env, p, () => dailyRun(env, 16));
      await getsVersion(p, 2, CORRECTED);
    },
  );

  it.each(PEOPLE.map(([who, change]) => [guard(who !== LEFT), who, change] as const))(
    "%sonce the record has the corrected one again; %s: the same",
    async (_g, _w, change) => {
      const [p, id] = await filedWithJune(posts);
      await change(p);
      await backToMarch(p, id);
      await addRuns(env, p, [JUNE]);
      await recompute(env as never, id);
      expect(await onRecord(env, id, p)).toEqual([612_347, 512_347, 612_347]);
      await getsVersion(p, 2, CORRECTED);
    },
  );
});

describe("PAY-303 A. the download, when one W-2 went online", () => {
  const HOW = ["portal_notice", "employee_download"] as const;
  const CASES = HOW.flatMap((how) =>
    PEOPLE.map(([who, change]) => [guard(who !== LEFT), how, who, change] as const),
  );
  it.each(CASES)(
    "%sby %s, and the record then got another one; %s: the one online, without a mark",
    async (_g, how, _w, change) => {
      const p = await ann(env);
      await notifiedYear(env);
      await give(env, p, how);
      const id = await fileIt(env);
      await change(p);
      await goTo(env, 14);
      await addRuns(env, p, [JUNE]);
      await recompute(env as never, id);
      await getsVersion(p, 1, {});
      await voidPay(env, p, JUNE);
      await getsVersion(p, 1, {});
      await recompute(env as never, id);
      expect(await onRecord(env, id, p)).toEqual([512_347, 612_347, 512_347]);
      await getsVersion(p, 1, {});
    },
  );

  it.each(PEOPLE)("and a corrected one later on paper; %s: the one online", async (_w, change) => {
    const [p, id] = await filedWithJune((q) => givePaper(env, q.employeeId));
    await change(p);
    await backToMarch(p, id);
    await getsVersion(p, 1, {});
    await addRuns(env, p, [JUNE]);
    await recompute(env as never, id);
    await getsVersion(p, 1, {});
  });
});

describe("PAY-303 A. the download, when the first W-2 went online again", () => {
  it.each(PEOPLE.map(([who, change]) => [guard(who !== LEFT), who, change] as const))(
    "%s%s: the first W-2, CORRECTED as it was posted last",
    async (_g, _w, change) => {
      const p = await ann(env);
      await give(env, p, "portal_notice");
      await goTo(env, 9);
      await addRuns(env, p, [JUNE]);
      await dailyRun(env, 9);
      await voidPay(env, p, JUNE);
      await dailyRun(env, 10);
      expect((await copiesOf(env, p)).map((r) => [r.method, r.corrected])).toEqual([
        ["portal_notice", false],
        ["portal_notice", true],
        ["portal_notice", true],
      ]);
      const id = await fileIt(env);
      await change(p);
      await goTo(env, 14);
      await addRuns(env, p, [JUNE]);
      await recompute(env as never, id);
      const shown = async () => {
        expect(await look(await nothing(env, () => download(env, p)))).toEqual(
          packetLook(p, { corrected: true }),
        );
        const mine = await myYear(p);
        expect(mine).toMatchObject({ ready: true, downloadable: true, corrected: true });
        expect(mine?.versions.filter((v) => v.current).map((v) => v.version)).toEqual([1]);
      };
      await shown();
      await voidPay(env, p, JUNE);
      await recompute(env as never, id);
      expect(await onRecord(env, id, p)).toEqual([512_347, 612_347, 512_347]);
      await shown();
    },
  );
});

describe("PAY-303 A. the download of somebody who is only in an earlier record", () => {
  /** Bob alone is in the second record; then she is paid `again`. */
  async function leftOut(p: Person, id: number, again: readonly FxRun[]): Promise<void> {
    await goTo(env, 14);
    await voidPay(env, p);
    await recompute(env as never, id);
    expect((await onRecord(env, id, p))[1]).toBeNull();
    await addRuns(env, p, again);
    await goTo(env, 15);
  }
  const AGAIN: [string, FxRun[]][] = [
    ["the first W-2", [MARCH]],
    ["the other one", BOTH],
  ];
  const CASES = AGAIN.flatMap(([pay, again]) =>
    PEOPLE.map(([who, change]) => [pay, who, again, change] as const),
  );
  beforeEach(async () => void (await electronic(env, "Bob Matches")));

  it.each(CASES.map(([pay, who, ...rest]) => [guard(who !== LEFT), pay, who, ...rest] as const))(
    "%stwo online, and her pay now makes %s; %s: the newest one online",
    async (_g, _p, _w, again, change) => {
      const [p, id] = await filedWithJune(posts);
      await change(p);
      await leftOut(p, id, again);
      await getsVersion(p, 2, CORRECTED);
    },
  );

  it.each(CASES)(
    "one online and a corrected one on paper, and her pay now makes %s; %s: the one online",
    async (_p, _w, again, change) => {
      const [p, id] = await filedWithJune((q) => givePaper(env, q.employeeId));
      await change(p);
      await leftOut(p, id, again);
      await getsVersion(p, 1, {});
    },
  );

  it.each(AGAIN)("only on paper, and her pay now makes %s: none", async (_p, again) => {
    const p = await ann(env);
    await give(env, p, "paper_handed");
    await leftOut(p, await fileIt(env), again);
    expect((await nothing(env, () => download(env, p))).statusCode).toBe(409);
    expect(await myYear(p)).toMatchObject({ downloadable: false, versions: [] });
  });
});

describe("PAY-303 A. the download, when no W-2 went online", () => {
  it.each([
    ["guard: nothing was given", null],
    ["only on paper", "paper_handed"],
    ["guard: only printed", "admin_print"],
  ] as const)("%s: none, whatever the record says", async (_n, how) => {
    const p = await ann(env);
    await notifiedYear(env);
    if (how) await give(env, p, how);
    const id = await fileIt(env);
    await goTo(env, 14);
    const none = async () => {
      expect((await nothing(env, () => download(env, p))).statusCode).toBe(409);
      expect((await nothing(env, () => pdf(env, myW2(1), p.session))).statusCode).toBe(409);
      expect(await myYear(p)).toMatchObject({ downloadable: false, versions: [] });
    };
    await addRuns(env, p, [JUNE]);
    await recompute(env as never, id);
    await none();
    await voidPay(env, p, JUNE);
    await none();
    await recompute(env as never, id);
    await none();
  });
});

// ------------------------------------------------------------------ 2. printed as filed

describe("PAY-303 A. printed as filed, then the record changed and changed back on that day", () => {
  /** Printed on the 15th with 5,123.47; recomputed to 6,123.47 and back. */
  async function printedThen(): Promise<{ p: Person; printId: number; closed: unknown }> {
    const p = await ann(env);
    await notifiedYear(env);
    const id = await fileIt(env);
    await goTo(env, 14);
    await addRuns(env, p, [JUNE]);
    await goTo(env, 15);
    const printId = await printed(env, p);
    expect((await openLink(env, p, printId)).statusCode, "before").toBe(200);
    await recompute(env as never, id);
    const closed = said(await nothing(env, () => openLink(env, p, printId)));
    await voidPay(env, p, JUNE);
    await recompute(env as never, id);
    expect(await onRecord(env, id, p)).toEqual([512_347, 612_347, 512_347]);
    return { p, printId, closed };
  }

  it("the link of the print stays closed, as after the first change", async () => {
    const { p, printId, closed } = await printedThen();
    expect(closed).toEqual([410, { error: "w2_print_ended" }]);
    expect(said(await nothing(env, () => openLink(env, p, printId)))).toEqual(closed);
  });

  it("guard: a print that was already handed over can still be marked", async () => {
    const { p, printId } = await printedThen();
    await given(env, p, printId, "2027-01-15");
    expect(await methodsOf(env, p)).toEqual(["paper_handed"]);
  });
});

// ------------------------------------------------------------------ 3. the mark of the copy on paper

describe("PAY-303 A. the copy on paper again, only with the mark it has", () => {
  const otherAndBack = async (p: Person, id: number, runs: readonly FxRun[]) => {
    await goTo(env, 14);
    await addRuns(env, p, [AUGUST]);
    await recompute(env as never, id);
    await voidPay(env, p, AUGUST);
    await recompute(env as never, id);
    expect(await onRecord(env, id, p)).toEqual([box1(runs), box1(runs) + 200_000, box1(runs)]);
    await goTo(env, 15);
  };

  it("hers has none, and another packet was opened and not given: neither printed nor marked", async () => {
    const p = await ann(env);
    await give(env, p, "paper_handed");
    await goTo(env, 10);
    await addRuns(env, p, [JUNE]);
    expect((await print(env, p)).statusCode, "the other packet").toBe(200);
    await voidPay(env, p, JUNE);
    const id = await fileIt(env);
    await otherAndBack(p, id, [MARCH]);
    expect(await differing(env, p)).toMatchObject({ recordChanged: true, canReprint: false });
    await bothRefuse(env, p);
  });

  it("guard: hers has none, and no other packet was opened: printed again without one", async () => {
    const p = await ann(env);
    await give(env, p, "paper_handed");
    const id = await fileIt(env);
    await otherAndBack(p, id, [MARCH]);
    await bothWork(env, p, {});
  });

  it("guard: hers says CORRECTED: printed again with it", async () => {
    const p = await ann(env);
    await give(env, p, "paper_handed");
    await goTo(env, 10);
    await addRuns(env, p, [JUNE]);
    await givePaper(env, p.employeeId);
    const id = await fileIt(env);
    await otherAndBack(p, id, BOTH);
    await bothWork(env, p, CORRECTED);
  });
});

// ------------------------------------------------------------------ every route and job

/** A copy she holds, and whether it went online. */
interface Copy {
  shows: Look;
  online: boolean;
}
interface Holding {
  name: string;
  /** Until the filing on the 12th. Filed is what her pay is then. */
  make(p: Person): Promise<unknown>;
  copies: Copy[];
  /** What is filed. */
  runs: FxRun[];
}
const FIRST: Look = {};
const thenJune = async (p: Person, second: (q: Person) => Promise<unknown>) => {
  await goTo(env, 10);
  await addRuns(env, p, [JUNE]);
  await second(p);
};
const byHand = (p: Person) => givePaper(env, p.employeeId);
const packet = async (p: Person) => expect((await print(env, p)).statusCode).toBe(200);
const HOLDINGS: Holding[] = [
  { name: "nothing", make: async () => undefined, copies: [], runs: [MARCH] },
  {
    name: "a packet that was opened, not given",
    make: (p) => give(env, p, "admin_print"),
    copies: [],
    runs: [MARCH],
  },
  {
    name: "one on paper",
    make: (p) => give(env, p, "paper_handed"),
    copies: [{ shows: FIRST, online: false }],
    runs: [MARCH],
  },
  {
    name: "one posted",
    make: (p) => give(env, p, "portal_notice"),
    copies: [{ shows: FIRST, online: true }],
    runs: [MARCH],
  },
  {
    name: "one downloaded",
    make: (p) => give(env, p, "employee_download"),
    copies: [{ shows: FIRST, online: true }],
    runs: [MARCH],
  },
  {
    name: "one on paper, and another packet was opened",
    make: async (p) => {
      await give(env, p, "paper_handed");
      await thenJune(p, packet);
      await voidPay(env, p, JUNE);
    },
    copies: [{ shows: FIRST, online: false }],
    runs: [MARCH],
  },
  {
    name: "one posted, and a corrected one posted",
    make: async (p) => {
      await give(env, p, "portal_notice");
      await thenJune(p, posts);
    },
    copies: [
      { shows: FIRST, online: true },
      { shows: CORRECTED, online: true },
    ],
    runs: BOTH,
  },
  {
    name: "one posted, and a corrected one on paper",
    make: async (p) => {
      await give(env, p, "portal_notice");
      await thenJune(p, byHand);
    },
    copies: [
      { shows: FIRST, online: true },
      { shows: CORRECTED, online: false },
    ],
    runs: BOTH,
  },
  {
    name: "one on paper, and a corrected one downloaded",
    make: async (p) => {
      await give(env, p, "paper_handed");
      await thenJune(p, downloads);
    },
    copies: [
      { shows: FIRST, online: false },
      { shows: CORRECTED, online: true },
    ],
    runs: BOTH,
  },
];
/** Her pay after the filing, and whether the worksheet is then stored; the 14th. */
type Turn = [string, (p: Person, id: number, filed: readonly FxRun[]) => Promise<unknown>];
const store = (id: number) => recompute(env as never, id);
/** From what was filed to the other of the two W-2s, or back. */
const swap = (p: Person, hasJune: boolean) =>
  hasJune ? voidPay(env, p, JUNE) : addRuns(env, p, [JUNE]);
const TURNS: Turn[] = [
  [
    "the record has the other W-2",
    async (p, id, filed) => {
      await swap(p, filed === BOTH);
      await store(id);
    },
  ],
  [
    "the record has the other W-2, and her pay is the filed one",
    async (p, id, filed) => {
      await swap(p, filed === BOTH);
      await store(id);
      await swap(p, filed !== BOTH);
    },
  ],
  [
    "the record went there and back",
    async (p, id, filed) => {
      await swap(p, filed === BOTH);
      await store(id);
      await swap(p, filed !== BOTH);
      await store(id);
    },
  ],
  [
    "the record has a third W-2",
    async (p, id) => {
      await addRuns(env, p, [AUGUST]);
      await store(id);
    },
  ],
];
/** The last copy is on paper, or the one online before the last is her W-2 of now. */
const decides = ({ copies }: Holding, turn: string): boolean => {
  const online = copies.filter((c) => c.online);
  return copies.at(-1)?.online === false || (online.length > 1 && turn === TURNS[0]?.[0]);
};
const SWEEP = HOLDINGS.flatMap((h) =>
  TURNS.map(([turn, make]) => [guard(!decides(h, turn)), h.name, turn, h, make] as const),
);

describe("PAY-303 A. every route and job, for somebody with two records", () => {
  /** A refusal, or a PDF of one of these copies. */
  async function onlyHeld(what: string, res: Res, copies: readonly Copy[], p: Person) {
    if (res.statusCode !== 200) {
      expect(res.statusCode, what).toBeGreaterThanOrEqual(400);
      expect(res.statusCode, what).toBeLessThan(500);
      return;
    }
    const shown = JSON.stringify(await look(res));
    const held = copies.map((c) => JSON.stringify(packetLook(p, c.shows)));
    expect(held.includes(shown), `${what}: a copy she holds`).toBe(true);
  }
  /** Figures and mark of every copy on record. */
  const marks = async (p: Person) =>
    new Set((await copiesOf(env, p)).map((r) => `${r.boxes_hash} ${r.corrected}`));
  /** Nothing with other figures or another mark is recorded, and no email about a W-2 goes out. */
  async function recordsNothingNew(what: string, p: Person, act: () => Promise<unknown>) {
    const before = { marks: await marks(p), mails: (await record(env, p)).mails };
    await act();
    expect({ marks: await marks(p), mails: (await record(env, p)).mails }, what).toEqual(before);
  }

  it.each(SWEEP)(
    "%sshe has %s; %s: a copy she holds, or none",
    async (_g, _h, _t, holding, turn) => {
      const { copies, runs } = holding;
      const online = copies.filter((c) => c.online);
      const p = await ann(env);
      await notifiedYear(env);
      await holding.make(p);
      const id = await fileIt(env);
      await goTo(env, 14);
      await turn(p, id, runs);
      await goTo(env, 15);

      // The owner.
      await recordsNothingNew("the packet", p, async () =>
        onlyHeld("the packet", await print(env, p), copies, p),
      );
      await recordsNothingNew("the mark", p, () => mark(env, p));
      for (const revision of [1, 2, 3]) {
        const res = await nothing(env, () => confirm(env, p, { revision, confirmed: ASK }));
        expect(errorOf(res)[0], "as filed").toBe(409);
      }
      // The employee.
      const own = async (who: string) => {
        await recordsNothingNew(`${who}: the download`, p, async () =>
          onlyHeld(`${who}: the download`, await download(env, p), online.slice(-1), p),
        );
        for (const n of [1, 2, 3]) {
          const res = await nothing(env, () => pdf(env, myW2(n), p.session));
          const wanted = online[n - 1];
          await onlyHeld(`${who}: version ${n}`, res, wanted ? [wanted] : [], p);
        }
      };
      await own("she works there");
      // The jobs.
      const jobs: [string, () => Promise<unknown>][] = [
        ["a late issue", () => lateIssue(p)],
        ["the daily step", () => dailyRun(env, 16)],
        ["the year run", () => notices(env.deps, "2027-01-17")],
      ];
      for (const [what, act] of jobs) await recordsNothingNew(what, p, act);
      // Her consent, and somebody who left.
      await withdraw(env, p);
      await own("she withdrew");
      await recordsNothingNew("a consent given again", p, () => agrees(env, p));
      await recordsNothingNew("the daily step after it", p, () => dailyRun(env, 18));
      await leaves(env, p, "2027-01-18");
      await recordsNothingNew("the packet, she left", p, async () =>
        onlyHeld("the packet, she left", await print(env, p), copies, p),
      );
      await recordsNothingNew("the mark, she left", p, () => mark(env, p));
      await own("she left");
      await recordsNothingNew("the daily step, she left", p, () => dailyRun(env, 19));
    },
  );
  const lateIssue = (p: Person) =>
    env.t.db.transaction((tx) =>
      furnishCorrectionIfNeeded(tx as never, env.t.config, p.employeeId, 2026, "2027-01-16"),
    );
});
