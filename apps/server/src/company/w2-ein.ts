/**
 * PAY-299: which EIN a W-2 shows (box b, and box 15 for the IL/NY default).
 *
 * A W-2's figures name their EIN by `einDigest`, the SHA-256 of that EIN's
 * stored ciphertext. No digest = the original EIN: the lowest row of w2_eins,
 * or the EIN on file while that table is empty (nothing was changed yet). A
 * filed year keeps the EIN it was filed with.
 *
 * Every function reads company.ein and w2_eins in ONE statement, so a change
 * is seen whole or not at all. Nothing is decrypted, logged or returned to a
 * caller outside the company and filings modules.
 */

import { createHash } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { company, taxFilings, w2Eins, w2FiledFigures } from "@payroll/db";
import { isEncrypted } from "../crypto/field-encryption.js";
import type { Db } from "../db.js";

type ReadDb = Pick<Db, "select">;

/** The EIN of a year's W-2s: its mark in the figures and its stored value. */
export interface W2Ein {
  /** null = the original EIN, or none. */
  digest: string | null;
  /** The stored (encrypted) value; null = box b is blank. */
  stored: string | null;
  /** Nobody can tell which EIN it is: the W-2s are on hold (ein_unreadable). */
  unknown?: true;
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

interface FiledEin {
  digest: string | null;
  status: string;
  ciphertext: string | null;
}

/** What one statement reads: the EIN on file, w2_eins by id, and the year's EIN as filed. */
interface EinState {
  onFile: string | null;
  rows: EinRow[];
  /** null: the year is not filed. "none": filed, without figures as filed. */
  filed: FiledEin | "none" | null;
}

function digestOf(stored: string): string {
  return createHash("sha256").update(stored, "utf8").digest("hex");
}

/** JSON is read as text, so the result does not depend on the driver's parsers. */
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
          'status', ${w2FiledFigures.einStatus}, 'ciphertext', ${w2FiledFigures.einCiphertext})::text
        FROM ${w2FiledFigures} JOIN ${taxFilings} ON ${eq(w2FiledFigures.filingId, taxFilings.id)}
        WHERE ${isYear}
        ORDER BY ${w2FiledFigures.revision} DESC, ${w2FiledFigures.employeeId} LIMIT 1)`,
    })
    .from(company)
    .limit(1);
  if (!row) return { onFile: null, rows: [], filed: null };
  const asFiled = row.filed === null ? "none" : (JSON.parse(row.filed) as FiledEin);
  return {
    // An empty string is no EIN (storedEin in state-ids.ts).
    onFile: row.onFile || null,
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
  const match = known.find((ct) => ct !== null && digestOf(ct) === digest);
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
  if (!isEncrypted(onFile)) return { digest: null, stored: null, unknown: true };
  return { digest: digestOf(onFile), stored: onFile };
}

/** The EIN of the W-2s of `year`: as filed once the W-2/W-3 is marked filed, else the one on file. */
export async function einOnW2s(db: ReadDb, year: number): Promise<W2Ein> {
  const state = await readState(db, year);
  if (state.filed === null) return onFileEin(state);
  const filed = state.filed === "none" ? null : state.filed;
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

/** The mark of the EIN on file now, whatever is filed. */
export async function currentEinDigest(db: ReadDb): Promise<string | null> {
  return onFileEin(await readState(db, null)).digest;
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
  const ofYear = await einOnW2s(db, year);
  if (ofYear.digest !== digest) return einByDigest(db, digest);
  if (ofYear.unknown) throw new W2EinUnknownError();
  return ofYear.stored;
}
