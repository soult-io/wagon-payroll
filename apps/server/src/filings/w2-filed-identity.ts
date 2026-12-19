/**
 * PAY-291: who each filed W-2 was for — the employee's legal name and SSN and
 * the employer's EIN, as filed (columns of w2_filed_figures).
 *
 * A Form W-2c asks for the previously reported SSN and name, a Form W-3c for
 * the originally reported EIN, but admin edits overwrite all three. They are
 * kept when the W-2/W-3 is marked filed. "None on file when filed" (missing)
 * and "we do not know" (not_recorded) are different answers on a W-2c, so
 * each value carries its status.
 *
 * SSN and EIN are stored encrypted; a value is decrypted here only to check
 * its format and is then discarded. Nothing here is logged, hashed or
 * returned to a caller outside the filings modules.
 */

import { and, asc, eq, gte, inArray, sql } from "drizzle-orm";
import { auditEvents, changeRequests, company, employees, type w2FiledFigures } from "@payroll/db";
import type { AppConfig } from "../config.js";
import { decryptField, encryptField } from "../crypto/field-encryption.js";
import type { Tx } from "../payroll/locks.js";
import { localDate } from "../payroll/run-dates.js";
import { W2BlockedError } from "./annual.js";

export type FiledIdentity = Pick<
  typeof w2FiledFigures.$inferSelect,
  "legalName" | "ssnStatus" | "ssnCiphertext" | "einStatus" | "einCiphertext"
>;

type FiledSsn = Pick<FiledIdentity, "ssnStatus" | "ssnCiphertext">;
type FiledEin = Pick<FiledIdentity, "einStatus" | "einCiphertext">;

const SSN_UNKNOWN: FiledSsn = { ssnStatus: "not_recorded", ssnCiphertext: null };
const EIN_UNKNOWN: FiledEin = { einStatus: "not_recorded", einCiphertext: null };

/** Nothing is known about what was filed. */
const IDENTITY_UNKNOWN: FiledIdentity = { legalName: null, ...SSN_UNKNOWN, ...EIN_UNKNOWN };

const SSN = /^\d{3}-?\d{2}-?\d{4}$/;
const EIN = /^\d{2}-?\d{7}$/;
/** The form encryptField writes (and the column CHECK accepts). */
const CIPHERTEXT = /^enc:v1:[A-Za-z0-9_-]{50,}$/;

/**
 * The stored value ready to keep: its own ciphertext, or a legacy plaintext
 * value encrypted now. null when nothing is on file. decryptField passes any
 * unprefixed text through, so the format check is what refuses a damaged
 * value: W2BlockedError(code), no value in it.
 */
function sealedValue(
  stored: string | null | undefined,
  format: RegExp,
  code: "ssn_unreadable" | "ein_unreadable",
  key: string,
): string | null {
  if (!stored) return null;
  let plain: string;
  try {
    plain = decryptField(stored, key);
  } catch {
    throw new W2BlockedError([code]);
  }
  if (!format.test(plain)) throw new W2BlockedError([code]);
  return CIPHERTEXT.test(stored) ? stored : encryptField(plain, key);
}

/** The fields changed on a company-local day after `filedOn`. */
interface ChangedSince {
  ssn: ReadonlySet<number>;
  name: ReadonlySet<number>;
  ein: boolean;
}

/**
 * What changed after the filing date, from the audit log (direct edits,
 * employees created since) and the approved change requests. A change on the
 * filing date itself counts as made before filing: the usual order is to fix
 * the value, then file. That is an accepted limit; the day is all we know.
 * Values written past the app (an import, direct SQL) leave no event and are
 * not noticed here.
 */
async function changedSince(
  tx: Tx,
  employeeIds: readonly number[],
  filedOn: string,
  appTz: string,
): Promise<ChangedSince> {
  // A later local day is always past this instant, in every time zone.
  const from = new Date(`${filedOn}T00:00:00Z`);
  const later = (at: Date | null) => at !== null && localDate(at, appTz) > filedOn;
  const edits = await tx
    .select({
      action: auditEvents.action,
      entityId: auditEvents.entityId,
      at: auditEvents.createdAt,
    })
    .from(auditEvents)
    .where(
      and(
        gte(auditEvents.createdAt, from),
        sql`(${auditEvents.action} IN ('employee.set_tax_id', 'employee.create')
          OR (${auditEvents.action} = 'company.update' AND ${auditEvents.after} ? 'einMasked'))`,
      ),
    );
  const requests = await tx
    .select({
      employeeId: changeRequests.employeeId,
      type: changeRequests.requestType,
      at: changeRequests.appliedAt,
    })
    .from(changeRequests)
    .where(
      and(
        inArray(changeRequests.employeeId, [...employeeIds]),
        inArray(changeRequests.requestType, ["tax_id", "legal_name"]),
        eq(changeRequests.status, "approved"),
        gte(changeRequests.appliedAt, from),
      ),
    );
  const ssn = new Set<number>();
  const name = new Set<number>();
  let ein = false;
  for (const e of edits.filter((x) => later(x.at))) {
    const employeeId = Number(e.entityId);
    switch (e.action) {
      case "company.update":
        ein = true;
        break;
      case "employee.set_tax_id":
        ssn.add(employeeId);
        break;
      case "employee.create":
        ssn.add(employeeId);
        name.add(employeeId);
        break;
    }
  }
  for (const r of requests.filter((x) => later(x.at))) {
    (r.type === "tax_id" ? ssn : name).add(r.employeeId);
  }
  return { ssn, name, ein };
}

function filedSsn(ciphertext: string | null): FiledSsn {
  return ciphertext === null
    ? { ssnStatus: "missing", ssnCiphertext: null }
    : { ssnStatus: "recorded", ssnCiphertext: ciphertext };
}

function filedEin(ciphertext: string | null): FiledEin {
  return ciphertext === null
    ? { einStatus: "missing", einCiphertext: null }
    : { einStatus: "recorded", einCiphertext: ciphertext };
}

/**
 * The identities of a W-2/W-3 being marked filed, by employee. The rows are
 * share-locked BEFORE the changes are read: an edit either waits for this
 * filing or is already visible in the log. A missing SSN or EIN does not
 * refuse the filing (it can lawfully be "Applied For"); an unreadable one
 * does, in every year. The caller holds FILING_CLOSE_LOCK in `tx`.
 */
export async function identitiesAsFiled(
  tx: Tx,
  config: Pick<AppConfig, "encryptionKey" | "appTz">,
  employeeIds: readonly number[],
  filedOn: string,
): Promise<Map<number, FiledIdentity>> {
  const out = new Map<number, FiledIdentity>();
  if (employeeIds.length === 0) return out;
  const people = await tx
    .select({ id: employees.id, legalName: employees.legalName, taxId: employees.taxId })
    .from(employees)
    .where(inArray(employees.id, [...employeeIds]))
    .orderBy(asc(employees.id))
    .for("share");
  const [employer] = await tx.select({ ein: company.ein }).from(company).limit(1).for("share");
  const changed = await changedSince(tx, employeeIds, filedOn, config.appTz);

  const key = config.encryptionKey;
  const einValue = sealedValue(employer?.ein, EIN, "ein_unreadable", key);
  const ein = changed.ein ? EIN_UNKNOWN : filedEin(einValue);
  for (const p of people) {
    const ssnValue = sealedValue(p.taxId, SSN, "ssn_unreadable", key);
    out.set(p.id, {
      legalName: changed.name.has(p.id) ? null : p.legalName,
      ...(changed.ssn.has(p.id) ? SSN_UNKNOWN : filedSsn(ssnValue)),
      ...ein,
    });
  }
  return out;
}

/**
 * The identities of a corrected worksheet, from the filing's earlier rows
 * (newest revision first). A correction fixes our record of the return; it
 * does not change who the return named, and today's values may be newer. So
 * the name and SSN come from the newest revision that holds the employee, the
 * EIN from the latest revision, and what is not there stays unknown.
 */
export function identitiesCarriedForward(
  earlier: readonly (FiledIdentity & { employeeId: number })[],
  employeeIds: readonly number[],
): Map<number, FiledIdentity> {
  const latest = earlier[0];
  const ein: FiledEin = latest
    ? { einStatus: latest.einStatus, einCiphertext: latest.einCiphertext }
    : EIN_UNKNOWN;
  return new Map(
    employeeIds.map((id) => {
      const held = earlier.find((r) => r.employeeId === id) ?? IDENTITY_UNKNOWN;
      const { legalName, ssnStatus, ssnCiphertext } = held;
      return [id, { legalName, ssnStatus, ssnCiphertext, ...ein }];
    }),
  );
}

/** Audit counts of a filing's identities: rows, and rows with anything unknown. */
export interface IdentityCounts {
  employees: number;
  incomplete: number;
}

export function identityCounts(identities: Iterable<FiledIdentity>): IdentityCounts {
  const all = [...identities];
  const unknown = all.filter(
    (i) => i.legalName === null || i.ssnStatus === "not_recorded" || i.einStatus === "not_recorded",
  );
  return { employees: all.length, incomplete: unknown.length };
}
