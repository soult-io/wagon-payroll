/**
 * PAY-317: the two lists of the W-2/W-3 page about W-2s as filed: who may need
 * one, and who was given one. Names, dates and codes only; nothing is decrypted.
 */

import { inArray } from "drizzle-orm";
import { employees } from "@payroll/db";
import { hasTemplate } from "@payroll/documents";
import {
  type AsFiledEntry,
  CORRECTED_WRITTEN,
  type GivenAsFiledEntry,
  W2_CONSENT_GATE_FROM_TAX_YEAR,
} from "@payroll/shared";
import type { Db } from "../db.js";
import { localDate } from "../payroll/run-dates.js";
import { inW2Snapshot, type W2Figures } from "./annual.js";
import type { Deps } from "./shared.js";
import {
  type AsFiledPerson,
  type AsFiledYear,
  asFiledYear,
  judgedByRevision,
  verdictsOf,
  verifiedRow,
} from "./w2-as-filed-facts.js";
import {
  type AsFiledLink,
  earliestDay,
  linksInForce,
  type PrintEvent,
  printEventsOf,
} from "./w2-as-filed-link.js";
import { markFor, mayPrint, ownCopyQuestions, questionsFor } from "./w2-as-filed-policy.js";
import {
  type FiledYear,
  filedMismatches,
  isInHand,
  yearFiledRows,
  recordChanged,
} from "./w2-furnish-core.js";

type ReadDb = Pick<Db, "select">;

interface AsFiledView {
  asFiled: AsFiledEntry[];
  givenAsFiled: GivenAsFiledEntry[];
}

const NOTHING: AsFiledView = { asFiled: [], givenAsFiled: [] };

type Named = Pick<AsFiledEntry, "legalName" | "employeeId">;

export function byNameThenId(a: Named, b: Named): number {
  if (a.legalName !== b.legalName) return a.legalName < b.legalName ? -1 : 1;
  return a.employeeId - b.employeeId;
}

/** Everybody who was ever in the year's filing, with their name of today: only they can have a print. */
async function everFiled(db: ReadDb, year: number): Promise<Map<number, string>> {
  const ids = [...new Set((await yearFiledRows(db, null, year)).map((r) => r.employeeId))];
  if (ids.length === 0) return new Map();
  const people = await db
    .select({ id: employees.id, legalName: employees.legalName })
    .from(employees)
    .where(inArray(employees.id, ids));
  return new Map(people.map((p) => [p.id, p.legalName]));
}

// ---------------------------------------------------------------------------
// Who may need one
// ---------------------------------------------------------------------------

/** May it be printed, and after which questions, or why not. */
function decisionOf(
  facts: AsFiledPerson["facts"],
): Pick<AsFiledEntry, "canPrint" | "reason" | "state" | "corrected" | "ask"> {
  const refusal = mayPrint(facts);
  if (refusal === null) {
    return { canPrint: true, corrected: markFor(facts.earlier), ask: questionsFor(facts) };
  }
  const { code: reason, state } = refusal;
  return { canPrint: false, reason, ...(state === undefined ? {} : { state }) };
}

function printView(prints: readonly PrintEvent[], print: PrintEvent, appTz: string) {
  return {
    id: print.id,
    on: localDate(print.at, appTz),
    earliest: earliestDay(prints, print, appTz),
    corrected: print.corrected,
  };
}

/** They have a different W-2 from before the filing: the owner's own copies need CORRECTED. */
function hasOlderCopy(filing: AsFiledYear, employeeId: number): boolean {
  const copies = (filing.furnished.get(employeeId) ?? []).filter(isInHand);
  const judged = judgedByRevision(filing, employeeId, copies);
  return ownCopyQuestions(verdictsOf(judged)).includes(CORRECTED_WRITTEN);
}

function neededBy(
  filing: AsFiledYear,
  names: ReadonlyMap<number, string>,
  prints: readonly PrintEvent[],
  appTz: string,
): AsFiledEntry[] {
  const out: AsFiledEntry[] = [];
  for (const [employeeId, { facts, now }] of filing.people) {
    const own = prints.filter((p) => p.employeeId === employeeId);
    const print = own.at(-1);
    const inFiling = facts.inLatestRevision || facts.onlyInEarlierRevision === true;
    const isDue = inFiling && now !== "matches";
    if (facts.delivered || !(isDue || print)) continue;
    out.push({
      employeeId,
      legalName: names.get(employeeId) ?? "",
      now,
      revision: filing.filed.revision.number,
      ...decisionOf(facts),
      ...(hasOlderCopy(filing, employeeId) ? { olderCopy: true as const } : {}),
      ...(print ? { print: printView(own, print, appTz) } : {}),
    });
  }
  return out.sort(byNameThenId);
}

// ---------------------------------------------------------------------------
// Who was given one
// ---------------------------------------------------------------------------

/** Those of `given` whose W-2 of now is the one they were given, compared as with the filing. */
async function stillSame(
  db: ReadDb,
  filed: FiledYear,
  given: ReadonlyMap<number, AsFiledLink>,
  figures: readonly W2Figures[],
): Promise<Set<number>> {
  const rows = await yearFiledRows(db, [...given.keys()], filed.taxYear);
  // As if the revision each was given were the only one on file.
  const asGiven = new Map(
    [...given.values()].flatMap(({ employeeId, revision }) => {
      const row = rows.find((r) => r.employeeId === employeeId && r.revision === revision);
      const verified = verifiedRow(row);
      return verified ? [[employeeId, verified.figures] as const] : [];
    }),
  );
  const readable = figures.flatMap((f) =>
    f.box1Cents === null || !given.has(f.employeeId) ? [] : [{ ...f, inForce: undefined }],
  );
  const revision = { ...filed.revision, figures: asGiven, conflicting: new Set<number>() };
  const compared = { ...filed, revision };
  const differing = await filedMismatches(db, compared, readable);
  return new Set(readable.map((f) => f.employeeId).filter((id) => !differing.has(id)));
}

async function givenTo(
  db: ReadDb,
  filing: AsFiledYear,
  names: ReadonlyMap<number, string>,
  figures: readonly W2Figures[],
): Promise<GivenAsFiledEntry[]> {
  // A record that can't be used proves nothing: that W-2 is on hold, and its row says so.
  const inForce = linksInForce(filing.links, filing.furnished);
  const given = new Map([...inForce].filter(([, link]) => !link.unverified));
  if (given.size === 0) return [];
  const same = await stillSame(db, filing.filed, given, figures);
  const withW2 = new Set(figures.map((f) => f.employeeId));
  return [...given.values()]
    .map((link) => ({
      employeeId: link.employeeId,
      legalName: names.get(link.employeeId) ?? "",
      noW2Now: !withW2.has(link.employeeId),
      on: link.handedOn,
      corrected: link.corrected,
      differsNow: !same.has(link.employeeId),
      recordChanged: recordChanged(filing.filed, link),
    }))
    .sort(byNameThenId);
}

/**
 * Both lists; `figures`: the year's W-2s with their render checks. Empty before
 * 2026, while the year is not filed, and without a bundled form. Read in one snapshot.
 */
export async function asFiledView(
  deps: Deps,
  year: number,
  figures: readonly W2Figures[],
): Promise<AsFiledView> {
  if (year < W2_CONSENT_GATE_FROM_TAX_YEAR || !hasTemplate(year, "fw2")) return NOTHING;
  return inW2Snapshot(deps.db, (db) => viewIn(db, year, figures, deps.config.appTz));
}

async function viewIn(
  db: ReadDb,
  year: number,
  figures: readonly W2Figures[],
  appTz: string,
): Promise<AsFiledView> {
  const names = await everFiled(db, year);
  const ids = [...names.keys()];
  const filing = ids.length === 0 ? null : await asFiledYear(db, year, ids, figures);
  if (filing === null) return NOTHING;
  const prints = await printEventsOf(db, ids, year);
  return {
    asFiled: neededBy(filing, names, prints, appTz),
    givenAsFiled: await givenTo(db, filing, names, figures),
  };
}
