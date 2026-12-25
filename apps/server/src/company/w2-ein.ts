/**
 * PAY-299: which EIN a W-2 shows (box b, and box 15 for the IL/NY default).
 *
 * A W-2's figures name their EIN by `einDigest`, the SHA-256 of that EIN's
 * stored ciphertext. No digest = the original EIN: the lowest row of w2_eins,
 * or the EIN on file while that table is empty (nothing was changed yet). A
 * filed year keeps the EIN it was filed with.
 *
 * w2_eins is a timeline: `changeEin` adds a row for every change of the
 * number, also when it returns to an earlier EIN (its ciphertext again). An EIN
 * can be replaced but never cleared: the API takes nine digits or nothing.
 *
 * The readers take company.ein and w2_eins in ONE statement, so a change is
 * seen whole or not at all. Only einStatus, isNewEin and changeEin decrypt;
 * nothing is logged or returned to a caller outside the company and filings
 * modules.
 */

import { createHash } from "node:crypto";
import { asc, eq, type SQL, sql } from "drizzle-orm";
import { auditEvents, company, taxFilings, w2Eins, w2FiledFigures } from "@payroll/db";
import { encryptField } from "../crypto/field-encryption.js";
import { CIPHERTEXT, EIN_FORMAT, einDigits, openStored } from "../crypto/sealed-value.js";
import type { Db } from "../db.js";
import { localDate } from "../payroll/run-dates.js";

type ReadDb = Pick<Db, "select">;

/** The EIN of a year's W-2s: its mark in the figures and its stored value. */
export interface W2Ein {
  /** null = the original EIN, or none. */
  digest: string | null;
  /** The stored (encrypted) value; null = box b is blank. */
  stored: string | null;
  /** Nobody can tell which EIN it is: the W-2s are on hold (ein_unreadable). */
  unknown?: true;
  /** PAY-304: a filed year's states whose box 15 number was left blank when it was recorded. */
  filedBlankStates?: readonly string[];
}

/**
 * The company's stored (encrypted) EIN, or null when there is none. An empty
 * string is no EIN: the IL/NY default must never print blank digits. The one
 * place every box 15 path decides "has an EIN".
 */
export function storedEin(value: string | null | undefined): string | null {
  return value === undefined || value === null || value === "" ? null : value;
}

/** No stored EIN matches the figures. Fixed message: no value, digest or year. */
export class W2EinUnknownError extends Error {
  constructor() {
    super("the EIN of this W-2 is not known");
    this.name = "W2EinUnknownError";
  }
}

interface EinRow {
  status: string;
  ciphertext: string | null;
}

interface EinAsFiled {
  digest: string | null;
  status: string;
  ciphertext: string | null;
  filedBlankStates: string[];
}

/** What one statement reads: the EIN on file, w2_eins by id, and the year's EIN as filed. */
interface EinState {
  onFile: string | null;
  rows: EinRow[];
  /** null: the year is not filed. "none": filed, without figures as filed. */
  filed: EinAsFiled | "none" | null;
}

/** The mark of a stored value: SHA-256 hex of its ciphertext, never of plain text. */
export function digestOf(stored: string): string {
  return createHash("sha256").update(stored, "utf8").digest("hex");
}

/**
 * JSON is read as text, so the result does not depend on the driver's parsers.
 * filedBlankStates comes from revision 1: only recording the filing asks what
 * box 15 showed, and an earlier release can have written a later revision
 * without the blank. The inner query writes `tax_filings.id` by hand: drizzle
 * would print the column as "id" without its table, which there means
 * w2_filed_figures.id.
 */
async function readState(db: ReadDb, year: number | null): Promise<EinState> {
  const isYear = sql`${taxFilings.formType} = 'w2_w3' AND ${taxFilings.status} = 'filed' AND ${taxFilings.year} = ${year}::int`;
  const [row] = await db
    .select({
      onFile: company.ein,
      rows: sql<string>`(SELECT coalesce(json_agg(json_build_object(
          'status', ${w2Eins.status}, 'ciphertext', ${w2Eins.einCiphertext}) ORDER BY ${w2Eins.id}), '[]')::text
        FROM ${w2Eins})`,
      isFiled: sql<boolean>`EXISTS (SELECT 1 FROM ${taxFilings} WHERE ${isYear})`,
      filed: sql<string | null>`(SELECT json_build_object(
          'digest', ${w2FiledFigures.figures} ->> 'einDigest',
          'status', ${w2FiledFigures.einStatus}, 'ciphertext', ${w2FiledFigures.einCiphertext},
          'filedBlankStates', (SELECT coalesce(json_agg(DISTINCT l ->> 'state'), '[]')
            FROM w2_filed_figures f, jsonb_array_elements(f.figures -> 'stateLines') l
            WHERE f.filing_id = tax_filings.id AND f.revision = 1
              AND l ->> 'stateIdSource' IS NULL))::text
        FROM ${w2FiledFigures} JOIN ${taxFilings} ON ${eq(w2FiledFigures.filingId, taxFilings.id)}
        WHERE ${isYear}
        ORDER BY ${w2FiledFigures.revision} DESC, ${w2FiledFigures.employeeId} LIMIT 1)`,
    })
    .from(company)
    .limit(1);
  if (!row) return { onFile: null, rows: [], filed: null };
  const asFiled = row.filed === null ? "none" : (JSON.parse(row.filed) as EinAsFiled);
  return {
    onFile: storedEin(row.onFile),
    rows: JSON.parse(row.rows) as EinRow[],
    filed: row.isFiled ? asFiled : null,
  };
}

/** The stored EIN a digest names (null digest: the original). W2EinUnknownError when none does. */
function storedFor(state: EinState, digest: string | null): string | null {
  const [original] = state.rows;
  if (digest === null) {
    if (!original) return state.onFile;
    if (original.status === "unknown") throw new W2EinUnknownError();
    return original.ciphertext;
  }
  const known = [...state.rows.map((r) => r.ciphertext), state.onFile];
  const match = known.find((ct) => ct !== null && CIPHERTEXT.test(ct) && digestOf(ct) === digest);
  if (!match) throw new W2EinUnknownError();
  return match;
}

/** The EIN on file, as the W-2s of a year that is not filed show it. */
function onFileEin({ onFile, rows }: EinState): W2Ein {
  const [original] = rows;
  if (!original || onFile === null || onFile === original.ciphertext) {
    return { digest: null, stored: onFile };
  }
  // A digest of plain text could be reversed by trying every EIN: never hash one.
  if (!CIPHERTEXT.test(onFile)) return { digest: null, stored: null, unknown: true };
  return { digest: digestOf(onFile), stored: onFile };
}

/** The EIN of the W-2s of the year `state` was read for. */
function einOfYear(state: EinState): W2Ein {
  if (state.filed === null) return onFileEin(state);
  const filed = state.filed === "none" ? null : state.filed;
  const ein = ofYearEin(state, filed);
  return filed?.filedBlankStates.length
    ? { ...ein, filedBlankStates: filed.filedBlankStates }
    : ein;
}

/** The EIN of a filed year; `filed` null = filed without figures. */
function ofYearEin(state: EinState, filed: EinAsFiled | null): W2Ein {
  const digest = filed?.digest ?? null;
  if (filed?.status === "recorded") return { digest, stored: filed.ciphertext };
  if (filed?.status === "missing") return { digest, stored: null };
  try {
    return { digest, stored: storedFor(state, digest) };
  } catch (err) {
    if (!(err instanceof W2EinUnknownError)) throw err;
    return { digest, stored: null, unknown: true };
  }
}

/** The EIN of the W-2s of `year`: as filed once the W-2/W-3 is marked filed, else the one on file. */
export async function einOnW2s(db: ReadDb, year: number): Promise<W2Ein> {
  return einOfYear(await readState(db, year));
}

/** PAY-304: `year` is filed and recorded as "we don't know which EIN was sent". */
export async function einNotRecorded(db: ReadDb, year: number): Promise<boolean> {
  const { filed } = await readState(db, year);
  return filed !== null && filed !== "none" && filed.status === "not_recorded";
}

/** The EIN on file now, whatever is filed. */
export async function einOnFile(db: ReadDb): Promise<W2Ein> {
  return onFileEin(await readState(db, null));
}

/** The stored EIN a digest names, or null for no EIN. W2EinUnknownError when nobody can tell. */
export async function einByDigest(db: ReadDb, digest: string | null): Promise<string | null> {
  return storedFor(await readState(db, null), digest);
}

/**
 * The stored EIN of a W-2 of `year` whose figures carry `digest`: the year's
 * own EIN when they agree (so a year filed without one stays blank after one
 * is added), else the EIN the digest names.
 */
export async function einOfFigures(
  db: ReadDb,
  year: number,
  digest: string | null,
): Promise<string | null> {
  const state = await readState(db, year);
  const ofYear = einOfYear(state);
  // An unknown EIN of the year says nothing about a W-2 that names its own.
  if (ofYear.digest !== digest || ofYear.unknown) return storedFor(state, digest);
  return ofYear.stored;
}

// ---------------------------------------------------------------------------
// The timeline
// ---------------------------------------------------------------------------

interface EinChange {
  id: number;
  status: string;
  ciphertext: string | null;
  at: Date;
}

async function timeline(db: ReadDb): Promise<EinChange[]> {
  return db
    .select({
      id: w2Eins.id,
      status: w2Eins.status,
      ciphertext: w2Eins.einCiphertext,
      at: w2Eins.createdAt,
    })
    .from(w2Eins)
    .orderBy(asc(w2Eins.id));
}

/** The EIN saves in the audit log; `recorded`: written together with a row of w2_eins. */
async function einSaves(db: ReadDb): Promise<{ at: Date; recorded: boolean }[]> {
  const saves = await db
    .select({
      at: auditEvents.createdAt,
      recorded: sql<boolean>`EXISTS (SELECT 1 FROM w2_eins e WHERE e.created_at = ${auditEvents}.created_at)`,
    })
    .from(auditEvents)
    .where(sql`${auditEvents.action} = 'company.update' AND ${auditEvents.after} ? 'einMasked'`);
  return saves.flatMap(({ at, recorded }) => (at === null ? [] : [{ at, recorded }]));
}

/**
 * The EIN in force on the filing date `filedOn`: the last change on or before
 * that company-local day (a change on the day itself counts as made before
 * filing), else the original. Null when an earlier release changed it since
 * and kept no record at all; `unknown` when such a change makes the answer
 * uncertain. The caller holds FILING_CLOSE_LOCK and the company row.
 */
export async function einInForceOn(
  db: ReadDb,
  filedOn: string,
  timeZone: string,
): Promise<W2Ein | null> {
  const later = (at: Date) => localDate(at, timeZone) > filedOn;
  // Before the log, so a save in between shows up in it.
  const onFile = await einOnFile(db);
  const saves = await einSaves(db);
  if (!saves.some((s) => later(s.at))) return onFile;
  const rows = await timeline(db);
  const [original, ...changes] = rows;
  if (!original) return null;
  const inForce = changes.filter((c) => !later(c.at)).at(-1);
  // A save without a row between the last thing we know and the filing date
  // (or, before the first change, between the filing date and that change).
  const uncertain = saves.some(
    (s) =>
      !s.recorded &&
      (inForce ? s.at > inForce.at && !later(s.at) : later(s.at) && s.at < original.at),
  );
  const { ciphertext } = inForce ?? original;
  if (uncertain || (!inForce && original.status === "unknown")) {
    return { digest: null, stored: null, unknown: true };
  }
  const named = ciphertext !== null && ciphertext !== original.ciphertext;
  return { digest: named ? digestOf(ciphertext) : null, stored: ciphertext };
}

/**
 * The marks (null: the original EIN) of the EINs put on file after `year` was
 * filed on the company-local day `filedOn`. When the EIN as filed came back
 * later, only what followed its last return counts: before that, SSA and the
 * company agree again and a copy with another EIN is wrong.
 */
export async function einsAfterFiling(
  db: ReadDb,
  year: number,
  filedOn: string,
  timeZone: string,
): Promise<Set<string | null>> {
  const [original, ...changes] = await timeline(db);
  const later = changes.filter((c) => localDate(c.at, timeZone) > filedOn);
  if (later.length === 0) return new Set();
  const filed = (await einOnW2s(db, year)).stored;
  const since = later.slice(later.map((c) => c.ciphertext).lastIndexOf(filed) + 1);
  return new Set(
    since.flatMap(({ ciphertext }) => {
      if (ciphertext === null) return [];
      return [ciphertext === original?.ciphertext ? null : digestOf(ciphertext)];
    }),
  );
}

export type EinStatus = "readable" | "missing" | "unreadable";

export function einStatus(stored: string | null | undefined, key: string): EinStatus {
  const ein = storedEin(stored);
  if (ein === null) return "missing";
  return openStored(ein, EIN_FORMAT, key) === null ? "unreadable" : "readable";
}

/** True when `typed` is not the number on file, or when nobody can tell. */
export function isNewEin(stored: string | null | undefined, typed: string, key: string): boolean {
  const ein = storedEin(stored);
  const opened = ein === null ? null : openStored(ein, EIN_FORMAT, key);
  return opened === null || einDigits(opened.plain) !== einDigits(typed);
}

/** Fixed message: a drizzle query error carries its parameters (ciphertexts). */
class EinWriteError extends Error {
  constructor() {
    super("the EIN could not be saved");
    this.name = "EinWriteError";
  }
}

type NewRow = Pick<typeof w2Eins.$inferInsert, "status" | "einCiphertext">;

type Recorded = (ein: string) => string | undefined;

/**
 * The rows owed for the EIN on file before it changes: the original at the
 * first change; later, one an earlier image saved during a rollback (W-2s may
 * name it).
 */
function rowsForOnFile(
  stored: string | null,
  known: readonly string[],
  isFirst: boolean,
  recorded: Recorded,
  key: string,
): NewRow[] {
  const opened = stored === null ? null : openStored(stored, EIN_FORMAT, key);
  if (isFirst) {
    if (stored === null) return [{ status: "missing", einCiphertext: null }];
    if (opened === null) return [{ status: "unknown", einCiphertext: null }];
    return [{ status: "recorded", einCiphertext: opened.ciphertext }];
  }
  if (stored === null || opened === null) return [];
  const current = CIPHERTEXT.test(stored) ? stored : (recorded(opened.plain) ?? opened.ciphertext);
  return known.includes(current) ? [] : [{ status: "recorded", einCiphertext: current }];
}

/**
 * The value to store as company.ein for the EIN `typed` (XX-XXXXXXX), after
 * recording a change in w2_eins. One EIN keeps one ciphertext, so W-2s that
 * show it stay the same when it comes back. The caller holds FILING_CLOSE_LOCK
 * and the company row, and passes the value on file. `at`: the time of the audit
 * event of the same save; einSaves finds the row by it.
 */
export async function changeEin(
  tx: Pick<Db, "select" | "insert">,
  key: string,
  onFile: string | null | undefined,
  typed: string,
  at?: SQL,
): Promise<string> {
  const stored = storedEin(onFile);
  const before = await timeline(tx);
  const known = before.flatMap((r) => (r.ciphertext === null ? [] : [r.ciphertext]));
  const recorded: Recorded = (ein) => known.find((ct) => !isNewEin(ct, ein, key));
  if (stored !== null && !isNewEin(stored, typed, key)) {
    return CIPHERTEXT.test(stored) ? stored : (recorded(typed) ?? encryptField(typed, key));
  }
  const ciphertext = recorded(typed) ?? encryptField(typed, key);
  const rows = rowsForOnFile(stored, known, before.length === 0, recorded, key);
  rows.push({ status: "recorded", einCiphertext: ciphertext });
  try {
    await tx.insert(w2Eins).values(at ? rows.map((r) => ({ ...r, createdAt: at })) : rows);
  } catch {
    throw new EinWriteError();
  }
  return ciphertext;
}
