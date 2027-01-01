/**
 * PAY-304 item 2, PR 2 — W-2s given to employees, once the year is recorded
 * with the owner's answers (rulings 7 and 17), and `einNotRecorded` in the
 * admin W-2 list (ruling 26). Independent test author, fail-first on 3094653;
 * the implementer may not edit this file. Contract: pay-304c-harness.ts;
 * oracle: pay-304b-harness.ts. "guard:" = green before the change too.
 * Synthetic data only.
 *
 * Ruling 17: in a filed year whose EIN is not_recorded, a given copy that
 * differs from the filed figures only in its EIN and in box 15 numbers left
 * blank stays in force: no flag, no CORRECTED mark, reprinted as given.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { cleanRun, type Env222, run } from "./pay-222-harness.js";
import {
  CA_ID,
  caRun,
  online,
  packet,
  paper,
  release,
  removeNumber,
  typeNumber,
  w2Row,
} from "./pay-222-p2-pr2-harness.js";
import { recompute } from "./pay-236-harness.js";
import { tickAt } from "./pay-295-harness.js";
import { copies, digits, EIN_A, EIN_B, einHash, givePaper, myW2 } from "./pay-299-harness.js";
import { boot299b, file, filedEin, reached, savedByOldImage, typo } from "./pay-299b-harness.js";
import {
  type BoxB,
  dailyJob,
  FILED_ON,
  filedLines,
  firstEin,
  form,
  type Named,
  noon,
  packetOf,
  person,
  type Printed,
  reset304b,
  rowsOf,
  touch,
  w2Pages,
} from "./pay-304b-harness.js";
import { fileSent, PAIRS, printed, shows } from "./pay-304c-harness.js";
import { insertRuns, list, setEin, voidRun } from "./w2-state-harness.js";
import { type FxRun, st } from "./w2-state-oracle.js";

let env: Env222;
beforeAll(async () => {
  env = await boot299b();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset304b(env));

const NY = [run("2026-03", st("NY"))];
const NY_ZERO = [run("2026-03", st("NY"), 0)];

/** Someone who gets the W-2 online and someone who gets it on paper. */
async function couple(runs: readonly FxRun[]) {
  const olga = await online(env, "Olga Online", runs);
  const pat = await paper(env, "Pat Paper", runs);
  await touch(env);
  const named = (p: { employeeId: number }, name: string): Named => ({ ...p, name, runs });
  return { olga, pat, people: [named(olga, "Olga Online"), named(pat, "Pat Paper")] as const };
}
type Couple = Awaited<ReturnType<typeof couple>>;
/** Both get their copy, as the W-2 stands now. */
async function give(c: Couple): Promise<void> {
  await dailyJob(env);
  await givePaper(env, c.pat.employeeId);
}
/** [copies, "changed" mails, corrected copy owed, CORRECTED on the list] of both. */
const both = async ({ olga, pat }: Couple) => {
  const out = [];
  for (const p of [olga, pat]) {
    out.push([...(await reached(env, p)), (await w2Row(env, p.employeeId)).corrected]);
  }
  return out;
};
const STANDS = [expect.any(Number), 0, false, false];
const FLAGGED = [1, 0, true, true];

/** After two daily jobs both copies stand, and a download and a reprint show them as given. */
async function bothStand(c: Couple, ein: string | null, ids: Printed): Promise<void> {
  const given = await rowsOf(env, "w2_furnishings");
  const mailed = await rowsOf(env, "email_outbox");
  await dailyJob(env);
  await dailyJob(env);
  expect(await both(c)).toEqual([STANDS, STANDS]);
  expect(await rowsOf(env, "w2_furnishings")).toEqual(given);
  expect(await rowsOf(env, "email_outbox")).toEqual(mailed);
  const [olga, pat] = c.people;
  const as = (p: Named) => packetOf(w2Pages(p, ein, ids));
  expect(await form(env, myW2(), c.olga.session)).toEqual(as(olga));
  expect(await form(env, packet(pat.employeeId))).toEqual(as(pat));
  expect(await both(c)).toEqual([STANDS, STANDS]);
}

const OTHER = [["blank"], ["other"]] as const;

describe("box b a different EIN: a copy that differs only in its EIN and a blank number stands", () => {
  it.each(OTHER)("given with no EIN and no New York number (no tax), box 15 %s", async (box15) => {
    const c = await couple(NY_ZERO);
    await give(c);
    await firstEin(env);
    await fileSent(env, { ein: "other", box15: { NY: box15 } });
    await bothStand(c, null, { NY: null });
  });

  it.each(OTHER)(
    "given with no EIN, New York with tax left blank by the owner, box 15 %s",
    async (box15) => {
      const c = await couple(NY);
      await release(env, "NY");
      await give(c);
      await firstEin(env);
      await fileSent(env, { ein: "other", box15: { NY: box15 } });
      await bothStand(c, null, { NY: null });
    },
  );

  it("given with no EIN, no state line", async () => {
    const c = await couple([cleanRun()]);
    await give(c);
    await firstEin(env);
    await fileSent(env, { ein: "other", box15: {} });
    await bothStand(c, null, {});
  });

  it("given with no EIN and with a California number that is blank now", async () => {
    await typeNumber(env);
    const c = await couple([caRun()]);
    await give(c);
    await removeNumber(env);
    await release(env);
    await firstEin(env);
    await fileSent(env, { ein: "other", box15: {} });
    await bothStand(c, null, { CA: CA_ID });
  });

  it.each(OTHER)(
    "given with an EIN that was corrected before the filing was recorded, also as the New York number, box 15 %s; no change of a number is reported",
    async (box15) => {
      const c = await couple(NY);
      await firstEin(env, EIN_B);
      await give(c);
      await typo(env, EIN_A);
      await fileSent(env, { ein: "other", box15: { NY: box15 } });
      await bothStand(c, EIN_B, { NY: digits(EIN_B) });
      const { stateNumberGiven } = (await list(env, 2026)).json as unknown as {
        stateNumberGiven: unknown;
      };
      expect(stateNumberGiven).toEqual(
        c.people.map(({ employeeId }) => ({ state: "NY", employeeId, otherChange: false })),
      );
    },
  );

  it("given with the EIN on file: stands", async () => {
    const c = await couple(NY);
    await firstEin(env);
    await give(c);
    await fileSent(env, { ein: "other", box15: { NY: "other" } });
    await bothStand(c, EIN_A, { NY: digits(EIN_A) });
  });

  it("the EIN on file changes after the filing: the copy with no EIN still stands", async () => {
    const c = await couple(NY_ZERO);
    await give(c);
    await firstEin(env);
    await fileSent(env, { ein: "other", box15: { NY: "blank" } });
    await noon(env, 14);
    await typo(env, EIN_B);
    await bothStand(c, null, { NY: null });
  });
});

describe("ruling 40: given without a New York number, which is entered afterwards; box b a different EIN", () => {
  const NUMBER = "004170417";
  async function entered(runs: readonly FxRun[], more: FxRun[] = []) {
    const c = await couple(runs);
    if (runs === NY) await release(env, "NY");
    await give(c);
    await typeNumber(env, NUMBER, "NY");
    for (const p of more.length > 0 ? c.people : []) await insertRuns(env, p.employeeId, more);
    await firstEin(env);
    const { id } = await fileSent(env, { ein: "other", box15: {} });
    expect(await filedLines(env, id, c.pat.employeeId)).toEqual([["NY", "entered"]]);
    return c;
  }

  it.each([
    ["no tax withheld", NY_ZERO],
    ["tax withheld, left blank by the owner", NY],
  ])("%s: the copy stands and is reprinted as given", async (_n, runs) => {
    await bothStand(await entered(runs), null, { NY: null });
  });

  it("an amount changed too: flagged, and the corrected copy shows the number", async () => {
    const more = run("2026-06", st("NY"), 0, { grossCents: 100_000 });
    const c = await entered(NY_ZERO, [more]);
    await dailyJob(env);
    await dailyJob(env);
    expect(await both(c)).toEqual([FLAGGED, FLAGGED]);
    const [, pat] = c.people;
    const filed = w2Pages({ ...pat, runs: [...NY_ZERO, more] }, EIN_A, { NY: NUMBER });
    expect(await form(env, packet(pat.employeeId))).toEqual(packetOf(filed, true));
  });
});

describe("box b a different EIN: a copy with another amount is flagged", () => {
  it("changed before the filing: flagged, nothing is sent, the reprint has the amounts as filed", async () => {
    const c = await couple(NY_ZERO);
    await give(c);
    const more = run("2026-06", st("NY"), 0, { grossCents: 100_000 });
    for (const p of c.people) await insertRuns(env, p.employeeId, [more]);
    await firstEin(env);
    await fileSent(env, { ein: "other", box15: { NY: "blank" } });
    await dailyJob(env);
    await dailyJob(env);
    expect(await both(c)).toEqual([FLAGGED, FLAGGED]);
    const [, pat] = c.people;
    const filed = w2Pages({ ...pat, runs: [...NY_ZERO, more] }, EIN_A, { NY: null });
    expect(await form(env, packet(pat.employeeId))).toEqual(packetOf(filed, true));
  });

  it("changed after the filing by a void and stored: not flagged, and the record is called changed (PAY-303)", async () => {
    const c = await couple(NY_ZERO);
    const [, pat] = c.people;
    const [extra] = await insertRuns(env, pat.employeeId, [run("2026-06", st("NY"), 0)]);
    await give(c);
    await firstEin(env);
    const { id } = await fileSent(env, { ein: "other", box15: { NY: "blank" } });
    expect(await both(c)).toEqual([STANDS, STANDS]);
    await voidRun(env, extra?.id as number);
    await recompute(env as never, id);
    expect(await both(c)).toEqual([STANDS, STANDS]);
    const { givenDiffers } = (await list(env, 2026)).json as unknown as { givenDiffers: unknown[] };
    expect(givenDiffers).toEqual([
      expect.objectContaining({ employeeId: pat.employeeId, recordChanged: true }),
    ]);
  });

  it("only the state tax differs: flagged", async () => {
    const c = await couple(NY_ZERO);
    await give(c);
    const [olga] = c.people;
    await insertRuns(env, olga.employeeId, [
      run("2026-06", st("NY"), 5_000),
      run("2026-07", st("NY"), 0),
    ]);
    await firstEin(env);
    await fileSent(env, { ein: "other", box15: { NY: "blank" } });
    expect(await both(c)).toEqual([FLAGGED, STANDS]);
  });
});

describe("ruling 7: a copy with no EIN, and the other answers", () => {
  it.each([
    ["ein", EIN_A],
    ["blank", EIN_A],
  ] as const)(
    "box b the EIN on file, box 15 %s: online one corrected W-2 with the EIN and one notice (PAY-303); on paper flagged, and the corrected copy shows the EIN",
    async (box15, ein) => {
      const c = await couple(NY_ZERO);
      // Before the filing date, whatever the tests before this one did to the clock.
      await noon(env, 7);
      await tickAt(env, "2027-01-07");
      await givePaper(env, c.pat.employeeId);
      await firstEin(env);
      await fileSent(env, { ein: "on_file", box15: { NY: box15 } });
      await env.t.pglite.exec("UPDATE email_outbox SET status = 'sent'");
      await dailyJob(env);
      await dailyJob(env);
      expect(await both(c)).toEqual([[2, 1, false, true], FLAGGED]);
      const [olga, pat] = c.people;
      expect(await form(env, myW2(), c.olga.session)).toEqual(
        packetOf(w2Pages(olga, ein, printed({ NY: box15 })), true),
      );
      expect(await form(env, packet(pat.employeeId))).toEqual(
        packetOf(w2Pages(pat, ein, printed({ NY: box15 })), true),
      );
    },
  );

  it.each(OTHER)("box b none, box 15 %s: nothing to correct", async (box15) => {
    const c = await couple(NY_ZERO);
    await give(c);
    await firstEin(env);
    await fileSent(env, { ein: "none", box15: { NY: box15 } });
    await bothStand(c, null, { NY: null });
  });

  it("the box 15 answer alone never flags a copy: given with the EIN and as the New York number, recorded with a blank", async () => {
    const c = await couple(NY);
    await firstEin(env);
    await give(c);
    await fileSent(env, { ein: "on_file", box15: { NY: "blank" } });
    await bothStand(c, EIN_A, { NY: digits(EIN_A) });
  });
});

describe("an employee first given a W-2 after the filing is recorded", () => {
  it.each(PAIRS.filter(([ein]) => ein !== "other"))(
    "box b %s, box 15 %s: it shows what the year's forms show, and it stands, also after a later EIN",
    async (ein, box15) => {
      const c = await couple(NY);
      const ct = await firstEin(env);
      await fileSent(env, { ein, box15: { NY: box15 } });
      await give(c);
      const ids = { NY: { source: box15 === "ein" ? ("ein_default" as const) : null } };
      for (const { employeeId } of c.people) {
        const hash = einHash(employeeId, NY, ein === "none" ? null : ct, { ids });
        expect((await copies(env, employeeId)).map((r) => r.slice(1))).toEqual([[false, hash]]);
      }
      await noon(env, 14);
      await typo(env, EIN_B);
      await bothStand(c, shows(ein), printed({ NY: box15 }));
    },
  );

  // PAY-295 (federal SME 2026-12-30; ruling 18: this owner is told not to give
  // the app's forms to employees): the daily job sends nothing by itself.
  it.each(PAIRS.filter(([ein]) => ein === "other"))(
    "box b %s, box 15 %s: nothing is posted or mailed to the electronic employee; a copy marked as given on paper shows what the year's forms show, and it stands, also after a later EIN",
    async (ein, box15) => {
      const c = await couple(NY);
      const ct = await firstEin(env);
      await fileSent(env, { ein, box15: { NY: box15 } });
      const mailOf = async (userId: string) =>
        (await rowsOf(env, "email_outbox")).filter((m) => m.includes(userId));
      const mailed = await mailOf(c.olga.userId);
      const nothingToOlga = async () => {
        expect(await copies(env, c.olga.employeeId)).toEqual([]);
        expect(await mailOf(c.olga.userId)).toEqual(mailed);
      };
      await give(c);
      await nothingToOlga();
      const [, pat] = c.people;
      const hash = einHash(pat.employeeId, NY, ct, { ids: { NY: { source: null } } });
      const given = [["paper_handed", false, hash]];
      expect(await copies(env, pat.employeeId)).toEqual(given);

      await noon(env, 14);
      await typo(env, EIN_B);
      await dailyJob(env);
      await dailyJob(env);
      await nothingToOlga();
      expect(await copies(env, pat.employeeId)).toEqual(given);
      expect((await both(c))[1]).toEqual(STANDS);
      expect(await form(env, packet(pat.employeeId))).toEqual(
        packetOf(w2Pages(pat, shows(ein), printed({ NY: box15 }))),
      );
      expect((await both(c))[1]).toEqual(STANDS);
    },
  );
});

describe("a year recorded as not known by an earlier version (no question then)", () => {
  /** The first EIN was saved without a record of it, after the filing date. */
  async function recordedBefore(runs: readonly FxRun[], more: FxRun[] = []) {
    const c = await couple(runs);
    await give(c);
    for (const p of more.length > 0 ? c.people : []) await insertRuns(env, p.employeeId, more);
    await noon(env, 10);
    await savedByOldImage(env, EIN_A);
    await noon(env, 12);
    const id = await file(env, FILED_ON);
    expect((await filedEin(env, id)).map((r) => r.status)).toEqual([
      "not_recorded",
      "not_recorded",
    ]);
    expect(await filedLines(env, id, c.pat.employeeId)).toEqual([["NY", "ein_default"]]);
    return c;
  }

  it("a copy with no New York number stands, and a reprint still has none", async () => {
    const c = await recordedBefore(NY_ZERO);
    await dailyJob(env);
    await dailyJob(env);
    expect(await both(c)).toEqual([STANDS, STANDS]);
    // Box b is not compared: that version kept no record that the copy had no EIN.
    const [, pat] = c.people;
    const { pages, corrected } = await form(env, packet(pat.employeeId));
    expect([corrected, pages.flat().includes(digits(EIN_A))]).toEqual([false, false]);
  });

  it("guard: a copy with another amount is flagged", async () => {
    const more = run("2026-06", st("NY"), 0, { grossCents: 100_000 });
    expect(await both(await recordedBefore(NY_ZERO, [more]))).toEqual([FLAGGED, FLAGGED]);
  });
});

describe("ruling 26: the W-2 list says whether the EIN as filed is not known", () => {
  const flag = async (year = 2026) => {
    const { json } = await list(env, year);
    return (json as unknown as { einNotRecorded?: unknown }).einNotRecorded;
  };

  it.each([
    ["on_file", false],
    ["none", false],
    ["other", true],
  ] satisfies [BoxB, boolean][])(
    "box b %s: false while the year is not filed, then %s, also after a correction and another EIN; another year is its own",
    async (ein, want) => {
      const p = await person(env, "Fil Ed", [run("2025-03", st("NY")), ...NY]);
      const [extra] = await insertRuns(env, p.employeeId, [run("2026-06", st("NY"), 4_321)]);
      await firstEin(env);
      expect(await flag()).toBe(false);
      const { id } = await fileSent(env, { ein, box15: { NY: "blank" } });
      expect([await flag(), await flag(2025)]).toEqual([want, false]);
      await voidRun(env, extra?.id as number);
      await recompute(env as never, id);
      await noon(env, 14);
      await typo(env, EIN_B);
      expect(await flag()).toBe(want);
    },
  );

  it("recorded as not known by an earlier version: true", async () => {
    await person(env, "Fil Ed", NY);
    await noon(env, 10);
    await savedByOldImage(env, EIN_A);
    await noon(env, 12);
    await file(env, FILED_ON);
    expect(await flag()).toBe(true);
  });

  it("another EIN was in force and is recorded: false", async () => {
    await setEin(env, EIN_A);
    await person(env, "Fil Ed", NY);
    await noon(env, 10);
    await typo(env, EIN_B);
    await noon(env, 12);
    await file(env, FILED_ON);
    expect(await flag()).toBe(false);
  });
});
