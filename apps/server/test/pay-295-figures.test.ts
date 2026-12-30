/**
 * PAY-295 — which figures may be announced in a notified year: an earlier
 * W-2 with other figures (item 6), a filed year (item 7), a year-level hold
 * (item 9), and no work on a normal day (item 14). payroll-calc-auditor,
 * fail-first on dd64df79; rules and sources in pay-295-harness.ts.
 * "guard" = today's behaviour, kept.
 *
 * General Instructions for Forms W-2 and W-3 (2026): other figures than the
 * W-2 already given -> a new W-2 marked CORRECTED (w2_changed), never a second
 * "your W-2 is ready"; after Copy A went to SSA, a W-2 that differs from it
 * needs a Form W-2c, so the app must not post one.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanRun,
  type Env222,
  run,
  setPii,
  TX,
  UNREADABLE,
  readablePii,
  withoutFederalConfig,
} from "./pay-222-harness.js";
import { notices, notifiedNow } from "./pay-222-p2-pr1-harness.js";
import {
  bootPr2,
  CA_ID,
  caRun,
  ciphertext,
  filingRow,
  markFiled,
  online,
  packet,
  paper,
  pdf,
  type Person,
  yearMismatch,
} from "./pay-222-p2-pr2-harness.js";
import { expHash, furnRows } from "./pay-223-harness.js";
import {
  clearMail,
  COURTESY,
  got,
  mailFails,
  mailWorks,
  NOTHING,
  notifiedYear,
  oneNotice,
  paperWithSession,
  reset295,
  threeMore,
  tickAt,
} from "./pay-295-harness.js";
import { consentViaApi } from "./w2-consent-fixture.js";
import { enterStateId, insertRuns, voidRun } from "./w2-state-harness.js";

let env: Env222;
beforeAll(async () => {
  env = await bootPr2();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset295(env));

const MORE = ["2027-01-08", "2027-01-09", "2027-01-10"] as const;
const LATE_RUN = run("2026-05", TX, 0);
/** What a corrected W-2 looks like: the w2_changed email and its own posting. */
const CORRECTED = { mails: ["w2_changed"], rows: ["admin_print", "portal_notice"] };

async function print(p: { employeeId: number }): Promise<void> {
  const res = await pdf(env, packet(p.employeeId));
  if (res.statusCode !== 200) throw new Error(`print ${res.statusCode}`);
}

describe("6. an earlier W-2 with other figures", () => {
  /** An electronic employee holds a print of the first figures; a late run changed them. */
  async function printedThenChanged(notified = true): Promise<Person> {
    const a = await online(env, "Ann Changed", [cleanRun()]);
    if (notified) await notifiedYear(env);
    await print(a);
    await insertRuns(env, a.employeeId, [LATE_RUN]);
    await clearMail(env);
    return a;
  }

  it("6 guard: the daily run sends w2_changed once and never w2_available", async () => {
    const a = await printedThenChanged();
    await tickAt(env, "2027-01-07");
    expect(await got(env, a)).toEqual(CORRECTED);
    const rows = await furnRows(env as never, a.employeeId, 2026);
    expect(rows.map((r) => [r.corrected, r.boxes_hash])).toEqual([
      [false, expHash(a.employeeId, [cleanRun()], 2026)],
      [true, expHash(a.employeeId, [cleanRun(), LATE_RUN], 2026)],
    ]);
    await threeMore(env, MORE);
    expect(await got(env, a)).toEqual(CORRECTED);
  });

  it("6 guard: on a day the correction fails, the notice step does not send w2_available instead; the next run corrects", async () => {
    const a = await printedThenChanged();
    await mailFails(env, a.userId, "w2_changed");
    await tickAt(env, "2027-01-07");
    expect(await got(env, a)).toEqual({ mails: [], rows: ["admin_print"] });
    await mailWorks(env);
    await threeMore(env, MORE);
    expect(await got(env, a)).toEqual(CORRECTED);
  });

  it("6: the first run of a year not yet notified: no w2_available either", async () => {
    const a = await printedThenChanged(false);
    await mailFails(env, a.userId, "w2_changed");
    await tickAt(env, "2027-01-07");
    expect(await got(env, a)).toEqual({ mails: [], rows: ["admin_print"] });
    await mailWorks(env);
    await threeMore(env, MORE);
    expect(await got(env, a)).toEqual(CORRECTED);
  });

  it("6: agreeing after the change sends no w2_available; the next daily run sends w2_changed, once", async () => {
    const p = await paperWithSession(env, "Pat Switches", [cleanRun()]);
    await notifiedYear(env);
    await print(p);
    await insertRuns(env, p.employeeId, [LATE_RUN]);
    await clearMail(env);
    const res = await consentViaApi(env.t, p.session);
    expect(res.statusCode, res.body).toBe(200);
    expect(await got(env, p)).toEqual({ mails: [], rows: ["admin_print"] });
    await tickAt(env, "2027-01-07");
    await threeMore(env, MORE);
    expect(await got(env, p)).toEqual(CORRECTED);
  });
});

describe("7. the year's W-2/W-3 is marked filed", () => {
  /** Notified while held; then the number is entered and the year filed the same day, before a daily run. */
  async function filed(people: Person[]): Promise<Person[]> {
    await notifiedYear(env);
    await enterStateId(env, "CA", CA_ID);
    const res = await markFiled(env, await filingRow(env));
    if (res.statusCode !== 200) throw new Error(`file ${res.statusCode}: ${res.body}`);
    await clearMail(env);
    return people;
  }

  it("7: the W-2 matches the figures as filed: one notice with those figures; more runs add nothing", async () => {
    const a = await online(env, "Ann Filed", [caRun()]);
    await filed([a]);
    await tickAt(env, "2027-01-07");
    expect(await got(env, a)).toEqual(oneNotice());
    const ids = { CA: { source: "entered" as const, ct: await ciphertext(env) } };
    const [row] = await furnRows(env as never, a.employeeId, 2026);
    expect(row?.boxes_hash).toBe(expHash(a.employeeId, [caRun()], 2026, ids));
    await threeMore(env, MORE);
    expect(await got(env, a)).toEqual(oneNotice());
  });

  it("7: figures changed after the filing: nothing, on every run; a colleague whose W-2 matches gets one notice", async () => {
    const a = await online(env, "Ann Changed", [caRun()]);
    const b = await online(env, "Bea Matches", [caRun("2026-04")]);
    await filed([a, b]);
    await insertRuns(env, a.employeeId, [LATE_RUN]);
    const lines = await tickAt(env, "2027-01-07");
    expect([await got(env, a), await got(env, b)]).toEqual([NOTHING, oneNotice()]);
    expect(lines.join("\n")).not.toMatch(/Ann|Bea|Changed|@|5123/);
    await threeMore(env, MORE);
    expect([await got(env, a), await got(env, b)]).toEqual([NOTHING, oneNotice()]);
  });

  it("7: an employee who is not in the filing: nothing, on every run; a colleague in it gets one notice", async () => {
    const b = await online(env, "Bea Filed", [caRun()]);
    const a = await online(env, "Ann Unfiled", []);
    await filed([a, b]);
    await insertRuns(env, a.employeeId, [LATE_RUN]);
    const lines = await tickAt(env, "2027-01-07");
    expect([await got(env, a), await got(env, b)]).toEqual([NOTHING, oneNotice()]);
    expect(lines.join("\n")).not.toMatch(/Ann|Bea|Unfiled|@|5123/);
    await threeMore(env, MORE);
    expect([await got(env, a), await got(env, b)]).toEqual([NOTHING, oneNotice()]);
  });

  it("7: agreeing after the filing with figures that no longer match sends nothing", async () => {
    const p = await paperWithSession(env, "Pat Switches", [caRun()]);
    await filed([p]);
    await insertRuns(env, p.employeeId, [LATE_RUN]);
    const res = await consentViaApi(env.t, p.session);
    expect(res.statusCode, res.body).toBe(200);
    await tickAt(env, "2027-01-07");
    expect(await got(env, p)).toEqual(NOTHING);
  });
});

describe("9. a year-level hold in a notified year", () => {
  it("9: state tax that does not match the issued runs: nothing; after it clears: one notice", async () => {
    const a = await online(env, "Ann Online", [caRun()]);
    const contractor = await yearMismatch(env);
    await notifiedYear(env);
    await enterStateId(env, "CA", CA_ID);
    await clearMail(env);
    await tickAt(env, "2027-01-06");
    expect(await got(env, a)).toEqual(NOTHING);
    const { rows } = await env.t.pglite.query<{ id: number }>(
      "SELECT id FROM payroll_runs WHERE employee_id = $1",
      [contractor],
    );
    await voidRun(env, rows[0]?.id as number);
    await tickAt(env, "2027-01-07");
    await threeMore(env, MORE);
    expect(await got(env, a)).toEqual(oneNotice());
  });

  it("9: missing federal tax settings: nothing; after they are back: one notice", async () => {
    const a = await online(env, "Ann Online", [cleanRun()]);
    await notifiedYear(env);
    await clearMail(env);
    await withoutFederalConfig(env, 2026, () => tickAt(env, "2027-01-06"));
    expect(await got(env, a)).toEqual(NOTHING);
    await tickAt(env, "2027-01-07");
    await threeMore(env, MORE);
    expect(await got(env, a)).toEqual(oneNotice());
  });
});

describe("14. a normal day in a notified year stays cheap", () => {
  /** How often the notice step reads payroll amounts (every W-2 figure comes from them). */
  async function amountReads(): Promise<number> {
    let reads = 0;
    const count = (sql: unknown) => {
      if (/payroll_entries/i.test(String(sql))) reads += 1;
    };
    const db = env.t.pglite;
    const query = db.query.bind(db);
    const transaction = db.transaction.bind(db);
    const spies = [
      vi.spyOn(db, "query").mockImplementation(((sql: string, ...rest: []) => {
        count(sql);
        return query(sql, ...rest);
      }) as never),
      vi.spyOn(db, "transaction").mockImplementation(((fn: (tx: never) => Promise<unknown>) =>
        transaction((tx) => {
          const inner = tx.query.bind(tx);
          tx.query = ((sql: string, ...rest: []) => {
            count(sql);
            return inner(sql, ...rest);
          }) as never;
          return fn(tx as never);
        })) as never),
    ];
    try {
      await notices(env.deps, "2027-01-12");
    } finally {
      for (const s of spies) s.mockRestore();
    }
    return reads;
  }

  it("14 guard: nobody waiting (an electronic employee notified; paper employees, one never given a W-2, one held): no W-2 figure is computed", async () => {
    const a = await online(env, "Ann Online", [cleanRun()]);
    const p = await paper(env, "Pat Paper", [cleanRun()]);
    await tickAt(env, "2027-01-05T18:00:00Z");
    expect(await notifiedNow(env)).toEqual([2026]);
    await paper(env, "Hal Held", [caRun()]);
    expect(await amountReads()).toBe(0);
    expect(await got(env, a)).toMatchObject({ rows: ["portal_notice"] });
    expect((await got(env, p)).mails).toContain(COURTESY);
  });

  it("14 control: the same count is above zero while an electronic employee waits", async () => {
    const a = await online(env, "Ann Held", [cleanRun()]);
    await setPii(env, a.employeeId, { taxId: UNREADABLE });
    await notifiedYear(env);
    expect(await amountReads()).toBeGreaterThan(0);
    await readablePii(env, a.employeeId);
    expect(await amountReads()).toBeGreaterThan(0);
    expect(await amountReads()).toBe(0);
  });
});
