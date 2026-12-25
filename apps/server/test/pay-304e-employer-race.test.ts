/**
 * PAY-304 item 3, PR 1 — a save of the name or address against printing a
 * W-2, the daily job and marking the year filed, in every order. PGlite has
 * one connection, so the other request runs to its end just before a
 * statement or a transaction of the first one, as READ COMMITTED shows it.
 * What a copy printed, what its figures say and what a reprint shows must
 * agree, and a copy with the old value must never be lost. Contract and
 * helpers: pay-304e-harness.ts. Independent test author, fail-first on
 * bfd303a; the implementer may not edit this file. Synthetic data only.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Env222 } from "./pay-222-harness.js";
import { openFiling } from "./pay-222-p2-pr2-harness.js";
import { beforeStatement } from "./pay-299-harness.js";
import { beforeTransaction, filingId, postFile, put } from "./pay-299b-harness.js";
import {
  BOX,
  boot304e,
  change,
  changedMails,
  daily,
  filedKeys,
  given,
  goTo,
  hand,
  type Label,
  listed,
  noAmountMoves,
  onl,
  paper,
  type Person,
  prints,
  type Reasons,
  reset304e,
  save,
  sqlBox,
  step,
  w3Prints,
} from "./pay-304e-harness.js";

let env: Env222;
beforeAll(async () => {
  env = await boot304e();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset304e(env));
noAmountMoves(() => env);

/** No W-2 given, no save made, A on file. */
async function clean(): Promise<void> {
  await env.t.pglite.exec(`
    TRUNCATE w2_furnishings, w2_furnished_figures, email_outbox;
    DELETE FROM app_settings WHERE key LIKE 'w2_%';
    DELETE FROM audit_events WHERE action = 'company.update'`);
  await sqlBox(env, BOX.A);
}

describe("against giving a W-2 out", () => {
  /** Everything the later prints depend on, with the time between the copy and the save. */
  async function stored(): Promise<string> {
    const { rows } = await env.t.pglite.query<{ s: string }>(`
      SELECT json_build_array(
        (SELECT json_agg(json_build_array(w.method, w.corrected, w.hash_version, w.boxes_hash,
            (SELECT json_agg(w.furnished_at - a.created_at ORDER BY a.id) FROM audit_events a
              WHERE a.action = 'company.update')) ORDER BY w.id) FROM w2_furnishings w),
        (SELECT json_agg(json_build_array(f.boxes_hash, f.figures) ORDER BY f.id)
          FROM w2_furnished_figures f),
        (SELECT json_agg(json_build_array(a.before, a.after) ORDER BY a.id) FROM audit_events a
          WHERE a.action = 'company.update'),
        (SELECT json_build_array(c.legal_name, c.address) FROM company c))::text AS s`);
    return rows[0]?.s ?? "";
  }

  /** The statements are dealt out over this many tests, so that none of them takes long. */
  const PARTS = 12;
  const parts = Array.from({ length: PARTS }, (_, part) => part);
  const cases = (
    [
      ["a move", { address: "changed" }],
      ["a mistake", { address: "wrong" }],
    ] as [string, Reasons][]
  ).flatMap(([what, reasons]) =>
    parts.map((part) => ({ what, reasons, part, name: `${part + 1} of ${PARTS}` })),
  );
  /** What a look at the W-2 later must show, whatever the order was. */
  async function agrees(n: number, pat: Person, shown: string, wrong: boolean): Promise<void> {
    expect([n, await prints(env, "version 1", pat)]).toEqual([n, shown]);
    expect([n, await prints(env, "packet", pat)]).toEqual([n, wrong ? "B CORRECTED" : shown]);
  }

  it.each(cases)(
    "$what saved before any statement of the first print (part $name): the PDF, its figures and a reprint agree",
    async ({ reasons, part }) => {
      const pat = await paper(env, "Pat Paper");
      await daily(env);
      // The same rows print the same forms: a state that was looked at is not printed again.
      const looked = new Set<string>();
      let statements = part + 1;
      for (let n = part; n < statements; n += PARTS) {
        await clean();
        await step(env);
        const out = await beforeStatement(
          env,
          async (k, q) => {
            if (k === n) await save(env, "B", reasons, q as never);
          },
          () => prints(env, "packet", pat),
        );
        statements = out.statements;
        const shown = out.result;
        // Both orders happen: a save before everything is seen, one before the last statement isn't.
        if (n === 0) expect(shown).toBe("B");
        if (n === statements - 1) expect(shown).toBe("A");
        expect([n, shown, await given(env, pat)]).toEqual([
          n,
          shown,
          [shown === "A" ? "admin_print no key" : "admin_print B"],
        ]);
        const wrong = shown === "A" && reasons.address === "wrong";
        const row = await listed(env, pat);
        expect([n, row.owed, row.notKnown]).toEqual([n, wrong, false]);
        const state = `${shown} ${await stored()}`;
        if (!looked.has(state)) await agrees(n, pat, shown, wrong);
        looked.add(state);
      }
      expect(statements).toBeGreaterThan(PARTS);
    },
  );

  it("a mistake saved before any transaction of the daily job: everyone ends with the right address, corrected once at most", async () => {
    const olga = await onl(env, "Olga Online");
    await change(env, "A", {}); // starts the comparison of the other rows
    let transactions = 1;
    const counts = new Set<number>();
    for (let k = 0; k < transactions; k += 1) {
      await clean();
      const out = await beforeTransaction(
        env,
        k,
        () => save(env, "B", { address: "wrong" }),
        () => daily(env),
      );
      transactions = out.transactions;
      await daily(env);
      await daily(env);
      const copies = await given(env, olga);
      counts.add(copies.length);
      expect([k, copies]).toEqual([
        k,
        copies.length === 1
          ? ["portal_notice B"]
          : ["portal_notice no key", "portal_notice B CORRECTED"],
      ]);
      expect([k, await changedMails(env, olga)]).toEqual([k, copies.length - 1]);
      expect([k, (await listed(env, olga)).owed]).toEqual([k, false]);
    }
    expect([...counts].sort()).toEqual([1, 2]); // both orders happened
  });
});

describe("against marking the year filed on January 8", () => {
  type Query = (text: string, params?: unknown[]) => Promise<unknown>;
  type Client = { query: Query };
  /** `other` runs just before the first statement that locks the company row. */
  async function beforeCompanyLock<T>(
    other: (q: Query) => Promise<void>,
    fn: () => Promise<T>,
  ): Promise<{ result: T; ran: boolean }> {
    const pg = env.t.pglite as unknown as {
      transaction: (cb: (c: Client) => Promise<unknown>) => Promise<unknown>;
    };
    const orig = pg.transaction;
    let ran = false;
    const hooked = (client: Client) =>
      new Proxy(client, {
        get(target, prop) {
          const v = Reflect.get(target, prop) as unknown;
          if (typeof v !== "function") return v;
          const bound = (v as (...a: unknown[]) => Promise<unknown>).bind(target);
          if (prop !== "query") return bound;
          return async (...args: unknown[]) => {
            const text = String(args[0]).toLowerCase().replaceAll('"', "");
            if (!ran && /from company\b[\s\S]*for (share|update)/.test(text)) {
              ran = true;
              await other(bound as Query);
            }
            return bound(...args);
          };
        },
      });
    pg.transaction = (cb) => orig.call(pg, (client) => cb(hooked(client)));
    try {
      return { result: await fn(), ran };
    } finally {
      pg.transaction = orig;
    }
  }

  const cases = (
    [
      ["a move", { address: "changed" }],
      ["no reason", undefined],
    ] as const
  ).flatMap(([n, reasons]) =>
    (
      [
        ["2027-01-08", "B", reasons ? "B" : "no key"],
        ["2027-01-07", "A", reasons ? "no key" : "A"],
      ] as const
    ).map(([on, box, key]) => ({
      // Without a reason, on the day itself: the value on file, as before.
      n: reasons || box === "A" ? n : `guard: ${n}`,
      reasons,
      on,
      box: box as Label,
      key,
    })),
  );
  async function setUp() {
    await goTo(env, "2027-01-06T11:00:00Z");
    const pat = await paper(env, "Pat Paper");
    await hand(env, pat);
    await goTo(env, "2027-01-08T11:00:00Z");
    const id = await filingId(env);
    const { worksheetHash } = await openFiling(env, id);
    return { pat, id, worksheetHash };
  }

  it.each(cases)("$n is saved first; filed on $on: $box as filed", async (c) => {
    const { pat, id, worksheetHash } = await setUp();
    const { result } = await beforeTransaction(
      env,
      0,
      () => save(env, "B", c.reasons),
      () => postFile(env, id, c.on, worksheetHash),
    );
    expect(result.statusCode, result.body).toBe(200);
    expect(await filedKeys(env, id)).toEqual([`1 ${c.key}`]);
    expect([await w3Prints(env), await prints(env, "copy D", pat)]).toEqual([c.box, c.box]);
  });

  it.each(cases)(
    "$n is saved while the filing is being checked, before it locks the company row; filed on $on: $box as filed",
    async (c) => {
      const { pat, id, worksheetHash } = await setUp();
      const { result, ran } = await beforeCompanyLock(
        (q) => save(env, "B", c.reasons, q),
        () => postFile(env, id, c.on, worksheetHash),
      );
      expect([ran, result.statusCode]).toEqual([true, 200]);
      expect(await filedKeys(env, id)).toEqual([`1 ${c.key}`]);
      expect([await w3Prints(env), await prints(env, "copy D", pat)]).toEqual([c.box, c.box]);
    },
  );

  it("the filing is recorded first, the page is saved the same day: the filing keeps A", async () => {
    const { pat, id, worksheetHash } = await setUp();
    const { result } = await beforeTransaction(
      env,
      0,
      async () => {
        const res = await postFile(env, id, "2027-01-08", worksheetHash);
        expect(res.statusCode, res.body).toBe(200);
      },
      () => put(env, { legalName: BOX.NB.name, address: BOX.NB.address }),
    );
    expect(result.statusCode, result.body).toBe(200);
    expect(await filedKeys(env, id)).toEqual(["1 no key"]);
    expect([await w3Prints(env), await prints(env, "copy D", pat)]).toEqual(["A", "A"]);
    expect((await listed(env, pat)).owed).toBe(false);
  });
});
