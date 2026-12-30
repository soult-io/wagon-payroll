/**
 * PAY-295 — who gets the legal notice in a year already marked notified, and
 * that they get it once. payroll-calc-auditor, fail-first on dd64df79; rules
 * and sources in pay-295-harness.ts. The number in each name is the item in
 * the ticket's list of tests. "guard" = today's behaviour, kept.
 *
 * California and North Carolina tax without the company's account number for
 * that state holds a W-2; entering the number clears the hold.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { appSettings, employees, w2DeliveryConsents } from "@payroll/db";
import {
  cleanRun,
  type Env222,
  readablePii,
  run,
  setPii,
  UNREADABLE,
  visible,
} from "./pay-222-harness.js";
import { furnishings, notifiedNow } from "./pay-222-p2-pr1-harness.js";
import {
  bootPr2,
  CA_ID,
  caRun,
  ciphertext,
  mails,
  NC,
  noLogin,
  online,
  packet,
  paper,
  pdf,
  type Person,
  release,
} from "./pay-222-p2-pr2-harness.js";
import { expHash, furnRows } from "./pay-223-harness.js";
import {
  clearMail,
  COURTESY,
  got,
  legalNotice,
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
import { enterStateId, insertRuns } from "./w2-state-harness.js";

let env: Env222;
beforeAll(async () => {
  env = await bootPr2();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset295(env));

const MORE = ["2027-01-08", "2027-01-09", "2027-01-10"] as const;
const clearHold = () => enterStateId(env, "CA", CA_ID);

/** Notified 2026 and a first daily run while everything held is still held. */
async function notifiedWhileHeld(): Promise<void> {
  await notifiedYear(env);
  await clearMail(env);
  await tickAt(env, "2027-01-06");
  await clearMail(env);
}

describe("1. an electronic employee's hold clears in a notified year", () => {
  it("1: nothing while held; then one legal notice and one portal_notice row with the current figures; three more runs add nothing", async () => {
    const a = await online(env, "Ann Online", [caRun()]);
    await notifiedYear(env);
    await clearMail(env);
    await tickAt(env, "2027-01-06");
    expect(await got(env, a)).toEqual(NOTHING);

    await clearHold();
    await tickAt(env, "2027-01-07");
    expect(await got(env, a)).toEqual(oneNotice());
    const [row] = await furnRows(env as never, a.employeeId, 2026);
    const ids = { CA: { source: "entered" as const, ct: await ciphertext(env) } };
    expect([row?.corrected, row?.boxes_hash]).toEqual([
      false,
      expHash(a.employeeId, [caRun()], 2026, ids),
    ]);
    const [mail] = await mails(env, a.userId, "w2_available");
    const text = visible(mail?.bodyHtml ?? "");
    expect(text).toContain("It stays available there through October 15, 2027.");
    expect(text).not.toContain("5123.47");

    await threeMore(env, MORE);
    expect(await got(env, a)).toEqual(oneNotice());
    expect(await notifiedNow(env)).toEqual([2026]);
  });

  it("1: two daily runs at the same time send one notice", async () => {
    const a = await online(env, "Ann Online", [caRun()]);
    await notifiedWhileHeld();
    await clearHold();
    await Promise.all([tickAt(env, "2027-01-07"), tickAt(env, "2027-01-07")]);
    expect(await got(env, a)).toEqual(oneNotice());
  });
});

describe("2. no valid electronic channel: no mail, no row", () => {
  type Made = { employeeId: number; userId: string };
  const withdraw = async (p: Person) => {
    const res = await env.t.app.inject({
      method: "DELETE",
      url: "/api/my/w2/consent",
      headers: p.session,
    });
    if (res.statusCode !== 200) throw new Error(`withdraw ${res.statusCode}: ${res.body}`);
  };
  const variants: [string, () => Promise<Made>, string[]][] = [
    ["paper with a login", () => paper(env, "Pat Paper", [caRun()]), []],
    [
      "withdrawn consent",
      async () => {
        const p = await online(env, "Wes Withdrawn", [caRun()]);
        await withdraw(p);
        return p;
      },
      [],
    ],
    [
      // The request to review the new terms is an email of its own (PAY-208).
      "consent on old terms",
      async () => {
        const p = await online(env, "Olive Outdated", [caRun()]);
        await env.t.db
          .update(w2DeliveryConsents)
          .set({ disclosureVersion: "2025-01" })
          .where(eq(w2DeliveryConsents.employeeId, p.employeeId));
        return p;
      },
      ["w2_terms_updated"],
    ],
    [
      "terminated",
      async () => {
        const p = await online(env, "Ted Terminated", [caRun()]);
        await env.t.db
          .update(employees)
          .set({ status: "terminated", terminationDate: "2026-12-15" })
          .where(eq(employees.id, p.employeeId));
        return p;
      },
      [],
    ],
  ];

  it.each(variants)(
    "2: %s gets nothing, while an electronic employee gets one notice",
    async (_, make, otherMail) => {
      const p = await make();
      const a = await online(env, "Ann Online", [caRun("2026-04")]);
      await notifiedYear(env);
      await clearMail(env);
      await clearHold();
      await tickAt(env, "2027-01-07");
      await threeMore(env, MORE);
      expect({ other: await got(env, p), electronic: await got(env, a) }).toEqual({
        other: { mails: otherMail, rows: [] },
        electronic: oneNotice(),
      });
    },
  );

  it("2: no login gets nothing, while an electronic employee gets one notice", async () => {
    await noLogin(env, "Nell Nologin", [caRun()]);
    const a = await online(env, "Ann Online", [caRun("2026-04")]);
    await notifiedYear(env);
    await clearMail(env);
    await clearHold();
    await tickAt(env, "2027-01-07");
    await threeMore(env, MORE);
    expect(await got(env, a)).toEqual(oneNotice());
    expect(await furnishings(env)).toEqual([[a.employeeId, "portal_notice"]]);
  });
});

describe("3. no W-2 when the year was notified", () => {
  it("3: a late-issued 2026 run gives an electronic employee their first W-2: one notice; the paper colleague gets none", async () => {
    const a = await online(env, "Ann Late", []);
    const p = await paper(env, "Pat Paper", [cleanRun()]);
    await notifiedWhileHeld();
    expect(await got(env, a)).toEqual(NOTHING);
    await insertRuns(env, a.employeeId, [cleanRun()]);
    await tickAt(env, "2027-01-07");
    await threeMore(env, MORE);
    expect(await got(env, a)).toEqual(oneNotice());
    expect(await got(env, p)).toEqual(NOTHING);
  });
});

describe("4. which rows count as given to an electronic employee", () => {
  const ok = (res: { statusCode: number; body: string }) => {
    if (res.statusCode !== 200) throw new Error(`${res.statusCode}: ${res.body.slice(0, 200)}`);
  };
  const giveBy: Record<string, (p: Person) => Promise<void>> = {
    admin_print: async (p) => ok(await pdf(env, packet(p.employeeId))),
    employee_download: async (p) => ok(await pdf(env, "/api/my/w2/2026/pdf", p.session)),
    paper_handed: async (p) =>
      ok(
        await env.t.app.inject({
          method: "POST",
          url: `/api/admin/annual-forms/w2/${p.employeeId}/furnished-on-paper?year=2026`,
          headers: env.admin,
        }),
      ),
  };

  it.each(["admin_print", "employee_download"])(
    "4: only %s with the current figures: one notice, one portal_notice row",
    async (method) => {
      const a = await online(env, "Ann Online", [cleanRun()]);
      await notifiedYear(env);
      await clearMail(env);
      await giveBy[method]?.(a);
      expect(await got(env, a)).toEqual({ mails: [], rows: [method] });
      await tickAt(env, "2027-01-07");
      await threeMore(env, MORE);
      expect(await got(env, a)).toEqual({
        mails: [legalNotice()],
        rows: [method, "portal_notice"],
      });
    },
  );

  it("4: only backfill with the current figures: one notice, one portal_notice row", async () => {
    const a = await online(env, "Ann Online", [cleanRun()]);
    await notifiedYear(env);
    // The one-shot backfill has not run yet: the daily run does it, then the notices.
    await env.t.db.delete(appSettings).where(eq(appSettings.key, "w2_furnishings_backfilled"));
    await clearMail(env);
    await tickAt(env, "2027-01-07");
    await threeMore(env, MORE);
    expect(await got(env, a)).toEqual({
      mails: [legalNotice()],
      rows: ["backfill", "portal_notice"],
    });
  });

  it("4 guard: paper_handed: no notice", async () => {
    const a = await online(env, "Ann Online", [cleanRun()]);
    await notifiedYear(env);
    await clearMail(env);
    await giveBy.paper_handed?.(a);
    await tickAt(env, "2027-01-07");
    await threeMore(env, MORE);
    expect(await got(env, a)).toEqual({ mails: [], rows: ["paper_handed"] });
  });

  it("4 guard: portal_notice from the year's own run: no second notice", async () => {
    const a = await online(env, "Ann Online", [cleanRun()]);
    await clearMail(env);
    await tickAt(env, "2027-01-06");
    expect(await notifiedNow(env)).toEqual([2026]);
    expect(await got(env, a)).toEqual(oneNotice());
    await threeMore(env, MORE);
    expect(await got(env, a)).toEqual(oneNotice());
  });
});

describe("5. the paper courtesy email does not stop the legal notice", () => {
  it("5: courtesy email, then the employee agrees and the notice fails: the next daily run sends it, once", async () => {
    const p = await paperWithSession(env, "Pat Switches", [cleanRun()]);
    await clearMail(env);
    await tickAt(env, "2027-01-05T18:00:00Z");
    expect(await notifiedNow(env)).toEqual([2026]);
    expect(await got(env, p)).toEqual({ mails: [COURTESY], rows: [] });

    await mailFails(env, p.userId, "w2_available");
    const res = await consentViaApi(env.t, p.session);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ consented: true });
    expect(await got(env, p)).toEqual({ mails: [COURTESY], rows: [] });
    await mailWorks(env);

    await tickAt(env, "2027-01-07");
    const want = { mails: [COURTESY, legalNotice()], rows: ["portal_notice"] };
    expect(await got(env, p)).toEqual(want);
    await threeMore(env, MORE);
    expect(await got(env, p)).toEqual(want);
  });
});

describe("10. one of two still held", () => {
  it("10: only the ready one is mailed; the other one once its own hold clears", async () => {
    const ready = await online(env, "Cal Ready", [caRun()]);
    const held = await online(env, "Nora Held", [run("2026-05", NC)]);
    await notifiedWhileHeld();
    await clearHold();
    await tickAt(env, "2027-01-07");
    expect(await got(env, ready)).toEqual(oneNotice());
    expect(await got(env, held)).toEqual(NOTHING);
    await enterStateId(env, "NC", "00000004");
    await tickAt(env, "2027-01-08");
    expect(await got(env, held)).toEqual(oneNotice());
    expect(await got(env, ready)).toEqual(oneNotice());
  });
});

describe("11. years before 2026 do not change", () => {
  it.each([
    [2025, "guard: nothing", 0],
    [2026, "control, the same steps: one notice", 1],
  ])("11: %i notified, an unreadable SSN is fixed -> %s", async (year, _, count) => {
    const a = await online(env, "Ann Online", [cleanRun(year)]);
    await setPii(env, a.employeeId, { taxId: UNREADABLE });
    await notifiedYear(env, [year]);
    await clearMail(env);
    await tickAt(env, "2027-01-06");
    expect(await got(env, a, year)).toEqual(NOTHING);
    await readablePii(env, a.employeeId);
    // Inside the online window of either year.
    await tickAt(env, `${year + 1}-01-12`);
    await tickAt(env, `${year + 1}-01-13`);
    expect(await got(env, a, year)).toEqual(count === 0 ? NOTHING : oneNotice(year));
  });
});

describe("12. a notified year with a state-number release", () => {
  /** 2026 notified, and California released for somebody else's W-2. */
  async function releasedYear(): Promise<void> {
    await noLogin(env, "Cal Released", [caRun()]);
    await notifiedYear(env);
  }

  it("12 guard: a paper employee with only admin_print gets no mail", async () => {
    const p = await paper(env, "Pat Printed", [cleanRun()]);
    await releasedYear();
    const res = await pdf(env, packet(p.employeeId));
    expect(res.statusCode).toBe(200);
    await clearMail(env);
    await release(env);
    await tickAt(env, "2027-01-07");
    await threeMore(env, MORE);
    expect(await got(env, p)).toEqual({ mails: [], rows: ["admin_print"] });
  });

  it("12 guard: a paper employee with no row still gets the courtesy email, once", async () => {
    const p = await paper(env, "Pat Paper", [cleanRun()]);
    await releasedYear();
    await clearMail(env);
    await release(env);
    await tickAt(env, "2027-01-07");
    await threeMore(env, MORE);
    expect(await got(env, p)).toEqual({ mails: [COURTESY], rows: [] });
  });

  it("12: an electronic employee with only admin_print gets one legal notice there too", async () => {
    const a = await online(env, "Ann Printed", [cleanRun()]);
    await releasedYear();
    const res = await pdf(env, packet(a.employeeId));
    expect(res.statusCode).toBe(200);
    await clearMail(env);
    await release(env);
    await tickAt(env, "2027-01-07");
    await threeMore(env, MORE);
    expect(await got(env, a)).toEqual({
      mails: [legalNotice()],
      rows: ["admin_print", "portal_notice"],
    });
  });
});

describe("13. one recipient fails", () => {
  it("13: that one is rolled back (no row, no mail), the other is mailed, and the next run retries", async () => {
    const bad = await online(env, "Fay Fails", [caRun()]);
    const good = await online(env, "Gus Good", [caRun("2026-04")]);
    await notifiedWhileHeld();
    await clearHold();
    await mailFails(env, bad.userId, "w2_available");
    const lines = await tickAt(env, "2027-01-07");
    expect(await got(env, bad)).toEqual(NOTHING);
    expect(await got(env, good)).toEqual(oneNotice());
    expect(lines.filter((l) => l.includes("one 2026 recipient failed"))).toHaveLength(1);
    expect(lines.join("\n")).not.toMatch(/Fay|Gus|@/);

    await mailWorks(env);
    await tickAt(env, "2027-01-08");
    await tickAt(env, "2027-01-09");
    expect(await got(env, bad)).toEqual(oneNotice());
    expect(await got(env, good)).toEqual(oneNotice());
  });
});
