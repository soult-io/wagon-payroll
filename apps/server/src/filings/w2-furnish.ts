/**
 * PAY-206: W-2 furnishing record and CORRECTED employee copies — the flows.
 *
 * Rulings (federal-payroll-tax-sme, 2026-10-03): 2026 General Instructions
 * for Forms W-2 and W-3, p.28 — an error found after the W-2 went to the
 * employee but before it went to SSA: a new W-2 with the correct figures,
 * "CORRECTED" on the employee's new Copies B, C and 2; Copy A to SSA
 * unmarked. 26 CFR 31.6051-1(j)(5): electronic furnishing = posted +
 * notified, with consent.
 *
 * A W-2 counts as furnished from the earliest moment the employee could hold
 * a copy with those figures (w2_furnishings, append-only). Every furnishing
 * write runs in one transaction: lockEmployee → read the figures → insert
 * (R10). The figures hash never leaves the database.
 */

import { and, desc, eq, gte, inArray, like, notExists, or, sql } from "drizzle-orm";
import {
  appSettings,
  auditEvents,
  authUser,
  emailOutbox,
  employees,
  taxFilings,
  w2FurnishedFigures,
  w2Furnishings,
} from "@payroll/db";
import { hasTemplate, renderW2EmployeePacket, type W2Input } from "@payroll/documents";
import { EVENT_TYPE, w2Changed as tplW2Changed } from "@payroll/notifications";
import { STATE_ID_MIN_YEAR, W2_CONSENT_GATE_FROM_TAX_YEAR } from "@payroll/shared";
import type { Db } from "../db.js";
import type { AppConfig } from "../config.js";
import { templateContext } from "../notify/outbox.js";
import { lockEmployee, type Tx } from "../payroll/locks.js";
import { localDate } from "../payroll/run-dates.js";
import { employerOnW2s } from "../company/w2-employer.js";
import { AnnualFiguresDefectError } from "./w2-boxes.js";
import {
  employeeW2Figures,
  FormNotAvailableError,
  isW2Available,
  isW2Blocked,
  MissingTaxConfigError,
  notifiedYears,
  readableBoxes,
  type ReadableW2Figures,
  W2BlockedError,
  type W2Figures,
  w2AvailableOn,
  w2FiguresForYear,
  w2InputWithBoxes,
  w2StateLinesByEmployee,
} from "./annual.js";
import {
  type CopyFigures,
  copyHash,
  countedRows,
  electronicW2AccessThrough,
  type EmployerCorrection,
  employerCorrectionOf,
  filedEmployerCorrections,
  filedMismatches,
  filedYearOf,
  type FurnishingRow,
  furnishingRows,
  furnishingRowsByEmployee,
  freezeFigures,
  furnishingState,
  hashVersionFor,
  isSettled,
  revisionsDisagree,
  heldCopy,
  isCorrected,
  latestGivenCopies,
  latestRow,
  ONLINE_METHODS,
  onlineAfterFiling,
  offChannelCutoff,
  offChannelCutoffs,
  ordinaryCopies,
  packetCorrected,
  recordChanged,
  recordFurnishing,
  showsStateNumber,
  withoutCopy,
  withoutOwnCopy,
  isPostedForEmployer,
  w2FiguresHash,
  isDelivered,
} from "./w2-furnish-core.js";
import {
  type AsFiledLink,
  linkInForce,
  REPRINTED_AS_FILED,
  writeAsFiledEvent,
} from "./w2-as-filed-link.js";
import { W2AsFiledError } from "./w2-as-filed-policy.js";
import { ownCopiesOf } from "./w2-own-copies.js";
import {
  assertFormPrints,
  frozenW2Input,
  loadVerified,
  printableFormCount,
  VersionNotAvailableError,
  VersionUnreadableError,
} from "./w2-frozen.js";
import { errorClass, FILING_CLOSE_LOCK, FilingServiceError } from "./shared.js";
import { filedCorrectionsOf, staysDueOnline } from "./w2-filed-correction.js";
import {
  consentCoversYear,
  consentRowOf,
  electronicW2Channel,
  onlineW2Windows,
} from "./w2-consent.js";
import { furnishCurrent } from "./w2-furnish-core.js";

export {
  type FurnishingRef,
  type FurnishingRow,
  type FurnishingState,
  type FurnishMethod,
  electronicW2AccessThrough,
  FrozenFiguresRaceError,
  furnishCurrent,
  furnishingRows,
  furnishingState,
  hashVersionFor,
  isCorrected,
  latestRow,
  recordFurnishing,
  W2_HASH_VERSION,
  w2BoxesHash,
  w2FiguresHash,
} from "./w2-furnish-core.js";

interface Deps {
  db: Db;
  config: AppConfig;
}

// ---------------------------------------------------------------------------
// Furnishing on render (employee download, admin print packet)
// ---------------------------------------------------------------------------

/**
 * PAY-217: a former employee asked for a year that is not online for them
 * — never furnished online, its window closed, or the copy due online was
 * never posted (SME ruling R3, reading B). One error for every cause (no
 * enumeration); the route answers 409 w2_not_available.
 */
export class W2NotAvailableError extends Error {
  constructor() {
    super("W-2 not available online");
    this.name = "W2NotAvailableError";
  }
}

/**
 * PAY-217 (SME R3): some online furnishing of the year carries `hash` —
 * the figures were posted (or downloaded) online, so a former employee may
 * get them again. A correction not yet posted by the daily reconcile has
 * no such row.
 */
function figuresWentOnline(rows: readonly FurnishingRow[], hash: string, year: number): boolean {
  const version = hashVersionFor(year);
  return rows.some(
    (r) => ONLINE_METHODS.has(r.method) && r.boxesHash === hash && r.hashVersion === version,
  );
}

/**
 * PAY-217: true when a former employee's download of `year` would succeed
 * on its figures — the copy the download shows went online (onlineHash).
 * The list's `downloadable` flag; the PDF route re-checks under the lock.
 */
export async function currentFiguresWentOnline(
  db: Pick<Db, "select">,
  employeeId: number,
  year: number,
): Promise<boolean> {
  const hash = await onlineHash(db, employeeId, year);
  if (hash === null) return false;
  return figuresWentOnline(await furnishingRows(db, employeeId, year), hash, year);
}

/**
 * R2/R7: build the employee packet for the CURRENT figures, record the
 * furnishing and render the PDF in ONE transaction (a download may instead
 * render the copy the employee keeps, onlineChoice, which records nothing): lock → figures → insert
 * → render. The row commits only when the PDF bytes exist (PR-3 R2): a
 * render failure rolls the row back, and no copy leaves without a record.
 * Rendering takes no lock, so the lock order (employee advisory lock →
 * FILING_CLOSE_LOCK → SYNC_LOCK) is unchanged; the employee lock is held for
 * the render (about a second). CORRECTED when the employee may hold a copy
 * with other figures.
 *
 * PAY-217 `formerEmployee`: after the lock, the year must be inside an
 * online window on `today` (onlineW2Windows) and the copy due online must
 * have gone online (figuresWentOnline) — else W2NotAvailableError and
 * nothing is recorded or rendered. Both checks sit inside the locked
 * transaction, so a correction committing meanwhile is never rendered
 * before the reconcile posts it.
 *
 * PAY-317: the packet of an employee who was given the W-2 as it was filed is
 * that copy again (reprintAsFiled), whatever their W-2 says now. PAY-303: a
 * download that only the copies online decide comes before it too (keptOnline).
 * After the owner's own copies there is no packet.
 */
export async function furnishAndRender(
  deps: Deps,
  employeeId: number,
  year: number,
  furnishing: {
    method: "employee_download" | "admin_print";
    actorId: string;
    formerEmployee?: { today: string };
  },
): Promise<Buffer> {
  return deps.db.transaction(async (tx) => {
    await lockEmployee(tx, employeeId);
    if (furnishing.formerEmployee) {
      await assertOnlineWindow(tx, employeeId, year, furnishing.formerEmployee.today, deps.config);
    }
    const given = await packetAsGiven(
      { db: tx, config: deps.config },
      employeeId,
      year,
      furnishing,
    );
    if (given) return given;
    const { input, boxes } = await w2InputWithBoxes(
      { db: tx, config: deps.config },
      employeeId,
      year,
      // PAY-208: the January gate on the company-local date, like the list.
      { requireBundledForm: true, today: localDate(new Date(), deps.config.appTz) },
    );
    const earlier = await copyToRender(tx, year, boxes, furnishing.method);
    if (furnishing.formerEmployee) {
      const hash = earlier?.boxesHash ?? copyHash(employeeId, year, boxes);
      await assertWentOnline(tx, employeeId, year, hash);
    }
    if (earlier) {
      const kept = await keptInput({ db: tx, config: deps.config }, boxes, year, earlier);
      return renderW2EmployeePacket(kept, { corrected: earlier.corrected });
    }
    const { corrected } = await furnishCurrent(tx, {
      employeeId,
      taxYear: year,
      figures: boxes,
      method: furnishing.method,
      actorId: furnishing.actorId,
    });
    const copy = boxes.inForce
      ? await inForceInput({ db: tx, config: deps.config }, employeeId, year, boxes.inForce)
      : input;
    return renderW2EmployeePacket(copy, { corrected });
  });
}

/**
 * The packet of a copy the employee has, whatever their W-2 says now: the W-2 as
 * filed again, or online what keptOnline says. null: their W-2 of now decides.
 */
async function packetAsGiven(
  deps: { db: Tx; config: AppConfig },
  employeeId: number,
  year: number,
  { method, actorId }: { method: "employee_download" | "admin_print"; actorId: string },
): Promise<Buffer | null> {
  if (method === "admin_print") {
    await assertNoOwnCopy(deps.db, employeeId, year);
    const link = await linkInForce(deps.db, employeeId, year);
    return link && reprintAsFiled(deps, link, actorId);
  }
  const online = await keptOnline(deps.db, employeeId, year);
  return online === undefined ? null : renderOnline(deps, employeeId, year, online);
}

/** The download that keptOnline decides. It records nothing: the employee has this copy already. */
async function renderOnline(
  deps: { db: Tx; config: AppConfig },
  employeeId: number,
  year: number,
  copy: KeptCopy | "refused",
): Promise<Buffer> {
  assertW2Available(year, deps.config);
  if (!hasTemplate(year, "fw2")) throw new FormNotAvailableError(year);
  if (copy === "refused") throw new W2BlockedError([]);
  const input = await inForceInput(deps, employeeId, year, copy);
  return renderW2EmployeePacket(input, { corrected: copy.corrected });
}

/** The January gate, by the company's calendar. */
function assertW2Available(year: number, { appTz }: Pick<AppConfig, "appTz">): void {
  if (isW2Available(year, localDate(new Date(), appTz))) return;
  throw new FilingServiceError(
    "invalid_transition",
    `W-2 for ${year} becomes available on ${w2AvailableOn(year)}`,
  );
}

/** PAY-317: the owner's own copies are on record, so the app gives out no other paper. */
async function assertNoOwnCopy(tx: Tx, employeeId: number, year: number): Promise<void> {
  const own = await ownCopiesOf(tx, [employeeId], year);
  if (own.size > 0) throw new W2AsFiledError("w2_already_given");
}

/**
 * The packet of the W-2 as it was given, with its mark. It records an event but
 * no furnishing: the employee has this copy already. Refused once the filing on
 * record has other figures for them: then nobody can say which W-2 is right.
 */
async function reprintAsFiled(
  deps: { db: Tx; config: AppConfig },
  link: AsFiledLink,
  actorId: string,
): Promise<Buffer> {
  const { employeeId, taxYear, revision, furnishingId, corrected } = link;
  if (!hasTemplate(taxYear, "fw2")) throw new FormNotAvailableError(taxYear);
  if (link.unverified) throw new W2BlockedError([]);
  const filed = await filedYearOf(deps.db, taxYear);
  if (filed === null || recordChanged(filed, link)) {
    throw new W2AsFiledError("w2_revisions_differ");
  }
  const input = await inForceInput(deps, employeeId, taxYear, link);
  // Before the event: a copy that can't print leaves none.
  assertFormPrints(input);
  await writeAsFiledEvent(deps.db, {
    action: REPRINTED_AS_FILED,
    employeeId,
    actorId,
    after: { taxYear, revision, furnishingId },
  });
  return renderW2EmployeePacket(input, { corrected });
}

/** The packet input of a copy the employee keeps; PAY-317: the W-2 as filed is checked as its print was. */
async function keptInput(
  deps: { db: Tx; config: AppConfig },
  figures: ReadableW2Figures,
  year: number,
  copy: KeptCopy,
): Promise<W2Input> {
  const input = await inForceInput(deps, figures.employeeId, year, copy);
  if (figures.inForce?.asFiled) assertFormPrints(input);
  return input;
}

/** PAY-316, PAY-317: the W-2 doesn't match the filing, so it isn't printed or marked as given (ordinaryCopies). */
export class W2NotAsFiledError extends Error {
  constructor() {
    super("W-2 does not match the filing");
    this.name = "W2NotAsFiledError";
  }
}

/**
 * The given copy to render; null: the W-2 of now. PAY-316: refuses a first
 * download, or a print, of a W-2 that doesn't match the filing.
 */
async function copyToRender(
  tx: Tx,
  year: number,
  figures: ReadableW2Figures,
  method: "employee_download" | "admin_print",
): Promise<KeptCopy | null> {
  if (method === "admin_print") {
    await assertAsFiled(tx, year, figures, "print");
    return null;
  }
  const choice = await onlineChoice(tx, year, figures);
  if (choice === "refused") throw new W2BlockedError([]);
  return choice === "now" ? null : choice;
}

/**
 * PAY-316, PAY-317: throws W2NotAsFiledError when the packet, or "given on
 * paper", would give out a W-2 that may not go out next to the filing
 * (ordinaryCopies). The caller holds the employee lock.
 */
async function assertAsFiled(
  tx: Tx,
  year: number,
  figures: ReadableW2Figures,
  action: "print" | "mark",
): Promise<void> {
  const { employeeId } = figures;
  if (figures.inForce?.unverified) throw new W2BlockedError([]);
  const rows = new Map([[employeeId, await furnishingRows(tx, employeeId, year)]]);
  const corrections = await filedEmployerCorrections(tx, year, [figures], rows);
  const copies = await ordinaryCopies(tx, year, [figures], rows, corrections);
  // "w2_not_ready" is left to recordFurnishing, which refuses it itself.
  if (copies.get(employeeId)?.[action] === "w2_not_as_filed") throw new W2NotAsFiledError();
}

/** PAY-217: the W-2 with this hash went online (figuresWentOnline), or W2NotAvailableError. */
async function assertWentOnline(
  tx: Tx,
  employeeId: number,
  year: number,
  hash: string,
): Promise<void> {
  const rows = await furnishingRows(tx, employeeId, year);
  if (!figuresWentOnline(rows, hash, year)) throw new W2NotAvailableError();
}

/** PAY-217: a former employee's year is inside an online window on `today`, or W2NotAvailableError. */
async function assertOnlineWindow(
  tx: Tx,
  employeeId: number,
  year: number,
  today: string,
  config: AppConfig,
): Promise<void> {
  const windows = await onlineW2Windows(tx, employeeId, today, config.appTz);
  if (!windows.some((w) => w.taxYear === year)) throw new W2NotAvailableError();
}

/**
 * PAY-222 part 2: the packet input of the given W-2 that stays in force, from
 * its frozen figures and number. A copy that can't be read any more holds the
 * W-2 (409 w2_not_ready), like any other W-2 that can't be printed.
 */
async function inForceInput(
  deps: { db: Tx; config: AppConfig },
  employeeId: number,
  year: number,
  inForce: { boxesHash: string },
): Promise<W2Input> {
  try {
    const verified = await loadVerified(deps.db, employeeId, year, {
      hashVersion: hashVersionFor(year),
      boxesHash: inForce.boxesHash,
    });
    return await frozenW2Input(deps, employeeId, year, verified);
  } catch (err) {
    if (err instanceof VersionNotAvailableError || err instanceof VersionUnreadableError) {
      throw new W2BlockedError([]);
    }
    throw err;
  }
}

/**
 * R8: the admin handed the employee the current W-2 on paper. Idempotent
 * while the figures stand: no new row (and no audit row) when the latest
 * paper_handed already carries them (review round D2). Throws the W-2
 * service errors (not_found, W2BlockedError, …); FormNotAvailableError
 * (409 form_not_available) when the year has no bundled W-2 form — no
 * paper copy can have been printed (D8). PAY-317: refused, before their W-2 of
 * now is read, for an employee who was given the one that was filed, printed here
 * or the owner's own copy.
 */
export async function markFurnishedOnPaper(
  deps: Deps,
  employeeId: number,
  year: number,
  actorId: string,
): Promise<{ corrected: boolean }> {
  return deps.db.transaction(async (tx) => {
    await lockEmployee(tx, employeeId);
    await assertNoOwnCopy(tx, employeeId, year);
    if (await linkInForce(tx, employeeId, year)) throw new W2AsFiledError("w2_already_given");
    assertW2Available(year, deps.config);
    if (!hasTemplate(year, "fw2")) throw new FormNotAvailableError(year);
    const figures = readableBoxes(await employeeW2Figures(tx, employeeId, year));
    if (figures.inForce?.unverified) throw new W2BlockedError([]);
    await assertAsFiled(tx, year, figures, "mark");
    const { corrected, inserted } = await furnishCurrent(tx, {
      employeeId,
      taxYear: year,
      figures,
      method: "paper_handed",
      actorId,
    });
    if (inserted) {
      await tx.insert(auditEvents).values({
        actorId,
        action: "w2_furnishing.paper_handed",
        entity: "employee",
        entityId: String(employeeId),
        before: null,
        after: { taxYear: year, corrected },
      });
    }
    return { corrected };
  });
}

// ---------------------------------------------------------------------------
// Read side (admin list, employee list)
// ---------------------------------------------------------------------------

/** How the latest furnishing reached the employee; "unknown" = backfill (D7). */
export type FurnishedVia = "none" | "online" | "printed" | "paper" | "unknown";

const VIA: Record<string, FurnishedVia> = {
  portal_notice: "online",
  employee_download: "online",
  backfill: "unknown",
  admin_print: "printed",
  paper_handed: "paper",
};

export interface FurnishingView {
  corrected: boolean;
  correctionToFurnish: boolean;
  /**
   * PAY-304: owed in a filed year for the employer name or address. Without
   * correctionToFurnish: called wrong on the W-2 of now, and no copy may go out.
   */
  employerCorrectionOwed?: true;
  /** PAY-304 (ruling 72): with it, but a copy from the app may not match the W-2 as filed: none is made. */
  employerCorrectionBlocked?: true;
  furnished: FurnishedVia;
  /** Company-local (APP_TZ) date of the latest furnishing. */
  furnishedOn: string | null;
}

/** Not printable now: an issue, unreadable boxes, or a given copy that can't be verified. */
function isOnHold(f: W2Figures): boolean {
  return isW2Blocked(f) || f.box1Cents === null || f.inForce?.unverified === true;
}

/**
 * R8 list fields for one W-2 (a blocked or unverified W-2 is never "corrected").
 * PAY-317: nor is one given as it was filed, printed here or the owner's own copy: a
 * difference that is left takes a Form W-2c.
 */
function viewOf(
  f: W2Figures,
  year: number,
  rows: readonly FurnishingRow[],
  channel: { consented: boolean; electronicUntil: Date | null },
  appTz: string,
): FurnishingView {
  const blocked = isOnHold(f);
  const settled = isSettled(f);
  const version = hashVersionFor(year);
  const opts = { ...channel, version };
  const state = blocked
    ? furnishingState(rows, "", opts)
    : furnishingState(
        countedRows(rows, f),
        copyHash(f.employeeId, year, f as ReadableW2Figures),
        opts,
      );
  const latest = latestRow(rows);
  return {
    corrected: !blocked && !settled && state.corrected,
    correctionToFurnish: !blocked && !settled && state.correctionToFurnish,
    furnished: latest ? (VIA[latest.method] ?? "unknown") : "none",
    furnishedOn: latest ? localDate(latest.furnishedAt, appTz) : null,
  };
}

/**
 * PAY-317: their W-2 of now isn't the filed one and isn't printed, so no
 * corrected copy is made of it. When the EIN as filed isn't recorded, whoever
 * has a W-2 is sent to support for it, except where the revisions of the filing
 * don't agree on the W-2: the EIN isn't their reason. PAY-303: nor is a corrected
 * copy owed to those when they may print the copy they have again.
 */
async function differentFromFiled(
  db: Pick<Db, "select">,
  year: number,
  figures: readonly ReadableW2Figures[],
  rows: ReadonlyMap<number, readonly FurnishingRow[]>,
  corrections: ReadonlyMap<number, EmployerCorrection>,
): Promise<Set<number>> {
  const filed = year < W2_CONSENT_GATE_FROM_TAX_YEAR ? null : await filedYearOf(db, year);
  if (filed === null) return new Set();
  const { einNotRecorded: isEinUnknown, revision } = filed;
  const isForEin = (id: number) =>
    isEinUnknown && !revisionsDisagree(revision, id) && isDelivered(rows.get(id) ?? []);
  const copies = await ordinaryCopies(db, year, figures, rows, corrections);
  const isDifferent = (id: number) => {
    const print = copies.get(id)?.print;
    if (print === "ok") return revisionsDisagree(revision, id);
    return print === "w2_not_as_filed" && !isForEin(id);
  };
  return new Set(figures.map((f) => f.employeeId).filter(isDifferent));
}

/** R8: furnishing fields for every W-2 of the year, by employee. */
export async function furnishingViews(
  deps: Deps,
  year: number,
  figures: readonly W2Figures[],
): Promise<Map<number, FurnishingView>> {
  const ids = figures.map((f) => f.employeeId);
  const rows = await furnishingRowsByEmployee(deps.db, ids, year);
  const electronic = await electronicW2Channel(deps.db, ids, year);
  const cutoffs = await offChannelCutoffs(deps.db, ids, deps.config.appTz);
  // A W-2 on hold says so itself and is never owed.
  const readable = figures.filter((f): f is ReadableW2Figures => !isOnHold(f));
  const forEmployer = await filedEmployerCorrections(deps.db, year, readable, rows);
  const refused = await differentFromFiled(deps.db, year, readable, rows, forEmployer);
  return new Map(
    figures.map((f) => {
      const owed = forEmployer.get(f.employeeId);
      const consented = electronic.has(f.employeeId);
      const electronicUntil = consented ? null : (cutoffs.get(f.employeeId) ?? null);
      const channel = { consented, electronicUntil };
      const own = viewOf(f, year, rows.get(f.employeeId) ?? [], channel, deps.config.appTz);
      const view = refused.has(f.employeeId)
        ? { ...own, corrected: false, correctionToFurnish: false }
        : own;
      if (owed === undefined) return [f.employeeId, view];
      if (owed === "no") return [f.employeeId, { ...view, correctionToFurnish: false }];
      // The other two also hold a W-2 without a newer copy to give (ruling 83).
      if (owed === "owed" && !view.correctionToFurnish) return [f.employeeId, view];
      const blocked = owed === "blocked" ? { employerCorrectionBlocked: true as const } : {};
      return [f.employeeId, { ...view, employerCorrectionOwed: true, ...blocked }];
    }),
  );
}

interface W2Notice {
  employeeId: number;
  status: string;
  createdAt: Date | null;
}

/** `notice` was sent and was written after `failed`, to the same employee. */
function settles(notice: W2Notice, failed: W2Notice): boolean {
  return (
    notice.status === "sent" &&
    notice.employeeId === failed.employeeId &&
    notice.createdAt !== null &&
    failed.createdAt !== null &&
    notice.createdAt.getTime() > failed.createdAt.getTime()
  );
}

/**
 * PAY-208 (26 CFR 31.6051-1(j)(5)(ii)): employees whose CONSENTED notice for
 * `year` (the w2_available legal notice or a corrected w2_changed notice —
 * both carry the IMPORTANT subject) ended 'failed' in the outbox, with the
 * company-local date of the failed attempt (N4). An employee drops off once
 * a paper_handed or admin_print furnishing of the year is recorded AFTER
 * that failure (by the time of the record: a paper copy can carry an earlier day).
 * PAY-303: also once a notice of the year that was written later was sent; the
 * last attempt says nothing here, because a failed one can be tried again after
 * that. PAY-317: not those who were given the owner's own copies, whenever that was.
 * Names only: no address, no amounts. Sorted by name.
 */
export async function undeliveredW2Notices(
  db: Pick<Db, "select">,
  year: number,
  appTz: string,
): Promise<UndeliveredNotice[]> {
  const failed = await failedW2Notices(db, year, appTz);
  const own = await ownCopiesOf(
    db,
    failed.map((n) => n.employeeId),
    year,
  );
  return failed.filter((n) => !own.has(n.employeeId));
}

export interface UndeliveredNotice {
  employeeId: number;
  legalName: string;
  /** ISO date of the failed attempt, by the company's calendar. */
  failedOn: string;
}

/** undeliveredW2Notices, also for those who were given the owner's own copies. */
export async function failedW2Notices(
  db: Pick<Db, "select">,
  year: number,
  appTz: string,
): Promise<UndeliveredNotice[]> {
  const important = "IMPORTANT TAX RETURN DOCUMENT AVAILABLE: Your";
  const notices = await db
    .select({
      employeeId: employees.id,
      legalName: employees.legalName,
      lastAttemptAt: emailOutbox.lastAttemptAt,
      createdAt: emailOutbox.createdAt,
      status: emailOutbox.status,
    })
    .from(emailOutbox)
    .innerJoin(employees, eq(employees.userId, emailOutbox.userId))
    .where(
      and(
        inArray(emailOutbox.status, ["failed", "sent"]),
        inArray(emailOutbox.eventType, [EVENT_TYPE.w2Available, EVENT_TYPE.w2Changed]),
        or(
          like(emailOutbox.subject, `${important} ${year} W-2 from %`),
          like(emailOutbox.subject, `${important} corrected ${year} W-2 from %`),
        ),
      ),
    );
  const failures = notices.filter(
    (n) => n.status === "failed" && !notices.some((later) => settles(later, n)),
  );
  if (failures.length === 0) return [];
  const latest = new Map<number, { legalName: string; at: Date }>();
  for (const f of failures) {
    const at = f.lastAttemptAt ?? f.createdAt;
    if (at === null) continue;
    const seen = latest.get(f.employeeId);
    if (!seen || at.getTime() > seen.at.getTime()) {
      latest.set(f.employeeId, { legalName: f.legalName, at });
    }
  }
  const paper = await db
    .select({ employeeId: w2Furnishings.employeeId, recordedAt: w2Furnishings.createdAt })
    .from(w2Furnishings)
    .where(
      and(
        inArray(w2Furnishings.employeeId, [...latest.keys()]),
        eq(w2Furnishings.taxYear, year),
        inArray(w2Furnishings.method, ["paper_handed", "admin_print"]),
      ),
    );
  const out: UndeliveredNotice[] = [];
  for (const [employeeId, f] of latest) {
    const answered = paper.some(
      (p) => p.employeeId === employeeId && p.recordedAt.getTime() > f.at.getTime(),
    );
    if (!answered) {
      out.push({ employeeId, legalName: f.legalName, failedOn: localDate(f.at, appTz) });
    }
  }
  return out.sort((a, b) =>
    a.legalName < b.legalName ? -1 : a.legalName > b.legalName ? 1 : a.employeeId - b.employeeId,
  );
}

/** R7: the bare corrected flag of the employee's W-2 (false when not ready). */
export async function isMyW2Corrected(db: Db, employeeId: number, year: number): Promise<boolean> {
  return (await onlineCopy(db, employeeId, year))?.corrected ?? false;
}

/**
 * Review round D9 (26 CFR 31.6051-1(j)(3)(v)(C), (j)(6)) + PAY-208: when the
 * consent does not cover the year (withdrawn, or on earlier terms), a year
 * furnished ELECTRONICALLY (a portal_notice or employee_download row) stays
 * downloadable through its access window: electronicW2AccessThrough(year),
 * or 90 days after the latest CORRECTED portal_notice when that is later
 * ((j)(6), 2nd sentence; company-local date of the posting). backfill and
 * admin_print rows never count.
 */
export async function electronicAccessAlreadyFurnished(
  db: Pick<Db, "select">,
  employeeId: number,
  year: number,
  today: string,
  appTz: string,
): Promise<boolean> {
  const rows = await onlineRows(db, employeeId, year);
  if (rows.length === 0) return false;
  return today <= electronicW2AccessThrough(year, latestCorrectedPostedOn(rows, appTz));
}

/** The year's portal_notice / employee_download rows of one employee. */
async function onlineRows(db: Pick<Db, "select">, employeeId: number, year: number) {
  return db
    .select({
      furnishedAt: w2Furnishings.furnishedAt,
      corrected: w2Furnishings.corrected,
      method: w2Furnishings.method,
    })
    .from(w2Furnishings)
    .where(
      and(
        eq(w2Furnishings.employeeId, employeeId),
        eq(w2Furnishings.taxYear, year),
        inArray(w2Furnishings.method, ["portal_notice", "employee_download"]),
      ),
    )
    .orderBy(desc(w2Furnishings.furnishedAt));
}

/** Company-local date of the latest CORRECTED portal_notice, or null. */
function latestCorrectedPostedOn(
  rows: readonly { furnishedAt: Date; corrected: boolean; method: string }[],
  appTz: string,
): string | null {
  let latest: Date | null = null;
  for (const r of rows) {
    if (r.method !== "portal_notice" || !r.corrected) continue;
    if (latest === null || r.furnishedAt.getTime() > latest.getTime()) latest = r.furnishedAt;
  }
  return latest === null ? null : localDate(latest, appTz);
}

/**
 * PAY-208 (N1, (j)(6)): the last day the employee's W-2 of `year` stays
 * online — October 15 of the next year, or 90 days after the latest
 * corrected posting when that is later.
 */
export async function w2AccessThrough(
  db: Pick<Db, "select">,
  employeeId: number,
  year: number,
  appTz: string,
): Promise<string> {
  return electronicW2AccessThrough(
    year,
    latestCorrectedPostedOn(await onlineRows(db, employeeId, year), appTz),
  );
}

/** The hash of the W-2 the employee gets online, or null (no W-2, blocked, or unreadable). */
export async function onlineHash(
  db: Pick<Db, "select">,
  employeeId: number,
  year: number,
): Promise<string | null> {
  return (await onlineCopy(db, employeeId, year))?.boxesHash ?? null;
}

/** The W-2 the employee gets online (onlineChoice); null: they get none. */
async function onlineCopy(
  db: Pick<Db, "select">,
  employeeId: number,
  year: number,
): Promise<KeptCopy | null> {
  const kept = await keptOnline(db, employeeId, year);
  if (kept) return kept === "refused" ? null : kept;
  const figures = await printableFigures(db, employeeId, year);
  if (figures === null) return null;
  const choice = await onlineChoice(db, year, figures);
  if (choice === "refused") return null;
  if (choice !== "now") return choice;
  const rows = await furnishingRows(db, employeeId, year);
  return {
    boxesHash: copyHash(employeeId, year, figures),
    corrected: packetCorrected(rows, year, figures),
  };
}

/** A given copy and whether it says CORRECTED. */
type KeptCopy = Pick<FurnishingRow, "boxesHash" | "corrected">;

/**
 * The W-2 online of somebody whose W-2 of now doesn't matter: the newest one that
 * was posted or downloaded, with its own mark, because what went online stays
 * there (26 CFR 31.6051-1(j)(6)). "refused": nothing went online. undefined: their
 * W-2 of now decides (onlineChoice), so this is asked before it is read.
 */
async function keptOnline(
  db: Pick<Db, "select">,
  employeeId: number,
  year: number,
): Promise<KeptCopy | "refused" | undefined> {
  if (!(await onlyKeptOnline(db, employeeId, year))) return undefined;
  const rows = await furnishingRows(db, employeeId, year);
  const copy = latestRow(rows.filter((r) => ONLINE_METHODS.has(r.method)));
  return copy ? { boxesHash: copy.boxesHash, corrected: copy.corrected } : "refused";
}

/** The tax years in which a W-2 was posted to the employee or downloaded by them. */
export async function yearsOnline(
  db: Pick<Db, "selectDistinct">,
  employeeId: number,
): Promise<number[]> {
  const rows = await db
    .selectDistinct({ year: w2Furnishings.taxYear })
    .from(w2Furnishings)
    .where(
      and(
        eq(w2Furnishings.employeeId, employeeId),
        inArray(w2Furnishings.method, [...ONLINE_METHODS]),
      ),
    );
  return rows.map((r) => r.year);
}

/**
 * In a filed year, no other W-2 goes online for them, because one of these holds:
 * - They were given the owner's own copies.
 * - The records of the filing disagree on their W-2.
 * - They left or withdrew, and their W-2 of now differs from the filing.
 * The last two don't apply after a W-2 was given as filed: that is the one they get.
 */
async function onlyKeptOnline(
  db: Pick<Db, "select">,
  employeeId: number,
  year: number,
): Promise<boolean> {
  if (year < W2_CONSENT_GATE_FROM_TAX_YEAR) return false;
  const filed = await filedYearOf(db, year);
  if (filed === null) return false;
  if ((await ownCopiesOf(db, [employeeId], year)).size > 0) return true;
  if (await linkInForce(db, employeeId, year)) return false;
  if (revisionsDisagree(filed.revision, employeeId)) return true;
  if (!(await hasLeftOrWithdrew(db, employeeId, year))) return false;
  const figures = await printableFigures(db, employeeId, year);
  return figures !== null && (await filedMismatches(db, filed, [figures])).size > 0;
}

/** They no longer work here, or their consent to W-2s online doesn't cover the year any more. */
async function hasLeftOrWithdrew(
  db: Pick<Db, "select">,
  employeeId: number,
  year: number,
): Promise<boolean> {
  const [employee] = await db
    .select({ status: employees.status })
    .from(employees)
    .where(eq(employees.id, employeeId))
    .limit(1);
  const consent = await consentRowOf(db, employeeId);
  const isUncovered = consent !== undefined && !consentCoversYear(consent, year);
  return employee?.status === "terminated" || isUncovered;
}

/**
 * What the employee gets online: their W-2 of now, a given copy they keep
 * instead, or nothing ("refused"). onlineAfterFiling comes first and is read
 * once: "Mark as filed" doesn't take the employee lock, so a second reading
 * could see a filing that the first one didn't. PAY-317: a W-2 given as it was
 * filed is what they get, whatever their W-2 says now. keptOnline comes before
 * all of it.
 */
async function onlineChoice(
  db: Pick<Db, "select">,
  year: number,
  figures: ReadableW2Figures,
): Promise<"now" | "refused" | KeptCopy> {
  const { inForce } = figures;
  if (inForce?.asFiled) {
    return { boxesHash: inForce.boxesHash, corrected: inForce.asFiled.corrected };
  }
  const online = await onlineAfterFiling(db, year, figures);
  if (online === "refused") return online;
  const untilCorrected = await copyUntilCorrected(db, figures.employeeId, year, figures);
  if (untilCorrected) return untilCorrected;
  return online === "now" ? online : { boxesHash: online.boxesHash, corrected: online.corrected };
}

/**
 * Spec 24 (PAY-116) PR-4 (S3): the number of W-2 forms of the W-2 the employee
 * can download, else null. A count only — a W-2 that is not ready never reveals
 * one (no states, no reasons). PAY-316: a given copy is ready only while the
 * download can print it.
 */
export async function myW2FormCount(
  db: Pick<Db, "select">,
  employeeId: number,
  year: number,
): Promise<number | null> {
  if (!hasTemplate(year, "fw2")) return null;
  const kept = await keptOnline(db, employeeId, year);
  if (kept === "refused") return null;
  if (kept) return printableFormCount(db, employeeId, year, kept.boxesHash);
  const figures = await printableFigures(db, employeeId, year);
  if (figures === null) return null;
  const choice = await onlineChoice(db, year, figures);
  if (choice === "refused") return null;
  const copy = choice === "now" ? figures.inForce : choice;
  if (copy === undefined) return figures.formCount;
  return printableFormCount(db, employeeId, year, copy.boxesHash);
}

/**
 * PAY-304 (ruling 66): in a filed year an employee who is owed a corrected copy
 * for the employer name or address keeps, online, the copy they were given until
 * the corrected one is posted or marked as given: a new one there needs its own
 * notice (26 CFR 31.6051-1(j)(5)). null: nothing of the kind is owed.
 */
async function copyUntilCorrected(
  db: Pick<Db, "select">,
  employeeId: number,
  year: number,
  figures: ReadableW2Figures,
): Promise<KeptCopy | null> {
  const rows = await furnishingRows(db, employeeId, year);
  const owed = await employerCorrectionOf(db, year, figures, rows);
  if (owed === undefined || owed === "no") return null;
  const given = heldCopy(rows, "online");
  if (given === null) return null;
  const { boxesHash } = given;
  const first = rows
    .filter((r) => r.boxesHash === boxesHash)
    .reduce((a, r) => (r.id < a.id ? r : a), given);
  return { boxesHash, corrected: first.corrected };
}

/**
 * The employee-year's figures when its W-2 can be furnished, else null (no
 * W-2, unreadable figures or config, any block issue, or a given copy that
 * fails its integrity check). Read through
 * employeeW2Figures, so the PR-3 render checks (state_id_unreadable,
 * ein_unreadable, state_id_too_long) hold the correction and backfill paths
 * like every other furnishing path (round 3 H1).
 */
async function printableFigures(
  db: Pick<Db, "select">,
  employeeId: number,
  year: number,
): Promise<ReadableW2Figures | null> {
  let figures: W2Figures;
  try {
    figures = await employeeW2Figures(db, employeeId, year);
  } catch (err) {
    if (err instanceof MissingTaxConfigError || err instanceof AnnualFiguresDefectError) {
      return null;
    }
    if (err instanceof FilingServiceError && err.code === "not_found") return null;
    throw err;
  }
  if (isW2Blocked(figures) || figures.box1Cents === null || figures.inForce?.unverified) {
    return null;
  }
  return figures as ReadableW2Figures;
}

// ---------------------------------------------------------------------------
// R6: furnish a correction
// ---------------------------------------------------------------------------

export type CorrectionFollowUp = "w2_changed_notice_sent" | "w2_paper_correction_needed";

/** True when the year's W-2/W-3 was marked filed with SSA. */
export async function w2w3Filed(db: Pick<Db, "select">, year: number): Promise<boolean> {
  return (await filedW2Years(db)).has(year);
}

/** The number in the marker of sendPaperCourtesy. */
function correctionNumber(rows: readonly FurnishingRow[], currentHash: string): number {
  const hashes = [...rows].sort((x, y) => x.id - y.id).map((r) => r.boxesHash);
  while (hashes.at(-1) === currentHash) hashes.pop();
  return hashes.filter((h, i) => h !== hashes[i - 1]).length;
}

/**
 * The paper courtesy mail, once per correction: the marker carries n = the
 * number of runs of equal hashes in id order, after dropping the trailing
 * rows that already carry the current figures (a reprint of the corrected
 * copy is not a new correction). Never a hash. n equals the count of
 * distinct furnished hashes until figures come back to an earlier hash —
 * then n still grows, so the return mails again (D2).
 */
async function sendPaperCourtesy(
  tx: Tx,
  config: AppConfig,
  userId: string,
  employeeId: number,
  year: number,
  rows: readonly FurnishingRow[],
  figures: CopyFigures,
): Promise<void> {
  const currentHash = copyHash(employeeId, year, figures);
  const n = correctionNumber(countedRows(rows, figures), currentHash);
  const marker = (i: number) => `<!-- w2-changed:${year}:${employeeId}:${i} -->`;
  // An earlier release numbered the prints that countedRows leaves out too.
  const last = correctionNumber(rows, currentHash);
  const markers = Array.from({ length: last - n + 1 }, (_, i) => marker(n + i));
  const sent = await tx
    .select({ id: emailOutbox.id })
    .from(emailOutbox)
    .where(
      and(
        eq(emailOutbox.eventType, EVENT_TYPE.w2Changed),
        eq(emailOutbox.userId, userId),
        or(...markers.map((m) => like(emailOutbox.bodyHtml, `%${m}%`))),
      ),
    )
    .limit(1);
  if (sent.length > 0) return;
  const rendered = tplW2Changed(await templateContext(tx, config), {
    taxYear: year,
    consented: false,
  });
  await tx.insert(emailOutbox).values({
    userId,
    eventType: EVENT_TYPE.w2Changed,
    subject: rendered.subject,
    bodyHtml: `${rendered.html}${marker(n)}`,
  });
}

/**
 * PAY-208 + PAY-217 (federal SME rulings 2026-10-04 and 2026-10-05 R1/R4,
 * 26 CFR 31.6051-1(j)(5)(iii)): the year was furnished ONLINE under a
 * consent that covered it — a portal_notice or an employee_download (N3)
 * before any withdrawal. A correction of such a year is posted online too
 * (with the IMPORTANT notice), whatever the employment status and a later
 * withdrawal, and even after the access window closed (the posting opens a
 * new 90-day window). The employee who left the channel (withdrew or was
 * terminated) is ALSO owed the correction on paper (offChannelCutoff).
 */
function yearWentOnline(
  rows: readonly FurnishingRow[],
  consent: { disclosureVersion: string; withdrawnAt: Date | null } | undefined,
  taxYear: number,
): boolean {
  if (consent === undefined) return false;
  if (!consentCoversYear({ ...consent, withdrawnAt: null }, taxYear)) return false;
  const until = consent.withdrawnAt;
  return rows.some(
    (r) =>
      ONLINE_METHODS.has(r.method) && (until === null || r.furnishedAt.getTime() < until.getTime()),
  );
}

/**
 * Post the corrected W-2 online (a corrected portal_notice of `figures`,
 * frozen in the same transaction — PAY-223) and
 * queue the IMPORTANT w2_changed mail; when the employee left the channel
 * (withdrawn or terminated) the mail also says a paper copy is coming (SME
 * R2, round 2 N3). false when the latest portal_notice already
 * carries these figures (D2: never mail twice).
 */
async function postCorrectionOnline(
  tx: Tx,
  config: AppConfig,
  c: {
    employeeId: number;
    userId: string;
    former: boolean;
    paperToo: boolean;
    taxYear: number;
    figures: CopyFigures;
    today: string;
  },
): Promise<boolean> {
  const posted = await recordFurnishing(tx, {
    employeeId: c.employeeId,
    taxYear: c.taxYear,
    figures: c.figures,
    corrected: true,
    method: "portal_notice",
    actorId: null,
  });
  if (!posted) return false;
  // N2: posted today — online through the later of Oct 15 and today + 90 days.
  const rendered = tplW2Changed(await templateContext(tx, config), {
    taxYear: c.taxYear,
    consented: true,
    accessThrough: electronicW2AccessThrough(c.taxYear, c.today),
    ...(c.former ? { former: true } : {}),
    ...(c.paperToo ? { paperToo: true } : {}),
  });
  await tx.insert(emailOutbox).values({
    userId: c.userId,
    eventType: EVENT_TYPE.w2Changed,
    subject: rendered.subject,
    bodyHtml: rendered.html,
  });
  return true;
}

/**
 * The filing settles it: given as filed, or no correction for box c is owed after
 * it. The owner's own copies settle it too, unless the correction can still go
 * online (staysDueOnline). The W-2 online that differs from the filed one is asked
 * before (filedCorrection).
 */
async function nothingOwed(
  tx: Pick<Db, "select">,
  taxYear: number,
  figures: ReadableW2Figures,
  rows: readonly FurnishingRow[],
): Promise<boolean> {
  if (figures.inForce?.asFiled) return true;
  const { employeeId, ownCopy } = figures;
  if (!(await w2w3Filed(tx, taxYear))) return ownCopy !== undefined;
  const correction = await employerCorrectionOf(tx, taxYear, withoutOwnCopy(figures), rows);
  if (correction !== "owed") return true;
  return ownCopy !== undefined && !(await staysDueOnline(tx, taxYear, employeeId, rows));
}

/**
 * PAY-303: post the W-2 as filed in place of the different one online. Not while
 * the email about that one is on its way: the next daily step looks again. The
 * W-2 of now is posted, so recordFurnishing checks it against the filing itself.
 */
async function postFiledW2(
  tx: Tx,
  config: AppConfig,
  c: {
    figures: ReadableW2Figures;
    taxYear: number;
    today: string;
    paperToo: boolean;
    waits: boolean;
  },
): Promise<CorrectionFollowUp | null> {
  const { taxYear, today, paperToo } = c;
  const { employeeId } = c.figures;
  const [employee] = await tx
    .select({ userId: employees.userId, status: employees.status })
    .from(employees)
    .where(eq(employees.id, employeeId))
    .limit(1);
  if (c.waits || !employee?.userId) return null;
  const posted = await postCorrectionOnline(tx, config, {
    employeeId,
    userId: employee.userId,
    former: employee.status === "terminated",
    paperToo,
    taxYear,
    figures: withoutCopy(c.figures),
    today,
  });
  return posted ? "w2_changed_notice_sent" : null;
}

type Employee = typeof employees.$inferSelect;

/** A correction that is due, and how it reaches the employee. `consented`: to W-2s online, for the year. */
type DueCorrection =
  | { via: "online"; employee: Employee; userId: string; consented: boolean }
  | { via: "paper"; employee: Employee };

/**
 * The correction that is due besides filedCorrection, for the daily step and for
 * the owner's list; null: none. `figures`: with the owner's own copies, if any.
 */
async function ordinaryCorrection(
  db: Pick<Db, "select">,
  config: AppConfig,
  taxYear: number,
  figures: ReadableW2Figures,
  rows: readonly FurnishingRow[],
): Promise<DueCorrection | null> {
  const { employeeId } = figures;
  if (rows.length === 0 || (await nothingOwed(db, taxYear, figures, rows))) return null;
  const current = withoutOwnCopy(figures);
  const [employee] = await db.select().from(employees).where(eq(employees.id, employeeId)).limit(1);
  if (employee?.employmentType !== "w2") return null;
  const consented = (await electronicW2Channel(db, [employeeId], taxYear)).has(employeeId);
  const consent = await consentRowOf(db, employeeId);
  const electronicUntil = consented
    ? null
    : offChannelCutoff(employee, consent?.withdrawnAt ?? null, config.appTz);
  const version = hashVersionFor(taxYear);
  const hash = copyHash(employeeId, taxYear, current);
  const counted = countedRows(rows, current);
  const state = furnishingState(counted, hash, { consented, version, electronicUntil });
  if (!state.correctionToFurnish) return null;
  const { userId } = employee;
  const goesOnline = consented || yearWentOnline(rows, consent, taxYear);
  return goesOnline && userId
    ? { via: "online", employee, userId, consented }
    : { via: "paper", employee };
}

/** The correction is due on paper, with a courtesy mail when there is a login; null: the owner's own copies were it. */
async function oweOnPaper(
  tx: Tx,
  config: AppConfig,
  { id, userId }: { id: number; userId: string | null },
  taxYear: number,
  rows: readonly FurnishingRow[],
  figures: ReadableW2Figures,
): Promise<CorrectionFollowUp | null> {
  if (figures.ownCopy) return null;
  if (userId) await sendPaperCourtesy(tx, config, userId, id, taxYear, rows, figures);
  return "w2_paper_correction_needed";
}

/**
 * R6 + review round D1: when the employee may hold a copy with other figures
 * and the latest DELIVERY of their channel is not the current figures,
 * furnish the correction. The electronic channel of the year (PAY-208:
 * electronicW2Channel(…, taxYear)) or a year that went online
 * (yearWentOnline: PAY-217 R1, also for a withdrawn or terminated employee)
 * → a portal_notice furnishing (corrected) and the IMPORTANT w2_changed mail
 * → "w2_changed_notice_sent"; a former employee's mail also says a paper
 * copy is coming (R2, one combined mail). Otherwise → paper: a courtesy
 * mail when there is a login → "w2_paper_correction_needed". Not furnished,
 * blocked or not yet available → null; so is one given as it was filed (PAY-317).
 * In a year filed with SSA only the W-2 as filed goes out: for box c (PAY-304,
 * ruling 80), or when the one online differs from it and was posted before the
 * filing (PAY-303, filedCorrection). A change after the filing sends nothing.
 * The owner's own copies never stop what is due online, and then they are the paper.
 * The caller holds the employee lock in `tx`, and the daily step FILING_CLOSE_LOCK
 * too: it isn't taken here, because a late issue calls this with SYNC_LOCK held,
 * which comes after it.
 */
export async function furnishCorrectionIfNeeded(
  tx: Tx,
  config: AppConfig,
  employeeId: number,
  taxYear: number,
  today: string = localDate(new Date(), config.appTz),
): Promise<CorrectionFollowUp | null> {
  if (!isW2Available(taxYear, today)) return null;
  const rows = await furnishingRows(tx, employeeId, taxYear);
  if (rows.length === 0) return null;
  const asRecorded = await printableFigures(tx, employeeId, taxYear);
  if (asRecorded === null) return null;
  // With the own copy, the guard of recordFurnishing would take everything as settled.
  const figures = withoutOwnCopy(asRecorded);
  const correction = (await filedCorrectionsOf({ db: tx, config }, taxYear, [figures])).get(
    employeeId,
  );
  if (correction?.state === "to_post") {
    return postFiledW2(tx, config, { figures, taxYear, today, ...correction });
  }
  // Only support can correct the W-2 online, and the owner's list says so.
  if (correction) return null;
  const due = await ordinaryCorrection(tx, config, taxYear, asRecorded, rows);
  if (due === null) return null;
  if (due.via === "paper") {
    return oweOnPaper(tx, config, due.employee, taxYear, rows, asRecorded);
  }
  const posted = await postCorrectionOnline(tx, config, {
    employeeId,
    userId: due.userId,
    former: due.employee.status === "terminated",
    // Round 2 N3: off the channel (withdrawn or terminated) → paper too.
    paperToo: !due.consented && !asRecorded.ownCopy,
    taxYear,
    figures,
    today,
  });
  // The latest notice already carries these figures (D2): never mail twice.
  return posted ? "w2_changed_notice_sent" : null;
}

/**
 * PAY-317: who has the owner's own copies on record and still gets a corrected
 * W-2 online for the employer's name or address: the next daily step posts it.
 * `corrections` (filedCorrectionsOf) comes first, as there.
 */
export async function employerCorrectionsToPost(
  deps: Deps,
  taxYear: number,
  figures: readonly W2Figures[],
  corrections: ReadonlyMap<number, unknown>,
): Promise<Set<number>> {
  const { db, config } = deps;
  const out = new Set<number>();
  const today = localDate(new Date(), config.appTz);
  const withOwnCopy = figures.filter(
    (f): f is ReadableW2Figures =>
      f.ownCopy !== undefined && !isOnHold(f) && !corrections.has(f.employeeId),
  );
  if (withOwnCopy.length === 0 || !isW2Available(taxYear, today)) return out;
  if (!(await w2w3Filed(db, taxYear))) return out;
  const ids = withOwnCopy.map((f) => f.employeeId);
  const given = await furnishingRowsByEmployee(db, ids, taxYear);
  for (const f of withOwnCopy) {
    const { employeeId } = f;
    const rows = given.get(employeeId) ?? [];
    const due = await ordinaryCorrection(db, config, taxYear, f, rows);
    const copy = { employeeId, taxYear, figures: withoutOwnCopy(f) };
    if (due?.via === "online" && !isPostedForEmployer(copy, rows)) out.add(employeeId);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Daily tick: reconcile + one-shot backfill
// ---------------------------------------------------------------------------

/** Log one failed employee-year by error class only (D5). */
function logFailure(step: string, year: number, err: unknown): void {
  console.error(`[filings] ${step}: one ${year} employee-year failed (${errorClass(err)})`);
}

/**
 * R6 caller 2 (daily, after syncAnnualFilings): every employee-year with a
 * furnishing in an available year gets furnishCorrectionIfNeeded
 * under its own lock. Catches figure changes that are not an issue (e.g. a
 * tax_config edit). Idempotent: once the correction is furnished the latest
 * delivery equals the current figures. PAY-303: FILING_CLOSE_LOCK comes before
 * the first read, so "Mark as filed" or a recompute is seen whole or not at all.
 * D5: one failing employee-year is rolled back, logged by class and skipped; the
 * others continue.
 */
export async function reconcileW2Furnishings(
  deps: Deps,
  opts: { today?: string } = {},
): Promise<{ checked: number; followUps: number; failed: number }> {
  const today = opts.today ?? localDate(new Date(), deps.config.appTz);
  const pairs = await deps.db
    .selectDistinct({ employeeId: w2Furnishings.employeeId, taxYear: w2Furnishings.taxYear })
    .from(w2Furnishings)
    .orderBy(w2Furnishings.taxYear, w2Furnishings.employeeId);
  let checked = 0;
  let followUps = 0;
  let failed = 0;
  for (const { employeeId, taxYear } of pairs) {
    if (!isW2Available(taxYear, today)) continue;
    checked += 1;
    try {
      const code = await deps.db.transaction(async (tx) => {
        await lockEmployee(tx, employeeId);
        await tx.execute(FILING_CLOSE_LOCK);
        return furnishCorrectionIfNeeded(tx, deps.config, employeeId, taxYear, today);
      });
      if (code) followUps += 1;
    } catch (err) {
      failed += 1;
      logFailure("W-2 reconcile", taxYear, err);
    }
  }
  return { checked, followUps, failed };
}

const BACKFILLED_KEY = "w2_furnishings_backfilled";

/**
 * One backfill row for the employee-year when it has none and its W-2 can be
 * furnished (printableFigures: render checks included). The caller holds
 * the employee lock in `tx`.
 */
async function backfillOneInTx(tx: Tx, employeeId: number, year: number): Promise<boolean> {
  const figures = await printableFigures(tx, employeeId, year);
  if (figures === null) return false;
  if ((await furnishingRows(tx, employeeId, year)).length > 0) return false;
  return recordFurnishing(tx, {
    employeeId,
    taxYear: year,
    figures,
    corrected: false,
    method: "backfill",
    actorId: null,
  });
}

/** True once the one-shot backfill ran. */
async function backfillDone(db: Pick<Db, "select">): Promise<boolean> {
  const flag = await db
    .select({ key: appSettings.key })
    .from(appSettings)
    .where(eq(appSettings.key, BACKFILLED_KEY))
    .limit(1);
  return flag.length > 0;
}

/** Years the backfill covers on `today`: notified by the previous release, available, unfiled. */
async function backfillYear(db: Pick<Db, "select">, year: number, today: string) {
  return (
    isW2Available(year, today) &&
    (await notifiedYears(db)).includes(year) &&
    !(await w2w3Filed(db, year))
  );
}

/**
 * Review round D4 (lazy): while the one-shot backfill has not run, a late
 * issue in a year the previous release notified first backfills its own
 * employee-year — with the figures BEFORE the run is issued, so the issue is
 * a detected correction. Call before the run's status changes, holding the
 * employee lock in `tx`. The flag is left to the one-shot backfill.
 */
export async function backfillEmployeeYearIfNeeded(
  tx: Tx,
  employeeId: number,
  year: number,
  today: string,
): Promise<boolean> {
  if (await backfillDone(tx)) return false;
  if (!(await backfillYear(tx, year, today))) return false;
  return backfillOneInTx(tx, employeeId, year);
}

/**
 * The backfill of one year, each employee-year in its own transaction (D5).
 * Round 3 R3: a year whose figures cannot be read is one failure, not an
 * empty year — the caller then leaves the flag unset so a later call retries.
 */
async function backfillOneYear(
  db: Db,
  year: number,
): Promise<{ inserted: number; failed: number }> {
  let figures: W2Figures[];
  try {
    figures = await w2FiguresForYear(db, year);
  } catch (err) {
    if (!(err instanceof MissingTaxConfigError || err instanceof AnnualFiguresDefectError)) {
      throw err;
    }
    logFailure("W-2 furnishing backfill", year, err);
    return { inserted: 0, failed: 1 };
  }
  let inserted = 0;
  let failed = 0;
  for (const f of figures) {
    try {
      const wrote = await db.transaction(async (tx) => {
        await lockEmployee(tx, f.employeeId);
        return backfillOneInTx(tx, f.employeeId, year);
      });
      if (wrote) inserted += 1;
    } catch (err) {
      failed += 1;
      logFailure("W-2 furnishing backfill", year, err);
    }
  }
  return { inserted, failed };
}

/**
 * R9 (one-shot; at boot and on the daily tick, D4): years the previous
 * release notified (notifiedYears) and not filed with SSA get one backfill
 * row per non-blocked W-2 employee without a furnishing; then the flag is
 * set and later calls do nothing. Safe: before this release no path changed
 * a notified year's figures. D5: a failing employee-year is rolled back,
 * logged by class and skipped; a year whose figures cannot be read counts as
 * failed (round 3 R3). The flag is set only when none failed, so a later
 * call retries the failures.
 */
export async function backfillW2Furnishings(
  deps: Deps,
  opts: { today?: string } = {},
): Promise<{ inserted: number; skipped: boolean; failed: number }> {
  const { db } = deps;
  if (await backfillDone(db)) return { inserted: 0, skipped: true, failed: 0 };
  const today = opts.today ?? localDate(new Date(), deps.config.appTz);
  let inserted = 0;
  let failed = 0;
  for (const year of await notifiedYears(db)) {
    if (!(await backfillYear(db, year, today))) continue;
    const out = await backfillOneYear(db, year);
    inserted += out.inserted;
    failed += out.failed;
  }
  if (failed === 0) {
    await db
      .insert(appSettings)
      .values({ key: BACKFILLED_KEY, value: { at: today, inserted }, updatedAt: new Date() })
      .onConflictDoNothing({ target: [appSettings.key] });
  }
  return { inserted, skipped: false, failed };
}

// ---------------------------------------------------------------------------
// PAY-223: gap sweep — freeze furnished figures written without a freeze
// ---------------------------------------------------------------------------

/** No furnishing row exists before tax year 2025 (w2_furnishings started 2026-10-04). */
const SWEEP_FROM_YEAR = 2025;

interface GapKey {
  hashVersion: number;
  boxesHash: string;
}

/**
 * One employee-year of the sweep, under the employee lock in `tx`: each gap
 * key is frozen ('reconstructed') only when it is PROVEN equal to the
 * current figures — same hash version as the year's, and the current
 * figures re-hash to it (for v2 that covers the entered IDs' ciphertext
 * digests, so the copied ciphertexts are proven too), or to the same figures
 * without box c (PAY-304: a copy given before the name or address changed).
 * Otherwise the posted figures are gone (the hash is one-way):
 * unreconstructable, never frozen.
 */
async function sweepOneInTx(
  tx: Tx,
  employeeId: number,
  year: number,
  keys: readonly GapKey[],
): Promise<{ frozen: number; unreconstructable: number }> {
  const figures = await printableFigures(tx, employeeId, year);
  const version = hashVersionFor(year);
  const candidates = figures === null ? [] : [figures, { ...figures, employer: undefined }];
  let frozen = 0;
  let unreconstructable = 0;
  for (const key of keys) {
    const proven = candidates.find((f) => w2FiguresHash(employeeId, year, f) === key.boxesHash);
    if (proven === undefined || key.hashVersion !== version) {
      unreconstructable += 1;
      continue;
    }
    const wrote = await freezeFigures(tx, {
      employeeId,
      taxYear: year,
      figures: proven,
      boxesHash: key.boxesHash,
      source: "reconstructed",
    });
    if (wrote) frozen += 1;
  }
  return { frozen, unreconstructable };
}

/**
 * PAY-223 (brief §5.4): every furnishing key (employee, year, hash version,
 * hash) of any method, tax years from 2025, that has no frozen figures —
 * rows written by v1.29.0 or during a rollback window — is frozen when the
 * current figures provably re-hash to it (sweepOneInTx). A set difference,
 * cheap at this size: no one-shot flag; at boot and on the daily tick after
 * the reconcile. D5: each employee-year runs in its own transaction under
 * the employee lock; a failure is rolled back, logged by error class only
 * and skipped. Returns counts only: `unreconstructable` counts gap keys
 * whose figures cannot be rebuilt (including a hash version mismatch).
 */
export async function sweepW2FurnishedFigures(
  deps: Deps,
  opts: { today?: string } = {},
): Promise<{ frozen: number; unreconstructable: number; failed: number }> {
  const today = opts.today ?? localDate(new Date(), deps.config.appTz);
  const gaps = await deps.db
    .selectDistinct({
      employeeId: w2Furnishings.employeeId,
      taxYear: w2Furnishings.taxYear,
      hashVersion: w2Furnishings.hashVersion,
      boxesHash: w2Furnishings.boxesHash,
    })
    .from(w2Furnishings)
    .where(
      and(
        gte(w2Furnishings.taxYear, SWEEP_FROM_YEAR),
        notExists(
          deps.db
            .select({ one: sql`1` })
            .from(w2FurnishedFigures)
            .where(
              and(
                eq(w2FurnishedFigures.employeeId, w2Furnishings.employeeId),
                eq(w2FurnishedFigures.taxYear, w2Furnishings.taxYear),
                eq(w2FurnishedFigures.hashVersion, w2Furnishings.hashVersion),
                eq(w2FurnishedFigures.boxesHash, w2Furnishings.boxesHash),
              ),
            ),
        ),
      ),
    )
    .orderBy(w2Furnishings.taxYear, w2Furnishings.employeeId);
  const byEmployeeYear = new Map<string, { employeeId: number; taxYear: number; keys: GapKey[] }>();
  for (const g of gaps) {
    const id = `${g.employeeId}:${g.taxYear}`;
    const entry = byEmployeeYear.get(id) ?? {
      employeeId: g.employeeId,
      taxYear: g.taxYear,
      keys: [],
    };
    entry.keys.push({ hashVersion: g.hashVersion, boxesHash: g.boxesHash });
    byEmployeeYear.set(id, entry);
  }
  let frozen = 0;
  let unreconstructable = 0;
  let failed = 0;
  for (const { employeeId, taxYear, keys } of byEmployeeYear.values()) {
    if (!isW2Available(taxYear, today)) continue;
    try {
      const out = await deps.db.transaction(async (tx) => {
        await lockEmployee(tx, employeeId);
        return sweepOneInTx(tx, employeeId, taxYear, keys);
      });
      frozen += out.frozen;
      unreconstructable += out.unreconstructable;
    } catch (err) {
      failed += 1;
      // Class only: no year, id, hash or amount.
      console.error(
        `[filings] W-2 frozen figures sweep: one employee-year failed (${errorClass(err)})`,
      );
    }
  }
  return { frozen, unreconstructable, failed };
}

// ---------------------------------------------------------------------------
// Spec 24 (PAY-116) PR-4: who already holds a W-2 with a state's number
// ---------------------------------------------------------------------------

/** Employees already given a W-2 of `taxYear` that has a `stateCode` line (a count only). */
export interface FurnishedStateCount {
  stateCode: string;
  taxYear: number;
  employees: number;
}

/** Given W-2s with a state's line: all of them, and those with that state's number left blank. */
export interface FurnishedStateCounts {
  furnished: FurnishedStateCount[];
  furnishedBlank: FurnishedStateCount[];
}

/**
 * Spec 24 (PAY-116) PR-4 (carry-over f): per w2_w3 tax year from
 * STATE_ID_MIN_YEAR with any furnishing row, and per state on those
 * employees' current W-2 lines, the number of distinct furnished employees
 * whose W-2 has a line for that state. Counts only — no names, no ids.
 * A filed year is left out (its state IDs can no longer change), except that
 * `furnishedBlank` keeps its released states (PAY-222 part 2: those employees
 * need a Form W-2c once the number arrives). A year whose state lines cannot
 * be planned is skipped with a fixed-message log (the other years still
 * count); a database error on the furnishing or filing reads propagates.
 * Sorted by state code (code-point), then year.
 */
export async function furnishedStateCounts(
  db: Pick<Db, "select" | "selectDistinct">,
): Promise<FurnishedStateCounts> {
  const out: FurnishedStateCounts = { furnished: [], furnishedBlank: [] };
  const filed = await filedW2Years(db);
  for (const [taxYear, ids] of await furnishedByYear(db)) {
    const counts = await stateCountsForYear(db, taxYear, ids, filed.has(taxYear));
    out.furnished.push(...counts.furnished);
    out.furnishedBlank.push(...counts.furnishedBlank);
  }
  const byStateThenYear = (a: FurnishedStateCount, b: FurnishedStateCount) =>
    (a.stateCode < b.stateCode ? -1 : a.stateCode > b.stateCode ? 1 : 0) || a.taxYear - b.taxYear;
  out.furnished.sort(byStateThenYear);
  out.furnishedBlank.sort(byStateThenYear);
  return out;
}

/** Furnished employee ids per tax year from STATE_ID_MIN_YEAR. */
async function furnishedByYear(db: Pick<Db, "selectDistinct">): Promise<Map<number, Set<number>>> {
  const byYear = new Map<number, Set<number>>();
  const furnished = await db
    .selectDistinct({ employeeId: w2Furnishings.employeeId, taxYear: w2Furnishings.taxYear })
    .from(w2Furnishings)
    .where(gte(w2Furnishings.taxYear, STATE_ID_MIN_YEAR));
  for (const r of furnished) {
    byYear.set(r.taxYear, (byYear.get(r.taxYear) ?? new Set()).add(r.employeeId));
  }
  return byYear;
}

/** The tax years whose W-2/W-3 is marked filed with SSA. */
export async function filedW2Years(db: Pick<Db, "select">): Promise<Set<number>> {
  const filed = await db
    .select({ year: taxFilings.year })
    .from(taxFilings)
    .where(
      and(
        eq(taxFilings.formType, "w2_w3"),
        eq(taxFilings.quarter, 0),
        eq(taxFilings.status, "filed"),
      ),
    );
  return new Set(filed.map((f) => f.year));
}

export interface W2sGiven {
  taxYear: number;
  /** Employees with a W-2 given in any way; 0 for a year filed without one on record. */
  employees: number;
  filed: boolean;
}

/** PAY-299: the years whose W-2s were given out or marked filed, oldest first. Counts only. */
export async function w2sGiven(db: Pick<Db, "select">): Promise<W2sGiven[]> {
  const rows = await db
    .select({
      taxYear: w2Furnishings.taxYear,
      employees: sql<number>`count(DISTINCT ${w2Furnishings.employeeId})::int`,
    })
    .from(w2Furnishings)
    .groupBy(w2Furnishings.taxYear);
  const filed = await filedW2Years(db);
  const given = new Map(rows.map((r) => [r.taxYear, r.employees]));
  return [...new Set([...given.keys(), ...filed])]
    .sort((a, b) => a - b)
    .map((y) => ({ taxYear: y, employees: given.get(y) ?? 0, filed: filed.has(y) }));
}

/** The counts of one year over `ids`; none when the year cannot be planned. */
async function stateCountsForYear(
  db: Pick<Db, "select">,
  taxYear: number,
  ids: ReadonlySet<number>,
  filed: boolean,
): Promise<FurnishedStateCounts> {
  let lines: Awaited<ReturnType<typeof w2StateLinesByEmployee>>;
  try {
    lines = await w2StateLinesByEmployee(db, taxYear);
  } catch {
    console.warn("[state-ids] furnished: one year's W-2 state lines could not be planned");
    return { furnished: [], furnishedBlank: [] };
  }
  const given = await latestGivenCopies(db, taxYear, [...ids], await employerOnW2s(db, taxYear));
  const all = new Map<string, number>();
  const blank = new Map<string, number>();
  const add = (counts: Map<string, number>, state: string) =>
    counts.set(state, (counts.get(state) ?? 0) + 1);
  for (const id of ids) {
    const copy = given.get(id);
    // One line per state: the planner never repeats a state.
    for (const { state, released } of lines.get(id) ?? []) {
      if (!filed) add(all, state);
      // A copy that was not frozen counts as having the number on it.
      const isBlank = copy !== undefined && !showsStateNumber(copy, state);
      if (isBlank && (!filed || released)) add(blank, state);
    }
  }
  const rows = (counts: Map<string, number>) =>
    [...counts].map(([stateCode, employees]) => ({ stateCode, taxYear, employees }));
  return { furnished: rows(all), furnishedBlank: rows(blank) };
}

// ---------------------------------------------------------------------------
// PAY-217: former employees who can still get the year online (admin list)
// ---------------------------------------------------------------------------

export type FormerSignIn = "can_sign_in" | "locked" | "setting_up" | "no_sign_in";

export interface FormerEmployeeW2Row {
  employeeId: number;
  legalName: string;
  terminationDate: string | null;
  /** Company-local ISO date: the last day the year stays online for them. */
  accessThrough: string;
  signIn: FormerSignIn;
  /** Company-local date of the latest paper_handed row with the CURRENT figures, else null. */
  paperHandedOn: string | null;
}

/** The sign-in state an admin acts on, from the user row. */
function signInState(user: { banned: boolean | null; banReason: string | null } | null) {
  if (user === null) return "no_sign_in" as const;
  if (!user.banned) return "can_sign_in" as const;
  if (user.banReason === "lockout") return "locked" as const;
  if (user.banReason === "pending_enrollment") return "setting_up" as const;
  return "no_sign_in" as const;
}

/**
 * PAY-217 step (b), brief §6.3: the terminated employees whose `year` W-2
 * went online and is inside its (j)(6) window on `today` — the admin hands
 * paper to anyone who cannot sign in. Names and dates only (no SSN,
 * address, email or amount). Sorted by name.
 */
export async function formerEmployeeW2Access(
  deps: Deps,
  year: number,
  figures: readonly W2Figures[],
  today: string,
): Promise<FormerEmployeeW2Row[]> {
  const { db, config } = deps;
  const people = await db
    .selectDistinct({
      employeeId: employees.id,
      legalName: employees.legalName,
      terminationDate: employees.terminationDate,
      userId: employees.userId,
    })
    .from(employees)
    .innerJoin(w2Furnishings, eq(w2Furnishings.employeeId, employees.id))
    .where(
      and(
        eq(employees.status, "terminated"),
        eq(w2Furnishings.taxYear, year),
        inArray(w2Furnishings.method, [...ONLINE_METHODS]),
      ),
    );
  const byId = new Map(figures.map((f) => [f.employeeId, f]));
  const out: FormerEmployeeW2Row[] = [];
  for (const p of people) {
    const windows = await onlineW2Windows(db, p.employeeId, today, config.appTz);
    const open = windows.find((w) => w.taxYear === year);
    if (!open) continue;
    const users = p.userId
      ? await db
          .select({ banned: authUser.banned, banReason: authUser.banReason })
          .from(authUser)
          .where(eq(authUser.id, p.userId))
          .limit(1)
      : [];
    out.push({
      employeeId: p.employeeId,
      legalName: p.legalName,
      terminationDate: p.terminationDate,
      accessThrough: open.accessThrough,
      signIn: signInState(users[0] ?? null),
      paperHandedOn: await paperHandedOn(db, p.employeeId, year, byId.get(p.employeeId), config),
    });
  }
  return out.sort((a, b) =>
    a.legalName < b.legalName ? -1 : a.legalName > b.legalName ? 1 : a.employeeId - b.employeeId,
  );
}

/** Company-local date of the latest paper_handed row of `year` with the current figures. */
async function paperHandedOn(
  db: Pick<Db, "select">,
  employeeId: number,
  year: number,
  figures: W2Figures | undefined,
  config: AppConfig,
): Promise<string | null> {
  if (figures === undefined || isW2Blocked(figures) || figures.box1Cents === null) return null;
  const hash = copyHash(employeeId, year, figures as ReadableW2Figures);
  const version = hashVersionFor(year);
  const rows = (await furnishingRows(db, employeeId, year)).filter(
    (r) => r.method === "paper_handed" && r.boxesHash === hash && r.hashVersion === version,
  );
  const latest = latestRow(rows);
  return latest ? localDate(latest.furnishedAt, config.appTz) : null;
}
