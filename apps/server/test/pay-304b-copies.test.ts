/**
 * PAY-304 item 2, PR 1 — W-2s given to employees, and the mails, once the
 * year is filed without a New York number. Ruling 7: the box 15 answer alone
 * never corrects a copy; a copy with a blank box b is flagged when the year is
 * filed with an EIN, and one that was posted online is then corrected online (PAY-303). Independent test author, fail-first on 3ef1428; the
 * implementer may not edit this file. The rule and how the filed rows get
 * into the database: pay-304b-harness.ts. "guard:" = green before the change
 * too. Synthetic data only.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type Env222, hold, holdMail, run, visible } from "./pay-222-harness.js";
import { caRun, mails, online, packet, paper, pdf, release } from "./pay-222-p2-pr2-harness.js";
import { tickAt } from "./pay-295-harness.js";
import {
  copies,
  digits,
  EIN_A,
  EIN_B,
  einHash,
  givePaper,
  myW2,
  versionD,
} from "./pay-299-harness.js";
import { boot299b, reached, typo } from "./pay-299b-harness.js";
import {
  type BoxB,
  dailyJob,
  fileAnswered,
  firstEin,
  form,
  type Named,
  noon,
  onList,
  packetOf,
  person,
  plain,
  reset304b,
  rowsOf,
  touch,
  w2Pages,
} from "./pay-304b-harness.js";
import { insertRuns, list } from "./w2-state-harness.js";
import { type FxRun, st } from "./w2-state-oracle.js";

let env: Env222;
beforeAll(async () => {
  env = await boot299b();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset304b(env));

const A = digits(EIN_A);
const NY = [run("2026-03", st("NY"))];
const NY_ZERO = [run("2026-03", st("NY"), 0)];
const BOX_B: BoxB[] = ["on_file", "none", "other"];
const shows = (ein: BoxB) => (ein === "none" ? null : EIN_A);

/** Someone who gets the W-2 online and someone who gets it on paper. */
async function couple(runs: readonly FxRun[]) {
  const olga = await online(env, "Olga Online", runs);
  const pat = await paper(env, "Pat Paper", runs);
  await touch(env);
  const named = (p: { employeeId: number }, name: string): Named => ({
    employeeId: p.employeeId,
    name,
    runs,
  });
  const people = [named(olga, "Olga Online"), named(pat, "Pat Paper")] as const;
  return { olga, pat, people };
}
/** [copies, "changed" mails, corrected copy still owed] of both. */
const both = async ({ olga, pat }: Awaited<ReturnType<typeof couple>>) => [
  await reached(env, olga),
  await reached(env, pat),
];
const ONE_EACH = [
  [1, 0, false],
  [1, 0, false],
];
const givenNumbers = async () =>
  ((await list(env, 2026)).json as unknown as { stateNumberGiven: unknown }).stateNumberGiven;

describe("copies given with the EIN in box b and as the New York number", () => {
  it.each(BOX_B)(
    "box b %s: both stay in force: no copy, mail, CORRECTED mark or change reported, also after two daily jobs; a reprint shows the EIN",
    async (ein) => {
      const c = await couple(NY);
      const ct = await firstEin(env);
      await dailyJob(env);
      await givePaper(env, c.pat.employeeId);
      expect(await both(c)).toEqual(ONE_EACH);
      await fileAnswered(env, c.people, { ein, box15: { NY: "blank" } });
      const filed = await rowsOf(env, "w2_filed_figures");

      for (let i = 0; i < 2; i += 1) {
        await dailyJob(env);
        expect(await both(c)).toEqual(ONE_EACH);
      }
      const ids = { NY: { source: "ein_default" } } as const;
      for (const { employeeId } of c.people) {
        const [row] = await copies(env, employeeId);
        expect(row?.slice(1)).toEqual([false, einHash(employeeId, NY, ct, { ids })]);
        // The filing itself has no number: that is why the copy has to be "in force".
        expect(await onList(env, employeeId)).toEqual({
          blocked: false,
          sources: { NY: null },
          numbers: ["warn state_id_released NY"],
        });
      }
      const [olga, pat] = c.people;
      const given = (p: Named) => packetOf(w2Pages(p, EIN_A, { NY: A }));
      expect(await form(env, myW2(), c.olga.session)).toEqual(given(olga));
      expect(await form(env, packet(pat.employeeId))).toEqual(given(pat));
      expect(await givenNumbers()).toEqual(
        c.people.map(({ employeeId }) => ({ state: "NY", employeeId, otherChange: false })),
      );
      expect(await rowsOf(env, "w2_filed_figures")).toEqual(filed);
    },
  );

  it("a copy whose wages changed too is still reported and flagged, and New York is blank on a reprint", async () => {
    const pat = await paper(env, "Pat Paper", NY);
    await firstEin(env);
    await dailyJob(env);
    await givePaper(env, pat.employeeId);
    const more = run("2026-06", st("NY"), 2_500, { grossCents: 100_000 });
    await insertRuns(env, pat.employeeId, [more]);
    const filer = { employeeId: pat.employeeId, name: "Pat Paper", runs: [...NY, more] };
    await fileAnswered(env, [filer], { ein: "none", box15: { NY: "blank" } });
    await dailyJob(env);
    // A filed year is flagged; nothing is sent on its own (a Form W-2c follows).
    expect(await reached(env, pat)).toEqual([1, 0, true]);
    expect(await givenNumbers()).toEqual([
      { state: "NY", employeeId: pat.employeeId, otherChange: true },
    ]);
    expect(await form(env, packet(pat.employeeId))).toEqual(
      packetOf(w2Pages(filer, null, { NY: null }), true),
    );
  });
});

describe("copies given after the year is filed", () => {
  it.each(BOX_B)(
    "box b %s: they show what was filed, online (box b other: refused), on paper and as a stored version; two more daily jobs add nothing",
    async (ein) => {
      const c = await couple(NY);
      const ct = await firstEin(env);
      await fileAnswered(env, c.people, { ein, box15: { NY: "blank" } });
      await dailyJob(env);
      await givePaper(env, c.pat.employeeId);
      const [olga, pat] = c.people;
      const filed = (p: Named) => w2Pages(p, shows(ein), { NY: null });
      // PAY-316 V3: nobody can say which EIN was filed, so no first copy online.
      const refused = ein === "other";
      if (refused) {
        const res = await pdf(env, myW2(), c.olga.session);
        expect([res.statusCode, res.json()]).toEqual([409, { error: "w2_not_ready" }]);
        expect(await copies(env, olga.employeeId)).toEqual([]);
      } else {
        expect(await form(env, myW2(), c.olga.session)).toEqual(packetOf(filed(olga)));
      }
      const withCopy = refused ? [pat] : c.people;
      expect(await form(env, packet(pat.employeeId))).toEqual(packetOf(filed(pat)));
      for (const p of withCopy) {
        const digest = ein === "none" ? null : ct;
        expect((await copies(env, p.employeeId)).map((r) => r.slice(1))).toContainEqual([
          false,
          einHash(p.employeeId, NY, digest),
        ]);
      }
      const before = [await rowsOf(env, "w2_furnishings"), await rowsOf(env, "email_outbox")];
      await dailyJob(env);
      await dailyJob(env);
      expect(await rowsOf(env, "w2_furnishings")).toEqual(before[0]);
      expect(await mails(env, c.olga.userId, "w2_changed")).toEqual([]);

      // The stored version keeps what it showed after the EIN changes.
      await noon(env, 14);
      await typo(env, EIN_B);
      await dailyJob(env);
      for (const p of withCopy) {
        expect(await form(env, versionD(p.employeeId, 1))).toEqual(plain(filed(p)));
      }
      expect((await rowsOf(env, "w2_furnishings")).length).toBe(before[0]?.length);
    },
  );
});

describe("copies given with a blank box b, before the first EIN (New York without tax)", () => {
  // Box b "other" is left out: ruling 17 (PR 2) keeps such a copy in force.
  it.each(["on_file"] as const)(
    "box b %s: online one corrected W-2 (PAY-303), on paper flagged for the EIN; both leave New York blank",
    async (ein) => {
      const c = await couple(NY_ZERO);
      // Before the filing date, whatever the tests before this one did to the clock.
      await noon(env, 7);
      await tickAt(env, "2027-01-07");
      await givePaper(env, c.pat.employeeId);
      const ct = await firstEin(env);
      await fileAnswered(env, c.people, { ein, box15: { NY: "blank" } });
      await env.t.pglite.exec("UPDATE email_outbox SET status = 'sent'");
      await dailyJob(env);
      await dailyJob(env);
      expect(await both(c)).toEqual([
        [2, 1, false],
        [1, 0, true],
      ]);
      const [olga, pat] = c.people;
      expect(await form(env, myW2(), c.olga.session)).toEqual(
        packetOf(w2Pages(olga, EIN_A, { NY: null }), true),
      );
      expect(await form(env, packet(pat.employeeId))).toEqual(
        packetOf(w2Pages(pat, EIN_A, { NY: null }), true),
      );
      expect(await form(env, versionD(pat.employeeId, 1))).toEqual(
        plain(w2Pages(pat, null, { NY: null })),
      );
      expect(await copies(env, pat.employeeId)).toEqual([
        ["paper_handed", false, einHash(pat.employeeId, NY_ZERO, null)],
        ["admin_print", true, einHash(pat.employeeId, NY_ZERO, ct)],
      ]);
    },
  );

  it("guard: box b none: nothing to correct", async () => {
    const c = await couple(NY_ZERO);
    await dailyJob(env);
    await givePaper(env, c.pat.employeeId);
    await firstEin(env);
    await fileAnswered(env, c.people, { ein: "none", box15: { NY: "blank" } });
    await dailyJob(env);
    expect(await both(c)).toEqual(ONE_EACH);
  });
});

describe("the hold warning mail", () => {
  /** Every warning of one run, as read. */
  async function warnings(today = "2027-01-20"): Promise<string[]> {
    const before = (await holdMail(env)).length;
    await (await hold()).sendW2HoldWarnings(env.deps, { today });
    return (await holdMail(env)).slice(before).map((m) => `${m.subject} ${visible(m.bodyHtml)}`);
  }

  it.each(BOX_B)(
    "box b %s, California released by the owner, New York only answered: the mail names California and its employee, not New York",
    async (ein) => {
      const cal = await person(env, "Cal Released", [caRun()]);
      const ny = await person(env, "Nina Answered", NY);
      await release(env, "CA");
      await firstEin(env);
      await fileAnswered(env, [cal, ny], { ein, box15: { NY: "blank" } });
      expect((await onList(env, ny.employeeId)).numbers).toEqual(["warn state_id_released NY"]);
      const [mail, ...more] = await warnings();
      expect(more).toEqual([]);
      expect(mail).toContain("California");
      expect(mail).toContain("Cal Released");
      expect(mail).not.toContain("New York");
      expect(mail).not.toContain("Nina Answered");
    },
  );

  it("one W-2 with both: named for California only", async () => {
    const two = await person(env, "Two States", [caRun(), run("2026-05", st("NY"))]);
    await release(env, "CA");
    await firstEin(env);
    await fileAnswered(env, [two], { ein: "on_file", box15: { NY: "blank" } });
    expect((await onList(env, two.employeeId)).numbers).toEqual([
      "warn state_id_released CA",
      "warn state_id_released NY",
    ]);
    const [mail] = await warnings();
    expect(mail).toContain("California");
    expect(mail).toContain("Two States");
    expect(mail).not.toContain("New York");
  });

  it.each(BOX_B)("box b %s, no state released: no mail at all", async (ein) => {
    const ny = await person(env, "Nina Answered", NY);
    await firstEin(env);
    await fileAnswered(env, [ny], { ein, box15: { NY: "blank" } });
    expect((await onList(env, ny.employeeId)).numbers).toEqual(["warn state_id_released NY"]);
    expect(await warnings()).toEqual([]);
  });
});
