/**
 * PAY-304 item 3, PR 1 — design section 7: a filed year keeps box c of the
 * filing date on the W-3, Copy D and reprints, also after changes without a
 * reason; a corrected worksheet keeps it; an unknown one is said, not stored.
 * Contract and helpers: pay-304e-harness.ts. Independent test author,
 * fail-first on bfd303a; the implementer may not edit this file. Synthetic
 * data only. "guard:" = green before the change too.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Env222 } from "./pay-222-harness.js";
import { filedRows, recompute } from "./pay-236-harness.js";
import { loseSaves, pastTheGuard } from "./pay-299b-harness.js";
import {
  asSaved,
  BOX,
  boot304e,
  change,
  changedMails,
  daily,
  figuresOf,
  filedAudit,
  filedKeys,
  filedNotKnown,
  fileOn,
  given,
  goTo,
  hand,
  hashWith,
  insertEvent,
  type Label,
  listed,
  localDay,
  moreWages,
  newBaseline,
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
  voidJune,
  w3Prints,
} from "./pay-304e-harness.js";

let env: Env222;
beforeAll(async () => {
  env = await boot304e();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset304e(env));
noAmountMoves(() => env);

const MOVE = { address: "changed" } as const;
const TYPO = { address: "wrong" } as const;
const day = (d: number, time = "11:00") => `2027-01-${String(d).padStart(2, "0")}T${time}:00Z`;
const DATE = (d: number) => day(d).slice(0, 10);

/** The W-3 and everyone's Copy D. */
async function filingPrints(box: Label, people: readonly Person[]): Promise<void> {
  expect(["W-3", await w3Prints(env)]).toEqual(["W-3", box]);
  for (const p of people) {
    expect([p.name, await prints(env, "copy D", p)]).toEqual([p.name, box]);
  }
}

describe("the change is made late on January 8 (January 9 in the company's time zone), the filing recorded on the 12th", () => {
  /** [filed on, box c as filed, what a W-2 given on the 6th prints, its key when marked, unmarked] */
  const DATES = [
    [8, "A", "no key", "A"],
    [9, "B", "B", "no key"],
    [10, "B", "B", "no key"],
  ] as const;
  const CHANGED = [
    ["a move", MOVE],
    ["a wrong address", TYPO],
    ["no reason", undefined],
  ] as [string, Reasons | undefined][];
  const cases = CHANGED.flatMap(([n, reasons]) =>
    DATES.map(([d, box, marked, unmarked]) => ({
      n,
      reasons,
      d,
      box: box as Label,
      key: reasons ? marked : unmarked,
    })),
  );

  it.each(cases)("$n, filed on January $d: $box", async ({ reasons, d, box, key }) => {
    await goTo(env, day(6));
    const [pat, newt] = [await paper(env, "Pat Paper"), await paper(env, "Newt First")];
    await hand(env, pat);
    await goTo(env, day(8, "23:30"));
    await save(env, "B", reasons);
    await goTo(env, day(12));
    const id = await fileOn(env, DATE(d));
    expect(await filedKeys(env, id)).toEqual([`1 ${key}`, `1 ${key}`]);
    expect(await filedNotKnown(env, id)).toBe(false);

    // Ruling 56: called wrong before the filing date, and filed right.
    const wrong = reasons === TYPO && d > 8;
    const check = async () => {
      await daily(env);
      await filingPrints(box, [pat, newt]);
      expect(await prints(env, "version 1", pat)).toBe(reasons ? "A" : box);
      const row = await listed(env, pat);
      expect([row.corrected, row.owed, row.current]).toEqual([wrong, wrong, wrong ? 0 : 1]);
      // Ruling 37: also when it was filed for a date before the change.
      expect(row.notKnown).toBe(!reasons);
      // No job corrects a filed year.
      expect(await given(env, pat)).toEqual(["admin_print no key", "paper_handed no key"]);
    };
    await check();
    // Later saves touch nothing in the filed year.
    await goTo(env, day(14));
    await save(env, "NB", { name: "changed", address: "wrong" });
    await check();

    expect(await prints(env, "packet", newt)).toBe(box);
    const holds = wrong ? "B CORRECTED" : reasons ? "A" : box;
    expect(await prints(env, "packet", pat)).toBe(holds);
    expect(await filedKeys(env, id)).toEqual([`1 ${key}`, `1 ${key}`]);
  });
});

it("guard: nothing changed: filed without a key, nothing added to the audit event", async () => {
  const pat = await paper(env, "Pat Paper");
  await hand(env, pat);
  const id = await fileOn(env, localDay());
  expect(await filedKeys(env, id)).toEqual(["1 no key"]);
  expect(await filedNotKnown(env, id)).toBe(false);
  await filingPrints("A", [pat]);
});

describe("changed after the filing was recorded", () => {
  const reasonsGiven = [
    ["a move", MOVE],
    ["a mistake found later", TYPO],
    ["no reason", undefined],
  ] as [string, Reasons | undefined][];
  it.each(
    reasonsGiven.flatMap(([what, reasons]) =>
      ["online", "on paper"].map((how) => ({ what, reasons, how })),
    ),
  )(
    "$what, on the same day, W-2 given $how: the filed year keeps its box c, no new W-2, no mail",
    async ({ reasons, how }) => {
      const isOnline = how === "online";
      const p = isOnline ? await onl(env, "Olga Online") : await paper(env, "Pat Paper");
      await daily(env);
      if (!isOnline) await hand(env, p);
      const today = localDay();
      await goTo(env, `${today}T06:00:00Z`);
      const id = await fileOn(env, today);
      await change(env, "NB", reasons && { name: "wrong", ...reasons });
      expect(localDay()).toBe(today);
      for (let i = 0; i < 2; i += 1) {
        await daily(env);
        await filingPrints("A", [p]);
        expect(await prints(env, isOnline ? "download" : "packet", p)).toBe("A");
        await change(env, "C", { name: "wrong", address: "wrong" });
      }
      expect(await given(env, p)).toEqual(
        isOnline
          ? ["portal_notice no key", "employee_download no key"]
          : ["admin_print no key", "paper_handed no key"],
      );
      if (isOnline) expect(await changedMails(env, p)).toBe(0);
      const row = await listed(env, p);
      expect([row.corrected, row.owed]).toEqual([false, false]);
      expect(await filedNotKnown(env, id)).toBe(false);
    },
  );
});

describe("copies given before the filing was recorded", () => {
  it("corrected to B, then filed with a date before the change: the corrected copy stands, the filing shows A", async () => {
    await goTo(env, day(6));
    const pat = await paper(env, "Pat Paper");
    const ann = await paper(env, "Ann Early");
    for (const p of [pat, ann]) await hand(env, p);
    await goTo(env, day(8));
    await change(env, "B", TYPO);
    expect(await hand(env, pat)).toBe("B CORRECTED");
    await goTo(env, day(12));
    await fileOn(env, DATE(7));
    await daily(env);
    await filingPrints("A", [pat, ann]);
    expect(await listed(env, pat)).toEqual(
      expect.objectContaining({ corrected: true, owed: false, current: 2 }),
    );
    expect(await prints(env, "packet", pat)).toBe("B CORRECTED");
    // Ann has what was filed.
    expect(await listed(env, ann)).toEqual(stands());
    expect(await prints(env, "packet", ann)).toBe("A");
  });
});

it("ruling 37: given with A, changed without a reason, reprinted with B, then filed for a date before the change: the flag stays, and it prints A as filed", async () => {
  await goTo(env, day(6));
  const pat = await paper(env, "Pat Paper");
  await hand(env, pat);
  await goTo(env, day(8));
  await change(env, "B");
  expect(await prints(env, "packet", pat)).toBe("B"); // no record says so
  await goTo(env, day(12));
  const id = await fileOn(env, DATE(7));
  await daily(env);
  expect(await listed(env, pat)).toEqual(stands(true));
  for (const place of ["packet", "version 1"] as const) {
    expect([place, await prints(env, place, pat)]).toEqual([place, "A"]);
  }
  await filingPrints("A", [pat]);
  expect(await filedNotKnown(env, id)).toBe(false);
  expect(await given(env, pat)).toEqual(["admin_print no key", "paper_handed no key"]);
});

describe("filed by an earlier release, which wrote no key", () => {
  /** Filed for January 7, recorded on the 12th; the change of the 9th was made on the page of v1.41.0. */
  async function filedByOldImage(): Promise<{ id: number; pat: Person }> {
    await goTo(env, day(6));
    const pat = await paper(env, "Pat Paper");
    await hand(env, pat);
    await goTo(env, day(9));
    // The event gets its place in the log now, and its content after the filing:
    // the app under test then records what v1.41.0 recorded.
    await env.t.pglite.query(
      `INSERT INTO audit_events (actor_id, action, entity, entity_id, created_at)
       VALUES ('synthetic', 'synthetic.place', 'company', $1, $2)`,
      [String(env.companyId), new Date().toISOString()],
    );
    await goTo(env, day(12));
    const id = await fileOn(env, DATE(7));
    await env.t.pglite.query(
      `UPDATE audit_events SET action = 'company.update', before = $1::jsonb, after = $2::jsonb
        WHERE action = 'synthetic.place'`,
      [JSON.stringify(asSaved(BOX.A)), JSON.stringify(asSaved(BOX.B))],
    );
    await sqlBox(env, BOX.B);
    return { id, pat };
  }

  it("box c of the filing date comes from the log", async () => {
    const { id, pat } = await filedByOldImage();
    await daily(env);
    expect(await filedKeys(env, id)).toEqual(["1 no key"]);
    await filingPrints("A", [pat]);
    expect(await prints(env, "packet", pat)).toBe("A");
    expect(await filedNotKnown(env, id)).toBe(false);
    const row = await listed(env, pat);
    expect([row.corrected, row.owed]).toEqual([false, false]);
  });

  it("the log doesn't fit together around that date: the value on file, and it is said", async () => {
    const { id, pat } = await filedByOldImage();
    await goTo(env, day(5)); // a save before the filing date that ended with C
    await insertEvent(env, { before: asSaved(BOX.N), after: asSaved(BOX.C) });
    await pastTheGuard(env, () =>
      env.t.pglite.exec(
        `UPDATE audit_events SET id = -1 WHERE action = 'company.update' AND before ->> 'legalName' = '${BOX.N.name}'`,
      ),
    );
    await goTo(env, day(13));
    await daily(env);
    expect(await filedNotKnown(env, id)).toBe(true);
    await filingPrints("B", [pat]);
    const row = await listed(env, pat);
    expect([row.corrected, row.owed, row.notKnown]).toEqual([false, false, true]);
  });
});

it("box c of the filing date is not known: recorded all the same, no value stored, and it is said", async () => {
  await goTo(env, day(5));
  await save(env, "B");
  await goTo(env, day(6));
  const pat = await paper(env, "Pat Paper");
  await hand(env, pat);
  await sqlBox(env, BOX.C); // past the page
  await goTo(env, day(9));
  await save(env, "NB", { name: "changed", address: "wrong" });
  await goTo(env, day(12));
  const id = await fileOn(env, DATE(7));
  const figures = (await filedRows(env as never, id)).map((r) => r.figures);
  expect(figures.map((f) => "employer" in f)).toEqual([false]);
  expect(await filedNotKnown(env, id)).toBe(true);
  await daily(env);
  await filingPrints("NB", [pat]);
  const row = await listed(env, pat);
  expect([row.corrected, row.owed, row.notKnown]).toEqual([false, false, true]);
  // Still the value on file, as before this release.
  await goTo(env, day(15));
  await save(env, "A", { name: "changed", address: "changed" });
  await filingPrints("A", [pat]);
  expect(await filedNotKnown(env, id)).toBe(true);
});

describe("the audit event of the filing says where box c came from", () => {
  it("a value from before a later change: earlier", async () => {
    await goTo(env, day(6));
    await paper(env, "Pat Paper");
    await goTo(env, day(9));
    await save(env, "B");
    await goTo(env, day(12));
    expect(await filedAudit(env, await fileOn(env, DATE(7)))).toBe("earlier");
  });

  it("not known", async () => {
    await goTo(env, day(5));
    await paper(env, "Pat Paper");
    await save(env, "B");
    await sqlBox(env, BOX.C);
    await goTo(env, day(12));
    expect(await filedAudit(env, await fileOn(env, DATE(7)))).toBe("not_known");
  });
});

describe("the worksheet of a filed year is corrected", () => {
  async function filedWithA(): Promise<{ id: number; pat: Person }> {
    await goTo(env, day(6));
    const pat = await paper(env, "Pat Paper");
    await goTo(env, day(9));
    await save(env, "B");
    await goTo(env, day(12));
    const id = await fileOn(env, DATE(7));
    expect(await filedKeys(env, id)).toEqual(["1 A"]);
    return { id, pat };
  }

  it("the next revision keeps the box c of the first", async () => {
    const { id, pat } = await filedWithA();
    await moreWages(env, pat);
    await recompute(env as never, id);
    await newBaseline(env);
    expect(await filedKeys(env, id)).toEqual(["1 old A", "2 A"]);
    await filingPrints("A", [pat]);
  });

  it("a change of box c alone writes no revision, before or after a correction without a change", async () => {
    const { id, pat } = await filedWithA();
    await goTo(env, day(14));
    await save(env, "NB", { name: "wrong", address: "wrong" });
    await recompute(env as never, id);
    expect(await filedKeys(env, id)).toEqual(["1 A"]);
    await filingPrints("A", [pat]);
  });

  it("a second revision without the key, written by v1.41.0: revision 1 still says it", async () => {
    const { id, pat } = await filedWithA();
    await moreWages(env, pat);
    const figures = figuresOf(pat, null);
    await env.t.pglite.query(
      `INSERT INTO w2_filed_figures (filing_id, revision, employee_id, tax_year, hash_version,
         boxes_hash, figures, worksheet_hash, source, legal_name, ssn_status, ein_status, ein_ciphertext)
       SELECT filing_id, 2, employee_id, tax_year, hash_version, $2, $3::jsonb, worksheet_hash,
              'corrected', legal_name, ssn_status, ein_status, ein_ciphertext
         FROM w2_filed_figures WHERE filing_id = $1`,
      [id, hashWith(pat.employeeId, 2026, figures), JSON.stringify(figures)],
    );
    await voidJune(env, pat);
    await newBaseline(env);
    await filingPrints("A", [pat]);
    expect(await filedNotKnown(env, id)).toBe(false);
    // Not only the log says it: the rows are enough.
    await loseSaves(env);
    await filingPrints("A", [pat]);
    expect(await filedNotKnown(env, id)).toBe(false);
  });
});

describe("two years at once", () => {
  it("2025 filed, 2026 open, one save with a mistake: only 2026 is corrected", async () => {
    await goTo(env, day(6));
    const pat = await paper(env, "Pat Paper", [NY_RUN_2025, NY_RUN]);
    for (const year of [2025, 2026]) await hand(env, pat, year);
    await fileOn(env, DATE(6), 2025);
    await goTo(env, day(9));
    await save(env, "B", TYPO);
    await daily(env);
    expect([await listed(env, pat, 2025), (await listed(env, pat, 2026)).owed]).toEqual([
      stands(),
      true,
    ]);
    expect([
      await prints(env, "copy D", pat, { year: 2025 }),
      await prints(env, "packet", pat, { year: 2025 }),
      await prints(env, "copy D", pat),
      await prints(env, "packet", pat),
    ]).toEqual(["A", "A", "B", "B CORRECTED"]);
  });

  it.each([
    ["December 31", "2026-12-31T22:30:00Z"],
    ["January 1", "2026-12-31T23:30:00Z"],
  ])(
    "a mistake called on %s: the open 2025 W-2 is corrected, 2026 starts with the new value",
    async (_n, at) => {
      await goTo(env, "2026-12-01T09:00:00Z");
      const pat = await paper(env, "Pat Paper", [NY_RUN_2025, NY_RUN]);
      await hand(env, pat, 2025);
      await goTo(env, at);
      await save(env, "B", TYPO);
      await daily(env);
      expect((await listed(env, pat, 2025)).owed).toBe(true);
      expect(await hand(env, pat, 2025)).toBe("B CORRECTED");
      await goTo(env, "2027-01-04T09:00:00Z");
      expect(await hand(env, pat, 2026)).toBe("B");
      expect(await given(env, pat, 2026)).toEqual(["admin_print B", "paper_handed B"]);
      expect(await prints(env, "version 1", pat, { year: 2025 })).toBe("A");
    },
  );
});
