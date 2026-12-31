/**
 * PAY-304: the employer name and address a W-2 shows (box c), and the W-3 of
 * its year (boxes f and g).
 *
 * The `company.update` audit events are the history: each holds the name and
 * address before and after the save. A MARKED save (`after.employerChange`)
 * also says, per part, whether the old value was wrong or changed later, when
 * that had to be asked (company/employer-change.ts writes both).
 *
 * A W-2's figures carry `employer` only while box c is not the original one:
 * the value before the first marked save, or the one on file while there is
 * none. So every hash without the key stands.
 *
 * A save without a mark that really changes a part leaves the W-2s given out
 * before it NOT KNOWN: nobody recorded whether it fixed a mistake. They print
 * what the year's W-2s print and are never corrected for box c. The same goes
 * for a change made past the app, seen as two events that do not follow on.
 *
 * Nothing here is logged. Names and addresses go to PDFs, frozen figures, the
 * record of a W-2 printed as filed, and the admin's comparison before that print
 * (PAY-317), to no other API body.
 */

import { sql } from "drizzle-orm";
import { company } from "@payroll/db";
import type { FormAddress } from "@payroll/documents";
import type { Db } from "../db.js";
import { appTz, localDate } from "../payroll/run-dates.js";

type ReadDb = Pick<Db, "select">;

/** Box c as printed; address null = none, or not a complete one, so none prints. */
export interface Employer {
  name: string;
  address: FormAddress | null;
}

/** Box c in a W-2's figures; no key (or null) = the original one. */
export interface EmployerMark {
  employer?: Employer | null | undefined;
}

/** A stored address as the forms print it; null when it is not complete. */
export function asAddress(value: unknown): FormAddress | null {
  if (value === null || typeof value !== "object") return null;
  const a = value as Partial<FormAddress>;
  if (!a.line1 || !a.city || !a.state || !a.zip || !a.country) return null;
  return {
    line1: a.line1,
    ...(a.line2 ? { line2: a.line2 } : {}),
    city: a.city,
    state: a.state,
    zip: a.zip,
    country: a.country,
  };
}

/** `{ employer }` when the figures carry one, else nothing. Fixed TypeError on a malformed one. */
export function employerMark({ employer }: EmployerMark): { employer?: Employer } {
  if (employer === undefined || employer === null) return {};
  const address = asAddress(employer.address);
  const texts = [employer.name, ...Object.values(address ?? {})];
  if (texts.some((t) => typeof t !== "string") || (employer.address !== null && !address)) {
    throw new TypeError("W-2 figures: malformed employer");
  }
  return { employer: { name: employer.name, address } };
}

// ---------------------------------------------------------------------------
// Comparison
// ---------------------------------------------------------------------------

export type Part = "name" | "address";
export const PARTS: readonly Part[] = ["name", "address"];

/** Upper and lower case and the number of spaces are formatting; a missing space is not. */
function plain(text: string | undefined): string {
  return (text ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

function comparable(part: Part, e: Employer): string {
  if (part === "name") return plain(e.name);
  if (e.address === null) return "";
  const { line1, line2, city, state, zip, country } = e.address;
  // The two lines may trade places, as a pair.
  const lines = [plain(line1), plain(line2)].sort();
  return JSON.stringify([...lines, ...[city, state, zip, country].map(plain)]);
}

/** The same name or address, apart from formatting. */
export function samePart(part: Part, a: Employer, b: Employer): boolean {
  return comparable(part, a) === comparable(part, b);
}

/** The same box c, apart from formatting; an unreadable one is never the same. */
export function sameEmployer(a: Employer | null, b: Employer | null): boolean {
  return a !== null && b !== null && PARTS.every((p) => samePart(p, a, b));
}

// ---------------------------------------------------------------------------
// History
// ---------------------------------------------------------------------------

interface Save {
  id: number;
  at: Date;
  /** null = the event does not say. */
  before: Employer | null;
  after: Employer | null;
  /** The reasons of a marked save; null = not marked. */
  reasons: Partial<Record<Part, unknown>> | null;
  /** It, or something past the app just before it, changed box c and nobody recorded why. */
  unexplained: boolean;
}

interface Filing {
  filedOn: string;
  /** The audit event that recorded it; null when there is none. */
  event: { id: number; at: string } | null;
  /** Box c in the figures as first filed: an older release can have written a later revision without it. */
  employer: Employer | null;
}

interface History {
  onFile: Employer;
  /** Oldest first, by id: a save's time is only the start of its transaction. */
  saves: Save[];
  /** The year's W-2/W-3 once marked filed. */
  filing: Filing | null;
}

function employerIn(value: unknown): Employer | null {
  const v = value as { legalName?: unknown; address?: unknown } | null;
  if (typeof v?.legalName !== "string" || v.address === undefined) return null;
  return { name: v.legalName, address: asAddress(v.address) };
}

function reasonsIn(after: unknown): Save["reasons"] {
  const change = (after as { employerChange?: unknown } | null)?.employerChange;
  return typeof change === "object" ? change : null;
}

function savesOf(
  events: readonly { id: number; at: string; before: unknown; after: unknown }[],
): Save[] {
  const saves: Save[] = [];
  for (const e of events) {
    const before = employerIn(e.before);
    const after = employerIn(e.after);
    const reasons = reasonsIn(e.after);
    const previous = saves.at(-1);
    const unexplained =
      before === null ||
      after === null ||
      (previous !== undefined && !sameEmployer(previous.after, before)) ||
      (reasons === null && !sameEmployer(before, after));
    saves.push({ id: e.id, at: new Date(e.at), before, after, reasons, unexplained });
  }
  return saves;
}

/**
 * One statement, so a save is seen whole or not at all; JSON is read as text,
 * as in w2-ein.ts. The inner queries name their columns by hand: drizzle would
 * print `id` without its table and compare the wrong one.
 */
async function readHistory(db: ReadDb, year: number | null): Promise<History> {
  const [row] = await db
    .select({
      legalName: company.legalName,
      address: company.address,
      saves: sql<string>`(SELECT coalesce(json_agg(json_build_object(
          'id', a.id, 'at', a.created_at, 'before', a.before, 'after', a.after) ORDER BY a.id), '[]')::text
        FROM audit_events a WHERE a.action = 'company.update')`,
      filing: sql<string | null>`(SELECT json_build_object(
          'filedOn', t.filed_on,
          'event', (SELECT json_build_object('id', a.id, 'at', a.created_at) FROM audit_events a
            WHERE a.action = 'tax_filing.file' AND a.entity_id = t.id::text
            ORDER BY a.id DESC LIMIT 1),
          'employer', (SELECT f.figures -> 'employer' FROM w2_filed_figures f
            WHERE f.filing_id = t.id AND f.revision = 1 ORDER BY f.employee_id LIMIT 1))::text
        FROM tax_filings t
        WHERE t.form_type = 'w2_w3' AND t.status = 'filed' AND t.filed_on IS NOT NULL
          AND t.year = ${year}::int LIMIT 1)`,
    })
    .from(company)
    .limit(1);
  if (!row) return { onFile: { name: "Unknown", address: null }, saves: [], filing: null };
  return {
    onFile: { name: row.legalName, address: asAddress(row.address) },
    saves: savesOf(JSON.parse(row.saves) as Parameters<typeof savesOf>[0]),
    filing: row.filing === null ? null : (JSON.parse(row.filing) as Filing),
  };
}

/** Box c after the last save that `counts`; null when nobody can tell. */
function valueAfter({ onFile, saves }: History, counts: (s: Save) => boolean): Employer | null {
  const last = saves.filter(counts).at(-1);
  const next = saves.find((s) => last === undefined || s.id > last.id);
  const following = next === undefined ? onFile : next.before;
  if (last === undefined) return following;
  return sameEmployer(last.after, following) ? last.after : null;
}

/** `value` as the figures carry it: undefined when it prints like the original one. */
function markFor({ onFile, saves }: History, value: Employer): Employer | undefined {
  const first = saves.find((s) => s.reasons !== null);
  const original = first ? first.before : onFile;
  return JSON.stringify(original) === JSON.stringify(value) ? undefined : value;
}

// ---------------------------------------------------------------------------
// The W-2s of a year
// ---------------------------------------------------------------------------

/** Box c of a year's W-2s and W-3, and what is needed to judge the copies given out. */
export interface YearEmployer {
  /** What they print: as filed once the year is marked filed, else the value on file. */
  shown: Employer;
  /** `shown` as the figures carry it; a filed year keeps what it was filed with. */
  mark: Employer | undefined;
  /** Filed, and nobody can tell with which name and address: `shown` is the one on file. */
  notKnown: boolean;
  history: History;
  /** All of them while the year is not filed; a later one never touches the year's copies. */
  savesUntilFiled: readonly Save[];
  /** Of these, the ones that count as made before the filing date: their reasons can still correct a copy. */
  savesByFilingDate: readonly Save[];
}

/** Box c of the W-2s of `year`. */
export async function employerOnW2s(db: ReadDb, year: number): Promise<YearEmployer> {
  const history = await readHistory(db, year);
  const { onFile, saves, filing } = history;
  if (filing === null) {
    const mark = markFor(history, onFile);
    return {
      shown: onFile,
      mark,
      notKnown: false,
      history,
      savesUntilFiled: saves,
      savesByFilingDate: saves,
    };
  }
  const { filedOn, event, employer } = filing;
  const byThen = (s: Save) => localDate(s.at, appTz()) <= filedOn;
  const recorded = (s: Save) => (event ? s.id < event.id : byThen(s));
  const savesUntilFiled = saves.filter(recorded);
  const asFiled = employer ?? valueAfter(history, (s) => byThen(s) && recorded(s));
  return {
    shown: asFiled ?? onFile,
    mark: employer ?? undefined,
    notKnown: asFiled === null,
    history,
    savesUntilFiled,
    savesByFilingDate: savesUntilFiled.filter(byThen),
  };
}

/** A save after the filing: recorded after it, or on a later day. */
function isAfterFiling({ filedOn, event }: Filing, s: Save): boolean {
  const day = localDate(s.at, appTz());
  // Without the event nobody can tell which came first on the day itself.
  return event ? s.id > event.id || day > filedOn : day >= filedOn;
}

/**
 * PAY-317: may a W-2 as filed show `shown`? "ask": nobody recorded what was filed,
 * so the owner has to compare it. "refuse": our records say that the value on file
 * may not be the filed one: it changed since, was called wrong, or a save can't be
 * read. A year that isn't filed is "refuse" too.
 */
export function employerForPrint(year: YearEmployer): "known" | "ask" | "refuse" {
  const { notKnown, shown, history } = year;
  const { filing, saves } = history;
  if (filing === null) return "refuse";
  if (!notKnown) return "known";
  const isDoubtful = (s: Save) => {
    const { before, after, reasons } = s;
    if (before === null || after === null) return true;
    if (isAfterFiling(filing, s) && !sameEmployer(before, after)) return true;
    return PARTS.some((p) => reasons?.[p] === "wrong" && samePart(p, before, shown));
  };
  return saves.some(isDoubtful) ? "refuse" : "ask";
}

/**
 * Which parts on file now differ from the ones the year's W-2/W-3 was filed with
 * (true); null when none does or the year is not filed. Codes only.
 */
export type EmployerSinceFiled = Record<Part, boolean> | "not_known" | null;

function differingParts(filed: Employer, onFile: Employer): EmployerSinceFiled {
  if (sameEmployer(filed, onFile)) return null;
  return {
    name: !samePart("name", filed, onFile),
    address: !samePart("address", filed, onFile),
  };
}

export async function employerSinceFiled(db: ReadDb, year: number): Promise<EmployerSinceFiled> {
  const { shown, notKnown, history } = await employerOnW2s(db, year);
  if (history.filing === null) return null;
  return notKnown ? "not_known" : differingParts(shown, history.onFile);
}

/** Where box c as filed came from; a code, never its text. */
export type EmployerAsFiled = "on_file" | "earlier" | "not_known";

/**
 * What a W-2/W-3 being marked filed records: box c in force on the filing date
 * (a save on the day itself counts as made before filing). An unknown one is
 * never stored. The caller holds the company row, so no save lands meanwhile.
 */
export async function employerInForceOn(
  db: ReadDb,
  filedOn: string,
  timeZone: string,
): Promise<{
  mark: Employer | undefined;
  status: EmployerAsFiled;
  sinceFiled: EmployerSinceFiled;
}> {
  const history = await readHistory(db, null);
  const value = valueAfter(history, (s) => localDate(s.at, timeZone) <= filedOn);
  if (value === null) return { mark: undefined, status: "not_known", sinceFiled: "not_known" };
  const sinceFiled = differingParts(value, history.onFile);
  const status = sinceFiled === null ? "on_file" : "earlier";
  return { mark: markFor(history, value), status, sinceFiled };
}

// ---------------------------------------------------------------------------
// One given copy
// ---------------------------------------------------------------------------

/** When a copy was given: at `to`, or some time since `from` when its record was made later. */
export interface GivenAt {
  from: Date;
  to: Date;
}

/** Nobody can tell whether box c of a copy given then was right. */
export function copyNotKnown(year: YearEmployer, given: GivenAt): boolean {
  const { history, savesUntilFiled, notKnown } = year;
  const last = history.saves.at(-1);
  // Changed past the app since the last save: no telling when.
  const drifted =
    history.filing === null && last !== undefined && !sameEmployer(last.after, history.onFile);
  const unclear = (s: Save) =>
    s.at > given.from && (s.unexplained || (s.at <= given.to && !sameEmployer(s.before, s.after)));
  return (
    notKnown ||
    drifted ||
    savesUntilFiled.some(unclear) ||
    unmarkedEmployer(year, given.to) === null
  );
}

/** The figures of a copy of the year can carry box c: it was filed with one, or a marked save came first. */
export function mayCarryEmployer({ mark, savesUntilFiled }: YearEmployer): boolean {
  return mark !== undefined || savesUntilFiled.some((s) => s.reasons !== null);
}

/** Box c of a copy whose figures carry none; null when nobody can tell. */
function unmarkedEmployer(year: YearEmployer, givenAt: Date): Employer | null {
  const { history, savesUntilFiled, shown } = year;
  const event = history.filing?.event;
  // Given after the filing was recorded: it shows the value as filed.
  if (event && givenAt >= new Date(event.at)) return shown;
  const first = savesUntilFiled.find((s) => s.reasons !== null);
  if (first && first.at <= givenAt) return first.before;
  const value = valueAfter(history, (s) => s.at <= givenAt);
  // "As given" starts with the first marked save; until then the year's spelling prints.
  return !first && sameEmployer(value, shown) ? shown : value;
}

/** The last save that replaced this part of `given` said that it was wrong. */
function calledWrong(saves: readonly Save[], part: Part, given: Employer): boolean {
  const replaced = saves.filter(
    ({ before, after }) =>
      before && after && samePart(part, before, given) && !samePart(part, after, given),
  );
  return replaced.at(-1)?.reasons?.[part] === "wrong";
}

/** Box c of one given copy. */
export interface CopyEmployer {
  /** What a reprint shows. */
  shown: Employer;
  /** False: nobody can tell what the copy shows; `shown` is what the year's W-2s print. */
  known: boolean;
  /**
   * Box c alone never makes the copy a corrected one. False only when a part of
   * it was called wrong and is not what the year's W-2s show. In a filed year
   * only a reason given by the filing date counts, and only while neither
   * part as filed was called wrong: that needs a Form W-2c, not a new W-2.
   */
  stands: boolean;
  /**
   * Ruling 79: a part of it, or of box c as filed, was called wrong too late for
   * a corrected copy. That doesn't end `stands`, but the app then makes no new
   * W-2 for it that may not match the filing.
   */
  wrongSinceFiled: boolean;
}

/**
 * Filed with a name or an address that a save after the filing date called wrong,
 * also when it came back since. An earlier save says nothing about it: the owner
 * had put the value on file again by then.
 */
function filedWrong({ shown, savesByFilingDate, history }: YearEmployer): boolean {
  if (history.filing === null) return false;
  const last = savesByFilingDate.at(-1);
  const since = history.saves.filter((s) => last === undefined || s.id > last.id);
  return PARTS.some((p) => calledWrong(since, p, shown));
}

export function employerOfCopy(
  year: YearEmployer,
  { employer }: EmployerMark,
  at: GivenAt,
): CopyEmployer {
  const given = copyNotKnown(year, at) ? null : (employer ?? unmarkedEmployer(year, at.to));
  const wrongAsFiled = filedWrong(year);
  if (given === null) {
    const wrongSinceFiled = wrongAsFiled && !year.notKnown;
    return { shown: year.shown, known: false, stands: true, wrongSinceFiled };
  }
  const wrongIn = (saves: readonly Save[]) =>
    PARTS.some((p) => !samePart(p, given, year.shown) && calledWrong(saves, p, given));
  const stands = wrongAsFiled || !wrongIn(year.savesByFilingDate);
  const { filing, saves } = year.history;
  const wrongSinceFiled = stands && filing !== null && (wrongAsFiled || wrongIn(saves));
  return { shown: given, known: true, stands, wrongSinceFiled };
}
