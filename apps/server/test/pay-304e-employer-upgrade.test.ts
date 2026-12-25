/**
 * PAY-304 item 3, PR 1 — the hash and the frozen figures with the optional
 * `employer` key, and the upgrade from v1.41.0: no hash changes, no row, no
 * mail. The literals under PINNED were worked out with a separate Python
 * script (sorted keys, compact JSON, SHA-256), not with the app or the test
 * helpers; the 2025 one without the key is also the value pinned in
 * pay-299-hash.test.ts. Contract and helpers: pay-304e-harness.ts. Independent
 * test author, fail-first on bfd303a; the implementer may not edit this file.
 * Synthetic data only. "guard:" = green before the change too.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Env222 } from "./pay-222-harness.js";
import { coreModule, furnishModule, insertFrozen, insertRawFurnishing } from "./pay-223-harness.js";
import {
  BOX,
  boot304e,
  change,
  daily,
  figuresOf,
  fileOn,
  given,
  goTo,
  hand,
  hashWith,
  keyOf,
  listed,
  localDay,
  noAmountMoves,
  onl,
  paper,
  type Person,
  prints,
  reset304e,
  save,
  sqlBox,
  stands,
} from "./pay-304e-harness.js";
import { rowsOf } from "./pay-304b-harness.js";
import { monthly, st } from "./w2-state-oracle.js";

const RUNS_2025 = [monthly("2025-03", st("NY"), 18_731, { grossCents: 512_347, fitCents: 61_129 })];
/** Three states, so two forms: Illinois and New York on the EIN, North Carolina without a number. */
const RUNS_2026 = [
  monthly("2026-03", st("NY"), 18_731, { grossCents: 512_347, fitCents: 61_129 }),
  monthly("2026-05", st("IL"), 9_907, { grossCents: 400_001, fitCents: 40_003 }),
  monthly("2026-07", st("NC"), 0, { grossCents: 300_003, fitCents: 30_001 }),
];
const IDS = { NY: { source: "ein_default" }, IL: { source: "ein_default" } } as const;
const PINNED = {
  2025: {
    plain: "fc421ee377abc5222446b465c36fb7bbbbd6b8ad68ebebb24a31c8ff4d861b05",
    B: "fb05341827e89a6d893112566a077bbfc84e691e5de39c7e49d5f10ca88135f9",
    none: "53d600bf2a942b2ae5d21e0df3330cf32003f9e3d1ab0781d6c28e43e291a172",
  },
  2026: {
    plain: "1dcf511d4236aa7cc43964d47340f4710eb1d92c51aef83d5f9288d4f43cf08d",
    B: "7710d60e3728a4e21ea78d4f7fce0501436ce42fc4baef4bdf2e4a9b211f2bdc",
    none: "057bdacb3eeb8319235d19cd66b9e9794820a0c7b2d7d640d429e8fe68589cdb",
  },
} as const;
const who = { employeeId: 1, name: "Pin Ned", ids: IDS, printed: {} } as unknown as Person;
const YEARS = [
  [2025, figuresOf(who, null, 2025, RUNS_2025)],
  [2026, figuresOf(who, null, 2026, RUNS_2026)],
] as const;

describe.each(YEARS)("the hash and the figures of %s", (year, figures) => {
  type Hash = (id: number, y: number, f: unknown) => string;
  const hashFn = async () => (await coreModule()).w2FiguresHash as Hash;
  const frozenFn = async () => (await coreModule()).frozenFigures as (f: unknown) => unknown;
  const employer = keyOf(BOX.B);

  it("guard: without the key the hash is byte-identical to v1.41.0, also when it is undefined", async () => {
    const hash = await hashFn();
    expect(hash(1, year, figures)).toBe(PINNED[year].plain);
    expect(hash(1, year, { ...figures, employer: undefined })).toBe(PINNED[year].plain);
    expect(hashWith(1, year, figures)).toBe(PINNED[year].plain); // the helper agrees
    expect(Object.keys((await frozenFn())(figures) as object)).not.toContain("employer");
  });

  it("with the key the hash covers the name and the address, also when no address was printed", async () => {
    const hash = await hashFn();
    expect([
      hash(1, year, { ...figures, employer }),
      hash(1, year, { ...figures, employer: keyOf(BOX.none) }),
    ]).toEqual([PINNED[year].B, PINNED[year].none]);
    expect([
      hashWith(1, year, { ...figures, employer }),
      hashWith(1, year, { ...figures, employer: keyOf(BOX.none) }),
    ]).toEqual([PINNED[year].B, PINNED[year].none]);
  });

  it("the frozen figures keep the key", async () => {
    const frozen = await frozenFn();
    expect(frozen({ ...figures, employer })).toStrictEqual({ ...figures, employer });
    const none = { ...figures, employer: keyOf(BOX.none) };
    expect(frozen(none)).toStrictEqual(none);
  });

  it.each([
    ["a text", "Renamed Fixture Inc"],
    ["no name", { address: null }],
    ["a name that is no text", { name: 77_665_544, address: null }],
    ["an address that is text", { name: "Renamed Fixture Inc", address: "22 Moved Road" }],
    [
      "an address without a city",
      { name: "Renamed Fixture Inc", address: { ...keyOf(BOX.B).address, city: undefined } },
    ],
  ])("a malformed key (%s): TypeError without the value, hash and freeze", async (_n, bad) => {
    for (const fn of [
      async () => (await hashFn())(1, year, { ...figures, employer: bad }),
      async () => (await frozenFn())({ ...figures, employer: bad }),
    ]) {
      const err = await fn().then(
        () => "accepted",
        (e: unknown) => e,
      );
      expect(err).toBeInstanceOf(TypeError);
      expect((err as Error).message).not.toMatch(/Renamed|Moved|77665544/);
    }
  });
});

describe("the first days after the upgrade", () => {
  let env: Env222;
  beforeAll(async () => {
    env = await boot304e();
  }, 180_000);
  afterAll(async () => env.close());
  beforeEach(async () => reset304e(env));
  noAmountMoves(() => env);

  const TABLES = ["w2_furnishings", "w2_furnished_figures", "w2_filed_figures", "audit_events"];
  const everything = async () => {
    const out: string[][] = [];
    for (const t of TABLES) out.push(await rowsOf(env, t));
    const mails = (await rowsOf(env, "email_outbox")).filter((r) => r.includes('"w2_'));
    return [...out, mails];
  };
  /** The steps of the server's start, then two days. */
  async function upgraded(): Promise<void> {
    const mod = await furnishModule();
    await mod.backfillW2Furnishings?.(env.deps);
    await mod.sweepW2FurnishedFigures?.(env.deps);
    await daily(env);
    await daily(env);
  }

  it("guard: W-2s of 2025 and 2026 written by v1.41.0, and changes on its page before and after them: no row, no mail, no mark; new W-2s have the old hashes", async () => {
    const pin = await paper(env, "Pin Ned", [...RUNS_2025, ...RUNS_2026], {
      ids: IDS,
      printed: {},
    });
    expect(pin.employeeId).toBe(1); // the pinned hashes are for employee 1
    const olga = await onl(env, "Olga Online");
    const fred = await paper(env, "Fred Future");
    await save(env, "N");
    await daily(env);
    for (const [year, figures] of YEARS) {
      const row = { employeeId: 1, taxYear: year, hash: PINNED[year].plain };
      const version = year === 2025 ? 1 : 2;
      await insertFrozen(env as never, { ...row, version, figures, box15: null });
      const at = new Date().toISOString();
      await insertRawFurnishing(env as never, { ...row, method: "paper_handed", at });
    }
    await change(env, "NB");
    await change(env, "C");
    await fileOn(env, localDay(), 2025);
    await change(env, "B");

    const before = await everything();
    await upgraded();
    expect(await everything()).toEqual(before);
    for (const [p, year] of [[pin, 2025] as const, [pin, 2026] as const, [olga, 2026] as const]) {
      const { corrected, owed, current } = await listed(env, p, year);
      expect([p.name, year, corrected, owed, current]).toEqual([p.name, year, false, false, 1]);
    }
    // No mark in the log: a new W-2 has the figures and the hash of v1.41.0.
    await hand(env, fred);
    expect(await given(env, fred)).toEqual(["admin_print no key", "paper_handed no key"]);
  });

  it("guard: nothing ever changed: no flag anywhere", async () => {
    const olga = await onl(env, "Olga Online");
    const pat = await paper(env, "Pat Paper");
    await daily(env);
    await hand(env, pat);
    const before = await everything();
    await upgraded();
    expect(await everything()).toEqual(before);
    for (const p of [olga, pat]) {
      expect(await listed(env, p)).toEqual(stands());
      expect(await prints(env, "packet", p)).toBe("A");
    }
  });

  it("W-2s given before the last change on the page of v1.41.0 are said to be not known, later ones aren't", async () => {
    await goTo(env, "2027-01-10T09:00:00Z");
    const [pat, quinn] = [await paper(env, "Pat Paper"), await paper(env, "Quinn Quiet")];
    await hand(env, pat);
    await change(env, "B");
    await hand(env, quinn);
    await upgraded();
    expect([await listed(env, pat), await listed(env, quinn)]).toEqual([stands(true), stands()]);
    expect([await prints(env, "packet", pat), await prints(env, "packet", quinn)]).toEqual([
      "B",
      "B",
    ]);
  });

  it("guard: a company without any event: the value on file, no flag", async () => {
    await sqlBox(env, BOX.NB);
    const pat = await paper(env, "Pat Paper");
    expect(await hand(env, pat)).toBe("NB");
    await daily(env);
    expect(await listed(env, pat)).toEqual(stands());
    expect(await prints(env, "version 1", pat)).toBe("NB");
  });
});
