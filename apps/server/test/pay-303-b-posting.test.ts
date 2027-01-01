/**
 * PAY-303, part B — what differs between the W-2 posted online and the filed
 * one, and what the daily step then does: one corrected W-2 with one notice, or
 * nothing. Never after a recompute that stored other details, and never a second
 * one. Independent test author; rule, amounts and days in pay-303-b-harness.ts.
 * The implementer may not edit this file. Synthetic data only. "guard:" = holds
 * without the posting too.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { run, setPii, TX, UNREADABLE } from "./pay-222-harness.js";
import { CA_ID, caRun, release, removeNumber, typeNumber } from "./pay-222-p2-pr2-harness.js";
import type { Frozen } from "./pay-223-harness.js";
import { filedRows, recompute } from "./pay-236-harness.js";
import { digits, EIN_A, EIN_B, EIN_C, givePaper } from "./pay-299-harness.js";
import { typo } from "./pay-299b-harness.js";
import { notifiedYear } from "./pay-295-harness.js";
import { givesHerNothing, record } from "./pay-303-a-harness.js";
import {
  boot303b,
  BOTH,
  changedMails,
  gap,
  notice,
  posted,
  postsNothing,
  postsOnce,
  recomputed,
  says,
  SMALL,
  textOf,
} from "./pay-303-b-harness.js";
import { BOX, hashWith, save } from "./pay-304e-harness.js";
import {
  addRuns,
  dailyRun,
  damageFiledRow,
  electronic,
  fileEinNotRecorded,
  fileIt,
  give,
  goTo,
  JUNE,
  mine,
  type Person,
  theList,
  voidPay,
} from "./pay-316-harness.js";
import {
  ann,
  AUGUST,
  copyDLook,
  type Env317,
  linked,
  look,
  type Look,
  pastGuard,
  pat,
  reset317,
  versionCopyD,
} from "./pay-317-harness.js";
import { differing, rowOf } from "./pay-317-i-harness.js";
import { enterStateId } from "./w2-state-harness.js";
import { type FxRun, st } from "./w2-state-oracle.js";

const logs: string[] = [];
let env: Env317;
beforeAll(async () => {
  env = await boot303b(logs);
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset317(env));

const AGAIN = "77665545";
/** Illinois takes the EIN, or the EIN and three more digits. */
const IL_OTHER = `${digits(EIN_A)}777`;
const NC_ID = "123456789";
/** The nine digits of the synthetic EIN on file. */
const EIN_DIGITS = digits(EIN_A);

describe("PAY-303 B. an amount or the EIN", () => {
  it("an amount: the filed W-2 goes online once, and nothing filed moves", async () => {
    const { p } = await gap(env);
    // The 940 of 2026 is open and follows the pay, so it isn't compared.
    const tables = ["w2_filed_figures", "tax_deposits", "tax_filings WHERE form_type <> '940'"];
    const before = await textOf(env, tables);
    await postsOnce(env, p);
    expect(await look(await versionCopyD(env, p, 1))).toEqual(copyDLook(p, { runs: [SMALL] }));
    expect(await textOf(env, tables)).toEqual(before);
  });

  it("posted on September 1: online for 90 days from that day", async () => {
    const { p } = await gap(env);
    await goTo(env, "2027-09-01");
    await dailyRun(env, "2027-09-01");
    const through = async () => {
      const { rows } = await env.t.pglite.query<{ html: string }>(
        "SELECT body_html AS html FROM email_outbox WHERE user_id = $1 AND event_type = 'w2_changed'",
        [p.userId],
      );
      return rows.map((r) => r.html.includes("November 30, 2027"));
    };
    expect(await through()).toEqual([true]);
    expect(await mine(env, p)).toMatchObject({ ready: true });
  });

  it("the EIN alone", async () => {
    const { p } = await gap(env, { change: () => typo(env, EIN_B) });
    await postsOnce(env, p, { shows: { runs: [SMALL], ein: EIN_B } });
  });

  it("guard: the amount was wrong and the same one is filed again: nothing", async () => {
    const { p } = await gap(env, {
      change: async (q) => {
        await addRuns(env, q, [JUNE]);
        await voidPay(env, q, JUNE);
      },
    });
    await postsNothing(env, p, null);
  });

  it("paper with the filed figures, given before the daily run, doesn't replace it", async () => {
    const { p } = await gap(env);
    await givePaper(env, p.employeeId);
    await postsOnce(env, p);
  });
});

describe("PAY-303 B. a state line alone; boxes 1 to 6 stay", () => {
  const CA_JULY = run("2026-07", st("CA"), 0);
  const TX_JULY = run("2026-07", TX, 0);
  const NC_JULY = run("2026-07", st("NC"), 0);
  const NC_RUN = run("2026-04", st("NC"), 4_500);
  const BOTH_IDS = { CA: CA_ID, NC: NC_ID };
  const swap = (was: FxRun, now: FxRun) => async (p: Person) => {
    await voidPay(env, p, was);
    await addRuns(env, p, [now]);
  };
  const tax = (state: string, cents: number): FxRun => ({
    ...run("2026-05", st(state), cents, { grossCents: 0 }),
    fitCents: 0,
  });
  const CASES: [string, FxRun[], (p: Person) => Promise<unknown>, Look][] = [
    [
      "its wages",
      [caRun(), CA_JULY],
      swap(CA_JULY, TX_JULY),
      { runs: [caRun(), TX_JULY], numbers: BOTH_IDS },
    ],
    [
      "its tax, by one cent",
      [caRun()],
      (p) => addRuns(env, p, [tax("CA", 1)]),
      { runs: [caRun(), tax("CA", 1)], numbers: BOTH_IDS },
    ],
    [
      "another state",
      [caRun()],
      swap(caRun(), run("2026-03", st("NC"))),
      { runs: [run("2026-03", st("NC"))], numbers: BOTH_IDS },
    ],
    [
      "a line added",
      [caRun(), TX_JULY],
      swap(TX_JULY, NC_JULY),
      { runs: [caRun(), NC_JULY], numbers: BOTH_IDS },
    ],
    [
      "a line missing",
      [caRun(), NC_JULY],
      swap(NC_JULY, TX_JULY),
      { runs: [caRun(), TX_JULY], numbers: BOTH_IDS },
    ],
    [
      "another number",
      [caRun()],
      () => typeNumber(env, AGAIN),
      { runs: [caRun()], numbers: { CA: AGAIN } },
    ],
    [
      "one of two states",
      [caRun(), NC_RUN],
      (p) => addRuns(env, p, [tax("NC", 1_000)]),
      { runs: [caRun(), NC_RUN, tax("NC", 1_000)], numbers: BOTH_IDS },
    ],
  ];
  it.each(CASES)("%s: one posting", async (_n, runs, change, shows) => {
    await typeNumber(env);
    await typeNumber(env, NC_ID, "NC");
    const { p } = await gap(env, { runs, change });
    await postsOnce(env, p, { shows });
  });

  it("the number, blank online and filled in the filing: one posting", async () => {
    const p = await ann(env, [caRun()]);
    await release(env);
    await give(env, p, "portal_notice");
    await notice(env, p, "sent");
    await goTo(env, 10);
    await typeNumber(env);
    await fileIt(env);
    await goTo(env, 13);
    await postsOnce(env, p, { shows: { runs: [caRun()], numbers: { CA: CA_ID } } });
  });

  it("guard: the number, filled online and blank in the filing: nothing", async () => {
    await typeNumber(env);
    const { p } = await gap(env, {
      runs: [caRun()],
      change: async () => {
        await removeNumber(env);
        await release(env);
      },
    });
    await postsNothing(env, p, null);
  });
});

describe("PAY-303 B. only the state number was typed again", () => {
  /** No number, another one, or digits in any notation: none of it may leave the server. */
  const quiet = async (p: Person, digitsOf: readonly string[]) => {
    const { rows } = await env.t.pglite.query<{ html: string }>(
      "SELECT body_html AS html FROM email_outbox WHERE user_id = $1",
      [p.userId],
    );
    const all = [JSON.stringify(await theList(env)), ...logs, ...rows.map((r) => r.html)];
    for (const text of all) {
      for (const d of digitsOf) expect(text.includes(d)).toBe(false);
      expect(text).not.toMatch(/enc:v1:|"boxes_?[hH]ash"|[0-9a-f]{64}/);
    }
  };
  const IL = [run("2026-03", st("IL"))];
  type Step = () => Promise<unknown>;
  const typed =
    (number: string, state: string): Step =>
    () =>
      typeNumber(env, number, state);
  const SAME: [string, FxRun[], Step | null, Step[]][] = [
    [
      "A posted, then B, then A again",
      [caRun()],
      typed(CA_ID, "CA"),
      [typed(AGAIN, "CA"), typed(CA_ID, "CA")],
    ],
    ["the same as the EIN posted, then those digits typed", IL, null, [typed(EIN_DIGITS, "IL")]],
    // An earlier release stored the digits also where they are the EIN.
    [
      "the same as the EIN posted, then those digits stored",
      IL,
      null,
      [() => enterStateId(env, "IL", EIN_DIGITS)],
    ],
    [
      "the digits of the EIN stored and posted, then the same as the EIN",
      IL,
      () => enterStateId(env, "IL", EIN_DIGITS),
      [() => removeNumber(env, "IL")],
    ],
  ];
  it.each(SAME)("guard: %s: nothing", async (_n, runs, first, then) => {
    await first?.();
    logs.length = 0;
    const { p } = await gap(env, {
      runs,
      change: async () => {
        for (const step of then) await step();
      },
    });
    await postsNothing(env, p, null);
    await quiet(p, [CA_ID, AGAIN]);
  });

  it.each(SAME)("%s, and then really another one: one posting", async (_n, runs, first, then) => {
    await first?.();
    logs.length = 0;
    const [state, other] = runs === IL ? ["IL", IL_OTHER] : ["CA", "55443322"];
    const { p } = await gap(env, {
      runs,
      change: async () => {
        for (const step of then) await step();
        await typeNumber(env, other, state);
      },
    });
    await postsOnce(env, p, { shows: { runs, numbers: { [state]: other } } });
    await quiet(p, [CA_ID, AGAIN, other]);
  });
});

describe("PAY-303 B. a change after the filing", () => {
  it.each([
    ["an amount", [SMALL], (p) => addRuns(env, p, [JUNE])],
    ["the EIN", [SMALL], () => typo(env, EIN_B)],
    [
      "a state line",
      [caRun()],
      (p) => addRuns(env, p, [{ ...run("2026-05", st("CA"), 1, { grossCents: 0 }), fitCents: 0 }]),
    ],
  ] as [string, FxRun[], (p: Person) => Promise<unknown>][])(
    "guard: %s, and the filed W-2 is online: nothing",
    async (_n, runs, change) => {
      await typeNumber(env);
      const { p } = await gap(env, { runs, change: async () => undefined });
      await change(p);
      await postsNothing(env, p, null);
    },
  );

  it("the W-2 online was wrong, and another amount since: nothing until the filed one is back, then once", async () => {
    const { p } = await gap(env);
    await addRuns(env, p, [AUGUST]);
    await postsNothing(env, p, null);
    await voidPay(env, p, AUGUST);
    await postsOnce(env, p, { day: 15 });
  });

  it("the W-2 online was wrong, and the EIN changes too: the one that was filed, once", async () => {
    const { p } = await gap(env);
    await typo(env, EIN_C);
    await postsOnce(env, p);
  });
});

describe("PAY-303 B. the worksheet was recomputed after the filing", () => {
  it("guard: with other details: nothing, also once the first ones are on record again", async () => {
    const { p, id } = await gap(env);
    await addRuns(env, p, [AUGUST]);
    await recomputed(env, id, p, [512_347, 712_347]);
    expect(await differing(env, p)).toMatchObject({ recordChanged: true });
    await postsNothing(env, p, null, [13, 14]);
    await voidPay(env, p, AUGUST);
    await recomputed(env, id, p, [512_347, 712_347, 512_347]);
    await postsNothing(env, p, null, [15, 16]);
    expect(await differing(env, p)).toMatchObject({ recordChanged: true });
  });

  it.each([
    ["paid as filed again", BOTH],
    ["paid as online", [SMALL]],
  ])("guard: without her, then %s: nothing", async (_n, runs) => {
    await electronic(env, "Bob Matches");
    const { p, id } = await gap(env);
    await voidPay(env, p);
    await recomputed(env, id, p, [512_347, null]);
    await addRuns(env, p, runs);
    await postsNothing(env, p, null);
  });

  it("added by the second record: nothing before it, and once after it", async () => {
    // Her pay was void while the year was filed for the others.
    await electronic(env, "Bob Matches");
    const p = await posted(env);
    await goTo(env, 10);
    await voidPay(env, p);
    const id = await fileIt(env);
    await goTo(env, 13);
    await addRuns(env, p, BOTH);
    for (const day of [13, 14]) await givesHerNothing(env, p, () => dailyRun(env, day));
    await recomputed(env, id, p, [null, 512_347]);
    await postsOnce(env, p, { day: 15 });
  });

  it("the same details for her, others for a colleague: once", async () => {
    const bob = await electronic(env, "Bob Changes");
    const { p, id } = await gap(env);
    await addRuns(env, bob, [JUNE]);
    await recomputed(env, id, p, [512_347, 512_347]);
    await postsOnce(env, p);
  });

  it("after the posting, with other details that are her W-2 of now: nothing more", async () => {
    const { p, id } = await gap(env);
    await postsOnce(env, p);
    await addRuns(env, p, [AUGUST]);
    await recomputed(env, id, p, [512_347, 712_347]);
    await postsNothing(env, p, null, [16, 17]);
    await voidPay(env, p, AUGUST);
    await recompute(env as never, id);
    await postsNothing(env, p, null, [18, 19]);
  });
});

describe("PAY-303 B. nobody can tell, or there is nothing to post", () => {
  const CASES: [string, (p: Person) => Promise<unknown>][] = [
    ["the W-2 as filed fails its hash", (p) => damageFiledRow(env, p)],
    ["her W-2 of now is on hold", (p) => setPii(env, p.employeeId, { taxId: UNREADABLE })],
  ];
  it.each(CASES)("guard: %s: nothing", async (_n, spoil) => {
    const { p } = await gap(env);
    await spoil(p);
    await postsNothing(env, p, null);
  });

  it("guard: all her pay was voided: nothing", async () => {
    const { p } = await gap(env);
    await voidPay(env, p);
    const before = await record(env, p);
    await dailyRun(env, 13);
    await dailyRun(env, 14);
    expect(await record(env, p)).toEqual(before);
  });

  it("guard: the EIN as filed is not recorded: nothing", async () => {
    const p = await posted(env);
    await addRuns(env, p, [JUNE]);
    await fileEinNotRecorded(env);
    await goTo(env, 13);
    await postsNothing(env, p, null);
  });

  it("the W-2 online fails its hash: nothing, and support", async () => {
    const { p } = await gap(env);
    await pastGuard(
      env,
      "w2_furnished_figures",
      `UPDATE w2_furnished_figures SET figures = jsonb_set(figures, '{box1Cents}', '1')
        WHERE employee_id = ${p.employeeId}`,
    );
    const copies = async () => (await record(env, p)).copies;
    expect(await says(env, p)).toBe("support");
    await dailyRun(env, 13);
    await dailyRun(env, 14);
    expect(await copies()).toEqual(["portal_notice"]);
    expect(await changedMails(env, p)).toEqual([]);
    expect(await says(env, p)).toBe("support");
  });

  it.each([
    ["only downloaded", ann, "employee_download"],
    ["only printed", pat, "admin_print"],
    ["only on paper", pat, "paper_handed"],
  ] as const)("guard: %s: no corrected posting", async (_n, make, how) => {
    const p = await make(env, [SMALL]);
    await give(env, p, how);
    // The year run has nothing of its own to do.
    await notifiedYear(env);
    await goTo(env, 10);
    await addRuns(env, p, [JUNE]);
    await fileIt(env);
    await goTo(env, 13);
    expect(await says(env, p)).toBeNull();
    await dailyRun(env, 13);
    await dailyRun(env, 14);
    // Whoever only downloaded a W-2 is given their first one by the year run, and no other.
    const first = how === "employee_download" ? ["portal_notice"] : [];
    expect((await record(env, p)).copies.filter((m) => m === "portal_notice")).toEqual(first);
    const corrected = (await changedMails(env, p)).filter(([s]) => s.startsWith("IMPORTANT"));
    expect(corrected).toHaveLength(first.length);
  });
  it("guard: given the W-2 as it was filed: nothing", async () => {
    // Only downloaded, so the W-2 as filed can be recorded as given.
    const p = await ann(env, [SMALL]);
    await give(env, p, "employee_download");
    // The year run has nothing of its own to do.
    await notifiedYear(env);
    await goTo(env, 10);
    await addRuns(env, p, [JUNE]);
    await fileIt(env);
    await goTo(env, 14);
    await addRuns(env, p, [AUGUST]);
    await goTo(env, 15);
    await linked(env, p, "inserted", { corrected: true });
    await voidPay(env, p, AUGUST);
    await postsNothing(env, p, null, [16, 17]);
  });

  it("guard: 2025: nothing", async () => {
    const p = await ann(env, [run("2025-03", TX, 0)]);
    await goTo(env, 8);
    await dailyRun(env, 8);
    await addRuns(env, p, [run("2025-06", TX, 0, { grossCents: 100_000 })]);
    await fileIt(env, 12, 2025);
    await goTo(env, 13);
    const row = (await theList(env, 2025)).w2s.find((r) => r.employeeId === p.employeeId);
    expect(row).toBeDefined();
    expect(row).not.toHaveProperty("filedCorrection");
    const before = await record(env, p);
    await dailyRun(env, 13);
    await dailyRun(env, 14);
    expect(await record(env, p)).toEqual(before);
  });
});

describe("PAY-303 B. the business name was called wrong before the filing", () => {
  it("guard: the name alone: one posting, and the list leaves it to the present message", async () => {
    const { p } = await gap(env, { change: () => save(env, "N", { name: "wrong" }) });
    expect(await says(env, p)).toBeNull();
    expect(await rowOf(env, p)).toMatchObject({ employerCorrectionOwed: true });
    await dailyRun(env, 13);
    await dailyRun(env, 14);
    expect((await record(env, p)).copies).toEqual(["portal_notice", "portal_notice"]);
    expect(await changedMails(env, p)).toHaveLength(1);
    expect(await look(await versionCopyD(env, p, 2))).toEqual(
      copyDLook(p, { runs: [SMALL], box: BOX.N }),
    );
  });

  it("guard: the name and an amount: one posting with both", async () => {
    const { p } = await gap(env, {
      change: async (q) => {
        await save(env, "N", { name: "wrong" });
        await addRuns(env, q, [JUNE]);
      },
    });
    expect(await says(env, p)).toBeNull();
    for (const day of [13, 14, 15]) await dailyRun(env, day);
    expect((await record(env, p)).copies).toEqual(["portal_notice", "portal_notice"]);
    expect(await changedMails(env, p)).toHaveLength(1);
    expect(await look(await versionCopyD(env, p, 2))).toEqual(
      copyDLook(p, { runs: BOTH, box: BOX.N }),
    );
  });

  it.each([
    ["the name", { name: "wrong" }, "N"],
    ["the address", { address: "wrong" }, "B"],
  ] as const)(
    "guard: %s, an amount, and a state number that the filing lacks: nothing",
    async (_n, reasons, to) => {
      await typeNumber(env);
      const { p, id } = await gap(env, {
        runs: [caRun()],
        change: async (q) => {
          await save(env, to, reasons);
          await addRuns(env, q, [JUNE]);
        },
      });
      // An earlier release can have recorded the filing without the number.
      const row = (await filedRows(env as never, id)).find((r) => r.employee_id === p.employeeId);
      const figures = {
        ...(row?.figures as Frozen),
        stateLines: (row?.figures.stateLines ?? []).map((l) => ({
          ...l,
          stateIdSource: null,
          stateIdDigest: null,
        })),
      };
      expect(figures.stateLines).toHaveLength(1);
      await pastGuard(
        env,
        "w2_filed_figures",
        `UPDATE w2_filed_figures SET figures = '${JSON.stringify(figures)}'::jsonb,
                boxes_hash = '${hashWith(p.employeeId, 2026, figures)}', box15_ciphertexts = NULL
          WHERE filing_id = ${id} AND employee_id = ${p.employeeId}`,
      );
      expect(await rowOf(env, p)).toMatchObject({ employerCorrectionBlocked: true });
      await postsNothing(env, p, null);
    },
  );
});

describe("PAY-303 B. the list", () => {
  it("has the state alone: no figure, hash, EIN or id of a copy, and the answer isn't stored", async () => {
    const { p } = await gap(env);
    const res = await env.t.app.inject({
      method: "GET",
      url: "/api/admin/annual-forms/w2?year=2026",
      headers: env.admin,
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(await says(env, p)).toBe("to_post");
    expect(res.body).not.toMatch(/enc:v1:|[0-9a-f]{64}|"paperToo"|"waits"/);
    expect(res.body).not.toContain("4123.47");
    expect(res.body).not.toContain(EIN_DIGITS);
  });
});
