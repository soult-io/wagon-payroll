/**
 * PAY-317, ruling F10 — an employee who is in an earlier record of the filing
 * and not in the latest one: nobody can tell which W-2 SSA has, so no new W-2
 * goes out by any route, the owner is sent to support, and the copy the
 * employee has stays theirs (contract section 14, D1 to D9; 2026 General
 * Instructions for Forms W-2 and W-3, p. 27 and 28,
 * https://www.irs.gov/pub/irs-pdf/iw2w3.pdf).
 * Independent test author; contract, amounts and days in pay-317-harness.ts.
 * The implementer may not edit this file. Synthetic data only.
 *
 * Revision 1, January 12, 2027: Ann (or Pat) and Bob, box 1 5,123.47 each. On
 * the 14th all of her pay is voided and "Recompute worksheet" stores revision 2
 * with Bob alone, so the W-3 has box 1 5,123.47. Then she is paid again:
 * 5,123.47 as in revision 1, or 6,123.47. It is the 15th.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { furnishCorrectionIfNeeded } from "../src/filings/w2-furnish.js";
import { setPii, UNREADABLE } from "./pay-222-harness.js";
import { w3Url } from "./pay-222-p2-pr2-harness.js";
import { pageStrings } from "./pay-223-harness.js";
import { filedRows, filedText, filingRow, recompute } from "./pay-236-harness.js";
import { clearMail, got, notifiedYear, oneNotice } from "./pay-295-harness.js";
import { filingId } from "./pay-299b-harness.js";
import { save } from "./pay-304e-harness.js";
import {
  addRuns,
  amounts,
  AS_FILED,
  dailyRun,
  download,
  electronic,
  fileEinNotRecorded,
  fileIt,
  give,
  goTo,
  JUNE,
  MARCH,
  mark,
  mismatch,
  named,
  notSent,
  type Person,
  print,
  theList,
  twoRuns,
  voidPay,
  withdraw,
} from "./pay-316-harness.js";
import { emailParts, noteText, PAPER_TAG, ROW, type Situation, who } from "./pay-316-pr2-copy.js";
import { cells, DAY, FILING_PAGE, noteOf, type Row, row, tags } from "./pay-316-pr2-fixtures.js";
import { bodyOfMail, mailsOfA, send } from "./pay-316-pr2-harness.js";
import {
  all,
  byTag,
  byTestId,
  type El,
  openPages,
  type Page,
  type Pages,
  text,
} from "./pay-316-pr2-page.js";
import {
  ann,
  arrays,
  ASK,
  AUGUST,
  boot317,
  canPrint,
  cannot,
  copyDLook,
  type Env317,
  errorOf,
  given,
  handed,
  leaves,
  look,
  methodsOf,
  nothing,
  offered,
  openLink,
  packetLook,
  pat,
  PEOPLE,
  plainCopyD,
  printed,
  recorded,
  refusesBoth,
  request,
  reset317,
  said,
  versionCopyD,
} from "./pay-317-harness.js";
import {
  bothRefuse,
  bothWork,
  bounce,
  differing,
  entry,
  type How,
  HOWS,
  lists,
  receives,
  rowOf,
} from "./pay-317-i-harness.js";
import { T206, T206_FAILED } from "./pay-303-a-copy.js";
import * as T from "./pay-317-page-copy.js";
import {
  apart,
  buttons,
  copiesAgree,
  differs,
  docs,
  gone,
  listWith,
  nameOf,
  seen,
  show,
  times,
  world,
} from "./pay-317-page-driver.js";
import { consentViaApi } from "./w2-consent-fixture.js";
import type { FxRun } from "./w2-state-oracle.js";

let env: Env317;
let pages: Pages;
beforeAll(async () => {
  pages = await openPages();
  env = await boot317();
}, 180_000);
afterAll(async () => {
  await pages.close();
  await env.close();
});
beforeEach(async () => reset317(env));

// ------------------------------------------------------------------ who is in which revision

const BOTH = [MARCH, JUNE];
/** What she is paid after revision 2. */
const AGAIN: [string, FxRun[]][] = [
  ["paid as in revision 1 again", [MARCH]],
  ["paid another amount", BOTH],
];
const WHO = PEOPLE.flatMap(([channel, make]) =>
  AGAIN.map(([pay, runs]) => [channel, pay, make, runs] as const),
);
const DIFFERENT = "w2_revisions_differ";
/** Her entry of the list: refused, with the reason that leads to support. */
const refused = (p: Person, o: Parameters<typeof cannot>[2] = {}) =>
  cannot(p, DIFFERENT, { revision: 2, ...o });

const bob = () => electronic(env, "Bob Matches");
/** The employees of each revision, in order. */
async function revisions(id: number): Promise<number[][]> {
  const out: number[][] = [];
  for (const r of await filedRows(env as never, id)) {
    out[r.revision - 1] = [...(out[r.revision - 1] ?? []), r.employee_id];
  }
  return out;
}
/** Filed with `p` and Bob, stored again with Bob alone, then `again`; the 15th. */
async function leftOut(
  p: Person,
  again: readonly FxRun[] = [],
  filing: (env: Env317) => Promise<number> = fileIt,
): Promise<{ id: number; other: Person }> {
  const other = await bob();
  const id = await filing(env);
  await goTo(env, 14);
  await voidPay(env, p);
  await recompute(env as never, id);
  expect(await revisions(id)).toEqual([[p.employeeId, other.employeeId], [other.employeeId]]);
  if (again.length > 0) await addRuns(env, p, again);
  await goTo(env, 15);
  return { id, other };
}
/** Neither print is possible, nothing is written, and the row offers no corrected W-2. */
async function noNewW2(p: Person): Promise<void> {
  await bothRefuse(env, p);
  await refusesBoth(env, p, { error: DIFFERENT }, ASK, 2);
  expect(await rowOf(env, p)).toMatchObject({
    filedMismatch: "differs",
    corrected: false,
    correctionToFurnish: false,
  });
}
/** What a late issue does for her W-2, on the 15th. */
const lateIssue = (p: Person) =>
  env.t.db.transaction((tx) =>
    furnishCorrectionIfNeeded(tx as never, env.t.config, p.employeeId, 2026, "2027-01-15"),
  );
/** A late issue, two daily runs and a consent given again: no email and no new copy. */
async function sendsNothing(p: Person, rows: string[]): Promise<void> {
  await clearMail(env);
  expect(await nothing(env, () => lateIssue(p))).toBeNull();
  await twoRuns(env);
  expect(await got(env, p)).toEqual({ mails: [], rows });
  await withdraw(env, p);
  await clearMail(env);
  const res = await consentViaApi(env.t, p.session);
  expect(res.statusCode, res.body).toBe(200);
  await dailyRun(env, 23);
  const after = await got(env, p);
  expect(after.rows).toEqual(rows);
  expect(after.mails.filter((m) => /^w2_(available|changed)/.test(m))).toEqual([]);
}

// ------------------------------------------------------------------ nobody gave her a W-2

describe("K. in revision 1, not in revision 2, and never given a W-2", () => {
  it.each(WHO)("%s, %s: no W-2 by any route, and support", async (channel, _n, make, again) => {
    const p = await make(env);
    await leftOut(p, again);
    expect(await mismatch(env, p)).toBe("differs");
    const { asFiled, givenAsFiled } = await arrays(env);
    expect([asFiled, givenAsFiled]).toEqual([[refused(p)], []]);
    expect(await notSent(env)).toEqual(channel === "electronic" ? [named(p, "differs")] : []);
    expect((await theList(env)).recomputeSafe).toBe(false);
    await noNewW2(p);
    expect((await nothing(env, () => download(env, p))).statusCode).not.toBe(200);
    expect(said(await plainCopyD(env, p)), "Copy D").toEqual([200, "PDF"]);
    expect(await methodsOf(env, p)).toEqual([]);
  });

  it.each(WHO)("%s, %s: nothing is sent", async (_c, _n, make, again) => {
    const p = await make(env);
    await notifiedYear(env);
    await leftOut(p, again);
    // A first consent too, for somebody on paper.
    expect((await consentViaApi(env.t, p.session)).statusCode).toBe(200);
    await sendsNothing(p, []);
  });

  it.each(PEOPLE)("%s, she left the company: the same", async (_c, make) => {
    const p = await make(env);
    await leftOut(p, [MARCH]);
    await leaves(env, p);
    expect(await offered(env, p)).toEqual(refused(p));
    await noNewW2(p);
    expect((await nothing(env, () => download(env, p))).statusCode).not.toBe(200);
  });

  it.each(PEOPLE)("%s, her W-2 of now is on hold: support, too", async (_c, make) => {
    const p = await make(env);
    await leftOut(p, [MARCH]);
    await setPii(env, p.employeeId, { taxId: UNREADABLE });
    expect(await offered(env, p)).toEqual(refused(p, { now: "on_hold" }));
    await refusesBoth(env, p, { error: DIFFERENT }, ASK, 2);
    await bothRefuse(env, p, "w2_not_ready");
  });

  it.each(PEOPLE)("%s, the EIN as filed is not recorded: the same", async (_c, make) => {
    const p = await make(env);
    await leftOut(p, [MARCH], fileEinNotRecorded);
    expect(await offered(env, p)).toEqual(refused(p));
    await noNewW2(p);
  });
});

describe("K. no W-2 now", () => {
  it.each(PEOPLE)("%s: listed for support, and named if electronic", async (channel, make) => {
    const p = await make(env);
    await leftOut(p);
    expect(await mismatch(env, p)).toBe("no row");
    expect((await arrays(env)).asFiled).toEqual([refused(p, { now: "no_w2_now" })]);
    expect(await notSent(env)).toEqual(channel === "electronic" ? [named(p, "differs", true)] : []);
    await refusesBoth(env, p, { error: DIFFERENT }, ASK, 2);
    for (const act of [print, mark]) {
      expect((await nothing(env, () => act(env, p))).statusCode).toBe(404);
    }
    await clearMail(env);
    await twoRuns(env);
    expect(await got(env, p)).toEqual({ mails: [], rows: [] });
  });

  it.each(PEOPLE)(
    "%s, and somebody else is in no revision: Recompute isn't safe",
    async (_c, make) => {
      const p = await make(env);
      const lee = await electronic(env, "Lee Missing", []);
      await leftOut(p);
      await addRuns(env, lee, [MARCH]);
      expect(await mismatch(env, lee)).toBe("not_in_filing");
      expect((await theList(env)).recomputeSafe).toBe(false);
    },
  );
});

// ------------------------------------------------------------------ she has a W-2

/** Her entry of the list of those whose W-2 may not be the filed one. */
const CHANGED = { recordChanged: true };

describe("K. she has the W-2 of revision 1, and nothing here can be compared with it", () => {
  const NOW: [string, FxRun[], boolean][] = [
    ["on hold", [MARCH], true],
    ["no W-2 now", [], false],
  ];
  const CASES = NOW.flatMap(([now, runs, held]) =>
    HOWS.map((how) => [now, how, runs, held] as const),
  );
  it.each(CASES)("%s, given %s: still listed for support", async (_n, how, runs, held) => {
    const p = await ann(env);
    await receives(env, p, how);
    await leftOut(p, runs);
    if (held) await setPii(env, p.employeeId, { taxId: UNREADABLE });
    const listed = await differing(env, p);
    expect(listed).toMatchObject({ ...CHANGED, bounced: how === HOWS[2] });
    expect(listed?.legalName, "the name, where no row has it").toBe(held ? undefined : p.name);
    expect(await offered(env, p)).toBeUndefined();
    expect(await notSent(env)).toEqual([]);
    for (const act of [print, mark]) {
      expect((await nothing(env, () => act(env, p))).statusCode).toBe(held ? 409 : 404);
    }
  });

  it.each(["on paper", "online"] as How[])(
    "the EIN as filed is not recorded, other pay, given %s: no corrected W-2 is owed",
    async (how) => {
      const p = await ann(env);
      await receives(env, p, how);
      await leftOut(p, BOTH, fileEinNotRecorded);
      expect(await differing(env, p)).toMatchObject({ ...CHANGED, bounced: false });
      expect(await rowOf(env, p)).toMatchObject({
        filedMismatch: "differs",
        corrected: false,
        correctionToFurnish: false,
      });
      await bothRefuse(env, p);
    },
  );
});

describe.each(HOWS)("K. she has the W-2 of revision 1, %s", (how: How) => {
  const has = async (again: readonly FxRun[]): Promise<Person> => {
    const p = await ann(env);
    await receives(env, p, how);
    await leftOut(p, again);
    return p;
  };

  it("paid another amount: no new W-2, and nobody can say whether hers is right", async () => {
    const p = await has(BOTH);
    expect(await differing(env, p)).toMatchObject({ ...CHANGED, bounced: how === HOWS[2] });
    expect(await offered(env, p)).toBeUndefined();
    expect(await notSent(env)).toEqual([]);
    expect((await theList(env)).recomputeSafe).toBe(false);
    await bothRefuse(env, p);
    await refusesBoth(env, p, { error: "w2_already_given" }, ASK, 2);
    expect(await rowOf(env, p)).toMatchObject({
      filedMismatch: "differs",
      corrected: false,
      correctionToFurnish: false,
    });
  });

  it("paid as in revision 1 again: the same copy can be printed again, without a mark", async () => {
    const p = await has([MARCH]);
    expect(await differing(env, p)).toMatchObject({ ...CHANGED, bounced: how === HOWS[2] });
    expect(await mismatch(env, p)).toBe("differs");
    await bothWork(env, p, {});
  });

  if (how !== HOWS[2]) {
    it.each(AGAIN)(
      how === "online"
        ? "%s: her download is the copy she has, and nothing is sent"
        : "%s: no download, because it never went online (PAY-303), and nothing is sent",
      async (_n, runs) => {
        const p = await has(runs);
        const res = await nothing(env, () => download(env, p));
        if (how === "online") expect(await look(res)).toEqual(packetLook(p));
        else expect(res.statusCode).toBe(409);
        await sendsNothing(p, await methodsOf(env, p));
      },
    );
  }
});

describe("K. she has a W-2, more cases", () => {
  it.each([
    ["paid as in revision 1 again", true, [MARCH]],
    ["paid another amount", false, BOTH],
  ] as [string, boolean, FxRun[]][])(
    "it went online and she left, %s: the mark on paper is possible: %s",
    async (_n, possible, again) => {
      const p = await ann(env);
      await receives(env, p, "online");
      await leftOut(p, again);
      await leaves(env, p);
      expect(await differing(env, p)).toMatchObject({ ...CHANGED, bounced: false });
      const former = (await lists(env)).formerEmployeeAccess;
      expect(former.map((e) => [e.employeeId, e.canMarkPaper])).toEqual([[p.employeeId, possible]]);
      // PAY-303: the copy that went online stays hers, whatever her pay is now.
      expect(await look(await download(env, p))).toEqual(packetLook(p));
      expect(await look(await versionCopyD(env, p))).toEqual(copyDLook(p));
      if (possible) await bothWork(env, p, {});
      else await bothRefuse(env, p);
    },
  );

  it("the business name on it was called wrong before the filing: no corrected W-2 either", async () => {
    const p = await ann(env);
    await receives(env, p, "on paper");
    await goTo(env, 9);
    await save(env, "N", { name: "wrong" });
    await leftOut(p, [MARCH]);
    await bothRefuse(env, p, "w2_not_ready");
    await sendsNothing(p, ["paper_handed"]);
  });
});

describe("K. recordChanged is said of nobody else", () => {
  it.each([
    ["on paper", "on paper"],
    ["online", "online"],
  ] as [string, How][])("given %s, in the only revision, then other pay", async (_n, how) => {
    const p = await ann(env);
    await receives(env, p, how);
    await fileIt(env);
    await goTo(env, 14);
    await addRuns(env, p, [JUNE]);
    expect(await differing(env, p)).toStrictEqual(entry(p, "filed"));
  });

  it("given, and in revision 3 again, then other pay", async () => {
    const p = await ann(env);
    await receives(env, p, "on paper");
    const { id } = await leftOut(p, [MARCH]);
    await recompute(env as never, id);
    expect((await lists(env)).givenDiffers).toEqual([]);
    await addRuns(env, p, [JUNE]);
    expect(await differing(env, p)).toStrictEqual(entry(p, "filed"));
  });

  it("given, and in no revision", async () => {
    const p = await ann(env);
    await receives(env, p, "on paper");
    await goTo(env, 9);
    await voidPay(env, p);
    await bob();
    await fileIt(env);
    await goTo(env, 14);
    await addRuns(env, p, BOTH);
    expect(await mismatch(env, p)).toBe("not_in_filing");
    expect((await lists(env)).givenDiffers).toEqual([]);
  });

  it.each(WHO)("%s, %s, and never given a W-2", async (_c, _n, make, runs) => {
    const p = await make(env);
    await leftOut(p, runs);
    expect((await lists(env)).givenDiffers).toEqual([]);
  });
});

describe("K. she only downloaded the W-2 of revision 1", () => {
  it.each(AGAIN)("%s: she keeps that copy, and no new one goes out", async (_n, again) => {
    const p = await ann(env);
    await notifiedYear(env);
    await give(env, p, "employee_download");
    await leftOut(p, again);
    expect(await offered(env, p)).toEqual(refused(p));
    expect(await differing(env, p)).toBeUndefined();
    expect(await notSent(env)).toEqual([named(p, "differs")]);
    await noNewW2(p);
    expect(await amounts(await download(env, p))).toEqual([AS_FILED]);
    const rows = await methodsOf(env, p);
    expect(new Set(rows)).toEqual(new Set(["employee_download"]));
    await sendsNothing(p, rows);
  });
});

// ------------------------------------------------------------------ printed as filed before

describe("K. printed as filed while she was in the latest revision", () => {
  /** Printed on the 15th; then her pay is voided, revision 2 stored, and `again` added. */
  async function printedThen(
    make: typeof ann,
    again: readonly FxRun[],
  ): Promise<{ p: Person; printId: number }> {
    const p = await make(env);
    await notifiedYear(env);
    await bob();
    const id = await fileIt(env);
    await goTo(env, 14);
    await addRuns(env, p, [JUNE]);
    await goTo(env, 15);
    const printId = await printed(env, p);
    await voidPay(env, p);
    await recompute(env as never, id);
    if (again.length > 0) await addRuns(env, p, again);
    await clearMail(env);
    return { p, printId };
  }
  const NOW: [string, FxRun[], string, Record<string, unknown>][] = [
    ["paid as in revision 1 again", [MARCH], "differs", { differsNow: false }],
    ["paid another amount", BOTH, "differs", {}],
    ["no W-2 now", [], "no_w2_now", { noW2Now: true }],
  ];
  const CASES = PEOPLE.flatMap(([channel, make]) =>
    NOW.map(([name, ...rest]) => [channel, name, make, ...rest] as const),
  );

  it.each(CASES)(
    "%s, %s: the paper is recorded, and nothing else goes out",
    async (_c, _n, make, again, now, row) => {
      const { p, printId } = await printedThen(make, again);
      const on = "2027-01-15";
      expect(await offered(env, p)).toEqual(
        refused(p, { now, print: { id: printId, on, earliest: on, corrected: false } }),
      );
      expect(said(await openLink(env, p, printId))).toEqual([410, { error: "w2_print_ended" }]);
      await refusesBoth(env, p, { error: DIFFERENT }, ASK, 2);
      if (again.length > 0) await bothRefuse(env, p);

      await given(env, p, printId, on);
      expect(await offered(env, p)).toBeUndefined();
      expect(await recorded(env, p)).toEqual(handed(p, on, { recordChanged: true, ...row }));
      expect(await notSent(env)).toEqual([]);
      await twoRuns(env);
      expect(await got(env, p)).toEqual({ mails: [], rows: ["paper_handed"] });
    },
  );
});

// ------------------------------------------------------------------ in the record again

describe("K. revision 3 has her again", () => {
  async function again(make: typeof ann, runs: readonly FxRun[]): Promise<Person> {
    const p = await make(env);
    const { id, other } = await leftOut(p, runs);
    await recompute(env as never, id);
    const all = [p.employeeId, other.employeeId];
    expect(await revisions(id)).toEqual([all, [other.employeeId], all]);
    return p;
  }

  it.each(PEOPLE)(
    "%s, paid as in revision 1 again: her W-2 is the one on record, and it goes out",
    async (_c, make) => {
      const p = await again(make, [MARCH]);
      expect(await mismatch(env, p)).toBe("absent");
      expect(await offered(env, p)).toBeUndefined();
      expect(await notSent(env)).toEqual([]);
      await bothWork(env, p, { runs: [MARCH] });
    },
  );

  it("electronic, paid as in revision 1 again: one notice", async () => {
    const p = await again(ann, [MARCH]);
    await clearMail(env);
    await twoRuns(env);
    expect(await got(env, p)).toEqual(oneNotice());
    expect(await amounts(await download(env, p))).toEqual([AS_FILED]);
  });

  it.each(PEOPLE)(
    "%s, paid another amount: no W-2 by any route, and support (PAY-303)",
    async (channel, make) => {
      const p = await again(make, BOTH);
      expect(await mismatch(env, p)).toBe("differs");
      expect(await offered(env, p)).toEqual(cannot(p, DIFFERENT, { revision: 3 }));
      expect(await notSent(env)).toEqual(channel === "electronic" ? [named(p, "differs")] : []);
      await bothRefuse(env, p);
    },
  );

  it("electronic, paid another amount: nothing is sent (PAY-303)", async () => {
    const p = await again(ann, BOTH);
    await clearMail(env);
    await twoRuns(env);
    expect(await got(env, p)).toEqual({ mails: [], rows: [] });
  });

  it.each(PEOPLE)(
    "%s, with the figures of revision 1, then other pay: revision 3 prints as filed",
    async (_c, make) => {
      const p = await again(make, [MARCH]);
      await addRuns(env, p, [JUNE]);
      expect(await offered(env, p)).toEqual(canPrint(p, { revision: 3 }));
      await bothRefuse(env, p);
      const printId = await printed(env, p, { revision: 3 });
      expect(await look(await openLink(env, p, printId))).toEqual(packetLook(p));
    },
  );

  it.each(PEOPLE)(
    "%s, with other figures, then other pay: no print as filed, and support",
    async (_c, make) => {
      const p = await again(make, BOTH);
      await addRuns(env, p, [AUGUST]);
      expect(await offered(env, p)).toEqual(cannot(p, DIFFERENT, { revision: 3 }));
      await bothRefuse(env, p);
      await refusesBoth(env, p, { error: DIFFERENT }, ASK, 3);
    },
  );
});

// ------------------------------------------------------------------ the others, and the filing

describe("K. the others", () => {
  it.each(PEOPLE)("%s and in no revision: an original W-2", async (channel, make) => {
    const lee = await make(env, [], "Lee Missing");
    const p = await ann(env);
    await leftOut(p, [MARCH]);
    await addRuns(env, lee, [MARCH]);
    expect(await mismatch(env, lee)).toBe("not_in_filing");
    expect((await arrays(env)).asFiled).toEqual([refused(p)]);
    const both = [named(p, "differs"), named(lee, "not_in_filing")];
    expect(new Set((await notSent(env)) as unknown[])).toEqual(
      new Set(channel === "electronic" ? both : [named(p, "differs")]),
    );
    expect((await theList(env)).recomputeSafe).toBe(false);
    await refusesBoth(env, lee, { error: "w2_not_in_filing" }, ASK, 2);
    expect(await look(await print(env, lee))).toEqual(packetLook(lee));
    expect(errorOf(await mark(env, lee))).toEqual(
      channel === "electronic" ? [409, "w2_not_as_filed"] : [200, "OK"],
    );
    await noNewW2(p);
  });

  it("Bob is in both revisions: his notice goes out, hers doesn't", async () => {
    const p = await ann(env);
    const { other } = await leftOut(p, [MARCH]);
    expect(await mismatch(env, other)).toBe("absent");
    await clearMail(env);
    await twoRuns(env);
    expect(await got(env, other)).toEqual(oneNotice());
    expect(await got(env, p)).toEqual({ mails: [], rows: [] });
    expect(await amounts(await print(env, other))).toEqual([AS_FILED]);
  });

  it("the W-3 and the record of the filing stay as they were", async () => {
    const p = await ann(env);
    const { id } = await leftOut(p, BOTH);
    const stored = async () => ({
      figures: await filedText(env as never),
      filings: (
        await env.t.pglite.query<{ j: string }>(
          "SELECT to_jsonb(f)::text AS j FROM tax_filings f WHERE id = $1",
          [id],
        )
      ).rows,
      w3: await pageStrings((await request(env, "GET", w3Url())).rawPayload),
    });
    const before = await stored();
    // Bob's W-2 alone: 6.2% and 1.45% of 5,123.47 are 317.66 and 74.29.
    expect((await filingRow(env as never, id)).worksheet).toMatchObject({
      employeeCount: 1,
      box1Wages: "5123.47",
      box2FederalWithheld: "611.29",
      box3SsWages: "5123.47",
      box4SsTax: "317.66",
      box5MedicareWages: "5123.47",
      box6MedicareTax: "74.29",
    });
    await theList(env);
    await noNewW2(p);
    await download(env, p);
    await lateIssue(p);
    await twoRuns(env);
    expect(await stored()).toEqual(before);
  });
});

// ------------------------------------------------------------------ what the owner reads

describe("K. the page and the email", () => {
  const open = async (): Promise<Page> =>
    pages.show(FILING_PAGE, {
      params: { id: String(await filingId(env)) },
      fetch: async (path, { method, body }) => {
        const res = await request(env, method as "GET", path, {
          ...(body === undefined ? {} : { body: JSON.parse(body) }),
        });
        return { status: res.statusCode, body: res.json() as unknown };
      },
    });
  const ANY_COPY = [
    T.T1,
    T.T3,
    T.T72,
    "Print packet",
    "Print corrected W-2",
    "Mark handed on paper",
  ];
  /** No way to print or record a W-2 in these places. */
  function noCopy(places: readonly (El | undefined)[]): void {
    for (const place of places)
      for (const label of ANY_COPY) expect(buttons(place, label), label).toEqual([]);
  }
  /** Nor in her row, only Copy D. */
  function noButton(p: Page, name: string): void {
    noCopy(Object.values(cells(p, name)));
    expect(buttons(docs(p, name), "Download Copy D").length).toBeGreaterThan(0);
  }
  const support = (name: string) => T.refusal(DIFFERENT, name);

  it.each(AGAIN)("on paper, %s: the reason and support in the row", async (_n, again) => {
    const e = await pat(env);
    await leftOut(e, again);
    const p = await open();
    expect(noteOf(p)).toBeUndefined();
    expect(seen(docs(p, e.name))).toContain(support(e.name));
    expect(seen(docs(p, e.name))).toContain(ROW.D);
    copiesAgree(p);
    noButton(p, e.name);
  });

  it("on paper, no W-2 now: the reason and support in a message of its own", async () => {
    const e = await pat(env);
    await leftOut(e);
    const p = await open();
    expect(seen(apart(p))).toContain(support(e.name));
    expect(buttons(p.root, T.T1)).toEqual([]);
    expect(buttons(p.root, T.T3)).toEqual([]);
  });

  /** Ann is for support; Lee is in no revision, and comes first. */
  const SITUATIONS: [string, boolean, Situation][] = [
    [
      "paid again",
      false,
      { people: [{ name: "Ann Online", reason: "differs", asFiled: DIFFERENT }] },
    ],
    [
      "no W-2 now",
      false,
      { people: [{ name: "Ann Online", reason: "differs", asFiled: DIFFERENT, noW2Now: true }] },
    ],
    [
      "paid again, next to somebody in no revision",
      true,
      {
        people: [
          { name: "Ann Online", reason: "differs", asFiled: DIFFERENT },
          ...who("not_in_filing", "Lee Missing"),
        ],
      },
    ],
  ];
  it.each(SITUATIONS)(
    "electronic, %s: the note and the email give the reason and support, and no steps for her",
    async (_n, withLee, s) => {
      const lee = withLee ? await ann(env, [], "Lee Missing") : null;
      const e = await ann(env);
      const isGone = s.people[0]?.noW2Now === true;
      await leftOut(e, isGone ? [] : [MARCH]);
      if (lee) await addRuns(env, lee, [MARCH]);
      const p = await open();
      expect(text(noteOf(p))).toBe(noteText({ ...s, own: true }, "before"));
      expect(seen(noteOf(p))).toContain(support(e.name));
      if (!isGone) noButton(p, e.name);
      else expect(buttons(p.root, T.T1)).toEqual([]);

      await send(env, DAY.before);
      const [mail] = await mailsOfA(env);
      expect(bodyOfMail(mail?.bodyHtml ?? "")).toBe(emailParts(s, "before").join(" "));
    },
  );

  /** T107, T108, T110, T112, T113, T115 and T116: what to compare, or which copies to give out. */
  const OTHER_ADVICE =
    /copies B, C and 2|Compare it with|may be different too|are the ones you filed|didn't arrive|older W-2|don't need to give|paper copy within 30 days/;
  /** `place` says this about her, once, and nothing of the other texts. */
  function onlySupport(place: El | undefined, name: string, said = support(name)): void {
    expect(times(place, said)).toBe(1);
    expect(seen(place).replace(said, "")).not.toMatch(OTHER_ADVICE);
  }
  /** PAY-303: she has a W-2, and its email failed on the 8th. */
  const bouncedText = (name: string) => T206_FAILED(name, "January 8, 2027");
  const bouncedNote = (p: Page) => byTestId(p.root, "w2-undelivered-notices");
  const formerItem = (p: Page, name: string): El | undefined => {
    const list = byTestId(p.root, "w2-former-access");
    return (list ? all(list, (e) => e.props.role === "listitem") : []).find((e) =>
      seen(e).includes(name),
    );
  };

  /** Checks says to wait; no tag or message about a W-2 that differs from the filed one. */
  function onlyCheck(p: Page, name: string): void {
    expect(tags(cells(p, name).Checks)).toEqual([[PAPER_TAG, "warn"]]);
    expect(tags(cells(p, name).Delivery).map(([label]) => label)).not.toContain(T.T114);
    for (const other of [T.T73, T.T114, T.T118, T.T120]) expect(seen(p.root)).not.toContain(other);
  }

  interface Way {
    how: How;
    make?: typeof pat;
    left?: true;
    bounced?: true;
    former?: true;
  }
  const WAYS: [string, Way][] = [
    ["on paper", { how: "on paper" }],
    ["on paper, and gets W-2s on paper", { how: "on paper", make: pat }],
    ["online", { how: "online" }],
    ["online, and the notice bounced", { how: "online", bounced: true }],
    ["online, and she left", { how: "online", left: true, former: true }],
    [
      "online, the notice bounced, and she left",
      { how: HOWS[2] as How, bounced: true, former: true },
    ],
  ];
  const GIVEN_WAYS = WAYS.flatMap(([name, way]) =>
    AGAIN.map(([pay, runs]) => [name, pay, way, runs] as const),
  );
  it.each(GIVEN_WAYS)(
    "she was given one %s, %s: the reason and support in every place, and no copy to print or record",
    async (_n, _pay, { how, make = ann, left, bounced, former }, runs) => {
      const e = await make(env);
      await receives(env, e, how);
      if (bounced && how === "online") await bounce(env, e);
      await leftOut(e, runs);
      if (left) await leaves(env, e);
      const p = await open();
      expect(noteOf(p)).toBeUndefined();
      onlySupport(docs(p, e.name), e.name, T206(e.name));
      noButton(p, e.name);
      onlyCheck(p, e.name);
      copiesAgree(p);

      expect(bouncedNote(p) !== undefined, "the bounced message").toBe(bounced === true);
      if (bounced) onlySupport(bouncedNote(p), e.name, bouncedText(e.name));
      expect(formerItem(p, e.name) !== undefined, "among those who left").toBe(former === true);
      if (former) onlySupport(formerItem(p, e.name), e.name, T206(e.name));
      noCopy([bouncedNote(p), formerItem(p, e.name)]);
    },
  );

  /** Bounced and still here, left, and both. */
  const APART = WAYS.filter(([, w]) => w.bounced || w.former);
  const HELD_OR_GONE = [
    ["on hold", [MARCH]],
    ["no W-2 now", []],
  ] as [string, FxRun[]][];
  it.each(APART.flatMap(([name, way]) => HELD_OR_GONE.map((n) => [name, ...n, way] as const)))(
    "she was given one %s, %s: the reason and support where she is named",
    async (_n, _now, runs, { how, left, bounced, former }) => {
      const e = await ann(env);
      await receives(env, e, how);
      if (bounced && how === "online") await bounce(env, e);
      await leftOut(e, runs);
      if (runs.length > 0) await setPii(env, e.employeeId, { taxId: UNREADABLE });
      if (left) await leaves(env, e);
      const p = await open();
      if (bounced) onlySupport(bouncedNote(p), e.name, bouncedText(e.name));
      if (former) onlySupport(formerItem(p, e.name), e.name, T206(e.name));
      noCopy([bouncedNote(p), formerItem(p, e.name)]);
    },
  );

  const DOWNLOADED: [string, FxRun[], boolean][] = [
    ["paid as in revision 1 again", [MARCH], false],
    ["paid another amount", BOTH, false],
    ["on hold", [MARCH], true],
    ["no W-2 now", [], false],
  ];
  it.each(DOWNLOADED)(
    "she only downloaded one and left, %s: the reason and support for the paper copy",
    async (_n, runs, held) => {
      const e = await ann(env);
      await give(env, e, "employee_download");
      await leftOut(e, runs);
      await leaves(env, e);
      if (held) await setPii(env, e.employeeId, { taxId: UNREADABLE });
      const p = await open();
      onlySupport(formerItem(p, e.name), e.name);
      noCopy([formerItem(p, e.name)]);
    },
  );

  describe("without a W-2 now: the step to print", () => {
    const [SAM, ANN, LEE] = ["Sam Ortiz", "Ann Online", "Lee Park"] as [string, string, string];
    const STEP = /print w-2 as filed, give or mail the copies, then select mark given on paper/i;
    const message = async (people: Parameters<typeof gone>[0]) => {
      await goTo(env, 15);
      const p = await show(pages, world(gone(people)));
      const steps = byTag(apart(p) as El, "p")
        .map(seen)
        .filter((t) => STEP.test(t));
      return { p, steps };
    };
    const left = (name: string) => ({ name, over: { reason: DIFFERENT } });

    it("one can be printed and one is left out: it names only the first", async () => {
      const { p, steps } = await message([{ name: SAM }, left(ANN)]);
      expect(steps).toHaveLength(1);
      expect(steps[0]).toContain(SAM);
      expect(steps[0]).not.toContain(ANN);
      expect(times(apart(p), support(ANN))).toBe(1);
      expect(new Set(buttons(apart(p), T.T1).map(nameOf))).toEqual(new Set([T.T2(SAM)]));
    });

    it("two can be printed and one is left out: it names the two", async () => {
      const { steps } = await message([{ name: SAM }, left(ANN), { name: LEE }]);
      expect(steps).toHaveLength(1);
      for (const name of [SAM, LEE]) expect(steps[0]).toContain(name);
      expect(steps[0]).not.toContain(ANN);
    });

    it("only people who are left out: there is no such step", async () => {
      const { p, steps } = await message([left(ANN), left(LEE)]);
      expect(steps).toEqual([]);
      for (const name of [ANN, LEE]) expect(times(apart(p), support(name))).toBe(1);
      noCopy([apart(p)]);
    });
  });

  it("the EIN as filed is not recorded, she was given one, other pay: the reason and support", async () => {
    const e = await ann(env);
    await receives(env, e, "on paper");
    await leftOut(e, BOTH, fileEinNotRecorded);
    const p = await open();
    onlySupport(docs(p, e.name), e.name, T206(e.name));
    noButton(p, e.name);
  });

  it("two notices bounced, one of them hers: each employee gets their own text", async () => {
    await goTo(env, 15);
    const online = { consented: true, furnished: "online", furnishedOn: "2027-01-08" };
    const people = ["Ann Online", "Lee Park"].map((n) =>
      row(n, { filedMismatch: "differs", ...online }),
    ) as [Row, Row];
    const [her, lee] = people;
    const p = await show(
      pages,
      world(
        listWith(people, {
          givenDiffers: [
            differs(her, null, { bounced: true, recordChanged: true }),
            differs(lee, null, { bounced: true }),
          ],
          undeliveredNotices: people.map(({ employeeId, legalName }) => ({
            employeeId,
            legalName,
            failedOn: "2027-01-13",
            canPrint: false,
          })),
        }),
      ),
    );
    const when = T.WHEN.by(T.DUE);
    const place = bouncedNote(p);
    expect(times(place, T.T115(["Lee Park (email failed January 13, 2027)"], when))).toBe(1);
    expect(times(place, T206_FAILED(her.legalName, "January 13, 2027"))).toBe(1);
    onlySupport(docs(p, her.legalName), her.legalName, T206(her.legalName));
    expect(seen(docs(p, lee.legalName))).toContain(T.T112(lee.legalName, when));
    expect(seen(p.root)).not.toContain(support(lee.legalName));
    // The other one alone has the tags, and the message about Form W-2c.
    expect(tags(cells(p, her.legalName).Checks)).toEqual([[PAPER_TAG, "warn"]]);
    expect(tags(cells(p, lee.legalName).Checks)).toEqual([[T.T73, "warn"]]);
    expect(seen(cells(p, her.legalName).Delivery)).not.toContain(T.T114);
    expect(times(p.root, T.T118)).toBe(1);
  });
});
