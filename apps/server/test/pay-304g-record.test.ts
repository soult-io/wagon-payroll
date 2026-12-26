/**
 * PAY-304 item 3, PR 2 — what a save writes to the audit log: the mark
 * (`employerChange`, always an object; rulings 10 and 44), the reasons that
 * were needed and no others, when there is no mark at all, and the time, which
 * is later than the lock on the company row (ruling 42). Contract and helpers:
 * pay-304g-harness.ts. Independent test author, fail-first on 900f324; the
 * implementer may not edit this file. Synthetic data only. "guard:" = green
 * before the change too.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Env222 } from "./pay-222-harness.js";
import { filingRow } from "./pay-222-p2-pr2-harness.js";
import { EIN_B } from "./pay-299-harness.js";
import { companyAudits, put, storedEins } from "./pay-299b-harness.js";
import {
  asSaved,
  BOX,
  beforeCompanyLock,
  boot304e,
  given,
  hand,
  type Label,
  noAmountMoves,
  paper,
  reset304e,
  start,
} from "./pay-304e-harness.js";
import { because, bodyOf, marks, savePage } from "./pay-304g-harness.js";

let env: Env222;
beforeAll(async () => {
  env = await boot304e();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset304e(env));
noAmountMoves(() => env);

const event = (from: Label, to: Label, before: object = {}, after: object = {}) => ({
  actor_id: env.admins.a,
  entity: "company",
  entity_id: String(env.companyId),
  before: { ...asSaved(BOX[from]), ...before },
  after: { ...asSaved(BOX[to]), ...after },
});

describe("the event", () => {
  it.each([
    ["the name", "N", { name: "wrong" }],
    ["the address", "B", { address: "changed" }],
    ["both, with different reasons", "NB", { name: "changed", address: "wrong" }],
    ["only the way of writing it", "a", {}],
  ] as const)("%s: before, after and the reasons", async (_n, to, reasons) => {
    await hand(env, await paper(env, "Pat Paper"));
    await savePage(env, to, reasons);
    expect(await companyAudits(env)).toEqual([event("A", to, {}, { employerChange: reasons })]);
  });

  it("with an EIN: the masks and both reasons; the EIN alone makes no mark", async () => {
    await hand(env, await paper(env, "Pat Paper"));
    const ein = { ein: EIN_B, einChangeReason: "typed_wrong" };
    await savePage(env, "NB", { name: "wrong", address: "changed" }, ein);
    await savePage(env, "NB", {}, { ein: "00-0000001", einChangeReason: "typed_wrong" });
    const [one, two] = ["••••0001", "••••0002"];
    const einChangeReason = "typed_wrong";
    expect(await companyAudits(env)).toEqual([
      event(
        "A",
        "NB",
        { einMasked: one },
        {
          einMasked: two,
          einChangeReason,
          employerChange: { name: "wrong", address: "changed" },
        },
      ),
      event("NB", "NB", { einMasked: two }, { einMasked: one, einChangeReason }),
    ]);
  });
});

describe("no mark before the first W-2", () => {
  it("guard: a company that moves before its first W-2 keeps the hashes of today", async () => {
    const pat = await paper(env, "Pat Paper");
    await savePage(env, "NB");
    await hand(env, pat);
    expect(await marks(env)).toEqual(["none"]);
    expect(await given(env, pat)).toEqual(["admin_print no key", "paper_handed no key"]);
  });

  it("a year marked as filed counts, also when no W-2 was recorded as given", async () => {
    await paper(env, "Pat Paper");
    await filingRow(env, 2024, "filed");
    await savePage(env, "NB");
    expect(await marks(env)).toEqual([{}]);
  });
});

describe("ruling 42: the time of the event", () => {
  it.each([
    ["name and address", {}],
    ["with a new EIN, whose own row has the same time", { ein: EIN_B }],
  ])("%s: it is later than the wait for the company row", async (_n, more) => {
    await start(env);
    // The two pins of the harness off: the database's own clock.
    const pin = async (how: "ENABLE" | "DISABLE") => {
      for (const t of ["audit_events", "w2_eins"]) {
        await env.t.pglite.exec(`ALTER TABLE ${t} ${how} TRIGGER pay299b_at`);
      }
    };
    await pin("DISABLE");
    let waited = "";
    try {
      const { result, ran } = await beforeCompanyLock(
        env,
        async (q) => {
          // What another save that holds the row makes this one do.
          vi.setSystemTime(Date.now() + 60_000); // the database's clock follows the faked one
          const { rows } = (await q(
            "SELECT clock_timestamp()::text AS t, clock_timestamp() > now() AS moved",
          )) as { rows: { t: string; moved: boolean }[] };
          expect(rows[0]?.moved).toBe(true);
          waited = rows[0]?.t as string;
        },
        () => put(env, bodyOf("B", more)),
      );
      expect([ran, result.statusCode]).toEqual([true, 200]);
    } finally {
      await pin("ENABLE");
    }
    const { rows } = await env.t.pglite.query<{ later: boolean; future: boolean; at: string }>(
      `SELECT created_at >= $1::timestamptz AS later, created_at > clock_timestamp() AS future,
              created_at::text AS at
         FROM audit_events WHERE action = 'company.update'`,
      [waited],
    );
    expect(rows).toEqual([{ later: true, future: false, at: expect.any(String) }]);
    if ("ein" in more) {
      const eins = await env.t.pglite.query<{ at: string }>(
        "SELECT created_at::text AS at FROM w2_eins ORDER BY id DESC LIMIT 1",
      );
      expect(await storedEins(env)).toHaveLength(2);
      expect(eins.rows[0]?.at).toBe(rows[0]?.at);
    }
  });
});

it("a reason that isn't needed is in no event, also next to one that is", async () => {
  const pat = await paper(env, "Pat Paper");
  const extra = { name: "wrong", address: "wrong" };
  await start(env);
  await put(env, bodyOf("N", await because(env, extra)));
  await hand(env, pat);
  await put(env, bodyOf("NB", await because(env, extra)));
  expect(await marks(env)).toEqual(["none", { address: "wrong" }]);
});
