/**
 * PAY-295 item 7c — in a filed year the year run sends only a W-2 that
 * matches the filing, and it judges the W-2 that will be posted: the copy in
 * force when there is one, by its frozen figures. Federal SME ruling
 * 2026-12-30: box c is left out, and a state number only where the filing has
 * none; another EIN, an EIN that was not recorded or another number for a
 * state: nothing is sent, and that must not keep the year from being marked
 * notified. A copy in force that fails its hash is a hold (PAY-222), so it
 * does keep the year open. An earlier copy that is not in force and fails its
 * hash does not stop the W-2 of now. payroll-calc-auditor, written
 * after the code (6cbbec4e); each test was seen red with its rule broken.
 * The implementer may not edit this file. Synthetic data only.
 *
 * Published method: 2026 General Instructions for Forms W-2 and W-3,
 * https://www.irs.gov/instructions/iw2w3 — an error on a W-2 already sent to
 * SSA is corrected with Form W-2c, so no other version may go out from here.
 *
 * States are reached through the app's own routes, except where a name says
 * "by hand". The EIN changes AFTER the filing date but before the owner marks
 * the year as filed: the filing has the old EIN and a print shows the new one.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { cleanRun, type Env222, visible } from "./pay-222-harness.js";
import { notifiedNow } from "./pay-222-p2-pr1-harness.js";
import {
  caRun,
  ciphertext,
  held,
  mails,
  online as signUp,
  packet,
  pdf,
  type Person,
  postRelease,
  RELEASED_CA,
  release,
  removeNumber,
  typeNumber,
} from "./pay-222-p2-pr2-harness.js";
import { expHash } from "./pay-223-harness.js";
import { companyEin, copies, EIN_A, EIN_B, einHash } from "./pay-299-harness.js";
import { file, filedEin, savedByOldImage, saveEin, setClock, typo } from "./pay-299b-harness.js";
import {
  clearMail,
  got,
  mailFails,
  mailWorks,
  notifiedYear,
  oneNotice,
  reset295,
  tickAt,
} from "./pay-295-harness.js";
import { answer } from "./pay-304c-harness.js";
import { boot304e, reset304e } from "./pay-304e-harness.js";
import { savePage } from "./pay-304g-harness.js";
import { setEin } from "./w2-state-harness.js";
import type { FxRun } from "./w2-state-oracle.js";

let env: Env222;
beforeAll(async () => {
  env = await boot304e();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => {
  await reset295(env);
  await reset304e(env);
  await day(6);
});

const iso = (d: number) => `2027-01-${String(d).padStart(2, "0")}`;
const day = (d: number) => setClock(env, `${iso(d)}T11:00:00Z`);
/** The daily runs of January 21 to 24. */
async function dailyRuns(): Promise<string> {
  const lines: string[] = [];
  for (const d of [21, 22, 23, 24]) {
    await day(d);
    lines.push(...(await tickAt(env, iso(d))));
  }
  return lines.join("\n");
}
const online = async (runs: readonly FxRun[], name = "Ann Online"): Promise<Person> => {
  const p = await signUp(env, name, runs);
  await day(7);
  return p;
};
async function print(p: Person): Promise<void> {
  expect((await pdf(env, packet(p.employeeId))).statusCode).toBe(200);
}
async function download(p: Person): Promise<void> {
  expect((await pdf(env, "/api/my/w2/2026/pdf", p.session)).statusCode).toBe(200);
}

/** The year is notified before the daily runs, or not. Without a release both ways lead here. */
const YEARS = [
  ["a year not yet notified", false],
  ["a notified year", true],
] as const;

/** Nothing was sent or posted beyond `rows`, the W-2 is not on hold, and the year is notified. */
async function nothing(p: Person, rows: string[]): Promise<void> {
  const log = await dailyRuns();
  expect(await got(env, p)).toEqual({ mails: [], rows });
  expect(await notifiedNow(env)).toEqual([2026]);
  expect(log).not.toMatch(/Ann|Online|@|5123|00-0/);
}

describe.each(YEARS)("7c. the EIN, %s", (_y, notified) => {
  it.each([
    ["admin_print", print],
    ["employee_download", download],
  ] as const)(
    "7c: only %s, with a newer EIN than the filing: that copy is in force, so nothing goes out",
    async (method, give) => {
      const p = await online([cleanRun()]);
      if (notified) await notifiedYear(env);
      await day(9);
      await typo(env, EIN_B);
      const b = await companyEin(env);
      await give(p);
      await day(12);
      const id = await file(env, iso(8));
      expect((await filedEin(env, id)).map((r) => [r.status, r.ein])).toEqual([
        ["recorded", "000000001"],
      ]);
      await clearMail(env);
      expect(await copies(env, p.employeeId)).toEqual([
        [method, false, einHash(p.employeeId, [cleanRun()], b)],
      ]);
      expect(await held(env, p.employeeId)).toEqual([false, []]);
      await nothing(p, [method]);
    },
  );

  it("7c: the same EIN on the print and in the filing: one notice", async () => {
    const p = await online([cleanRun()]);
    if (notified) await notifiedYear(env);
    await day(9);
    await typo(env, EIN_B);
    const b = await companyEin(env);
    await print(p);
    await day(12);
    await file(env, iso(9));
    await clearMail(env);
    await dailyRuns();
    expect(await got(env, p)).toEqual({ ...oneNotice(), rows: ["admin_print", "portal_notice"] });
    const hash = einHash(p.employeeId, [cleanRun()], b);
    expect(await copies(env, p.employeeId)).toEqual([
      ["admin_print", false, hash],
      ["portal_notice", false, hash],
    ]);
    expect(await notifiedNow(env)).toEqual([2026]);
  });

  it("7c: a print with an older EIN than the filing is a wrong copy, not one in force: one w2_changed with the EIN as filed", async () => {
    const p = await online([cleanRun()]);
    if (notified) await notifiedYear(env);
    await print(p);
    await day(9);
    await typo(env, EIN_B);
    const b = await companyEin(env);
    await day(12);
    await file(env, iso(9));
    await clearMail(env);
    await dailyRuns();
    expect(await got(env, p)).toEqual({
      mails: ["w2_changed"],
      rows: ["admin_print", "portal_notice"],
    });
    expect((await copies(env, p.employeeId)).at(-1)).toEqual([
      "portal_notice",
      true,
      einHash(p.employeeId, [cleanRun()], b),
    ]);
  });

  it("7c: filed without an EIN, and the print shows the one added later: nothing goes out", async () => {
    await setEin(env, null);
    const p = await online([cleanRun()]);
    if (notified) await notifiedYear(env);
    await day(9);
    await saveEin(env, EIN_A, "not_on_file");
    await print(p);
    await day(12);
    const id = await file(env, iso(8), 2026, answer("none"));
    expect((await filedEin(env, id)).map((r) => r.status)).toEqual(["missing"]);
    await clearMail(env);
    expect(await held(env, p.employeeId)).toEqual([false, []]);
    await nothing(p, ["admin_print"]);
  });

  it.each([
    ["no W-2 on record", false],
    ["a print on record", true],
  ])("7c: nobody recorded which EIN was filed, %s: nothing goes out", async (_n, printed) => {
    const p = await online([cleanRun()]);
    if (notified) await notifiedYear(env);
    if (printed) await print(p);
    await day(9);
    await savedByOldImage(env, EIN_B); // a release before PAY-299: no timeline
    await day(12);
    const id = await file(env, iso(8));
    expect((await filedEin(env, id)).map((r) => r.status)).toEqual(["not_recorded"]);
    await clearMail(env);
    expect(await held(env, p.employeeId)).toEqual([false, []]);
    await nothing(p, printed ? ["admin_print"] : []);
  });
});

describe("7c. a state's account number", () => {
  const RUNS = [caRun()];

  /**
   * The print has the number; it is then removed and California released. The
   * notice that the release sends at once fails, so the daily run has to.
   */
  async function printedThenBlank(notified: boolean): Promise<{ p: Person; ct: string }> {
    const p = await online(RUNS);
    if (notified) await notifiedYear(env);
    await typeNumber(env);
    const ct = await ciphertext(env);
    await print(p);
    await removeNumber(env);
    await mailFails(env, p.userId, "w2_available");
    await release(env);
    await mailWorks(env);
    await day(12);
    return { p, ct };
  }
  const withNumber = (p: Person, ct: string) =>
    expHash(p.employeeId, RUNS, 2026, { CA: { source: "entered", ct } });

  it.each(YEARS)(
    "7c: the print shows it and the filing has it blank, %s: one notice, for the print's version",
    async (_y, notified) => {
      const { p, ct } = await printedThenBlank(notified);
      await file(env, iso(12));
      await clearMail(env);
      expect(await copies(env, p.employeeId)).toEqual([["admin_print", false, withNumber(p, ct)]]);
      await dailyRuns();
      expect(await got(env, p)).toEqual({ ...oneNotice(), rows: ["admin_print", "portal_notice"] });
      expect((await copies(env, p.employeeId)).at(-1)).toEqual([
        "portal_notice",
        false,
        withNumber(p, ct),
      ]);
      expect(await notifiedNow(env)).toEqual([2026]);
    },
  );

  it.each(YEARS)(
    "7c: the print shows another number than the filing, %s: nothing goes out (by hand: the routes keep a filed year's number)",
    async (_y, notified) => {
      const p = await online(RUNS);
      if (notified) await notifiedYear(env);
      await typeNumber(env);
      await print(p);
      await typeNumber(env, "11223344");
      await day(12);
      await file(env, iso(12));
      await clearMail(env);
      // The number goes and California is released, which a filed year refuses.
      await removedAndReleasedByHand();
      expect(await held(env, p.employeeId)).toEqual([false, [RELEASED_CA]]);
      await nothing(p, ["admin_print"]);
    },
  );

  async function removedAndReleasedByHand(): Promise<void> {
    expect((await postRelease(env)).statusCode).toBe(409);
    await env.t.pglite.exec(`
      DELETE FROM company_state_ids;
      INSERT INTO w2_state_id_releases (tax_year, state_code, state_id_digest, reason, actor_id)
      VALUES (2026, 'CA', NULL, 'missing_state_id', 'by-hand');
      INSERT INTO audit_events (actor_id, action, entity, entity_id)
      VALUES ('by-hand', 'w2.state_id_release', 'w2_year', '2026:CA');`);
  }

  it.each(YEARS)(
    "7c: the print in force fails its hash, %s: the W-2 is on hold, so nothing goes out and the year's state stays",
    async (_y, notified) => {
      const { p } = await printedThenBlank(notified);
      await file(env, iso(12));
      await clearMail(env);
      await tamper();
      await dailyRuns();
      expect(await got(env, p)).toEqual({ mails: [], rows: ["admin_print"] });
      expect(await notifiedNow(env)).toEqual(notified ? [2026] : []);
    },
  );
});

/** The frozen figures no longer match their hash. */
async function tamper(): Promise<void> {
  await env.t.pglite.exec(`
    ALTER TABLE w2_furnished_figures DISABLE TRIGGER USER;
    UPDATE w2_furnished_figures SET figures = jsonb_set(figures, '{box1Cents}', '1');
    ALTER TABLE w2_furnished_figures ENABLE TRIGGER USER;`);
}

it.each(YEARS)(
  "7c: an earlier print fails its hash and is not in force, %s: one w2_changed for the W-2 as filed, no w2_available",
  async (_y, notified) => {
    const p = await online([cleanRun()]);
    if (notified) await notifiedYear(env);
    await day(9);
    await typo(env, EIN_B);
    await print(p);
    await day(12);
    await file(env, iso(8));
    await clearMail(env);
    await tamper();
    const once = { mails: ["w2_changed"], rows: ["admin_print", "portal_notice"] };
    await setClock(env, `${iso(20)}T11:00:00Z`);
    await tickAt(env, iso(20));
    expect(await got(env, p)).toEqual(once);
    // The original EIN, as filed: no EIN mark in the hash.
    expect((await copies(env, p.employeeId)).at(-1)).toEqual([
      "portal_notice",
      true,
      einHash(p.employeeId, [cleanRun()], null),
    ]);
    await dailyRuns();
    expect(await got(env, p)).toEqual(once);
    expect(await notifiedNow(env)).toEqual([2026]);
  },
);

describe.each(YEARS)("7c. the company's name and address are left out, %s", (_y, notified) => {
  async function filedAfter(to: "N" | "B", reasons: object): Promise<Person> {
    const p = await online([cleanRun()]);
    if (notified) await notifiedYear(env);
    await print(p);
    await day(9);
    await savePage(env, to, reasons);
    await day(12);
    await file(env, iso(12));
    await clearMail(env);
    await dailyRuns();
    return p;
  }

  it("7c: moved after the print, then filed: one notice", async () => {
    const p = await filedAfter("B", { address: "changed" });
    expect(await got(env, p)).toEqual({ ...oneNotice(), rows: ["admin_print", "portal_notice"] });
    expect(await notifiedNow(env)).toEqual([2026]);
  });

  it("7c: the name on the print was wrong, then filed with the right one: one w2_changed, no w2_available", async () => {
    const p = await filedAfter("N", { name: "wrong" });
    expect(await got(env, p)).toEqual({
      mails: ["w2_changed"],
      rows: ["admin_print", "portal_notice"],
    });
    const [mail] = await mails(env, p.userId, "w2_changed");
    expect(visible(mail?.bodyHtml ?? "")).toContain("available there through October 15, 2027.");
    expect(await notifiedNow(env)).toEqual([2026]);
  });
});
