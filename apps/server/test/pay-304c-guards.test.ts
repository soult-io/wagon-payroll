/**
 * PAY-304 item 2 — a year filed without a New York number, and another defect
 * on a W-2: the blank number never takes a W-2 off hold that is held for
 * something else. Asked for by the code and security reviews of PR 1.
 * Independent test author; the implementer may not edit this file. "guard:" =
 * green on 3094653; the others record the filing through the real route.
 * Synthetic data only.
 *
 * An amount nobody can read is not evidence that tax was withheld: it holds
 * its own W-2 (internal_mismatch) and says nothing about another employee's.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type Env222, run, UNREADABLE } from "./pay-222-harness.js";
import { copyD, online, packet, pdf, w3Url } from "./pay-222-p2-pr2-harness.js";
import { digits, EIN_A, myW2 } from "./pay-299-harness.js";
import { boot299b } from "./pay-299b-harness.js";
import {
  type BoxB,
  fileAnswered,
  firstEin,
  form,
  onList,
  person,
  plain,
  reset304b,
  touch,
  w2Pages,
} from "./pay-304b-harness.js";
import { fileSent } from "./pay-304c-harness.js";
import { insertRuns, rowOf } from "./w2-state-harness.js";
import { st } from "./w2-state-oracle.js";

let env: Env222;
beforeAll(async () => {
  env = await boot299b();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset304b(env));

it.each(["on_file", "none", "other"] as BoxB[])(
  "guard: box b %s: one W-2 with an unreadable New York tax stays on hold; the other, without tax, is a zero-tax line, not released",
  async (ein) => {
    const bad = await person(env, "Una Readable", [run("2026-03", st("NY"))]);
    const zero = await person(env, "Zed Zero", [run("2026-03", st("NY"), 0)]);
    await firstEin(env);
    await fileAnswered(env, [bad, zero], { ein, box15: { NY: "blank" } });
    // A numeric column can hold NaN; it is the one amount SQL gives back that is not an amount.
    const { affectedRows } = await env.t.pglite.query(
      `UPDATE payroll_entries SET amount = 'NaN' WHERE category = 'state_withholding'
          AND run_id IN (SELECT id FROM payroll_runs WHERE employee_id = $1)`,
      [bad.employeeId],
    );
    expect(affectedRows).toBe(1);

    const held = await rowOf(env, 2026, bad.employeeId);
    expect([held.blocked, held.issues, held.stateLines]).toEqual([
      true,
      [{ code: "internal_mismatch", severity: "block" }],
      [],
    ]);
    expect(await onList(env, zero.employeeId)).toEqual({
      blocked: false,
      sources: { NY: null },
      numbers: ["warn missing_state_id_zero_tax NY"],
    });
    // Config lists a filed year's state only when it reads as released.
    const url = "/api/admin/company/state-ids";
    const res = await env.t.app.inject({ method: "GET", url, headers: env.admin });
    expect([res.statusCode, (res.json() as { needed: unknown }).needed]).toEqual([200, []]);
    const shown = ein === "none" ? null : EIN_A;
    expect(await form(env, copyD(zero.employeeId))).toEqual(
      plain(w2Pages(zero, shown, { NY: null })),
    );
  },
);

describe("New York left blank, and one other defect: still on hold", () => {
  /** The filed figures and the EIN record are append-only: only damage changes them. */
  async function damage(sql: string): Promise<void> {
    await env.t.pglite.exec("SET session_replication_role = replica");
    try {
      const { affectedRows } = await env.t.pglite.query(sql, [UNREADABLE]);
      expect(affectedRows).toBeGreaterThan(0);
    } finally {
      await env.t.pglite.exec("SET session_replication_role = origin");
    }
  }

  const DEFECTS: [string, BoxB, string, (id: number) => Promise<unknown>][] = [
    [
      "the SSN can't be read",
      "on_file",
      "ssn_unreadable",
      () => damage("UPDATE employees SET tax_id = $1"),
    ],
    [
      "the EIN recorded as filed can't be read",
      "on_file",
      "ein_unreadable",
      () => damage("UPDATE w2_filed_figures SET ein_ciphertext = $1"),
    ],
    [
      "box b a different EIN, and nobody can name the EIN on file then",
      "other",
      "ein_unreadable",
      async () => {
        await damage("UPDATE w2_eins SET ein_ciphertext = $1 WHERE status = 'recorded'");
        await damage("UPDATE company SET ein = $1");
      },
    ],
    [
      "the address can't be read",
      "on_file",
      "address_unreadable",
      () => damage("UPDATE employees SET address = to_jsonb($1::text)"),
    ],
    [
      "more New York tax refunded than withheld",
      "on_file",
      "negative_amount",
      (id) => insertRuns(env, id, [run("2026-06", st("NY"), -9_000_000)]),
    ],
  ];

  it.each(DEFECTS)(
    "%s (box b %s): %s; the download, Copy D, the packet and the W-3 are refused",
    async (_n, ein, code, defect) => {
      const olga = await online(env, "Olga Online", [run("2026-03", st("NY"))]);
      await touch(env);
      await firstEin(env);
      await fileSent(env, { ein, box15: { NY: "blank" } });
      const urls = [
        [myW2(), olga.session],
        [copyD(olga.employeeId), env.admin],
        [packet(olga.employeeId), env.admin],
        [w3Url(), env.admin],
      ] as const;
      const answers = () => Promise.all(urls.map(([url, headers]) => pdf(env, url, headers)));
      // PAY-316 V3 and rule F: the EIN as filed isn't recorded, so no first download and no packet.
      const before = ein === "other" ? [409, 200, 409, 200] : [200, 200, 200, 200];
      expect((await answers()).map((r) => r.statusCode)).toEqual(before);

      await defect(olga.employeeId);
      const row = await rowOf(env, 2026, olga.employeeId);
      const blocks = (row.issues as { code: string; severity: string }[])
        .filter((i) => i.severity === "block")
        .map((i) => i.code);
      expect([row.blocked, blocks]).toEqual([true, [code]]);
      const refused = await answers();
      const admin = [409, { error: "w2_not_ready", issues: [code] }];
      expect(refused.map((r) => [r.statusCode, r.json()])).toEqual([
        [409, { error: "w2_not_ready" }],
        admin,
        admin,
        admin,
      ]);
      const text = refused.map((r) => r.body).join();
      for (const secret of [EIN_A, digits(EIN_A), "enc:v1"]) expect(text).not.toContain(secret);
    },
  );
});
