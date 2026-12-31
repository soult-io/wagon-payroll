/**
 * PAY-317 M2, tests 12 and 13 — for whom the owner can record their own copies,
 * and what they confirm: the list and the route give the same answer.
 * Independent test author, fail-first; amounts and days in pay-317-harness.ts,
 * helpers in pay-317-o-harness.ts. The implementer may not edit this file.
 * Synthetic data only.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setPii, UNREADABLE } from "./pay-222-harness.js";
import { caRun, release, removeNumber, typeNumber } from "./pay-222-p2-pr2-harness.js";
import { EIN_B } from "./pay-299-harness.js";
import { typo } from "./pay-299b-harness.js";
import { clearMail, mailFails, mailWorks } from "./pay-295-harness.js";
import { save } from "./pay-304e-harness.js";
import {
  addRuns,
  answer,
  electronic,
  fileEinNotRecorded,
  fileIt,
  give,
  goTo,
  JUNE,
  MARCH,
  mark,
  type Person,
  print,
  voidPay,
} from "./pay-316-harness.js";
import {
  ann,
  annDiffers,
  approved,
  AUGUST,
  boot317,
  type Env317,
  filedThen,
  insertAudit,
  leaves,
  linked,
  NAME_NEW,
  offered,
  pastGuard,
  pat,
  GIVEN,
  printed,
  reset317,
  SSN_NEW,
  typeSsn,
  VIAS,
} from "./pay-317-harness.js";
import { bounce, has, insertGiven, posts, thenFiled } from "./pay-317-i-harness.js";
import {
  bouncedAnn,
  COPIES,
  downloadsOn,
  kept,
  leftOutOf,
  MARKED,
  may,
  mayEntry,
  olderDownload,
  own,
  ownRows,
  PLAIN,
  recordOwn,
  refusesOwn,
  WAYS,
  WRITTEN,
} from "./pay-317-o-harness.js";

let env: Env317;
beforeAll(async () => {
  env = await boot317();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset317(env));

/** On the list with these questions; then the route records it. */
async function works(p: Person, o: Parameters<typeof mayEntry>[1] = {}): Promise<void> {
  const entry = mayEntry(p, o);
  expect(await may(env, p)).toEqual(entry);
  const id = await own(env, p, undefined, entry.ask);
  expect(await may(env, p)).toBeUndefined();
  expect((await kept(env, p))?.id).toBe(id);
}
/** Not on the list, and the route refuses with this code. */
async function refused(p: Person, error: string): Promise<void> {
  expect(await may(env, p)).toBeUndefined();
  for (const confirmed of [PLAIN, MARKED]) {
    await refusesOwn(env, () => recordOwn(env, p, { confirmed }), 409, error);
  }
}

describe("O. 12. nothing was delivered: it can be recorded", () => {
  it.each(WAYS)("electronic; $name", async ({ make, support }) => {
    await works(await make(env), support ? { support } : {});
  });

  it("the copy as filed was printed, and not marked", async () => {
    const p = await annDiffers(env);
    await printed(env, p);
    await works(p);
  });

  it.each([
    ["the W-2 differs", async (p: Person) => filedThen(env, p)],
    [
      "her W-2 is on hold",
      async (p: Person) => {
        await filedThen(env, p);
        await setPii(env, p.employeeId, { taxId: UNREADABLE });
      },
    ],
    [
      "all her pay was voided",
      async (p: Person) => {
        await filedThen(env, p, []);
        await voidPay(env, p);
      },
    ],
  ])("on paper; %s", async (_n, change) => {
    const p = await pat(env);
    await change(p);
    await works(p);
  });

  it.each([
    [
      "not in the filing",
      async () => {
        const p = await pat(env, []);
        await electronic(env, "Bob Matches");
        await filedThen(env, p, [MARCH]);
        return p;
      },
    ],
    [
      "the EIN as filed is not recorded",
      async () => {
        const p = await pat(env);
        await filedThen(env, p, [], fileEinNotRecorded);
        return p;
      },
    ],
  ])("on paper; %s: beside the ordinary print", async (_n, make) => {
    const p = await make();
    expect(answer(await print(env, p))).toEqual([200, "PDF"]);
    await works(p);
  });

  it("the business name on the filing is not known", async () => {
    const p = await ann(env);
    await goTo(env, 9);
    await save(env, "N", { name: "wrong" });
    await env.t.pglite.query("UPDATE company SET legal_name = 'Example Corp'");
    await filedThen(env, p);
    expect(await offered(env, p)).toMatchObject({ reason: "w2_employer_not_known" });
    await works(p);
  });

  it("only an opened print of before the filing", async () => {
    const p = await ann(env);
    await give(env, p, "admin_print");
    await filedThen(env, p);
    await works(p);
  });

  it("a former employee", async () => {
    const p = await annDiffers(env);
    await leaves(env, p);
    await works(p);
  });
});

describe("O. 12. her notice came back: it can be recorded unless the W-2 matches", () => {
  it("another amount now", async () => {
    await works(await bouncedAnn(env));
  });
  it("on hold", async () => {
    const p = await bouncedAnn(env, []);
    await setPii(env, p.employeeId, { taxId: UNREADABLE });
    await works(p);
  });
  it("no W-2 now", async () => {
    const p = await bouncedAnn(env, []);
    await voidPay(env, p);
    await works(p);
  });
  it("left out of the record of the filing", async () => {
    const p = await has(env, "online");
    await bounce(env, p);
    await electronic(env, "Bob Matches");
    const id = await thenFiled(env, p, []);
    await leftOutOf(env, p, id);
    await works(p, { support: "w2_revisions_differ" });
  });
  it("it matches: the ordinary print and mark", async () => {
    const p = await bouncedAnn(env, []);
    await refused(p, "w2_matches_filing");
    expect(answer(await print(env, p))).toEqual([200, "PDF"]);
    expect((await mark(env, p)).statusCode).toBe(200);
  });
});

describe("O. 12. she has a W-2", () => {
  it.each(["on paper", "online"] as const)(
    "a different one from before the filing, %s: a copy that says CORRECTED",
    async (how) => {
      const p = await has(env, how);
      await goTo(env, 10);
      await addRuns(env, p, [JUNE]);
      await thenFiled(env, p, [AUGUST]);
      await works(p, { ask: MARKED, earliest: "2027-01-08" });
    },
  );

  it("a different one from before the filing, online, and hers matches again: the ordinary print", async () => {
    const p = await has(env, "online");
    await goTo(env, 10);
    await addRuns(env, p, [JUNE]);
    await thenFiled(env, p, []);
    await refused(p, "w2_matches_filing");
  });

  it.each(["on paper", "online"] as const)("the filed one, %s", async (how) => {
    const p = await has(env, how);
    await thenFiled(env, p);
    await refused(p, "w2_already_given");
  });

  it("the filed one, and she left the company", async () => {
    const p = await has(env, "online");
    await thenFiled(env, p);
    await leaves(env, p);
    await refused(p, "w2_already_given");
  });

  it("one with the EIN that was corrected after the filing date", async () => {
    const p = await ann(env);
    await goTo(env, 9);
    await typo(env, EIN_B);
    await give(env, p, "paper_handed", 9);
    await thenFiled(env, p, [JUNE], (e) => fileIt(e, 8));
    await refused(p, "w2_already_given");
  });

  it("one that can't be read", async () => {
    const p = await has(env, "on paper");
    await goTo(env, 10);
    await addRuns(env, p, [JUNE]);
    await thenFiled(env, p, [AUGUST]);
    await pastGuard(
      env,
      "w2_furnished_figures",
      "UPDATE w2_furnished_figures SET figures = jsonb_set(figures, '{box1Cents}', '1')",
    );
    await refused(p, "w2_already_given");
  });

  it("the filed one, and she is left out of the record of the filing", async () => {
    const p = await has(env, "on paper");
    await electronic(env, "Bob Matches");
    const id = await thenFiled(env, p, []);
    await leftOutOf(env, p, id);
    await refused(p, "w2_already_given");
  });

  it("the filed one, and a download with other figures after the filing", async () => {
    const p = await has(env, "on paper");
    await thenFiled(env, p, [JUNE, AUGUST]);
    await insertGiven(env, p, {
      runs: [MARCH, JUNE],
      method: "employee_download",
      on: "2027-01-14",
    });
    await refused(p, "w2_already_given");
  });
});

describe("O. 12. nobody to record it for", () => {
  it("the year is not filed", async () => {
    const p = await ann(env);
    await give(env, p, "employee_download");
    await addRuns(env, p, [JUNE]);
    await refused(p, "w2_year_not_filed");
  });

  it("no pay in the year, and in no record of the filing", async () => {
    const p = await ann(env, []);
    await annDiffers(env);
    await refused(p, "w2_not_in_filing");
  });

  it("the W-2 matches and is not out yet: the daily run posts it", async () => {
    const p = await ann(env);
    await filedThen(env, p, []);
    await refused(p, "w2_matches_filing");
  });

  it.each(VIAS)("the copy as filed was recorded as given (%s)", async (via) => {
    const p = await annDiffers(env);
    await linked(env, p, via);
    await refused(p, "w2_already_given");
  });

  it("a record of a copy as filed that can't be used", async () => {
    const p = await annDiffers(env);
    await insertAudit(env, p.employeeId, GIVEN, { taxYear: 2026 });
    await refused(p, "w2_already_given");
  });
});

describe("O. 13. what the owner confirms", () => {
  const refusesSet = (p: Person, confirmed: string[]) =>
    refusesOwn(env, () => recordOwn(env, p, { confirmed }), 409, "w2_filed_changed");

  it("an older download with other figures: that CORRECTED is on the copies, in any order", async () => {
    const p = await olderDownload(env, [AUGUST]);
    expect(await may(env, p)).toEqual(mayEntry(p, { ask: MARKED, earliest: "2027-01-08" }));
    for (const confirmed of [PLAIN, [WRITTEN], []]) await refusesSet(p, confirmed);
    const id = await own(env, p, "2027-01-15", [WRITTEN, COPIES]);
    expect(await kept(env, p)).toMatchObject({ id, corrected: true });
    expect((await ownRows(env, p)).map((r) => r.corrected)).toEqual([true]);
  });

  it("no older copy: not asked, and refused when it is sent", async () => {
    const p = await annDiffers(env);
    for (const confirmed of [MARKED, [WRITTEN], []]) await refusesSet(p, confirmed);
    await own(env, p);
  });

  /** Downloaded on the 8th as filed; `change` on the 10th; filed on the 12th. */
  async function changedBetween(change: (p: Person) => Promise<unknown>, runs = [MARCH]) {
    const p = await ann(env, runs);
    await give(env, p, "employee_download");
    await goTo(env, 10);
    await change(p);
    await filedThen(env, p);
    return p;
  }
  it.each([
    ["the SSN", (p) => typeSsn(env, p, SSN_NEW), true],
    ["the business address, called wrong", () => save(env, "B", { address: "wrong" }), true],
    ["the business name, really changed", () => save(env, "N", { name: "changed" }), false],
    ["the business name, and nobody recorded why", () => save(env, "N"), false],
    ["nothing", async () => undefined, false],
  ] as [string, (p: Person) => Promise<unknown>, boolean][])(
    "between the download and the filing changed %s (CORRECTED: %3$s)",
    async (_n, change, marked) => {
      const p = await changedBetween(change);
      expect((await may(env, p))?.ask).toEqual(marked ? MARKED : PLAIN);
      await own(env, p, "2027-01-15", marked ? MARKED : PLAIN);
    },
  );

  it("her own name changed between the download and the filing: CORRECTED", async () => {
    const p = await changedBetween((x) => approved(env, x, "legal_name", NAME_NEW));
    expect((await may(env, p))?.ask).toEqual(MARKED);
  });

  it("a download that can't be read: not asked", async () => {
    const p = await olderDownload(env, [AUGUST]);
    await pastGuard(env, "w2_furnished_figures", "DELETE FROM w2_furnished_figures");
    expect(await may(env, p)).toEqual(mayEntry(p));
    await refusesSet(p, MARKED);
    await own(env, p);
  });

  it("a different download after the filing alone: not asked; with an older one too: asked", async () => {
    const support = "w2_changed_after_filing";
    const later = { runs: [MARCH, JUNE, AUGUST], method: "employee_download" as const };
    const lee = await ann(env, [MARCH, JUNE], "Lee Later");
    const p = await ann(env);
    await downloadsOn(env, p, 8);
    await goTo(env, 10);
    await addRuns(env, p, [JUNE]);
    await fileIt(env);
    await goTo(env, 14);
    for (const x of [p, lee]) {
      await addRuns(env, x, [AUGUST]);
      await insertGiven(env, x, { ...later, on: "2027-01-14" });
    }
    await goTo(env, 15);
    await clearMail(env);
    expect(await may(env, lee)).toEqual(mayEntry(lee, { support }));
    expect(await may(env, p)).toEqual(
      mayEntry(p, { support, ask: MARKED, earliest: "2027-01-08" }),
    );
    await refusesSet(p, PLAIN);
    await own(env, p, "2027-01-15", MARKED);
    await own(env, lee);
  });

  it("her posted W-2 differed and its notice came back: she never got it, so it isn't asked", async () => {
    const p = await has(env, "online");
    await bounce(env, p);
    await goTo(env, 10);
    await addRuns(env, p, [JUNE]);
    await thenFiled(env, p, [AUGUST]);
    await works(p);
  });

  it("the notice came back, and she had downloaded other figures before: asked", async () => {
    const p = await ann(env);
    await downloadsOn(env, p, 7);
    await addRuns(env, p, [JUNE]);
    await posts(env, 8);
    await bounce(env, p);
    await thenFiled(env, p, [AUGUST]);
    await works(p, { ask: MARKED, earliest: "2027-01-07" });
  });
  it("a number that the filing leaves blank is no other W-2: not asked", async () => {
    const p = await ann(env, [caRun()]);
    await goTo(env, 7);
    await typeNumber(env);
    await give(env, p, "employee_download");
    await goTo(env, 9);
    await removeNumber(env);
    await mailFails(env, p.userId, "w2_available");
    await release(env);
    await mailWorks(env);
    await filedThen(env, p);
    expect((await may(env, p))?.ask).toEqual(PLAIN);
  });
});
