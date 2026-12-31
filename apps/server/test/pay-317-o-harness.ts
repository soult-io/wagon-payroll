/**
 * PAY-317 M2 (the owner records that they gave an employee their own copies of
 * the filed W-2, and can take that back) — helpers of the independent test
 * author. Fail-first: written against ba752e56, before the change. Test-only;
 * the implementer may not edit this file. Synthetic data only.
 *
 * Amounts, days and sources: pay-317-harness.ts. F = 5,123.47 as filed on
 * January 12, 2027, T = 6,123.47 since the 14th; copies are recorded on the
 * 15th.
 *
 * Published method: 2026 General Instructions for Forms W-2 and W-3,
 * https://www.irs.gov/pub/irs-pdf/iw2w3.pdf (p. 7: a mailed copy counts from
 * the day of mailing; p. 28: a copy that corrects one given before the filing
 * says CORRECTED), and 26 CFR 31.6051-1.
 *
 * "guard:" in a title = also true before the change.
 */

import { expect } from "vitest";
import { registerAppTz } from "../src/payroll/run-dates.js";
import { clearMail } from "./pay-295-harness.js";
import { bounce, insertGiven } from "./pay-317-i-harness.js";
import {
  addRuns,
  damageFiledRow,
  download,
  electronic,
  fileEinNotRecorded,
  fileIt,
  give,
  goTo,
  JUNE,
  loseFiledRows,
  MARCH,
  type Person,
  theList,
  voidPay,
} from "./pay-316-harness.js";
import {
  ann,
  annDiffers,
  approved,
  type Env317,
  type Event,
  events,
  filedThen,
  NAME_NEW,
  nothing,
  request,
  type Res,
  said,
  SSN_NEW,
  typeSsn,
} from "./pay-317-harness.js";
import { setPii, UNREADABLE } from "./pay-222-harness.js";
import { recompute } from "./pay-236-harness.js";

export const COPIES = "own_copies_as_filed";
export const WRITTEN = "corrected_written";
/** What is asked: always, and when an older copy differs. */
export const PLAIN = [COPIES];
export const MARKED = [COPIES, WRITTEN];

export const OWN_GIVEN = "w2_furnishing.own_copy_given";
export const TAKEN_BACK = "w2_furnishing.own_copy_taken_back";
/** The day most copies are handed over; the clock is at noon of it. */
export const DAY = "2027-01-15";
/** From here on for somebody who works there. */
export const DECEMBER = "2026-12-01";

// ------------------------------------------------------------------ the routes

type Id = { employeeId: number | string };
export const ownUrl = (p: Id, year: number | string = 2026) =>
  `/api/admin/annual-forms/w2/${p.employeeId}/own-copy-given?year=${year}`;
export const backUrl = (p: Id, year: number | string = 2026) =>
  `/api/admin/annual-forms/w2/${p.employeeId}/own-copy-given/take-back?year=${year}`;

interface Opts {
  headers?: Record<string, string>;
  year?: number;
  ip?: string;
}
export const ownBody = (body: Record<string, unknown> = {}) => ({
  handedOn: DAY,
  confirmed: PLAIN,
  textVersion: 1,
  ...body,
});
export const recordOwn = (
  env: Env317,
  p: Id,
  body: Record<string, unknown> = {},
  o: Opts = {},
): Promise<Res> => request(env, "POST", ownUrl(p, o.year), { ...o, body: ownBody(body) });
export const takeBack = (env: Env317, p: Id, id: unknown, o: Opts = {}): Promise<Res> =>
  request(env, "POST", backUrl(p, o.year), { ...o, body: { id } });

/** Recorded; with `ask` = MARKED the row says CORRECTED. Returns its id. */
export async function own(
  env: Env317,
  p: Person,
  on = DAY,
  ask: readonly string[] = PLAIN,
): Promise<number> {
  const res = await recordOwn(env, p, { handedOn: on, confirmed: ask });
  expect(said(res), "own copy").toEqual([
    200,
    { id: expect.any(Number), corrected: ask.includes(WRITTEN) },
  ]);
  return (res.json() as { id: number }).id;
}
export async function tookBack(env: Env317, p: Person, id: number): Promise<void> {
  expect(said(await takeBack(env, p, id)), "take back").toEqual([200, { takenBack: true }]);
}

// ------------------------------------------------------------------ what is stored

export interface OwnRow {
  id: number;
  employee_id: number;
  tax_year: number;
  filed_revision: number | null;
  handed_on: string | null;
  corrected: boolean | null;
  takes_back: number | null;
  actor_id: string;
}
export async function ownRows(env: Env317, p?: Person): Promise<OwnRow[]> {
  const { rows } = await env.t.pglite.query<OwnRow>(
    `SELECT id, employee_id, tax_year, filed_revision, handed_on::text AS handed_on, corrected,
            takes_back, actor_id
       FROM w2_own_copies_given WHERE $1::int IS NULL OR employee_id = $1 ORDER BY id`,
    [p?.employeeId ?? null],
  );
  return rows;
}
/** The row of an own copy. */
export const givenRow = (env: Env317, p: Person, id: number, o: Partial<OwnRow> = {}): OwnRow => ({
  id,
  employee_id: p.employeeId,
  tax_year: 2026,
  filed_revision: 1,
  handed_on: DAY,
  corrected: false,
  takes_back: null,
  actor_id: env.admins.a,
  ...o,
});
/** An own copy put on record directly; its id. */
export async function insertOwn(
  env: Env317,
  p: Person,
  o: { on?: string; corrected?: boolean; revision?: number | null } = {},
): Promise<number> {
  const { rows } = await env.t.pglite.query<{ id: number }>(
    `INSERT INTO w2_own_copies_given
       (employee_id, tax_year, filed_revision, handed_on, corrected, actor_id)
     VALUES ($1, 2026, $2, $3, $4, $5) RETURNING id`,
    [
      p.employeeId,
      o.revision === undefined ? 1 : o.revision,
      o.on ?? DAY,
      o.corrected ?? false,
      env.admins.a,
    ],
  );
  return Number(rows[0]?.id);
}

const TABLES = ["w2_own_copies_given", "w2_filed_figures", "tax_filings"];
async function textOf(env: Env317, tables: readonly string[]): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {};
  for (const t of tables) {
    const { rows } = await env.t.pglite.query<{ j: string }>(
      `SELECT to_jsonb(x)::text AS j FROM ${t} x ORDER BY id`,
    );
    out[t] = rows.map((r) => r.j);
  }
  return out;
}
/** No email, copy given, frozen or filed figures, own copy or audit event is added or changed. */
export async function unchanged<T>(env: Env317, fn: () => Promise<T>): Promise<T> {
  const before = await textOf(env, TABLES);
  const out = await nothing(env, fn);
  expect(await textOf(env, TABLES), "nothing is written").toEqual(before);
  return out;
}
/** This status and error code, and nothing is written. */
export async function refusesOwn(
  env: Env317,
  act: () => Promise<Res>,
  status: number,
  error: string,
): Promise<void> {
  const [code, body] = said(await unchanged(env, act));
  expect([code, body]).toEqual([
    status,
    error === "invalid_body" ? expect.objectContaining({ error }) : { error },
  ]);
}
export const ownEvents = (env: Env317, p?: Person): Promise<Event[]> => events(env, OWN_GIVEN, p);
export const backEvents = (env: Env317, p?: Person): Promise<Event[]> => events(env, TAKEN_BACK, p);

// ------------------------------------------------------------------ the lists

export interface OwnEntry {
  employeeId: number;
  legalName: string;
  ask: string[];
  earliest: string;
  support?: string;
  /** The owner is told to compare with the W-2 they had. */
  markHint?: true;
}
export interface OwnGivenEntry {
  id: number;
  employeeId: number;
  legalName: string;
  on: string;
  corrected: boolean;
  now: string;
  recordChanged: boolean;
  support?: string;
  canRecordAgain: boolean;
}
export async function ownLists(
  env: Env317,
  year = 2026,
): Promise<{ ownCopy: OwnEntry[]; ownCopyGiven: OwnGivenEntry[] }> {
  const { ownCopy, ownCopyGiven } = (await theList(env, year)) as unknown as {
    ownCopy: OwnEntry[];
    ownCopyGiven: OwnGivenEntry[];
  };
  expect(Array.isArray(ownCopy), "the list has ownCopy").toBe(true);
  expect(Array.isArray(ownCopyGiven), "the list has ownCopyGiven").toBe(true);
  return { ownCopy, ownCopyGiven };
}
/** Their entry among those who may be recorded; undefined without one. */
export const may = async (env: Env317, p: Person): Promise<OwnEntry | undefined> =>
  (await ownLists(env)).ownCopy.find((e) => e.employeeId === p.employeeId);
/** Their entry among those recorded. */
export const kept = async (env: Env317, p: Person): Promise<OwnGivenEntry | undefined> =>
  (await ownLists(env)).ownCopyGiven.find((e) => e.employeeId === p.employeeId);

export const mayEntry = (p: Person, o: Partial<OwnEntry> = {}): OwnEntry => ({
  employeeId: p.employeeId,
  legalName: p.name,
  ask: PLAIN,
  earliest: DECEMBER,
  ...o,
});
export const keptEntry = (
  p: Person,
  id: number,
  o: Partial<OwnGivenEntry> = {},
): OwnGivenEntry => ({
  id,
  employeeId: p.employeeId,
  legalName: p.name,
  on: DAY,
  corrected: false,
  now: "differs",
  recordChanged: false,
  canRecordAgain: true,
  ...o,
});

/** Every other list about people who may need a W-2; who is on it, by id. */
export async function named(env: Env317): Promise<Record<string, number[]>> {
  const body = (await theList(env)) as unknown as Record<string, { employeeId: number }[]>;
  const of = (key: string) => (body[key] ?? []).map((e) => e.employeeId);
  return {
    notSent: of("notSent"),
    asFiled: of("asFiled"),
    givenDiffers: of("givenDiffers"),
    undeliveredNotices: of("undeliveredNotices"),
  };
}
export const NOBODY = { notSent: [], asFiled: [], givenDiffers: [], undeliveredNotices: [] };

// ------------------------------------------------------------------ the company's time zone

/** The company is in `timeZone` while `fn` runs. */
export async function companyIn(
  env: Env317,
  timeZone: string,
  fn: () => Promise<void>,
): Promise<void> {
  const { config } = env.t;
  const was = config.appTz;
  const set = (tz: string) => {
    config.appTz = tz;
    env.deps.config.appTz = tz;
    registerAppTz(tz);
  };
  set(timeZone);
  try {
    await fn();
  } finally {
    set(was);
  }
}

// ------------------------------------------------------------------ situations

/** Downloaded with 5,123.47 on the 8th; filed with 6,123.47; 8,123.47 needs `later`. */
export async function olderDownload(env: Env317, later: Parameters<typeof addRuns>[2]) {
  const p = await ann(env);
  await give(env, p, "employee_download");
  await goTo(env, 10);
  await addRuns(env, p, [JUNE]);
  await filedThen(env, p, later);
  return p;
}
/** She downloads her W-2 of `day`. */
export async function downloadsOn(env: Env317, p: Person, day: number): Promise<void> {
  await goTo(env, day);
  expect((await download(env, p)).statusCode).toBe(200);
}
/** F was posted on the 8th, and its notice came back; filed; `later` since the 14th. */
export async function bouncedAnn(env: Env317, later = [JUNE]): Promise<Person> {
  const p = await ann(env);
  await give(env, p, "portal_notice");
  await bounce(env, p);
  await fileIt(env);
  await goTo(env, 14);
  if (later.length > 0) await addRuns(env, p, later);
  await goTo(env, 15);
  return p;
}
/** All her pay is voided and the worksheet stored again, with Bob alone. */
export async function leftOutOf(env: Env317, p: Person, id: number): Promise<void> {
  await voidPay(env, p);
  await recompute(env as never, id);
}

export interface Way {
  name: string;
  make: (env: Env317) => Promise<Person>;
  now: string;
  /** Support has to say which W-2 is right. */
  support?: string;
  /** She is on electronic delivery and has a W-2 that is ready, or none: named in the note. */
  note: boolean;
}
/** Everybody on electronic delivery who was given no W-2, by the state of the filing and of their W-2. */
export const WAYS: Way[] = [
  { name: "the W-2 differs", now: "differs", note: true, make: (env) => annDiffers(env) },
  {
    name: "not in the filing",
    now: "differs",
    note: true,
    make: async (env) => {
      const p = await ann(env, []);
      await electronic(env, "Bob Matches");
      await filedThen(env, p, [MARCH]);
      return p;
    },
  },
  {
    name: "the EIN as filed is not recorded",
    now: "differs",
    note: true,
    make: async (env) => {
      const p = await ann(env);
      await filedThen(env, p, [], fileEinNotRecorded);
      return p;
    },
  },
  {
    name: "her figures as filed don't fit their hash",
    now: "differs",
    note: true,
    make: async (env) => {
      const p = await annDiffers(env);
      await damageFiledRow(env, p);
      return p;
    },
  },
  {
    name: "the filing has no figures of employees",
    now: "differs",
    note: true,
    make: async (env) => {
      const p = await annDiffers(env);
      await loseFiledRows(env);
      return p;
    },
  },
  {
    name: "the name as filed is not recorded",
    now: "differs",
    note: true,
    make: async (env) => {
      const p = await ann(env);
      await filedThen(env, p, [JUNE], async (e) => {
        await goTo(e, 10);
        await approved(e, p, "legal_name", NAME_NEW);
        return fileIt(e, 8);
      });
      return { ...p, name: NAME_NEW };
    },
  },
  {
    name: "the SSN as filed is not recorded",
    now: "differs",
    note: true,
    make: async (env) => {
      const p = await ann(env);
      await filedThen(env, p, [JUNE], async (e) => {
        await goTo(e, 10);
        await typeSsn(e, p, SSN_NEW);
        return fileIt(e, 8);
      });
      return p;
    },
  },
  {
    name: "there was no SSN",
    now: "differs",
    note: true,
    make: async (env) => {
      const p = await ann(env);
      await env.t.pglite.query("UPDATE employees SET tax_id = NULL WHERE id = $1", [p.employeeId]);
      await filedThen(env, p);
      return p;
    },
  },
  {
    name: "her W-2 is on hold",
    now: "on_hold",
    note: false,
    make: async (env) => {
      const p = await annDiffers(env);
      await setPii(env, p.employeeId, { taxId: UNREADABLE });
      return p;
    },
  },
  {
    name: "all her pay was voided",
    now: "no_w2_now",
    note: true,
    make: async (env) => {
      const p = await annDiffers(env);
      await voidPay(env, p);
      return p;
    },
  },
  {
    name: "only in the first record of the filing",
    now: "differs",
    note: true,
    support: "w2_revisions_differ",
    make: async (env) => {
      const p = await ann(env);
      await electronic(env, "Bob Matches");
      const id = await fileIt(env);
      await goTo(env, 14);
      await leftOutOf(env, p, id);
      await addRuns(env, p, [MARCH]);
      await goTo(env, 15);
      await clearMail(env);
      return p;
    },
  },
  {
    name: "she downloaded another W-2 after the filing",
    now: "differs",
    note: true,
    support: "w2_changed_after_filing",
    make: async (env) => {
      const p = await annDiffers(env);
      const runs = [MARCH, JUNE];
      await insertGiven(env, p, { runs, method: "employee_download", on: "2027-01-14" });
      return p;
    },
  },
];
