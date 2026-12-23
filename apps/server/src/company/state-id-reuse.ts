/**
 * PAY-294: find the ciphertext that already stands for a typed state account
 * number. The W-2 furnishing hash covers the digest of the stored ciphertext,
 * and every encryption of one number differs, so storing the same number
 * under a new ciphertext would correct W-2s that are already right.
 *
 * Candidates are decrypted for the compare and discarded: no value,
 * ciphertext or digest is logged or put in an error. One that is not in the
 * encrypted format is never used (decryptField passes plain text through),
 * and one that does not decrypt is skipped.
 */

import { and, desc, eq, gte, isNotNull, lt, sql } from "drizzle-orm";
import { w2FiledFigures, w2FurnishedFigures, w2Furnishings } from "@payroll/db";
import { decryptField } from "../crypto/field-encryption.js";
import type { Db } from "../db.js";
import { einOnFile } from "./w2-ein.js";

type ReadDb = Pick<Db, "select">;

/** True when the stored value decrypts to exactly `plain`; a decrypt failure is false. */
export function storesSameValue(stored: string, key: string, plain: string): boolean {
  try {
    return decryptField(stored, key) === plain;
  } catch {
    return false;
  }
}

/** The format company_state_ids_encrypted_check accepts, so a match can always be stored. */
const STORABLE = /^enc:v1:[A-Za-z0-9_-]{39,}$/;

/** A candidate counts only in the stored format: decryptField passes plain text through. */
function matches(candidate: string | null, key: string, plain: string): boolean {
  return candidate !== null && STORABLE.test(candidate) && storesSameValue(candidate, key, plain);
}

/** The frozen ciphertext of the state's entered number; null = none (blank or the EIN default). */
function stateCiphertext(
  table: typeof w2FurnishedFigures | typeof w2FiledFigures,
  stateCode: string,
) {
  return sql<string | null>`${table.box15Ciphertexts} ->> ${stateCode}::text`;
}

/** The state's ciphertext frozen next to the figures of a W-2, given or filed; any tax year. */
async function frozenCiphertexts(
  db: ReadDb,
  table: typeof w2FurnishedFigures | typeof w2FiledFigures,
  stateCode: string,
): Promise<(string | null)[]> {
  const ciphertext = stateCiphertext(table, stateCode);
  const rows = await db
    .select({ ciphertext })
    .from(table)
    .where(isNotNull(ciphertext))
    .orderBy(desc(table.id));
  return rows.map((r) => r.ciphertext);
}

/**
 * The stored ciphertext of `plain` for the state, or null: from the W-2s
 * given out, then the W-2s as filed (newest first), then `otherRows`, the
 * state's saved numbers for other start years.
 */
export async function findStoredCiphertext(
  db: ReadDb,
  key: string,
  stateCode: string,
  plain: string,
  otherRows: readonly string[],
): Promise<string | null> {
  const same = (c: string | null) => matches(c, key, plain);
  return (
    (await frozenCiphertexts(db, w2FurnishedFigures, stateCode)).find(same) ??
    (await frozenCiphertexts(db, w2FiledFigures, stateCode)).find(same) ??
    otherRows.find(same) ??
    null
  );
}

/**
 * How the W-2s given out show the EIN `plain` for the state, in tax years from
 * `fromYear` up to (not incl.) `untilYear`: true when the newest one that
 * shows it has it as an entered number, false when as the EIN default or when
 * none shows it. A copy with another number, a blank or an unreadable one
 * does not count, nor one on the default with an earlier EIN (PAY-299). Newest by furnishing: a W-2 that goes back to earlier
 * figures gets no new frozen row.
 */
export async function givenAsEnteredNumber(
  db: ReadDb,
  key: string,
  stateCode: string,
  plain: string,
  fromYear: number,
  untilYear: number | null,
): Promise<boolean> {
  const einDefaultPattern = JSON.stringify({
    stateLines: [{ state: stateCode, stateIdSource: "ein_default" }],
  });
  const copies = await db
    .select({
      ciphertext: stateCiphertext(w2FurnishedFigures, stateCode),
      onDefault: sql<boolean>`${w2FurnishedFigures.figures} @> ${einDefaultPattern}::jsonb`,
      einDigest: sql<string | null>`${w2FurnishedFigures.figures} ->> 'einDigest'`,
    })
    .from(w2Furnishings)
    .innerJoin(
      w2FurnishedFigures,
      and(
        eq(w2FurnishedFigures.employeeId, w2Furnishings.employeeId),
        eq(w2FurnishedFigures.taxYear, w2Furnishings.taxYear),
        eq(w2FurnishedFigures.hashVersion, w2Furnishings.hashVersion),
        eq(w2FurnishedFigures.boxesHash, w2Furnishings.boxesHash),
      ),
    )
    .where(
      and(
        gte(w2Furnishings.taxYear, fromYear),
        untilYear === null ? undefined : lt(w2Furnishings.taxYear, untilYear),
      ),
    )
    .orderBy(desc(w2Furnishings.id));
  const current = await einOnFile(db);
  const byDefault = (c: (typeof copies)[number]) =>
    c.onDefault && !current.unknown && c.einDigest === current.digest;
  const showsIt = copies.find((c) => byDefault(c) || matches(c.ciphertext, key, plain));
  return showsIt !== undefined && !byDefault(showsIt);
}
