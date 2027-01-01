/**
 * PAY-206: W-2 furnishing record — the pure core (figures hash, furnishing
 * state) and the row helpers. Imports nothing from annual.ts, so annual.ts
 * can record the year notice; the flows live in w2-furnish.ts.
 *
 * Rulings (federal-payroll-tax-sme, 2026-10-03): 2026 General Instructions
 * for Forms W-2 and W-3, p.28 — an error found after the W-2 went to the
 * employee but before it went to SSA: a new W-2 with the correct figures,
 * "CORRECTED" on the employee's new Copies B, C and 2; Copy A to SSA
 * unmarked. 26 CFR 31.6051-1(j)(5): electronic furnishing = posted +
 * notified, with consent.
 *
 * A W-2 counts as furnished from the earliest moment the employee could hold
 * a copy with those figures (w2_furnishings, append-only). `boxes_hash`
 * covers boxes 1-6 in integer cents (v1, tax years before 2026) or boxes 1-6
 * plus formCount and the state lines (v2, Spec 24 PR-2 brief §4, from
 * 2026); it never leaves the database. No state ID VALUE enters any hash:
 * v2 covers what box 15 prints by its source and, for an entered ID, the
 * SHA-256 of the stored ciphertext (PR-3 R3). PAY-299: both versions cover
 * the EIN the W-2 shows by `einDigest` (company/w2-ein.ts), a key that is
 * absent while it is the original EIN, so every earlier hash stands. PAY-304:
 * the same for box c, the employer name and address (company/w2-employer.ts).
 */

import { createHash } from "node:crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
import {
  employees,
  taxFilings,
  w2DeliveryConsents,
  w2FiledFigures,
  w2FurnishedFigures,
  w2Furnishings,
} from "@payroll/db";
import { type FiledMismatch, type GivenCopy, W2_CONSENT_GATE_FROM_TAX_YEAR } from "@payroll/shared";
import { storedEnteredStateIds } from "../company/state-ids.js";
import { einNotRecorded } from "../company/w2-ein.js";
import {
  type CopyEmployer,
  type Employer,
  type EmployerMark,
  employerMark,
  employerOfCopy,
  employerOnW2s,
  type GivenAt,
  mayCarryEmployer,
  PARTS,
  samePart,
  type YearEmployer,
} from "../company/w2-employer.js";
import type { Db } from "../db.js";
import { appTz, localDayStart } from "../payroll/run-dates.js";
import { worksheetHash } from "./shared.js";
import { type W2BoxesCents, W2BlockedError } from "./w2-boxes.js";
import { electronicW2Channel } from "./w2-consent.js";
import { ownCopiesOf } from "./w2-own-copies.js";
import { STATE_BOXES_FROM_YEAR } from "./w2-state.js";

/** How a W-2 reached (or could reach) the employee. */
export type FurnishMethod =
  | "portal_notice"
  | "employee_download"
  | "admin_print"
  | "paper_handed"
  | "backfill";

/** The online methods: a W-2 posted (portal_notice) or downloaded (employee_download). */
export const ONLINE_METHODS: ReadonlySet<string> = new Set(["portal_notice", "employee_download"]);

/** Version of the v1 figures hash (boxes 1-6); kept as the v1 alias. */
export const W2_HASH_VERSION = 1;

/** The figures hash version of a tax year: 2 from STATE_BOXES_FROM_YEAR (state lines), else 1. */
export function hashVersionFor(taxYear: number): 1 | 2 {
  return taxYear >= STATE_BOXES_FROM_YEAR ? 2 : 1;
}

/** The mark of the EIN a W-2 shows; no key (or null) = the original EIN. */
export interface EinMark {
  einDigest?: string | null | undefined;
}

/** `{ einDigest }` when the figures carry one, else nothing. Fixed TypeError on a malformed one. */
function einMark({ einDigest }: EinMark): { einDigest?: string } {
  if (einDigest === undefined || einDigest === null) return {};
  if (typeof einDigest !== "string" || !/^[0-9a-f]{64}$/.test(einDigest)) {
    throw new TypeError("W-2 figures: malformed EIN digest");
  }
  return { einDigest };
}

/** The figures a furnishing hash covers (W2Figures with printable boxes). */
export interface W2HashFigures extends W2BoxesCents, EinMark, EmployerMark {
  formCount: number;
  stateLines: readonly {
    state: string;
    box16Cents: number | null;
    box17Cents: number | null;
    form: number;
    row: number;
    stateIdSource: string | null;
    stateIdDigest: string | null;
  }[];
}

const BOX_KEYS = [
  "box1Cents",
  "box2Cents",
  "box3Cents",
  "box4Cents",
  "box5Cents",
  "box6Cents",
] as const;

/**
 * R3: canonical SHA-256 of one employee-year's boxes 1-6 in integer cents.
 * Throws (fixed message, no value) on anything that is not a safe integer.
 * Security review LOW-1 (deferred, PAY-206 review round): the hash is not
 * keyed, so anyone holding a row could test guessed figures against it. It
 * never leaves the database (no API body, no log); a keyed HMAC is a later
 * change with its own hash_version.
 */
export function w2BoxesHash(
  employeeId: number,
  taxYear: number,
  boxes: W2BoxesCents & EinMark & EmployerMark,
): string {
  for (const key of BOX_KEYS) {
    if (!Number.isSafeInteger(boxes[key])) {
      throw new TypeError("w2BoxesHash: boxes must be integer cents");
    }
  }
  return worksheetHash({
    v: W2_HASH_VERSION,
    employeeId,
    taxYear,
    box1: boxes.box1Cents,
    box2: boxes.box2Cents,
    box3: boxes.box3Cents,
    box4: boxes.box4Cents,
    box5: boxes.box5Cents,
    box6: boxes.box6Cents,
    ...einMark(boxes),
    ...employerMark(boxes),
  });
}

/** Fixed-message TypeError: never echoes the offending value. */
function notCents(): TypeError {
  return new TypeError("w2FiguresHash: figures must be integer cents");
}

function intOrNull(v: unknown): number | null {
  if (v === null) return null;
  if (typeof v === "number" && Number.isSafeInteger(v)) return v;
  throw notCents();
}

function int(v: unknown): number {
  if (typeof v === "number" && Number.isSafeInteger(v)) return v;
  throw notCents();
}

function strOrNull(v: unknown): string | null {
  if (v === null || typeof v === "string") return v;
  throw notCents();
}

/**
 * The furnishing hash of one employee-year, by tax year (hashVersionFor):
 * v1 = w2BoxesHash (byte-identical for years before 2026); v2 = boxes 1-6 +
 * formCount + every state line {state, form, row, box16, box17,
 * stateIdSource, stateIdDigest} in line order + localLines (always [] from
 * Spec 24). PR-3 R3: box 15 is covered by its source and the digest of the
 * entered ID's stored ciphertext — not the value, so the hash stays pure (no
 * key, no decrypt) and a changed ID makes the next furnishing CORRECTED.
 * Spec 24 (PAY-116) PR-4: re-entering the identical value writes nothing,
 * so its ciphertext and digest stay the same.
 * Changed in place: no v2 row existed in production. Other keys of
 * `figures` (names, issues) never enter it. Amounts are integers or null;
 * anything else throws a fixed TypeError.
 */
export function w2FiguresHash(employeeId: number, taxYear: number, figures: W2HashFigures): string {
  if (hashVersionFor(taxYear) === 1) return w2BoxesHash(employeeId, taxYear, figures);
  const stateLines = figures.stateLines.map((l) => {
    if (typeof l.state !== "string") throw notCents();
    return {
      state: l.state,
      form: int(l.form),
      row: int(l.row),
      box16: intOrNull(l.box16Cents),
      box17: intOrNull(l.box17Cents),
      stateIdSource: strOrNull(l.stateIdSource),
      stateIdDigest: strOrNull(l.stateIdDigest),
    };
  });
  return worksheetHash({
    v: 2,
    employeeId,
    taxYear,
    box1: int(figures.box1Cents),
    box2: int(figures.box2Cents),
    box3: int(figures.box3Cents),
    box4: int(figures.box4Cents),
    box5: int(figures.box5Cents),
    box6: int(figures.box6Cents),
    formCount: int(figures.formCount),
    ...einMark(figures),
    ...employerMark(figures),
    stateLines,
    // Spec 24 emits no local lines; PAY-171 extends the canonical object.
    localLines: [],
  });
}

/**
 * PAY-222 part 2: the figures of the employee's copy. `inForce`: the W-2 this
 * employee was given stays their W-2 (its hash), because nothing changed but a
 * box 15 number that is blank now (released, or no number on file and no tax
 * withheld), or box c, which was not called wrong (PAY-304). The filing itself
 * (W-3, figures as filed, Copy D) ignores it.
 */
export interface CopyFigures extends W2HashFigures {
  inForce?: InForceCopy | undefined;
  /** PAY-304: the hashes of the prints that countedRows leaves out. */
  notGiven?: readonly string[] | undefined;
  /** PAY-317: in a filed year, the employee was given the owner's own copies of the W-2 as filed (w2-own-copies.ts). */
  ownCopy?: { corrected: boolean } | undefined;
}

/**
 * PAY-317: they have the W-2 as it was filed, printed here or the owner's own
 * copy. Nothing else is printed, marked as given, posted or mailed.
 */
export function isSettled(f: Pick<CopyFigures, "inForce" | "ownCopy">): boolean {
  return f.inForce?.asFiled !== undefined || f.ownCopy !== undefined;
}

/**
 * The given version that stays the employee's W-2. `unverified`: its frozen
 * figures fail their hash, so nobody can tell whether a correction is due.
 * It is then neither corrected, printed nor recorded as given (fail closed).
 */
export interface InForceCopy {
  boxesHash: string;
  unverified?: true;
  /**
   * PAY-317: the W-2 as it was filed, recorded as given (w2-as-filed-link.ts).
   * It stays with the mark it was printed with, and nothing is owed after it.
   */
  asFiled?: { corrected: boolean };
}

/**
 * PAY-304 (ruling 75): the rows without the corrected prints that were never
 * marked as given and differ from the W-2 of now in box c alone: they decide
 * nothing about box c, so they don't make this W-2 a corrected one either.
 */
export function countedRows<R extends { boxesHash: string }>(
  rows: readonly R[],
  { notGiven }: Pick<CopyFigures, "notGiven">,
): readonly R[] {
  return notGiven ? rows.filter((r) => !notGiven.includes(r.boxesHash)) : rows;
}

/** As if the owner's own copies weren't on record: they never stop a W-2 that has to go online (PAY-303). */
export function withoutOwnCopy<F extends Pick<CopyFigures, "ownCopy">>(figures: F): F {
  return { ...figures, ownCopy: undefined };
}

/** The W-2 of now, whatever copy they were given. */
export function withoutCopy<F extends Pick<CopyFigures, "inForce" | "ownCopy">>(figures: F): F {
  return { ...withoutOwnCopy(figures), inForce: undefined };
}

/** The hash of the W-2 the employee should hold: the version in force, else the current figures. */
export function copyHash(employeeId: number, taxYear: number, f: CopyFigures): string {
  return f.inForce?.boxesHash ?? w2FiguresHash(employeeId, taxYear, f);
}

export interface FurnishingRef {
  id: number;
  boxesHash: string;
  furnishedAt: Date;
  method: string;
  /** The row's hash version; a row of another version never matches (CORRECTED). */
  hashVersion?: number;
}

/** The row carries `currentHash` under the expected hash version. */
function sameFigures(
  r: { boxesHash: string; hashVersion?: number },
  currentHash: string,
  version: number | undefined,
): boolean {
  if (version !== undefined && r.hashVersion !== undefined && r.hashVersion !== version) {
    return false;
  }
  return r.boxesHash === currentHash;
}

export interface FurnishingState<R extends FurnishingRef = FurnishingRef> {
  /** At least one furnishing exists. */
  furnished: boolean;
  /** Some furnishing (any method) carried other figures: every render is CORRECTED. */
  corrected: boolean;
  /**
   * Corrected and no DELIVERY of the employee's channel carries the current
   * figures (review round D1, round 3 R1): consented → the latest
   * portal_notice; otherwise → the latest paper_handed OR the latest
   * portal_notice (a notice delivered before consent was withdrawn stays
   * delivered, 26 CFR 31.6051-1(j)(3)(v)(C)). employee_download,
   * admin_print and backfill never clear it.
   */
  correctionToFurnish: boolean;
  /** Latest furnishing of any method: the highest id (D3; furnishedAt never orders). */
  latest: R | null;
}

/** The row with the highest id, optionally of one method only (D3). */
export function latestRow<R extends { id: number; method: string }>(
  rows: readonly R[],
  method?: string,
): R | null {
  let latest: R | null = null;
  for (const r of rows) {
    if (method !== undefined && r.method !== method) continue;
    if (latest === null || r.id > latest.id) latest = r;
  }
  return latest;
}

/**
 * R4 + review round D1/D3: the one owner of furnished / corrected /
 * correctionToFurnish. `consented` = the electronic channel of the year
 * (electronicW2Channel). PAY-208: `electronicUntil` (the withdrawal time,
 * on the paper branch) — a portal_notice posted at or after it does not
 * count as a delivery: a correction posted online after a withdrawal is
 * still owed on paper (federal SME ruling 2026-10-04).
 */
export function furnishingState<R extends FurnishingRef>(
  rows: readonly R[],
  currentHash: string,
  opts: { consented: boolean; version?: number; electronicUntil?: Date | null },
): FurnishingState<R> {
  const latest = latestRow(rows);
  const corrected = rows.some((r) => !sameFigures(r, currentHash, opts.version));
  const latestNotice = latestRow(rows, "portal_notice");
  const delivered = opts.consented
    ? latestNotice !== null && sameFigures(latestNotice, currentHash, opts.version)
    : offChannelDelivered(rows, currentHash, opts.version, opts.electronicUntil ?? null);
  return {
    furnished: latest !== null,
    corrected,
    correctionToFurnish: corrected && !delivered,
    latest,
  };
}

/** Off the electronic channel: handed over on paper, or posted before `until`. */
function isDelivery(r: FurnishingRef, until: Date | null): boolean {
  return (
    r.method === "paper_handed" ||
    (r.method === "portal_notice" && (until === null || r.furnishedAt.getTime() < until.getTime()))
  );
}

/**
 * PAY-217 round 2 (C1): off the electronic channel, a delivery is a
 * paper_handed row or a portal_notice posted before `until` (the withdrawal
 * or the termination). It counts as current only when it carries the
 * current figures AND no later row (by id) carries other figures — so
 * figures that go A → B → A owe the A copy again after B was delivered.
 */
function offChannelDelivered(
  rows: readonly FurnishingRef[],
  currentHash: string,
  version: number | undefined,
  until: Date | null,
): boolean {
  return rows.some(
    (r) =>
      isDelivery(r, until) &&
      sameFigures(r, currentHash, version) &&
      !rows.some((o) => o.id > r.id && !sameFigures(o, currentHash, version)),
  );
}

/**
 * PAY-304 (ruling 68): the W-2 the employee holds, the last one delivered. The
 * first W-2 counts however it was given; a corrected one only once posted before
 * `until` or handed over, as in offChannelDelivered. "online": what they keep
 * online, where every corrected copy they could get counts, but not a print.
 * "posted": on the electronic channel, where only a posting corrects a W-2.
 */
export function heldCopy<R extends FurnishingRef & { corrected: boolean }>(
  rows: readonly R[],
  until: Date | null | "online" | "posted",
): R | null {
  const counts = (r: R) => {
    if (until === "online") return r.method !== "admin_print";
    return until === "posted" ? r.method === "portal_notice" : isDelivery(r, until);
  };
  return latestRow(rows.filter((r) => !r.corrected || counts(r)));
}

/**
 * `corrected` alone: some furnishing (any method) carried other figures. With
 * `version`, a row of another hash version counts as other figures.
 */
export function isCorrected(
  rows: readonly { boxesHash: string; hashVersion?: number }[],
  currentHash: string,
  version?: number,
): boolean {
  return rows.some((r) => !sameFigures(r, currentHash, version));
}

/** The packet of the W-2 `f` says CORRECTED for somebody with these rows. */
export function packetCorrected(
  rows: readonly FurnishingRow[],
  taxYear: number,
  f: CopyFigures & { employeeId: number },
): boolean {
  const hash = copyHash(f.employeeId, taxYear, f);
  return isCorrected(countedRows(rows, f), hash, hashVersionFor(taxYear));
}

/** Review round D9: the access window's last day lives in @payroll/shared. */
export { electronicW2AccessThrough } from "@payroll/shared";

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

export type FurnishingRow = typeof w2Furnishings.$inferSelect;

/** The furnishing rows of one employee-year (any order). */
export async function furnishingRows(
  db: Pick<Db, "select">,
  employeeId: number,
  taxYear: number,
): Promise<FurnishingRow[]> {
  return db
    .select()
    .from(w2Furnishings)
    .where(and(eq(w2Furnishings.employeeId, employeeId), eq(w2Furnishings.taxYear, taxYear)));
}

/** The furnishing rows of many employees in one year, grouped by employee. */
export async function furnishingRowsByEmployee(
  db: Pick<Db, "select">,
  employeeIds: readonly number[],
  taxYear: number,
): Promise<Map<number, FurnishingRow[]>> {
  const out = new Map<number, FurnishingRow[]>();
  if (employeeIds.length === 0) return out;
  const rows = await db
    .select()
    .from(w2Furnishings)
    .where(
      and(inArray(w2Furnishings.employeeId, [...employeeIds]), eq(w2Furnishings.taxYear, taxYear)),
    );
  for (const r of rows) {
    const list = out.get(r.employeeId) ?? [];
    list.push(r);
    out.set(r.employeeId, list);
  }
  return out;
}

// ---------------------------------------------------------------------------
// PAY-223: frozen figures (w2_furnished_figures)
// ---------------------------------------------------------------------------

/** One state line of the frozen figures: exactly the keys the v2 hash covers. */
export interface FrozenStateLine {
  state: string;
  form: number;
  row: number;
  box16Cents: number | null;
  box17Cents: number | null;
  stateIdSource: string | null;
  stateIdDigest: string | null;
}

/**
 * The figures frozen for one furnished W-2 version: exactly the object the
 * furnishing hash covers, in integer cents. Never an SSN, the employee's name
 * or address, an EIN or a state ID value.
 */
export interface FrozenFigures {
  box1Cents: number;
  box2Cents: number;
  box3Cents: number;
  box4Cents: number;
  box5Cents: number;
  box6Cents: number;
  formCount: number;
  stateLines: FrozenStateLine[];
  /** Spec 24 emits no local lines (PAY-171 extends the hash and this together). */
  localLines: never[];
  /** PAY-299: absent = the original EIN. */
  einDigest?: string;
  /** PAY-304: box c; absent = the original one. */
  employer?: Employer;
}

/** Fixed-message TypeError for frozenFigures: never echoes the offending value. */
function notFrozenCents(): TypeError {
  return new TypeError("frozenFigures: figures must be integer cents");
}

function frozenInt(v: unknown): number {
  if (typeof v === "number" && Number.isSafeInteger(v)) return v;
  throw notFrozenCents();
}

function frozenIntOrNull(v: unknown): number | null {
  return v === null ? null : frozenInt(v);
}

function frozenStrOrNull(v: unknown): string | null {
  if (v === null || typeof v === "string") return v;
  throw notFrozenCents();
}

/**
 * PAY-223 (brief D-1): an allowlist copy of the hash input — boxes 1-6,
 * formCount, each state line's {state, form, row, box16Cents, box17Cents,
 * stateIdSource, stateIdDigest}, and `localLines: []`. Never spreads its
 * input (a W2Figures carries legalName and issues). Pure. A non-integer
 * amount throws a fixed TypeError, as w2FiguresHash does.
 */
export function frozenFigures(f: W2HashFigures): FrozenFigures {
  return {
    box1Cents: frozenInt(f.box1Cents),
    box2Cents: frozenInt(f.box2Cents),
    box3Cents: frozenInt(f.box3Cents),
    box4Cents: frozenInt(f.box4Cents),
    box5Cents: frozenInt(f.box5Cents),
    box6Cents: frozenInt(f.box6Cents),
    formCount: frozenInt(f.formCount),
    ...einMark(f),
    ...employerMark(f),
    stateLines: f.stateLines.map((l) => {
      if (typeof l.state !== "string") throw notFrozenCents();
      return {
        state: l.state,
        form: frozenInt(l.form),
        row: frozenInt(l.row),
        box16Cents: frozenIntOrNull(l.box16Cents),
        box17Cents: frozenIntOrNull(l.box17Cents),
        stateIdSource: frozenStrOrNull(l.stateIdSource),
        stateIdDigest: frozenStrOrNull(l.stateIdDigest),
      };
    }),
    localLines: [],
  };
}

/**
 * PAY-223: an entered box 15 ID was re-entered between the figures read and
 * the ciphertext read, so the stored ciphertext no longer matches the
 * figures' digest. The furnishing transaction rolls back; the caller's
 * retry applies (daily tick next run; a download answers 409 w2_not_ready).
 * Fixed message: no value, id, year or hash.
 */
export class FrozenFiguresRaceError extends Error {
  constructor() {
    super("state ID changed while the form was being recorded");
    this.name = "FrozenFiguresRaceError";
  }
}

function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/**
 * The stored ciphertext of every entered box 15 line, each proven equal to
 * the line's digest (OD-3 A); null when no line is entered. Nothing is
 * decrypted. FrozenFiguresRaceError on any mismatch or missing ciphertext.
 */
async function box15Ciphertexts(
  tx: Pick<Db, "select">,
  taxYear: number,
  lines: readonly FrozenStateLine[],
): Promise<Record<string, string> | null> {
  const entered = lines.filter((l) => l.stateIdSource === "entered");
  if (entered.length === 0) return null;
  const stored = await storedEnteredStateIds(
    tx,
    taxYear,
    entered.map((l) => l.state),
  );
  const out: Record<string, string> = {};
  for (const l of entered) {
    const ct = stored[l.state];
    if (ct === undefined || l.stateIdDigest === null || sha256Hex(ct) !== l.stateIdDigest) {
      throw new FrozenFiguresRaceError();
    }
    out[l.state] = ct;
  }
  return out;
}

/**
 * The frozen columns of one W-2 (w2_furnished_figures and PAY-236
 * w2_filed_figures): v1 (tax years before 2026) keeps boxes 1-6 with
 * formCount 1 and no lines, exactly what the v1 hash covers; v2 adds the
 * state lines and the entered IDs' ciphertexts. FrozenFiguresRaceError when
 * an entered ID changed since the figures were read.
 */
export async function frozenColumns(
  tx: Pick<Db, "select">,
  taxYear: number,
  source: W2HashFigures,
): Promise<{
  hashVersion: 1 | 2;
  figures: FrozenFigures;
  box15Ciphertexts: Record<string, string> | null;
}> {
  const hashVersion = hashVersionFor(taxYear);
  if (hashVersion === 1) {
    const figures = frozenFigures({
      ...boxesOf(source),
      ...einMark(source),
      ...employerMark(source),
      formCount: 1,
      stateLines: [],
    });
    return { hashVersion, figures, box15Ciphertexts: null };
  }
  const figures = frozenFigures(source);
  return {
    hashVersion,
    figures,
    box15Ciphertexts: await box15Ciphertexts(tx, taxYear, figures.stateLines),
  };
}

/** Fixed message: a drizzle query error carries its parameters (amounts, digests, ciphertexts). */
class FreezeWriteError extends Error {
  constructor() {
    super("the W-2 figures could not be recorded");
    this.name = "FreezeWriteError";
  }
}

/**
 * PAY-223: freeze the figures of one furnished version under its natural
 * key (employee, year, hash version, hash). Idempotent: ON CONFLICT DO
 * NOTHING keeps the first row. The columns are frozenColumns. Returns
 * true when a row was written. The caller holds the employee lock in `tx`.
 * Throws when `boxesHash` is not the hash of `figures`, so a frozen row
 * always proves its key.
 */
export async function freezeFigures(
  tx: Pick<Db, "select" | "insert">,
  k: {
    employeeId: number;
    taxYear: number;
    figures: W2HashFigures;
    boxesHash: string;
    source: "furnishing" | "reconstructed";
  },
): Promise<boolean> {
  if (w2FiguresHash(k.employeeId, k.taxYear, k.figures) !== k.boxesHash) {
    throw new TypeError("frozen figures do not match their hash");
  }
  const columns = await frozenColumns(tx, k.taxYear, k.figures);
  const wrote = await tx
    .insert(w2FurnishedFigures)
    .values({
      employeeId: k.employeeId,
      taxYear: k.taxYear,
      boxesHash: k.boxesHash,
      ...columns,
      source: k.source,
    })
    .onConflictDoNothing({
      target: [
        w2FurnishedFigures.employeeId,
        w2FurnishedFigures.taxYear,
        w2FurnishedFigures.hashVersion,
        w2FurnishedFigures.boxesHash,
      ],
    })
    .returning({ id: w2FurnishedFigures.id })
    .catch(() => {
      throw new FreezeWriteError();
    });
  return wrote.length > 0;
}

/** Boxes 1-6 only (the v1 hash input). */
function boxesOf(f: W2BoxesCents): W2BoxesCents {
  return {
    box1Cents: f.box1Cents,
    box2Cents: f.box2Cents,
    box3Cents: f.box3Cents,
    box4Cents: f.box4Cents,
    box5Cents: f.box5Cents,
    box6Cents: f.box6Cents,
  };
}

/** The latest W-2 given to an employee, as frozen; `figures` null: they fail their hash. */
export interface GivenW2 {
  boxesHash: string;
  figures: FrozenFigures | null;
  /** PAY-304: null: the figures fail their hash and may have carried box c, so nobody can tell. */
  employer: CopyEmployer | null;
  /**
   * PAY-304 (ruling 75): this copy is a corrected print that wasn't marked as
   * given, with another box c than the W-2 the employee has otherwise: that one.
   */
  otherwise?: GivenW2 | undefined;
  /** The corrected prints that weren't marked as given. */
  prints: readonly { boxesHash: string; figures: FrozenFigures }[];
}

/** The stored figures when they still re-hash to their key, else null. */
function provenFigures(employeeId: number, taxYear: number, row: GivenRow): FrozenFigures | null {
  try {
    const figures = frozenFigures(row.figures as W2HashFigures);
    return w2FiguresHash(employeeId, taxYear, figures) === row.boxesHash ? figures : null;
  } catch {
    return null;
  }
}

interface GivenRow {
  boxesHash: string;
  figures: unknown;
}

/**
 * PAY-304: when the employee got the W-2 with this hash: its first row of any
 * method. The date of a backfill row is only the last day it can have been given;
 * the first is January 1.
 */
export function givenAt(
  rows: readonly FurnishingRow[],
  taxYear: number,
  key: { hashVersion: number; boxesHash: string },
): GivenAt {
  const first = rows
    .filter((r) => r.hashVersion === key.hashVersion && r.boxesHash === key.boxesHash)
    .reduce<FurnishingRow | null>((a, r) => (a === null || r.id < a.id ? r : a), null);
  const january = localDayStart(`${taxYear + 1}-01-01`, appTz());
  const to = first?.furnishedAt ?? january;
  return { from: first?.method === "backfill" ? january : to, to };
}

/** What box c of the W-2 an employee holds means in a filed year. */
interface HeldVerdict {
  /**
   * True: it was called wrong in time, so the corrected one is owed, whatever
   * else it fixes. False: nothing is owed for box c, because it differs from the
   * W-2 of now in box c alone, or is that W-2. null: box c isn't what decides.
   */
  owed: boolean | null;
  /** Rulings 79 and 83: called wrong too late (CopyEmployer.wrongSinceFiled), also when it is the W-2 of now. */
  wrongSince: boolean;
  /**
   * Ruling 80: on the electronic channel, and the one posted last was called
   * wrong in time: the corrected one is still to be posted, also when they have
   * it on paper. Not when they only ever had paper (ruling 85).
   */
  toPost: boolean;
}

/**
 * PAY-304 (ruling 68): what a filed year owes for box c, decided from the W-2
 * each employee holds; one it replaced says nothing. No entry: they hold none.
 */
async function correctedForEmployer(
  db: Pick<Db, "select">,
  taxYear: number,
  current: readonly (CopyFigures & { employeeId: number })[],
  given: ReadonlyMap<number, readonly FurnishingRow[]>,
  employer: YearEmployer,
): Promise<Map<number, HeldVerdict>> {
  const ids = [...given.keys()];
  const frozen = await frozenOfYear(db, taxYear, ids);
  const electronic = await electronicW2Channel(db, ids, taxYear);
  const cutoffs = await offChannelCutoffs(db, ids, appTz());
  const out = new Map<number, HeldVerdict>();
  for (const f of current) {
    const rows = given.get(f.employeeId) ?? [];
    const held = heldCopy(rows, cutoffs.get(f.employeeId) ?? null);
    if (held === null) continue;
    const online = rows.filter((r) => ONLINE_METHODS.has(r.method));
    const posted = electronic.has(f.employeeId) ? heldCopy(online, "posted") : null;
    const toPost = posted !== null && calledWrong(taxYear, posted, rows, frozen, employer);
    out.set(f.employeeId, {
      ...heldVerdict(taxYear, f, held, rows, frozen, employer),
      toPost,
    });
  }
  return out;
}

/** One entry of correctedForEmployer. */
function heldVerdict(
  taxYear: number,
  current: CopyFigures & { employeeId: number },
  held: FurnishingRow,
  rows: readonly FurnishingRow[],
  frozen: readonly FrozenRow[],
  employer: YearEmployer,
): Omit<HeldVerdict, "toPost"> {
  const { employeeId } = current;
  const boxesHash = copyHash(employeeId, taxYear, current);
  const now = current.inForce ? frozenOf(taxYear, { employeeId, boxesHash }, frozen) : current;
  if (now === null) return { owed: null, wrongSince: false };
  const plain = (figures: W2HashFigures) =>
    w2FiguresHash(employeeId, taxYear, { ...figures, employer: undefined });
  const onlyEmployer = (r: FurnishingRow) => {
    const figures = r.boxesHash === boxesHash ? now : frozenOf(taxYear, r, frozen);
    return figures !== null && plain(figures) === plain(now);
  };
  // A copy that was never frozen was given by a release that knew no box c in the figures.
  const shown = frozenOf(taxYear, held, frozen) ?? {};
  const { wrongSinceFiled } = employerOfCopy(employer, shown, givenAt(rows, taxYear, held));
  if (held.boxesHash !== boxesHash) {
    if (calledWrong(taxYear, held, rows, frozen, employer))
      return { owed: true, wrongSince: false };
    return { owed: onlyEmployer(held) ? false : null, wrongSince: wrongSinceFiled };
  }
  // They hold the W-2 of now. Without a wrong box c, other amounts keep their own rule.
  const settled =
    wrongSinceFiled || rows.every(onlyEmployer) || wrongCopyGiven(taxYear, rows, frozen, employer);
  return { owed: settled ? false : null, wrongSince: wrongSinceFiled };
}

/**
 * PAY-304 (ruling 72): apart from box c, `current` is what was filed, so a new
 * copy matches Copy A. A number that is blank now is left out: a filed year takes
 * none any more, and an earlier release can have recorded one that Copy A lacks.
 */
function matchesFiled(
  taxYear: number,
  current: CopyFigures & { employeeId: number },
  revision: FiledRevision,
): boolean {
  const { employeeId } = current;
  const filed = agreedFigures(revision, employeeId);
  if (filed === undefined) return false;
  return sameButEmployer(employeeId, taxYear, current, filed, blankStates(current));
}

/** The states whose box 15 number is blank on these figures. */
export function blankStates(f: W2HashFigures): Set<string> {
  return new Set(f.stateLines.filter((l) => l.stateIdSource === null).map((l) => l.state));
}

/** The two are the same apart from box c and the numbers of `states`. */
export function sameButEmployer(
  employeeId: number,
  taxYear: number,
  a: W2HashFigures,
  b: W2HashFigures,
  states: ReadonlySet<string>,
): boolean {
  const hash = (f: W2HashFigures) =>
    w2FiguresHash(employeeId, taxYear, { ...withoutNumbers(f, states), employer: undefined });
  return hash(a) === hash(b);
}

/** The same apart from box c and the state numbers that are blank on either one. */
function sameWhereFilled(
  employeeId: number,
  taxYear: number,
  a: W2HashFigures,
  b: W2HashFigures,
): boolean {
  const blank = new Set([...blankStates(a), ...blankStates(b)]);
  return sameButEmployer(employeeId, taxYear, a, b, blank);
}

/**
 * PAY-208 + PAY-217: when the employee left the electronic channel — the
 * consent withdrawal, or the first company-local instant of the termination
 * date (a terminated row without a date: its last update, else the epoch —
 * every posting then needs paper too), whichever is
 * earlier. A portal_notice posted at or after it is not a delivery: a
 * correction posted online then is ALSO owed on paper (federal SME rulings
 * 2026-10-04 and 2026-10-05 R2). null = still on the channel's terms.
 */
export function offChannelCutoff(
  employee: { status: string; terminationDate: string | null; updatedAt: Date | null },
  withdrawnAt: Date | null,
  appTz: string,
): Date | null {
  const terminated =
    employee.status !== "terminated"
      ? null
      : employee.terminationDate
        ? localDayStart(employee.terminationDate, appTz)
        : (employee.updatedAt ?? new Date(0));
  if (withdrawnAt === null) return terminated;
  if (terminated === null) return withdrawnAt;
  return withdrawnAt.getTime() < terminated.getTime() ? withdrawnAt : terminated;
}

/** offChannelCutoff of every employee among `ids` that has one. */
export async function offChannelCutoffs(
  db: Pick<Db, "select">,
  ids: readonly number[],
  appTz: string,
): Promise<Map<number, Date>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({
      id: employees.id,
      status: employees.status,
      terminationDate: employees.terminationDate,
      updatedAt: employees.updatedAt,
      withdrawnAt: w2DeliveryConsents.withdrawnAt,
    })
    .from(employees)
    .leftJoin(w2DeliveryConsents, eq(w2DeliveryConsents.employeeId, employees.id))
    .where(inArray(employees.id, [...ids]));
  const out = new Map<number, Date>();
  for (const r of rows) {
    const cutoff = offChannelCutoff(r, r.withdrawnAt ?? null, appTz);
    if (cutoff !== null) out.set(r.id, cutoff);
  }
  return out;
}

/**
 * The latest revision of a filed year: every employee in it, and the figures of
 * those whose row passes its hash; and for whom an earlier one says something else.
 */
interface FiledRevision {
  /** Its number; 0: the filing has no figures. */
  number: number;
  employeeIds: Set<number>;
  /** In an earlier revision and not in this one: nobody can tell which W-2 SSA has. */
  onlyEarlier: Set<number>;
  /**
   * PAY-303: in conflict. They are in this revision, and an earlier one has other
   * boxes, state lines or EIN for them: nobody can tell either. Empty before 2026.
   */
  conflicting: Set<number>;
  /** The hash on each row, whether or not the row passes it. */
  hashes: Map<number, string>;
  figures: Map<number, FrozenFigures>;
}

export type FiledRow = typeof w2FiledFigures.$inferSelect;

/** Every row of these employees (null: of everybody) in the year's filing, newest revision first. */
export async function yearFiledRows(
  db: Pick<Db, "select">,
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

/** The same W-2 on two rows of the filing: figures and hash version. */
export function sameFiledFigures(a: FiledRow, b: FiledRow): boolean {
  return a.boxesHash === b.boxesHash && a.hashVersion === b.hashVersion;
}

/** Two rows of one employee have the same boxes, state lines and EIN. One that fails its hash proves nothing. */
function sameFiledDetails(a: FiledRow, b: FiledRow): boolean {
  if (sameFiledFigures(a, b)) return true;
  const { employeeId, taxYear } = a;
  const [first, second] = [a, b].map((r) => provenFigures(employeeId, taxYear, r));
  return !!first && !!second && sameWhereFilled(employeeId, taxYear, first, second);
}

async function filedRevision(db: Pick<Db, "select">, year: number): Promise<FiledRevision> {
  const rows = await yearFiledRows(db, null, year);
  const out: FiledRevision = {
    number: rows[0]?.revision ?? 0,
    employeeIds: new Set(),
    onlyEarlier: new Set(),
    conflicting: new Set(),
    hashes: new Map(),
    figures: new Map(),
  };
  const latest = new Map<number, FiledRow>();
  // Newest first, so the latest revision is complete before an earlier one comes.
  for (const r of rows) {
    if (r.revision !== out.number) {
      const last = latest.get(r.employeeId);
      if (last === undefined) out.onlyEarlier.add(r.employeeId);
      else if (year >= W2_CONSENT_GATE_FROM_TAX_YEAR && !sameFiledDetails(r, last))
        out.conflicting.add(r.employeeId);
      continue;
    }
    latest.set(r.employeeId, r);
    out.employeeIds.add(r.employeeId);
    out.hashes.set(r.employeeId, r.boxesHash);
    const figures = provenFigures(r.employeeId, year, r);
    if (figures !== null) out.figures.set(r.employeeId, figures);
  }
  return out;
}

/** The revisions of the filing don't agree on the employee's W-2, so nobody can tell which one SSA has. */
export function revisionsDisagree(
  { onlyEarlier, conflicting }: FiledRevision,
  employeeId: number,
): boolean {
  return onlyEarlier.has(employeeId) || conflicting.has(employeeId);
}

/** What a W-2 has to match; undefined: not in the latest revision, unreadable, or in conflict. */
function agreedFigures(
  { figures, conflicting }: FiledRevision,
  employeeId: number,
): FrozenFigures | undefined {
  return conflicting.has(employeeId) ? undefined : figures.get(employeeId);
}

/** PAY-317: the filing on record no longer has the W-2 with this hash for the employee. */
export function recordChanged(
  filed: FiledYear,
  copy: { employeeId: number; boxesHash: string },
): boolean {
  return filed.revision.hashes.get(copy.employeeId) !== copy.boxesHash;
}

/** What the W-2s of a filed year are compared with. */
export interface FiledYear {
  taxYear: number;
  revision: FiledRevision;
  einNotRecorded: boolean;
}

/** null: the year's W-2/W-3 is not marked filed. */
export async function filedYearOf(
  db: Pick<Db, "select">,
  taxYear: number,
): Promise<FiledYear | null> {
  if ((await employerOnW2s(db, taxYear)).history.filing === null) return null;
  return {
    taxYear,
    revision: await filedRevision(db, taxYear),
    einNotRecorded: await einNotRecorded(db, taxYear),
  };
}

/**
 * The mismatch of a W-2 whose own figures are not what decides. PAY-317, PAY-303:
 * where the revisions of the filing don't agree on it, a W-2 differs, whatever it
 * says now.
 */
export function mismatchWithoutFigures(filed: FiledYear, employeeId: number): FiledMismatch {
  const { employeeIds } = filed.revision;
  if (revisionsDisagree(filed.revision, employeeId)) return "differs";
  if (employeeIds.size > 0 && !employeeIds.has(employeeId)) return "not_in_filing";
  return filed.einNotRecorded ? "ein_not_recorded" : "differs";
}

/**
 * PAY-295 (federal SME 2026-12-30), PAY-316: the employees whose W-2 doesn't
 * match the filing, and why. Compared is the W-2 that would be posted: the copy
 * in force when there is one. A print alone doesn't prove that the employee has
 * it, so another EIN on it is not excused here. Left out: box c, and a state
 * number where the filing has none (state corrections don't go to SSA).
 */
export async function filedMismatches(
  db: Pick<Db, "select">,
  filed: FiledYear,
  figures: readonly (CopyFigures & { employeeId: number })[],
): Promise<Map<number, FiledMismatch>> {
  const withCopy = figures.filter((f) => f.inForce).map((f) => f.employeeId);
  const frozen = await frozenOfYear(db, filed.taxYear, withCopy);
  return new Map(
    figures
      .filter((f) => !matchesAsFiled(filed, f, frozen))
      .map((f) => [f.employeeId, mismatchWithoutFigures(filed, f.employeeId)]),
  );
}

/** One W-2 against its row in the filing; `view` leaves out more than filedMismatches does. */
function matchesAsFiled(
  filed: FiledYear,
  f: CopyFigures & { employeeId: number },
  frozen: readonly FrozenRow[],
  view: (figures: W2HashFigures) => W2HashFigures = (figures) => figures,
): boolean {
  const { taxYear, revision } = filed;
  const asFiled = agreedFigures(revision, f.employeeId);
  const posted = postedFigures(taxYear, f, frozen);
  if (!asFiled || !posted || filed.einNotRecorded) return false;
  const blank = blankStates(asFiled);
  return sameButEmployer(f.employeeId, taxYear, view(posted), view(asFiled), blank);
}

/** The figures of the W-2 that would be posted; null: the copy in force fails its hash. */
function postedFigures(
  taxYear: number,
  f: CopyFigures & { employeeId: number },
  frozen: readonly FrozenRow[],
): W2HashFigures | null {
  if (!f.inForce) return f;
  const { employeeId, inForce } = f;
  return frozenOf(taxYear, { employeeId, boxesHash: inForce.boxesHash }, frozen);
}

/** The FiledMismatch of one employee; null: it matches, the year is not filed, or it is before 2026. */
export async function filedMismatchOf(
  db: Pick<Db, "select">,
  taxYear: number,
  figures: CopyFigures & { employeeId: number },
): Promise<FiledMismatch | null> {
  if (taxYear < W2_CONSENT_GATE_FROM_TAX_YEAR) return null;
  const filed = await filedYearOf(db, taxYear);
  if (filed === null) return null;
  return (await filedMismatches(db, filed, [figures])).get(figures.employeeId) ?? null;
}

/**
 * The employee was given the year's W-2, so no first notice is due. PAY-295
 * (federal SME B1): on the electronic channel only a posting with its notice
 * or a paper copy handed over counts; an opened print packet, a download
 * without a notice and a backfill row prove neither. PAY-317: `own`, they were
 * given the owner's own copies, which counts on both channels.
 */
export function wasGiven(
  rows: readonly { method: string }[],
  year: number,
  electronic: boolean,
  own: boolean,
): boolean {
  if (own) return true;
  if (!electronic || year < W2_CONSENT_GATE_FROM_TAX_YEAR) return rows.length > 0;
  return isDelivered(rows);
}

/** A copy was posted with its notice or handed over; a download, a print or a backfill row is neither. */
export function isDelivered(rows: readonly { method: string }[]): boolean {
  return rows.some((r) => r.method === "portal_notice" || r.method === "paper_handed");
}

/** The employees of `ids` who were not given the year's W-2, each by the rule of their channel (wasGiven). */
export async function notGivenOf(
  db: Pick<Db, "select">,
  ids: readonly number[],
  taxYear: number,
): Promise<Set<number>> {
  const rows = await furnishingRowsByEmployee(db, ids, taxYear);
  const electronic = await electronicW2Channel(db, ids, taxYear);
  const own = await ownCopiesOf(db, ids, taxYear);
  const isGiven = (id: number) =>
    wasGiven(rows.get(id) ?? [], taxYear, electronic.has(id), own.has(id));
  return new Set(ids.filter((id) => !isGiven(id)));
}

/** The employees of `ids` on the year's electronic channel who were not given its W-2 (wasGiven). */
export async function electronicNotGiven(
  db: Pick<Db, "select">,
  ids: readonly number[],
  taxYear: number,
): Promise<number[]> {
  const electronic = await electronicW2Channel(db, ids, taxYear);
  const rows = await furnishingRowsByEmployee(db, [...electronic], taxYear);
  const own = await ownCopiesOf(db, [...electronic], taxYear);
  return [...electronic].filter((id) => !wasGiven(rows.get(id) ?? [], taxYear, true, own.has(id)));
}

/** The copy was posted, handed over or downloaded; a print or a backfill row alone proves none. */
export function isInHand(r: { method: string }): boolean {
  return r.method === "paper_handed" || ONLINE_METHODS.has(r.method);
}

// ---------------------------------------------------------------------------
// PAY-317: the ordinary print packet and "given on paper"
// ---------------------------------------------------------------------------

type OrdinaryOutcome = "ok" | "w2_not_as_filed" | "w2_not_ready";

/** What the print packet and "given on paper" do for an employee. */
export interface OrdinaryCopy {
  print: OrdinaryOutcome;
  mark: OrdinaryOutcome;
  /** The packet has the figures of the last copy they got. */
  isHeld: boolean;
}

type Ordinary = Pick<OrdinaryCopy, "print" | "mark">;

const both = (outcome: OrdinaryOutcome): Ordinary => ({ print: outcome, mark: outcome });

/** An employee who was given no W-2 of the filed year yet. `hasFiledFigures`: withFiledFigures. */
function firstCopyRule(
  mismatch: FiledMismatch | undefined,
  electronic: boolean,
  hasFiledFigures: boolean,
): Ordinary {
  switch (mismatch) {
    case undefined:
      return both("ok");
    case "differs":
      return both("w2_not_as_filed");
    case "not_in_filing":
      // The owner prints it to file it.
      return { print: "ok", mark: electronic ? "w2_not_as_filed" : "ok" };
    case "ein_not_recorded":
      // Nobody can compare the EIN, but other amounts are never the filed ones.
      return both(!electronic && hasFiledFigures ? "ok" : "w2_not_as_filed");
  }
}

/**
 * The employees whose next copy (the one in force, else the W-2 of now) has the
 * filed figures. Left out: box c, a state number that is blank on either of the
 * two (state corrections don't go to SSA), and the EIN when nobody recorded
 * which one was filed. Nobody in conflict (agreedFigures).
 */
export async function withFiledFigures(
  db: Pick<Db, "select">,
  filed: FiledYear,
  figures: readonly (CopyFigures & { employeeId: number })[],
): Promise<Set<number>> {
  const { taxYear, revision } = filed;
  const withCopy = figures.filter((f) => f.inForce).map((f) => f.employeeId);
  const frozen = await frozenOfYear(db, taxYear, withCopy);
  const view = (f: W2HashFigures) => (filed.einNotRecorded ? { ...f, einDigest: null } : f);
  const matches = (f: CopyFigures & { employeeId: number }) => {
    const asFiled = agreedFigures(revision, f.employeeId);
    const next = postedFigures(taxYear, f, frozen);
    if (!asFiled || !next) return false;
    return sameWhereFilled(f.employeeId, taxYear, view(next), view(asFiled));
  };
  return new Set(figures.filter(matches).map((f) => f.employeeId));
}

/** What one filed year (from 2026) says about each employee's next copy. */
interface FiledRules {
  filed: FiledYear;
  mismatches: ReadonlyMap<number, FiledMismatch>;
  electronic: ReadonlySet<number>;
  asFiled: ReadonlySet<number>;
}

/**
 * Whoever has a W-2 of a filed year gets no new one that differs from the
 * filing: such an error takes a Form W-2c. They still get the copy they have
 * again, the filed figures, a correction owed for box c, and, when SSA has no
 * W-2 of theirs yet, the W-2 of now. PAY-303: where the revisions of the filing
 * don't agree, only the copy they have, with the mark it has. PAY-317: nothing
 * after the owner's own copies.
 */
function filedRule(
  { filed, mismatches, electronic, asFiled }: FiledRules,
  f: CopyFigures & { employeeId: number },
  given: { rows: readonly FurnishingRow[]; mayReprint: boolean; owed: boolean },
): Ordinary {
  const { employeeId, inForce } = f;
  if (f.ownCopy) return both("w2_not_as_filed");
  if (inForce?.asFiled) {
    const changed = recordChanged(filed, { employeeId, boxesHash: inForce.boxesHash });
    return { print: changed ? "w2_not_as_filed" : "ok", mark: "w2_not_as_filed" };
  }
  const mismatch = mismatches.get(employeeId);
  if (!isDelivered(given.rows)) {
    return firstCopyRule(mismatch, electronic.has(employeeId), asFiled.has(employeeId));
  }
  const allowed =
    given.owed || mismatch === "not_in_filing" || given.mayReprint || asFiled.has(employeeId);
  return both(allowed ? "ok" : "w2_not_as_filed");
}

/**
 * The one decision for the routes and the owner's list. Readable W-2s only, of
 * every year. `corrections`: filedEmployerCorrections; while one is "blocked" or
 * "ein_not_recorded", recordFurnishing makes no W-2 at all.
 */
export async function ordinaryCopies(
  db: Pick<Db, "select">,
  taxYear: number,
  figures: readonly (CopyFigures & { employeeId: number })[],
  rows: ReadonlyMap<number, readonly FurnishingRow[]>,
  corrections: ReadonlyMap<number, EmployerCorrection>,
): Promise<Map<number, OrdinaryCopy>> {
  const filed = taxYear < W2_CONSENT_GATE_FROM_TAX_YEAR ? null : await filedYearOf(db, taxYear);
  const ids = figures.map((f) => f.employeeId);
  const rules = filed && {
    filed,
    mismatches: await filedMismatches(db, filed, figures),
    electronic: await electronicW2Channel(db, ids, taxYear),
    asFiled: await withFiledFigures(db, filed, figures),
  };
  const out = new Map<number, OrdinaryCopy>();
  for (const f of figures) {
    const own = rows.get(f.employeeId) ?? [];
    const held = latestRow(own.filter(isInHand));
    const next = copyHash(f.employeeId, taxYear, f);
    const isHeld = held !== null && sameFigures(held, next, hashVersionFor(taxYear));
    const correction = corrections.get(f.employeeId);
    // Where nobody can tell which W-2 SSA has, the same figures with another mark are a new copy.
    const needsSameMark = filed !== null && revisionsDisagree(filed.revision, f.employeeId);
    const isSameMark = held?.corrected === packetCorrected(own, taxYear, f);
    const mayReprint = isHeld && (!needsSameMark || isSameMark);
    const given = { rows: own, mayReprint, owed: correction === "owed" };
    const rule = rules ? filedRule(rules, f, given) : both("ok");
    const isStopped = correction === "blocked" || correction === "ein_not_recorded";
    out.set(f.employeeId, { ...outcomeOf(f, own, rule, isStopped), isHeld });
  }
  return out;
}

/** `rule`, unless the copy can't be read or no W-2 may be made for box c. */
function outcomeOf(
  f: CopyFigures,
  rows: readonly FurnishingRow[],
  rule: Ordinary,
  isStopped: boolean,
): Ordinary {
  if (f.inForce?.unverified) return both("w2_not_ready");
  if (!isStopped) return rule;
  // A first copy is compared with the filing before anything is recorded.
  const stop = (o: OrdinaryOutcome) =>
    o === "w2_not_as_filed" && !isDelivered(rows) ? o : "w2_not_ready";
  return { print: stop(rule.print), mark: stop(rule.mark) };
}

/**
 * PAY-316 (federal SME R13): what the employee gets online once their W-2 of now
 * doesn't match the filing. "now": it matches, or the rule doesn't apply. A row:
 * the last copy they have, which they keep, because an error found after the
 * filing is corrected with a Form W-2c. "refused": they have none and get no
 * first one. A former employee with a copy only gets what went online (PAY-217).
 */
export async function onlineAfterFiling(
  db: Pick<Db, "select">,
  taxYear: number,
  figures: CopyFigures & { employeeId: number },
): Promise<"now" | "refused" | FurnishingRow> {
  const { employeeId } = figures;
  if ((await filedMismatchOf(db, taxYear, figures)) === null) return "now";
  const copy = latestRow((await furnishingRows(db, employeeId, taxYear)).filter(isInHand));
  if (copy === null) return "refused";
  const [employee] = await db
    .select({ status: employees.status })
    .from(employees)
    .where(eq(employees.id, employeeId))
    .limit(1);
  return employee?.status === "terminated" ? "now" : copy;
}

/**
 * PAY-304 (ruling 84): the W-2 in force is a copy the employee has, and only its
 * EIN, corrected after the filing, isn't as filed. It may still be posted.
 */
export async function hasCopyWithNewEin(
  db: Pick<Db, "select">,
  taxYear: number,
  figures: CopyFigures & { employeeId: number },
  rows: readonly FurnishingRow[],
): Promise<boolean> {
  const { employeeId, inForce } = figures;
  if (!rows.some((r) => r.boxesHash === inForce?.boxesHash && isInHand(r))) return false;
  const filed = await filedYearOf(db, taxYear);
  if (filed === null) return false;
  const frozen = await frozenOfYear(db, taxYear, [employeeId]);
  return matchesAsFiled(filed, figures, frozen, (f) => ({ ...f, einDigest: null }));
}

/**
 * What a filed year owes for box c (correctedForEmployer). "blocked": owed, or
 * called wrong too late (ruling 79), but a copy from the app may not match the
 * W-2 as filed (ruling 72).
 * "ein_not_recorded": owed, but nobody can say with which EIN it was filed
 * (ruling 59). "no": nothing for box c.
 */
export type EmployerCorrection = "owed" | "blocked" | "ein_not_recorded" | "no";

/** undefined: box c isn't what decides. */
function correctionKind(
  { owed, wrongSince, toPost }: HeldVerdict,
  noEin: boolean,
  matches: () => boolean,
): EmployerCorrection | undefined {
  const inQuestion = owed === true || wrongSince;
  if (inQuestion && noEin && (owed !== false || !matches())) return "ein_not_recorded";
  if (inQuestion && !noEin && !matches()) return "blocked";
  if (owed || (toPost && !noEin && matches())) return "owed";
  return owed === null ? undefined : "no";
}

/** Nothing is owed for box c. */
const SETTLED: HeldVerdict = { owed: false, wrongSince: false, toPost: false };

/** The EmployerCorrection by employee once the year is filed; empty before. */
export async function filedEmployerCorrections(
  db: Pick<Db, "select">,
  taxYear: number,
  figures: readonly (CopyFigures & { employeeId: number })[],
  rows: ReadonlyMap<number, readonly FurnishingRow[]>,
): Promise<Map<number, EmployerCorrection>> {
  const employer = await employerOnW2s(db, taxYear);
  if (employer.history.filing === null) return new Map();
  const verdicts = await correctedForEmployer(db, taxYear, figures, rows, employer);
  const compares = [...verdicts.values()].some((v) => v.owed || v.wrongSince || v.toPost);
  const noEin = compares && (await einNotRecorded(db, taxYear));
  const revision = compares ? await filedRevision(db, taxYear) : null;
  const out = new Map<number, EmployerCorrection>();
  for (const f of figures) {
    // PAY-317: they have the W-2 as filed; if that one is wrong, it takes a Form W-2c.
    const verdict = isSettled(f) ? SETTLED : verdicts.get(f.employeeId);
    const kind =
      verdict &&
      correctionKind(verdict, noEin, () => revision !== null && matchesFiled(taxYear, f, revision));
    if (kind) out.set(f.employeeId, kind);
  }
  return out;
}

/** filedEmployerCorrections of one employee; undefined: box c isn't what decides. */
export async function employerCorrectionOf(
  db: Pick<Db, "select">,
  taxYear: number,
  figures: CopyFigures & { employeeId: number },
  rows: readonly FurnishingRow[],
): Promise<EmployerCorrection | undefined> {
  const { employeeId } = figures;
  const given = new Map([[employeeId, rows]]);
  return (await filedEmployerCorrections(db, taxYear, [figures], given)).get(employeeId);
}

/**
 * PAY-304 (ruling 80): what a filed year posts as the corrected W-2: the one as
 * filed, also when a copy in force shows a later box c. One that was already
 * posted stays (ruling 77).
 */
function asPosted(
  { employeeId, taxYear, figures }: { employeeId: number; taxYear: number; figures: CopyFigures },
  rows: readonly FurnishingRow[],
): CopyFigures {
  const posted = latestRow(rows, "portal_notice")?.boxesHash;
  return posted === copyHash(employeeId, taxYear, figures) ? figures : withoutCopy(figures);
}

/** The W-2 online is already the one that a correction for box c would post. */
export function isPostedForEmployer(
  row: { employeeId: number; taxYear: number; figures: CopyFigures },
  rows: readonly FurnishingRow[],
): boolean {
  const { employeeId, taxYear } = row;
  const hash = copyHash(employeeId, taxYear, asPosted(row, rows));
  return latestRow(rows, "portal_notice")?.boxesHash === hash;
}

/** `current` with box c as on the given copy when that stands, so the two compare without it. */
export function withGivenEmployer<F extends W2HashFigures>(given: GivenW2, current: F): F {
  if (given.figures === null || !given.employer?.stands) return current;
  return { ...current, employer: given.figures.employer };
}

/** The frozen figures of the year's given W-2s, every version. */
export async function frozenOfYear(
  db: Pick<Db, "select">,
  taxYear: number,
  employeeIds: readonly number[],
): Promise<FrozenRow[]> {
  if (employeeIds.length === 0) return [];
  return db
    .select({
      employeeId: w2FurnishedFigures.employeeId,
      boxesHash: w2FurnishedFigures.boxesHash,
      figures: w2FurnishedFigures.figures,
    })
    .from(w2FurnishedFigures)
    .where(
      and(
        inArray(w2FurnishedFigures.employeeId, [...employeeIds]),
        eq(w2FurnishedFigures.taxYear, taxYear),
        eq(w2FurnishedFigures.hashVersion, hashVersionFor(taxYear)),
      ),
    );
}

export type FrozenRow = GivenRow & { employeeId: number };

/** The proven figures of a given copy; null when they were not frozen or fail their hash. */
export function frozenOf(
  taxYear: number,
  { employeeId, boxesHash }: Pick<FrozenRow, "employeeId" | "boxesHash">,
  frozen: readonly FrozenRow[],
): FrozenFigures | null {
  const row = frozen.find((f) => f.employeeId === employeeId && f.boxesHash === boxesHash);
  return row ? provenFigures(employeeId, taxYear, row) : null;
}

/** PAY-317: the employees of `copies` whose frozen figures still pass their hash. */
export async function provenCopies(
  db: Pick<Db, "select">,
  taxYear: number,
  copies: readonly Pick<FrozenRow, "employeeId" | "boxesHash">[],
): Promise<Set<number>> {
  const frozen = await frozenOfYear(
    db,
    taxYear,
    copies.map((c) => c.employeeId),
  );
  const proven = copies.filter((c) => frozenOf(taxYear, c, frozen) !== null);
  return new Set(proven.map((c) => c.employeeId));
}

/** PAY-304: this given copy was called wrong in time. `rows`: every one the employee was given. */
function calledWrong(
  taxYear: number,
  copy: FurnishingRow,
  rows: readonly FurnishingRow[],
  frozen: readonly FrozenRow[],
  employer: YearEmployer,
): boolean {
  const figures = frozenOf(taxYear, copy, frozen);
  return (
    figures !== null && !employerOfCopy(employer, figures, givenAt(rows, taxYear, copy)).stands
  );
}

/**
 * PAY-304: some W-2 given to the employee was called wrong in time.
 */
function wrongCopyGiven(
  taxYear: number,
  rows: readonly FurnishingRow[],
  frozen: readonly FrozenRow[],
  employer: YearEmployer,
): boolean {
  return rows.some((r) => calledWrong(taxYear, r, rows, frozen, employer));
}

/** One given copy with its frozen figures; undefined when it was not frozen under the year's hash version. */
function givenCopy(
  taxYear: number,
  row: FurnishingRow,
  rows: readonly FurnishingRow[],
  frozen: readonly FrozenRow[],
  employer: YearEmployer,
): GivenW2 | undefined {
  const { employeeId, boxesHash, hashVersion } = row;
  const isFrozen = frozen.some((f) => f.employeeId === employeeId && f.boxesHash === boxesHash);
  if (!isFrozen || hashVersion !== hashVersionFor(taxYear)) return undefined;
  const figures = frozenOf(taxYear, row, frozen);
  if (figures === null) {
    // Fixed text only: no figure, hash, year or id.
    console.error("[filings] W-2 given copy: frozen figures failed the integrity check");
  }
  const copy =
    figures === null && mayCarryEmployer(employer)
      ? null
      : employerOfCopy(employer, figures ?? {}, givenAt(rows, taxYear, row));
  return { boxesHash, figures, employer: copy, prints: [] };
}

const sameShown = (a: Employer, b: Employer): boolean => PARTS.every((p) => samePart(p, a, b));

/** The corrected prints among `rows` that were never given in another way. */
function printsNotGiven(
  taxYear: number,
  rows: readonly FurnishingRow[],
  frozen: readonly FrozenRow[],
): GivenW2["prints"] {
  const given = new Set(
    rows.filter((r) => !r.corrected || r.method !== "admin_print").map((r) => r.boxesHash),
  );
  const prints = new Map(rows.filter((r) => !given.has(r.boxesHash)).map((r) => [r.boxesHash, r]));
  return [...prints.values()].flatMap((r) => {
    const figures = frozenOf(taxYear, r, frozen);
    return figures === null ? [] : [{ boxesHash: r.boxesHash, figures }];
  });
}

/**
 * PAY-222 part 2: per employee, the latest furnished W-2 of the year (highest
 * id, any method) with its frozen figures. An employee is left out when none
 * was given, or when it was not frozen under the year's hash version. Frozen
 * figures that no longer match their key are null, and a fixed line is
 * logged. Nothing is decrypted. PAY-304 (ruling 75): when it is only a print of
 * a corrected copy, box c is judged from the W-2 they have otherwise, and the
 * print's own stands only while it is what the year's W-2s show.
 */
export async function latestGivenCopies(
  db: Pick<Db, "select">,
  taxYear: number,
  employeeIds: readonly number[],
  employer: YearEmployer,
): Promise<Map<number, GivenW2>> {
  const out = new Map<number, GivenW2>();
  const given = await furnishingRowsByEmployee(db, employeeIds, taxYear);
  if (given.size === 0) return out;
  const frozen = await frozenOfYear(db, taxYear, [...given.keys()]);
  for (const [employeeId, rows] of given) {
    const latest = latestRow(rows);
    const copy = latest && givenCopy(taxYear, latest, rows, frozen, employer);
    if (!copy) continue;
    copy.prints = printsNotGiven(taxYear, rows, frozen);
    const held = heldCopy(rows, "online");
    if (held && held.boxesHash !== copy.boxesHash) {
      const otherwise = givenCopy(taxYear, held, rows, frozen, employer);
      const [a, b] = [copy.employer, otherwise?.employer];
      if (!a || !b || !sameShown(a.shown, b.shown)) {
        copy.otherwise = otherwise;
        copy.employer = a && { ...a, stands: sameShown(a.shown, employer.shown) };
      }
    }
    out.set(employeeId, copy);
  }
  return out;
}

/** The given W-2 shows an account number for `state`; also true when it can't be checked. */
export function showsStateNumber(given: GivenW2, state: string): boolean {
  if (given.figures === null) return true;
  return given.figures.stateLines.some((l) => l.state === state && l.stateIdSource !== null);
}

/** The figures with these states' box 15 numbers left out. */
function withoutNumbers(f: W2HashFigures, states: ReadonlySet<string>): W2HashFigures {
  return {
    ...f,
    stateLines: f.stateLines.map((l) =>
      states.has(l.state) ? { ...l, stateIdSource: null, stateIdDigest: null } : l,
    ),
  };
}

/**
 * What the employee's given W-2 is next to `current` with the numbers of
 * `states` left out (GivenCopy). "unverified": its figures fail their hash and
 * it is not provably the blank copy of `current`.
 */
export function givenCopyCheck(
  employeeId: number,
  taxYear: number,
  given: GivenW2 | undefined,
  current: W2HashFigures,
  states: ReadonlySet<string>,
): GivenCopy | "unverified" {
  if (given === undefined) return "none";
  const hash = (f: W2HashFigures) => w2FiguresHash(employeeId, taxYear, withoutNumbers(f, states));
  if (given.figures === null) return given.boxesHash === hash(current) ? "blank" : "unverified";
  if (![...states].some((s) => showsStateNumber(given, s))) return "blank";
  return hash(given.figures) === hash(current) ? "kept" : "changed";
}

/**
 * Insert one furnishing event for `figures`. The hash is computed here, so
 * the row's hash and the frozen figures cannot disagree. PAY-223: the
 * figures are frozen first in the same transaction (freezeFigures), also
 * when the furnishing row is then deduped — that heals a row written
 * without a freeze. Review round D2: the furnishing row is skipped only
 * when the LATEST row (highest id) of the same method already carries this
 * hash — figures that come back to an earlier hash are furnished again. A paper
 * copy is also recorded again when a copy of another method with other figures
 * came after it.
 * Returns true when a furnishing row was written. The caller holds the
 * employee lock and read the figures in the same transaction (R10), so the
 * read-then-insert cannot race. FrozenFiguresRaceError when an entered
 * state ID changed since the figures were read. PAY-222 part 2: a version in
 * force is already frozen (its number may be gone from the company's rows),
 * so only the furnishing row is written, with that version's hash. PAY-304
 * (rulings 72, 74 and 76): no W-2 that box c is in question for goes out of a
 * filed year while it may not match the filing. A posting then records nothing
 * and returns false, so the caller sends no mail; anything else is a W2BlockedError.
 */
export async function recordFurnishing(
  tx: Pick<Db, "select" | "insert">,
  row: {
    employeeId: number;
    taxYear: number;
    figures: CopyFigures;
    corrected: boolean;
    method: FurnishMethod;
    actorId: string | null;
  },
): Promise<boolean> {
  const rows = await furnishingRows(tx, row.employeeId, row.taxYear);
  const current = { ...row.figures, employeeId: row.employeeId };
  const correction = await employerCorrectionOf(tx, row.taxYear, current, rows);
  if (correction === "blocked" || correction === "ein_not_recorded") {
    if (row.method === "portal_notice") return false;
    throw new W2BlockedError([]);
  }
  const figures =
    correction === "owed" && row.method === "portal_notice" ? asPosted(row, rows) : row.figures;
  const boxesHash = copyHash(row.employeeId, row.taxYear, figures);
  if (figures.inForce === undefined) {
    await freezeFigures(tx, {
      employeeId: row.employeeId,
      taxYear: row.taxYear,
      figures,
      boxesHash,
      source: "furnishing",
    });
  }
  const last = latestRow(rows, row.method);
  const isReplaced =
    row.method === "paper_handed" &&
    rows.some((r) => last !== null && r.id > last.id && r.boxesHash !== boxesHash);
  if (last?.boxesHash === boxesHash && !isReplaced) return false;
  await tx.insert(w2Furnishings).values({
    employeeId: row.employeeId,
    taxYear: row.taxYear,
    boxesHash,
    hashVersion: hashVersionFor(row.taxYear),
    corrected: row.corrected,
    method: row.method,
    actorId: row.actorId,
  });
  return true;
}

/**
 * Record that the employee was furnished the CURRENT figures (`figures`) by
 * `method`. The row's `corrected` flag is the state before the write (the
 * copy furnished now is CORRECTED when an earlier one carried other
 * figures). Caller: inside a transaction that took lockEmployee and read
 * `figures` after the lock (R10).
 */
export async function furnishCurrent(
  tx: Pick<Db, "select" | "insert">,
  row: {
    employeeId: number;
    taxYear: number;
    figures: CopyFigures;
    method: FurnishMethod;
    actorId: string | null;
  },
): Promise<{ corrected: boolean; inserted: boolean }> {
  const corrected = packetCorrected(
    await furnishingRows(tx, row.employeeId, row.taxYear),
    row.taxYear,
    { ...row.figures, employeeId: row.employeeId },
  );
  const inserted = await recordFurnishing(tx, {
    employeeId: row.employeeId,
    taxYear: row.taxYear,
    figures: row.figures,
    corrected,
    method: row.method,
    actorId: row.actorId,
  });
  return { corrected, inserted };
}

/** The two are the same apart from their EINs and the numbers of `states`. */
function sameButEin(
  employeeId: number,
  taxYear: number,
  a: W2HashFigures,
  b: W2HashFigures,
  states: ReadonlySet<string>,
): boolean {
  const hash = (f: W2HashFigures) =>
    w2FiguresHash(employeeId, taxYear, { ...withoutNumbers(f, states), einDigest: null });
  return hash(a) === hash(b);
}

/**
 * PAY-304: the given W-2 differs from the figures as filed, but only in its EIN
 * and in state numbers that are blank on one of the two.
 */
export function differsInEinOrBlanks(
  employeeId: number,
  taxYear: number,
  given: GivenW2,
  filed: W2HashFigures,
): boolean {
  const { figures } = given;
  if (figures === null || given.boxesHash === w2FiguresHash(employeeId, taxYear, filed)) {
    return false;
  }
  const blank = new Set(
    [...figures.stateLines, ...filed.stateLines]
      .filter((l) => l.stateIdSource === null)
      .map((l) => l.state),
  );
  return sameButEin(employeeId, taxYear, figures, filed, blank);
}

/**
 * PAY-299: the given W-2 differs from the figures as filed only in its EIN
 * (and in numbers of `states` left blank): it was corrected before the year was
 * marked filed with an earlier date, and stays the employee's W-2.
 */
export function differsOnlyInEin(
  employeeId: number,
  taxYear: number,
  given: FrozenFigures,
  filed: W2HashFigures,
  states: ReadonlySet<string>,
): boolean {
  return (
    (given.einDigest ?? null) !== (filed.einDigest ?? null) &&
    sameButEin(employeeId, taxYear, given, filed, states)
  );
}
