/**
 * PAY-303: a W-2 that went online before the year was marked filed, and differs
 * from the filed one in boxes 1 to 6, a state line or the EIN. The filed W-2 is
 * then posted once, marked CORRECTED (2026 General Instructions for Forms W-2 and
 * W-3, p. 28; 26 CFR 31.6051-1(j)(5)(iii)). One decision for the daily step that
 * posts it and for the owner's list. The name and address of the employer have a
 * rule of their own (filedEmployerCorrections). It only reads, and no amount,
 * number, EIN or hash leaves here; state numbers are decrypted in
 * printsSameNumbers alone.
 */

import { and, asc, eq, inArray } from "drizzle-orm";
import { auditEvents, employees, w2DeliveryConsents } from "@payroll/db";
import { type FiledCorrectionState, W2_CONSENT_GATE_FROM_TAX_YEAR } from "@payroll/shared";
import { employerOnW2s } from "../company/w2-employer.js";
import type { AppConfig } from "../config.js";
import type { Db } from "../db.js";
import { appTz, localDate } from "../payroll/run-dates.js";
import { canBeGiven, type ReadableW2Figures, type W2Figures } from "./annual.js";
import { verifiedRow } from "./w2-as-filed-facts.js";
import { consentCoversYear } from "./w2-consent.js";
import { type CopyContext, copyContext, copyFactsOf } from "./w2-copy-facts.js";
import {
  loadVerified,
  NumbersUnreadableError,
  printsSameNumbers,
  VersionUnreadableError,
} from "./w2-frozen.js";
import {
  type FiledRow,
  type FiledYear,
  filedEmployerCorrections,
  filedMismatches,
  filedYearOf,
  type FurnishingRow,
  frozenOf,
  furnishingRowsByEmployee,
  latestRow,
  revisionsDisagree,
  sameButEmployer,
  yearFiledRows,
} from "./w2-furnish-core.js";
import { type PostingNotice, postingNotices } from "./w2-given-view.js";

type ReadDb = Pick<Db, "select">;
interface Deps {
  db: ReadDb;
  config: AppConfig;
}

// ------------------------------------------------------------------ the rule

/** `waits`: the email about the W-2 online is still on its way. */
export type FiledCorrection =
  | { state: "to_post"; paperToo: boolean; waits: boolean }
  | { state: Exclude<FiledCorrectionState, "to_post"> };

/** How the W-2 that was posted last reached the employee, and how a corrected one can. Days are company-local. */
export interface ChannelFacts {
  /** Consent for the year is in force. */
  consents: boolean;
  /** They agreed, or agreed again, after the posting. */
  agreedSince: boolean;
  hasLogin: boolean;
  hasLeft: boolean;
  /** Its email; null: there is no record of one, which counts as sent. */
  notice: "pending" | "sent" | "failed" | "suppressed" | null;
  /** The day of their first new sign-in address after that email failed; null: none. */
  newAddressOn: string | null;
  /** The days after the posting on which they were given the filed W-2 on paper. */
  paperOn: readonly string[];
}

/** One employee of a filed year whose W-2 of now can be given and who has one posted online. */
export interface FiledCorrectionFacts {
  /** The W-2 online stays although it differs (the copy in force). */
  isInForce: boolean;
  /** The W-2 online next to the filed one. */
  online: "same" | "different" | "unreadable";
  /** The records of the filing have other details for them (revisionsDisagree). */
  recordsDisagree: boolean;
  /** The W-2 of now is the filed one, with the EIN as filed on record. */
  matchesFiling: boolean;
  /** The rule for the employer's name and address decides. */
  isForEmployer: boolean;
  /** Posted by the filing day, and before the filing was recorded. */
  postedInTime: boolean;
  channel: ChannelFacts;
}

/** What is owed for the W-2 online; null: nothing, or another rule says it. The order decides. */
export function filedCorrection(f: FiledCorrectionFacts): FiledCorrection | null {
  if (f.isInForce) return null;
  if (f.online === "unreadable") return { state: "support" };
  if (f.online === "same") return null;
  // Nobody can tell which W-2 SSA has, so this comes before the W-2 of now.
  if (f.recordsDisagree) return { state: "support" };
  if (!f.matchesFiling || f.isForEmployer) return null;
  // An error found after the filing takes a Form W-2c.
  if (!f.postedInTime) return { state: "support" };
  return byChannel(f.channel);
}

/** Online or on paper, once it is clear that the filed W-2 is owed. */
function byChannel(c: ChannelFacts): FiledCorrection | null {
  const hasPaper = c.paperOn.length > 0;
  const settledByPaper = hasPaper ? null : ({ state: "on_paper" } as const);
  if (!c.consents || !c.hasLogin || c.notice === "suppressed") return settledByPaper;
  if (c.agreedSince && hasPaper) return null;
  if (c.notice === "failed") {
    const { newAddressOn } = c;
    if (newAddressOn === null) return settledByPaper;
    if (c.paperOn.some((day) => day <= newAddressOn)) return null;
  }
  return { state: "to_post", paperToo: c.hasLeft && !hasPaper, waits: c.notice === "pending" };
}

// ------------------------------------------------------------------ the facts

/** What a corrected posting shows: the W-2 of now, not a given copy that stays in force. */
export function withoutCopy<F extends W2Figures>(figures: F): F {
  return { ...figures, inForce: undefined };
}

/** An employee with a W-2 posted online. */
interface Candidate {
  figures: ReadableW2Figures;
  rows: readonly FurnishingRow[];
  /** The last posting. */
  posted: FurnishingRow;
}

type NextToFiled = FiledCorrectionFacts["online"];

interface YearFacts {
  filed: FiledYear;
  filedOn: string;
  /** When the filing was first recorded; null: it has no figures. */
  recordedAt: Date | null;
  /** By furnishing id: each posting, and each later paper copy, next to the filed W-2. */
  compared: ReadonlyMap<number, NextToFiled>;
  mismatches: ReadonlyMap<number, unknown>;
  forEmployer: ReadonlySet<number>;
  people: ReadonlyMap<number, PersonFacts>;
  notices: ReadonlyMap<number, PostingNotice>;
  newAddresses: ReadonlyMap<number, Date>;
}

interface PersonFacts {
  hasLogin: boolean;
  hasLeft: boolean;
  consents: boolean;
  consentedAt: Date | null;
}

async function peopleOf(
  db: ReadDb,
  ids: readonly number[],
  year: number,
): Promise<Map<number, PersonFacts>> {
  const rows = await db
    .select({ employee: employees, consent: w2DeliveryConsents })
    .from(employees)
    .leftJoin(w2DeliveryConsents, eq(w2DeliveryConsents.employeeId, employees.id))
    .where(inArray(employees.id, [...ids]));
  return new Map(
    rows.map(({ employee, consent }) => [
      employee.id,
      {
        hasLogin: employee.userId !== null,
        hasLeft: employee.status === "terminated",
        consents: consentCoversYear(consent ?? undefined, year),
        consentedAt: consent?.consentedAt ?? null,
      },
    ]),
  );
}

/**
 * When each employee first got another sign-in address after the email about
 * their posting failed. Read is the time of the change alone.
 */
async function newAddressesAfter(
  db: ReadDb,
  candidates: readonly Candidate[],
  notices: ReadonlyMap<number, PostingNotice>,
): Promise<Map<number, Date>> {
  const failedAt = new Map<number, Date>();
  for (const { posted } of candidates) {
    const notice = notices.get(posted.id);
    if (notice?.status === "failed") failedAt.set(posted.employeeId, notice.triedAt);
  }
  if (failedAt.size === 0) return new Map();
  const changes = await db
    .select({ entityId: auditEvents.entityId, at: auditEvents.createdAt })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.action, "employee.sign_in_email_change"),
        eq(auditEvents.entity, "employee"),
        inArray(auditEvents.entityId, [...failedAt.keys()].map(String)),
      ),
    )
    .orderBy(asc(auditEvents.id));
  const out = new Map<number, Date>();
  for (const { entityId, at } of changes) {
    const id = Number(entityId);
    const failed = failedAt.get(id);
    if (at && failed && at > failed && !out.has(id)) out.set(id, at);
  }
  return out;
}

/**
 * Whose W-2 the rule for the employer's name and address decides: as the list
 * says it, and as the posting itself is checked (recordFurnishing), which goes
 * without the copy in force.
 */
async function decidedForEmployer(
  db: ReadDb,
  year: number,
  candidates: readonly Candidate[],
): Promise<Set<number>> {
  const rows = new Map(candidates.map((c) => [c.figures.employeeId, c.rows]));
  const figures = candidates.map((c) => c.figures);
  const withCopy = figures.filter((f) => f.inForce);
  const out = new Set<number>();
  for (const group of [figures, withCopy.map(withoutCopy)]) {
    if (group.length === 0) continue;
    for (const [id, kind] of await filedEmployerCorrections(db, year, group, rows)) {
      if (kind !== "no") out.add(id);
    }
  }
  return out;
}

/** Nothing but state numbers differs: the same only if they print the same. */
async function comparedByNumbers(
  deps: Deps,
  year: number,
  copy: FurnishingRow,
  filedRow: FiledRow | undefined,
): Promise<NextToFiled> {
  const asFiled = verifiedRow(filedRow);
  if (asFiled === null) return "unreadable";
  try {
    const shown = await loadVerified(deps.db, copy.employeeId, year, copy);
    return (await printsSameNumbers(deps, year, shown, asFiled)) ? "same" : "different";
  } catch (err) {
    if (err instanceof VersionUnreadableError || err instanceof NumbersUnreadableError) {
      return "unreadable";
    }
    throw err;
  }
}

/** One copy of the employee next to the filed W-2, without the employer's name and address. */
async function nextToFiled(
  deps: Deps,
  filed: FiledYear,
  ctx: CopyContext,
  copy: FurnishingRow,
  { rows }: Candidate,
  filedRow: FiledRow | undefined,
): Promise<NextToFiled> {
  const { taxYear, revision } = filed;
  const asFiled = revision.figures.get(copy.employeeId) ?? null;
  const shown = frozenOf(taxYear, copy, ctx.frozen);
  // Without the filed figures only the copy itself can be checked.
  if (asFiled === null) return shown === null ? "unreadable" : "different";
  const { readable, figures } = copyFactsOf(ctx, copy, rows, asFiled);
  if (!readable) return "unreadable";
  if (figures === "same") return "same";
  const states = new Set(asFiled.stateLines.map((l) => l.state));
  const isOnlyNumbers =
    shown !== null && sameButEmployer(copy.employeeId, taxYear, shown, asFiled, states);
  return isOnlyNumbers ? comparedByNumbers(deps, taxYear, copy, filedRow) : "different";
}

async function yearFacts(
  deps: Deps,
  filed: FiledYear,
  candidates: readonly Candidate[],
): Promise<YearFacts | null> {
  const { db } = deps;
  const { taxYear } = filed;
  const employer = await employerOnW2s(db, taxYear);
  const { filing } = employer.history;
  if (filing === null) return null;
  const ids = candidates.map((c) => c.figures.employeeId);
  const plain = candidates.map((c) => withoutCopy(c.figures));
  const copies = candidates.flatMap((c) => [c.posted, ...paperAfter(c)]);
  const ctx = await copyContext(db, taxYear, employer, filing.filedOn, copies);
  const filedRows = await yearFiledRows(db, null, taxYear);
  const compared = new Map<number, NextToFiled>();
  for (const c of candidates) {
    const row = filedRows.find(
      (r) => r.employeeId === c.posted.employeeId && r.revision === filed.revision.number,
    );
    for (const copy of [c.posted, ...paperAfter(c)]) {
      compared.set(copy.id, await nextToFiled(deps, filed, ctx, copy, c, row));
    }
  }
  const notices = await postingNotices(
    db,
    candidates.map((c) => c.posted),
  );
  return {
    filed,
    filedOn: filing.filedOn,
    // Newest revision first, so the last row is of the first one.
    recordedAt: filedRows.at(-1)?.createdAt ?? null,
    compared,
    mismatches: await filedMismatches(db, filed, plain),
    forEmployer: await decidedForEmployer(db, taxYear, candidates),
    people: await peopleOf(db, ids, taxYear),
    notices,
    newAddresses: await newAddressesAfter(db, candidates, notices),
  };
}

const paperAfter = ({ rows, posted }: Candidate): FurnishingRow[] =>
  rows.filter((r) => r.method === "paper_handed" && r.id > posted.id);

function channelOf(y: YearFacts, c: Candidate): ChannelFacts {
  const { posted } = c;
  const { employeeId } = posted;
  const person = y.people.get(employeeId);
  const newAddressAt = y.newAddresses.get(employeeId);
  const dayOf = (at: Date) => localDate(at, appTz());
  return {
    consents: person?.consents === true,
    agreedSince: (person?.consentedAt ?? posted.createdAt) > posted.createdAt,
    hasLogin: person?.hasLogin === true,
    hasLeft: person?.hasLeft === true,
    notice: y.notices.get(posted.id)?.status ?? null,
    newAddressOn: newAddressAt ? dayOf(newAddressAt) : null,
    paperOn: paperAfter(c)
      .filter((r) => y.compared.get(r.id) === "same")
      .map((r) => dayOf(r.furnishedAt)),
  };
}

function factsOf(y: YearFacts, c: Candidate): FiledCorrectionFacts {
  const { figures, posted } = c;
  const { employeeId, inForce } = figures;
  return {
    isInForce: inForce?.boxesHash === posted.boxesHash,
    online: y.compared.get(posted.id) ?? "unreadable",
    recordsDisagree: revisionsDisagree(y.filed.revision, employeeId),
    matchesFiling: !y.mismatches.has(employeeId),
    isForEmployer: y.forEmployer.has(employeeId),
    postedInTime:
      localDate(posted.furnishedAt, appTz()) <= y.filedOn &&
      y.recordedAt !== null &&
      posted.createdAt < y.recordedAt,
    channel: channelOf(y, c),
  };
}

/**
 * Whoever has a W-2 posted online and is in the latest record of the filing. Not
 * who was given the W-2 as it was filed (PAY-317): they have the filed one already.
 */
function candidatesOf(
  { revision }: FiledYear,
  figures: readonly W2Figures[],
  rows: ReadonlyMap<number, readonly FurnishingRow[]>,
): Candidate[] {
  return figures.filter(canBeGiven).flatMap((f) => {
    const own = rows.get(f.employeeId) ?? [];
    const posted = latestRow(own, "portal_notice");
    const isOut = !revision.employeeIds.has(f.employeeId) || f.inForce?.asFiled !== undefined;
    return posted === null || isOut ? [] : [{ figures: f, rows: own, posted }];
  });
}

/**
 * filedCorrection of everybody in `figures` who is owed something; empty before
 * 2026 and before the filing. Left out: whoever the records of the filing disagree
 * on. Nothing is posted for them, and the list says it in givenDiffers
 * (recordChanged).
 */
export async function filedCorrectionsOf(
  deps: Deps,
  year: number,
  figures: readonly W2Figures[],
): Promise<Map<number, FiledCorrection>> {
  const { db } = deps;
  const out = new Map<number, FiledCorrection>();
  if (year < W2_CONSENT_GATE_FROM_TAX_YEAR) return out;
  const filed = await filedYearOf(db, year);
  if (filed === null) return out;
  const ids = figures.map((f) => f.employeeId);
  const candidates = candidatesOf(filed, figures, await furnishingRowsByEmployee(db, ids, year));
  if (candidates.length === 0) return out;
  const facts = await yearFacts(deps, filed, candidates);
  if (facts === null) return out;
  for (const c of candidates) {
    const own = factsOf(facts, c);
    const correction = filedCorrection(own);
    if (correction && !own.recordsDisagree) out.set(c.figures.employeeId, correction);
  }
  return out;
}
