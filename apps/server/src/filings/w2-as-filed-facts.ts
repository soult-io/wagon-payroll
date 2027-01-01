/**
 * PAY-317: the facts that decide whether a filed year's W-2 may be printed as it
 * was filed (w2-as-filed-policy.ts), for one employee or the whole list. Nothing
 * is decrypted; a log line carries fixed text and an error class only.
 */

import { eq } from "drizzle-orm";
import { auditEvents } from "@payroll/db";
import { type AsFiledNow, W2_CONSENT_GATE_FROM_TAX_YEAR } from "@payroll/shared";
import { employerForPrint, employerOnW2s, type YearEmployer } from "../company/w2-employer.js";
import type { Db } from "../db.js";
import { canBeGiven, type W2Figures } from "./annual.js";
import { errorClass } from "./shared.js";
import { type AsFiledLink, linksOf } from "./w2-as-filed-link.js";
import { type AsFiledFacts, type EarlierCopy, judgeCopy } from "./w2-as-filed-policy.js";
import { type CopyContext, copyContext, copyFactsOf } from "./w2-copy-facts.js";
import { type VerifiedVersion, verifyFrozen } from "./w2-frozen.js";
import {
  type FiledRow,
  type FiledYear,
  filedMismatches,
  yearFiledRows,
  filedYearOf,
  type FurnishingRow,
  furnishingRowsByEmployee,
  isDelivered,
  isInHand,
  sameFiledFigures,
} from "./w2-furnish-core.js";
import { type OwnCopy, ownCopiesOf } from "./w2-own-copies.js";

type ReadDb = Pick<Db, "select">;

/** One employee's W-2 as filed: what the rules decide on, and what would print. */
export interface AsFiledPerson {
  facts: AsFiledFacts;
  now: AsFiledNow;
  /** Their row in the latest revision. */
  row: FiledRow | undefined;
  /** Its figures and state numbers; null: there is no row, or it fails its check. */
  verified: VerifiedVersion | null;
}

export interface AsFiledYear {
  filed: FiledYear;
  employer: YearEmployer;
  people: Map<number, AsFiledPerson>;
  links: ReadonlyMap<number, AsFiledLink>;
  ownCopies: ReadonlyMap<number, OwnCopy>;
  furnished: ReadonlyMap<number, readonly FurnishingRow[]>;
  /** Their rows in every revision of the filing. */
  filedRows: readonly FiledRow[];
  /** What the copies that are in hand are compared with. */
  copies: CopyContext;
}

/** The figures of a row of the filing, checked; null (logged) when they fail. */
export function verifiedRow(row: FiledRow | undefined): VerifiedVersion | null {
  if (row === undefined) return null;
  try {
    return verifyFrozen(row, row.employeeId, row.taxYear);
  } catch (err) {
    console.error(
      `[filings] W-2 as filed: figures failed the integrity check (${errorClass(err)})`,
    );
    return null;
  }
}

/** What the owner said about each state's number when the year was marked filed. */
type OwnerAnswers = Readonly<Record<string, "ein" | "blank" | "other">>;

const ANSWERS: ReadonlySet<unknown> = new Set(["ein", "blank", "other"]);

async function ownerAnswers(db: ReadDb, { history }: YearEmployer): Promise<OwnerAnswers> {
  const event = history.filing?.event;
  if (!event) return {};
  const [row] = await db
    .select({ after: auditEvents.after })
    .from(auditEvents)
    .where(eq(auditEvents.id, BigInt(event.id)))
    .limit(1);
  const after = row?.after as { w2OwnerAnswers?: { box15?: unknown } } | null | undefined;
  const box15 = after?.w2OwnerAnswers?.box15;
  if (box15 === undefined || box15 === null || typeof box15 !== "object") return {};
  return Object.fromEntries(Object.entries(box15).filter(([, v]) => ANSWERS.has(v)));
}

/** The states on the filed W-2, each once. */
function statesOf(verified: VerifiedVersion | null, answers: OwnerAnswers): AsFiledFacts["states"] {
  const blank = new Map<string, boolean>();
  for (const { state, stateIdSource } of verified?.figures.stateLines ?? []) {
    blank.set(state, blank.get(state) === true || stateIdSource === null);
  }
  return [...blank].map(([state, numberBlank]) => {
    const sent = answers[state];
    return { state, numberBlank, ...(sent ? { sent } : {}) };
  });
}

function identityFacts(row: FiledRow | undefined): Pick<AsFiledFacts, "name" | "ssn" | "ein"> {
  return {
    name: row?.legalName ? "recorded" : "not_recorded",
    ssn: (row?.ssnStatus ?? "not_recorded") as AsFiledFacts["ssn"],
    ein: (row?.einStatus ?? "not_recorded") as AsFiledFacts["ein"],
  };
}

interface Loaded extends Omit<AsFiledYear, "people"> {
  answers: OwnerAnswers;
  figures: ReadonlyMap<number, W2Figures>;
  mismatches: ReadonlyMap<number, unknown>;
}

function nowOf({ figures, mismatches }: Loaded, employeeId: number): AsFiledNow {
  const f = figures.get(employeeId);
  if (f === undefined) return "no_w2_now";
  if (!canBeGiven(f)) return "on_hold";
  return mismatches.has(employeeId) ? "differs" : "matches";
}

const isDownload = (r: FurnishingRow): boolean => r.method === "employee_download";

function personOf(l: Loaded, employeeId: number): AsFiledPerson {
  const { filed } = l;
  const own = l.filedRows.filter((r) => r.employeeId === employeeId);
  const row = own.find((r) => r.revision === filed.revision.number);
  const verified = verifiedRow(row);
  const furnished = l.furnished.get(employeeId) ?? [];
  const now = nowOf(l, employeeId);
  const facts: AsFiledFacts = {
    yearFiled: true,
    hasFiledRows: filed.revision.employeeIds.size > 0,
    inLatestRevision: row !== undefined,
    onlyInEarlierRevision: filed.revision.onlyEarlier.has(employeeId),
    conflicting: filed.revision.conflicting.has(employeeId),
    delivered: l.links.has(employeeId) || l.ownCopies.has(employeeId) || isDelivered(furnished),
    revisionsAgree: row !== undefined && own.every((r) => sameFiledFigures(r, row)),
    matchesNow: now === "matches",
    filedReadable: verified !== null,
    ...identityFacts(row),
    employer: employerForPrint(l.employer),
    states: statesOf(verified, l.answers),
    earlier: furnished
      .filter(isDownload)
      .map((d) => judgeCopy(copyFactsOf(l.copies, d, furnished, verified?.figures ?? null))),
  };
  return { facts, now, row, verified };
}

/**
 * The facts of `employeeIds`; null: the year is not marked filed. `figures`: the
 * W-2s of now, with their render checks. The caller reads all of it in one
 * snapshot, or holds the locks.
 */
export async function asFiledYear(
  db: ReadDb,
  year: number,
  employeeIds: readonly number[],
  figures: readonly W2Figures[],
): Promise<AsFiledYear | null> {
  if (year < W2_CONSENT_GATE_FROM_TAX_YEAR) return null;
  const filed = await filedYearOf(db, year);
  const employer = await employerOnW2s(db, year);
  const { filing } = employer.history;
  if (filed === null || filing === null) return null;
  const furnished = await furnishingRowsByEmployee(db, employeeIds, year);
  const inHand = [...furnished.values()].flat().filter(isInHand);
  const wanted = new Set(employeeIds);
  const ready = figures.filter((f) => wanted.has(f.employeeId)).filter(canBeGiven);
  const links = await linksOf(db, employeeIds, year);
  const loaded: Loaded = {
    filed,
    employer,
    links,
    ownCopies: await ownCopiesOf(db, employeeIds, year),
    furnished,
    answers: await ownerAnswers(db, employer),
    filedRows: await yearFiledRows(db, employeeIds, year),
    figures: new Map(figures.map((f) => [f.employeeId, f])),
    mismatches: await filedMismatches(db, filed, ready),
    copies: await copyContext(db, year, employer, filing.filedOn, inHand),
  };
  const people = new Map(employeeIds.map((id) => [id, personOf(loaded, id)]));
  return { ...loaded, people };
}

/** One copy they have or had, next to one revision of the filing. */
export interface JudgedCopy {
  copy: FurnishingRow;
  verdict: EarlierCopy;
}

/** The verdicts alone, as the rules take them. */
export const verdictsOf = (perRevision: readonly JudgedCopy[][]): EarlierCopy[][] =>
  perRevision.map((judged) => judged.map((j) => j.verdict));

/**
 * `copies` of one employee next to the filed W-2, one list per revision: every
 * one that has them when the revisions conflict, else the latest one's only.
 */
export function judgedByRevision(
  { people, filedRows, furnished, copies: ctx }: AsFiledYear,
  employeeId: number,
  copies: readonly FurnishingRow[],
): JudgedCopy[][] {
  const person = people.get(employeeId);
  const verified = person?.facts.conflicting
    ? filedRows.filter((r) => r.employeeId === employeeId).map(verifiedRow)
    : [person?.verified ?? null];
  const rows = furnished.get(employeeId) ?? [];
  return verified.map((v) =>
    copies.map((copy) => ({
      copy,
      verdict: judgeCopy(copyFactsOf(ctx, copy, rows, v?.figures ?? null)),
    })),
  );
}
