/**
 * PAY-304 item 3, PR 2 — a filed year: who is owed a corrected copy for the
 * company name is decided from the W-2 the employee HOLDS, the last one
 * delivered (ruling 68). An older W-2 with another amount or EIN, already
 * replaced, changes nothing. What follows from it is as before: rulings 43,
 * 56 to 58, 66 and 67; the daily job posts it to someone online (ruling 80).
 * And the time of the filing's own event (ruling 69).
 * Amounts changed after the filing: pay-304g-held-changed.test.ts.
 *
 * Published method: pay-304e-harness.ts (2026 General Instructions for Forms
 * W-2 and W-3, https://www.irs.gov/instructions/iw2w3).
 *
 * In `prints` and `given`, "old " is the amount before the June run; A has the
 * wrong name, N the right one. Contract and helpers: pay-304g-harness.ts.
 * Independent test author, fail-first on 58902462; the implementer may not
 * edit this file. Synthetic data only. "guard:" = green before the change too.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Env222 } from "./pay-222-harness.js";
import { openFiling, pdf, w2Row } from "./pay-222-p2-pr2-harness.js";
import { beforeStatement, digits, EIN_A, EIN_B, givePaper, myW2 } from "./pay-299-harness.js";
import { filingId, postFile } from "./pay-299b-harness.js";
import {
  beforeCompanyLock,
  boot304e,
  daily,
  fileOn,
  given,
  goTo,
  hand,
  listed,
  type Look,
  moreWages,
  newBaseline,
  noAmountMoves,
  onl,
  paper,
  type Person,
  prints,
  type Reasons,
  reset304e,
  w3Prints,
} from "./pay-304e-harness.js";
import { savePage } from "./pay-304g-harness.js";

let env: Env222;
beforeAll(async () => {
  env = await boot304e();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset304e(env));
noAmountMoves(() => env);

const WRONG = { name: "wrong" } as const;
const MOVE = { name: "changed" } as const;
const day = (d: number) => `2027-01-${String(d).padStart(2, "0")}T11:00:00Z`;
const DATE = (d: number) => day(d).slice(0, 10);

const row = async (p: Person) => {
  const { corrected, owed, notKnown } = await listed(env, p);
  const r = await w2Row(env, p.employeeId);
  // The figures are the ones as filed: absent, not false (ruling 72).
  expect(r).not.toHaveProperty("employerCorrectionBlocked");
  const { employerCorrectionOwed: why } = r;
  return { corrected, owed, notKnown, why };
};
const OWED = { corrected: true, owed: true, notKnown: false, why: true };
/** Nothing owed; "corrected" because an earlier W-2 had other figures. */
const SETTLED = { corrected: true, owed: false, notKnown: false, why: undefined };

const methods = async (p: Person) => {
  const { rows } = await env.t.pglite.query<{ method: string }>(
    "SELECT method FROM w2_furnishings WHERE employee_id = $1 ORDER BY id",
    [p.employeeId],
  );
  return rows.map((r) => r.method);
};
const posted = async (p: Person) => (await methods(p)).filter((m) => m === "portal_notice").length;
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

/** On the 5th Olga (online) and Pat (paper); on the 6th both get the W-2 with the name A. */
async function given6(): Promise<[Person, Person]> {
  await goTo(env, day(5));
  const olga = await onl(env, "Olga Online");
  const pat = await paper(env, "Pat Paper");
  await goTo(env, day(6));
  await daily(env);
  expect(await hand(env, pat)).toBe("A");
  return [olga, pat];
}
async function wagesOf(people: readonly Person[]): Promise<void> {
  for (const p of people) await moreWages(env, p);
  await newBaseline(env);
}
/** On the 7th the amount is corrected, and both get that corrected W-2, still with the name A. */
async function amountDelivered(): Promise<[Person, Person]> {
  const people = await given6();
  await goTo(env, day(7));
  await wagesOf(people);
  await daily(env);
  expect(await hand(env, people[1])).toBe("A CORRECTED");
  expect(await given(env, people[0])).toEqual([
    "portal_notice old no key",
    "portal_notice no key CORRECTED",
  ]);
  for (const p of people) expect([p.name, await row(p)]).toEqual([p.name, SETTLED]);
  return people;
}
/** Recorded on the 12th, before the daily job of that day. */
async function filed(on = 12): Promise<number> {
  await goTo(env, day(12));
  return fileOn(env, DATE(on));
}
const leaves = (p: Person) =>
  env.t.pglite.query(
    "UPDATE employees SET status = 'terminated', termination_date = '2027-01-12' WHERE id = $1",
    [p.employeeId],
  );

/** Owed on paper until it is marked as given: the print shows `want` with CORRECTED. */
async function owedUntilGiven(p: Person, want: string, o: Look = {}): Promise<void> {
  expect([p.name, await row(p)]).toEqual([p.name, OWED]);
  expect([p.name, await prints(env, "packet", p, o)]).toEqual([p.name, want]);
  // Printed, not handed over yet.
  expect([p.name, await row(p)]).toEqual([p.name, OWED]);
  await givePaper(env, p.employeeId);
  expect([p.name, await row(p)]).toEqual([p.name, SETTLED]);
  expect([p.name, await prints(env, "packet", p, o)]).toEqual([p.name, want]);
}

/** Ruling 80: the next daily job posts one corrected copy with one mail, and the one after it nothing. */
async function postedOnce(p: Person): Promise<void> {
  const [n, mails] = [await posted(p), await mailsTo(p)];
  await daily(env);
  expect([p.name, await posted(p), await mailsTo(p)]).toEqual([p.name, n + 1, mails + 1]);
  await jobsSendNothing([p]);
}

describe("ruling 68: an amount was corrected and delivered, then the name called wrong and N filed", () => {
  async function setUp(): Promise<[Person, Person]> {
    const people = await amountDelivered();
    await goTo(env, day(8));
    await savePage(env, "N", WRONG);
    await filed();
    expect(await w3Prints(env)).toBe("N");
    return people;
  }

  it("on paper: owed; no job, no mail; off the list once marked as given", async () => {
    const [, pat] = await setUp();
    await jobsSendNothing([pat]);
    await owedUntilGiven(pat, "N CORRECTED");
    await jobsSendNothing([pat]);
    expect(await row(pat)).toEqual(SETTLED);
    expect([await prints(env, "version 1", pat), await prints(env, "version 2", pat)]).toEqual([
      "old A",
      "A",
    ]); // for the admin, without the word CORRECTED
  });

  it("online: owed until the job posts it, once; the download shows the W-2 they hold until then, and the corrected one after it (rulings 66 and 80)", async () => {
    const [olga] = await setUp();
    const mails = await mailsTo(olga);
    expect(await prints(env, "download", olga)).toBe("A CORRECTED");
    expect(await row(olga)).toEqual(OWED); // looking at it settles nothing
    expect(await prints(env, "packet", olga)).toBe("N CORRECTED");
    expect(await prints(env, "download", olga)).toBe("A CORRECTED"); // printed, not posted
    expect([await row(olga), await posted(olga), await mailsTo(olga)]).toEqual([OWED, 2, mails]);
    await postedOnce(olga);
    expect(await row(olga)).toEqual(SETTLED);
    expect(await prints(env, "download", olga)).toBe("N CORRECTED");
    expect([
      await prints(env, "my version 1", olga),
      await prints(env, "my version 2", olga),
    ]).toEqual(["old A", "A CORRECTED"]);
    await daily(env);
    expect([await row(olga), await posted(olga)]).toEqual([SETTLED, 3]);
  });

  it("a former employee: owed; the download shows the W-2 they hold; marked as given before the daily job, it is not available (ruling 67)", async () => {
    const [olga] = await setUp();
    await goTo(env, day(13));
    await leaves(olga);
    expect(await row(olga)).toEqual(OWED);
    const had = await methods(olga);
    expect(await prints(env, "download", olga)).toBe("A CORRECTED");
    expect(await methods(olga)).toEqual(had);
    const versions = async () => [
      await prints(env, "my version 1", olga),
      await prints(env, "my version 2", olga),
    ];
    expect(await versions()).toEqual(["old A", "A CORRECTED"]);
    await owedUntilGiven(olga, "N CORRECTED");
    const res = await pdf(env, myW2(), olga.session as never);
    expect([res.statusCode, res.json()]).toEqual([409, { error: "w2_not_available" }]);
    expect(await versions()).toEqual(["old A", "A CORRECTED"]);
    await jobsSendNothing([olga]);
    expect(await row(olga)).toEqual(SETTLED);
  });
});

describe("ruling 68: the same corrected W-2 also fixes something else that was wrong before the filing", () => {
  it("the EIN and the name were wrong, answered in one save: owed, with the EIN and the name as filed", async () => {
    const people = await given6();
    await goTo(env, day(8));
    await savePage(env, "N", WRONG, { ein: EIN_B, einChangeReason: "typed_wrong" });
    await filed();
    const box15 = { NY: digits(EIN_B) }; // New York's number is the EIN
    const [olga, pat] = people;
    expect([await row(olga), await row(pat)]).toEqual([OWED, OWED]);
    await postedOnce(olga);
    expect(await row(olga)).toEqual(SETTLED);
    const now = { ...olga, printed: box15 };
    expect(await prints(env, "download", now, { ein: EIN_B })).toBe("N CORRECTED");
    await owedUntilGiven({ ...pat, printed: box15 }, "N CORRECTED", { ein: EIN_B });
    for (const p of people) {
      expect([p.name, await prints(env, "version 1", p, { ein: EIN_A })]).toEqual([p.name, "A"]);
    }
    expect(await w3Prints(env, box15, { ein: EIN_B })).toBe("N");
  });

  it.each([
    ["the amount changed first", true],
    ["the name was called wrong first", false],
  ])("an amount changed too, and neither was delivered; %s: owed, with both", async (_n, first) => {
    const people = await given6();
    await goTo(env, day(8));
    if (first) await wagesOf(people);
    await savePage(env, "N", WRONG);
    if (!first) await wagesOf(people);
    await filed();
    const [olga, pat] = people;
    expect([await row(olga), await row(pat)]).toEqual([OWED, OWED]);
    expect(await prints(env, "download", olga)).toBe("old A");
    await postedOnce(olga);
    expect(await row(olga)).toEqual(SETTLED);
    expect(await prints(env, "download", olga)).toBe("N CORRECTED");
    await owedUntilGiven(pat, "N CORRECTED");
    for (const p of people) {
      expect([p.name, await prints(env, "version 1", p)]).toEqual([p.name, "old A"]);
    }
    expect(await w3Prints(env)).toBe("N");
  });
});

describe("an amount was corrected and delivered: the held W-2 stands", () => {
  it.each([
    ["ruling 43: the name is called wrong only after the filing date", WRONG, 11, 10, "A"],
    ["a new name, not a mistake, before the filing", MOVE, 8, 12, "N"],
  ] as [string, Reasons, number, number, string][])(
    "guard: %s: nobody is owed a copy, online or on paper",
    async (_n, reasons, savedOn, filedOn, asFiled) => {
      const people = await amountDelivered();
      await goTo(env, day(savedOn));
      await savePage(env, "N", reasons);
      await filed(filedOn);
      expect(await w3Prints(env)).toBe(asFiled);
      await jobsSendNothing(people);
      for (const p of people) {
        expect([p.name, await row(p)]).toEqual([p.name, SETTLED]);
        expect([p.name, await prints(env, "packet", p)]).toEqual([p.name, "A CORRECTED"]);
      }
      expect(await prints(env, "download", people[0])).toBe("A CORRECTED");
    },
  );
});

/**
 * PGlite has one connection: the W-2 is written on it, inside the filing's
 * transaction, with the time its own later transaction has. The filing takes
 * no employee lock, so nothing holds that W-2 back in the app.
 */
describe("ruling 69: a W-2 is given while the filing waits for a lock", () => {
  type Filed = Awaited<ReturnType<typeof postFile>>;
  type Q = (text: string, params?: unknown[]) => Promise<unknown>;
  type During = (
    other: (q: Q) => Promise<void>,
    fn: () => Promise<Filed>,
  ) => Promise<{ result: Filed }>;
  const WAITS: [string, During][] = [
    [
      "the filing lock, its first statement",
      (other, fn) =>
        beforeStatement(env, async (n, q) => (n === 0 ? other(q as Q) : undefined), fn),
    ],
    ["the company row", (other, fn) => beforeCompanyLock(env, other as never, fn)],
  ];

  it.each(WAITS)(
    "%s: the filing's event isn't earlier, and the W-2 is reprinted as it was given",
    async (_n, during) => {
      await goTo(env, day(5));
      const [pat, quinn] = [await paper(env, "Pat Paper"), await paper(env, "Quinn Quiet")];
      await hand(env, pat); // only for its figures, which stay frozen
      const { rows: copy } = await env.t.pglite.query<{ hash: string }>(
        "SELECT boxes_hash AS hash FROM w2_furnishings WHERE employee_id = $1 LIMIT 1",
        [pat.employeeId],
      );
      await env.t.pglite.exec("TRUNCATE w2_furnishings");
      await goTo(env, day(6));
      await hand(env, quinn);
      await goTo(env, day(8));
      await savePage(env, "N", MOVE);
      await goTo(env, day(10));
      await savePage(env, "A"); // nobody has N
      await goTo(env, day(12));
      const id = await filingId(env);
      const { worksheetHash } = await openFiling(env, id);
      let gave = 0;
      // The database's own clock for the event, as for the W-2.
      await env.t.pglite.exec("ALTER TABLE audit_events DISABLE TRIGGER pay299b_at");
      try {
        const { result } = await during(
          async (q) => {
            vi.setSystemTime(Date.now() + 60_000); // the database's clock follows the faked one
            await q(
              `INSERT INTO w2_furnishings
                 (employee_id, tax_year, boxes_hash, hash_version, corrected, method, furnished_at)
               VALUES ($1, 2026, $2, 2, false, 'paper_handed', clock_timestamp())`,
              [pat.employeeId, copy[0]?.hash],
            );
            vi.setSystemTime(Date.now() + 1_000); // then the filing gets its lock
            gave += 1;
          },
          () => postFile(env, id, DATE(9), worksheetHash), // N was on file
        );
        expect([result.statusCode, gave]).toEqual([200, 1]);
      } finally {
        await env.t.pglite.exec("ALTER TABLE audit_events ENABLE TRIGGER pay299b_at");
      }
      const { rows } = await env.t.pglite.query(
        `SELECT f.furnished_at > a.created_at AS "eventEarlier",
                a.created_at > clock_timestamp() AS future
           FROM audit_events a, w2_furnishings f
          WHERE a.action = 'tax_filing.file' AND f.employee_id = $1`,
        [pat.employeeId],
      );
      expect.soft(rows).toEqual([{ eventEarlier: false, future: false }]);
      expect(await w3Prints(env)).toBe("N");
      expect(await prints(env, "version 1", pat)).toBe("A");
      expect((await listed(env, pat)).owed).toBe(false);
    },
  );
});
