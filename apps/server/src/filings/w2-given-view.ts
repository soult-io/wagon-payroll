/**
 * PAY-317: what the W-2/W-3 page says about employees who were given a W-2: whose
 * W-2 of now differs from the filing, which one they have, and whether the
 * ordinary print and "given on paper" are open. It only reads, and returns ids
 * and codes, and the name of somebody who has no W-2 now: never an amount, SSN, EIN
 * or hash.
 */

import { and, eq, inArray } from "drizzle-orm";
import { emailOutbox, employees, w2Furnishings } from "@payroll/db";
import { hasTemplate } from "@payroll/documents";
import { EVENT_TYPE } from "@payroll/notifications";
import { type GivenDiffersEntry, W2_CONSENT_GATE_FROM_TAX_YEAR } from "@payroll/shared";
import { employerOnW2s } from "../company/w2-employer.js";
import type { Db } from "../db.js";
import { canBeGiven, type ReadableW2Figures, type W2Figures } from "./annual.js";
import { linksInForceOf } from "./w2-as-filed-link.js";
import { heldW2, judgeCopy } from "./w2-as-filed-policy.js";
import {
  type CopyContext,
  copyContext,
  copyFactsOf,
  identityChangedSince,
} from "./w2-copy-facts.js";
import {
  type EmployerCorrection,
  type FiledYear,
  type FrozenFigures,
  filedEmployerCorrections,
  filedMismatches,
  filedYearOf,
  type FurnishingRow,
  furnishingRowsByEmployee,
  isDelivered,
  isInHand,
  isSettled,
  latestRow,
  type OrdinaryCopy,
  ordinaryCopies,
  packetCorrected,
  withFiledFigures,
} from "./w2-furnish-core.js";
import { ownCopiesOf } from "./w2-own-copies.js";

type ReadDb = Pick<Db, "select">;

export interface GivenW2View {
  givenDiffers: GivenDiffersEntry[];
  /** The ordinary print packet is open for this employee. */
  canPrint(employeeId: number): boolean;
  /** "Given on paper" is open for this employee. */
  canMarkPaper(employeeId: number): boolean;
}

type Rows = ReadonlyMap<number, readonly FurnishingRow[]>;

/** On hold or not, the W-2 given as it was filed prints again. */
function isPrintable(f: W2Figures): f is ReadableW2Figures {
  return canBeGiven(f) || (f.inForce?.asFiled !== undefined && !f.inForce.unverified);
}

export async function givenW2View(
  db: ReadDb,
  year: number,
  figures: readonly W2Figures[],
): Promise<GivenW2View> {
  const printable = figures.filter(isPrintable);
  const ids = printable.map((f) => f.employeeId);
  const rows = await furnishingRowsByEmployee(db, ids, year);
  const corrections = await filedEmployerCorrections(db, year, printable, rows);
  const copies = await ordinaryCopies(db, year, printable, rows, corrections);
  const hasForm = hasTemplate(year, "fw2");
  const givenDiffers = await givenDiffersOf(db, year, printable, rows, corrections, copies);
  return {
    givenDiffers: await withNames(db, givenDiffers, new Set(figures.map((f) => f.employeeId))),
    canPrint: (id) => hasForm && copies.get(id)?.print === "ok",
    canMarkPaper: (id) => hasForm && copies.get(id)?.mark === "ok",
  };
}

/** The record of the filing changed for them, and they have no W-2 now: no row of the list names them. */
async function withNames(
  db: ReadDb,
  entries: readonly GivenDiffersEntry[],
  withW2: ReadonlySet<number>,
): Promise<GivenDiffersEntry[]> {
  const isUnnamed = (e: GivenDiffersEntry) => e.recordChanged && !withW2.has(e.employeeId);
  const ids = entries.filter(isUnnamed).map((e) => e.employeeId);
  if (ids.length === 0) return [...entries];
  const people = await db
    .select({ id: employees.id, legalName: employees.legalName })
    .from(employees)
    .where(inArray(employees.id, ids));
  const names = new Map(people.map((p) => [p.id, p.legalName]));
  return entries.map((e) => {
    const legalName = names.get(e.employeeId);
    return legalName === undefined ? e : { ...e, legalName };
  });
}

async function givenDiffersOf(
  db: ReadDb,
  year: number,
  figures: readonly ReadableW2Figures[],
  rows: Rows,
  corrections: ReadonlyMap<number, EmployerCorrection>,
  copies: ReadonlyMap<number, OrdinaryCopy>,
): Promise<GivenDiffersEntry[]> {
  const filed = year < W2_CONSENT_GATE_FROM_TAX_YEAR ? null : await filedYearOf(db, year);
  if (filed === null) return [];
  const changed = await givenWhereRevisionsDisagree(db, filed);
  const differing = await whoDiffers(db, filed, figures, rows, corrections);
  const ids = [...new Set([...differing, ...changed.keys()])];
  if (ids.length === 0) return [];
  const employer = await employerOnW2s(db, year);
  const { filing } = employer.history;
  if (filing === null) return [];
  const of = (id: number) => changed.get(id) ?? rows.get(id) ?? [];
  const now = new Map(figures.map((f) => [f.employeeId, f]));
  const inHand = ids.flatMap((id) => of(id).filter(isInHand));
  const ctx = await copyContext(db, year, employer, filing.filedOn, inHand);
  const failed = await failedNotices(db, inHand);
  return ids
    .map((employeeId) => {
      const own = of(employeeId);
      const f = now.get(employeeId);
      const { bounced, reached } = reachedCopies(own, failed);
      const asFiled = filed.revision.figures.get(employeeId) ?? null;
      const changedAfter = gotAnotherAfter(ctx, own, failed, asFiled);
      const isReprint = f !== undefined && isSameReprint(ctx, f, own, copies.get(employeeId));
      return {
        employeeId,
        has: heldW2(reached.map((r) => copyFactsOf(ctx, r, own, asFiled))),
        bounced,
        canReprint: isReprint && !changedAfter,
        ...(changed.has(employeeId) ? { recordChanged: true as const } : {}),
        ...(changedAfter ? { changedAfter: true as const } : {}),
      };
    })
    .sort((a, b) => a.employeeId - b.employeeId);
}

/**
 * PAY-317, PAY-303: given a W-2, not one as filed, and the revisions of
 * the filing don't agree on it (revisionsDisagree); with their copies. Whatever
 * their W-2 is now.
 */
async function givenWhereRevisionsDisagree(
  db: ReadDb,
  { taxYear, revision }: FiledYear,
): Promise<Rows> {
  const ids = [...revision.onlyEarlier, ...revision.conflicting];
  if (ids.length === 0) return new Map();
  const rows = await furnishingRowsByEmployee(db, ids, taxYear);
  const asFiled = await linksInForceOf(db, ids, taxYear);
  const ownCopies = await ownCopiesOf(db, ids, taxYear);
  const isAsFiled = (id: number) => asFiled.has(id) || ownCopies.has(id);
  return new Map([...rows].filter(([id, own]) => isDelivered(own) && !isAsFiled(id)));
}

/** Given a W-2, but not as it was filed, and their next copy would be neither the filed one nor owed. */
async function whoDiffers(
  db: ReadDb,
  filed: FiledYear,
  figures: readonly ReadableW2Figures[],
  rows: Rows,
  corrections: ReadonlyMap<number, EmployerCorrection>,
): Promise<number[]> {
  const given = figures.filter(
    (f) =>
      !isSettled(f) &&
      corrections.get(f.employeeId) !== "owed" &&
      isDelivered(rows.get(f.employeeId) ?? []),
  );
  if (given.length === 0) return [];
  const mismatches = await filedMismatches(db, filed, given);
  const asFiled = await withFiledFigures(db, filed, given);
  return given
    .map((f) => f.employeeId)
    .filter((id) => mismatches.get(id) === "differs" && !asFiled.has(id));
}

/** The email about a posting. */
export interface PostingNotice {
  status: "pending" | "sent" | "failed" | "suppressed";
  /** The last attempt to send it; before one, when it was written. */
  triedAt: Date;
}

/** By furnishing id, the email of each posting among `rows`. Mail and row are written in one transaction, so at one time. */
export async function postingNotices(
  db: ReadDb,
  rows: readonly FurnishingRow[],
): Promise<Map<number, PostingNotice>> {
  const posted = rows.filter((r) => r.method === "portal_notice").map((r) => r.id);
  if (posted.length === 0) return new Map();
  const notices = await db
    .select({
      id: w2Furnishings.id,
      createdAt: w2Furnishings.createdAt,
      status: emailOutbox.status,
      lastAttemptAt: emailOutbox.lastAttemptAt,
    })
    .from(w2Furnishings)
    .innerJoin(employees, eq(employees.id, w2Furnishings.employeeId))
    .innerJoin(
      emailOutbox,
      and(
        eq(emailOutbox.userId, employees.userId),
        eq(emailOutbox.createdAt, w2Furnishings.createdAt),
      ),
    )
    .where(
      and(
        inArray(w2Furnishings.id, posted),
        inArray(emailOutbox.eventType, [EVENT_TYPE.w2Available, EVENT_TYPE.w2Changed]),
      ),
    );
  return new Map(
    notices.map(({ id, createdAt, status, lastAttemptAt }) => [
      id,
      { status: status as PostingNotice["status"], triedAt: lastAttemptAt ?? createdAt },
    ]),
  );
}

/** The postings among `rows` whose email failed. */
export async function failedNotices(
  db: ReadDb,
  rows: readonly FurnishingRow[],
): Promise<Set<number>> {
  const notices = await postingNotices(db, rows);
  return new Set([...notices].filter(([, n]) => n.status === "failed").map(([id]) => id));
}

/**
 * What reached one employee, from all of their rows; `failed`: failedNotices.
 * `bounced`: the last posting didn't arrive, and no paper copy was recorded after
 * it. `reached`: the last copy delivered, or then everything else that did reach
 * them.
 */
export function reachedCopies(
  rows: readonly FurnishingRow[],
  failed: ReadonlySet<number>,
): { bounced: boolean; reached: FurnishingRow[] } {
  const posted = latestRow(rows, "portal_notice");
  const bounced =
    posted !== null &&
    failed.has(posted.id) &&
    (latestRow(rows, "paper_handed")?.id ?? 0) < posted.id;
  if (bounced) return { bounced, reached: inHandOf(rows, failed) };
  const last = latestRow(rows.filter((r) => isDelivered([r])));
  return { bounced, reached: last ? [last] : [] };
}

/** Every copy that is in hand, without the postings whose email failed. */
export function inHandOf(
  rows: readonly FurnishingRow[],
  failed: ReadonlySet<number>,
): FurnishingRow[] {
  return rows.filter((r) => isInHand(r) && !failed.has(r.id));
}

/**
 * After the filing, a copy reached them that isn't the filed W-2. One that differs
 * only in an EIN corrected since stays theirs (PAY-304) and doesn't count.
 * `filed`: their figures in the latest revision.
 */
export function gotAnotherAfter(
  ctx: CopyContext,
  rows: readonly FurnishingRow[],
  failed: ReadonlySet<number>,
  filed: FrozenFigures | null,
): boolean {
  return inHandOf(rows, failed)
    .map((r) => copyFactsOf(ctx, r, rows, filed))
    .map((c) => (c.figures === "ein" ? { ...c, figures: "same" as const } : c))
    .some((c) => judgeCopy(c) === "different_after");
}

/** The packet would be the very copy they have: figures, mark, name and SSN. */
function isSameReprint(
  ctx: CopyContext,
  f: ReadableW2Figures,
  rows: readonly FurnishingRow[],
  copy: OrdinaryCopy | undefined,
): boolean {
  const held = latestRow(rows.filter(isInHand));
  if (held === null || copy?.print !== "ok" || !copy.isHeld) return false;
  return packetCorrected(rows, ctx.year, f) === held.corrected && !identityChangedSince(ctx, held);
}
