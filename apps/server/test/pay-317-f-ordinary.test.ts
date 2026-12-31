/**
 * PAY-317 M1, tests 43 and 44 — the ordinary "Print packet" and "Mark given on
 * paper" of a filed year: today's figures go to nobody while they differ from
 * the filing, on both channels (contract 4.5 and 13); a copy recorded as filed
 * is reprinted as it was given. The list's `ordinary` says what the routes do.
 * Independent test author, fail-first; contract, amounts and days in
 * pay-317-harness.ts. The implementer may not edit this file. Synthetic data
 * only.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { run, setPii, TX, UNREADABLE } from "./pay-222-harness.js";
import { CA_ID, caRun, typeNumber } from "./pay-222-p2-pr2-harness.js";
import { recompute } from "./pay-236-harness.js";
import { EIN_B } from "./pay-299-harness.js";
import { sealed } from "./pay-291-harness.js";
import {
  addRuns,
  damageFiledRow,
  electronic,
  fileEinNotRecorded,
  give,
  goTo,
  JUNE,
  MARCH,
  mark,
  type Person,
  print,
  voidPay,
  withdraw,
} from "./pay-316-harness.js";
import {
  ann,
  annDiffers,
  AUGUST,
  boot317,
  canPrint,
  cannot,
  copiesOf,
  type Env317,
  errorOf,
  events,
  filedThen,
  linked,
  look,
  type Look,
  methodsOf,
  nothing,
  offered,
  packetLook,
  pat,
  PEOPLE,
  REPRINTED,
  reset317,
  VIAS,
} from "./pay-317-harness.js";
import { pdfStrings } from "./w2-consent-fixture.js";
import { type FxRun, st } from "./w2-state-oracle.js";

let env: Env317;
beforeAll(async () => {
  env = await boot317();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset317(env));

type Make = typeof ann;
const MISMATCH = {
  differs: async (make: Make) => {
    const p = await make(env);
    await filedThen(env, p);
    return p;
  },
  not_in_filing: async (make: Make) => {
    const p = await make(env, []);
    await electronic(env, "Bob Matches");
    await filedThen(env, p, [MARCH, JUNE]);
    return p;
  },
};
const REFUSED = [409, "w2_not_as_filed"];
const DONE = [200, "OK"];

describe("F. 43. the ordinary routes, for somebody without a W-2", () => {
  it.each([
    ["differs", "electronic", ann, REFUSED, REFUSED],
    ["differs", "on paper", pat, REFUSED, REFUSED],
    ["not_in_filing", "electronic", ann, DONE, REFUSED],
    ["not_in_filing", "on paper", pat, DONE, DONE],
  ] as [keyof typeof MISMATCH, string, Make, unknown[], unknown[]][])(
    "%s, %s",
    async (reason, _channel, make, printing, marking) => {
      const p = await MISMATCH[reason](make);
      const rows: string[] = [];
      for (const [act, want, method] of [
        [print, printing, "admin_print"],
        [mark, marking, "paper_handed"],
      ] as const) {
        if (want === DONE) {
          expect(errorOf(await act(env, p)), method).toEqual(want);
          rows.push(method);
        } else expect(errorOf(await nothing(env, () => act(env, p))), method).toEqual(want);
      }
      expect(await methodsOf(env, p)).toEqual(rows);
    },
  );

  it.each([
    ["only a print", "admin_print"],
    ["only a download", "employee_download"],
  ] as const)("on paper with %s from before the filing: both refused", async (_n, how) => {
    const p = await (how === "admin_print" ? pat : ann)(env);
    await give(env, p, how);
    if (how === "employee_download") await withdraw(env, p);
    await filedThen(env, p);
    for (const act of [print, mark]) {
      expect(errorOf(await nothing(env, () => act(env, p)))).toEqual(REFUSED);
    }
  });
});

/**
 * Nobody recorded which EIN was filed, so the amounts and the state lines
 * decide. Filed: box 1 5,123.47, box 2 611.29; California box 16 5,123.47 and
 * box 17 187.31.
 */
describe("F. 43. the EIN as filed is not recorded, for somebody without a W-2", () => {
  type Change = (p: Person, filing: number) => Promise<unknown>;
  const NC_ID = "123456789";
  const later = (r: FxRun) => (p: Person) => addRuns(env, p, [r]);
  const UNCHANGED: Change = async () => undefined;
  const SAME: [string, FxRun[], Change, Look][] = [
    ["nothing changed", [MARCH], UNCHANGED, {}],
    ["nothing changed, with a state line", [caRun()], UNCHANGED, { numbers: { CA: CA_ID } }],
    [
      "a later run was voided again",
      [MARCH],
      async (p) => {
        await addRuns(env, p, [JUNE]);
        await voidPay(env, p, JUNE);
      },
      {},
    ],
  ];
  const CHANGED: [string, FxRun[], Change, Look?][] = [
    // PAY-303: the record of the filing has two W-2s for them.
    [
      "the worksheet was recomputed with the new amount",
      [MARCH],
      async (p, filing) => {
        await addRuns(env, p, [JUNE]);
        await recompute(env as never, filing);
      },
      { runs: [MARCH, JUNE] },
    ],
    // Box 1 6,123.47.
    ["another amount", [MARCH], later(JUNE)],
    // Box 2 621.29, box 1 as filed.
    [
      "other withholding",
      [MARCH],
      later({ ...run("2026-05", TX, 0, { grossCents: 0 }), fitCents: 1_000 }),
    ],
    // Box 17 197.31, boxes 1 to 6 and 16 as filed.
    [
      "other state tax",
      [caRun()],
      later({ ...run("2026-05", st("CA"), 1_000, { grossCents: 0 }), fitCents: 0 }),
    ],
    [
      "the same amounts in another state",
      [caRun()],
      async (p) => {
        await voidPay(env, p);
        await addRuns(env, p, [run("2026-03", st("NC"))]);
      },
    ],
    [
      "another state number",
      [caRun()],
      () =>
        env.t.pglite.query("UPDATE company_state_ids SET state_id = $1 WHERE state_code = 'CA'", [
          sealed(env as never, "11223344"),
        ]),
    ],
  ];
  async function filedWithoutEin(make: Make, runs: FxRun[], change: Change): Promise<Person> {
    await typeNumber(env);
    await typeNumber(env, NC_ID, "NC");
    const p = await make(env, runs);
    const filing = await filedThen(env, p, [], fileEinNotRecorded);
    await change(p, filing);
    return p;
  }
  const refusal = (p: Person, o: Parameters<typeof cannot>[2] = {}) =>
    cannot(p, "w2_identity_not_recorded", o);
  /** The recompute wrote a second revision with other figures. */
  const listedAs = (p: Person, { runs }: Look = {}) =>
    runs ? cannot(p, "w2_revisions_differ", { revision: 2 }) : refusal(p);
  async function refusesOrdinary(p: Person): Promise<void> {
    for (const act of [print, mark]) {
      const res = await nothing(env, () => act(env, p));
      expect([res.statusCode, res.json()]).toEqual([409, { error: "w2_not_as_filed" }]);
    }
  }

  it.each(SAME)(
    "on paper, %s: the packet prints and is marked, and the list says so",
    async (_n, runs, change, l) => {
      const p = await filedWithoutEin(pat, runs, change);
      const open = { ...listedAs(p, l), ordinary: true };
      expect(await offered(env, p)).toEqual(open);
      expect(await look(await print(env, p))).toEqual(packetLook(p, { runs, ein: EIN_B, ...l }));
      // The packet that was opened is no W-2 given yet.
      expect(await offered(env, p)).toEqual(open);
      const res = await mark(env, p);
      expect([res.statusCode, res.json()]).toEqual([200, { furnished: "paper", corrected: false }]);
      expect(await methodsOf(env, p)).toEqual(["admin_print", "paper_handed"]);
      expect(await offered(env, p)).toBeUndefined();
    },
  );

  it.each(CHANGED)(
    "on paper, %s: both refused, and the list says so",
    async (_n, runs, change, l) => {
      const p = await filedWithoutEin(pat, runs, change);
      expect(await offered(env, p)).toEqual(listedAs(p, l));
      await refusesOrdinary(p);
    },
  );

  it("on paper, the figures as filed don't fit their hash: both refused", async () => {
    const p = await filedWithoutEin(pat, [MARCH], (who) => damageFiledRow(env, who));
    expect(await offered(env, p)).toEqual(cannot(p, "w2_filed_unreadable"));
    await refusesOrdinary(p);
  });

  it.each([...SAME, ...CHANGED])(
    "electronic, %s: both refused, and the list says so",
    async (_n, runs, change, l?: Look) => {
      const p = await filedWithoutEin(ann, runs, change);
      expect(await offered(env, p)).toEqual(listedAs(p, l));
      await refusesOrdinary(p);
    },
  );

  describe.each([
    ["only a print", "admin_print"],
    ["only a download", "employee_download"],
  ] as const)("on paper with %s from before the filing", (_h, how) => {
    async function had(changes: FxRun[]): Promise<Person> {
      const p = await (how === "admin_print" ? pat : ann)(env);
      await give(env, p, how);
      if (how === "employee_download") await withdraw(env, p);
      await filedThen(env, p, changes, fileEinNotRecorded);
      return p;
    }
    it("the filed amounts: both work", async () => {
      const p = await had([]);
      expect(await offered(env, p)).toEqual(refusal(p, { ordinary: true }));
      for (const act of [print, mark]) expect(errorOf(await act(env, p))).toEqual(DONE);
    });
    it("another amount: both refused", async () => {
      const p = await had([JUNE]);
      expect(await offered(env, p)).toEqual(refusal(p));
      await refusesOrdinary(p);
    });
  });

  it("on paper, the W-2 of now is on hold: not ready, and the list doesn't call it open", async () => {
    const p = await filedWithoutEin(pat, [MARCH], (who) =>
      setPii(env, who.employeeId, { taxId: UNREADABLE }),
    );
    expect(await offered(env, p)).toEqual(refusal(p, { now: "on_hold" }));
    for (const act of [print, mark]) {
      expect(errorOf(await nothing(env, () => act(env, p)))).toEqual([409, "w2_not_ready"]);
    }
  });

  it.each(PEOPLE)(
    "%s, the EIN is recorded and the amount changed: only as filed",
    async (_n, make) => {
      const p = await make(env);
      await filedThen(env, p);
      expect(await offered(env, p)).toEqual(canPrint(p));
      await refusesOrdinary(p);
    },
  );
});

describe("F. 44. the ordinary routes, for somebody with the copy as filed", () => {
  const SITUATIONS = [
    ["her W-2 of now differs", async () => undefined],
    ["her W-2 of now is on hold", (p) => setPii(env, p.employeeId, { taxId: UNREADABLE })],
    ["she has no W-2 now", (p) => voidPay(env, p)],
    ["her pay is the filed one again", (p) => voidPay(env, p, JUNE)],
  ] as [string, (p: Person) => Promise<unknown>][];

  describe.each(VIAS)("%s", (via) => {
    it.each(SITUATIONS)("%s: marking again is refused", async (_n, change) => {
      const p = await annDiffers(env);
      await linked(env, p, via);
      await change(p);
      expect(errorOf(await nothing(env, () => mark(env, p)))).toEqual([409, "w2_already_given"]);
    });

    it.each(SITUATIONS)(
      "%s: the packet is the copy she has, and no new copy is recorded",
      async (_n, change) => {
        const p = await annDiffers(env);
        await linked(env, p, via);
        await change(p);
        expect(await look(await print(env, p))).toEqual(packetLook(p));
        const copies = await copiesOf(env, p);
        expect(copies.map((r) => r.method)).toEqual(["paper_handed"]);
        expect(await events(env, REPRINTED, p)).toEqual([
          {
            id: expect.any(Number),
            actor_id: env.admins.a,
            entity: "employee",
            entity_id: String(p.employeeId),
            before: null,
            after: { taxYear: 2026, revision: 1, furnishingId: copies[0]?.id },
          },
        ]);
      },
    );

    it.each([false, true])(
      "[O3] a reprint has the mark of the copy (CORRECTED: %s) and no other words on it",
      async (corrected) => {
        const p = await ann(env);
        if (corrected) await give(env, p, "employee_download");
        await goTo(env, 10);
        await addRuns(env, p, [JUNE]);
        await filedThen(env, p, [AUGUST]);
        await linked(env, p, via, { corrected });
        const res = await print(env, p);
        expect(await look(res)).toEqual(packetLook(p, { runs: [MARCH, JUNE], corrected }));
        expect(await wordsOn(res.rawPayload)).not.toMatch(/reissued/i);
      },
    );
  });
});

/** Everything drawn on the pages themselves, as text. */
async function wordsOn(bytes: Uint8Array): Promise<string> {
  return (await pdfStrings(bytes)).join(" ");
}
