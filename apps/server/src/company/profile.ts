/**
 * The company profile (PUT and GET /api/admin/company): name, address and EIN.
 *
 * PAY-299: once a W-2 of a year that is not filed was given out, a different
 * EIN is saved only with a reason, because every W-2 that shows another EIN is
 * corrected. The refusal and the answer carry counts only, and the EIN masked.
 * PAY-304: the same for the name and the address (box c), where a move or a new
 * name corrects nothing (company/employer-change.ts).
 */

import { eq, sql } from "drizzle-orm";
import { auditEvents, company } from "@payroll/db";
import type { AppConfig } from "../config.js";
import { maskLast4 } from "../crypto/field-encryption.js";
import type { Db } from "../db.js";
import { FILING_CLOSE_LOCK } from "../filings/shared.js";
import { notifyIfContactAddressChanged } from "../filings/w2-consent.js";
import type { Tx } from "../payroll/locks.js";
import { type W2sGiven, w2sGiven } from "../filings/w2-furnish.js";
import {
  anyOpen,
  type EmployerChange,
  type EmployerReasons,
  employerChange,
  neededReasons,
} from "./employer-change.js";
import { asAddress, type Employer } from "./w2-employer.js";
import { changeEin, type EinStatus, einStatus, isNewEin } from "./w2-ein.js";

type CompanyRow = typeof company.$inferSelect;

export const EIN_CHANGE_REASONS = ["typed_wrong", "not_on_file"] as const;
type EinChangeReason = (typeof EIN_CHANGE_REASONS)[number];

export interface CompanyProfileInput {
  legalName: string;
  address?: Record<string, unknown> | undefined;
  ein?: string | undefined;
  einChangeReason?: EinChangeReason | undefined;
  /** PAY-304: `revision` is the one of the refusal that these reasons answer. */
  employerChange?: ({ revision: number } & EmployerReasons) | undefined;
}

/** Fixed message: a drizzle query error carries its parameters (name, address, EIN ciphertext). */
class CompanyWriteError extends Error {
  constructor() {
    super("the company profile could not be saved");
    this.name = "CompanyWriteError";
  }
}

/** The profile as GET and PUT answer it. */
export async function companyView(db: Pick<Db, "select">, row: CompanyRow, key: string) {
  return {
    id: row.id,
    legalName: row.legalName,
    einMasked: maskLast4(row.ein, key),
    address: row.address,
    einStatus: einStatus(row.ein, key),
    w2sGiven: await w2sGiven(db),
  };
}

function normalizeEin(ein: string): string {
  const digits = ein.replace("-", "");
  return `${digits.slice(0, 2)}-${digits.slice(2)}`;
}

type Refusal =
  | { error: "ein_reason_required"; einStatus: EinStatus; w2sGiven: W2sGiven[] }
  | {
      error: "company_reasons_needed";
      message: string;
      ask: EmployerChange["ask"] & { revision: number; ein: { status: EinStatus } | null };
      w2sGiven: W2sGiven[];
    }
  | typeof ADDRESS_INCOMPLETE;

const ADDRESS_INCOMPLETE = {
  error: "company_address_incomplete",
  message:
    "Nothing was saved. You've already given out W-2s, so your business address can't be left incomplete. Fill in address line 1, city, state, ZIP and country, then save again.",
} as const;

/** Shown by a page from before this code; the page of this release asks instead. */
const PAGE_OUT_OF_DATE =
  "Nothing was saved. This page is out of date. Reload it, then make your change and save again.";

const isBlank = (value: unknown) =>
  value === undefined || value === null || (typeof value === "string" && value.trim() === "");

/**
 * The refusal of a body whose only fault is an address left empty or partly
 * empty, while a W-2 of a year not filed was given out; else null. `issues` are
 * the paths the body schema objects to.
 */
export async function addressLeftOut(
  db: Pick<Db, "select">,
  body: unknown,
  issues: readonly { path: readonly PropertyKey[] }[],
): Promise<typeof ADDRESS_INCOMPLETE | null> {
  const address = (body as { address?: unknown } | null)?.address;
  const blank = issues.every(({ path: [first, field] }) => {
    if (first !== "address") return false;
    return isBlank(
      field === undefined ? address : (address as Record<PropertyKey, unknown>)[field],
    );
  });
  return blank && anyOpen(await w2sGiven(db)) ? ADDRESS_INCOMPLETE : null;
}

/** A part of the address that the forms need is missing or only spaces. */
function isIncomplete(address: unknown): boolean {
  const { line1, city, state, zip, country } = (address ?? {}) as Record<string, unknown>;
  return [line1, city, state, zip, country].some(isBlank);
}

/** What a save is about to change, read under the lock. */
interface Plan {
  given: W2sGiven[];
  /** A W-2 of a year not filed is out, and the save would leave no complete address, sent or not. */
  noAddress: boolean;
  einChanged: boolean;
  /** null: the EIN needs no reason. */
  askEin: { status: EinStatus } | null;
  employer: EmployerChange;
  /** The id of the newest profile save, 0 if none. */
  revision: number;
  /** The time of this save, in the database's own text: after any wait for the lock. */
  at: string;
}

const employerIn = (row: Pick<CompanyRow, "legalName" | "address">): Employer => ({
  name: row.legalName,
  address: asAddress(row.address),
});

async function planSave(
  tx: Tx,
  before: CompanyRow,
  { legalName, address, ein }: CompanyProfileInput,
  key: string,
): Promise<Plan> {
  const given = await w2sGiven(tx);
  const [facts] = await tx
    .select({
      at: sql<string>`clock_timestamp()::text`,
      revision: sql<number>`(SELECT coalesce(max(a.id), 0)::int FROM audit_events a
        WHERE a.action = 'company.update')`,
    })
    .from(company)
    .limit(1);
  if (!facts) throw new CompanyWriteError();
  const einChanged = ein !== undefined && isNewEin(before.ein, ein, key);
  const nextAddress = address ?? before.address;
  const after = employerIn({ legalName, address: nextAddress });
  return {
    ...facts,
    given,
    noAddress: anyOpen(given) && isIncomplete(nextAddress),
    einChanged,
    askEin: einChanged && anyOpen(given) ? { status: einStatus(before.ein, key) } : null,
    employer: await employerChange(tx, employerIn(before), after, given),
  };
}

/** Why the save can't go through as sent, or the reasons to record with it. */
function checkPlan(
  { given: w2sGiven, noAddress, askEin, employer, revision }: Plan,
  input: CompanyProfileInput,
): { refused: Refusal } | { reasons: EmployerReasons } {
  if (noAddress) return { refused: ADDRESS_INCOMPLETE };
  const { ask } = employer;
  const answers = input.employerChange;
  const wanted = askEin?.status === "readable" ? "typed_wrong" : "not_on_file";
  const einAnswered = askEin === null || input.einChangeReason === wanted;
  // Reasons given for another value than the one on file now say nothing about it.
  const stale = answers !== undefined && answers.revision !== revision;
  const reasons = neededReasons(ask, answers ?? {});
  if (einAnswered && !stale && reasons !== null) return { reasons };
  if (askEin !== null && !stale && ask.name === null && ask.address === null) {
    return { refused: { error: "ein_reason_required", einStatus: askEin.status, w2sGiven } };
  }
  return {
    refused: {
      error: "company_reasons_needed",
      message: PAGE_OUT_OF_DATE,
      ask: { revision, ein: askEin, ...ask },
      w2sGiven,
    },
  };
}

async function orWriteError<T>(query: PromiseLike<T>): Promise<T> {
  try {
    return await query;
  } catch {
    throw new CompanyWriteError();
  }
}

async function updateCompany(
  tx: Tx,
  id: number,
  set: Partial<typeof company.$inferInsert>,
): Promise<CompanyRow> {
  const [row] = await orWriteError(
    tx.update(company).set(set).where(eq(company.id, id)).returning(),
  );
  if (!row) throw new CompanyWriteError();
  return row;
}

/**
 * Save the profile; null when there is no company. The update, its audit row
 * and any W-2 contact change mail (the contact uses the company address)
 * commit together (F1, (j)(3)(vii)). The row is read FOR UPDATE, so two saves
 * compare against each other's result (R3-3).
 *
 * Every save takes FILING_CLOSE_LOCK first, as markFiled, releases and state
 * number saves do, so each sees the name, address and EIN before or after the
 * change. No employee lock is taken under it.
 */
export async function saveCompanyProfile(
  db: Db,
  config: AppConfig,
  input: CompanyProfileInput,
  actorId: string,
) {
  const key = config.encryptionKey;
  const { legalName, address, ein } = input;
  return db.transaction(async (tx) => {
    await tx.execute(FILING_CLOSE_LOCK);
    const [before] = await tx.select().from(company).limit(1).for("update");
    if (!before) return null;
    const plan = await planSave(tx, before, input, key);
    const checked = checkPlan(plan, input);
    if ("refused" in checked) return checked;

    const { einChanged, employer } = plan;
    const at = sql`${plan.at}::timestamptz`;
    const after = await updateCompany(tx, before.id, {
      legalName,
      ...(address === undefined ? {} : { address }),
      ...(ein === undefined
        ? {}
        : { ein: await changeEin(tx, key, before.ein, normalizeEin(ein), at) }),
    });
    // MASKED before/after only — the plaintext EIN never lands in audit_events.
    // `einMasked` means the number changed: einInForceOn reads it so.
    const masked = (row: CompanyRow) => ({
      legalName: row.legalName,
      address: row.address,
      ...(einChanged ? { einMasked: maskLast4(row.ein, key) } : {}),
    });
    await orWriteError(
      tx.insert(auditEvents).values({
        actorId,
        action: "company.update",
        entity: "company",
        entityId: String(before.id),
        before: masked(before),
        after: {
          ...masked(after),
          ...(plan.askEin ? { einChangeReason: input.einChangeReason } : {}),
          ...(employer.marked ? { employerChange: checked.reasons } : {}),
        },
        createdAt: at,
      }),
    );
    await orWriteError(notifyIfContactAddressChanged(tx, config, before, after));
    return {
      company: await companyView(tx, after, key),
      einChanged,
      employerChanged: employer.changed,
    };
  });
}
