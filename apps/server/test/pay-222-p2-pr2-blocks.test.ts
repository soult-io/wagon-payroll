/**
 * PAY-222 part 2, PR 2 — C1: a release clears only its own state's
 * state-account-number block, for all three reasons; the released number is
 * never decrypted again; a new bad number holds the W-2 again.
 * payroll-calc-auditor, fail-first on 22d3f2b. Contract and sources:
 * pay-222-p2-pr2-harness.ts. Synthetic data only.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type Env222,
  hold,
  readablePii,
  run,
  setPii,
  UNREADABLE,
  corruptEin,
} from "./pay-222-harness.js";
import { notices, readyMails } from "./pay-222-p2-pr1-harness.js";
import {
  bootPr2,
  caRun,
  ciphertext,
  copyD,
  filingRow,
  held,
  holdFor,
  markFiled,
  NC,
  noLogin,
  online,
  packet,
  pdf,
  type Person,
  REASONS,
  release,
  RELEASED_CA,
  resetPr2,
  typeNumber,
  w2Row,
  w3Url,
} from "./pay-222-p2-pr2-harness.js";
import { enterStateId, setEin } from "./w2-state-harness.js";
import { st } from "./w2-state-oracle.js";

/** Every stored value given to decryptField, in order. */
const spy = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock("../src/crypto/field-encryption.js", async (importOriginal) => {
  const orig = await importOriginal<typeof import("../src/crypto/field-encryption.js")>();
  return {
    ...orig,
    decryptField: (value: string, key: string) => {
      spy.calls.push(value);
      return orig.decryptField(value, key);
    },
  };
});

let env: Env222;
beforeAll(async () => {
  env = await bootPr2();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => resetPr2(env));

describe("C1: only the released state's account-number block goes", () => {
  it.each(REASONS)(
    "%s: the block becomes the warning state_id_released; the W-2 is no longer held",
    async (reason) => {
      const a = await noLogin(env, "Cal Held", [caRun()]);
      await holdFor(env, reason);
      expect(await held(env, a)).toEqual([true, [`block ${reason} CA`]]);
      await release(env);
      expect(await held(env, a)).toEqual([false, [RELEASED_CA]]);
      // Box 16 and 17 unchanged; box 15 has no source.
      expect((await w2Row(env, a)).stateLines).toEqual([
        { state: "CA", box16: "5123.47", box17: "187.31", form: 1, row: 1, stateIdSource: null },
      ]);
    },
  );

  it("a W-2 with CA missing and a negative California box 17 stays held for the amount", async () => {
    const ok = await noLogin(env, "Cal Clean", [caRun()]);
    const neg = await noLogin(env, "Neg Held", [run("2026-04", st("CA"), -5_000)]);
    await release(env);
    expect(await held(env, ok)).toEqual([false, [RELEASED_CA]]);
    const [blocked, issues] = await held(env, neg);
    expect(blocked).toBe(true);
    expect(issues.filter((i) => i.startsWith("block"))).toEqual(["block negative_amount CA"]);
  });

  it.each([
    ["an unreadable SSN", { taxId: UNREADABLE }, "ssn_unreadable"],
    ["an unreadable address", { address: UNREADABLE }, "address_unreadable"],
  ])(
    "a W-2 with CA missing and %s stays held; its employee is not told it is ready",
    async (_n, pii, code) => {
      await noLogin(env, "Cal Clean", [caRun()]);
      const b = await online(env, "Bea Blocked", [caRun("2026-04")]);
      await setPii(env, b.employeeId, pii);
      await release(env);
      expect(await held(env, b.employeeId)).toEqual([true, [`block ${code} -`, RELEASED_CA]]);
      await notices(env.deps, "2027-01-06");
      expect(await readyMails(env, b.userId)).toBe(0);
      const res = await pdf(env, copyD(b.employeeId));
      expect([res.statusCode, res.json()]).toEqual([
        409,
        { error: "w2_not_ready", issues: [code] },
      ]);
    },
  );

  it("an unreadable EIN still holds the W-2 after the release", async () => {
    const a = await noLogin(env, "Cal Held", [caRun()]);
    await release(env);
    await corruptEin(env);
    expect(await held(env, a)).toEqual([true, ["block ein_unreadable -", RELEASED_CA]]);
  });

  it("(g) one W-2, two states without a number: CA released, NC not -> still held for NC only; released once NC is too", async () => {
    const a = await noLogin(env, "Two States", [caRun(), run("2026-05", NC, 9_907)]);
    expect(await release(env, "CA")).toEqual({ released: 0, stillHeld: 1 });
    expect(await held(env, a)).toEqual([true, ["block missing_state_id NC", RELEASED_CA]]);
    expect(await release(env, "NC")).toEqual({ released: 1, stillHeld: 0 });
    expect(await held(env, a)).toEqual([false, [RELEASED_CA, "warn state_id_released NC"]]);
  });

  it("(g) a release of CA does not touch an employee held for NC", async () => {
    const cal = await noLogin(env, "Cal Held", [caRun()]);
    const nora = await noLogin(env, "Nora Held", [run("2026-05", NC)]);
    await release(env, "CA");
    expect([await held(env, cal), await held(env, nora)]).toEqual([
      [false, [RELEASED_CA]],
      [true, ["block missing_state_id NC"]],
    ]);
  });

  it("a run issued later in the released state stays released (the release is for the year and the state)", async () => {
    const a = await noLogin(env, "Cal Held", [caRun()]);
    await release(env);
    const b = await noLogin(env, "Late Cal", [caRun("2026-06")]);
    expect([await held(env, a), await held(env, b)]).toEqual([
      [false, [RELEASED_CA]],
      [false, [RELEASED_CA]],
    ]);
  });
});

describe("the released stored number is never decrypted again", () => {
  async function everyW2Path(p: Person): Promise<number[]> {
    const furnish = await import("../src/filings/w2-furnish.js");
    const codes: number[] = [];
    await w2Row(env, p.employeeId);
    for (const url of [copyD(p.employeeId), packet(p.employeeId), w3Url()]) {
      codes.push((await pdf(env, url)).statusCode);
    }
    codes.push((await pdf(env, "/api/my/w2/2026/pdf", p.session)).statusCode);
    await notices(env.deps, "2027-01-06");
    await furnish.reconcileW2Furnishings(env.deps, { today: "2027-01-06" });
    await (await hold()).sendW2HoldWarnings(env.deps, { today: "2027-01-20" });
    codes.push((await markFiled(env, await filingRow(env))).statusCode);
    return codes;
  }

  it.each(["state_id_unreadable", "state_id_too_long"] as const)(
    "%s: list, Copy D, print packet, W-3, employee download, ticks, warning email and mark filed all work without decrypting it",
    async (reason) => {
      const a = await online(env, "Cal Online", [caRun()]);
      await readablePii(env, a.employeeId);
      const stored = await holdFor(env, reason);
      await w2Row(env, a.employeeId);
      expect(spy.calls).toContain(stored); // before the release the check does read it
      await release(env);
      spy.calls.length = 0;
      expect(await everyW2Path(a)).toEqual([200, 200, 200, 200, 200]);
      expect(spy.calls.filter((v) => v === stored)).toEqual([]);
      expect(spy.calls.length).toBeGreaterThan(0); // the spy sees the SSN and EIN reads
    },
  );
});

describe("C3: the release ends when the stored number changes", () => {
  it.each(["state_id_too_long", "state_id_unreadable"] as const)(
    "missing, released, then a bad number is entered (%s) -> held again for that; a new release clears it",
    async (reason) => {
      const a = await noLogin(env, "Cal Held", [caRun()]);
      await release(env);
      await holdFor(env, reason);
      expect(await held(env, a)).toEqual([true, [`block ${reason} CA`]]);
      const res = await pdf(env, w3Url());
      expect([res.statusCode, res.json()]).toEqual([
        409,
        { error: "w2_not_ready", issues: [reason] },
      ]);
      await release(env);
      expect(await held(env, a)).toEqual([false, [RELEASED_CA]]);
    },
  );

  it("too long, released, then replaced by another number that is too long -> held again", async () => {
    const a = await noLogin(env, "Cal Held", [caRun()]);
    const first = await holdFor(env, "state_id_too_long");
    await release(env);
    await holdFor(env, "state_id_too_long"); // the same text, a new ciphertext
    expect(await ciphertext(env)).not.toBe(first);
    expect(await held(env, a)).toEqual([true, ["block state_id_too_long CA"]]);
  });

  it("a good number typed after the release -> no hold, no warning, box 15 uses the entered number", async () => {
    const a = await noLogin(env, "Cal Held", [caRun()]);
    await release(env);
    await typeNumber(env);
    expect(await held(env, a)).toEqual([false, []]);
    expect((await w2Row(env, a)).stateLines).toMatchObject([
      { state: "CA", stateIdSource: "entered" },
    ]);
  });

  /**
   * Illinois prints the EIN when no number is entered (Spec 24). The digest
   * is null both for "no number" and for the EIN default, so the digest alone
   * cannot tell them apart. Auditor's default, reported to the Product Lead:
   * a null-digest release applies only while the state has no number at all.
   */
  it("Illinois released while the company had no EIN, then the EIN is saved -> box 15 uses the EIN; the release no longer applies", async () => {
    await setEin(env, null);
    const a = await noLogin(env, "Ila Held", [run("2026-03", st("IL"))]);
    expect(await held(env, a)).toEqual([true, ["block missing_state_id IL"]]);
    await release(env, "IL");
    expect(await held(env, a)).toEqual([false, ["warn state_id_released IL"]]);
    await setEin(env, "00-0000001");
    expect(await held(env, a)).toEqual([false, []]);
    expect((await w2Row(env, a)).stateLines).toMatchObject([
      { state: "IL", stateIdSource: "ein_default" },
    ]);
  });
});

describe("no release: nothing changes", () => {
  it.each(REASONS)(
    "guard: %s without a release still holds the W-2 and its PDFs",
    async (reason) => {
      const a = await noLogin(env, "Cal Held", [caRun()]);
      await holdFor(env, reason);
      expect(await held(env, a)).toEqual([true, [`block ${reason} CA`]]);
      const res = await pdf(env, copyD(a));
      expect([res.statusCode, res.json()]).toEqual([
        409,
        { error: "w2_not_ready", issues: [reason] },
      ]);
    },
  );

  it("guard: a W-2 with a number on file has no state-number issue", async () => {
    await enterStateId(env, "CA", "00000001");
    const a = await noLogin(env, "Cal Clean", [caRun()]);
    expect(await held(env, a)).toEqual([false, []]);
  });
});
