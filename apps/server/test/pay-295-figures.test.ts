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
 * needs a Form W-2c, so the app must not post one. When the W-2 of now IS the
 * one as filed, the employee who only has an earlier version is owed it: the
 * corrected W-2, once (item 7b, federal SME ruling 2026-12-30). 26 CFR
 * 31.6051-1(j)(6): a corrected W-2 stays online through the later of October
 * 15 and 90 days after it is posted.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { appSettings } from "@payroll/db";
import { backfillW2Furnishings } from "../src/filings/w2-furnish.js";
import {
  cleanRun,
  type Env222,
  run,
  setPii,
  TX,
  UNREADABLE,
  visible,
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
  mails,
  markFiled,
  noLogin,
  online,
  packet,
  paper,
  pdf,
  type Person,
  release,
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
  reset295,
  threeMore,
  tickAt,
} from "./pay-295-harness.js";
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

describe("6. an open year, an earlier W-2 with other figures", () => {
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

  it.each([
    ["6 guard: a notified year", true],
    ["6: a year not yet notified", false],
  ])(
    "%s: the notice step alone sends and records nothing; the correction is the reconcile's",
    async (_, notified) => {
      const a = await printedThenChanged(notified);
      await notices(env.deps, "2027-01-07");
      expect(await got(env, a)).toEqual({ mails: [], rows: ["admin_print"] });
      await tickAt(env, "2027-01-07");
      await threeMore(env, MORE);
      expect(await got(env, a)).toEqual(CORRECTED);
    },
  );

  it("6: the first run of a year not yet notified: no w2_available either", async () => {
    const a = await printedThenChanged(false);
    await mailFails(env, a.userId, "w2_changed");
    await tickAt(env, "2027-01-07");
    expect(await got(env, a)).toEqual({ mails: [], rows: ["admin_print"] });
    await mailWorks(env);
    await threeMore(env, MORE);
    expect(await got(env, a)).toEqual(CORRECTED);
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
});

describe("7b. a filed year, and only an earlier version was printed, downloaded or backfilled", () => {
  type How = "admin_print" | "employee_download" | "backfill";
  const HOWS: How[] = ["admin_print", "employee_download", "backfill"];

  async function give(p: Person, how: How): Promise<void> {
    if (how === "admin_print") return print(p);
    if (how === "employee_download") {
      const res = await pdf(env, "/api/my/w2/2026/pdf", p.session);
      if (res.statusCode !== 200) throw new Error(`download ${res.statusCode}`);
      return;
    }
    await env.t.db.delete(appSettings).where(eq(appSettings.key, "w2_furnishings_backfilled"));
    const { inserted } = await backfillW2Furnishings(env.deps, { today: "2027-01-05" });
    if (inserted !== 1) throw new Error(`backfilled ${inserted}`);
  }

  async function file(): Promise<void> {
    const res = await markFiled(env, await filingRow(env));
    if (res.statusCode !== 200) throw new Error(`file ${res.statusCode}: ${res.body}`);
  }

  /** First figures given by `how`; a late run changes them; the year is filed with the new ones. */
  async function filedAfterChange(
    how: How,
    o: { notified?: boolean; released?: boolean } = {},
  ): Promise<Person> {
    if (o.notified ?? true) await notifiedYear(env);
    if (o.released) {
      // First: a release sends the notices of the W-2s that are ready by then.
      await noLogin(env, "Cal Released", [caRun()]);
      await release(env);
    }
    const a = await online(env, "Ann Changed", [cleanRun()]);
    await give(a, how);
    await insertRuns(env, a.employeeId, [LATE_RUN]);
    await file();
    await clearMail(env);
    expect(await got(env, a)).toEqual({ mails: [], rows: [how] });
    return a;
  }

  /** One w2_changed, the consented version with this last day online, and one corrected posting. */
  async function correctedOnce(a: Person, how: How, through: string): Promise<void> {
    expect(await got(env, a)).toEqual({ mails: ["w2_changed"], rows: [how, "portal_notice"] });
    const rows = await furnRows(env as never, a.employeeId, 2026);
    expect(rows.map((r) => [r.method, r.corrected, r.boxes_hash])).toEqual([
      [how, false, expHash(a.employeeId, [cleanRun()], 2026)],
      ["portal_notice", true, expHash(a.employeeId, [cleanRun(), LATE_RUN], 2026)],
    ]);
    const [mail] = await mails(env, a.userId, "w2_changed");
    expect(mail?.subject).toBe(
      "IMPORTANT TAX RETURN DOCUMENT AVAILABLE: Your corrected 2026 W-2 from Example Corp",
    );
    const text = visible(mail?.bodyHtml ?? "");
    expect(text).toContain(`It stays available there through ${through}.`);
    expect(text).not.toContain("paper copy");
  }

  it.each(HOWS)(
    "7b: only %s: one w2_changed and one corrected portal_notice, no w2_available; more runs add nothing",
    async (how) => {
      const a = await filedAfterChange(how);
      await tickAt(env, "2027-01-07");
      await correctedOnce(a, how, "October 15, 2027");
      await threeMore(env, MORE);
      await correctedOnce(a, how, "October 15, 2027");
    },
  );

  it("7b: the first run of a year not yet notified: the same, and the year is then notified", async () => {
    const a = await filedAfterChange("admin_print", { notified: false });
    await tickAt(env, "2027-01-07");
    await correctedOnce(a, "admin_print", "October 15, 2027");
    expect(await notifiedNow(env)).toEqual([2026]);
    await threeMore(env, MORE);
    await correctedOnce(a, "admin_print", "October 15, 2027");
  });

  it("7b: on October 15, 2027 it still goes out, online for 90 more days", async () => {
    const a = await filedAfterChange("admin_print");
    await tickAt(env, "2027-10-15");
    await tickAt(env, "2027-10-16");
    await correctedOnce(a, "admin_print", "January 13, 2028");
  });

  it.each([
    ["7b guard", "no release", {}],
    ["7b guard", "a state-number release", { released: true }],
    ["7b", "a year not yet notified", { notified: false }],
  ])("%s: after October 15, 2027 nothing goes out (%s)", async (_n, _case, o) => {
    const a = await filedAfterChange("admin_print", o);
    await tickAt(env, "2027-10-16");
    await tickAt(env, "2027-10-17");
    expect(await got(env, a)).toEqual({ mails: [], rows: ["admin_print"] });
  });

  it.each(HOWS)(
    "7b guard: only %s, and the W-2 changed again after the filing: nothing",
    async (how) => {
      const a = await filedAfterChange(how);
      await insertRuns(env, a.employeeId, [run("2026-06", TX, 0)]);
      await tickAt(env, "2027-01-07");
      await threeMore(env, MORE);
      expect(await got(env, a)).toEqual({ mails: [], rows: [how] });
    },
  );

  it("7b: a year not yet notified, and the W-2 changed again after the filing: nothing", async () => {
    const a = await filedAfterChange("admin_print", { notified: false });
    await insertRuns(env, a.employeeId, [run("2026-06", TX, 0)]);
    await tickAt(env, "2027-01-07");
    await threeMore(env, MORE);
    expect(await got(env, a)).toEqual({ mails: [], rows: ["admin_print"] });
    // It may never match the filing again, so it must not keep the year open.
    expect(await notifiedNow(env)).toEqual([2026]);
  });

  it("7b guard: the W-2 as filed was also handed over on paper: nothing", async () => {
    const a = await filedAfterChange("admin_print");
    const res = await env.t.app.inject({
      method: "POST",
      url: `/api/admin/annual-forms/w2/${a.employeeId}/furnished-on-paper?year=2026`,
      headers: env.admin,
    });
    expect(res.statusCode, res.body).toBe(200);
    await tickAt(env, "2027-01-07");
    await threeMore(env, MORE);
    expect(await got(env, a)).toEqual({ mails: [], rows: ["admin_print", "paper_handed"] });
  });

  it("7b guard: a paper employee with an earlier print gets nothing", async () => {
    const p = await paper(env, "Pat Paper", [cleanRun()]);
    await notifiedYear(env);
    await print(p);
    await insertRuns(env, p.employeeId, [LATE_RUN]);
    await file();
    await clearMail(env);
    await tickAt(env, "2027-01-07");
    await threeMore(env, MORE);
    expect(await got(env, p)).toEqual({ mails: [], rows: ["admin_print"] });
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
