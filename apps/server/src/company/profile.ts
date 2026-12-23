/**
 * The company profile (PUT and GET /api/admin/company): name, address and EIN.
 *
 * PAY-299: once a W-2 of a year that is not filed was given out, a different
 * EIN is saved only with a reason, because every W-2 that shows another EIN is
 * corrected. The refusal and the answer carry counts only, and the EIN masked.
 */

import { eq } from "drizzle-orm";
import { auditEvents, company } from "@payroll/db";
import type { AppConfig } from "../config.js";
import { maskLast4 } from "../crypto/field-encryption.js";
import type { Db } from "../db.js";
import { FILING_CLOSE_LOCK } from "../filings/shared.js";
import { notifyIfContactAddressChanged } from "../filings/w2-consent.js";
import type { Tx } from "../payroll/locks.js";
import { type W2sGiven, w2sGiven } from "../filings/w2-furnish.js";
import { changeEin, type EinStatus, einStatus, isNewEin } from "./w2-ein.js";

type CompanyRow = typeof company.$inferSelect;

export const EIN_CHANGE_REASONS = ["typed_wrong", "not_on_file"] as const;
type EinChangeReason = (typeof EIN_CHANGE_REASONS)[number];

export interface CompanyProfileInput {
  legalName: string;
  address?: Record<string, unknown> | undefined;
  ein?: string | undefined;
  einChangeReason?: EinChangeReason | undefined;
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

interface Refusal {
  einStatus: EinStatus;
  w2sGiven: W2sGiven[];
}

/** Whether a changed EIN needs a reason, and the refusal when the given one is not it. */
async function checkReason(
  tx: Tx,
  stored: string | null,
  reason: EinChangeReason | undefined,
  key: string,
): Promise<{ needed: boolean; refused?: Refusal }> {
  const given = await w2sGiven(tx);
  if (!given.some((g) => !g.filed && g.employees > 0)) return { needed: false };
  const status = einStatus(stored, key);
  const wanted = status === "readable" ? "typed_wrong" : "not_on_file";
  if (reason === wanted) return { needed: true };
  return { needed: true, refused: { einStatus: status, w2sGiven: given } };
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
 * A save with an EIN takes FILING_CLOSE_LOCK first, as markFiled, releases and
 * state number saves do, so each sees the EIN before or after the change. No
 * employee lock is taken under it.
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
    if (ein !== undefined) await tx.execute(FILING_CLOSE_LOCK);
    const [before] = await tx.select().from(company).limit(1).for("update");
    if (!before) return null;
    const einChanged = ein !== undefined && isNewEin(before.ein, ein, key);
    const reason = einChanged
      ? await checkReason(tx, before.ein, input.einChangeReason, key)
      : { needed: false };
    if (reason.refused) return { refused: reason.refused };

    const after = await updateCompany(tx, before.id, {
      legalName,
      ...(address === undefined ? {} : { address }),
      ...(ein === undefined
        ? {}
        : { ein: await changeEin(tx, key, before.ein, normalizeEin(ein)) }),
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
          ...(reason.needed ? { einChangeReason: input.einChangeReason } : {}),
        },
      }),
    );
    await orWriteError(notifyIfContactAddressChanged(tx, config, before, after));
    return { company: await companyView(tx, after, key), einChanged };
  });
}
