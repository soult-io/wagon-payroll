/**
 * PAY-299 PR 1 — the change to PAY-294: a given W-2 on the New York or
 * Illinois EIN default shows the EIN of its own figures, so it counts as
 * showing the number typed only when that is the EIN on file now (spec "5.
 * PAY-222 and PAY-294"). payroll-calc-auditor, fail-first on 5fa4e21; the
 * implementer may not edit this file. Synthetic data only. "guard:" = green
 * before the change too.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type Env222, run } from "./pay-222-harness.js";
import { bootPr2, noLogin, pdf, packet, removeNumber } from "./pay-222-p2-pr2-harness.js";
import type { Ids } from "./pay-223-harness.js";
import { pageStrings } from "./pay-223-harness.js";
import {
  changeEin,
  copies,
  daily,
  digits,
  EIN_A,
  EIN_B,
  einHash,
  givePaper,
  NOT_ENCRYPTED,
  owed,
  reset299,
  storeCompanyEin,
} from "./pay-299-harness.js";
import { enterStateId } from "./w2-state-harness.js";
import { st } from "./w2-state-oracle.js";

let env: Env222;
beforeAll(async () => {
  env = await bootPr2();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset299(env));

describe.each(["NY", "IL"])("%s: the EIN on file is typed as the state's number", (state) => {
  const runs = [run("2026-03", st(state))];
  const onDefault: Ids = { [state]: { source: "ein_default" } };

  const numbers = async () =>
    (
      await env.t.pglite.query<{ ct: string }>(
        "SELECT state_id AS ct FROM company_state_ids WHERE state_code = $1",
        [state],
      )
    ).rows.map((r) => r.ct);
  /** Type it; true when the answer is "unchanged". */
  const type = async (number: string): Promise<boolean> => {
    const res = await env.t.app.inject({
      method: "PUT",
      url: `/api/admin/company/state-ids/${state}`,
      headers: env.admin,
      payload: { stateId: number, fromTaxYear: 2026 },
    });
    expect(res.statusCode, res.body).toBe(200);
    return (res.json() as { unchanged: boolean }).unchanged;
  };
  const give = async (name: string): Promise<number> => {
    const id = await noLogin(env, name, runs);
    await givePaper(env, id);
    return id;
  };
  /** A copy with the digits of EIN_B as an entered number; then the number is removed. */
  const giveEntered = async (): Promise<{ id: number; ct: string }> => {
    await enterStateId(env, state, digits(EIN_B));
    const [ct] = await numbers();
    const id = await give("Enn Tered");
    await removeNumber(env, state);
    return { id, ct: ct as string };
  };

  it("the newest copy is on the default with the old EIN: it is skipped, and the older copy with that number decides", async () => {
    const { id, ct } = await giveEntered();
    const dee = await give("Dee Fault");
    expect(await copies(env, dee)).toEqual([
      ["paper_handed", false, einHash(dee, runs, null, { ids: onDefault })],
    ]);
    const b = await changeEin(env, EIN_B);
    expect(await type(digits(EIN_B))).toBe(false);
    expect(await numbers()).toEqual([ct]);
    // Box b still differs on both copies, so both are owed a corrected one.
    expect([await owed(env, id), await owed(env, dee)]).toEqual([true, true]);
    const res = await pdf(env, packet(id));
    expect((await pageStrings(res.rawPayload))[0]).toEqual(
      expect.arrayContaining([EIN_B, state, digits(EIN_B)]),
    );
    const ids: Ids = { [state]: { source: "entered", ct } };
    expect((await copies(env, id)).at(-1)).toEqual([
      "admin_print",
      true,
      einHash(id, runs, b, { ids }),
    ]);
  });

  it("guard: the newest copy is on the default with the new EIN: the default stays, nothing is stored", async () => {
    await giveEntered();
    await changeEin(env, EIN_B);
    const dee = await give("Dee Fault");
    expect(await type(digits(EIN_B))).toBe(true);
    expect(await numbers()).toEqual([]);
    expect(await owed(env, dee)).toBe(false);
  });

  it("guard: both on the original EIN count as equal: the default stays", async () => {
    await changeEin(env, EIN_A);
    const dee = await give("Dee Fault");
    expect(await type(digits(EIN_A))).toBe(true);
    expect(await numbers()).toEqual([]);
    expect(await owed(env, dee)).toBe(false);
  });

  it.each(NOT_ENCRYPTED)(
    "the EIN on file is %s after a change: the newest copy, on the default with the old EIN, does not count, and the older copy with the number decides",
    async (_n, value) => {
      const { ct } = await giveEntered();
      await give("Dee Fault");
      await changeEin(env, EIN_B); // so w2_eins has rows
      await storeCompanyEin(env, value);
      expect(await type(digits(EIN_B))).toBe(false);
      expect(await numbers()).toEqual([ct]);
    },
  );

  it("no copy shows the new EIN: the default applies, and the copies with the old one are corrected once", async () => {
    const dee = await give("Dee Fault");
    const b = await changeEin(env, EIN_B);
    expect(await type(digits(EIN_B))).toBe(true);
    expect(await numbers()).toEqual([]);
    await daily(env);
    expect(await owed(env, dee)).toBe(true);
    await givePaper(env, dee);
    expect(await owed(env, dee)).toBe(false);
    expect((await copies(env, dee)).at(-1)).toEqual([
      "paper_handed",
      true,
      einHash(dee, runs, b, { ids: onDefault }),
    ]);
  });

  it("guard: back to the original EIN: a copy with the second one is skipped, the older copy with the original counts", async () => {
    await give("Dee Fault");
    await changeEin(env, EIN_B);
    await give("Dora Fault");
    await changeEin(env, EIN_A);
    expect(await type(digits(EIN_A))).toBe(true);
    expect(await numbers()).toEqual([]);
  });
});
