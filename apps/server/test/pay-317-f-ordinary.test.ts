/**
 * PAY-317 M1, tests 43 and 44 — the ordinary "Print packet" and "Mark given on
 * paper" of a filed year: today's figures go to nobody while they differ from
 * the filing, on both channels (contract 4.5); a copy recorded as filed is
 * reprinted as it was given.
 * Independent test author, fail-first; contract, amounts and days in
 * pay-317-harness.ts. The implementer may not edit this file. Synthetic data
 * only.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setPii, UNREADABLE } from "./pay-222-harness.js";
import {
  addRuns,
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
  copiesOf,
  type Env317,
  errorOf,
  events,
  filedThen,
  linked,
  look,
  methodsOf,
  nothing,
  packetLook,
  pat,
  REPRINTED,
  reset317,
  VIAS,
} from "./pay-317-harness.js";
import { pdfStrings } from "./w2-consent-fixture.js";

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
  ein_not_recorded: async (make: Make) => {
    const p = await make(env);
    await filedThen(env, p, [JUNE], fileEinNotRecorded);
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
    ["ein_not_recorded", "electronic", ann, REFUSED, REFUSED],
    ["ein_not_recorded", "on paper", pat, DONE, DONE],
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
