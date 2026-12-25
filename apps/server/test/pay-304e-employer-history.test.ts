/**
 * PAY-304 item 3, PR 1 — which box c an unmarked W-2 was given with (design
 * section 5, rulings 17, 18 and 26): read from the audit log, or not known.
 * Contract and helpers: pay-304e-harness.ts. Independent test author,
 * fail-first on bfd303a; the implementer may not edit this file. Synthetic
 * data only. "guard:" = green before the change too.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Env222 } from "./pay-222-harness.js";
import { furnishModule, insertFrozen, insertRawFurnishing } from "./pay-223-harness.js";
import { companyAudits, put } from "./pay-299b-harness.js";
import {
  asSaved,
  BOX,
  boot304e,
  change,
  changedMails,
  daily,
  figuresOf,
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
  myVersions,
  newBaseline,
  noAmountMoves,
  onl,
  onFile,
  paper,
  type Person,
  prints,
  type Reasons,
  reset304e,
  save,
  sqlBox,
  stands,
  step,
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

/** Save through the page, as v1.41.0 and PR 1 do: no reason, no mark. */
async function savePage(to: Label): Promise<void> {
  await step(env);
  const { name: legalName, address } = BOX[to];
  const res = await put(env, { legalName, address });
  expect(res.statusCode, res.body).toBe(200);
}

it("guard: the helper leaves what the page leaves: the company row and the event", async () => {
  const p = await paper(env, "Pat Paper");
  await hand(env, p);
  await savePage("NB");
  const real = [await onFile(env), (await companyAudits(env)).map((a) => ({ ...a, actor_id: "" }))];
  await env.t.pglite.exec("DELETE FROM audit_events WHERE action = 'company.update'");
  await sqlBox(env, BOX.A);
  await save(env, "NB");
  expect([
    await onFile(env),
    (await companyAudits(env)).map((a) => ({ ...a, actor_id: "" })),
  ]).toEqual(real);
});

describe("a change without a reason", () => {
  /**
   * Ruling 26 in three stages, online and on paper: each a test of its own that
   * starts from the beginning and goes through all the forms of that employee.
   */
  const stages = [
    ["the page changed to B", 1, "B"],
    ["the page changed to B, then filed", 2, "B"],
    ["the page changed to B, then filed, then changed to C", 3, "B"],
  ] as [string, number, Label][];
  it.each(
    stages.flatMap(([what, count, box]) =>
      ["online", "on paper"].map((how) => ({ what, count, box, how })),
    ),
  )(
    "ruling 26, $how: given with A, $what: every form follows the filing, the flag stays, nothing is corrected",
    async ({ count, box, how }) => {
      const isOnline = how === "online";
      const p = isOnline ? await onl(env, "Olga Online") : await paper(env, "Pat Paper");
      await daily(env);
      expect(isOnline ? await prints(env, "download", p) : await hand(env, p)).toBe("A");
      expect(await listed(env, p)).toEqual(stands());

      let filing: number | undefined;
      const steps = [
        () => savePage("B"),
        async () => {
          filing = await fileOn(env, localDay());
        },
        () => savePage("C"),
      ];
      for (const next of steps.slice(0, count)) {
        await next();
        await daily(env);
        await daily(env);
        expect(await listed(env, p)).toEqual(stands(true));
      }

      for (const place of ["copy D", "packet", "version 1"] as const) {
        expect([place, await prints(env, place, p)]).toEqual([place, box]);
      }
      expect((await given(env, p)).filter((g) => !g.endsWith(" no key"))).toEqual([]);
      expect(await listed(env, p)).toEqual(stands(true));
      if (isOnline) {
        expect(await prints(env, "download", p)).toBe(box);
        expect(await prints(env, "my version 1", p)).toBe(box);
        expect(await myVersions(env, p)).toEqual([true]);
        expect(await changedMails(env, p)).toBe(0);
      }
      expect(await w3Prints(env)).toBe(box);
      if (filing !== undefined) {
        expect(await filedNotKnown(env, filing)).toBe(false);
        expect(await filedKeys(env, filing)).toEqual(["1 no key"]);
      }
    },
  );

  it("the flag is on the year's row of the employee's own list too (ruling 29), and only then", async () => {
    const olga = await onl(env, "Olga Online");
    await daily(env);
    const row = async () => {
      const res = await env.t.app.inject({
        method: "GET",
        url: "/api/my/w2",
        headers: olga.session as never,
      });
      const { w2s } = res.json() as { w2s: Record<string, unknown>[] };
      return w2s.map((w) => [w.year, w.employerNotKnown]);
    };
    expect(await row()).toEqual([[2026, undefined]]);
    await change(env, "B");
    expect(await row()).toEqual([[2026, true]]);
  });

  it("a former employee, who reaches only their W-2s: the flag is on the year's row there too, and absent while nothing changed", async () => {
    const olga = await onl(env, "Olga Online");
    await daily(env);
    await env.t.pglite.query(
      "UPDATE employees SET status = 'terminated', termination_date = '2026-12-31' WHERE id = $1",
      [olga.employeeId],
    );
    const rows = async () => {
      const res = await env.t.app.inject({
        method: "GET",
        url: "/api/my/w2",
        headers: olga.session as never,
      });
      expect(res.statusCode, res.body).toBe(200);
      const body = res.json() as { former?: unknown; w2s: Record<string, unknown>[] };
      // Only the W-2-only access gets this part of the answer.
      expect(body.former).toEqual(expect.objectContaining({ companyName: expect.any(String) }));
      return body.w2s.map((w) => [
        w.year,
        w.downloadable,
        "employerNotKnown" in w,
        w.employerNotKnown,
      ]);
    };
    expect(await rows()).toEqual([[2026, true, false, undefined]]);
    await change(env, "B");
    expect(await rows()).toEqual([[2026, true, true, true]]);
    expect(await myVersions(env, olga)).toEqual([true]);
    expect(await prints(env, "download", olga)).toBe("B");
  });

  it.each([
    ["a rename", ["N"]],
    ["two changes", ["B", "C"]],
    ["changed and put back", ["B", "A"]],
  ] as [string, Label[]][])(
    "guard: %s: the copy stands and prints what is on file",
    async (_n, tos) => {
      const pat = await paper(env, "Pat Paper");
      await hand(env, pat);
      for (const to of tos) await change(env, to);
      await daily(env);
      expect((await listed(env, pat)).owed).toBe(false);
      expect(await prints(env, "packet", pat)).toBe(tos.at(-1));
      expect(await given(env, pat)).toEqual(["admin_print no key", "paper_handed no key"]);
    },
  );

  it("the old value is later called wrong: this copy is never corrected by itself; one given after the change is", async () => {
    const olga = await onl(env, "Olga Online");
    const pat = await paper(env, "Pat Paper");
    await daily(env); // A
    await change(env, "B");
    await hand(env, pat); // B
    expect(await listed(env, pat)).toEqual(stands());
    await change(env, "C", TYPO);
    await daily(env);
    await daily(env);
    expect(await listed(env, olga)).toEqual(stands(true));
    expect([await given(env, olga), await changedMails(env, olga)]).toEqual([
      ["portal_notice no key"],
      0,
    ]);
    expect([await prints(env, "download", olga), await prints(env, "my version 1", olga)]).toEqual([
      "C",
      "C",
    ]);
    expect(await listed(env, pat)).toEqual(
      expect.objectContaining({ corrected: true, owed: true, notKnown: false }),
    );
    expect(await prints(env, "version 1", pat)).toBe("B");
    expect(await hand(env, pat)).toBe("C CORRECTED");
  });

  it("an amount changes: one corrected copy with today's box c, which is known; version 1 stays not known", async () => {
    const olga = await onl(env, "Olga Online");
    await daily(env);
    await change(env, "B");
    await moreWages(env, olga);
    await newBaseline(env);
    await daily(env);
    await daily(env);
    expect(await given(env, olga)).toEqual([
      "portal_notice old no key",
      "portal_notice no key CORRECTED",
    ]);
    expect(await changedMails(env, olga)).toBe(1);
    expect(await listed(env, olga)).toEqual({
      blocked: false,
      corrected: true,
      owed: false,
      notKnown: false,
      versions: [true, false],
      current: 2,
    });
    expect(await myVersions(env, olga)).toEqual([true, false]);
    expect(await prints(env, "download", olga)).toBe("B CORRECTED");
    expect(await prints(env, "my version 1", olga)).toBe("old B");
  });

  it("called wrong, then changed again without a reason before the daily job: not known, so not corrected", async () => {
    const olga = await onl(env, "Olga Online");
    await daily(env);
    await change(env, "B", TYPO);
    expect((await listed(env, olga)).owed).toBe(true);
    await change(env, "C");
    await daily(env);
    await daily(env);
    expect(await listed(env, olga)).toEqual(stands(true));
    expect([await given(env, olga), await changedMails(env, olga)]).toEqual([
      ["portal_notice no key"],
      0,
    ]);
    expect(await prints(env, "download", olga)).toBe("C");
  });

  it("guard: only the way of writing it changes: no flag, and nothing is corrected", async () => {
    const pat = await paper(env, "Pat Paper");
    await hand(env, pat);
    await change(env, "a");
    await daily(env);
    expect(await listed(env, pat)).toEqual(stands());
  });

  it("guard: a save of another field, with the same name and address: no flag", async () => {
    const pat = await paper(env, "Pat Paper");
    await hand(env, pat);
    await savePage("A");
    expect(await listed(env, pat)).toEqual(stands());
  });
});

describe("the value on the day the copy was given", () => {
  it.each([
    ["before the first marked save", 0, "B", "no key"],
    ["after it", 1, "C", "C"],
    ["after the second", 2, "NB", "NB"],
  ] as [string, number, Label, string][])(
    "several changes before the copy, given %s: the last one counts, whatever follows",
    async (_n, when, box, key) => {
      const pat = await paper(env, "Pat Paper");
      const both = { name: "changed", address: "changed" } as const;
      await change(env, "N");
      await change(env, "B");
      const marked = [
        () => change(env, "C", MOVE),
        () => change(env, "NB", both),
        () => change(env, "A", both),
      ];
      for (const next of marked.slice(0, when)) await next();
      await hand(env, pat);
      for (const next of marked.slice(when)) await next();
      await daily(env);
      expect([
        await prints(env, "packet", pat),
        await prints(env, "version 1", pat),
        (await given(env, pat))[0],
        await listed(env, pat),
      ]).toEqual([box, box, `admin_print ${key}`, stands()]);
      expect(await w3Prints(env)).toBe("A");
    },
  );

  it("the first copy with these figures dates it: a reprint after a move is no new copy", async () => {
    const pat = await paper(env, "Pat Paper");
    await hand(env, pat);
    await change(env, "B", MOVE);
    expect(await prints(env, "packet", pat)).toBe("A");
    await change(env, "C", MOVE);
    expect(await hand(env, pat)).toBe("A");
    expect(await given(env, pat)).toEqual(["admin_print no key", "paper_handed no key"]);
  });

  it("a W-2 first given when box c is back to the original: it prints the original, whatever comes next", async () => {
    const pat = await paper(env, "Pat Paper");
    await change(env, "B", MOVE);
    await change(env, "A", MOVE);
    expect(await hand(env, pat)).toBe("A");
    await change(env, "C", MOVE);
    expect(await prints(env, "packet", pat)).toBe("A");
    expect(await listed(env, pat)).toEqual(stands());
  });

  it("two saves whose times and ids are in another order: the ids count", async () => {
    const pat = await paper(env, "Pat Paper");
    const t = Date.now();
    const at = (min: number) => new Date(t + min * 60_000).toISOString();
    // The second save started first and waited for the first one.
    await insertEvent(env, { before: asSaved(BOX.A), after: asSaved(BOX.B), at: at(2) });
    await insertEvent(env, { before: asSaved(BOX.B), after: asSaved(BOX.C), at: at(1) });
    await sqlBox(env, BOX.C);
    await hand(env, pat);
    await change(env, "NB", { name: "changed", address: "changed" });
    await daily(env);
    expect(await prints(env, "packet", pat)).toBe("C");
    expect(await listed(env, pat)).toEqual(stands());
  });
});

describe("the log doesn't say it: not known", () => {
  const check = async (p: Person, box: Label) => {
    await daily(env);
    await daily(env);
    expect(await listed(env, p)).toEqual(stands(true));
    expect([
      await prints(env, "packet", p),
      await prints(env, "version 1", p),
      await prints(env, "copy D", p),
    ]).toEqual([box, box, box]);
  };

  it.each([
    ["called right", MOVE],
    ["called wrong", TYPO],
  ] as [string, Reasons][])(
    "changed past the page between two saves, then %s",
    async (_n, reasons) => {
      const pat = await paper(env, "Pat Paper");
      await change(env, "B");
      await hand(env, pat);
      await sqlBox(env, BOX.C);
      await change(env, "A", reasons);
      await check(pat, "A");
    },
  );

  it("changed past the page after the last save", async () => {
    const pat = await paper(env, "Pat Paper");
    await change(env, "B");
    await hand(env, pat);
    await sqlBox(env, BOX.C);
    await check(pat, "C");
  });

  it("the last save before the copy has no readable name", async () => {
    const pat = await paper(env, "Pat Paper");
    await step(env);
    const { address } = BOX.B;
    await insertEvent(env, { before: asSaved(BOX.A), after: { address } });
    await sqlBox(env, BOX.B);
    await hand(env, pat);
    await check(pat, "B");
  });

  it("the first save after the copy has no readable name before it, and calls it wrong", async () => {
    const pat = await paper(env, "Pat Paper");
    await hand(env, pat);
    await step(env);
    await insertEvent(env, {
      before: { address: BOX.A.address },
      after: asSaved(BOX.B),
      reasons: { address: "wrong" },
    });
    await sqlBox(env, BOX.B);
    await check(pat, "B");
  });

  it("the limit: changed past the page after the copy, then saved on the page: taken for the value given", async () => {
    const [pat, quinn] = [await paper(env, "Pat Paper"), await paper(env, "Quinn Quiet")];
    await hand(env, pat); // showed A
    await hand(env, quinn);
    await sqlBox(env, BOX.B);
    // No save yet: nothing to notice at all.
    expect(await listed(env, quinn)).toEqual(stands());
    expect(await prints(env, "packet", quinn)).toBe("B");
    await change(env, "C", MOVE);
    await daily(env);
    expect(await listed(env, pat)).toEqual(stands());
    expect(await prints(env, "packet", pat)).toBe("B");
  });
});

describe("a row of the one-time backfill: its date is not the day the W-2 was given", () => {
  /** The row an earlier release left on January 20, 2027, with its figures. */
  async function backfilled(): Promise<Person> {
    const pat = await paper(env, "Pat Paper");
    const figures = figuresOf(pat, null);
    const row = {
      employeeId: pat.employeeId,
      taxYear: 2026,
      hash: hashWith(pat.employeeId, 2026, figures),
    };
    await insertFrozen(env as never, { ...row, version: 2, figures, box15: null });
    const at = "2027-01-20T09:00:00Z";
    await insertRawFurnishing(env as never, { ...row, method: "backfill", at });
    return pat;
  }
  const JANUARY = "2027-01-10T09:00:00Z";
  // Before the W-2 of 2026 could be given out.
  const DECEMBER = "2026-12-10T09:00:00Z";

  it("changed between January 1 and that day: not known", async () => {
    await goTo(env, JANUARY);
    await save(env, "B");
    await goTo(env, "2027-01-20T10:00:00Z");
    const pat = await backfilled();
    await change(env, "C", TYPO);
    await daily(env);
    expect(await listed(env, pat)).toEqual(stands(true));
    expect(await prints(env, "packet", pat)).toBe("C");
  });

  it("changed in December, and not after: known", async () => {
    await goTo(env, DECEMBER);
    await save(env, "B");
    await goTo(env, "2027-01-20T10:00:00Z");
    const pat = await backfilled();
    await change(env, "C", MOVE);
    await daily(env);
    expect(await listed(env, pat)).toEqual(stands());
    expect(await prints(env, "packet", pat)).toBe("B");
  });
});

describe("a copy without frozen figures (written by an earlier release)", () => {
  async function unfrozen(): Promise<Person> {
    const pat = await paper(env, "Pat Paper");
    const hash = hashWith(pat.employeeId, 2026, figuresOf(pat, null));
    const row = { employeeId: pat.employeeId, taxYear: 2026, hash, method: "paper_handed" };
    await insertRawFurnishing(env as never, { ...row, at: new Date().toISOString() });
    return pat;
  }
  const boot = async () => {
    const { sweepW2FurnishedFigures: sweep } = await furnishModule();
    return sweep?.(env.deps) as unknown;
  };

  it("then a move: the boot job still finds its figures, and the copy stands as given", async () => {
    const pat = await unfrozen();
    await change(env, "B", MOVE);
    expect(await boot()).toEqual({ frozen: 1, unreconstructable: 0, failed: 0 });
    await daily(env);
    expect(await given(env, pat)).toEqual(["paper_handed no key"]);
    expect(await listed(env, pat)).toEqual(stands());
    expect(await prints(env, "packet", pat)).toBe("A");
  });

  it("then a change without a reason: the figures are found, and the copy is not known", async () => {
    const pat = await unfrozen();
    await change(env, "B");
    expect(await boot()).toEqual({ frozen: 1, unreconstructable: 0, failed: 0 });
    await daily(env);
    expect(await listed(env, pat)).toEqual(stands(true));
    expect(await prints(env, "version 1", pat)).toBe("B");
  });

  it("then a wrong address: the figures are found, and the copy is corrected", async () => {
    const pat = await unfrozen();
    await change(env, "B", TYPO);
    expect(await boot()).toEqual({ frozen: 1, unreconstructable: 0, failed: 0 });
    await daily(env);
    expect((await listed(env, pat)).owed).toBe(true);
    expect(await prints(env, "packet", pat)).toBe("B CORRECTED");
    expect(await prints(env, "version 1", pat)).toBe("A");
  });
});

describe("the log rows are lost: copies are compared by value", () => {
  it.each([
    ["guard: the value is still the one of the copy", undefined, "B"],
    ["the company moved since", "C", "C"],
  ] as [string, Label | undefined, Label][])(
    "%s: nobody is corrected; a copy with the key prints its own box c, one without it the value on file",
    async (_n, later, now) => {
      const [pat, quinn] = [await paper(env, "Pat Paper"), await paper(env, "Quinn Quiet")];
      await hand(env, pat); // A, without a key
      await change(env, "B", MOVE);
      await hand(env, quinn); // B, with the key
      if (later) await change(env, later, MOVE);
      await env.t.pglite.exec("DELETE FROM audit_events WHERE action = 'company.update'");
      await daily(env);
      await daily(env);
      expect([await listed(env, pat), await listed(env, quinn)]).toEqual([stands(), stands()]);
      expect(await prints(env, "packet", pat)).toBe(now);
      for (const place of ["packet", "version 1"] as const) {
        expect([place, await prints(env, place, quinn)]).toEqual([place, "B"]);
      }
      expect([(await given(env, pat)).length, (await given(env, quinn)).length]).toEqual([2, 2]);
    },
  );
});

describe("marked saves are there, and PR 1 runs again (a rollback from PR 2)", () => {
  it("a corrected copy still due is sent once; a copy that has the key keeps its box c", async () => {
    const olga = await onl(env, "Olga Online");
    const newt = await paper(env, "Newt First");
    const zoe = await paper(env, "Zoe Later");
    await daily(env);
    await change(env, "B", TYPO);
    await hand(env, newt);
    await daily(env);
    await daily(env);
    expect(await given(env, olga)).toEqual(["portal_notice no key", "portal_notice B CORRECTED"]);
    expect(await changedMails(env, olga)).toBe(1);
    // A save without a mark now: a new W-2 has the new value and its key.
    await savePage("C");
    expect(await hand(env, zoe)).toBe("C");
    expect((await given(env, zoe))[0]).toBe("admin_print C");
    await daily(env);
    await daily(env);
    expect([(await given(env, olga)).length, (await given(env, newt)).length]).toEqual([2, 2]);
    expect(await changedMails(env, olga)).toBe(1);
    // Nobody said why B was replaced.
    expect(await listed(env, newt)).toEqual(stands(true));
    expect(await prints(env, "packet", newt)).toBe("C");
  });
});
