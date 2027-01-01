/**
 * PAY-304 item 3, PR 2 — a filed year, a corrected W-2 owed for the company
 * name or address: it goes out as in an open year (ruling 80). A W-2 given
 * online is corrected online, with a notice, also after the filing with SSA:
 * 26 CFR 31.6051-1(j)(5)(iii), https://www.law.cornell.edu/cfr/text/26/31.6051-1.
 * What is posted shows every box as filed. Someone who left the online channel
 * also gets it on paper; an employee on paper gets paper and the courtesy mail.
 * An amount, a state line or the EIN corrected before the filing goes out too
 * (PAY-303, pay-303-b-*.test.ts). Consent given late: pay-304g-consent.test.ts.
 *
 * Published method: pay-304e-harness.ts (2026 General Instructions for Forms
 * W-2 and W-3, https://www.irs.gov/instructions/iw2w3). noAmountMoves compares
 * the deposits, the 941s, the 940 and the W-3 after every test.
 *
 * In `prints` and `given`, "old " is the amount before the June run; A has the
 * wrong name, N the right one. Contract and helpers: pay-304g-harness.ts.
 * Independent test author, fail-first on 3bec9bc0; the implementer may not
 * edit this file. Synthetic data only. "guard:" = green before the change too.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { withdrawConsent } from "./annual-w2-corrected-harness.js";
import { inviteAndOnboard } from "./flow-helpers.js";
import type { Env222 } from "./pay-222-harness.js";
import { w2Row } from "./pay-222-p2-pr2-harness.js";
import { recompute } from "./pay-236-harness.js";
import { digits, EIN_B, givePaper } from "./pay-299-harness.js";
import { typo } from "./pay-299b-harness.js";
import {
  BOX,
  boot304e,
  change,
  daily,
  filedKeys,
  fileOn,
  given,
  goTo,
  hand,
  join,
  moreWages,
  newBaseline,
  noAmountMoves,
  NY_RUN,
  onl,
  type Person,
  prints,
  reset304e,
  step,
  touch,
  w3Prints,
} from "./pay-304e-harness.js";
import { savePage } from "./pay-304g-harness.js";
import { createEmployee, insertRuns } from "./w2-state-harness.js";

let env: Env222;
beforeAll(async () => {
  env = await boot304e();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset304e(env));
noAmountMoves(() => env);

let filing = 0;
/** The W-3 no longer has the current amounts. */
let behind = false;
async function correctW3(): Promise<void> {
  behind = false;
  await recompute(env as never, filing);
  await newBaseline(env);
}
// Runs before the check of noAmountMoves, which compares the W-3 with the current amounts.
afterEach(async () => {
  if (behind) await correctW3();
});

const WRONG = { name: "wrong" } as const;
const day = (d: number) => `2027-01-${String(d).padStart(2, "0")}T11:00:00Z`;
const FIRST = "portal_notice no key";
const POSTED = "portal_notice N CORRECTED";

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
const OWED = { corrected: true, owed: true, why: true, blocked: "absent" };
const BLOCKED = { ...OWED, blocked: true };
const SETTLED = { corrected: true, owed: false, why: "absent", blocked: "absent" };

/** The mails about a corrected W-2: [subject, does it promise a paper copy]. */
async function changed(p: Person): Promise<[string, boolean][]> {
  const { rows } = await env.t.pglite.query<{ subject: string; html: string }>(
    `SELECT subject, body_html AS html FROM email_outbox
      WHERE user_id = $1 AND event_type = 'w2_changed' ORDER BY id`,
    [p.userId],
  );
  return rows.map((r) => [r.subject, r.html.includes("will also give you a paper copy")]);
}
/** Every mail to `p`, of any kind. */
async function mailsTo(p: Person): Promise<number> {
  const { rows } = await env.t.pglite.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM email_outbox WHERE user_id = $1",
    [p.userId],
  );
  return rows[0]?.n as number;
}
async function twoJobsSendNothing(p: Person): Promise<void> {
  const now = async () => [await given(env, p), await mailsTo(p)];
  const before = await now();
  await daily(env);
  await daily(env);
  expect(await now()).toEqual(before);
}
const notice = (box: keyof typeof BOX) =>
  `IMPORTANT TAX RETURN DOCUMENT AVAILABLE: Your corrected 2026 W-2 from ${BOX[box].name}`;

let seq = 0;
/** Has a login and gets the W-2 on paper. */
async function paperWithLogin(): Promise<Person> {
  seq += 1;
  const name = "Pia Paper";
  const { userId } = await inviteAndOnboard(env.t, {
    email: `pay304g-online-${seq}@example.com`,
    name,
  });
  const employeeId = await createEmployee(env, name, { userId });
  await insertRuns(env, employeeId, [NY_RUN]);
  await touch(env);
  return join({ employeeId, userId, name, runs: [NY_RUN] });
}
/** Olga got A online on the 6th. */
async function olgaHasA(): Promise<Person> {
  await goTo(env, day(5));
  const olga = await onl(env, "Olga Online");
  await goTo(env, day(6));
  await daily(env);
  expect(await given(env, olga)).toEqual([FIRST]);
  return olga;
}
/** Filed with a date in January and recorded at that time; no daily job since the last save. */
async function file(on = 12): Promise<void> {
  await goTo(env, day(12));
  filing = await fileOn(env, day(on).slice(0, 10));
}
/** A was called wrong on the 8th, and N is filed. */
async function filedRight(): Promise<void> {
  await goTo(env, day(8));
  await savePage(env, "N", WRONG);
  await file();
  expect(await w3Prints(env)).toBe("N");
}
async function amountChanges(p: Person): Promise<void> {
  await goTo(env, day(14));
  await moreWages(env, p);
  await newBaseline(env);
  behind = true;
}

describe("ruling 80: consent in force", () => {
  it("the daily job posts one corrected W-2, in every box as filed, with one notice; then it is off the list", async () => {
    const olga = await olgaHasA();
    await filedRight();
    const keys = await filedKeys(env, filing);
    expect(await row(olga)).toEqual(OWED);
    expect(await prints(env, "download", olga)).toBe("A"); // until it is posted
    expect(await given(env, olga)).toEqual([FIRST]);
    const mails = await mailsTo(olga);
    await daily(env);
    expect(await given(env, olga)).toEqual([FIRST, POSTED]);
    expect(await changed(olga)).toEqual([[notice("N"), false]]);
    expect(await mailsTo(olga)).toBe(mails + 1);
    expect(await row(olga)).toEqual(SETTLED);
    await twoJobsSendNothing(olga);
    expect(await prints(env, "download", olga)).toBe("N CORRECTED");
    expect(await prints(env, "my version 2", olga)).toBe("N CORRECTED");
    expect(await prints(env, "my version 1", olga)).toBe("A");
    expect(await prints(env, "copy D", olga)).toBe("N");
    expect([await filedKeys(env, filing), await w3Prints(env)]).toEqual([keys, "N"]);
  });

  it("a paper copy marked as given before the job doesn't replace the posting: posted and mailed once", async () => {
    const olga = await olgaHasA();
    await filedRight();
    expect(await hand(env, olga)).toBe("N CORRECTED");
    await daily(env);
    const online = (await given(env, olga)).filter((g) => g.startsWith("portal_notice"));
    expect(online).toEqual([FIRST, POSTED]);
    expect(await changed(olga)).toEqual([[notice("N"), false]]);
    expect(await row(olga)).toEqual(SETTLED);
    await twoJobsSendNothing(olga);
    expect(await prints(env, "download", olga)).toBe("N CORRECTED");
  });

  it("the company moves after the filing and before the job: what is posted shows the name and address as filed", async () => {
    const olga = await olgaHasA();
    await filedRight();
    await goTo(env, day(13));
    await savePage(env, "NB");
    await daily(env);
    expect(await given(env, olga)).toEqual([FIRST, POSTED]);
    expect((await changed(olga)).length).toBe(1);
    expect(await prints(env, "download", olga)).toBe("N CORRECTED");
    expect(await row(olga)).toEqual(SETTLED);
    await twoJobsSendNothing(olga);
  });

  it("blocked by a changed amount: nothing; still blocked, and nothing sent, once the W-3 has the new figures (PAY-303)", async () => {
    const olga = await olgaHasA();
    await filedRight();
    await amountChanges(olga);
    expect(await row(olga)).toEqual(BLOCKED);
    await twoJobsSendNothing(olga);
    await correctW3();
    expect(await row(olga)).toEqual(BLOCKED);
    await twoJobsSendNothing(olga);
    expect(await given(env, olga)).toEqual(["portal_notice old no key"]);
    expect(await changed(olga)).toEqual([]);
    expect(await prints(env, "download", olga)).toBe("old A");
    expect(await row(olga)).toEqual(BLOCKED);
  });
});

describe("ruling 80: other channels", () => {
  it.each([
    ["left the company", true],
    ["withdrew consent", false],
  ])(
    "%s after an online W-2: posted once, with a notice that also promises paper, and owed on paper until it is marked as given",
    async (_n, left) => {
      const olga = await olgaHasA();
      await filedRight();
      await goTo(env, day(13));
      if (left) {
        await env.t.pglite.query(
          "UPDATE employees SET status = 'terminated', termination_date = '2027-01-12' WHERE id = $1",
          [olga.employeeId],
        );
      } else {
        await withdrawConsent(env as never, olga as never);
      }
      expect(await row(olga)).toEqual(OWED);
      await daily(env);
      expect(await given(env, olga)).toEqual([FIRST, POSTED]);
      expect(await changed(olga)).toEqual([[notice("N"), true]]);
      await twoJobsSendNothing(olga);
      expect(await prints(env, "download", olga)).toBe("N CORRECTED");
      expect(await row(olga)).toEqual(OWED);
      expect(await prints(env, "packet", olga)).toBe("N CORRECTED");
      expect(await row(olga)).toEqual(OWED);
      await givePaper(env, olga.employeeId);
      expect(await row(olga)).toEqual(SETTLED);
      await twoJobsSendNothing(olga);
    },
  );

  it("on paper with a login: one courtesy mail, nothing posted, and owed until it is marked as given", async () => {
    await goTo(env, day(5));
    const pia = await paperWithLogin();
    await goTo(env, day(6));
    await daily(env);
    expect(await hand(env, pia)).toBe("A");
    const copies = await given(env, pia);
    await filedRight();
    expect(await changed(pia)).toEqual([]);
    await daily(env);
    expect((await changed(pia)).length).toBe(1);
    expect(await given(env, pia)).toEqual(copies);
    await twoJobsSendNothing(pia);
    expect(await row(pia)).toEqual(OWED);
    expect(await hand(env, pia)).toBe("N CORRECTED");
    expect(await row(pia)).toEqual(SETTLED);
    await twoJobsSendNothing(pia);
  });
});

/** The emails so far were sent: a corrected W-2 waits for the one before it (PAY-303). */
const mailsArrived = () => env.t.pglite.exec("UPDATE email_outbox SET status = 'sent'");

describe("the EIN alone was wrong and corrected before the filing", () => {
  it("one corrected W-2 with the EIN as filed, and one notice (PAY-303)", async () => {
    const olga = await olgaHasA();
    await mailsArrived();
    await goTo(env, day(8));
    await typo(env, EIN_B);
    await file();
    await daily(env);
    expect(await given(env, olga)).toHaveLength(2);
    expect(await changed(olga)).toEqual([[notice("A"), false]]);
    expect((await row(olga)).owed).toBe(false);
    const filed = { ...olga, printed: { NY: digits(EIN_B) } };
    expect(await prints(env, "download", filed, { ein: EIN_B })).toBe("A CORRECTED");
    await twoJobsSendNothing(olga);
  });
});

describe("nothing goes out in a filed year for these", () => {
  const CASES: [string, (olga: Person) => Promise<void>][] = [
    [
      "an amount changes after the filing",
      async (olga) => {
        await file();
        await amountChanges(olga);
      },
    ],
    [
      "the EIN is corrected after the filing",
      async () => {
        await file();
        await step(env);
        await typo(env, EIN_B);
      },
    ],
    [
      "a new name before the filing, not a mistake",
      async () => {
        await goTo(env, day(8));
        await savePage(env, "N", { name: "changed" });
        await file();
      },
    ],
    [
      "filed before this release: the name was changed and nobody was asked why",
      async () => {
        await goTo(env, day(8));
        await change(env, "N");
        await file();
      },
    ],
    [
      "ruling 43: the name is called wrong only after the filing date",
      async () => {
        await goTo(env, day(11));
        await savePage(env, "N", WRONG);
        await file(10);
      },
    ],
    [
      "ruling 57: the address was called wrong and filed right, but the name as filed is called wrong",
      async () => {
        await goTo(env, day(8));
        await savePage(env, "B", { address: "wrong" });
        await goTo(env, day(10));
        await savePage(env, "NB", WRONG);
        await file(9);
      },
    ],
  ];
  it.each(CASES)("guard: %s: no copy, no mail", async (_n, steps) => {
    const olga = await olgaHasA();
    await steps(olga);
    await twoJobsSendNothing(olga);
    expect(await given(env, olga)).toHaveLength(1);
    expect(await changed(olga)).toEqual([]);
    expect((await row(olga)).why).toBe("absent");
  });
});
