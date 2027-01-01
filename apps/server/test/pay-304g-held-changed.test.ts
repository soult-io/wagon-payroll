/**
 * PAY-304 item 3, PR 2 — the held W-2 has a name called wrong, the year was
 * filed with the right one, and then an amount changes: the employee stays
 * listed, but gets no corrected copy from the app, because it wouldn't match
 * what was filed (ruling 72); and an amount that changes without a wrong name,
 * as before (ruling 73). The text O1-G is typed out from the ruling, never
 * imported. Without an amount changed after the filing: pay-304g-held.test.ts.
 *
 * Published method: pay-304e-harness.ts (2026 General Instructions for Forms
 * W-2 and W-3, https://www.irs.gov/instructions/iw2w3).
 *
 * In `prints`, "old " is the amount before the June run; A has the wrong name,
 * N the right one. Contract and helpers: pay-304g-harness.ts. Independent test
 * author, fail-first on 58902462; the implementer may not edit this file.
 * Synthetic data only. "guard:" = green before the change too.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type Env222, ROOT } from "./pay-222-harness.js";
import { copyD, packet, pdf, w2Row } from "./pay-222-p2-pr2-harness.js";
import { recompute } from "./pay-236-harness.js";
import { givePaper, myW2 } from "./pay-299-harness.js";
import {
  boot304e,
  daily,
  fileOn,
  goTo,
  hand,
  type Label,
  moreWages,
  newBaseline,
  noAmountMoves,
  onl,
  paper,
  type Person,
  prints,
  type Reasons,
  reset304e,
  voidJune,
} from "./pay-304e-harness.js";
import { savePage, savesNothing } from "./pay-304g-harness.js";

let env: Env222;
beforeAll(async () => {
  env = await boot304e();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset304e(env));
/** The filing whose W-3 no longer has the current amounts. */
let behind: number | null = null;
/** The W-3 is corrected with the new figures. */
async function correctW3(): Promise<void> {
  if (behind === null) throw new Error("no amount changed after the filing");
  await recompute(env as never, behind);
  behind = null;
  await newBaseline(env);
}
/** Call in each block with W-2s: noAmountMoves compares the W-3 with the current amounts. */
function amountsAgree(): void {
  noAmountMoves(() => env);
  afterEach(async () => {
    if (behind !== null) await correctW3(); // runs first
  });
}

const day = (d: number) => `2027-01-${String(d).padStart(2, "0")}T11:00:00Z`;

const row = async (p: Person) => {
  const r = (await w2Row(env, p.employeeId)) as unknown as Record<string, unknown>;
  const said = (key: string) => (key in r ? r[key] : "absent");
  return {
    corrected: r.corrected,
    owed: r.correctionToFurnish,
    why: said("employerCorrectionOwed"),
    blocked: said("employerCorrectionBlocked"),
  };
};
const BLOCKED = { corrected: true, owed: true, why: true, blocked: true };
const OWED = { ...BLOCKED, blocked: "absent" };
const SETTLED = { corrected: true, owed: false, why: "absent", blocked: "absent" };

const methods = async (p: Person) => {
  const { rows } = await env.t.pglite.query<{ method: string }>(
    "SELECT method FROM w2_furnishings WHERE employee_id = $1 ORDER BY id",
    [p.employeeId],
  );
  return rows.map((r) => r.method);
};
/** Every mail to `p`, of any kind. */
async function mailsTo(p: Person): Promise<number> {
  if (p.userId === undefined) return 0;
  const { rows } = await env.t.pglite.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM email_outbox WHERE user_id = $1",
    [p.userId],
  );
  return rows[0]?.n as number;
}
/** Two daily jobs send these people nothing and record nothing. */
async function jobsSendNothing(people: readonly Person[]): Promise<void> {
  const now = async () => {
    const out: unknown[] = [];
    for (const p of people) out.push([p.name, await methods(p), await mailsTo(p)]);
    return out;
  };
  const before = await now();
  await daily(env);
  await daily(env);
  expect(await now()).toEqual(before);
}
const markGiven = (p: Person) =>
  env.t.app.inject({
    method: "POST",
    url: `/api/admin/annual-forms/w2/${p.employeeId}/furnished-on-paper?year=2026`,
    headers: env.admin,
  });
/**
 * The packet can't be printed or marked as given, and every table stays as it
 * was. Copy D, the owner's own, can still be downloaded.
 */
async function refusedForNow(p: Person, error = "w2_not_ready"): Promise<void> {
  const tries = [
    ["marked", () => markGiven(p)],
    ["printed", () => pdf(env, packet(p.employeeId))],
  ] as const;
  for (const [what, attempt] of tries) {
    const res = await savesNothing(env, attempt);
    expect([what, res.statusCode, res.json()]).toEqual([
      what,
      409,
      expect.objectContaining({ error }),
    ]);
  }
  expect((await pdf(env, copyD(p.employeeId))).statusCode).toBe(200);
}

/** On the 6th Olga (online) and Pat (paper) get A; then the save; filed on the 12th. */
async function filed(to: Label | null, reasons: Reasons = {}): Promise<[Person, Person]> {
  await goTo(env, day(5));
  const olga = await onl(env, "Olga Online");
  const pat = await paper(env, "Pat Paper");
  await goTo(env, day(6));
  await daily(env);
  expect(await hand(env, pat)).toBe("A");
  await goTo(env, day(8));
  if (to) await savePage(env, to, reasons);
  await goTo(env, day(12));
  filing = await fileOn(env, "2027-01-12");
  return [olga, pat];
}
let filing = 0;
/** On the 14th the amounts of these people change; the W-3 as filed stays. */
async function amountsChange(people: readonly Person[]): Promise<void> {
  await goTo(env, day(14));
  for (const p of people) await moreWages(env, p);
  await newBaseline(env);
  behind = filing;
}
const wrongNameFiledRight = () => filed("N", { name: "wrong" });
async function leaves(p: Person): Promise<void> {
  await goTo(env, day(13));
  await env.t.pglite.query(
    "UPDATE employees SET status = 'terminated', termination_date = '2027-01-12' WHERE id = $1",
    [p.employeeId],
  );
}

/** The ordinary case of ruling 68: printed as filed with CORRECTED, then marked as given. */
async function owedUntilGiven(p: Person): Promise<void> {
  expect([p.name, await row(p)]).toEqual([p.name, OWED]);
  expect([p.name, await prints(env, "packet", p)]).toEqual([p.name, "N CORRECTED"]);
  expect([p.name, await row(p)]).toEqual([p.name, OWED]);
  await givePaper(env, p.employeeId);
  expect([p.name, await row(p)]).toEqual([p.name, SETTLED]);
}

/** Ruling 80: not blocked, so the next daily job posts one corrected copy with one mail. */
async function postedOnce(p: Person): Promise<void> {
  const [had, mails] = [await methods(p), await mailsTo(p)];
  await daily(env);
  expect([p.name, await methods(p), await mailsTo(p)]).toEqual([
    p.name,
    [...had, "portal_notice"],
    mails + 1,
  ]);
  expect([p.name, await row(p)]).toEqual([p.name, SETTLED]);
  await jobsSendNothing([p]);
}

describe("ruling 72: A was called wrong and N filed, then an amount changes", () => {
  amountsAgree();

  it("on paper: listed and blocked; no print and no mark; no job, no mail", async () => {
    const [, pat] = await wrongNameFiledRight();
    expect(await row(pat)).toEqual(OWED);
    await amountsChange([pat]);
    expect(await row(pat)).toEqual(BLOCKED);
    await refusedForNow(pat);
    await jobsSendNothing([pat]);
    expect(await row(pat)).toEqual(BLOCKED);
    expect(await prints(env, "version 1", pat)).toBe("old A");
  });

  it.each([
    ["online", false],
    ["a former employee", true],
  ])(
    "%s: listed and blocked; no print and no mark; the download shows the W-2 they hold; nothing is posted, no mail",
    async (_n, former) => {
      const [olga] = await wrongNameFiledRight();
      if (former) await leaves(olga);
      await amountsChange([olga]);
      expect(await row(olga)).toEqual(BLOCKED);
      await refusedForNow(olga);
      await jobsSendNothing([olga]);
      expect(await prints(env, "download", olga)).toBe("old A");
      expect(await prints(env, "my version 1", olga)).toBe("old A");
      await jobsSendNothing([olga]);
      expect((await methods(olga)).filter((m) => m === "portal_notice")).toHaveLength(1);
      expect(await row(olga)).toEqual(BLOCKED);
    },
  );

  it("then the W-3 is corrected with the new figures: still blocked, and nothing goes out (PAY-303)", async () => {
    const people = await wrongNameFiledRight();
    await amountsChange(people);
    for (const p of people) expect([p.name, await row(p)]).toEqual([p.name, BLOCKED]);
    await correctW3();
    for (const p of people) {
      expect([p.name, await row(p)]).toEqual([p.name, BLOCKED]);
      await refusedForNow(p);
    }
    await jobsSendNothing(people);
    expect(await prints(env, "download", people[0])).toBe("old A");
  });

  it("then the amounts are again the ones as filed: no longer blocked, the ordinary case", async () => {
    const people = await wrongNameFiledRight();
    await amountsChange(people);
    for (const p of people) expect([p.name, await row(p)]).toEqual([p.name, BLOCKED]);
    for (const p of people) await voidJune(env, p);
    behind = null;
    await newBaseline(env);
    const [olga, pat] = people;
    expect([await row(olga), await row(pat)]).toEqual([OWED, OWED]);
    expect(await prints(env, "download", olga)).toBe("A");
    await postedOnce(olga);
    expect(await prints(env, "download", olga)).toBe("N CORRECTED");
    await owedUntilGiven(pat);
  });

  it("only one employee's amounts changed: the other one isn't blocked, and gets the corrected copy", async () => {
    const [olga, pat] = await wrongNameFiledRight();
    await amountsChange([olga]);
    expect([await row(olga), await row(pat)]).toEqual([BLOCKED, OWED]);
    await owedUntilGiven(pat);
    await refusedForNow(olga);
    expect(await row(olga)).toEqual(BLOCKED);
  });

  it.each([
    ["online", 0],
    ["on paper", 1],
  ])(
    "the figures as filed of one employee aren't on record (%s): blocked too, though no amount changed; the other one isn't",
    async (_n, i) => {
      const people = await wrongNameFiledRight();
      const [gone, other] = [people[i], people[1 - i]] as [Person, Person];
      await env.t.pglite.exec(`
        ALTER TABLE w2_filed_figures DISABLE TRIGGER USER;
        DELETE FROM w2_filed_figures WHERE employee_id = ${gone.employeeId};
        ALTER TABLE w2_filed_figures ENABLE TRIGGER USER;`);
      expect([await row(gone), await row(other)]).toEqual([BLOCKED, OWED]);
      await refusedForNow(gone);
      const before = await methods(gone);
      if (other.session) await postedOnce(other);
      await jobsSendNothing(people);
      expect(await methods(gone)).toEqual(before);
      if (gone.session) expect(await prints(env, "download", gone)).toBe("A");
      expect(await row(gone)).toEqual(BLOCKED);
      if (!other.session) await owedUntilGiven(other);
    },
  );
});

// PAY-317, ruling F6: ruling 73's print of the current figures ended.
describe("an amount changes after the filing, and no name was called wrong", () => {
  amountsAgree();

  it.each([
    ["no save", null, {}],
    ["a new name, not a mistake, before the filing", "N", { name: "changed" }],
  ] as [string, Label | null, Reasons][])(
    "%s: nothing is printed or marked, online a download of the copy they have; nothing owed, no flag",
    async (_n, to, reasons) => {
      const people = await filed(to, reasons);
      const [olga] = people;
      await amountsChange(people);
      await jobsSendNothing(people);
      // The page shows an online employee only with a flag.
      for (const p of people) {
        expect([p.name, await row(p)]).toEqual([p.name, { ...SETTLED, corrected: false }]);
        await refusedForNow(p, "w2_not_as_filed");
      }
      expect((await pdf(env, myW2(), olga.session as never)).statusCode).toBe(200);
      // PAY-316 V1: the copy posted on the 6th, as it was, also when the name is another one now.
      expect(await prints(env, "download", olga)).toBe("old A");
    },
  );
});

describe("the text O1-G above the list", () => {
  interface Copy {
    blockedCorrectionText(count: number, year: number): string;
  }
  const lib = async () =>
    (await import(resolve(ROOT, "apps/web/src/lib/w2-employer-copy.ts"))) as Copy;
  const several = (n: number, year: number) =>
    `${n} employees still need a corrected ${year} W-2 with the right business name or address. But other details on their W-2s may have changed here after you marked the W-2s as filed. Don't give them new copies from this app, because they may not match what you filed. If what you filed was wrong, they need a Form W-2c, which this app doesn't make. Contact support.`;

  it("one employee", async () => {
    expect((await lib()).blockedCorrectionText(1, 2026)).toBe(
      "1 employee still needs a corrected 2026 W-2 with the right business name or address. But other details on their W-2 may have changed here after you marked the W-2s as filed. Don't give them a new copy from this app, because it may not match what you filed. If what you filed was wrong, they need a Form W-2c, which this app doesn't make. Contact support.",
    );
  });

  it.each([
    [2, 2026],
    [11, 2027],
  ])("%i employees, %i", async (n, year) => {
    expect((await lib()).blockedCorrectionText(n, year)).toBe(several(n, year));
  });

  it("the filing page shows it, in its own banner", () => {
    const view = resolve(ROOT, "apps/web/src/views/admin/AdminFilingDetailView.vue");
    const source = readFileSync(view, "utf8");
    const parts = ['data-testid="w2-filed-correction-blocked"', "blockedCorrectionText("];
    expect(parts.filter((part) => !source.includes(part))).toEqual([]);
  });
});
