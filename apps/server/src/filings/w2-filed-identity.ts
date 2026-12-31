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

import { and, asc, eq, gte, inArray } from "drizzle-orm";
import { auditEvents, changeRequests, company, employees, type w2FiledFigures } from "@payroll/db";
import type { SentEin } from "@payroll/shared";
import type { AppConfig } from "../config.js";
import { maskLast4 } from "../crypto/field-encryption.js";
import { EIN_FORMAT, openStored } from "../crypto/sealed-value.js";
import { einInForceOn, einOnFile, isNewEin, type W2Ein } from "../company/w2-ein.js";
import type { Db } from "../db.js";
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

/**
 * The stored value ready to keep, encrypted; null when nothing is on file.
 * W2BlockedError(code), no value in it, when it can't be read.
 */
function sealedValue(
  stored: string | null | undefined,
  format: RegExp,
  code: "ssn_unreadable" | "ein_unreadable",
  key: string,
): string | null {
  if (!stored) return null;
  const opened = openStored(stored, format, key);
  if (opened === null) throw new W2BlockedError([code]);
  return opened.ciphertext;
}

/** PAY-304: the EIN recorded as filed is not the one on file now. Masked, for the admin only. */
export interface EinAsFiledNotice {
  status: "different" | "missing" | "not_recorded";
  filedMasked: string | null;
  currentMasked: string | null;
}

/** `filed`: the recorded EIN; null = not known. Null when there is nothing to tell. */
function einNotice(
  filed: W2Ein | null,
  onFile: string | null | undefined,
  key: string,
): EinAsFiledNotice | null {
  const currentMasked = maskLast4(onFile, key);
  if (filed === null) return { status: "not_recorded", filedMasked: null, currentMasked };
  const current = onFile ? openStored(onFile, EIN_FORMAT, key) : null;
  if (current === null) return null;
  if (filed.stored === null) return { status: "missing", filedMasked: null, currentMasked };
  // By number: an older image can have encrypted the same EIN again.
  if (!isNewEin(filed.stored, current.plain, key)) return null;
  return { status: "different", filedMasked: maskLast4(filed.stored, key), currentMasked };
}

/** One change of an employee's SSN or legal name. */
export interface IdentityChange {
  employeeId: number;
  field: "ssn" | "name";
  at: Date;
}

const CHANGED_BY = {
  "employee.set_tax_id": ["ssn"],
  "employee.create": ["ssn", "name"],
} as const;

/**
 * The changes since `from`, from the audit log (direct edits, employees created
 * since) and the approved change requests. Values written past the app (an
 * import, direct SQL) leave no event and are not noticed here.
 */
export async function identityChanges(
  tx: Pick<Db, "select">,
  employeeIds: readonly number[],
  from: Date,
): Promise<IdentityChange[]> {
  if (employeeIds.length === 0) return [];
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
        inArray(auditEvents.action, Object.keys(CHANGED_BY)),
        inArray(auditEvents.entityId, employeeIds.map(String)),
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
  const edited = edits.flatMap(({ action, entityId, at }) =>
    CHANGED_BY[action as keyof typeof CHANGED_BY].map((field) => ({
      employeeId: Number(entityId),
      field,
      at,
    })),
  );
  const requested = requests.map(({ employeeId, type, at }) => ({
    employeeId,
    field: type === "tax_id" ? ("ssn" as const) : ("name" as const),
    at,
  }));
  return [...edited, ...requested].flatMap(({ at, ...c }) => (at === null ? [] : [{ ...c, at }]));
}

/** The fields changed on a company-local day after `filedOn`. */
interface ChangedSince {
  ssn: ReadonlySet<number>;
  name: ReadonlySet<number>;
}

/**
 * What changed after the filing date (identityChanges). A change on the filing
 * date itself counts as made before filing: the usual order is to fix the value,
 * then file. That is an accepted limit; the day is all we know.
 */
async function changedSince(
  tx: Tx,
  employeeIds: readonly number[],
  filedOn: string,
  appTz: string,
): Promise<ChangedSince> {
  // A later local day is always past this instant, in every time zone.
  const changes = await identityChanges(tx, employeeIds, new Date(`${filedOn}T00:00:00Z`));
  const later = changes.filter((c) => localDate(c.at, appTz) > filedOn);
  const who = (field: IdentityChange["field"]) =>
    new Set(later.filter((c) => c.field === field).map((c) => c.employeeId));
  return { ssn: who("ssn"), name: who("name") };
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
 * does, in every year. PAY-299: `ein` is the EIN in force on the filing date,
 * which the figures as filed must name too; null = not known (changed by an
 * earlier release), and the figures keep the one on file. The caller holds
 * FILING_CLOSE_LOCK in `tx`, so no EIN is saved meanwhile.
 *
 * PAY-304: with no EIN on that date and one on file now, only the owner knows
 * what box b showed: `askedMask` is then the masked EIN on file, and `sentEin`
 * their answer. Without one nothing may be recorded; the caller refuses.
 * "other" is recorded as not known, and the figures keep the EIN on file.
 */
export async function identitiesAsFiled(
  tx: Tx,
  config: Pick<AppConfig, "encryptionKey" | "appTz">,
  employeeIds: readonly number[],
  filedOn: string,
  sentEin: SentEin | undefined,
): Promise<{
  identities: Map<number, FiledIdentity>;
  ein: W2Ein | null;
  notice: EinAsFiledNotice | null;
  askedMask: string | null;
}> {
  const out = new Map<number, FiledIdentity>();
  if (employeeIds.length === 0)
    return { identities: out, ein: null, notice: null, askedMask: null };
  const people = await tx
    .select({ id: employees.id, legalName: employees.legalName, taxId: employees.taxId })
    .from(employees)
    .where(inArray(employees.id, [...employeeIds]))
    .orderBy(asc(employees.id))
    .for("share");
  const [employer] = await tx.select({ ein: company.ein }).from(company).limit(1).for("share");
  const changed = await changedSince(tx, employeeIds, filedOn, config.appTz);

  const key = config.encryptionKey;
  // Refuses an unreadable EIN on file, also when another one was in force.
  sealedValue(employer?.ein, EIN_FORMAT, "ein_unreadable", key);
  const inForce = await einInForceOn(tx, filedOn, config.appTz);
  const asked =
    inForce !== null && !inForce.unknown && inForce.stored === null && Boolean(employer?.ein);
  const shown = asked && sentEin && sentEin !== "none" ? await einOnFile(tx) : inForce;
  if (shown?.unknown) throw new W2BlockedError(["ein_unreadable"]);
  // What is recorded; null = not known. The figures show `shown`.
  const known = asked && sentEin === "other" ? null : shown;
  const ein = known
    ? filedEin(sealedValue(known.stored, EIN_FORMAT, "ein_unreadable", key))
    : EIN_UNKNOWN;
  for (const p of people) {
    const ssnValue = sealedValue(p.taxId, SSN, "ssn_unreadable", key);
    out.set(p.id, {
      legalName: changed.name.has(p.id) ? null : p.legalName,
      ...(changed.ssn.has(p.id) ? SSN_UNKNOWN : filedSsn(ssnValue)),
      ...ein,
    });
  }
  return {
    identities: out,
    ein: shown,
    notice: einNotice(known, employer?.ein, key),
    askedMask: asked ? maskLast4(employer?.ein, key) : null,
  };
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
