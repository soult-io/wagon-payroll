/**
 * PAY-317 M2, tests 31, 32, 34, 38, 39 and 44 — what the owner's list says
 * about own copies: who may be recorded and who was, whether support has to
 * look at it, whether the record of the filing changed since, and whether they
 * could be recorded again. Independent test author, fail-first; helpers in
 * pay-317-o-harness.ts. The implementer may not edit this file. Synthetic data
 * only.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { run, setPii, SSN, TX, UNREADABLE } from "./pay-222-harness.js";
import { recompute } from "./pay-236-harness.js";
import { EIN_B } from "./pay-299-harness.js";
import { typo } from "./pay-299b-harness.js";
import {
  addRuns,
  damageFiledRow,
  electronic,
  fileIt,
  give,
  goTo,
  JUNE,
  loseFiledRows,
  MARCH,
  type Person,
  theList,
  voidPay,
} from "./pay-316-harness.js";
import {
  ann,
  annDiffers,
  AUGUST,
  boot317,
  canPrint,
  cannot,
  type Env317,
  filedThen,
  linked,
  nothing,
  offered,
  pat,
  reset317,
} from "./pay-317-harness.js";
import { differing, entry, has, insertGiven, rowOf, thenFiled } from "./pay-317-i-harness.js";
import {
  bouncedAnn,
  DAY,
  givenRow,
  insertOwn,
  kept,
  keptEntry,
  leftOutOf,
  MARKED,
  may,
  mayEntry,
  named,
  NOBODY,
  olderDownload,
  own,
  ownLists,
  ownRows,
  recordOwn,
  tookBack,
  WAYS,
} from "./pay-317-o-harness.js";

let env: Env317;
beforeAll(async () => {
  env = await boot317();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset317(env));

const BOTH = [MARCH, JUNE];
const SEPTEMBER = run("2026-09", TX, 0, { grossCents: 300_000 });
const DIFFER = "w2_revisions_differ";
const ANOTHER = "w2_changed_after_filing";

describe("O. the two lists", () => {
  it("sorted by name, then id; names, dates and codes only", async () => {
    const people: Person[] = [];
    for (const name of ["Zoe Last", "Amy First", "Zoe Last"]) {
      people.push(await ann(env, [MARCH], name));
    }
    await fileIt(env);
    await goTo(env, 14);
    for (const p of people) await addRuns(env, p, [JUNE]);
    await goTo(env, 15);
    const [zoe, amy, zoe2] = people as [Person, Person, Person];
    expect((await ownLists(env)).ownCopy).toEqual([mayEntry(amy), mayEntry(zoe), mayEntry(zoe2)]);
    const ids = new Map<Person, number>();
    for (const p of people) ids.set(p, await own(env, p));
    const { ownCopy, ownCopyGiven } = await ownLists(env);
    expect(ownCopy).toEqual([]);
    expect(ownCopyGiven).toEqual([amy, zoe, zoe2].map((p) => keptEntry(p, ids.get(p) as number)));
    const text = JSON.stringify(ownCopyGiven);
    for (const secret of [SSN, "5123", "6123", "00-000", "enc:v1"]) {
      expect(text).not.toContain(secret);
    }
    expect(text).not.toMatch(/[0-9a-f]{64}/);
  });

  it("empty while the year is open, and for 2025", async () => {
    const p = await ann(env, [MARCH, run("2025-03", TX, 0)]);
    const none = { ownCopy: [], ownCopyGiven: [] };
    expect(await ownLists(env)).toEqual(none);
    await fileIt(env, 12, 2025);
    await goTo(env, 14);
    await addRuns(env, p, [run("2025-06", TX, 0, { grossCents: 100_000 })]);
    expect(await ownLists(env, 2025)).toEqual(none);
  });

  it.each(WAYS)("$name: afterwards on no other list, and no difference in the row", async (way) => {
    const p = await way.make(env);
    const id = await own(env, p);
    expect(await named(env)).toEqual(
      way.name === "the EIN as filed is not recorded"
        ? { ...(await named(env)), notSent: [] }
        : NOBODY,
    );
    expect(await kept(env, p)).toEqual(
      keptEntry(p, id, { now: way.now, ...(way.support ? { support: way.support } : {}) }),
    );
    if (way.now === "no_w2_now") return;
    const row = await rowOf(env, p);
    expect("filedMismatch" in row, "filedMismatch").toBe(false);
    expect(row).toMatchObject({ corrected: false, correctionToFurnish: false });
  });

  it("the row keeps the way and day of the last copy from the app", async () => {
    const p = await bouncedAnn(env);
    await own(env, p);
    expect(await rowOf(env, p)).toMatchObject({
      furnished: "online",
      furnishedOn: "2027-01-08",
      corrected: false,
      correctionToFurnish: false,
    });
  });
});

describe("O. 31. support stays after recording", () => {
  it("another W-2 after the filing, and her name and SSN as filed aren't recorded", async () => {
    const [way] = WAYS.filter((w) => w.name === "the SSN as filed is not recorded");
    const p = (await way?.make(env)) as Person;
    await insertGiven(env, p, { runs: BOTH, method: "employee_download", on: "2027-01-14" });
    expect(await offered(env, p)).toMatchObject({ reason: "w2_identity_not_recorded" });
    const { support } = (await may(env, p)) ?? {};
    expect(support).toBe(ANOTHER);
    const id = await own(env, p);
    expect(await kept(env, p)).toEqual(keptEntry(p, id, { support: ANOTHER }));
  });

  it("only in the first record of the filing, and no W-2 now", async () => {
    const p = await ann(env);
    await electronic(env, "Bob Matches");
    const id = await fileIt(env);
    await goTo(env, 15);
    await leftOutOf(env, p, id);
    expect(await may(env, p)).toEqual(mayEntry(p, { support: DIFFER }));
    const copy = await own(env, p);
    expect(await kept(env, p)).toEqual(keptEntry(p, copy, { support: DIFFER, now: "no_w2_now" }));
  });

  it("nobody else has the key", async () => {
    const p = await annDiffers(env);
    expect(await may(env, p)).not.toHaveProperty("support");
    await own(env, p);
    expect(await kept(env, p)).not.toHaveProperty("support");
  });
});

describe("O. 32. the record of the filing changed after the own copy", () => {
  it("she is left out of it: changed, also with no W-2 now", async () => {
    const p = await ann(env);
    await electronic(env, "Bob Matches");
    const filing = await filedThen(env, p);
    const id = await own(env, p);
    await leftOutOf(env, p, filing);
    const changed = { recordChanged: true, support: DIFFER };
    expect(await kept(env, p)).toEqual(keptEntry(p, id, { ...changed, now: "no_w2_now" }));
    await addRuns(env, p, [MARCH]);
    expect(await kept(env, p)).toEqual(keptEntry(p, id, changed));
  });

  it("only somebody else's figures changed: not changed", async () => {
    const p = await ann(env);
    const bob = await electronic(env, "Bob Matches");
    const filing = await filedThen(env, p);
    const id = await own(env, p);
    await voidPay(env, p, JUNE);
    await addRuns(env, bob, [JUNE]);
    await recompute(env as never, filing);
    expect(await kept(env, p)).toMatchObject({ id, recordChanged: false, now: "matches" });
    await addRuns(env, p, [JUNE]);
    expect(await kept(env, p)).toEqual(keptEntry(p, id));
  });

  it("recorded while she wasn't in it: the number of the latest record, and changed once she is added", async () => {
    const lee = await ann(env, [], "Lee Missing");
    const bob = await electronic(env, "Bob Matches");
    const filing = await fileIt(env);
    await goTo(env, 14);
    await addRuns(env, bob, [JUNE]);
    await recompute(env as never, filing);
    await addRuns(env, lee, [MARCH]);
    await goTo(env, 15);
    const id = await own(env, lee);
    expect(await ownRows(env, lee)).toEqual([givenRow(env, lee, id, { filed_revision: 2 })]);
    expect(await kept(env, lee)).toEqual(keptEntry(lee, id));
    await recompute(env as never, filing);
    expect(await kept(env, lee)).toEqual(
      keptEntry(lee, id, { recordChanged: true, now: "matches", canRecordAgain: false }),
    );
  });

  it("the filing has no figures of employees: not changed", async () => {
    const p = await annDiffers(env);
    await loseFiledRows(env);
    const id = await own(env, p);
    expect(await kept(env, p)).toEqual(keptEntry(p, id));
  });

  it("the row of the filing is damaged since: the same row, so not changed", async () => {
    const p = await annDiffers(env);
    const id = await own(env, p);
    await damageFiledRow(env, p);
    expect(await kept(env, p)).toEqual(keptEntry(p, id));
  });
});

describe("O. 38. two own copies on record at once", () => {
  it("the higher id counts; without it, the other", async () => {
    const p = await annDiffers(env);
    const first = await insertOwn(env, p, { on: "2027-01-14" });
    const second = await insertOwn(env, p, { on: "2027-01-13" });
    expect((await ownLists(env)).ownCopyGiven).toEqual([
      keptEntry(p, second, { on: "2027-01-13" }),
    ]);
    await tookBack(env, p, second);
    expect((await ownLists(env)).ownCopyGiven).toEqual([keptEntry(p, first, { on: "2027-01-14" })]);
    await tookBack(env, p, first);
    expect((await ownLists(env)).ownCopyGiven).toEqual([]);
    expect(await may(env, p)).toEqual(mayEntry(p));
  });
});

describe("O. 34. the list says that an older W-2 is out", () => {
  it("next to a print as filed that is possible", async () => {
    const p = await olderDownload(env, [AUGUST]);
    expect(await offered(env, p)).toEqual({
      ...canPrint(p, { corrected: true }),
      olderCopy: true,
    });
  });

  it("next to one that isn't", async () => {
    const p = await olderDownload(env, [AUGUST]);
    const runs = [...BOTH, AUGUST];
    await insertGiven(env, p, { runs, method: "employee_download", on: "2027-01-14" });
    expect(await offered(env, p)).toEqual({ ...cannot(p, ANOTHER), olderCopy: true });
  });

  it("the copies without CORRECTED: refused, and she stays on the lists", async () => {
    const p = await olderDownload(env, [AUGUST]);
    const before = await named(env);
    const res = await recordOwn(env, p);
    expect([res.statusCode, res.json()]).toEqual([409, { error: "w2_filed_changed" }]);
    expect(before.notSent).toEqual([p.employeeId]);
    expect(await named(env)).toEqual(before);
    expect((await offered(env, p)) as object).toHaveProperty("olderCopy", true);
  });

  it("guard: nobody else has the key", async () => {
    const p = await ann(env);
    await give(env, p, "employee_download");
    await filedThen(env, p);
    expect(await offered(env, p)).toEqual(canPrint(p));
  });
});

describe("O. 39. she has a W-2, and another one from after the filing", () => {
  /** Downloaded on the 14th: 6,123.47. */
  const later = (p: Person, on = "2027-01-14") =>
    insertGiven(env, p, { runs: BOTH, method: "employee_download", on });

  it("posted as filed, the notice came back: no reprint, and support after the own copy", async () => {
    const p = await bouncedAnn(env, [JUNE, AUGUST]);
    await later(p);
    expect(await differing(env, p)).toEqual({
      ...entry(p, "unknown", { bounced: true }),
      changedAfter: true,
    });
    expect(await may(env, p)).toEqual(mayEntry(p, { support: ANOTHER }));
    const id = await own(env, p);
    expect(await kept(env, p)).toEqual(keptEntry(p, id, { support: ANOTHER }));
    expect(await differing(env, p)).toBeUndefined();
  });

  it("handed over as filed: marked, and nothing to record", async () => {
    const p = await has(env, "on paper");
    await thenFiled(env, p, [JUNE, AUGUST]);
    await later(p);
    expect(await differing(env, p)).toEqual({ ...entry(p, "filed"), changedAfter: true });
    expect(await may(env, p)).toBeUndefined();
  });

  it("no reprint, also when the packet would be the copy she got", async () => {
    const p = await has(env, "on paper");
    await thenFiled(env, p, [JUNE]);
    await later(p);
    expect(await differing(env, p)).toMatchObject({ changedAfter: true, canReprint: false });
  });

  it("guard: the later one has only the EIN that was corrected since: not marked", async () => {
    const p = await ann(env);
    await goTo(env, 9);
    await typo(env, EIN_B);
    await give(env, p, "paper_handed", 9);
    await thenFiled(env, p, [], (e) => fileIt(e, 8));
    expect(await differing(env, p)).toStrictEqual(entry(p, "unknown", { canReprint: true }));
  });

  it("guard: a different one from before the filing only: not marked", async () => {
    const p = await has(env, "on paper");
    await goTo(env, 10);
    await addRuns(env, p, [JUNE]);
    await thenFiled(env, p, [AUGUST]);
    expect(await differing(env, p)).toStrictEqual(entry(p, "different_before"));
  });

  it("guard: the later posting never reached her: not marked", async () => {
    const p = await has(env, "on paper");
    await fileIt(env);
    await goTo(env, 14);
    await insertGiven(env, p, { runs: BOTH, method: "portal_notice", on: "2027-01-14" });
    await env.t.pglite.query(
      `INSERT INTO email_outbox (user_id, event_type, subject, body_html, status, created_at, last_attempt_at)
       SELECT $1, 'w2_changed',
              'IMPORTANT TAX RETURN DOCUMENT AVAILABLE: Your corrected 2026 W-2 from Example Corp',
              'synthetic', 'failed', f.created_at, f.created_at
         FROM w2_furnishings f WHERE f.employee_id = $2 ORDER BY f.id DESC LIMIT 1`,
      [p.userId, p.employeeId],
    );
    await addRuns(env, p, [SEPTEMBER]);
    await goTo(env, 15);
    const found = await differing(env, p);
    expect(found).toMatchObject({ bounced: true });
    expect(found).not.toHaveProperty("changedAfter");
  });
});

describe("O. 44. whether she could be recorded again", () => {
  /** The list says it before the taking back; the route does it after. */
  async function agrees(p: Person, id: number, error: string | null, confirmed?: string[]) {
    expect(await kept(env, p)).toMatchObject({ id, canRecordAgain: error === null });
    await tookBack(env, p, id);
    expect((await may(env, p)) === undefined, "on the list").toBe(error !== null);
    const res = await recordOwn(env, p, confirmed ? { confirmed } : {});
    expect([res.statusCode, (res.json() as { error?: string }).error ?? null]).toEqual([
      error === null ? 200 : 409,
      error,
    ]);
  }

  it("the W-2 still differs: yes", async () => {
    const p = await annDiffers(env);
    await agrees(p, await own(env, p), null);
  });

  it("her notice came back, and the W-2 still differs: yes", async () => {
    const p = await bouncedAnn(env);
    await agrees(p, await own(env, p), null);
  });

  it("on hold: yes", async () => {
    const p = await annDiffers(env);
    const id = await own(env, p);
    await setPii(env, p.employeeId, { taxId: UNREADABLE });
    await agrees(p, id, null);
  });

  it("the W-2 matches again: no", async () => {
    const p = await annDiffers(env);
    const id = await own(env, p);
    await voidPay(env, p, JUNE);
    await agrees(p, id, "w2_matches_filing");
  });

  it("a W-2 posted before the filing is the filed one since the worksheet was stored again: no", async () => {
    const p = await has(env, "online");
    await goTo(env, 10);
    await addRuns(env, p, [JUNE]);
    const filing = await thenFiled(env, p, [AUGUST]);
    const id = await own(env, p, DAY, MARKED);
    await voidPay(env, p, JUNE);
    await voidPay(env, p, AUGUST);
    await recompute(env as never, filing);
    await addRuns(env, p, [SEPTEMBER]);
    await agrees(p, id, "w2_already_given");
  });

  it("not in the filing, and all her pay was voided: no", async () => {
    const [way] = WAYS.filter((w) => w.name === "not in the filing");
    const p = (await way?.make(env)) as Person;
    const id = await own(env, p);
    await voidPay(env, p);
    expect(await kept(env, p)).toMatchObject({ now: "no_w2_now" });
    await agrees(p, id, "w2_not_in_filing");
  });

  it("in the filing, and all her pay was voided: yes", async () => {
    const p = await annDiffers(env);
    const id = await own(env, p);
    await voidPay(env, p);
    await agrees(p, id, null);
  });
});

it("guard: a print and a mark as filed leave no own copy behind", async () => {
  const p = await annDiffers(env);
  await linked(env, p, "by the routes");
  const body = (await theList(env)) as unknown as Record<string, unknown[]>;
  expect(body.ownCopyGiven ?? []).toEqual([]);
});

it("reading the list writes nothing", async () => {
  const p = await pat(env);
  await filedThen(env, p);
  await own(env, p);
  await nothing(env, () => ownLists(env));
  expect(await kept(env, p)).toMatchObject({ on: DAY });
});
