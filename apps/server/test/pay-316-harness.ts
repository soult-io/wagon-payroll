/**
 * PAY-316 PR 1 (a filed year's electronic W-2 that is not sent) —
 * payroll-calc-auditor test helpers. Fail-first: written against origin/main
 * fc4c1ef1 (v1.43.2), before the change. Test-only; the implementer may not
 * edit this file. Synthetic data only (EIN prefix 00, SSN area 900).
 *
 * Published method: 2026 General Instructions for Forms W-2 and W-3,
 * https://www.irs.gov/pub/irs-pdf/iw2w3.pdf (a W-2 left out of the filing is
 * filed as an original Form W-2; a wrong one is corrected with Form W-2c), and
 * 26 CFR 31.6051-1(j). The W-2 for 2026 is due February 1, 2027.
 *
 * Contract: pay-316-pr1-contract.md, rules A to H.
 *
 * Amounts, by hand. MARCH: gross 5,123.47, no state tax (Texas). JUNE adds
 * 1,000.00, so box 1 is 5,123.47 as filed and 6,123.47 after a late JUNE.
 *
 * The days: sign-ups on January 6, 2027, copies given on the 8th, another EIN
 * on the 9th, filed on the 12th, the change on the 14th, daily runs on the
 * 21st and 22nd.
 */

import { expect } from "vitest";
import { type Env222, run, TX } from "./pay-222-harness.js";
import {
  caRun,
  online,
  packet,
  pdf,
  type Person as Person222,
  release,
  removeNumber,
  typeNumber,
} from "./pay-222-p2-pr2-harness.js";
import { pageStrings } from "./pay-223-harness.js";
import { EIN_B, givePaper } from "./pay-299-harness.js";
import { file, filedEin, savedByOldImage, setClock, typo } from "./pay-299b-harness.js";
import {
  clearMail,
  got,
  mailFails,
  mailWorks,
  notifiedYear,
  paperWithSession,
  reset295,
  tickAt,
} from "./pay-295-harness.js";
import { boot304e, reset304e } from "./pay-304e-harness.js";
import { insertRuns, list } from "./w2-state-harness.js";
import type { FxRun } from "./w2-state-oracle.js";

export type Reason = "not_in_filing" | "ein_not_recorded" | "differs";
export interface Named {
  employeeId: number;
  legalName: string;
  reason: Reason;
  noW2Now: boolean;
}
export interface Person extends Person222 {
  name: string;
}

export const MARCH = run("2026-03", TX, 0);
export const JUNE = run("2026-06", TX, 0, { grossCents: 100_000 });
export const AS_FILED = "5123.47";
export const TODAY = "6123.47";

// ------------------------------------------------------------------ boot, clock

export const boot316 = (logs: string[] = []): Promise<Env222> => boot304e(logs);
export const iso = (d: number) => `2027-01-${String(d).padStart(2, "0")}`;
/** Noon in Madrid; every session stays active. */
export const goTo = (env: Env222, date: number | string) =>
  setClock(env, `${typeof date === "number" ? iso(date) : date}T11:00:00Z`);
export async function reset316(env: Env222): Promise<void> {
  await reset295(env);
  await reset304e(env);
  await goTo(env, 6);
}

/** One daily run; no part of it may fail. Returns the console lines. */
export async function dailyRun(env: Env222, date: number | string): Promise<string[]> {
  await goTo(env, date);
  const lines = await tickAt(env, typeof date === "number" ? iso(date) : date);
  // The fixed line about a damaged copy is no failure of the run.
  const failures = lines.filter((l) => !l.includes("failed the integrity check"));
  expect(failures.filter((l) => /fail(ed|ure)?\b(?!"?:\s*0)/i.test(l))).toEqual([]);
  await goTo(env, date);
  return lines;
}
/** The daily runs of January 21 and 22. */
export async function twoRuns(env: Env222): Promise<string[]> {
  return [...(await dailyRun(env, 21)), ...(await dailyRun(env, 22))];
}

// ------------------------------------------------------------------ people and runs

/** Agreed to get the W-2 online. */
export async function electronic(
  env: Env222,
  name: string,
  runs: readonly FxRun[] = [MARCH],
): Promise<Person> {
  return { ...(await online(env, name, runs)), name };
}
/** Gets the W-2 on paper; has a session, so can still agree. */
export async function onPaper(
  env: Env222,
  name: string,
  runs: readonly FxRun[] = [MARCH],
): Promise<Person> {
  return { ...(await paperWithSession(env, name, runs)), name };
}
export async function addRuns(env: Env222, p: Person, runs: readonly FxRun[]): Promise<void> {
  await insertRuns(env, p.employeeId, runs);
}
/** Void the issued runs of `p` paid on the pay date of `r`; all of them without `r`. */
export async function voidPay(env: Env222, p: Person, r?: FxRun): Promise<void> {
  const res = await env.t.pglite.query(
    `UPDATE payroll_runs SET status = 'void', voided_at = now(), void_reason = 'synthetic'
      WHERE employee_id = $1 AND status = 'issued' AND pay_date = coalesce($2::date, pay_date)
      RETURNING id`,
    [p.employeeId, r?.payDate ?? null],
  );
  expect(res.rows.length, "a run was voided").toBeGreaterThan(0);
}

// ------------------------------------------------------------------ the filing

/** Marked filed on the 12th, with this filing date. Returns the filing's id. */
export async function fileIt(env: Env222, filedOn = 12, year = 2026): Promise<number> {
  await goTo(env, 12);
  return file(env, iso(filedOn), year);
}
/** An older release changes the EIN after the filing date: nobody knows which one was filed. */
export async function fileEinNotRecorded(env: Env222): Promise<number> {
  await goTo(env, 9);
  await savedByOldImage(env, EIN_B);
  const id = await fileIt(env, 8);
  expect(new Set((await filedEin(env, id)).map((r) => r.status))).toEqual(
    new Set(["not_recorded"]),
  );
  return id;
}
/** The stored figures as filed no longer match their hash. Test only. */
export async function damageFiledRow(env: Env222, p: Person): Promise<void> {
  await env.t.pglite.exec(`
    ALTER TABLE w2_filed_figures DISABLE TRIGGER USER;
    UPDATE w2_filed_figures SET figures = jsonb_set(figures, '{box1Cents}', '1')
      WHERE employee_id = ${p.employeeId};
    ALTER TABLE w2_filed_figures ENABLE TRIGGER USER;`);
}
/** As filed by a release before PAY-236: no figures of the employees. */
export const loseFiledRows = (env: Env222) =>
  env.t.pglite.exec("TRUNCATE w2_filed_figures RESTART IDENTITY");

// ------------------------------------------------------------------ the routes

export interface ListBody {
  w2s: (Record<string, unknown> & { employeeId: number; legalName: string })[];
  notSent?: Named[];
  recomputeSafe?: boolean;
  yearIssues: unknown[];
}
export async function theList(env: Env222, year = 2026): Promise<ListBody> {
  const l = await list(env, year);
  expect(l.status, l.body.slice(0, 200)).toBe(200);
  return l.json as unknown as ListBody;
}
const byId = (a: Named, b: Named) => a.employeeId - b.employeeId;
export const named = (p: Person, reason: Reason, noW2Now = false): Named => ({
  employeeId: p.employeeId,
  legalName: p.name,
  reason,
  noW2Now,
});
/** `notSent` by employee id; "missing" while the response has none. */
export async function notSent(env: Env222, year = 2026): Promise<Named[] | "missing"> {
  const body = await theList(env, year);
  return body.notSent === undefined ? "missing" : [...body.notSent].sort(byId);
}
/** filedMismatch of the row; "absent" without the key, "no row" without a W-2. */
export async function mismatch(env: Env222, p: Person, year = 2026): Promise<unknown> {
  const row = (await theList(env, year)).w2s.find((r) => r.employeeId === p.employeeId);
  if (row === undefined) return "no row";
  return "filedMismatch" in row ? row.filedMismatch : "absent";
}

export const print = (env: Env222, p: Person, year = 2026) => pdf(env, packet(p.employeeId, year));
export const mark = (env: Env222, p: Person, year = 2026) =>
  env.t.app.inject({
    method: "POST",
    url: `/api/admin/annual-forms/w2/${p.employeeId}/furnished-on-paper?year=${year}`,
    headers: env.admin,
  });
export const download = (env: Env222, p: Person, year = 2026) =>
  pdf(env, `/api/my/w2/${year}/pdf`, p.session);
type Answer = Awaited<ReturnType<typeof pdf>>;
/** [status, error code]; "PDF" for a 200. */
export const answer = (res: Answer): [number, unknown] => [
  res.statusCode,
  res.statusCode === 200 ? "PDF" : (res.json() as { error?: unknown }).error,
];
/** Which of the two box 1 amounts a PDF shows. */
export async function amounts(res: Answer): Promise<string[]> {
  expect(res.statusCode, "a PDF").toBe(200);
  const shown = new Set((await pageStrings(res.rawPayload)).flat());
  return [AS_FILED, TODAY].filter((a) => shown.has(a));
}
/** The employee's own list, one year. */
export async function mine(env: Env222, p: Person, year = 2026) {
  const res = await env.t.app.inject({ method: "GET", url: "/api/my/w2", headers: p.session });
  expect(res.statusCode, res.body).toBe(200);
  const { w2s } = res.json() as { w2s: Record<string, unknown>[] };
  const w = w2s.find((x) => x.year === year);
  return w && { ready: w.ready, downloadable: w.downloadable, formCount: w.formCount };
}
export async function withdraw(env: Env222, p: Person): Promise<void> {
  const res = await env.t.app.inject({
    method: "DELETE",
    url: "/api/my/w2/consent",
    headers: p.session,
  });
  expect(res.statusCode, res.body).toBe(200);
}

export type Give = "admin_print" | "employee_download" | "paper_handed" | "portal_notice";
/** Give `p` the W-2 of now through the app; the posting is the daily run of the day. */
export async function give(env: Env222, p: Person, how: Give, day = 8): Promise<void> {
  await goTo(env, day);
  if (how === "admin_print") expect((await print(env, p)).statusCode).toBe(200);
  else if (how === "employee_download") expect((await download(env, p)).statusCode).toBe(200);
  else if (how === "paper_handed") await givePaper(env, p.employeeId);
  else await dailyRun(env, day);
  expect((await got(env, p)).rows).toEqual([how]);
}

/**
 * Ann's print with California's number is her W-2, the filing has the number
 * blank, and the print's stored figures no longer match their hash: on hold.
 */
export async function damagedPrintInForce(env: Env222): Promise<Person> {
  const ann = await electronic(env, "Ann Online", [caRun()]);
  await typeNumber(env);
  await give(env, ann, "admin_print");
  await removeNumber(env);
  await mailFails(env, ann.userId, "w2_available");
  await release(env);
  await mailWorks(env);
  await fileIt(env);
  await env.t.pglite.exec(`
    ALTER TABLE w2_furnished_figures DISABLE TRIGGER USER;
    UPDATE w2_furnished_figures SET figures = jsonb_set(figures, '{box1Cents}', '1');
    ALTER TABLE w2_furnished_figures ENABLE TRIGGER USER;`);
  await goTo(env, 15);
  await clearMail(env);
  return ann;
}

// ------------------------------------------------------------------ rule A: each reason

export interface World {
  ann: Person;
  /** Electronic, in the filing, nothing changed for him. */
  bob: Person;
}
export interface Case {
  name: string;
  reason: Reason;
  noW2Now?: true;
  /** What Bob is; null: his W-2 matches. */
  bob: Reason | null;
  /** The copies Ann has. */
  rows: string[];
  make(env: Env222, w: World): Promise<unknown>;
  /** Ann has no W-2 yet when the year is filed. */
  annLater?: true;
}
export const CASES: Case[] = [
  {
    name: "not in the filing",
    reason: "not_in_filing",
    bob: null,
    rows: [],
    annLater: true,
    make: async (env, { ann }) => {
      await fileIt(env);
      await goTo(env, 14);
      await addRuns(env, ann, [MARCH]);
    },
  },
  {
    name: "the EIN as filed is not recorded",
    reason: "ein_not_recorded",
    bob: "ein_not_recorded",
    rows: [],
    make: (env) => fileEinNotRecorded(env),
  },
  {
    name: "not in the filing, and the EIN is not recorded",
    reason: "not_in_filing",
    bob: "ein_not_recorded",
    rows: [],
    annLater: true,
    make: async (env, { ann }) => {
      await fileEinNotRecorded(env);
      await goTo(env, 14);
      await addRuns(env, ann, [MARCH]);
    },
  },
  {
    name: "another amount",
    reason: "differs",
    bob: null,
    rows: [],
    make: async (env, { ann }) => {
      await fileIt(env);
      await goTo(env, 14);
      await addRuns(env, ann, [JUNE]);
    },
  },
  {
    name: "another amount, and the EIN is not recorded",
    reason: "ein_not_recorded",
    bob: "ein_not_recorded",
    rows: [],
    make: async (env, { ann }) => {
      await fileEinNotRecorded(env);
      await goTo(env, 14);
      await addRuns(env, ann, [JUNE]);
    },
  },
  {
    name: "a print in force with a newer EIN than the filing",
    reason: "differs",
    bob: null,
    rows: ["admin_print"],
    make: async (env, { ann }) => {
      await goTo(env, 9);
      await typo(env, EIN_B);
      await give(env, ann, "admin_print", 9);
      await fileIt(env, 8);
    },
  },
  {
    name: "her row in the filing fails its hash",
    reason: "differs",
    bob: null,
    rows: [],
    make: async (env, { ann }) => {
      await fileIt(env);
      await damageFiledRow(env, ann);
    },
  },
  {
    name: "her row in the filing fails its hash, and the EIN is not recorded",
    reason: "ein_not_recorded",
    bob: "ein_not_recorded",
    rows: [],
    make: async (env, { ann }) => {
      await fileEinNotRecorded(env);
      await damageFiledRow(env, ann);
    },
  },
  {
    name: "no figures as filed at all",
    reason: "differs",
    bob: "differs",
    rows: [],
    make: async (env) => {
      await fileIt(env);
      await loseFiledRows(env);
    },
  },
  {
    name: "all her runs voided after the filing",
    reason: "differs",
    noW2Now: true,
    bob: null,
    rows: [],
    make: async (env, { ann }) => {
      await fileIt(env);
      await goTo(env, 14);
      await voidPay(env, ann);
    },
  },
  {
    name: "all her runs voided after the filing, and the EIN is not recorded",
    reason: "ein_not_recorded",
    noW2Now: true,
    bob: "ein_not_recorded",
    rows: [],
    make: async (env, { ann }) => {
      await fileEinNotRecorded(env);
      await goTo(env, 14);
      await voidPay(env, ann);
    },
  },
];

/** Ann as the case says and Bob; the 15th; no mail yet. `notified`: the year's notices went out. */
export async function build(env: Env222, c: Case, notified = false): Promise<World> {
  const ann = await electronic(env, "Ann Online", c.annLater ? [] : [MARCH]);
  const bob = await electronic(env, "Bob Matches");
  if (notified) await notifiedYear(env);
  await c.make(env, { ann, bob });
  await goTo(env, 15);
  await clearMail(env);
  return { ann, bob };
}
/** Everyone the case names, by employee id. */
export const wanted = (c: Case, { ann, bob }: World): Named[] =>
  [named(ann, c.reason, c.noW2Now === true), ...(c.bob === null ? [] : [named(bob, c.bob)])].sort(
    byId,
  );
