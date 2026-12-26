/**
 * QA synthetic dataset (spec 14 §2) — deterministic, obviously fake, never
 * prod data. Idempotent: every writer existence-checks by natural key (or
 * relies on the table's own idempotency constraint), so re-running is a no-op.
 *
 * Persona inventory (see docs/qa.md for the full table):
 * - 3 W-2 employees — varied work states; Ada (W-4 exempt), Bob (mid-year
 *   salary change: a raise every July 1 from 2026 through the latest covered
 *   tax year), Carol (pending address change request with a comment thread +
 *   the QA employee login).
 * - 2 domestic 1099 contractors — Dave (YTD payments above the NEC threshold,
 *   form required) and Erin (below threshold, backup withholding on).
 * - 2 international contractors — Frida (clean W-8BEN) and Gustav (us_days_log
 *   → 1042-S review flag, W-8 expiring inside the 30-day renewal window).
 * - Issued payroll history anchored on L, the latest tax year whose tables
 *   are installed (payroll/tax-coverage.ts): when L is the current year, the
 *   previous calendar year in full + the current year through last month
 *   ("2 years of history") and one draft run for the current period left
 *   awaiting approval (Ada). When the current year's tables are missing,
 *   (L−1) and L in full and no current-period draft (PAY-81). Computed
 *   through the REAL run pipeline (generateDraft → approve → issue) so entries
 *   and snapshots are exactly what the engine produces, to the cent. The seed
 *   never writes tax tables of its own.
 * - Recurring invoice templates incl. one approved-but-unpaid generated
 *   invoice for the previous period (payment-due reminder fodder).
 * - QA logins with fixed documented credentials + fixed TOTP secrets (QA-only,
 *   fake — safe to publish in docs/qa.md and the nightly workflow).
 */

import { and, eq, isNull, ne } from "drizzle-orm";
import { symmetricEncrypt } from "better-auth/crypto";
import {
  authUser,
  changeRequestComments,
  changeRequests,
  company,
  compensation,
  contractorDetails,
  contractorInvoices,
  contractorPayments,
  contractorRecurringInvoices,
  employees,
  notificationSettings,
  payrollRuns,
  seedDatabase,
  w4Elections,
  employeeResidences,
  employeeWorkStates,
  type SeedDb,
  w2DeliveryConsents,
} from "@payroll/db";
import { WORKFLOW_EVENTS } from "@payroll/notifications";
import type { Auth } from "../auth/auth.js";
import { hashPassword } from "../auth/password.js";
import type { AppConfig } from "../config.js";
import { encryptField, registerFieldKey } from "../crypto/field-encryption.js";
import { addressForStorage, encryptAddress } from "../crypto/address-encryption.js";
import type { Db } from "../db.js";
import { registerAppTz } from "../payroll/run-dates.js";
import { generateDraft, monthlyPeriod, transitionRun, type Period } from "../payroll/runs.js";
import { syncDeposits } from "../deposits/service.js";
import { syncAnnualFilings } from "../filings/annual.js";
import { syncFilings } from "../filings/service.js";
import { isCovered, latestCoveredYear, taxTableCoverage } from "../payroll/tax-coverage.js";

// ---------------------------------------------------------------------------
// Fixed QA credentials (FAKE — QA-only, documented in docs/qa.md)
// ---------------------------------------------------------------------------

/** PAY-208: the QA W-2 contact (synthetic: example.com, a 555-01xx number). */
const QA_W2_CONTACT = {
  name: "QA W-2 Desk",
  phone: "+1 555 0100",
  email: "w2-desk@example.com",
  mailingAddress: {
    line1: "100 Example Street",
    city: "Springfield",
    state: "IL",
    zip: "62701",
    country: "US",
  },
} as const;

/** Spec 24 (PAY-116) PR-4: the QA company's synthetic EIN (00- prefix: never issued). */
const QA_COMPANY_EIN = "000000001";

export const QA_ADMIN = {
  name: "Quinn Adminster",
  email: "qa-admin@example.test",
  password: "qa-admin-passphrase-742",
  /** Fixed RAW TOTP secret (createOTP key); base32 form documented in docs/qa.md. */
  totpSecret: "QAADMIN0FIXED1TOTP2SECRET3SEED456",
  role: "admin",
} as const;

export const QA_EMPLOYEE_LOGIN = {
  name: "Carol Mockington",
  email: "qa-employee@example.test",
  password: "qa-employee-passphrase-318",
  totpSecret: "QAEMPLOYEE0FIXED1TOTP2SECRET3SEED",
  role: "employee",
} as const;

/** Dave's portal login (PAY-7) — linked to his contractor employee record. */
export const QA_CONTRACTOR_LOGIN = {
  name: "Dave Placeholder",
  email: "qa-contractor@example.test",
  password: "qa-contractor-passphrase-519",
  totpSecret: "QACONTRACTOR0FIXED1TOTP2SEED345",
  role: "employee",
} as const;

// ---------------------------------------------------------------------------
// Date helpers (seed is deterministic given `today`)
// ---------------------------------------------------------------------------

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** First row or throw — inserts with .returning() always yield exactly one row. */
function one<T>(rows: T[], what: string): T {
  const row = rows[0];
  if (!row) throw new Error(`seed-qa: expected a row for ${what}`);
  return row;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

interface YearMonth {
  year: number;
  month: number;
}

/**
 * Issued-history months (spec 14 §2 "2 years of issued payroll history"),
 * anchored on `latest` = L, the latest covered tax year (defaults to today's
 * year):
 * - L = today's year: the previous calendar year in full plus the current
 *   year through last month.
 * - L < today's year (the current year's tables are not installed): (L−1)
 *   and L in full. Nothing from an uncovered year.
 * The caller drops L−1 when that year is not covered either.
 */
export function historyMonths(today: string, latest?: number): YearMonth[] {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const L = latest ?? year;
  const lastMonthOfL = L === year ? month - 1 : 12;
  const months: YearMonth[] = [];
  for (let m = 1; m <= 12; m++) months.push({ year: L - 1, month: m });
  for (let m = 1; m <= lastMonthOfL; m++) months.push({ year: L, month: m });
  return months;
}

// ---------------------------------------------------------------------------
// QA users (admin + employee login) — direct inserts mirroring the onboarding
// flow's end state (credential account + TOTP enrolled + settings defaults)
// ---------------------------------------------------------------------------

interface QaDeps {
  db: Db;
  auth: Auth;
  config: AppConfig;
}

type QaUser = typeof QA_ADMIN | typeof QA_EMPLOYEE_LOGIN | typeof QA_CONTRACTOR_LOGIN;

async function ensureQaUser(deps: QaDeps, user: QaUser): Promise<{ id: string; created: boolean }> {
  const { db, auth, config } = deps;
  const existing = await db
    .select({ id: authUser.id })
    .from(authUser)
    .where(eq(authUser.email, user.email))
    .limit(1);
  if (existing[0]) return { id: existing[0].id, created: false };

  const ctx = await auth.$context;
  const created = await ctx.internalAdapter.createUser(
    {
      name: user.name,
      email: user.email,
      emailVerified: true,
      role: user.role,
      banned: false,
    },
    { method: "admin" },
  );
  const hashed = await hashPassword(user.password);
  await ctx.internalAdapter.createAccount({
    userId: created.id,
    accountId: created.id,
    providerId: "credential",
    password: hashed,
  });

  // TOTP pre-enrolled from the FIXED documented secret (Playwright computes
  // valid codes from the same value — spec 14 §2/§3).
  const encryptedSecret = await symmetricEncrypt({
    key: ctx.secretConfig ?? config.sessionSecret,
    data: user.totpSecret,
  });
  await ctx.adapter.create({
    model: "twoFactor",
    data: { userId: created.id, secret: encryptedSecret, backupCodes: "[]" },
  });
  await ctx.internalAdapter.updateUser(created.id, { twoFactorEnabled: true });

  // Same defaults the onboarding flow sets (spec 6).
  await db
    .insert(notificationSettings)
    .values(WORKFLOW_EVENTS.map((eventType) => ({ userId: created.id, eventType, enabled: true })))
    .onConflictDoNothing({
      target: [notificationSettings.userId, notificationSettings.eventType],
    });
  return { id: created.id, created: true };
}

// ---------------------------------------------------------------------------
// W-2 employees
// ---------------------------------------------------------------------------

interface W2Persona {
  key: "ada" | "bob" | "carol" | "nia" | "yuri" | "mara";
  legalName: string;
  state: string;
  /** Spec 25 (PAY-120) residence locality: NYC, Yonkers or a Maryland county. */
  locality: string | null;
  hireDate: string;
  taxId: string;
  userId?: string;
}

const W2_PERSONAS: W2Persona[] = [
  {
    key: "ada",
    legalName: "Ada Testworth",
    state: "IL",
    locality: null,
    hireDate: "2024-11-04",
    taxId: "000000001",
  },
  {
    key: "bob",
    legalName: "Bob Fakeley",
    state: "TX",
    locality: null,
    hireDate: "2024-11-04",
    taxId: "000000002",
  },
  {
    key: "carol",
    legalName: "Carol Mockington",
    state: "WA",
    locality: null,
    hireDate: "2024-11-04",
    taxId: "000000003",
  },
  // PAY-163 (Spec 25 (PAY-120)): local income-tax residence personas. No
  // compensation and no pay history — they exist so the residence screen and
  // the local-tax check have New York City, Yonkers and Maryland cases.
  {
    key: "nia",
    legalName: "Nia NYC",
    state: "NY",
    locality: "NY-NYC",
    hireDate: "2025-03-03",
    taxId: "000000004",
  },
  {
    key: "yuri",
    legalName: "Yuri Yonkers",
    state: "NY",
    locality: "NY-YONKERS",
    hireDate: "2025-03-03",
    taxId: "000000005",
  },
  {
    key: "mara",
    legalName: "Mara Maryland",
    state: "MD",
    locality: "MD-510",
    hireDate: "2025-03-03",
    taxId: "000000006",
  },
];

/** Work state (and confirmed work locality) of the residence personas. */
const LOCAL_TAX_WORK: Partial<
  Record<W2Persona["key"], { state: string; locality: string | null }>
> = {
  nia: { state: "NY", locality: null },
  yuri: { state: "NY", locality: "NY-YONKERS" },
  mara: { state: "MD", locality: "MD-510" },
};

function fakeAddress(persona: W2Persona) {
  // Keyed by residence locality, else state. Street numbers are synthetic.
  const cities: Record<string, { city: string; zip: string }> = {
    IL: { city: "Springfield", zip: "62704" },
    TX: { city: "Austin", zip: "73301" },
    WA: { city: "Seattle", zip: "98101" },
    "NY-NYC": { city: "New York", zip: "10001" },
    "NY-YONKERS": { city: "Yonkers", zip: "10701" },
    "MD-510": { city: "Baltimore", zip: "21201" },
  };
  const c = cities[persona.locality ?? persona.state] ?? { city: "Nowhere", zip: "00000" };
  return {
    line1: `1${persona.taxId.slice(-2)} Fake Street`,
    city: c.city,
    state: persona.state,
    zip: c.zip,
    country: "US",
  };
}

async function ensureEmployee(
  deps: QaDeps,
  companyId: number,
  persona: W2Persona,
): Promise<number> {
  const { db, config } = deps;
  const existing = await db
    .select({ id: employees.id })
    .from(employees)
    .where(eq(employees.legalName, persona.legalName))
    .limit(1);
  if (existing[0]) return existing[0].id;

  const enc = (v: string) => encryptField(v, config.encryptionKey);
  const inserted = await db
    .insert(employees)
    .values({
      companyId,
      employmentType: "w2",
      legalName: persona.legalName,
      hireDate: persona.hireDate,
      status: "active",
      address: encryptAddress(fakeAddress(persona), config.encryptionKey),
      taxId: enc(persona.taxId),
      bankDetails: {
        routing: enc(`00000000${persona.taxId.slice(-1)}`),
        account: enc(`000000000${persona.taxId.slice(-1)}`),
        type: "checking",
      },
      ...(persona.userId ? { userId: persona.userId } : {}),
    })
    .returning({ id: employees.id });
  return one(inserted, "employee").id;
}

async function ensureCompensation(
  db: Db,
  employeeId: number,
  rows: { periodAmount: string; effectiveFrom: string; effectiveTo: string | null }[],
): Promise<void> {
  for (const row of rows) {
    const found = await db
      .select({ id: compensation.id })
      .from(compensation)
      .where(
        and(
          eq(compensation.employeeId, employeeId),
          eq(compensation.effectiveFrom, row.effectiveFrom),
        ),
      )
      .limit(1);
    if (found[0]) continue;
    await db.insert(compensation).values({ employeeId, frequency: "monthly", ...row });
  }
}

async function ensureW4(
  db: Db,
  employeeId: number,
  rows: {
    taxYear: number;
    federalExempt: boolean;
    effectiveFrom: string;
    filedDate: string;
    renewalDeadline: string | null;
  }[],
): Promise<void> {
  for (const row of rows) {
    const found = await db
      .select({ id: w4Elections.id })
      .from(w4Elections)
      .where(
        and(
          eq(w4Elections.employeeId, employeeId),
          eq(w4Elections.taxYear, row.taxYear),
          eq(w4Elections.effectiveFrom, row.effectiveFrom),
        ),
      )
      .limit(1);
    if (found[0]) continue;
    await db.insert(w4Elections).values({ employeeId, filingStatus: "single", ...row });
  }
}

async function ensureWorkState(
  db: Db,
  employeeId: number,
  stateCode: string,
  effectiveFrom: string,
  locality?: { code: string | null; confirmedBy: string },
): Promise<void> {
  const found = await db
    .select({ id: employeeWorkStates.id })
    .from(employeeWorkStates)
    .where(
      and(
        eq(employeeWorkStates.employeeId, employeeId),
        eq(employeeWorkStates.effectiveFrom, effectiveFrom),
      ),
    )
    .limit(1);
  if (found[0]) return;
  await db.insert(employeeWorkStates).values({
    employeeId,
    stateCode,
    effectiveFrom,
    effectiveTo: null,
    ...(locality
      ? {
          localityCode: locality.code,
          localityConfirmedAt: new Date(),
          localityConfirmedBy: locality.confirmedBy,
        }
      : {}),
  });
}

export type W2Ids = Record<W2Persona["key"], number>;

/**
 * PAY-163: a residence for every W-2 persona (its synthetic home address
 * state, from the hire date), plus the NY / MD personas' work states with a
 * confirmed work locality. Idempotent: skips an employee that has a row.
 */
async function seedResidences(db: Db, ids: W2Ids, adminId: string): Promise<void> {
  for (const persona of W2_PERSONAS) {
    const employeeId = ids[persona.key];
    const work = LOCAL_TAX_WORK[persona.key];
    if (work) {
      await ensureWorkState(db, employeeId, work.state, persona.hireDate, {
        code: work.locality,
        confirmedBy: adminId,
      });
    }
    const found = await db
      .select({ id: employeeResidences.id })
      .from(employeeResidences)
      .where(eq(employeeResidences.employeeId, employeeId))
      .limit(1);
    if (found[0]) continue;
    await db.insert(employeeResidences).values({
      employeeId,
      country: "US",
      stateCode: persona.state,
      localityCode: persona.locality,
      effectiveFrom: persona.hireDate,
      source: "admin",
      createdBy: adminId,
    });
  }
}

async function seedW2People(
  deps: QaDeps,
  companyId: number,
  employeeUserId: string,
): Promise<W2Ids> {
  const ids = {} as W2Ids;
  for (const persona of W2_PERSONAS) {
    const withLogin = persona.key === "carol" ? { ...persona, userId: employeeUserId } : persona;
    ids[persona.key] = await ensureEmployee(deps, companyId, withLogin);
  }

  await ensureCompensation(deps.db, ids.ada, [
    { periodAmount: "4000.00", effectiveFrom: "2024-11-01", effectiveTo: null },
  ]);
  // Bob's compensation is the raise ladder (seedBobLadder), written once the
  // latest covered tax year is known.
  await ensureCompensation(deps.db, ids.carol, [
    { periodAmount: "5000.00", effectiveFrom: "2024-11-01", effectiveTo: null },
  ]);

  // Ensure Ada has an IL work-state election
  await ensureWorkState(deps.db, ids.ada, "IL", "2024-11-01");

  return ids;
}

/**
 * Bob's mid-year salary change (spec 14 §2; PAY-81 D-B1): a raise ladder on
 * fixed years so the change stays inside every history window and a
 * persistent QA database never gets an overlapping row. Base 3800.00 from
 * 2024-11-01; for each year Y from 2026 through L a raise on Y-07-01 to
 * 3800.00 + 400.00 × (Y − 2025). Only the newest row is open-ended. When L
 * moves up, the open row is closed in place (effective_to set, same id) before
 * the next row is inserted, so the compensation_no_overlap constraint holds.
 * At L = 2026 this is exactly [2024-11-01, 2026-07-01) 3800.00 and
 * [2026-07-01, open) 4200.00.
 */
async function seedBobLadder(db: Db, bobId: number, L: number): Promise<void> {
  const steps: { from: string; amount: string }[] = [{ from: "2024-11-01", amount: "3800.00" }];
  for (let y = 2026; y <= L; y++) {
    steps.push({ from: `${y}-07-01`, amount: `${3800 + 400 * (y - 2025)}.00` });
  }
  for (const [i, step] of steps.entries()) {
    const to = steps[i + 1]?.from ?? null;
    const found = await db
      .select({ id: compensation.id, effectiveTo: compensation.effectiveTo })
      .from(compensation)
      .where(and(eq(compensation.employeeId, bobId), eq(compensation.effectiveFrom, step.from)))
      .limit(1);
    const row = found[0];
    if (!row) {
      await db.insert(compensation).values({
        employeeId: bobId,
        frequency: "monthly",
        periodAmount: step.amount,
        effectiveFrom: step.from,
        effectiveTo: to,
      });
    } else if (row.effectiveTo === null && to !== null) {
      await db.update(compensation).set({ effectiveTo: to }).where(eq(compensation.id, row.id));
    }
  }
}

/**
 * W-4 elections for every year from L−1 through today's year (same field
 * rules each year). Ada is exempt, renewed annually: the renewal deadline is
 * Feb 16 of the following year, so a Feb 15 payment is still exempt and a
 * Feb 16 one is not (Spec 26 (PAY-173) D3 step 3; resolveW4 judges the lapse
 * by the pay date).
 */
async function seedW4s(db: Db, w2: W2Ids, L: number, year: number): Promise<void> {
  const rows = (federalExempt: boolean) => {
    const out = [];
    for (let y = L - 1; y <= year; y++) {
      out.push({
        taxYear: y,
        federalExempt,
        effectiveFrom: `${y}-01-01`,
        filedDate: `${y - 1}-12-15`,
        renewalDeadline: federalExempt ? `${y + 1}-02-16` : null,
      });
    }
    return out;
  };
  await ensureW4(db, w2.ada, rows(true));
  await ensureW4(db, w2.bob, rows(false));
  await ensureW4(db, w2.carol, rows(false));
}

// ---------------------------------------------------------------------------
// Payroll history — the REAL pipeline (draft → approve → issue), idempotent
// ---------------------------------------------------------------------------

async function findRun(db: Db, employeeId: number, periodStart: string) {
  const rows = await db
    .select()
    .from(payrollRuns)
    .where(
      and(
        eq(payrollRuns.employeeId, employeeId),
        eq(payrollRuns.periodStart, periodStart),
        ne(payrollRuns.status, "void"),
      ),
    )
    .limit(1);
  return rows[0] ?? null;
}

/**
 * Advance a run to issued via the state machine; returns the final status.
 * Synthetic history is issued "on its pay date" (the D9 clock, Spec 26
 * (PAY-173)): last year's runs would otherwise be refused as a past pay date
 * in another calendar year.
 */
async function advanceToIssued(
  deps: QaDeps,
  run: { publicId: string; status: string; payDate: string },
  actorId: string,
) {
  const { publicId } = run;
  const onPayDate = { ...deps, clock: () => new Date(`${run.payDate}T12:00:00Z`) };
  let current = run.status;
  if (current === "draft" || current === "awaiting_approval") {
    current = (await transitionRun(onPayDate, { publicId, action: "approve", actorId })).status;
  }
  if (current === "approved") {
    current = (await transitionRun(onPayDate, { publicId, action: "issue", actorId })).status;
  }
  return current;
}

async function ensureIssuedRun(
  deps: QaDeps,
  employeeId: number,
  period: Period,
  actorId: string,
): Promise<"issued" | "existing"> {
  const existing = await findRun(deps.db, employeeId, period.periodStart);
  if (existing) {
    await advanceToIssued(deps, existing, actorId);
    return "existing";
  }
  const { run } = await generateDraft(deps, { employeeId, period, createdBy: actorId });
  await advanceToIssued(deps, run, actorId);
  return "issued";
}

export interface QaPayrollSummary {
  /** Today's year as the seed used it (from `today`, never the process clock). */
  year: number;
  issued: number;
  existing: number;
  draftCreated: boolean;
  /** L: the latest tax year on or before today's year whose tables are installed. */
  latestCoveredYear: number;
  /** "YYYY-MM" of the last issued history month; null when none. */
  historyThrough: string | null;
  /** "YYYY-MM" of the current-period draft; null when today's year is not covered. */
  draftPeriod: string | null;
  /** taxTableCoverage(year).missingStates when today's year is not covered, else []. */
  missingStates: string[];
}

async function seedPayrollHistory(
  deps: QaDeps,
  w2: W2Ids,
  adminId: string,
  today: string,
  L: number,
): Promise<QaPayrollSummary> {
  let issued = 0;
  let existing = 0;
  // L is covered by definition; L−1 only when its tables are installed too.
  const previousCovered = isCovered(await taxTableCoverage(deps.db, L - 1));
  const months = historyMonths(today, L).filter((m) => m.year === L || previousCovered);
  for (const employeeId of [w2.ada, w2.bob, w2.carol]) {
    for (const { year, month } of months) {
      const outcome = await ensureIssuedRun(
        deps,
        employeeId,
        monthlyPeriod(year, month, 15),
        adminId,
      );
      if (outcome === "issued") issued += 1;
      else existing += 1;
    }
  }

  const last = months.at(-1);
  const historyThrough = last ? `${last.year}-${pad2(last.month)}` : null;

  // ONE draft run awaiting approval for the current period (spec 14 §2) — the
  // e2e scheduler spec asserts it in the admin approvals UI (read-only). Only
  // while the current year's tax tables are installed (owner decision
  // 2026-10-05, PAY-81): otherwise there is no current-period draft.
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  let draftCreated = false;
  let draftPeriod: string | null = null;
  const missingStates = L === year ? [] : (await taxTableCoverage(deps.db, year)).missingStates;
  if (L === year) {
    const period = monthlyPeriod(year, month, 15);
    draftPeriod = `${year}-${pad2(month)}`;
    const found = await findRun(deps.db, w2.ada, period.periodStart);
    if (!found) {
      await generateDraft(deps, { employeeId: w2.ada, period, createdBy: adminId });
      draftCreated = true;
    }
  }
  return {
    year,
    issued,
    existing,
    draftCreated,
    latestCoveredYear: L,
    historyThrough,
    draftPeriod,
    missingStates,
  };
}

// ---------------------------------------------------------------------------
// Carol's pending change request + comment thread
// ---------------------------------------------------------------------------

export const QA_CHANGE_REQUEST_ADDRESS = {
  line1: "99 Pretend Avenue",
  city: "Portland",
  state: "OR",
  zip: "97201",
  country: "US",
} as const;

async function seedChangeRequestThread(
  deps: QaDeps,
  carolId: number,
  adminId: string,
  employeeUserId: string,
  today: string,
): Promise<boolean> {
  const { db, config } = deps;
  const existing = await db
    .select({ id: changeRequests.id })
    .from(changeRequests)
    .where(
      and(
        eq(changeRequests.employeeId, carolId),
        eq(changeRequests.requestType, "address"),
        eq(changeRequests.status, "pending"),
      ),
    )
    .limit(1);
  if (existing[0]) return false;

  const inserted = await db
    .insert(changeRequests)
    .values({
      employeeId: carolId,
      requestType: "address",
      // PAY-21: ciphertext at rest, like a real employee submission.
      payload: addressForStorage(QA_CHANGE_REQUEST_ADDRESS, config.encryptionKey),
      effectiveFrom: today,
      status: "pending",
    })
    .returning({ id: changeRequests.id });
  const requestId = one(inserted, "change request").id;
  await db.insert(changeRequestComments).values([
    {
      requestId,
      authorId: employeeUserId,
      body: "Moving next month — please update my address before the next run. (Synthetic QA comment.)",
    },
    {
      requestId,
      authorId: adminId,
      body: "Thanks — can you confirm the move date? (Synthetic QA comment.)",
    },
    {
      requestId,
      authorId: employeeUserId,
      body: "Confirmed: the 1st of next month. (Synthetic QA comment.)",
    },
  ]);
  return true;
}

// ---------------------------------------------------------------------------
// Contractors
// ---------------------------------------------------------------------------

interface ContractorPersona {
  key: "dave" | "erin" | "frida" | "gustav";
  legalName: string;
  hireDate: string;
  taxStatus: "us_person" | "nonresident";
  residenceCountry: string | null;
  tin: string;
  taxForm: "w9" | "w8ben";
  formCollectedAt: string;
  /** Manual override (Gustav's W-8 must expire inside the 30-day window). */
  formExpiresAt?: string;
  backupWithholding?: boolean;
  servicesLocation?: "foreign" | "us" | "mixed";
  usDaysLog?: { year: number; days: number; note?: string }[];
}

function contractorPersonas(today: string): ContractorPersona[] {
  const year = Number(today.slice(0, 4));
  return [
    {
      key: "dave",
      legalName: "Dave Placeholder",
      hireDate: "2025-01-06",
      taxStatus: "us_person",
      residenceCountry: null,
      tin: "000000011",
      taxForm: "w9",
      formCollectedAt: `${year - 1}-12-01`,
    },
    {
      key: "erin",
      legalName: "Erin Sampleton",
      hireDate: "2025-01-06",
      taxStatus: "us_person",
      residenceCountry: null,
      tin: "000000012",
      taxForm: "w9",
      formCollectedAt: `${year - 1}-12-01`,
      backupWithholding: true,
    },
    {
      key: "frida",
      legalName: "Frida Nullstadt",
      hireDate: "2025-01-06",
      taxStatus: "nonresident",
      residenceCountry: "DE",
      tin: "000000013",
      taxForm: "w8ben",
      // Clean W-8BEN: valid through (collected year + 3)-12-31, nowhere near
      // the 30-day renewal window.
      formCollectedAt: `${year - 1}-06-01`,
    },
    {
      key: "gustav",
      legalName: "Gustav Testenberg",
      hireDate: "2025-01-06",
      taxStatus: "nonresident",
      residenceCountry: "SE",
      tin: "000000014",
      taxForm: "w8ben",
      formCollectedAt: addDays(today, 20 - 3 * 365),
      // Expires 20 days after seeding — inside the 30-day renewal-notification
      // window (manual override of the collected+3y rule; the expiry sweep
      // reads form_expires_at as stored).
      formExpiresAt: addDays(today, 20),
      servicesLocation: "mixed",
      usDaysLog: [{ year, days: 12, note: "Client on-site visit (synthetic QA entry)" }],
    },
  ];
}

export type ContractorIds = Record<"dave" | "erin" | "frida" | "gustav", number>;

async function seedContractorPersonas(
  deps: QaDeps,
  companyId: number,
  today: string,
): Promise<ContractorIds> {
  const { db, config } = deps;
  const ids = {} as ContractorIds;
  for (const persona of contractorPersonas(today)) {
    const existing = await db
      .select({ id: employees.id })
      .from(employees)
      .where(eq(employees.legalName, persona.legalName))
      .limit(1);
    let employeeId = existing[0]?.id;
    if (!employeeId) {
      const inserted = await db
        .insert(employees)
        .values({
          companyId,
          employmentType: "1099",
          legalName: persona.legalName,
          hireDate: persona.hireDate,
          status: "active",
        })
        .returning({ id: employees.id });
      employeeId = one(inserted, "contractor employee").id;
    }
    ids[persona.key] = employeeId;

    const details = await db
      .select({ id: contractorDetails.id })
      .from(contractorDetails)
      .where(eq(contractorDetails.employeeId, employeeId))
      .limit(1);
    if (details[0]) continue;
    await db.insert(contractorDetails).values({
      employeeId,
      taxStatus: persona.taxStatus,
      entityType: "individual",
      residenceCountry: persona.residenceCountry,
      tin: encryptField(persona.tin, config.encryptionKey),
      taxForm: persona.taxForm,
      formCollectedAt: persona.formCollectedAt,
      formExpiresAt:
        persona.formExpiresAt ??
        (persona.taxForm === "w8ben"
          ? `${Number(persona.formCollectedAt.slice(0, 4)) + 3}-12-31`
          : null),
      backupWithholding: persona.backupWithholding ?? false,
      servicesLocation: persona.servicesLocation ?? "foreign",
      usDaysLog: persona.usDaysLog ?? [],
    });
  }
  return ids;
}

// ---------------------------------------------------------------------------
// Contractor financials: invoices, payments, recurring templates
// ---------------------------------------------------------------------------

async function ensureInvoice(
  db: Db,
  values: {
    employeeId: number;
    description: string;
    amount: string;
    invoiceDate: string;
    status: "submitted" | "approved" | "paid";
    recurringTemplateId?: number;
    recurringPeriod?: string;
    reviewedBy?: string;
  },
): Promise<{ id: number; created: boolean }> {
  const existing = await db
    .select({ id: contractorInvoices.id })
    .from(contractorInvoices)
    .where(
      and(
        eq(contractorInvoices.employeeId, values.employeeId),
        eq(contractorInvoices.description, values.description),
        eq(contractorInvoices.invoiceDate, values.invoiceDate),
      ),
    )
    .limit(1);
  if (existing[0]) return { id: existing[0].id, created: false };
  const inserted = await db
    .insert(contractorInvoices)
    .values({
      employeeId: values.employeeId,
      description: values.description,
      amount: values.amount,
      invoiceDate: values.invoiceDate,
      status: values.status,
      ...(values.recurringTemplateId !== undefined
        ? { recurringTemplateId: values.recurringTemplateId }
        : {}),
      ...(values.recurringPeriod !== undefined ? { recurringPeriod: values.recurringPeriod } : {}),
      ...(values.reviewedBy !== undefined
        ? { reviewedBy: values.reviewedBy, reviewedAt: new Date() }
        : {}),
    })
    .returning({ id: contractorInvoices.id });
  return { id: one(inserted, "invoice").id, created: true };
}

async function ensurePayment(
  db: Db,
  invoiceId: number,
  values: { payDate: string; amount: string; backupWithheld?: string },
): Promise<boolean> {
  const existing = await db
    .select({ id: contractorPayments.id })
    .from(contractorPayments)
    .where(eq(contractorPayments.invoiceId, invoiceId))
    .limit(1);
  if (existing[0]) return false;
  await db.insert(contractorPayments).values({
    invoiceId,
    payDate: values.payDate,
    amount: values.amount,
    method: "ach",
    backupWithheld: values.backupWithheld ?? "0",
    reference: `QA-FAKE-${invoiceId}`,
  });
  return true;
}

async function ensureTemplate(
  db: Db,
  values: {
    employeeId: number;
    description: string;
    amount: string;
    invoiceDay: "last_day" | "fixed";
    invoiceDayOfMonth: number | null;
    payDayOfMonth: number;
    startsOn: string;
    lastGeneratedPeriod?: string;
  },
): Promise<{ id: number; created: boolean }> {
  const existing = await db
    .select({ id: contractorRecurringInvoices.id })
    .from(contractorRecurringInvoices)
    .where(
      and(
        eq(contractorRecurringInvoices.employeeId, values.employeeId),
        eq(contractorRecurringInvoices.description, values.description),
      ),
    )
    .limit(1);
  if (existing[0]) return { id: existing[0].id, created: false };
  const inserted = await db
    .insert(contractorRecurringInvoices)
    .values({
      employeeId: values.employeeId,
      description: values.description,
      amount: values.amount,
      invoiceDay: values.invoiceDay,
      invoiceDayOfMonth: values.invoiceDayOfMonth,
      payDayOfMonth: values.payDayOfMonth,
      startsOn: values.startsOn,
      ...(values.lastGeneratedPeriod !== undefined
        ? { lastGeneratedPeriod: values.lastGeneratedPeriod }
        : {}),
    })
    .returning({ id: contractorRecurringInvoices.id });
  return { id: one(inserted, "recurring template").id, created: true };
}

/** Dave: monthly paid invoices this year (YTD above the NEC threshold from March on). */
async function seedDaveFinancials(
  deps: QaDeps,
  daveId: number,
  adminId: string,
  today: string,
): Promise<void> {
  const { db } = deps;
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const monthNames = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
  ] as const;

  // Paid months: the current year up to (not including) this one. In JANUARY
  // that range is empty, which would leave Dave with no paid invoice and no
  // payment at all — his whole reason to exist is a YTD above the 1099-NEC
  // threshold, and PAY-7 asserts a paid invoice carrying a payment. A
  // persistent database (live QA) hides this because last year's rows survive;
  // the ephemeral e2e boot starts empty every run, so it would break for the
  // whole of January. Fall back to the previous December.
  const paidMonths: YearMonth[] =
    month === 1
      ? [{ year: year - 1, month: 12 }]
      : Array.from({ length: month - 1 }, (_, i) => ({ year, month: i + 1 }));

  for (const period of paidMonths) {
    const label = `Consulting retainer — ${monthNames[period.month - 1]} ${period.year}`;
    const invoice = await ensureInvoice(db, {
      employeeId: daveId,
      description: label,
      amount: "800.00",
      invoiceDate: `${period.year}-${pad2(period.month)}-28`,
      status: "paid",
      reviewedBy: adminId,
    });
    // Paid on the 5th of the following month (clamped to `today` so a seed run
    // early in the month never records a future-dated payment).
    const nextMonth =
      period.month === 12
        ? { year: period.year + 1, month: 1 }
        : { year: period.year, month: period.month + 1 };
    const nominalPayDate = `${nextMonth.year}-${pad2(nextMonth.month)}-05`;
    await ensurePayment(db, invoice.id, {
      payDate: nominalPayDate > today ? today : nominalPayDate,
      amount: "800.00",
    });
  }

  // Recurring template whose pay day is TODAY (≤28) + an approved-but-unpaid
  // generated invoice for the previous period — the payment-due reminder
  // sweep fires on it (spec 14 §2).
  const prev = month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 };
  const prevPeriod = `${prev.year}-${pad2(prev.month)}`;
  const template = await ensureTemplate(db, {
    employeeId: daveId,
    description: "Monthly retainer — {month}",
    amount: "800.00",
    invoiceDay: "last_day",
    invoiceDayOfMonth: null,
    payDayOfMonth: Math.min(Number(today.slice(8, 10)), 28),
    startsOn: `${year}-01-01`,
    lastGeneratedPeriod: prevPeriod,
  });
  const lastDay = new Date(Date.UTC(prev.year, prev.month, 0)).getUTCDate();
  await ensureInvoice(db, {
    employeeId: daveId,
    description: `Monthly retainer — ${monthNames[prev.month - 1]}`,
    amount: "800.00",
    invoiceDate: `${prevPeriod}-${pad2(lastDay)}`,
    status: "approved",
    recurringTemplateId: template.id,
    recurringPeriod: prevPeriod,
    reviewedBy: adminId,
  });
}

async function seedErinFinancials(deps: QaDeps, erinId: number, adminId: string, today: string) {
  const { db } = deps;
  const year = Number(today.slice(0, 4));
  // Below the NEC threshold + backup withholding on (24% of $400 = $96).
  const invoice = await ensureInvoice(db, {
    employeeId: erinId,
    description: `Design sprint — January ${year}`,
    amount: "400.00",
    invoiceDate: `${year}-01-28`,
    status: "paid",
    reviewedBy: adminId,
  });
  await ensurePayment(db, invoice.id, {
    payDate: `${year}-02-05`,
    amount: "400.00",
    backupWithheld: "96.00",
  });
  await ensureTemplate(db, {
    employeeId: erinId,
    description: "Design support — {month}",
    amount: "450.00",
    invoiceDay: "fixed",
    invoiceDayOfMonth: 25,
    payDayOfMonth: 10,
    startsOn: `${year}-01-01`,
  });
}

async function seedFridaTemplate(db: Db, fridaId: number, today: string) {
  const year = Number(today.slice(0, 4));
  await ensureTemplate(db, {
    employeeId: fridaId,
    description: "Localization retainer — {month}",
    amount: "1100.00",
    invoiceDay: "last_day",
    invoiceDayOfMonth: null,
    payDayOfMonth: 15,
    startsOn: `${year}-01-01`,
  });
}

// ---------------------------------------------------------------------------
// Orchestrator
// ---------------------------------------------------------------------------

export interface QaSeedSummary {
  users: {
    admin: { email: string; created: boolean };
    employee: { email: string; created: boolean };
    contractor: { email: string; created: boolean };
  };
  w2: W2Ids;
  contractors: ContractorIds;
  payroll: QaPayrollSummary;
  changeRequestCreated: boolean;
}

/**
 * The QA seed CLI's summary lines. Every date in them comes from the summary
 * (the seed's own `today`), never from the process clock. No PII: emails of
 * the fixed fake QA logins, counts, years, months and USPS codes only.
 */
export function formatQaSeedSummary(summary: QaSeedSummary): string[] {
  const { users, payroll } = summary;
  const created = (c: boolean) => (c ? "created" : "already present");
  const missing =
    payroll.missingStates.length > 0
      ? ` (missing state tables: ${payroll.missingStates.join(", ")})`
      : "";
  const draft =
    payroll.draftPeriod === null
      ? `no current-period draft: ${payroll.year} tax tables not installed${missing}`
      : `current-period draft ${payroll.draftPeriod} ${created(payroll.draftCreated)}`;
  return [
    "QA seed complete (idempotent):",
    `  users: ${users.admin.email} (${created(users.admin.created)}), ` +
      `${users.employee.email} (${created(users.employee.created)})`,
    `  payroll: ${payroll.issued} run(s) issued, ${payroll.existing} already present, ${draft}`,
    `  tax years: latest covered ${payroll.latestCoveredYear}, ` +
      `history through ${payroll.historyThrough ?? "none"}`,
    `  change request thread: ${created(summary.changeRequestCreated)}`,
    `  credentials: see docs/qa.md (admin ${QA_ADMIN.email}, employee ${QA_EMPLOYEE_LOGIN.email})`,
  ];
}

export interface QaSeedOptions {
  /** YYYY-MM-DD — fixed in tests; defaults to the real current date. */
  today?: string;
}

export async function seedQaDataset(
  deps: QaDeps,
  opts: QaSeedOptions = {},
): Promise<QaSeedSummary> {
  // Spec 24 (PAY-116) PR-4 (security): synthetic users, employees and a
  // synthetic EIN may only be written to QA (APP_ENV=qa) or a test boot
  // (NODE_ENV=test: the vitest harness and the ephemeral e2e boot). Checked
  // before any read or write; the message never echoes the environment.
  if (deps.config.appEnv !== "qa" && deps.config.nodeEnv !== "test") {
    throw new Error("QA seed refused: it runs only with APP_ENV=qa or in a test boot");
  }
  // The seed command is a process of its own: what buildApp registers for the
  // W-2 code, it registers here (PAY-304: on QA the seed failed without it).
  registerFieldKey(deps.config.encryptionKey);
  registerAppTz(deps.config.appTz);
  const today = opts.today ?? todayIso();
  // Reference data (company, tax tables, pay schedule) — idempotent.
  await seedDatabase(deps.db as unknown as SeedDb);

  const admin = await ensureQaUser(deps, QA_ADMIN);
  const employeeLogin = await ensureQaUser(deps, QA_EMPLOYEE_LOGIN);

  const companyRows = await deps.db.select({ id: company.id }).from(company).limit(1);
  const companyId = one(companyRows, "company").id;
  // Spec 24 (PAY-116) PR-4 (D-PL3): a synthetic company EIN, so IL and NY
  // take the EIN default (S24-D2) and the QA W-2s are not held for a
  // missing state number. Set only while the company has none — a pre-set
  // EIN is never overwritten. A "00" prefix is never a valid EIN (D31).
  await deps.db
    .update(company)
    .set({ ein: encryptField(QA_COMPANY_EIN, deps.config.encryptionKey) })
    .where(and(eq(company.id, companyId), isNull(company.ein)));

  // PAY-208: a synthetic W-2 contact (only while none is set — a real one is
  // never overwritten), so online W-2s are open on QA.
  await deps.db
    .update(company)
    .set({
      w2ContactName: QA_W2_CONTACT.name,
      w2ContactPhone: QA_W2_CONTACT.phone,
      w2ContactEmail: QA_W2_CONTACT.email,
      w2ContactAddress: QA_W2_CONTACT.mailingAddress,
    })
    .where(and(eq(company.id, companyId), isNull(company.w2ContactName)));

  const w2 = await seedW2People(deps, companyId, employeeLogin.id);
  // PAY-208: the QA employee login agreed to the earlier ("2025-01") terms,
  // so QA shows the "agree to the updated terms" state. Only when no
  // consent row exists (a choice made on QA is kept).
  await deps.db
    .insert(w2DeliveryConsents)
    .values({ employeeId: w2.carol, disclosureVersion: "2025-01" })
    .onConflictDoNothing({ target: [w2DeliveryConsents.employeeId] });
  await seedResidences(deps.db, w2, admin.id);
  // PAY-81: anchor everything tax-year dependent on L, the latest covered
  // year, computed now that the personas and their work states exist. A year
  // without installed tables never aborts the seed and never gets runs.
  const year = Number(today.slice(0, 4));
  const L = await latestCoveredYear(deps.db, year);
  if (L === null) {
    throw new Error(
      `qa seed: no installed tax year on or before ${year}. The QA dataset ` +
        `issues payroll only for years whose federal and state tax tables are ` +
        `installed. Run the database seed (packages/db/src/seed.ts) so the ` +
        `bundled tax tables are present, then re-run the QA seed.`,
    );
  }
  await seedBobLadder(deps.db, w2.bob, L);
  await seedW4s(deps.db, w2, L, year);
  const payroll = await seedPayrollHistory(deps, w2, admin.id, today, L);
  // PAY-9: compute the deposit schedule from the issued history so the admin
  // Tax deposits page has rows immediately (the daily tick keeps it fresh).
  await syncDeposits(deps, { today });
  // PAY-23: same rationale for filings — without this the quarterly 941s and
  // the closed-year W-2/W-3 row only appear after the scheduler's first tick,
  // so a freshly seeded database has an empty Tax filings page. Both are
  // upserts, so this stays idempotent.
  await syncFilings(deps, { today });
  await syncAnnualFilings(deps, { today });
  const changeRequestCreated = await seedChangeRequestThread(
    deps,
    w2.carol,
    admin.id,
    employeeLogin.id,
    today,
  );
  const contractors = await seedContractorPersonas(deps, companyId, today);
  // PAY-7: Dave gets a portal login linked to his employee record so the QA
  // suite can drive the contractor self-service pages (My Invoices).
  const contractorLogin = await ensureQaUser(deps, QA_CONTRACTOR_LOGIN);
  await deps.db
    .update(employees)
    .set({ userId: contractorLogin.id })
    .where(and(eq(employees.id, contractors.dave), isNull(employees.userId)));
  await seedDaveFinancials(deps, contractors.dave, admin.id, today);
  await seedErinFinancials(deps, contractors.erin, admin.id, today);
  await seedFridaTemplate(deps.db, contractors.frida, today);

  return {
    users: {
      admin: { email: QA_ADMIN.email, created: admin.created },
      employee: { email: QA_EMPLOYEE_LOGIN.email, created: employeeLogin.created },
      contractor: { email: QA_CONTRACTOR_LOGIN.email, created: contractorLogin.created },
    },
    w2,
    contractors,
    payroll,
    changeRequestCreated,
  };
}
