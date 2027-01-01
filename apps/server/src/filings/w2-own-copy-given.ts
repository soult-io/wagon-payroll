/**
 * PAY-317: the owner records the day they handed over or mailed their own copies
 * B, C and 2 of the W-2 they filed, and can take that back by a second row. What
 * is on that paper isn't known here: nothing is printed, posted or compared from
 * it. The owner's lists and the write decide by one function (casesOf).
 *
 * Lock order: employee, then FILING_CLOSE_LOCK, as for a print as filed.
 *
 * No SSN, EIN, state number, amount or hash is logged, returned or written.
 */

import { and, eq, inArray, or } from "drizzle-orm";
import { employees, w2OwnCopiesGiven } from "@payroll/db";
import {
  CORRECTED_WRITTEN,
  type OwnCopyEntry,
  type OwnCopyGivenEntry,
  W2_CONSENT_GATE_FROM_TAX_YEAR,
} from "@payroll/shared";
import type { AppConfig } from "../config.js";
import type { Db } from "../db.js";
import { lockEmployee, type Tx } from "../payroll/locks.js";
import { isIsoDate, localDate } from "../payroll/run-dates.js";
import { inW2Snapshot, type W2Figures } from "./annual.js";
import type { Deps } from "./shared.js";
import {
  assertAsked,
  assertAvailable,
  assertHandedOn,
  figuresNow,
  lockForFiling,
} from "./w2-as-filed.js";
import {
  type AsFiledPerson,
  type AsFiledYear,
  asFiledYear,
  type JudgedCopy,
  judgedByRevision,
  verdictsOf,
} from "./w2-as-filed-facts.js";
import {
  AsFiledWriteError,
  eventsOf,
  OWN_COPY_GIVEN,
  OWN_COPY_TAKEN_BACK,
  writeAsFiledEvent,
} from "./w2-as-filed-link.js";
import { byNameThenId } from "./w2-as-filed-list.js";
import {
  type EmploymentEnds,
  firstDayOfOwnCopy,
  mayRecordOwnCopy,
  needsMarkHint,
  type OwnCopyFacts,
  ownCopyQuestions,
  supportReason,
  W2AsFiledError,
} from "./w2-as-filed-policy.js";
import { failedW2Notices } from "./w2-furnish.js";
import { isDelivered, sameFiledFigures } from "./w2-furnish-core.js";
import { failedNotices, gotAnotherAfter, inHandOf, reachedCopies } from "./w2-given-view.js";
import type { OwnCopy } from "./w2-own-copies.js";

/** No such employee, or no such own copy of this employee and year. */
export class OwnCopyNotFoundError extends Error {
  constructor() {
    super("no such own copy");
    this.name = "OwnCopyNotFoundError";
  }
}

type ReadDb = Pick<Db, "select">;
interface ReadDeps {
  db: ReadDb;
  config: AppConfig;
}

// ---------------------------------------------------------------------------
// The decision
// ---------------------------------------------------------------------------

/** What holds for one employee, as if no own copy of theirs were on record. */
interface OwnCopyCase extends Pick<OwnCopyEntry, "ask" | "earliest" | "support" | "markHint"> {
  legalName: string;
  facts: OwnCopyFacts;
}

interface OwnCopyCases {
  filing: AsFiledYear;
  /** By employee; nobody who isn't on file. */
  people: Map<number, OwnCopyCase>;
}

interface Employment extends EmploymentEnds {
  legalName: string;
}

/** What is read once for all of them. */
interface Loaded {
  filing: AsFiledYear;
  /** The postings whose email failed, by row. */
  failed: ReadonlySet<number>;
  /** Whose notice of the year failed, by employee. */
  undelivered: ReadonlySet<number>;
  appTz: string;
}

/** `after` of an `employee.disable` event: its date, when it has one. */
function endIn(after: unknown): string[] {
  const date = (after as { terminationDate?: unknown } | null)?.terminationDate;
  return typeof date === "string" && isIsoDate(date) ? [date] : [];
}

/**
 * Name and employment of these employees (null: of everybody). The events are
 * read too: coming back clears the date on file, and a later end replaces it.
 */
async function employmentOf(
  db: ReadDb,
  employeeIds: readonly number[] | null,
): Promise<Map<number, Employment>> {
  const people = await db
    .select({
      id: employees.id,
      legalName: employees.legalName,
      status: employees.status,
      terminationDate: employees.terminationDate,
    })
    .from(employees)
    .where(employeeIds ? inArray(employees.id, [...employeeIds]) : undefined);
  const ends = await eventsOf(
    db,
    "employee.disable",
    people.map((p) => p.id),
  );
  return new Map(
    people.map(({ id, legalName, status, terminationDate }) => [
      id,
      {
        legalName,
        isTerminated: status === "terminated",
        terminationDate,
        recorded: ends.filter((e) => e.entityId === String(id)).flatMap((e) => endIn(e.after)),
      },
    ]),
  );
}

/**
 * The first day own copies can have been handed over. Copies that say CORRECTED
 * can't be older than the latest W-2 they correct, next to any revision.
 */
function earliestOf(
  year: number,
  employment: Employment,
  corrects: readonly JudgedCopy[],
  appTz: string,
): string {
  const days = corrects
    .filter((c) => c.verdict === "different_before")
    .map((c) => localDate(c.copy.furnishedAt, appTz));
  return [firstDayOfOwnCopy(year, employment), ...days].reduce((a, b) => (b > a ? b : a));
}

function caseOf(
  { filing, failed, undelivered, appTz }: Loaded,
  employeeId: number,
  { facts, now, verified }: AsFiledPerson,
  employment: Employment,
): OwnCopyCase {
  const { conflicting } = facts;
  const rows = filing.furnished.get(employeeId) ?? [];
  const delivered = isDelivered(rows);
  const { bounced, reached } = reachedCopies(rows, failed);
  const copies = delivered && !conflicting ? reached : inHandOf(rows, failed);
  const judged = judgedByRevision(filing, employeeId, copies);
  const verdicts = verdictsOf(judged);
  const ask = ownCopyQuestions(verdicts);
  const corrects = ask.includes(CORRECTED_WRITTEN) ? judged.flat() : [];
  const filed = verified?.figures ?? null;
  const support = supportReason(facts, gotAnotherAfter(filing.copies, rows, failed, filed));
  return {
    legalName: employment.legalName,
    facts: {
      yearFiled: true,
      now,
      delivered,
      known: facts.inLatestRevision || facts.onlyInEarlierRevision === true || now !== "no_w2_now",
      recorded: filing.links.has(employeeId),
      conflicting,
      noticeFailed: bounced || undelivered.has(employeeId),
      earlier: verdicts.flat(),
    },
    ask,
    earliest: earliestOf(filing.filed.taxYear, employment, corrects, appTz),
    ...(support ? { support } : {}),
    ...(conflicting && needsMarkHint(verdicts) ? { markHint: true as const } : {}),
  };
}

/**
 * null: the year is not marked filed. `employeeIds` null: everybody. `figures`:
 * their W-2s of now, with the render checks. The caller reads in one snapshot, or
 * holds the locks.
 */
async function casesOf(
  { db, config: { appTz } }: ReadDeps,
  year: number,
  employeeIds: readonly number[] | null,
  figures: readonly W2Figures[],
): Promise<OwnCopyCases | null> {
  const employment = await employmentOf(db, employeeIds);
  const filing = await asFiledYear(db, year, [...employment.keys()], figures);
  if (filing === null) return null;
  const notices = await failedW2Notices(db, year, appTz);
  const loaded: Loaded = {
    filing,
    failed: await failedNotices(db, [...filing.furnished.values()].flat()),
    undelivered: new Set(notices.map((n) => n.employeeId)),
    appTz,
  };
  const people = new Map<number, OwnCopyCase>();
  for (const [employeeId, own] of employment) {
    const person = filing.people.get(employeeId);
    if (person) people.set(employeeId, caseOf(loaded, employeeId, person, own));
  }
  return { filing, people };
}

// ---------------------------------------------------------------------------
// The owner's lists
// ---------------------------------------------------------------------------

export interface OwnCopyView {
  /** Everybody for whom own copies may be recorded. */
  ownCopy: OwnCopyEntry[];
  /** Everybody for whom they are on record. */
  ownCopyGiven: OwnCopyGivenEntry[];
}

/**
 * The filing had another row for them when the own copy was recorded than it has
 * now, or only one of the two has them.
 */
function isRecordChanged({ filed, filedRows }: AsFiledYear, own: OwnCopy): boolean {
  const rowIn = (revision: number | null) =>
    filedRows.find((r) => r.employeeId === own.employeeId && r.revision === revision);
  const [then, latest] = [rowIn(own.filedRevision), rowIn(filed.revision.number)];
  if (!then || !latest) return then !== latest;
  return !sameFiledFigures(then, latest);
}

function givenEntry(filing: AsFiledYear, own: OwnCopy, c: OwnCopyCase): OwnCopyGivenEntry {
  const { id, employeeId, handedOn, corrected } = own;
  return {
    id,
    employeeId,
    legalName: c.legalName,
    on: handedOn,
    corrected,
    now: c.facts.now,
    recordChanged: isRecordChanged(filing, own),
    ...(c.support ? { support: c.support } : {}),
    canRecordAgain: mayRecordOwnCopy(c.facts) === null,
  };
}

/**
 * Both lists by name, then id; empty before 2026 and while the year is not filed.
 * `figures`: the year's W-2s with their render checks.
 */
export async function ownCopyView(
  { db, config }: Deps,
  year: number,
  figures: readonly W2Figures[],
): Promise<OwnCopyView> {
  const view: OwnCopyView = { ownCopy: [], ownCopyGiven: [] };
  if (year < W2_CONSENT_GATE_FROM_TAX_YEAR) return view;
  const cases = await inW2Snapshot(db, (r) => casesOf({ db: r, config }, year, null, figures));
  if (cases === null) return view;
  const { filing, people } = cases;
  for (const [employeeId, c] of people) {
    const own = filing.ownCopies.get(employeeId);
    if (own) view.ownCopyGiven.push(givenEntry(filing, own, c));
    else if (mayRecordOwnCopy(c.facts) === null) {
      const { facts: _, ...entry } = c;
      view.ownCopy.push({ employeeId, ...entry });
    }
  }
  view.ownCopy.sort(byNameThenId);
  view.ownCopyGiven.sort(byNameThenId);
  return view;
}

// ---------------------------------------------------------------------------
// The writes
// ---------------------------------------------------------------------------

async function insertRow(tx: Tx, row: typeof w2OwnCopiesGiven.$inferInsert): Promise<number> {
  const [inserted] = await tx
    .insert(w2OwnCopiesGiven)
    .values(row)
    .returning({ id: w2OwnCopiesGiven.id })
    .catch(() => {
      throw new AsFiledWriteError();
    });
  if (inserted === undefined) throw new AsFiledWriteError();
  return inserted.id;
}

/**
 * Records that the owner handed over or mailed their own copies on `handedOn`.
 * Again with the same day: the same answer, nothing written.
 */
export async function recordOwnCopy(
  deps: Deps,
  employeeId: number,
  year: number,
  body: { handedOn: string; confirmed: string[]; textVersion: number },
  actorId: string,
): Promise<{ id: number; corrected: boolean }> {
  const { config } = deps;
  const { handedOn, confirmed, textVersion } = body;
  return deps.db.transaction(async (tx) => {
    await lockForFiling(tx, employeeId);
    const today = assertAvailable(year, config);
    const [known] = await tx
      .select({ id: employees.id })
      .from(employees)
      .where(eq(employees.id, employeeId));
    if (!known) throw new OwnCopyNotFoundError();
    const figures = await figuresNow(tx, employeeId, year);
    const cases = await casesOf({ db: tx, config }, year, [employeeId], figures);
    const own = cases?.people.get(employeeId);
    if (!cases || !own) throw new W2AsFiledError("w2_year_not_filed");
    const { ownCopies, filed } = cases.filing;
    const before = ownCopies.get(employeeId);
    if (before?.handedOn === handedOn) return { id: before.id, corrected: before.corrected };
    const recorded = own.facts.recorded || before !== undefined;
    const refusal = mayRecordOwnCopy({ ...own.facts, recorded });
    if (refusal) throw new W2AsFiledError(refusal);
    assertAsked(own.ask, confirmed);
    assertHandedOn(handedOn, own.earliest, today);
    const corrected = own.ask.includes(CORRECTED_WRITTEN);
    const id = await insertRow(tx, {
      employeeId,
      taxYear: year,
      // 0: the filing has no figures of employees.
      filedRevision: filed.revision.number || null,
      handedOn,
      corrected,
      actorId,
    });
    await writeAsFiledEvent(tx, {
      action: OWN_COPY_GIVEN,
      employeeId,
      actorId,
      after: {
        taxYear: year,
        ownCopyId: id,
        handedOn,
        corrected,
        confirmed: own.ask,
        textVersion,
      },
    });
    return { id, corrected };
  });
}

/** Takes the own copy `id` of this employee and year back; again: nothing is written. */
export async function takeBackOwnCopy(
  deps: Deps,
  employeeId: number,
  year: number,
  id: number,
  actorId: string,
): Promise<void> {
  await deps.db.transaction(async (tx) => {
    await lockEmployee(tx, employeeId);
    const { id: rowId, takesBack, employeeId: ofEmployee, taxYear } = w2OwnCopiesGiven;
    const rows = await tx
      .select({ id: rowId, takesBack })
      .from(w2OwnCopiesGiven)
      .where(
        and(eq(ofEmployee, employeeId), eq(taxYear, year), or(eq(rowId, id), eq(takesBack, id))),
      );
    if (!rows.some((r) => r.id === id && r.takesBack === null)) throw new OwnCopyNotFoundError();
    if (rows.some((r) => r.takesBack === id)) return;
    await insertRow(tx, { employeeId, taxYear: year, takesBack: id, actorId });
    await writeAsFiledEvent(tx, {
      action: OWN_COPY_TAKEN_BACK,
      employeeId,
      actorId,
      after: { taxYear: year, ownCopyId: id },
    });
  });
}
