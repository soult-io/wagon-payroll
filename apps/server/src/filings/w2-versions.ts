/**
 * PAY-223 PR-2: W-2 versions — the read model over w2_furnishings and
 * w2_furnished_figures, and the render of one frozen version.
 *
 * 26 CFR 31.6051-1(j)(6): every W-2 furnished on a Web site stays reachable
 * through the year's window, corrections or filings notwithstanding.
 *
 * - A version is a distinct (hash_version, boxes_hash) among an
 *   employee-year's furnishing rows, numbered 1..k by its first row (id
 *   order; rows are append-only, so the numbering is stable). The employee
 *   counts online rows only (portal_notice, employee_download; D-4); the
 *   admin counts every method (D-8). kind, postedOn (company-local date) and
 *   the CORRECTED mark come from that first row (D-F2). PAY-317: the W-2 given as
 *   it was filed takes kind and mark from its record, also when an earlier
 *   download has the same figures.
 * - A version renders from its FROZEN figures (D-1: the hash input only);
 *   identity fields (SSN, name, address) come from current data at render
 *   time. PAY-299: the EIN (box b, and box 15 for the IL/NY default) is the
 *   one the version was given with (company/w2-ein.ts). PAY-304: so are the
 *   employer name and address (box c), unless nobody can tell which they were
 *   (`employerNotKnown`; company/w2-employer.ts). Box 15 is else the
 *   frozen entered-ID ciphertext (OD-3 A, decrypted here only), or blank.
 * - Read-time integrity check: the frozen figures must re-hash to their key
 *   and each entered line's ciphertext must match its digest; otherwise the
 *   version is refused and one fixed line is logged (error class only).
 * - A version download records nothing (D-6): no furnishing row, no mail,
 *   no audit row. The hash and the frozen figures never leave the server.
 */

import { and, eq, inArray } from "drizzle-orm";
import { w2FurnishedFigures } from "@payroll/db";
import { hasTemplate, renderW2AdminCopyD, renderW2EmployeePacket } from "@payroll/documents";
import { copyNotKnown, type YearEmployer } from "../company/w2-employer.js";
import type { AppConfig } from "../config.js";
import type { Db } from "../db.js";
import { lockEmployee } from "../payroll/locks.js";
import { localDate } from "../payroll/run-dates.js";
import {
  FormNotAvailableError,
  isW2Available,
  isW2Blocked,
  type W2Figures,
  w2AvailableOn,
} from "./annual.js";
import { FilingServiceError } from "./shared.js";
import { type AsFiledLink, linksOf } from "./w2-as-filed-link.js";
import { onlineW2Windows } from "./w2-consent.js";
import { frozenW2Input, loadVerified, VersionNotAvailableError } from "./w2-frozen.js";
import {
  type CopyFigures,
  copyHash,
  type FurnishingRow,
  furnishingRows,
  furnishingRowsByEmployee,
  givenAt,
  hashVersionFor,
  latestRow,
} from "./w2-furnish-core.js";
import { type FurnishedVia, onlineHash } from "./w2-furnish.js";

export { VersionNotAvailableError, VersionUnreadableError } from "./w2-frozen.js";

interface Deps {
  db: Db;
  config: AppConfig;
}

type ReadDb = Pick<Db, "select">;

/** The online methods: a W-2 posted (portal_notice) or downloaded (employee_download). */
const ONLINE_METHODS: ReadonlySet<string> = new Set(["portal_notice", "employee_download"]);

/** How a version first reached the employee (admin view); backfill = "unknown". */
const VIA: Record<string, Exclude<FurnishedVia, "none">> = {
  portal_notice: "online",
  employee_download: "online",
  backfill: "unknown",
  admin_print: "printed",
  paper_handed: "paper",
};

/** One version of an employee-year (server-side: the hash never leaves it). */
export interface W2Version {
  version: number;
  kind: "original" | "corrected";
  /** Company-local date of the version's first row. */
  postedOn: string;
  /** The CORRECTED mark of the version's PDF: its first row's flag. */
  corrected: boolean;
  via: Exclude<FurnishedVia, "none">;
  hashVersion: number;
  boxesHash: string;
  frozen: boolean;
}

/** PAY-304: nobody can tell which employer name and address (box c) a W-2 shows. A code only. */
export interface EmployerFlag {
  employerNotKnown?: true;
}

/** The employee list item's version (no amount, hash, id or reason). */
export interface MyW2VersionView extends EmployerFlag {
  version: number;
  kind: "original" | "corrected";
  postedOn: string;
  current: boolean;
  downloadable: boolean;
}

/** The admin list row's version. */
export interface AdminW2VersionView extends EmployerFlag {
  version: number;
  kind: "original" | "corrected";
  postedOn: string;
  via: Exclude<FurnishedVia, "none">;
  current: boolean;
  frozen: boolean;
}

function keyOf(hashVersion: number, boxesHash: string): string {
  return `${hashVersion}:${boxesHash}`;
}

/** The mark of each version that was given as filed, by keyOf. */
type LinkedMarks = ReadonlyMap<string, { corrected: boolean }>;

function linkedMarks(link: AsFiledLink | undefined): LinkedMarks {
  if (link === undefined) return new Map();
  const { taxYear, boxesHash, corrected } = link;
  return new Map([[keyOf(hashVersionFor(taxYear), boxesHash), { corrected }]]);
}

/** Group rows into versions by their first row (id order). Pure. */
export function versionsOf(
  rows: readonly FurnishingRow[],
  frozenKeys: ReadonlySet<string>,
  appTz: string,
  links?: LinkedMarks,
): W2Version[] {
  const seen = new Set<string>();
  const out: W2Version[] = [];
  for (const r of [...rows].sort((a, b) => a.id - b.id)) {
    const key = keyOf(r.hashVersion, r.boxesHash);
    if (seen.has(key)) continue;
    seen.add(key);
    const { corrected } = links?.get(key) ?? r;
    out.push({
      version: out.length + 1,
      kind: corrected ? "corrected" : "original",
      postedOn: localDate(r.furnishedAt, appTz),
      corrected,
      via: VIA[r.method] ?? "unknown",
      hashVersion: r.hashVersion,
      boxesHash: r.boxesHash,
      frozen: frozenKeys.has(key),
    });
  }
  return out;
}

/** The frozen keys of many employees in one year, by employee. */
async function frozenKeysByEmployee(
  db: ReadDb,
  employeeIds: readonly number[],
  year: number,
): Promise<Map<number, Set<string>>> {
  const out = new Map<number, Set<string>>();
  if (employeeIds.length === 0) return out;
  const rows = await db
    .select({
      employeeId: w2FurnishedFigures.employeeId,
      hashVersion: w2FurnishedFigures.hashVersion,
      boxesHash: w2FurnishedFigures.boxesHash,
    })
    .from(w2FurnishedFigures)
    .where(
      and(
        inArray(w2FurnishedFigures.employeeId, [...employeeIds]),
        eq(w2FurnishedFigures.taxYear, year),
      ),
    );
  for (const r of rows) {
    const set = out.get(r.employeeId) ?? new Set<string>();
    set.add(keyOf(r.hashVersion, r.boxesHash));
    out.set(r.employeeId, set);
  }
  return out;
}

/** D-4: the versions posted online to the employee (online rows only). */
export async function onlineVersions(
  db: ReadDb,
  employeeId: number,
  year: number,
  appTz: string,
): Promise<W2Version[]> {
  const rows = (await furnishingRows(db, employeeId, year)).filter((r) =>
    ONLINE_METHODS.has(r.method),
  );
  return versionsOfOne(db, employeeId, year, rows, appTz);
}

/** versionsOf with what the database holds about one employee-year. */
async function versionsOfOne(
  db: ReadDb,
  employeeId: number,
  year: number,
  rows: readonly FurnishingRow[],
  appTz: string,
): Promise<W2Version[]> {
  if (rows.length === 0) return [];
  const frozen = (await frozenKeysByEmployee(db, [employeeId], year)).get(employeeId);
  const link = (await linksOf(db, [employeeId], year)).get(employeeId);
  return versionsOf(rows, frozen ?? new Set(), appTz, linkedMarks(link));
}

/** D-8: every version of the employee-year, any method (admin records). */
export async function allVersions(
  db: ReadDb,
  employeeId: number,
  year: number,
  appTz: string,
): Promise<W2Version[]> {
  const rows = await furnishingRows(db, employeeId, year);
  return versionsOfOne(db, employeeId, year, rows, appTz);
}

/** The version is the W-2 hashed `current` (the one online now, or the W-2 of now) under the year's hash version. */
function isCurrent(v: W2Version, current: string | null, year: number): boolean {
  return current !== null && v.hashVersion === hashVersionFor(year) && v.boxesHash === current;
}

/** The flag of one version. PAY-317: none on the W-2 given as filed; the record of it names box c. */
function employerFlag(
  v: Pick<W2Version, "hashVersion" | "boxesHash">,
  rows: readonly FurnishingRow[],
  year: number,
  employer: YearEmployer,
  link: AsFiledLink | undefined,
): EmployerFlag {
  if (link?.boxesHash === v.boxesHash && v.hashVersion === hashVersionFor(year)) return {};
  return copyNotKnown(employer, givenAt(rows, year, v)) ? { employerNotKnown: true } : {};
}

/** The flag of each employee's latest W-2 of the year. */
export async function employerFlags(
  db: ReadDb,
  employeeIds: readonly number[],
  year: number,
  employer: YearEmployer,
): Promise<Map<number, EmployerFlag>> {
  const flags = new Map<number, EmployerFlag>();
  const links = await linksOf(db, employeeIds, year);
  for (const [id, rows] of await furnishingRowsByEmployee(db, employeeIds, year)) {
    const latest = latestRow(rows);
    if (latest) flags.set(id, employerFlag(latest, rows, year, employer, links.get(id)));
  }
  return flags;
}

/**
 * The employee list's `versions` of one year: downloadable = frozen and the
 * year inside its (j)(6) window on `today` (onlineW2Windows; D-5 A, the
 * same gate for active and former employees, consent not re-checked).
 */
export async function myW2Versions(
  deps: Deps,
  employeeId: number,
  year: number,
  today: string,
  employer: YearEmployer,
): Promise<MyW2VersionView[]> {
  const { db, config } = deps;
  const versions = await onlineVersions(db, employeeId, year, config.appTz);
  if (versions.length === 0) return [];
  const current = await onlineHash(db, employeeId, year);
  const windows = await onlineW2Windows(db, employeeId, today, config.appTz);
  const open = windows.some((w) => w.taxYear === year);
  // Of any method: a version can have been handed out on paper before it was online.
  const rows = await furnishingRows(db, employeeId, year);
  const link = (await linksOf(db, [employeeId], year)).get(employeeId);
  return versions.map((v) => ({
    version: v.version,
    kind: v.kind,
    postedOn: v.postedOn,
    current: isCurrent(v, current, year),
    downloadable: v.frozen && open,
    ...employerFlag(v, rows, year, employer, link),
  }));
}

/** The admin list's `versions` of every listed W-2, by employee (all methods). */
export async function adminW2Versions(
  deps: Deps,
  year: number,
  figures: readonly W2Figures[],
  employer: YearEmployer,
): Promise<Map<number, AdminW2VersionView[]>> {
  const ids = figures.map((f) => f.employeeId);
  const rows = await furnishingRowsByEmployee(deps.db, ids, year);
  const frozen = await frozenKeysByEmployee(deps.db, ids, year);
  const links = await linksOf(deps.db, ids, year);
  const out = new Map<number, AdminW2VersionView[]>();
  for (const f of figures) {
    const current =
      isW2Blocked(f) || f.box1Cents === null
        ? null
        : copyHash(f.employeeId, year, f as CopyFigures);
    const link = links.get(f.employeeId);
    const versions = versionsOf(
      rows.get(f.employeeId) ?? [],
      frozen.get(f.employeeId) ?? new Set(),
      deps.config.appTz,
      linkedMarks(link),
    );
    out.set(
      f.employeeId,
      versions.map((v) => ({
        version: v.version,
        kind: v.kind,
        postedOn: v.postedOn,
        via: v.via,
        current: isCurrent(v, current, year),
        frozen: v.frozen,
        ...employerFlag(v, rows.get(f.employeeId) ?? [], year, employer, link),
      })),
    );
  }
  return out;
}

// ---------------------------------------------------------------------------
// Render one version
// ---------------------------------------------------------------------------

/** January gate and bundled form, before any version or PII is read. */
function assertRenderable(year: number, today: string): void {
  if (!isW2Available(year, today)) {
    throw new FilingServiceError(
      "invalid_transition",
      `W-2 for ${year} becomes available on ${w2AvailableOn(year)}`,
    );
  }
  if (!hasTemplate(year, "fw2")) throw new FormNotAvailableError(year);
}

/**
 * The employee packet of online version `n` (brief §6): under the employee
 * lock, in one transaction that writes nothing (D-6). Refused
 * (VersionNotAvailableError) outside the year's (j)(6) window on
 * `windowToday`, for an unknown n, or an unfrozen version;
 * VersionUnreadableError on an integrity failure. CORRECTED per the
 * version's first online row.
 */
export async function renderMyW2Version(
  deps: Deps,
  employeeId: number,
  year: number,
  n: number,
  windowToday: string,
): Promise<Buffer> {
  return deps.db.transaction(async (tx) => {
    await lockEmployee(tx, employeeId);
    assertRenderable(year, localDate(new Date(), deps.config.appTz));
    const windows = await onlineW2Windows(tx, employeeId, windowToday, deps.config.appTz);
    if (!windows.some((w) => w.taxYear === year)) throw new VersionNotAvailableError();
    const v = (await onlineVersions(tx, employeeId, year, deps.config.appTz))[n - 1];
    if (!v?.frozen) throw new VersionNotAvailableError();
    const verified = await loadVerified(tx, employeeId, year, v);
    const txDeps = { db: tx, config: deps.config };
    const input = await frozenW2Input(txDeps, employeeId, year, verified);
    return renderW2EmployeePacket(input, { corrected: v.corrected });
  });
}

/**
 * Admin Copy D of version `n` (any method, D-8): no window gate, never
 * marked, writes nothing. VersionNotAvailableError for an unknown n, a
 * never-furnished employee-year or an unfrozen version;
 * VersionUnreadableError on an integrity failure.
 */
export async function renderW2VersionCopyD(
  deps: Deps,
  employeeId: number,
  year: number,
  n: number,
): Promise<Buffer> {
  assertRenderable(year, localDate(new Date(), deps.config.appTz));
  const v = (await allVersions(deps.db, employeeId, year, deps.config.appTz))[n - 1];
  if (!v?.frozen) throw new VersionNotAvailableError();
  const verified = await loadVerified(deps.db, employeeId, year, v);
  const input = await frozenW2Input(deps, employeeId, year, verified);
  return renderW2AdminCopyD(input);
}

/**
 * `?version=` of a W-2 PDF route: absent → null (the current figures); an
 * integer 1-50 written in plain digits → n; anything else (repeated,
 * signed, decimal, empty, out of range) → "invalid".
 */
export function parseVersionParam(query: unknown): number | null | "invalid" {
  const raw = (query as { version?: unknown } | null)?.version;
  if (raw === undefined) return null;
  if (typeof raw !== "string" || !/^\d{1,2}$/.test(raw)) return "invalid";
  const n = Number(raw);
  return n >= 1 && n <= 50 ? n : "invalid";
}
