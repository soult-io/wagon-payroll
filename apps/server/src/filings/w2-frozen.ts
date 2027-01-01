/**
 * PAY-223: read one frozen W-2 version (w2_furnished_figures) and print its box
 * 15. Used for the versions list's PDFs (w2-versions.ts) and for a given W-2
 * that stays in force after its state number was left blank (w2-furnish.ts,
 * PAY-222 part 2). The figures and ciphertexts are proven equal to the row's
 * key before use; nothing is logged but an error class.
 */

import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { w2FurnishedFigures } from "@payroll/db";
import { assertW2Printable, W2FormTextError, type W2Input } from "@payroll/documents";
import {
  decryptFrozenStateId,
  EinUnreadableError,
  einDefaultId,
  StateIdUnreadableError,
} from "../company/state-ids.js";
import { einOfFigures, W2EinUnknownError } from "../company/w2-ein.js";
import { type Employer, employerOfCopy, employerOnW2s } from "../company/w2-employer.js";
import type { AppConfig } from "../config.js";
import type { Db } from "../db.js";
import { type Box15Resolver, type W2Identity, w2InputFromFigures } from "./annual.js";
import { errorClass } from "./shared.js";
import { type AsFiledLink, linksOf } from "./w2-as-filed-link.js";
import { W2BlockedError } from "./w2-boxes.js";
import {
  type FiledRow,
  yearFiledRows,
  type FrozenFigures,
  frozenFigures,
  furnishingRows,
  givenAt,
  hashVersionFor,
  type W2HashFigures,
  w2FiguresHash,
} from "./w2-furnish-core.js";

type ReadDb = Pick<Db, "select">;

/**
 * The version is not offered: unknown n, never posted (or furnished), not
 * frozen, or outside the window (employee). Fixed message; one body per
 * audience (employee 409 w2_not_available, admin 404 not_found).
 */
export class VersionNotAvailableError extends Error {
  constructor() {
    super("W-2 version not available");
    this.name = "VersionNotAvailableError";
  }
}

/**
 * The frozen figures failed the read-time integrity check (or a v1 row
 * carries a state line, S24-D5). Fixed message; employee 409
 * w2_not_available, admin 409 w2_version_unreadable.
 */
export class VersionUnreadableError extends Error {
  constructor() {
    super("W-2 version could not be read");
    this.name = "VersionUnreadableError";
  }
}

/** The internal cause of an integrity failure (its class is the only thing logged). */
class IntegrityCheckError extends Error {
  constructor() {
    super("integrity check failed");
    this.name = "IntegrityCheckError";
  }
}

/** A frozen version proven equal to its key: the figures and the entered-ID ciphertexts. */
export interface VerifiedVersion {
  figures: FrozenFigures;
  box15: Readonly<Record<string, string>>;
}

function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/**
 * Rebuild the canonical hash input from the stored figures: jsonb keeps no
 * key order, so frozenFigures copies the allowlist and type-checks every
 * amount. Throws on a malformed value, local lines (Spec 24 emits none), or
 * a v1 (2025) row with a state line or a second form (S24-D5).
 */
function storedFigures(stored: unknown, hashVersion: number): FrozenFigures {
  const f = stored as Partial<Record<keyof FrozenFigures, unknown>> | null;
  if (f === null || typeof f !== "object") throw new IntegrityCheckError();
  if (!Array.isArray(f.stateLines) || !Array.isArray(f.localLines) || f.localLines.length > 0) {
    throw new IntegrityCheckError();
  }
  const figures = frozenFigures(f as unknown as W2HashFigures);
  if (hashVersion === 1 && (figures.stateLines.length > 0 || figures.formCount !== 1)) {
    throw new IntegrityCheckError();
  }
  return figures;
}

/** The ciphertext of each entered line, each proven equal to its digest. */
function verifiedBox15(figures: FrozenFigures, stored: unknown): Record<string, string> {
  if (stored !== null && (typeof stored !== "object" || Array.isArray(stored))) {
    throw new IntegrityCheckError();
  }
  const cts = (stored ?? {}) as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const l of figures.stateLines) {
    if (l.stateIdSource !== "entered") continue;
    const ct = cts[l.state];
    if (typeof ct !== "string" || l.stateIdDigest === null || sha256Hex(ct) !== l.stateIdDigest) {
      throw new IntegrityCheckError();
    }
    out[l.state] = ct;
  }
  return out;
}

/**
 * The read-time integrity check: the stored figures re-hash to the row's key
 * under the year's hash version, and every entered ID's ciphertext matches
 * its digest. Throws on any mismatch or malformed value.
 */
export function verifyFrozen(
  row: { hashVersion: number; boxesHash: string; figures: unknown; box15Ciphertexts: unknown },
  employeeId: number,
  year: number,
): VerifiedVersion {
  if (row.hashVersion !== hashVersionFor(year)) throw new IntegrityCheckError();
  const figures = storedFigures(row.figures, row.hashVersion);
  if (w2FiguresHash(employeeId, year, figures) !== row.boxesHash) throw new IntegrityCheckError();
  return { figures, box15: verifiedBox15(figures, row.box15Ciphertexts) };
}

/** Load and verify the frozen row of `v`; VersionUnreadableError (logged) on failure. */
export async function loadVerified(
  db: ReadDb,
  employeeId: number,
  year: number,
  v: { hashVersion: number; boxesHash: string },
): Promise<VerifiedVersion> {
  const rows = await db
    .select({
      hashVersion: w2FurnishedFigures.hashVersion,
      boxesHash: w2FurnishedFigures.boxesHash,
      figures: w2FurnishedFigures.figures,
      box15Ciphertexts: w2FurnishedFigures.box15Ciphertexts,
    })
    .from(w2FurnishedFigures)
    .where(
      and(
        eq(w2FurnishedFigures.employeeId, employeeId),
        eq(w2FurnishedFigures.taxYear, year),
        eq(w2FurnishedFigures.hashVersion, v.hashVersion),
        eq(w2FurnishedFigures.boxesHash, v.boxesHash),
      ),
    )
    .limit(1);
  const row = rows[0];
  if (!row) throw new VersionNotAvailableError();
  try {
    return verifyFrozen(row, employeeId, year);
  } catch (err) {
    // Fixed text + error class only: no figure, hash, ciphertext or id.
    console.error(
      `[filings] W-2 version: frozen figures failed the integrity check (${errorClass(err)})`,
    );
    throw new VersionUnreadableError();
  }
}

/**
 * PAY-316: the number of W-2 forms of a given copy that frozenW2Input can
 * print, by the same checks; null: it can't be printed. Nothing is decrypted.
 */
export async function printableFormCount(
  db: ReadDb,
  employeeId: number,
  year: number,
  boxesHash: string,
): Promise<number | null> {
  try {
    const key = { hashVersion: hashVersionFor(year), boxesHash };
    const { figures } = await loadVerified(db, employeeId, year, key);
    await einOfFigures(db, year, figures.einDigest ?? null);
    return figures.formCount;
  } catch (err) {
    if (
      err instanceof VersionNotAvailableError ||
      err instanceof VersionUnreadableError ||
      err instanceof W2EinUnknownError
    ) {
      return null;
    }
    throw err;
  }
}

/**
 * Box 15 of a frozen version: the entered ID as posted (frozen ciphertext,
 * decrypted here), the version's own EIN for the IL/NY default, else blank.
 */
function frozenBox15(verified: VerifiedVersion, key: string): Box15Resolver {
  return async (_states, ein) => {
    const out = new Map<string, string | null>();
    for (const l of verified.figures.stateLines) {
      if (l.stateIdSource === "entered") {
        out.set(l.state, decryptFrozenStateId(verified.box15[l.state] as string, key));
      } else {
        out.set(l.state, l.stateIdSource === "ein_default" ? einDefaultId(ein, key) : null);
      }
    }
    return out;
  };
}

/** A number on one of two compared versions can't be read, so nobody can tell whether they are the same. */
export class NumbersUnreadableError extends Error {
  constructor() {
    super("W-2 state numbers could not be read");
    this.name = "NumbersUnreadableError";
  }
}

/**
 * PAY-303: `shown` prints the state numbers of `filed`, wherever `filed` has one.
 * For two versions that differ in nothing but how the numbers are stored: digits
 * typed by hand and the EIN used as the number can print the same. The decrypted
 * numbers stay in here: they are never returned, logged or stored, and an error
 * carries neither them nor its cause.
 */
export async function printsSameNumbers(
  deps: { db: ReadDb; config: AppConfig },
  year: number,
  shown: VerifiedVersion,
  filed: VerifiedVersion,
): Promise<boolean> {
  try {
    const ein = await einOfFigures(deps.db, year, filed.figures.einDigest ?? null);
    const printed = (v: VerifiedVersion) => frozenBox15(v, deps.config.encryptionKey)([], ein);
    const [online, asFiled] = [await printed(shown), await printed(filed)];
    return [...asFiled].every(([state, id]) => id === null || online.get(state) === id);
  } catch (err) {
    if (
      err instanceof StateIdUnreadableError ||
      err instanceof EinUnreadableError ||
      err instanceof W2EinUnknownError
    ) {
      throw new NumbersUnreadableError();
    }
    throw err;
  }
}

/** The identity on a row of the filing; null unless all of it was recorded. */
export function identityAsFiled(
  row: Pick<FiledRow, "legalName" | "ssnCiphertext" | "einCiphertext"> | undefined,
  address: Pick<W2Identity, "addressAsOf" | "addressKnownAt">,
): W2Identity | null {
  if (!row?.legalName || !row.ssnCiphertext || !row.einCiphertext) return null;
  const { legalName, ssnCiphertext: ssn, einCiphertext: ein } = row;
  return { legalName, ssn, ein, ...address };
}

/** PAY-317: the PDF input of a W-2 as it was filed; box 15 shows the EIN as filed too. */
export async function w2InputAsFiled(
  deps: { db: ReadDb; config: AppConfig },
  employeeId: number,
  year: number,
  verified: VerifiedVersion,
  as: { identity: W2Identity; employer: Employer },
): Promise<W2Input> {
  const box15 = frozenBox15(verified, deps.config.encryptionKey);
  const { identity, employer } = as;
  return w2InputFromFigures(deps, employeeId, year, verified.figures, box15, employer, identity);
}

/** The form can show all of it, or a 409: W2BlockedError without an issue for a character its font lacks. */
export function assertFormPrints(input: W2Input): void {
  try {
    assertW2Printable(input);
  } catch (err) {
    if (err instanceof W2FormTextError) throw new W2BlockedError([]);
    throw err;
  }
}

/** The copy recorded as given: the identity of its revision, box c and address of its print. */
async function linkedInput(
  deps: { db: ReadDb; config: AppConfig },
  link: AsFiledLink,
  verified: VerifiedVersion,
): Promise<W2Input> {
  const { employeeId, taxYear, revision, addressAsOf, printedAt, employerShown } = link;
  const rows = await yearFiledRows(deps.db, [employeeId], taxYear);
  const row = rows.find((r) => r.revision === revision);
  const address = { addressAsOf, addressKnownAt: printedAt ?? undefined };
  const identity = identityAsFiled(row, address);
  if (identity === null) throw new VersionUnreadableError();
  const employer = employerShown ?? (await employerOnW2s(deps.db, taxYear)).shown;
  return w2InputAsFiled(deps, employeeId, taxYear, verified, { identity, employer });
}

/**
 * The PDF input of a frozen version, with the EIN (PAY-299) and the employer
 * name and address (PAY-304, employerOfCopy) it was given with.
 * VersionUnreadableError when nobody can tell which EIN that was: a copy with
 * another one would not be what the employee received. PAY-317: the W-2 as filed
 * prints as it was given out (linkedInput).
 */
export async function frozenW2Input(
  deps: { db: ReadDb; config: AppConfig },
  employeeId: number,
  year: number,
  verified: VerifiedVersion,
): Promise<W2Input> {
  const box15 = frozenBox15(verified, deps.config.encryptionKey);
  const { figures } = verified;
  const key = {
    hashVersion: hashVersionFor(year),
    boxesHash: w2FiguresHash(employeeId, year, figures),
  };
  const link = (await linksOf(deps.db, [employeeId], year)).get(employeeId);
  if (link?.unverified) throw new VersionUnreadableError();
  if (link?.boxesHash === key.boxesHash) return linkedInput(deps, link, verified);
  const at = givenAt(await furnishingRows(deps.db, employeeId, year), year, key);
  const { shown } = employerOfCopy(await employerOnW2s(deps.db, year), figures, at);
  try {
    return await w2InputFromFigures(deps, employeeId, year, figures, box15, shown);
  } catch (err) {
    if (err instanceof W2EinUnknownError) throw new VersionUnreadableError();
    throw err;
  }
}
