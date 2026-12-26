/**
 * PAY-304 item 3, PR 2 — design section 4 through the real route: the page
 * saves, the app asks, the owner answers, the daily job runs twice. Which W-2
 * stands and which is corrected, online and on paper, with every form and
 * mail. Contract and helpers: pay-304g-harness.ts. Independent test author,
 * fail-first on 900f324; the implementer may not edit this file. Synthetic
 * data only.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Env222 } from "./pay-222-harness.js";
import { packet } from "./pay-222-p2-pr2-harness.js";
import { EIN_A, EIN_B, givePaper, versionD } from "./pay-299-harness.js";
import { put } from "./pay-299b-harness.js";
import { form } from "./pay-304b-harness.js";
import { RUNS, runCase } from "./pay-304e-cases.js";
import {
  BOX,
  boot304e,
  boxLines,
  change,
  changedMails,
  daily,
  given,
  hand,
  listed,
  moreWages,
  newBaseline,
  noAmountMoves,
  onl,
  paper,
  prints,
  reset304e,
  stands,
  step,
  w3Prints,
} from "./pay-304e-harness.js";
import {
  bodyOf,
  changeOnPage,
  inYear,
  marks,
  readable,
  refuses,
  savePage,
} from "./pay-304g-harness.js";

let env: Env222;
beforeAll(async () => {
  env = await boot304e();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset304e(env));
noAmountMoves(() => env);

const MOVE = { address: "changed" } as const;
const TYPO = { address: "wrong" } as const;
const FIRST = "portal_notice no key";

it.each(RUNS.map(([n, look, c]) => [n.replace("guard: ", ""), look, c] as const))(
  "on the page: %s: %s",
  async (_n, look, c) => runCase(env, c, changeOnPage, look),
);

describe("several holders and several saves in a row", () => {
  it("a move, a W-2 with the new address, then that one was wrong: only its holder is corrected", async () => {
    const olga = await onl(env, "Olga Online");
    const pat = await paper(env, "Pat Paper");
    await daily(env); // Olga: A
    await savePage(env, "B", MOVE);
    await hand(env, pat); // B
    await savePage(env, "C", TYPO);
    await daily(env);
    await daily(env);
    expect([await listed(env, olga), await changedMails(env, olga)]).toEqual([stands(), 0]);
    expect(await prints(env, "download", olga)).toBe("A");
    expect((await listed(env, pat)).owed).toBe(true);
    expect(await hand(env, pat)).toBe("C CORRECTED");
    expect(await prints(env, "version 1", pat)).toBe("B");
    expect(await w3Prints(env)).toBe("C");
    expect(await marks(env)).toEqual([MOVE, TYPO]);
  });

  it("four saves before the daily job: one corrected copy and one mail, with the last value of both parts", async () => {
    const olga = await onl(env, "Olga Online");
    await daily(env);
    await savePage(env, "B", TYPO);
    await savePage(env, "C"); // nobody has B
    await savePage(env, "NB", { name: "changed" }); // the name is still the one given
    await savePage(env, { ...BOX.NB, address: BOX.C.address });
    await daily(env);
    await daily(env);
    const last = { more: { last: { ...BOX.NB, address: BOX.C.address } } };
    expect(await prints(env, "download", olga, last)).toBe("last CORRECTED");
    expect((await given(env, olga)).length).toBe(3); // first, corrected, this download
    expect(await changedMails(env, olga)).toBe(1);
    expect(await marks(env)).toEqual([TYPO, {}, { name: "changed" }, {}]);
  });

  it("the same change saved twice: one mark, one corrected copy", async () => {
    const olga = await onl(env, "Olga Online");
    await daily(env);
    await savePage(env, "B", TYPO);
    await savePage(env, "B");
    await daily(env);
    await savePage(env, "B");
    await daily(env);
    expect(await marks(env)).toEqual([TYPO, "none", "none"]);
    expect(await given(env, olga)).toEqual([FIRST, "portal_notice B CORRECTED"]);
    expect(await changedMails(env, olga)).toBe(1);
  });

  it("a move, then the amounts of one employee change: only that one is corrected, with today's address", async () => {
    const [olga, otto] = [await onl(env, "Olga Online"), await onl(env, "Otto Other")];
    await daily(env);
    await savePage(env, "B", MOVE);
    await moreWages(env, olga);
    await newBaseline(env);
    await daily(env);
    await daily(env);
    expect([await prints(env, "download", olga), await prints(env, "download", otto)]).toEqual([
      "B CORRECTED",
      "A",
    ]);
    expect([await changedMails(env, olga), await changedMails(env, otto)]).toEqual([1, 0]);
  });
});

describe("EIN, name and address in one save", () => {
  const head = ({ pages, corrected }: Awaited<ReturnType<typeof form>>, n: number) => [
    pages[0]?.slice(0, n),
    corrected,
  ];
  it.each([
    ["the EIN and the name were wrong, the company moved", { name: "wrong", address: "changed" }],
    ["only the EIN was wrong", { name: "changed", address: "changed" }],
  ] as const)("%s: one corrected copy with all three", async (_n, reasons) => {
    const olga = await onl(env, "Olga Online");
    const pat = await paper(env, "Pat Paper");
    await daily(env);
    await hand(env, pat);
    await savePage(env, "NB", reasons, { ein: EIN_B, einChangeReason: "typed_wrong" });
    await daily(env);
    await daily(env);
    expect([await changedMails(env, olga), (await listed(env, pat)).owed]).toEqual([1, true]);
    expect(head(await form(env, packet(pat.employeeId)), 5)).toEqual([
      [EIN_B, ...boxLines(BOX.NB)],
      true,
    ]);
    await givePaper(env, pat.employeeId);
    expect(head(await form(env, versionD(pat.employeeId, 1)), 4)).toEqual([
      [EIN_A, ...boxLines(BOX.A)],
      false,
    ]);
    expect(await listed(env, pat)).toEqual(
      expect.objectContaining({ corrected: true, owed: false, versions: [false, false] }),
    );
  });
});

describe("ruling 22: a wrong answer is repaired by putting the old value back", () => {
  it("'changed' by mistake, and someone has the new value: put back as 'changed', then saved as 'wrong': the first holder is corrected, the second one stands", async () => {
    const olga = await onl(env, "Olga Online");
    const pat = await paper(env, "Pat Paper");
    await daily(env); // A
    await savePage(env, "B", MOVE);
    await hand(env, pat); // B
    await savePage(env, "A", MOVE); // asked: Pat's copy shows B
    await daily(env);
    expect([await listed(env, olga), await listed(env, pat)]).toEqual([stands(), stands()]);
    await savePage(env, "B", TYPO);
    await daily(env);
    await daily(env);
    expect(await given(env, olga)).toEqual([FIRST, "portal_notice B CORRECTED"]);
    expect(await changedMails(env, olga)).toBe(1);
    expect(await listed(env, pat)).toEqual(stands());
    expect(await prints(env, "packet", pat)).toBe("B");
  });

  it("'wrong' by mistake, repaired before the daily job: nobody is corrected, no mail", async () => {
    const olga = await onl(env, "Olga Online");
    const pat = await paper(env, "Pat Paper");
    await daily(env);
    await hand(env, pat);
    await savePage(env, "NB", { name: "wrong", address: "wrong" });
    await savePage(env, "A");
    await savePage(env, "NB", { name: "changed", address: "changed" });
    await daily(env);
    await daily(env);
    expect([await listed(env, olga), await listed(env, pat)]).toEqual([stands(), stands()]);
    expect([await prints(env, "download", olga), await prints(env, "packet", pat)]).toEqual([
      "A",
      "A",
    ]);
    expect(await changedMails(env, olga)).toBe(0);
  });

  it("the old value put back, but answered 'wrong': the holder of the new value is corrected too", async () => {
    const pat = await paper(env, "Pat Paper");
    const quinn = await paper(env, "Quinn Quiet");
    await hand(env, pat); // A
    await savePage(env, "B", MOVE);
    await hand(env, quinn); // B
    await savePage(env, "A", TYPO);
    await daily(env);
    expect([(await listed(env, pat)).owed, (await listed(env, quinn)).owed]).toEqual([false, true]);
    expect(await prints(env, "packet", quinn)).toBe("A CORRECTED");
  });
});

describe("W-2s that are not known (given before a change nobody was asked about)", () => {
  it("called wrong: counted, never corrected; the one given after that change is", async () => {
    const olga = await onl(env, "Olga Online");
    const pat = await paper(env, "Pat Paper");
    await daily(env); // A
    await change(env, "B"); // the previous release
    await hand(env, pat); // B
    await step(env);
    await refuses(
      env,
      await put(env, bodyOf("C")),
      { address: readable(inYear({ notKnown: 1 })) },
      [{ taxYear: 2026, employees: 2, filed: false }],
    );
    await savePage(env, "C", TYPO);
    await daily(env);
    await daily(env);
    expect([await listed(env, olga), await changedMails(env, olga)]).toEqual([stands(true), 0]);
    expect(await prints(env, "download", olga)).toBe("C");
    expect(await hand(env, pat)).toBe("C CORRECTED");
  });
});
