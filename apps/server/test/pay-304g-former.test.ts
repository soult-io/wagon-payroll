/**
 * PAY-304 item 3, PR 2 — a former employee in a filed year who is owed a
 * corrected copy for the company name or address (ruling 67, and where it
 * meets ruling 66). Until a corrected copy is out, their own download shows the
 * last copy they were given. The daily job posts the corrected one online too,
 * once, and it stays owed on paper (ruling 80). When the paper copy is marked
 * as given before that, the PAY-217 rule
 * stays: 409 w2_not_available, and the versions given online open until their
 * access ends. A current employee, who then sees the corrected copy:
 * pay-304g-filed.test.ts, "ruling 66".
 *
 * Access to the 2026 W-2 ends with October 15, 2027, a Friday (26 CFR
 * 31.6051-1(j)(6)). Only a corrected copy posted ONLINE adds 90 days, so one
 * given on paper on September 1 does not (it would be November 30). The company
 * is in the Europe/Madrid time zone: that day ends at 22:00 UTC.
 *
 * Contract and helpers: pay-304g-harness.ts. Independent test author, written
 * against 384d50e3; the implementer may not edit this file. Synthetic data only.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Env222 } from "./pay-222-harness.js";
import { pdf } from "./pay-222-p2-pr2-harness.js";
import { givePaper, myW2 } from "./pay-299-harness.js";
import {
  boot304e,
  changedMails,
  daily,
  fileOn,
  given,
  goTo,
  type Label,
  listed,
  noAmountMoves,
  onl,
  type Person,
  prints,
  type Reasons,
  reset304e,
} from "./pay-304e-harness.js";
import { savePage } from "./pay-304g-harness.js";

let env: Env222;
beforeAll(async () => {
  env = await boot304e();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset304e(env));
noAmountMoves(() => env);

const day = (d: number) => `2027-01-${String(d).padStart(2, "0")}T11:00:00Z`;

async function leaves(p: Person): Promise<void> {
  await env.t.pglite.query(
    "UPDATE employees SET status = 'terminated', termination_date = '2027-01-12' WHERE id = $1",
    [p.employeeId],
  );
}
/** The answer to their own download: [status, body]. */
async function answer(p: Person, version?: number): Promise<unknown[]> {
  const res = await pdf(env, myW2(version), p.session as never);
  return [res.statusCode, res.statusCode === 200 ? "a PDF" : res.json()];
}
const NOT_AVAILABLE = [409, { error: "w2_not_available" }];
const ENDED = [403, { error: "account_disabled" }];

/** Their own list for 2026: what can be downloaded, and until when. */
async function mine(p: Person) {
  const res = await pdf(env, "/api/my/w2", p.session as never);
  expect(res.statusCode, res.body).toBe(200);
  const body = res.json() as {
    former?: unknown;
    w2s: {
      year: number;
      downloadable: boolean;
      accessThrough: string;
      versions: { downloadable: boolean }[];
    }[];
  };
  expect(body.former, "the list of a former employee").toBeDefined();
  expect(body.w2s.map((w) => w.year)).toEqual([2026]);
  const [w] = body.w2s;
  return {
    main: w?.downloadable,
    versions: w?.versions.map((v) => v.downloadable),
    through: w?.accessThrough,
  };
}
/** Every copy that counts as given online. */
const online = async (p: Person) =>
  (await given(env, p)).filter((g) => /^(portal_notice|employee_download) /.test(g));

interface Case {
  /** Saved before the filing, each calling the value before it wrong. */
  saves: [Label, Reasons][];
  /** What the versions given online show, in order. */
  had: string[];
  posted: string[];
}
const FIRST = "portal_notice no key";
const CASES: [string, Case][] = [
  ["the address was wrong", { saves: [["B", { address: "wrong" }]], had: ["A"], posted: [FIRST] }],
  ["the name was wrong", { saves: [["N", { name: "wrong" }]], had: ["A"], posted: [FIRST] }],
  [
    "the address was wrong twice, and the first corrected copy went online",
    {
      saves: [
        ["B", { address: "wrong" }],
        ["C", { address: "wrong" }],
      ],
      had: ["A", "B CORRECTED"],
      posted: [FIRST, "portal_notice B CORRECTED"],
    },
  ],
];

describe.each(CASES)("ruling 67, a former employee; %s", (_n, { saves, had, posted }) => {
  const last = had.at(-1) as string;
  const asFiled = `${saves.at(-1)?.[0]} CORRECTED`;

  /** Given online on the 6th, filed on the 12th, left by the 13th; the corrected copy is owed. */
  async function owedAndGone(): Promise<Person> {
    await goTo(env, day(5));
    const olga = await onl(env, "Olga Online");
    await goTo(env, day(6));
    await daily(env);
    for (const [i, [to, reasons]] of saves.entries()) {
      if (i > 0) await daily(env); // posts the one before
      await savePage(env, to, reasons);
    }
    await goTo(env, day(12));
    await fileOn(env, "2027-01-12");
    await goTo(env, day(13));
    await leaves(olga);
    expect((await listed(env, olga)).owed).toBe(true);
    return olga;
  }
  async function versionsOpen(p: Person): Promise<void> {
    for (const [i, label] of had.entries()) {
      expect([i + 1, await prints(env, `my version ${i + 1}`, p)]).toEqual([i + 1, label]);
    }
  }
  const every = had.map(() => true);

  it("before the daily job: the download shows the copy they were given, and nothing new counts as posted; then the corrected one is posted once, and is still owed on paper", async () => {
    const olga = await owedAndGone();
    const mails = await changedMails(env, olga);
    expect(await prints(env, "download", olga)).toBe(last);
    expect(await prints(env, "packet", olga)).toBe(asFiled);
    expect(await prints(env, "download", olga)).toBe(last); // printed, not handed over
    await versionsOpen(olga);
    expect(await mine(olga)).toEqual({ main: true, versions: every, through: "2027-10-15" });
    expect(await online(olga)).toEqual(posted);
    expect(await changedMails(env, olga)).toBe(mails);
    expect((await listed(env, olga)).owed).toBe(true); // looking at it settles nothing

    await daily(env);
    await daily(env);
    expect(await online(olga)).toEqual([...posted, `portal_notice ${asFiled}`]);
    expect(await changedMails(env, olga)).toBe(mails + 1);
    expect(await prints(env, "download", olga)).toBe(asFiled);
    await versionsOpen(olga);
    expect(await mine(olga)).toEqual({
      main: true,
      versions: [...every, true],
      through: "2027-10-15",
    });
    expect((await listed(env, olga)).owed).toBe(true);
    await givePaper(env, olga.employeeId);
    expect((await listed(env, olga)).owed).toBe(false);
  });

  it("after it is marked as given: not available, and the versions they were given online still open", async () => {
    const olga = await owedAndGone();
    const mails = await changedMails(env, olga);
    expect(await prints(env, "packet", olga)).toBe(asFiled);
    await givePaper(env, olga.employeeId);
    expect(await answer(olga)).toEqual(NOT_AVAILABLE);
    await versionsOpen(olga);
    await daily(env);
    expect(await answer(olga)).toEqual(NOT_AVAILABLE);
    expect(await answer(olga, had.length + 1)).toEqual(NOT_AVAILABLE); // paper is no online version
    expect(await mine(olga)).toEqual({ main: false, versions: every, through: "2027-10-15" });
    expect(await online(olga)).toEqual(posted);
    expect(await changedMails(env, olga)).toBe(mails);
    expect((await listed(env, olga)).owed).toBe(false);
  });
});

describe("ruling 67: the end of the access of a former employee", () => {
  const LAST = "2027-10-15T21:30:00Z";
  const OVER = "2027-10-15T22:30:00Z";

  async function owedAndGone(): Promise<Person> {
    await goTo(env, day(5));
    const olga = await onl(env, "Olga Online");
    await goTo(env, day(6));
    await daily(env);
    await savePage(env, "B", { address: "wrong" });
    await goTo(env, day(12));
    await fileOn(env, "2027-01-12");
    await leaves(olga);
    return olga;
  }

  it("marked as given on September 1: version 1 opens until the end of October 15, and not after it", async () => {
    const olga = await owedAndGone();
    await goTo(env, "2027-09-01T10:00:00Z");
    expect(await prints(env, "packet", olga)).toBe("B CORRECTED");
    await givePaper(env, olga.employeeId);
    await goTo(env, LAST);
    expect(await prints(env, "my version 1", olga)).toBe("A");
    expect(await answer(olga)).toEqual(NOT_AVAILABLE);
    await goTo(env, OVER);
    expect([await answer(olga, 1), await answer(olga)]).toEqual([ENDED, ENDED]);
  });

  it("never marked as given: the copy they were given opens until the end of October 15, and not after it", async () => {
    const olga = await owedAndGone();
    await goTo(env, LAST);
    expect(await prints(env, "download", olga)).toBe("A");
    await goTo(env, OVER);
    expect([await answer(olga), await answer(olga, 1)]).toEqual([ENDED, ENDED]);
    expect((await listed(env, olga)).owed).toBe(true); // still due on paper
  });
});
