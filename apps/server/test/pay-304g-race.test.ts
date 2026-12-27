/**
 * PAY-304 item 3, PR 2 — a save on the page against marking the year filed,
 * giving a W-2 out, the daily job and another save, in both orders, and the
 * locks. PGlite has one connection, so the other request runs to its end just
 * before a transaction (or before the lock on the company row) of the first
 * one, as READ COMMITTED shows it. Contract and helpers: pay-304g-harness.ts.
 * Independent test author, fail-first on 900f324; the implementer may not
 * edit this file. Synthetic data only.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Env222 } from "./pay-222-harness.js";
import { openFiling } from "./pay-222-p2-pr2-harness.js";
import { givePaper } from "./pay-299-harness.js";
import {
  beforeTransaction,
  filingId,
  loseSaves,
  postFile,
  put,
  transactionsOf,
} from "./pay-299b-harness.js";
import {
  BOX,
  beforeCompanyLock,
  boot304e,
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
  onFile,
  paper,
  prints,
  type Reasons,
  reset304e,
  sqlBox,
  start,
  step,
  w3Prints,
} from "./pay-304e-harness.js";
import {
  allRows,
  because,
  bodyOf,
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

const TYPO = { address: "wrong" } as const;

/** Save on the page; answer only when asked. */
async function saveNow(to: Label, reasons: Reasons): Promise<boolean> {
  const res = await put(env, bodyOf(to));
  if (res.statusCode === 200) return false;
  const again = await put(env, bodyOf(to, await because(env, reasons)));
  expect(again.statusCode, again.body).toBe(200);
  return true;
}

describe("the locks of a save", () => {
  it.each([
    ["the name", "N", { name: "changed" }],
    ["the address", "B", { address: "wrong" }],
    ["nothing new", "A", {}],
  ] as [string, Label, Reasons][])(
    "%s: the filing lock is the first statement, then the company row; everything else is read after it; no employee lock",
    async (_n, to, reasons) => {
      await hand(env, await paper(env, "Pat Paper"));
      const body = bodyOf(to, await because(env, reasons));
      const all = await transactionsOf(env, async () => {
        const res = await put(env, body);
        expect(res.statusCode, res.body).toBe(200);
      });
      const [tx = [], ...more] = all.filter((t) => t.some((s) => s.startsWith("update company")));
      expect(more).toEqual([]);
      const row = tx.findIndex((s) => /from company\b[\s\S]*for update/.test(s));
      expect([tx[0]?.includes("w2_w3_filing_state_ids"), row]).toEqual([true, 1]);
      const people = /payroll_run_employee|from employees\b[\s\S]*for (update|share)/;
      expect(tx.filter((s) => people.test(s))).toEqual([]);
      // What the question rests on is read in this transaction.
      expect(tx.some((s, i) => i > row && s.includes("w2_furnishings"))).toBe(true);
    },
  );
});

describe("against marking the year filed on January 8", () => {
  async function setUp() {
    await goTo(env, "2027-01-06T11:00:00Z");
    const pat = await paper(env, "Pat Paper");
    await hand(env, pat);
    await goTo(env, "2027-01-08T11:00:00Z");
    const id = await filingId(env);
    const { worksheetHash } = await openFiling(env, id);
    return { pat, id, worksheetHash };
  }

  it.each([
    ["a move", "changed", "2027-01-08", "B", "B"],
    ["a move", "changed", "2027-01-07", "A", "no key"],
    ["a mistake", "wrong", "2027-01-08", "B", "B"],
    ["a mistake", "wrong", "2027-01-07", "A", "no key"],
  ] as const)(
    "%s (%s) is saved first; filed on %s: %s as filed; a corrected copy is owed only for a mistake that was filed right (ruling 56)",
    async (_n, address, on, box, key) => {
      const { pat, id, worksheetHash } = await setUp();
      let asked = false;
      const { result } = await beforeTransaction(
        env,
        0,
        async () => {
          asked = await saveNow("B", { address });
        },
        () => postFile(env, id, on, worksheetHash),
      );
      expect([asked, result.statusCode]).toEqual([true, 200]);
      expect(await filedKeys(env, id)).toEqual([`1 ${key}`]);
      expect([await w3Prints(env), await prints(env, "copy D", pat)]).toEqual([box, box]);
      await daily(env);
      const row = await listed(env, pat);
      const owed = address === "wrong" && box === "B";
      expect([row.corrected, row.owed, row.notKnown]).toEqual([owed, owed, false]);
      expect(await prints(env, "packet", pat)).toBe(owed ? "B CORRECTED" : "A");
    },
  );

  it.each([
    ["without a reason", undefined],
    ["with the reason that was asked for before", TYPO],
  ] as const)(
    "the filing is recorded just before the save, %s: saved, marked without a reason, and the year keeps A",
    async (_n, reasons) => {
      const { pat, id, worksheetHash } = await setUp();
      const body = bodyOf("NB", reasons && (await because(env, reasons)));
      const { result } = await beforeTransaction(
        env,
        0,
        async () => {
          const res = await postFile(env, id, "2027-01-08", worksheetHash);
          expect(res.statusCode, res.body).toBe(200);
        },
        () => put(env, body),
      );
      expect([result.statusCode, result.json()]).toMatchObject([
        200,
        {
          company: { w2sGiven: [{ taxYear: 2026, employees: 1, filed: true }] },
          employerChanged: { name: true, address: true },
        },
      ]);
      expect(await marks(env)).toEqual([{}]);
      await daily(env);
      expect(await filedKeys(env, id)).toEqual(["1 no key"]);
      expect([await w3Prints(env), await prints(env, "packet", pat)]).toEqual(["A", "A"]);
      const row = await listed(env, pat);
      expect([row.corrected, row.owed, row.notKnown]).toEqual([false, false, false]);
    },
  );
});

describe("against giving a W-2 out", () => {
  it("the first W-2 is given just before the save: asked, nothing is saved", async () => {
    const pat = await paper(env, "Pat Paper");
    await start(env);
    let before: unknown;
    const { result } = await beforeTransaction(
      env,
      0,
      async () => {
        await givePaper(env, pat.employeeId);
        before = await allRows(env);
      },
      () => put(env, bodyOf("NB")),
    );
    const asked = readable(inYear());
    await refuses(env, result, { name: asked, address: asked });
    expect(await allRows(env)).toEqual(before);
  });

  it("given while the save waits for the company row: asked too", async () => {
    const pat = await paper(env, "Pat Paper");
    await hand(env, pat);
    const { rows } = await env.t.pglite.query<{ hash: string }>(
      "SELECT boxes_hash AS hash FROM w2_furnishings LIMIT 1",
    );
    await env.t.pglite.exec("TRUNCATE w2_furnishings"); // as if she had none yet
    const { result, ran } = await beforeCompanyLock(
      env,
      async (q) => {
        await q(
          `INSERT INTO w2_furnishings
             (employee_id, tax_year, boxes_hash, hash_version, corrected, method)
           VALUES ($1, 2026, $2, 2, false, 'paper_handed')`,
          [pat.employeeId, rows[0]?.hash],
        );
      },
      () => put(env, bodyOf("B")),
    );
    expect(ran).toBe(true);
    await refuses(env, result, { address: readable(inYear()) });
    expect((await onFile(env)).address).toEqual(BOX.A.address);
  });

  /** No W-2 given, no save made, A on file. */
  async function clean(): Promise<void> {
    await env.t.pglite.exec(`
      TRUNCATE w2_furnishings, w2_furnished_figures, email_outbox;
      DELETE FROM app_settings WHERE key LIKE 'w2_%'`);
    await loseSaves(env);
    await sqlBox(env, BOX.A);
  }

  it("a mistake is saved before any transaction of the first download: what was shown, recorded and reprinted agree; the old address is never lost", async () => {
    const olga = await onl(env, "Olga Online");
    const quinn = await paper(env, "Quinn Quiet");
    await start(env);
    let transactions = 1;
    for (let k = 0; k < transactions; k += 1) {
      await clean();
      await step(env);
      await givePaper(env, quinn.employeeId); // so the save is asked and marked
      let asked = false;
      const out = await beforeTransaction(
        env,
        k,
        async () => {
          asked = await saveNow("B", TYPO);
        },
        () => prints(env, "download", olga),
      );
      transactions = out.transactions;
      expect([k, asked]).toEqual([k, true]);
      const shown = out.result;
      expect([k, ["A", "B"].includes(shown)]).toEqual([k, true]);
      expect([k, (await given(env, olga))[0]]).toEqual([
        k,
        `employee_download ${shown === "A" ? "no key" : "B"}`,
      ]);
      expect([k, await prints(env, "version 1", olga)]).toEqual([k, shown]);
      expect([k, (await listed(env, olga)).owed]).toEqual([k, shown === "A"]);
      expect([k, (await listed(env, quinn)).owed]).toEqual([k, true]);
    }
    expect(transactions).toBeGreaterThan(0);
  }, 240_000);

  it("the download comes just before the save: asked, and with 'wrong' the downloaded copy is corrected", async () => {
    const olga = await onl(env, "Olga Online");
    await start(env);
    const { result } = await beforeTransaction(
      env,
      0,
      async () => {
        expect(await prints(env, "download", olga)).toBe("A");
      },
      () => put(env, bodyOf("B")),
    );
    await refuses(env, result, { address: readable(inYear()) });
    await savePage(env, "B", TYPO);
    await daily(env);
    await daily(env);
    expect(await given(env, olga)).toEqual([
      "employee_download no key",
      "portal_notice B CORRECTED",
    ]);
    expect(await prints(env, "download", olga)).toBe("B CORRECTED");
  });

  it("a mistake is saved before any transaction of the daily job: everyone ends with the right address, corrected once at most", async () => {
    const olga = await onl(env, "Olga Online");
    await start(env);
    let transactions = 1;
    const counts = new Set<number>();
    for (let k = 0; k < transactions; k += 1) {
      await clean();
      const out = await beforeTransaction(
        env,
        k,
        () => saveNow("B", TYPO),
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
          ? ["portal_notice no key"] // no W-2 yet, so no mark: B is the original
          : ["portal_notice no key", "portal_notice B CORRECTED"],
      ]);
      expect([k, await changedMails(env, olga)]).toEqual([k, copies.length - 1]);
      const row = await listed(env, olga);
      expect([k, row.owed, row.notKnown]).toEqual([k, false, false]);
      const file = copies.length === 1 ? "B" : "B CORRECTED";
      expect([k, await prints(env, "download", olga)]).toEqual([k, file]);
    }
    expect([...counts].sort()).toEqual([1, 2]); // both orders happened
  }, 240_000);
});

describe("against another save", () => {
  it("two admins answer the same question at the same time: the second one is refused, one mark", async () => {
    const pat = await paper(env, "Pat Paper");
    await hand(env, pat);
    await step(env);
    const [one, two] = [
      bodyOf("B", await because(env, TYPO)),
      bodyOf("C", await because(env, { address: "changed" })),
    ];
    const { result } = await beforeTransaction(
      env,
      0,
      async () => {
        const res = await put(env, one);
        expect(res.statusCode, res.body).toBe(200);
      },
      () => put(env, two),
    );
    await refuses(env, result, {}); // nobody has B
    expect([await marks(env), (await onFile(env)).address]).toEqual([[TYPO], BOX.B.address]);
    expect((await listed(env, pat)).owed).toBe(true);
  });
});
