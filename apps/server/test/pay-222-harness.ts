/**
 * PAY-222 part 1 (warn admins before the W-2 due date while a W-2 is on hold)
 * — payroll-calc-auditor test harness. Fail-first: written against
 * origin/main 952a9c9, before the feature exists. The implementer may not
 * edit this file. Synthetic data only: an SSN from the 900 area and an EIN
 * with prefix 00, which are never issued.
 *
 * Dates (worked out by hand, not from the code under test): a Form W-2 is due
 * to the employee on January 31 of the next year, or the next business day
 * (IRS General Instructions for Forms W-2 and W-3). 2027-01-31 is a Sunday,
 * so tax year 2026 is due Monday 2027-02-01.
 *
 *   today       days left   stage
 *   2027-01-01      31      start
 *   2027-01-17      15      start
 *   2027-01-18      14      14
 *   2027-01-24       8      14
 *   2027-01-25       7      7
 *   2027-01-28       4      7
 *   2027-01-29       3      3
 *   2027-01-30       2      3
 *   2027-01-31       1      1
 *   2027-02-01       0      0
 *   2027-02-02      -1      late-1
 *   2027-02-08      -7      late-1
 *   2027-02-09      -8      late-2
 *   2027-03-03     -30      late-5
 *   2027-03-04     -31      none
 */

import { resolve } from "node:path";
import { asc, eq } from "drizzle-orm";
import {
  appSettings,
  authUser,
  company,
  emailOutbox,
  employees,
  taxConfig,
  w2Furnishings,
} from "@payroll/db";
import type { AppConfig } from "../src/config.js";
import { encryptAddress } from "../src/crypto/address-encryption.js";
import { encryptField } from "../src/crypto/field-encryption.js";
import type { Db } from "../src/db.js";
import { inviteAndOnboard } from "./flow-helpers.js";
import { workspaceRoot } from "./helpers.js";
import { bootEnv, createEmployee, type Env, insertRuns, setEin } from "./w2-state-harness.js";
import { type FxRun, monthly, st } from "./w2-state-oracle.js";

export const ROOT = workspaceRoot(resolve(import.meta.dirname));

// ------------------------------------------------------------------ contract under test

export interface IssueRef {
  code: string;
  state?: string;
}
export interface W2HoldStatus {
  yearReasons: IssueRef[];
  employees: { employeeId: number; legalName: string; issues: IssueRef[] }[];
  owed: number;
  notified: boolean;
}
export interface Deps {
  db: Db;
  config: AppConfig;
}
interface HoldModule {
  w2HoldStage(daysLeft: number): string | null;
  w2TargetDate(year: number): string;
  w2HoldStatus(db: Db, year: number): Promise<W2HoldStatus | null>;
  sendW2HoldWarnings(deps: Deps, opts: { today: string }): Promise<{ sent: number }>;
}

/** Imported inside each test: a missing module fails the test, not the collection. */
export async function hold(): Promise<HoldModule> {
  return (await import("../src/filings/w2-hold-warning.js" as string)) as HoldModule;
}

export interface WebIssues {
  w2IssueText(
    issue: { code: string; severity: string; state?: string; date?: string },
    ctx: { legalName: string; year: number },
  ): string;
  missingTaxConfigText(year: number): string;
  formNotAvailableText(year: number): string;
  w2BlockedText(
    year: number,
    notified: boolean,
    yearOnlyStates?: string,
    opts?: { dueDate: string; today: string; waitAll: boolean },
  ): string;
}

export async function webIssues(): Promise<WebIssues> {
  return (await import(resolve(ROOT, "apps/web/src/lib/w2-issues.ts"))) as WebIssues;
}

/** The sentence the filing page shows for a block issue. */
export async function pageSentence(
  issue: IssueRef,
  legalName: string,
  year = 2026,
): Promise<string> {
  return (await webIssues()).w2IssueText({ ...issue, severity: "block" }, { legalName, year });
}

// ------------------------------------------------------------------ boot and reset

export const EIN = "00-0000001";
export const SSN = "900-00-0017";
export const CA_ID = "77665544";
export const ADDRESS = {
  line1: "4821 Synthetic Lane",
  city: "Testville",
  state: "CA",
  zip: "90999",
  country: "US",
};

export interface Env222 extends Env {
  /** User ids: two active admins and a banned one. */
  admins: { a: string; b: string; banned: string };
  deps: Deps;
}

export async function boot222(now?: string): Promise<Env222> {
  const env = await bootEnv(now === undefined ? {} : { now });
  const first = await env.t.db
    .select({ id: authUser.id })
    .from(authUser)
    .where(eq(authUser.role, "admin"));
  const a = first[0]?.id;
  if (a === undefined || first.length !== 1) throw new Error("expected exactly one admin");
  const b = await inviteAndOnboard(env.t, { email: "pay222-b@example.com", role: "admin" });
  const banned = await inviteAndOnboard(env.t, { email: "pay222-c@example.com", role: "admin" });
  await setBanned(env, banned.userId, true);
  return {
    ...env,
    admins: { a, b: b.userId, banned: banned.userId },
    deps: { db: env.t.db, config: env.t.config },
  };
}

export async function setBanned(env: Env, userId: string, value: boolean): Promise<void> {
  await env.t.db.update(authUser).set({ banned: value }).where(eq(authUser.id, userId));
}

/** Two active admins; no employee, run, furnishing, state ID, mail or notified year; EIN set. */
export async function reset(env: Env222): Promise<void> {
  await env.t.pglite.exec(
    `TRUNCATE tax_filings, tax_deposits, payroll_entries, payroll_runs, w2_furnishings,
              w2_furnished_figures, company_state_ids, email_outbox, notification_settings,
              employees RESTART IDENTITY CASCADE;
     DELETE FROM app_settings WHERE key LIKE 'w2_%';`,
  );
  await setEin(env, EIN);
  await setBanned(env, env.admins.a, false);
  await setBanned(env, env.admins.b, false);
}

// ------------------------------------------------------------------ fixtures

export const CA = st("CA");
export const NC = st("NC");
export const NY = st("NY");
/** No state income tax: no state line, so nothing about a state can hold the W-2. */
export const TX = st("TX", "none");

/** $5,123.47 gross, $611.29 federal, $187.31 state: no amount is a round number. */
export const GROSS = 512_347;
export const FIT = 61_129;
export const SWH = 18_731;

export const run = (
  month: string,
  state: FxRun["state"],
  swh: number | undefined = SWH,
  extra: { locals?: unknown; payDate?: string; grossCents?: number } = {},
): FxRun => monthly(month, state, swh, { grossCents: GROSS, fitCents: FIT, ...extra });

/** A W-2 with a Texas run: nothing can hold it. */
export const cleanRun = (year = 2026): FxRun => run(`${year}-03`, TX, 0);

/** A W-2 employee who is owed a W-2 with nothing on hold. */
export async function cleanEmployee(env: Env, name: string, year = 2026): Promise<number> {
  const id = await createEmployee(env, name);
  await insertRuns(env, id, [cleanRun(year)]);
  return id;
}

/** A W-2 employee with California tax and no California account number: missing_state_id. */
export async function blockedEmployee(env: Env, name: string): Promise<number> {
  const id = await createEmployee(env, name);
  await insertRuns(env, id, [run("2026-03", CA)]);
  return id;
}

/** A stored value with the encryption prefix that does not decrypt. */
export const UNREADABLE = `enc:v1:${"A".repeat(60)}`;

export async function setPii(
  env: Env,
  employeeId: number,
  values: { taxId?: string; address?: string },
): Promise<void> {
  await env.t.db
    .update(employees)
    .set({
      ...(values.taxId === undefined ? {} : { taxId: values.taxId }),
      ...(values.address === undefined ? {} : { address: values.address as never }),
    })
    .where(eq(employees.id, employeeId));
}

export async function readablePii(env: Env, employeeId: number): Promise<void> {
  const key = env.t.config.encryptionKey;
  await setPii(env, employeeId, {
    taxId: encryptField(SSN, key),
    address: encryptAddress({ ...ADDRESS }, key),
  });
}

export async function corruptEin(env: Env): Promise<void> {
  await env.t.db.update(company).set({ ein: UNREADABLE });
}

export const METHODS = [
  "paper_handed",
  "admin_print",
  "portal_notice",
  "employee_download",
  "backfill",
] as const;

/** A furnishing row: the employee has the W-2 of `taxYear`. */
export async function furnish(
  env: Env,
  employeeId: number,
  method: (typeof METHODS)[number] = "paper_handed",
  taxYear = 2026,
): Promise<void> {
  await env.t.db.insert(w2Furnishings).values({
    employeeId,
    taxYear,
    boxesHash: "a".repeat(64),
    hashVersion: taxYear >= 2026 ? 2 : 1,
    corrected: false,
    method,
  });
}

/** The year notice already went out (the record every release writes). */
export async function markNotified(env: Env, years: number[]): Promise<void> {
  await env.t.db
    .insert(appSettings)
    .values({ key: "w2_available_notified_years", value: years })
    .onConflictDoUpdate({ target: [appSettings.key], set: { value: years } });
}

/** Run `fn` without the federal tax settings of `year`, then put them back. */
export async function withoutFederalConfig<T>(
  env: Env,
  year: number,
  fn: () => Promise<T>,
): Promise<T> {
  const rows = (await env.t.db.select().from(taxConfig)).filter(
    (r) => r.jurisdiction === "federal" && r.taxYear === year,
  );
  const [row] = rows;
  if (row === undefined || rows.length !== 1) throw new Error(`expected one federal ${year} row`);
  await env.t.db.delete(taxConfig).where(eq(taxConfig.id, row.id));
  try {
    return await fn();
  } finally {
    await env.t.db.insert(taxConfig).values(row);
  }
}

/** Run `fn` while the 2026 Social Security rate cannot be read as a rate (a data defect). */
export async function withUnreadableFigures<T>(env: Env, fn: () => Promise<T>): Promise<T> {
  const set = (rate: string) =>
    env.t.pglite.query(
      "UPDATE tax_config SET social_security_rate = $1 WHERE jurisdiction = 'federal' AND tax_year = 2026",
      [rate],
    );
  await set("-0.06200");
  try {
    return await fn();
  } finally {
    await set("0.06200");
  }
}

// ------------------------------------------------------------------ mail

export async function mailOf(env: Env, eventType: string) {
  return env.t.db
    .select()
    .from(emailOutbox)
    .where(eq(emailOutbox.eventType, eventType))
    .orderBy(asc(emailOutbox.id));
}

export const holdMail = (env: Env) => mailOf(env, "w2_hold_warning");

/** The only warning mail of admin A. */
export async function mailToA(env: Env222) {
  const rows = (await holdMail(env)).filter((m) => m.userId === env.admins.a);
  const [row] = rows;
  if (row === undefined || rows.length !== 1) {
    throw new Error(`expected one warning to admin A, got ${rows.length}`);
  }
  return row;
}

/** "<year>:<stage>" of every warning row, in insertion order. */
export async function stagesSent(env: Env): Promise<string[]> {
  return (await holdMail(env)).map(
    (m) => /<!-- w2-hold:(\d{4}:[a-z0-9-]+) -->$/.exec(m.bodyHtml)?.[1] ?? "NO TRAILING MARKER",
  );
}

/** What a reader sees of an HTML body: no comments or tags, entities decoded, single spaces. */
export function visible(html: string): string {
  // Cut at every "<" and drop up to the next ">", so no part of a tag can remain.
  const [first = "", ...rest] = html
    .replace(/<\/(?:p|li|ul|ol|h\d|div)>|<br\s*\/?>/gi, " ")
    .split("<");
  return [first, ...rest.map((part) => part.slice(part.indexOf(">") + 1))]
    .join("")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(Number.parseInt(n, 16)))
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&")
    .replace(/\s+/g, " ");
}

/** The spec does not fix the format of the due date: ISO, or long with or without the weekday. */
const DUE_2026 = /(?:Monday, )?February 1, 2027|2027-02-01/g;

/** `text` with every written form of the 2026 due date replaced by "DUE". */
export function dueAs(text: string): string {
  return text.replace(DUE_2026, "DUE");
}

/** Every href of an HTML body, as written. */
export function hrefs(html: string): string[] {
  return [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1] ?? "");
}
