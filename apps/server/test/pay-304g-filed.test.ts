/**
 * PAY-304 item 3, PR 2 — filed years after saves on the page: they keep the
 * name and address of the filing date, are never asked about, and never show
 * a corrected copy as owed because of box c (rulings 4 and 43); and the copies
 * nobody can tell anything about (rulings 46, 49 and 51). A corrected copy
 * still owed when the year is filed goes out as in an open year (ruling 80;
 * more: pay-304g-filed-online.test.ts). Contract and
 * helpers: pay-304g-harness.ts. Independent test author, fail-first on
 * 900f324; the implementer may not edit this file. Synthetic data only.
 * "guard:" = green before the change too.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { annualTick } from "../src/payroll/scheduler.js";
import type { Env222 } from "./pay-222-harness.js";
import { consoleOf } from "./pay-222-p2-pr1-harness.js";
import { packet, pdf, w2Row } from "./pay-222-p2-pr2-harness.js";
import { furnRows, insertFrozen, insertRawFurnishing } from "./pay-223-harness.js";
import { givePaper } from "./pay-299-harness.js";
import { put } from "./pay-299b-harness.js";
import {
  BOX,
  boot304e,
  change,
  changedMails,
  daily,
  figuresOf,
  filedKeys,
  fileOn,
  given,
  goTo,
  hand,
  hashWith,
  type Label,
  listed,
  noAmountMoves,
  NY_RUN,
  NY_RUN_2025,
  onl,
  paper,
  type Person,
  prints,
  type Reasons,
  reset304e,
  save,
  sqlBox,
  stands,
  step,
  touch,
  w3Prints,
} from "./pay-304e-harness.js";
import {
  because,
  bodyOf,
  given as years,
  inYear,
  marks,
  readable,
  refuses,
  savePage,
  savesNothing,
} from "./pay-304g-harness.js";

let env: Env222;
beforeAll(async () => {
  env = await boot304e();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset304e(env));
noAmountMoves(() => env);

const MOVE = { address: "changed" } as const;
const TYPO = { address: "wrong" } as const;
const day = (d: number) => `2027-01-${String(d).padStart(2, "0")}T11:00:00Z`;
const DATE = (d: number) => day(d).slice(0, 10);
const FIRST = "portal_notice no key";

describe("rulings 43 and 56: several marked changes around the filing date, recorded on January 12", () => {
  // On file: A, from the 8th B, from the 10th C, from the 11th NB.
  // Olga and Pat have A, whose address was right and whose name was called wrong on the 11th.
  // Quinn has B, whose address was called wrong on the 10th; but filed on the 10th means
  // filed with the name that was called wrong on the 11th: Form W-2c (ruling 57).
  const FILED = [
    [7, "A", []],
    [8, "B", []],
    [9, "B", []],
    [10, "C", []],
    [11, "NB", ["Olga Online", "Pat Paper", "Quinn Quiet"]],
    [12, "NB", ["Olga Online", "Pat Paper", "Quinn Quiet"]],
  ] as [number, Label, string[]][];
  const RUNS = FILED.flatMap((c) =>
    ["at once", "after later saves"].flatMap((when) =>
      ["the list", "the forms"].map((look) => [...c, when, look] as const),
    ),
  );
  /** Until January 12, filed on January `d`. The daily job doesn't run, so nobody gets C. */
  async function setUp(d: number) {
    await goTo(env, day(5));
    const olga = await onl(env, "Olga Online");
    const pat = await paper(env, "Pat Paper");
    const quinn = await paper(env, "Quinn Quiet");
    await goTo(env, day(6));
    await daily(env);
    await hand(env, pat); // A
    await goTo(env, day(8));
    await savePage(env, "B", MOVE);
    await goTo(env, day(9));
    await hand(env, quinn); // B
    await goTo(env, day(10));
    await savePage(env, "C", TYPO); // B was wrong: asked for Quinn
    await goTo(env, day(11));
    await savePage(env, "NB", { name: "wrong" }); // the name is still the one given
    await goTo(env, day(12));
    return { id: await fileOn(env, DATE(d)), people: [olga, pat, quinn] as const };
  }
  async function forms(people: readonly Person[], box: Label, owedTo: string[]) {
    for (const p of people) {
      const holds = p.name === "Quinn Quiet" ? "B" : "A";
      expect([
        p.name,
        await prints(env, "packet", p),
        await prints(env, "version 1", p),
        await prints(env, "copy D", p),
      ]).toEqual([p.name, owedTo.includes(p.name) ? `${box} CORRECTED` : holds, holds, box]);
    }
    expect(await w3Prints(env)).toBe(box);
  }

  it.each(RUNS)(
    "filed on January %i: %s on the W-3 and Copy D; owed a corrected copy: %j; %s, %s",
    async (d, box, owedTo, when, look) => {
      const { id, people } = await setUp(d);
      const keys = await filedKeys(env, id);
      const said: object[] = [MOVE, TYPO, { name: "wrong" }];
      if (when === "after later saves") {
        await goTo(env, day(20));
        await savePage(env, "C");
        await savePage(env, "A");
        said.push({}, {});
      }
      await daily(env);
      if (look === "the forms") return forms(people, box, owedTo);
      await daily(env);
      for (const p of people) {
        const { corrected, owed, notKnown } = await listed(env, p);
        const owes = owedTo.includes(p.name);
        const onPaper = owes && p !== people[0]; // the job posted Olga's (ruling 80)
        expect([p.name, corrected, owed, notKnown]).toEqual([p.name, owes, onPaper, false]);
      }
      const online = owedTo.includes("Olga Online") ? [`portal_notice ${box} CORRECTED`] : [];
      expect(await given(env, people[0])).toEqual([FIRST, ...online]);
      expect(await changedMails(env, people[0])).toBe(online.length);
      expect(await filedKeys(env, id)).toEqual(keys);
      expect(await marks(env)).toEqual(said);
    },
  );

  it("a corrected copy that was given before the filing stands; the one that wasn't is still owed", async () => {
    await goTo(env, day(6));
    const [pat, ann] = [await paper(env, "Pat Paper"), await paper(env, "Ann Early")];
    for (const p of [pat, ann]) await hand(env, p);
    await goTo(env, day(8));
    await savePage(env, "B", TYPO);
    expect([(await listed(env, pat)).owed, (await listed(env, ann)).owed]).toEqual([true, true]);
    expect(await hand(env, pat)).toBe("B CORRECTED");
    await goTo(env, day(12));
    await fileOn(env, DATE(12));
    await daily(env);
    expect([(await listed(env, pat)).owed, (await listed(env, ann)).owed]).toEqual([false, true]);
    expect(await prints(env, "packet", pat)).toBe("B CORRECTED");
    expect(await prints(env, "packet", ann)).toBe("B CORRECTED");
    expect(await w3Prints(env)).toBe("B");
  });
});

describe("ruling 56: A was called wrong and B filed, before the corrected copies went out", () => {
  /** On the 6th they get A; on the 8th A is called wrong; `before` runs; recorded on the 12th. */
  async function filed(o: {
    on?: number;
    reasons?: Reasons;
    before?: (p: Person) => Promise<unknown>;
  }) {
    await goTo(env, day(5));
    const olga = await onl(env, "Olga Online");
    const pat = await paper(env, "Pat Paper");
    await goTo(env, day(6));
    await daily(env);
    await hand(env, pat);
    await goTo(env, day(8));
    await savePage(env, "B", o.reasons ?? TYPO);
    await o.before?.(olga);
    await o.before?.(pat);
    await goTo(env, day(12));
    await fileOn(env, DATE(o.on ?? 9));
    return [olga, pat] as const;
  }
  const row = async (p: Person) => {
    const { corrected, owed, notKnown } = await listed(env, p);
    // For the note above the list: owed because of the name or address.
    const { employerCorrectionOwed: why } = await w2Row(env, p.employeeId);
    return { corrected, owed, notKnown, why };
  };
  const OWED = { corrected: true, owed: true, notKnown: false, why: true };
  const NOT_OWED = { corrected: false, owed: false, notKnown: false, why: undefined };
  const SETTLED = { ...NOT_OWED, corrected: true };
  /** Ruling 80: the job posted one corrected copy, as filed, with one mail. */
  async function postedAsFiled(olga: Person): Promise<void> {
    expect(await row(olga)).toEqual(SETTLED);
    const online = (await given(env, olga)).filter((g) => g.startsWith("portal_notice"));
    expect(online).toEqual([FIRST, "portal_notice B CORRECTED"]);
    expect(await changedMails(env, olga)).toBe(1);
    expect(await prints(env, "download", olga)).toBe("B CORRECTED");
    expect(await prints(env, "my version 1", olga)).toBe("A");
  }

  it("(1) owed, online and on paper; the job posts the online one once, as filed; on paper it shows B with CORRECTED; off the list once marked as given", async () => {
    const people = await filed({
      // Before the filing: owed as ever, without the flag of a filed year.
      before: async (p) => expect(await row(p)).toEqual({ ...OWED, why: undefined }),
    });
    const [olga, pat] = people;
    expect([await row(olga), await row(pat)]).toEqual([OWED, OWED]);
    await daily(env);
    await daily(env);
    await postedAsFiled(olga);
    expect(await row(pat)).toEqual(OWED);
    expect((await given(env, pat)).length).toBe(2);
    expect(await prints(env, "packet", pat)).toBe("B CORRECTED");
    // Printed, not handed over yet.
    expect(await row(pat)).toEqual(OWED);
    expect(await hand(env, pat)).toBe("B CORRECTED");
    expect((await listed(env, pat)).owed).toBe(false);
    for (const p of people) {
      expect([p.name, await prints(env, "version 1", p)]).toEqual([p.name, "A"]);
      expect([p.name, await prints(env, "copy D", p)]).toEqual([p.name, "B"]);
    }
    await daily(env);
    expect([(await listed(env, olga)).owed, (await listed(env, pat)).owed]).toEqual([false, false]);
    await postedAsFiled(olga);
    expect(await w3Prints(env)).toBe("B");
  });

  it("ruling 66: until the corrected copy is posted, the employee's own download shows the W-2 they were given, and nothing counts as posted; then the corrected one", async () => {
    const [olga] = await filed({});
    const posted = async () =>
      (await given(env, olga)).filter((g) => g.startsWith("portal_notice"));
    expect(await prints(env, "download", olga)).toBe("A");
    expect(await row(olga)).toEqual(OWED); // looking at it settles nothing
    expect(await prints(env, "packet", olga)).toBe("B CORRECTED");
    expect(await prints(env, "download", olga)).toBe("A"); // printed, not posted
    expect([await row(olga), await posted()]).toEqual([OWED, [FIRST]]);
    await daily(env);
    await postedAsFiled(olga);
    await daily(env);
    await postedAsFiled(olga);
  });

  it("(2) printed before the filing: online the job still posts it; on paper it is owed until it is marked as given after the filing", async () => {
    const people = await filed({
      before: async (p) => expect(await prints(env, "packet", p)).toBe("B CORRECTED"),
    });
    const [olga, pat] = people;
    expect([await row(olga), await row(pat)]).toEqual([OWED, OWED]);
    await daily(env);
    await postedAsFiled(olga);
    expect(await row(pat)).toEqual(OWED);
    await givePaper(env, pat.employeeId);
    expect((await listed(env, pat)).owed).toBe(false);
    expect(await prints(env, "packet", pat)).toBe("B CORRECTED");
  });

  it("(3) then a move to C: still owed, and what is posted and printed shows B, as filed", async () => {
    const people = await filed({});
    const [olga, pat] = people;
    await goTo(env, day(14));
    await savePage(env, "C"); // not asked: the year is filed
    expect([await row(olga), await row(pat)]).toEqual([OWED, OWED]);
    await daily(env);
    await postedAsFiled(olga);
    expect(await row(pat)).toEqual(OWED);
    expect(await hand(env, pat)).toBe("B CORRECTED");
    expect((await listed(env, pat)).owed).toBe(false);
    expect(await w3Prints(env)).toBe("B");
  });

  it("(4) A is called wrong only after the filing date, on a day before it was recorded: not owed", async () => {
    await goTo(env, day(6));
    const pat = await paper(env, "Pat Paper");
    await hand(env, pat);
    await goTo(env, day(11));
    await savePage(env, "B", TYPO);
    await goTo(env, day(12));
    await fileOn(env, DATE(10)); // A was on file
    await daily(env);
    expect(await row(pat)).toEqual(NOT_OWED);
    expect(await prints(env, "packet", pat)).toBe("A");
    expect(await w3Prints(env)).toBe("A");
  });

  it("(4b) moved to B before the filing date, and B called wrong after it: neither holder is owed one", async () => {
    await goTo(env, day(5));
    const [pat, quinn] = [await paper(env, "Pat Paper"), await paper(env, "Quinn Quiet")];
    await hand(env, pat); // A
    await goTo(env, day(7));
    await savePage(env, "B", MOVE);
    await hand(env, quinn); // B
    await goTo(env, day(10));
    await savePage(env, "C", TYPO);
    await goTo(env, day(12));
    await fileOn(env, DATE(8)); // B
    await daily(env);
    expect([await row(pat), await row(quinn)]).toEqual([NOT_OWED, NOT_OWED]);
    expect([await prints(env, "packet", pat), await prints(env, "packet", quinn)]).toEqual([
      "A",
      "B",
    ]);
  });

  it("(5) filed with a date before the save, so A was filed: not owed", async () => {
    const people = await filed({ on: 7 });
    await daily(env);
    for (const p of people) {
      expect([p.name, await row(p)]).toEqual([p.name, NOT_OWED]);
      expect(await prints(env, "packet", p)).toBe("A");
    }
    expect(await w3Prints(env)).toBe("A");
  });

  it("ruling 57: the address was filed right, but the name as filed is called wrong between the filing date and its recording: not owed", async () => {
    await goTo(env, day(6));
    const pat = await paper(env, "Pat Paper");
    await hand(env, pat);
    await goTo(env, day(8));
    await savePage(env, "B", TYPO);
    await goTo(env, day(10));
    await savePage(env, "NB", { name: "wrong" });
    await goTo(env, day(12));
    await fileOn(env, DATE(9));
    await daily(env);
    expect(await row(pat)).toEqual(NOT_OWED);
    expect(await prints(env, "packet", pat)).toBe("A"); // no CORRECTED copy with a wrong name
    expect(await w3Prints(env)).toBe("B");
  });

  it("ruling 57: the same, called wrong after the recording, because of an open 2025 W-2: owed until then, not after", async () => {
    await goTo(env, day(6));
    const pat = await paper(env, "Pat Paper", [NY_RUN_2025, NY_RUN]);
    for (const year of [2025, 2026]) await hand(env, pat, year);
    await goTo(env, day(8));
    await savePage(env, "B", TYPO);
    await goTo(env, day(12));
    await fileOn(env, DATE(9));
    expect(await row(pat)).toEqual(OWED);
    await goTo(env, day(14));
    await savePage(env, "NB", { name: "wrong" });
    await daily(env);
    expect(await row(pat)).toEqual(NOT_OWED);
    expect(await prints(env, "packet", pat)).toBe("A");
    expect((await listed(env, pat, 2025)).owed).toBe(true); // that year is open
  });

  it("ruling 58: printed after the filing date but before its recording, with a newer address: a reprint shows the one as filed; off the list once marked as given", async () => {
    await goTo(env, day(6));
    const pat = await paper(env, "Pat Paper");
    await hand(env, pat);
    await goTo(env, day(8));
    await savePage(env, "B", TYPO);
    await goTo(env, day(10));
    await savePage(env, "C"); // nobody has B
    expect(await prints(env, "packet", pat)).toBe("C CORRECTED");
    await goTo(env, day(12));
    await fileOn(env, DATE(9)); // B
    await daily(env);
    expect(await row(pat)).toEqual(OWED);
    expect(await prints(env, "packet", pat)).toBe("B CORRECTED");
    expect(await row(pat)).toEqual(OWED);
    expect(await hand(env, pat)).toBe("B CORRECTED");
    expect((await listed(env, pat)).owed).toBe(false);
    expect(await w3Prints(env)).toBe("B");
  });

  it("a move, not a mistake: not owed", async () => {
    const people = await filed({ reasons: MOVE });
    await daily(env);
    for (const p of people) expect([p.name, await row(p)]).toEqual([p.name, NOT_OWED]);
  });

  it("a W-2 that is not known, and the value of then called wrong: flagged, not owed", async () => {
    await goTo(env, day(5));
    const pat = await paper(env, "Pat Paper");
    await hand(env, pat);
    await change(env, "B"); // the previous release
    await goTo(env, day(8));
    await savePage(env, "C", TYPO);
    await goTo(env, day(12));
    await fileOn(env, DATE(9));
    await daily(env);
    expect(await listed(env, pat)).toEqual(stands(true));
    expect(await prints(env, "packet", pat)).toBe("C");
  });
});

describe("2025 filed and 2026 open, one save", () => {
  it.each([
    ["a mistake", "wrong", true, "B CORRECTED"],
    ["a move", "changed", false, "A"],
  ] as const)(
    "%s: only 2026 is asked about; 2025 keeps its W-2, W-3 and Copy D",
    async (_n, address, owed, holds) => {
      await goTo(env, day(6));
      const pat = await paper(env, "Pat Paper", [NY_RUN_2025, NY_RUN]);
      for (const year of [2025, 2026]) await hand(env, pat, year);
      const id = await fileOn(env, DATE(6), 2025);
      const keys = await filedKeys(env, id);
      await goTo(env, day(9));
      const res = await savesNothing(env, () => put(env, bodyOf("B")));
      const w2sGiven = [years(2025, 1, true), years(2026)];
      await refuses(env, res, { address: readable(inYear()) }, w2sGiven);
      expect(await savePage(env, "B", { address })).toMatchObject({
        company: { w2sGiven },
        employerChanged: { name: false, address: true },
      });
      await daily(env);
      await daily(env);
      expect(await listed(env, pat, 2025)).toEqual(stands());
      expect((await listed(env, pat, 2026)).owed).toBe(owed);
      expect([
        await prints(env, "copy D", pat, { year: 2025 }),
        await prints(env, "packet", pat, { year: 2025 }),
        await prints(env, "copy D", pat),
        await prints(env, "packet", pat),
      ]).toEqual(["A", "A", "B", holds]);
      expect(await filedKeys(env, id)).toEqual(keys);
    },
  );

  it("a filed year and a W-2 that is not known in the open one: the filed year isn't in the question", async () => {
    await goTo(env, day(6));
    const pat = await paper(env, "Pat Paper", [NY_RUN_2025, NY_RUN]);
    for (const year of [2025, 2026]) await hand(env, pat, year);
    await fileOn(env, DATE(6), 2025);
    await change(env, "C"); // the previous release
    await refuses(
      env,
      await savesNothing(env, () => put(env, bodyOf("B"))),
      { address: readable(inYear({ employees: 0, notKnown: 1 })) },
      [years(2025, 1, true), years(2026)],
    );
  });
});

describe("ruling 51: what a copy shows can't be worked out", () => {
  it("changed past the page after the last save, in a year filed for a date before that save: not known, the forms as filed", async () => {
    await goTo(env, day(5));
    const [pat, ann] = [await paper(env, "Pat Paper"), await paper(env, "Ann Early")];
    await goTo(env, day(6));
    await change(env, "B");
    await hand(env, pat); // B
    await goTo(env, day(12));
    const id = await fileOn(env, DATE(5)); // A
    expect(await filedKeys(env, id)).toEqual(["1 A", "1 A"]);
    expect(await listed(env, pat)).toEqual(stands());
    expect(await prints(env, "packet", pat)).toBe("B");
    await sqlBox(env, BOX.C);
    await daily(env);
    expect(await listed(env, pat)).toEqual(stands(true));
    for (const place of ["packet", "version 1", "copy D"] as const) {
      expect([place, await prints(env, place, pat)]).toEqual([place, "A"]);
    }
    expect(await w3Prints(env)).toBe("A");
    expect(await prints(env, "packet", ann)).toBe("A");
  });
});

/** The figures of every copy given to `p` no longer fit their hash. */
async function damage(p: Person): Promise<void> {
  await env.t.pglite.exec(`
    ALTER TABLE w2_furnished_figures DISABLE TRIGGER USER;
    UPDATE w2_furnished_figures SET figures = jsonb_set(figures, '{box1Cents}', '1')
     WHERE employee_id = ${p.employeeId};
    ALTER TABLE w2_furnished_figures ENABLE TRIGGER USER;`);
}
/** Two daily jobs; the fixed line about the damaged copy is all they may say (ruling 47). */
async function dailyDamaged(): Promise<void> {
  for (let i = 0; i < 2; i += 1) {
    await step(env);
    const lines = await consoleOf(() => annualTick(env.deps));
    const said = lines.filter((l) => /fail(ed|ure)?\b(?!"?:\s*0)/i.test(l));
    expect(said.length).toBeGreaterThan(0);
    for (const l of said) expect(l).toContain("frozen figures failed the integrity check");
    await touch(env);
  }
}
const recorded = async (p: Person): Promise<number> =>
  (await furnRows(env as never, p.employeeId, 2026)).length;
/** [corrected, owed, the answer to a print, copies recorded] after the daily jobs. */
const held = async (p: Person) => {
  await dailyDamaged();
  const row = await listed(env, p);
  const file = await pdf(env, packet(p.employeeId));
  return [row.corrected, row.owed, file.statusCode, await recorded(p)];
};

describe("ruling 46: the figures of a given copy are damaged", () => {
  it("a copy with its own address, and the original is on file again: held, never corrected", async () => {
    const [pat, newt] = [await paper(env, "Pat Paper"), await paper(env, "Newt First")];
    await hand(env, pat);
    await savePage(env, "B", MOVE);
    await hand(env, newt); // B, with the key
    await savePage(env, "A", MOVE);
    expect(await listed(env, newt)).toEqual(stands());
    await damage(newt);
    expect(await held(newt)).toEqual([false, false, 409, 2]);
    expect(await listed(env, pat)).toEqual(stands());
    expect(await prints(env, "packet", pat)).toBe("A");
    await mend(newt);
  });

  it("the same with the first copy, whose value was called wrong: held, not corrected from figures nobody can check", async () => {
    const [olga, pat] = [await onl(env, "Olga Online"), await paper(env, "Pat Paper")];
    await daily(env);
    await hand(env, pat);
    await damage(olga);
    await savePage(env, "B", TYPO);
    await dailyDamaged();
    expect([await changedMails(env, olga), await recorded(olga)]).toEqual([0, 1]);
    const row = await listed(env, olga);
    expect([row.corrected, row.owed]).toEqual([false, false]);
    expect((await pdf(env, packet(olga.employeeId))).statusCode).toBe(409);
    expect((await listed(env, pat)).owed).toBe(true); // the other one is
    await mend(olga);
  });

  it("the question counts it as not known: nobody can tell what it shows", async () => {
    const [pat, quinn] = [await paper(env, "Pat Paper"), await paper(env, "Quinn Quiet")];
    await hand(env, pat);
    await savePage(env, "B", MOVE);
    await hand(env, quinn);
    await damage(quinn);
    await refuses(
      env,
      await savesNothing(env, () => put(env, bodyOf("C"))),
      { address: readable(inYear({ employees: 0, notKnown: 1 })) },
      [years(2026, 2)],
    );
    await mend(quinn);
  });

  /** Before the amounts are compared at the end of the test. */
  async function mend(p: Person): Promise<void> {
    const right = figuresOf(p, null).box1Cents;
    await env.t.pglite.exec(`
      ALTER TABLE w2_furnished_figures DISABLE TRIGGER USER;
      UPDATE w2_furnished_figures SET figures = jsonb_set(figures, '{box1Cents}', '${right}')
       WHERE employee_id = ${p.employeeId};
      ALTER TABLE w2_furnished_figures ENABLE TRIGGER USER;`);
  }
});

describe("ruling 49: a W-2 of the one-time backfill, then a move on the page", () => {
  /** Recorded on January 20, 2027; given on an unknown day from January 1 on. */
  async function backfilled(pat: Person): Promise<void> {
    const figures = figuresOf(pat, null);
    const row = {
      employeeId: pat.employeeId,
      taxYear: 2026,
      hash: hashWith(pat.employeeId, 2026, figures),
    };
    await insertFrozen(env as never, { ...row, version: 2, figures, box15: null });
    const at = "2027-01-20T09:00:00Z";
    await insertRawFurnishing(env as never, { ...row, method: "backfill", at });
    await goTo(env, "2027-01-20T10:00:00Z");
  }

  it("moved in December, before the W-2 could be given: a reprint shows that address, not the older one", async () => {
    const pat = await paper(env, "Pat Paper");
    await goTo(env, "2026-12-10T09:00:00Z");
    await save(env, "B");
    await backfilled(pat);
    await savePage(env, "C", MOVE);
    await daily(env);
    expect(await listed(env, pat)).toEqual(stands());
    expect([await prints(env, "packet", pat), await prints(env, "version 1", pat)]).toEqual([
      "B",
      "B",
    ]);
  });

  it.each([
    ["a move", MOVE],
    ["a mistake", TYPO],
  ] as const)(
    "changed between January 1 and the backfill, then %s: not known, and it prints what is on file",
    async (_n, reasons) => {
      const pat = await paper(env, "Pat Paper");
      await goTo(env, "2027-01-10T09:00:00Z");
      await save(env, "B");
      await backfilled(pat);
      const res = await savesNothing(env, () => put(env, bodyOf("C")));
      const { ask } = res.json() as { ask: Record<string, unknown> };
      expect(ask.address).toEqual(readable(inYear({ employees: 0, notKnown: 1 })));
      const ok = await put(env, bodyOf("C", await because(env, reasons)));
      expect(ok.statusCode, ok.body).toBe(200);
      await daily(env);
      expect(await listed(env, pat)).toEqual(stands(true));
      expect(await prints(env, "packet", pat)).toBe("C");
    },
  );

  it("a marked move between January 1 and the backfill: not known; never the address of before it", async () => {
    const [pat, quinn] = [await paper(env, "Pat Paper"), await paper(env, "Quinn Quiet")];
    await goTo(env, "2027-01-05T09:00:00Z");
    await hand(env, quinn);
    await goTo(env, "2027-01-10T09:00:00Z");
    await savePage(env, "B", MOVE);
    await backfilled(pat);
    await daily(env);
    expect((await listed(env, pat)).notKnown).toBe(true);
    expect(await prints(env, "packet", pat)).toBe("B");
    expect(await listed(env, quinn)).toEqual(stands());
  });
});
