/**
 * PAY-317: which recorded copy is the W-2 as it was filed. The furnishing row
 * says that a copy was handed over; the audit event
 * `w2_furnishing.given_as_filed`, written with it, names the row, the revision
 * of the filing and the print. Such a copy keeps the name, SSN, EIN and mark it
 * was printed with.
 *
 * A record that can't be used for any reason holds that employee's W-2
 * (`unverified`): it is never printed with another name, SSN or mark instead.
 *
 * Imports nothing from annual.ts, which reads it. A log line carries fixed text
 * and an error class only.
 */

import { and, desc, eq, inArray } from "drizzle-orm";
import { auditEvents, taxFilings, w2FiledFigures } from "@payroll/db";
import { W2_CONSENT_GATE_FROM_TAX_YEAR } from "@payroll/shared";
import { asAddress, type Employer } from "../company/w2-employer.js";
import type { Db } from "../db.js";
import { isIsoDate, localDate } from "../payroll/run-dates.js";
import { errorClass } from "./shared.js";
import {
  type FurnishingRow,
  furnishingRows,
  furnishingRowsByEmployee,
  isInHand,
  latestRow,
} from "./w2-furnish-core.js";

type ReadDb = Pick<Db, "select">;

export const PRINTED_AS_FILED = "w2_furnishing.printed_as_filed";
export const GIVEN_AS_FILED = "w2_furnishing.given_as_filed";
export const REPRINTED_AS_FILED = "w2_furnishing.reprinted_as_filed";

export interface AsFiledLink {
  employeeId: number;
  taxYear: number;
  revision: number;
  furnishingId: number;
  printId: number;
  boxesHash: string;
  corrected: boolean;
  /** ISO dates; "" when it is unverified. */
  handedOn: string;
  addressAsOf: string;
  /** The time of the print; null when it is unverified. An address saved later isn't on the copy. */
  printedAt: Date | null;
  /** Box c the owner confirmed; absent = the year's box c as filed. */
  employerShown?: Employer;
  /** The record can't be read, or the row, the filing and the print don't agree: the W-2 is on hold. */
  unverified?: true;
}

/** Fixed message: a payload holds what the owner confirmed, never shown in an error. */
class AsFiledRecordError extends Error {
  constructor() {
    super("the record of a W-2 as filed could not be read");
    this.name = "AsFiledRecordError";
  }
}

// ---------------------------------------------------------------------------
// The payloads
// ---------------------------------------------------------------------------

/** What a print event says. */
export interface PrintRecord {
  taxYear: number;
  revision: number;
  corrected: boolean;
  addressAsOf: string;
  employerShown?: Employer;
}

/** Fixed message, no cause: a drizzle query error carries its parameters. */
export class AsFiledWriteError extends Error {
  constructor() {
    super("the W-2 as filed could not be recorded");
    this.name = "AsFiledWriteError";
  }
}

type AsFiledAction = typeof PRINTED_AS_FILED | typeof GIVEN_AS_FILED | typeof REPRINTED_AS_FILED;

/** Writes one of the three events; returns its id. Never an SSN, EIN, number, amount or hash. */
export async function writeAsFiledEvent(
  tx: Pick<Db, "insert">,
  e: { action: AsFiledAction; employeeId: number; actorId: string; after: object },
): Promise<number> {
  const { action, employeeId, actorId, after } = e;
  const [event] = await tx
    .insert(auditEvents)
    .values({
      actorId,
      action,
      entity: "employee",
      entityId: String(employeeId),
      before: null,
      after,
    })
    .returning({ id: auditEvents.id })
    .catch(() => {
      throw new AsFiledWriteError();
    });
  if (event === undefined) throw new AsFiledWriteError();
  return Number(event.id);
}

type Payload = Record<string, unknown>;

function payloadOf(value: unknown): Payload {
  if (value === null || typeof value !== "object") throw new AsFiledRecordError();
  return value as Payload;
}

function positive(value: unknown): number {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return value;
  throw new AsFiledRecordError();
}

function isoDate(value: unknown): string {
  if (typeof value === "string" && isIsoDate(value)) return value;
  throw new AsFiledRecordError();
}

function employerIn(value: unknown): Employer {
  const { name, address } = payloadOf(value);
  const read = asAddress(address);
  if (typeof name !== "string" || (address !== null && read === null))
    throw new AsFiledRecordError();
  return { name, address: read };
}

function printRecordOf(after: unknown): PrintRecord {
  const p = payloadOf(after);
  if (typeof p.corrected !== "boolean") throw new AsFiledRecordError();
  return {
    taxYear: positive(p.taxYear),
    revision: positive(p.revision),
    corrected: p.corrected,
    addressAsOf: isoDate(p.addressAsOf),
    ...(p.employerShown === undefined ? {} : { employerShown: employerIn(p.employerShown) }),
  };
}

function givenRecordOf(after: unknown) {
  const p = payloadOf(after);
  return {
    taxYear: positive(p.taxYear),
    revision: positive(p.revision),
    furnishingId: positive(p.furnishingId),
    printId: positive(p.printId),
    handedOn: isoDate(p.handedOn),
  };
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export type FiledRow = typeof w2FiledFigures.$inferSelect;

/** Every row of these employees (null: of everybody) in the year's filing, newest revision first. */
export async function filedRowsOf(
  db: ReadDb,
  employeeIds: readonly number[] | null,
  taxYear: number,
): Promise<FiledRow[]> {
  if (employeeIds?.length === 0) return [];
  const rows = await db
    .select({ row: w2FiledFigures })
    .from(w2FiledFigures)
    .innerJoin(taxFilings, eq(w2FiledFigures.filingId, taxFilings.id))
    .where(
      and(
        eq(taxFilings.formType, "w2_w3"),
        eq(taxFilings.status, "filed"),
        eq(taxFilings.year, taxYear),
        ...(employeeIds ? [inArray(w2FiledFigures.employeeId, [...employeeIds])] : []),
      ),
    )
    .orderBy(desc(w2FiledFigures.revision));
  return rows.map((r) => r.row);
}

export interface PrintEvent extends PrintRecord {
  id: number;
  employeeId: number;
  actorId: string;
  at: Date;
}

/** `read()`, or null (logged) when the payload can't be read. */
function readable<T>(read: () => T): T | null {
  try {
    return read();
  } catch (err) {
    console.error(`[filings] W-2 as filed: a record could not be read (${errorClass(err)})`);
    return null;
  }
}

/** The prints of these employees' W-2s as filed for the year, oldest first; one that can't be read is none. */
export async function printEventsOf(
  db: ReadDb,
  employeeIds: readonly number[],
  taxYear: number,
): Promise<PrintEvent[]> {
  const events = await eventsOf(db, PRINTED_AS_FILED, employeeIds);
  return events.flatMap(({ id, entityId, actorId, after, at }) => {
    const print = readable(() => printRecordOf(after));
    if (print === null || print.taxYear !== taxYear || at === null) return [];
    return [{ ...print, id: Number(id), employeeId: Number(entityId), actorId, at }];
  });
}

/**
 * The first day the copies of `print` can have been handed over: that of the first
 * print with this revision and mark, by any admin. `prints`: all of one employee-year.
 */
export function earliestDay(
  prints: readonly PrintEvent[],
  print: PrintEvent,
  timeZone: string,
): string {
  const alike = prints.filter(
    (p) => p.revision === print.revision && p.corrected === print.corrected,
  );
  return alike.map((p) => localDate(p.at, timeZone)).reduce((a, b) => (b < a ? b : a));
}

async function eventsOf(db: ReadDb, action: string, employeeIds: readonly number[]) {
  if (employeeIds.length === 0) return [];
  return db
    .select({
      id: auditEvents.id,
      entityId: auditEvents.entityId,
      actorId: auditEvents.actorId,
      after: auditEvents.after,
      at: auditEvents.createdAt,
    })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.action, action),
        eq(auditEvents.entity, "employee"),
        inArray(auditEvents.entityId, employeeIds.map(String)),
      ),
    )
    .orderBy(auditEvents.id);
}

type Given = ReturnType<typeof givenRecordOf>;

/** What the database holds about the copies of one employee-year. */
interface Copies {
  employeeId: number;
  taxYear: number;
  rows: readonly FurnishingRow[];
  prints: readonly PrintEvent[];
  filed: readonly FiledRow[];
}

/** The link of one event, with what its print recorded. */
function linkOf(given: Given, c: Copies): AsFiledLink {
  const { revision, furnishingId, printId, handedOn } = given;
  const row = c.rows.find((r) => r.id === furnishingId);
  const print = c.prints.find((p) => p.id === printId);
  const asFiled = c.filed.find((f) => f.revision === revision);
  const agrees =
    row?.method === "paper_handed" &&
    asFiled?.boxesHash === row.boxesHash &&
    asFiled.hashVersion === row.hashVersion &&
    print?.revision === revision;
  if (!agrees) return heldLink(c);
  return {
    employeeId: c.employeeId,
    taxYear: c.taxYear,
    revision,
    furnishingId,
    printId,
    boxesHash: row.boxesHash,
    corrected: print.corrected,
    handedOn,
    addressAsOf: print.addressAsOf,
    printedAt: print.at,
    ...(print.employerShown ? { employerShown: print.employerShown } : {}),
  };
}

/** A record that can't be used: it holds the last copy they got. */
function heldLink({ employeeId, taxYear, rows }: Copies): AsFiledLink {
  const last = latestRow(rows.filter(isInHand));
  return {
    employeeId,
    taxYear,
    revision: 0,
    furnishingId: last?.id ?? 0,
    printId: 0,
    boxesHash: last?.boxesHash ?? "",
    corrected: last?.corrected ?? false,
    handedOn: "",
    addressAsOf: "",
    printedAt: null,
    unverified: true,
  };
}

/** The event is of another year; one that names no year counts for all of them. */
function isOfOtherYear(after: unknown, taxYear: number): boolean {
  const year = (after as Payload | null)?.taxYear;
  return Number.isSafeInteger(year) && year !== taxYear;
}

/**
 * The link of each of these employees who has one: the newest, or an unverified
 * one as soon as any of their records can't be used.
 */
export async function linksOf(
  db: ReadDb,
  employeeIds: readonly number[],
  taxYear: number,
): Promise<Map<number, AsFiledLink>> {
  const out = new Map<number, AsFiledLink>();
  if (taxYear < W2_CONSENT_GATE_FROM_TAX_YEAR) return out;
  const events = (await eventsOf(db, GIVEN_AS_FILED, employeeIds)).filter(
    (e) => !isOfOtherYear(e.after, taxYear),
  );
  if (events.length === 0) return out;
  const ids = [...new Set(events.map((e) => Number(e.entityId)))];
  const furnished = await furnishingRowsByEmployee(db, ids, taxYear);
  const prints = await printEventsOf(db, ids, taxYear);
  const filed = await filedRowsOf(db, ids, taxYear);
  for (const e of events) {
    const employeeId = Number(e.entityId);
    if (out.get(employeeId)?.unverified) continue;
    const copies: Copies = {
      employeeId,
      taxYear,
      rows: furnished.get(employeeId) ?? [],
      prints: prints.filter((p) => p.employeeId === employeeId),
      filed: filed.filter((f) => f.employeeId === employeeId),
    };
    const given = readable(() => givenRecordOf(e.after));
    out.set(employeeId, given === null ? heldLink(copies) : linkOf(given, copies));
  }
  return out;
}

/**
 * Only those in force: the copy is the last one the employee got. One that
 * doesn't add up stays in force, so the W-2 is held instead of printed anew.
 */
export function linksInForce(
  links: ReadonlyMap<number, AsFiledLink>,
  rows: ReadonlyMap<number, readonly FurnishingRow[]>,
): Map<number, AsFiledLink> {
  return new Map(
    [...links].filter(([employeeId, link]) => {
      const last = latestRow((rows.get(employeeId) ?? []).filter(isInHand));
      return link.unverified || last?.id === link.furnishingId;
    }),
  );
}

/** The link in force of one employee, or null. */
export async function linkInForce(
  db: ReadDb,
  employeeId: number,
  taxYear: number,
): Promise<AsFiledLink | null> {
  const links = await linksOf(db, [employeeId], taxYear);
  if (links.size === 0) return null;
  const rows = new Map([[employeeId, await furnishingRows(db, employeeId, taxYear)]]);
  return linksInForce(links, rows).get(employeeId) ?? null;
}
