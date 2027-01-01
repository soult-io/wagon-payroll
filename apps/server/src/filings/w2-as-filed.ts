/**
 * PAY-317: print the W-2 of a filed year as it was filed, and record that it was
 * given. The owner compares it with the W-2 they filed (asFiledDetails), confirms
 * that (confirmAsFiledPrint), opens the PDF (renderAsFiledPrint), and records the
 * day the copies were handed over (recordGivenAsFiled).
 *
 * A print is an audit event and no furnishing: only handing the copies over
 * gives the employee their W-2. Lock order: employee, then FILING_CLOSE_LOCK,
 * which "Mark as filed", "Recompute worksheet" and the company saves take, so the
 * figures, box c and the event agree.
 *
 * No SSN, EIN, state number, amount or hash is logged or written to an event.
 */

import { w2FurnishedFigures, w2Furnishings } from "@payroll/db";
import { hasTemplate, renderW2EmployeePacket, type W2Input } from "@payroll/documents";
import { type AsFiledDetails, COPIES_AS_FILED } from "@payroll/shared";
import { lastAddressChange } from "../change-requests/address-history.js";
import { type Employer, employerOnW2s } from "../company/w2-employer.js";
import type { AppConfig } from "../config.js";
import type { Db } from "../db.js";
import { lockEmployee, type Tx } from "../payroll/locks.js";
import { isIsoDate, localDate, localDayStart } from "../payroll/run-dates.js";
import {
  annualBlockBody,
  employeeW2Figures,
  FormNotAvailableError,
  inW2Snapshot,
  isW2Available,
  type W2Figures,
  W2BlockedError,
  w2AvailableOn,
  type W2Identity,
} from "./annual.js";
import { type Deps, errorClass, FILING_CLOSE_LOCK, FilingServiceError } from "./shared.js";
import { asFiledYear, verifiedRow } from "./w2-as-filed-facts.js";
import {
  type AsFiledLink,
  AsFiledWriteError,
  earliestDay,
  GIVEN_AS_FILED,
  linksOf,
  PRINTED_AS_FILED,
  type PrintEvent,
  type PrintRecord,
  printEventsOf,
  writeAsFiledEvent,
} from "./w2-as-filed-link.js";
import {
  markFor,
  mayPrint,
  mayRecord,
  questionsFor,
  W2AsFiledError,
} from "./w2-as-filed-policy.js";
import {
  assertFormPrints,
  identityAsFiled,
  loadVerified,
  type VerifiedVersion,
  VersionNotAvailableError,
  VersionUnreadableError,
  w2InputAsFiled,
} from "./w2-frozen.js";
import {
  type FiledRow,
  yearFiledRows,
  furnishingRows,
  isDelivered,
  sameFiledFigures,
} from "./w2-furnish-core.js";
import { ownCopiesOf } from "./w2-own-copies.js";

/** The PDF link of a print works for the admin who made it, on that day, while the filing stands. */
export class W2PrintEndedError extends Error {
  constructor() {
    super("this print has ended");
    this.name = "W2PrintEndedError";
  }
}

/** No such print of this employee and year. */
export class W2PrintNotFoundError extends Error {
  constructor() {
    super("no such print");
    this.name = "W2PrintNotFoundError";
  }
}

/** The day the copies were handed over isn't a date, is in the future, or is before the first possible one. */
export class HandedOnError extends Error {
  constructor() {
    super("not a day the copies can have been handed over");
    this.name = "HandedOnError";
  }
}

type ReadDb = Pick<Db, "select">;
interface TxDeps {
  db: ReadDb;
  config: AppConfig;
}

// ---------------------------------------------------------------------------
// What would print
// ---------------------------------------------------------------------------

/** What a W-2 as filed prints from, apart from the address. */
interface PrintSource {
  row: FiledRow;
  verified: VerifiedVersion;
  employer: Employer;
}

/** A W-2 that may be printed as filed. */
interface Printable extends PrintSource {
  revision: number;
  corrected: boolean;
  ask: string[];
}

/** The January gate, by the company's calendar; returns the day. */
export function assertAvailable(year: number, { appTz }: Pick<AppConfig, "appTz">): string {
  const today = localDate(new Date(), appTz);
  if (isW2Available(year, today)) return today;
  throw new FilingServiceError(
    "invalid_transition",
    `W-2 for ${year} becomes available on ${w2AvailableOn(year)}`,
  );
}

/** Their W-2 of now; none when nothing was issued to them, or all of it was voided. */
export async function figuresNow(
  db: ReadDb,
  employeeId: number,
  year: number,
): Promise<W2Figures[]> {
  try {
    return [await employeeW2Figures(db, employeeId, year)];
  } catch (err) {
    if (err instanceof FilingServiceError && err.code === "not_found") return [];
    throw err;
  }
}

async function printableOf(db: ReadDb, employeeId: number, year: number): Promise<Printable> {
  if (!hasTemplate(year, "fw2")) throw new FormNotAvailableError(year);
  const figures = await figuresNow(db, employeeId, year);
  const filing = await asFiledYear(db, year, [employeeId], figures);
  const person = filing?.people.get(employeeId);
  if (!filing || !person) throw new W2AsFiledError("w2_year_not_filed");
  const refusal = mayPrint(person.facts);
  // The one refusal of this kind: a copy they downloaded can't be read.
  if (refusal?.code === "w2_not_ready") throw new W2BlockedError(["given_copy_unreadable"]);
  if (refusal) throw new W2AsFiledError(refusal.code, refusal.state);
  const { row, verified, facts } = person;
  if (!row || !verified) throw new W2AsFiledError("w2_filed_unreadable");
  return {
    row,
    verified,
    employer: filing.employer.shown,
    revision: row.revision,
    corrected: markFor(facts.earlier),
    ask: questionsFor(facts),
  };
}

/** The PDF input, proven to print: a value that can't be read, or that the form can't show, is a 409. */
async function assemble(
  deps: TxDeps,
  { row, verified, employer }: PrintSource,
  address: Pick<W2Identity, "addressAsOf" | "addressKnownAt">,
): Promise<W2Input> {
  const identity = identityAsFiled(row, address);
  if (identity === null) throw new W2AsFiledError("w2_identity_not_recorded");
  const as = { identity, employer };
  const input = await w2InputAsFiled(deps, row.employeeId, row.taxYear, verified, as);
  assertFormPrints(input);
  return input;
}

/** What the owner compares with the W-2 they filed. Writes nothing. */
export async function asFiledDetails(
  deps: Deps,
  employeeId: number,
  year: number,
): Promise<AsFiledDetails> {
  const { config } = deps;
  const today = assertAvailable(year, config);
  return inW2Snapshot(deps.db, async (db) => {
    const printable = await printableOf(db, employeeId, year);
    return detailsOf(printable, await assemble({ db, config }, printable, { addressAsOf: today }));
  });
}

function masked(plain: string, shown = 4): string {
  return `••••${shown === 0 ? "" : plain.slice(-shown)}`;
}

/** State numbers can be short: never more than half of one shows. */
function maskedStateNumber(plain: string): string {
  return masked(plain, Math.min(4, Math.floor(plain.length / 2)));
}

function detailsOf({ revision, corrected, ask }: Printable, input: W2Input): AsFiledDetails {
  const { employee, employer } = input;
  return {
    revision,
    corrected,
    ask,
    legalName: employee.legalName,
    ssnMasked: masked(employee.ssn ?? ""),
    einMasked: masked(employer.ein ?? ""),
    boxes: {
      box1Wages: input.box1Wages,
      box2FederalWithheld: input.box2FederalWithheld,
      box3SsWages: input.box3SsWages,
      box4SsTax: input.box4SsTax,
      box5MedicareWages: input.box5MedicareWages,
      box6MedicareTax: input.box6MedicareTax,
    },
    stateLines: (input.stateLines ?? []).map(({ state, stateId, box16, box17, form }) => ({
      state,
      numberMasked: stateId ? maskedStateNumber(stateId) : null,
      box16,
      box17,
      form,
    })),
    formCount: input.formCount ?? 1,
    employeeAddress: employee.address,
    employer: { name: employer.legalName, address: employer.address },
  };
}

// ---------------------------------------------------------------------------
// The print
// ---------------------------------------------------------------------------

/** The owner confirmed exactly what is asked now, in any order. */
export function assertAsked(ask: readonly string[], confirmed: readonly string[]): void {
  const sent = new Set(confirmed);
  if (sent.size !== ask.length || !ask.every((q) => sent.has(q))) {
    throw new W2AsFiledError("w2_filed_changed");
  }
}

export async function lockForFiling(tx: Tx, employeeId: number): Promise<void> {
  await lockEmployee(tx, employeeId);
  await tx.execute(FILING_CLOSE_LOCK);
}

/** What a print fixes for its PDF, apart from the address. */
type Paper = Pick<PrintRecord, "revision" | "corrected" | "employerShown">;

/** The admin's newest print of today that gives this paper: no address was changed since either. */
async function samePrint(
  { db, config }: TxDeps,
  employeeId: number,
  year: number,
  wanted: Paper & { actorId: string; today: string },
): Promise<PrintEvent | undefined> {
  const changed = await lastAddressChange(db, employeeId);
  const paper = ({ revision, corrected, employerShown }: Paper) =>
    JSON.stringify([revision, corrected, employerShown ?? null]);
  const alike = (await printEventsOf(db, [employeeId], year)).filter(
    (p) =>
      p.actorId === wanted.actorId &&
      localDate(p.at, config.appTz) === wanted.today &&
      (changed === null || changed <= p.at) &&
      paper(p) === paper(wanted),
  );
  return alike.at(-1);
}

/**
 * Records that the owner confirmed the W-2 and may print it. `corrected` is
 * decided here and never again. The same admin, on the same day, gets the print
 * that gives the same paper again (samePrint). The PDF's input is put together before the event is written, so a W-2
 * that can't print leaves none.
 */
export async function confirmAsFiledPrint(
  deps: Deps,
  employeeId: number,
  year: number,
  body: { revision: number; confirmed: string[]; textVersion: number },
  actorId: string,
): Promise<{ printId: number; corrected: boolean }> {
  const { config } = deps;
  return deps.db.transaction(async (tx) => {
    await lockForFiling(tx, employeeId);
    const today = assertAvailable(year, config);
    const printable = await printableOf(tx, employeeId, year);
    const { revision, corrected, ask, employer } = printable;
    if (body.revision !== revision) throw new W2AsFiledError("w2_filed_changed");
    assertAsked(ask, body.confirmed);
    await assemble({ db: tx, config }, printable, { addressAsOf: today });
    // Nobody recorded which box c was filed: keep the one the owner confirmed.
    const paper: Paper = {
      revision,
      corrected,
      ...(ask.includes("employer_same") ? { employerShown: employer } : {}),
    };
    const again = await samePrint({ db: tx, config }, employeeId, year, {
      ...paper,
      actorId,
      today,
    });
    if (again) return { printId: again.id, corrected };
    const printId = await writeAsFiledEvent(tx, {
      action: PRINTED_AS_FILED,
      employeeId,
      actorId,
      after: {
        taxYear: year,
        addressAsOf: today,
        confirmed: ask,
        textVersion: body.textVersion,
        ...paper,
      },
    });
    return { printId, corrected };
  });
}

interface PrintTarget {
  employeeId: number;
  year: number;
  /** null: what was asked for is no print id. */
  printId: number | null;
  actorId: string;
  today: string;
}

/** The input and mark of a print whose link still works, or W2PrintEndedError. */
async function openPrint(
  deps: TxDeps,
  { employeeId, year, printId, actorId, today }: PrintTarget,
): Promise<{ input: W2Input; corrected: boolean }> {
  const { db, config } = deps;
  const print = (await printEventsOf(db, [employeeId], year)).find((p) => p.id === printId);
  if (print?.actorId !== actorId || localDate(print.at, config.appTz) !== today) {
    throw new W2PrintEndedError();
  }
  const row = await standingRow(db, employeeId, year, print.revision);
  const verified = verifiedRow(row);
  if (!row || !verified) throw new W2PrintEndedError();
  const employer = print.employerShown ?? (await employerOnW2s(db, year)).shown;
  const address = { addressAsOf: print.addressAsOf, addressKnownAt: print.at };
  const input = await assemble(deps, { row, verified, employer }, address);
  return { input, corrected: print.corrected };
}

/**
 * The employee's row of `revision`, while every revision with them has the same
 * W-2 and the latest one has them, with the same name and numbers.
 */
async function standingRow(
  db: ReadDb,
  employeeId: number,
  year: number,
  revision: number,
): Promise<FiledRow | undefined> {
  const rows = await yearFiledRows(db, null, year);
  const own = rows.filter((r) => r.employeeId === employeeId);
  const printed = own.find((r) => r.revision === revision);
  const latest = own.find((r) => r.revision === rows[0]?.revision);
  if (!printed || !latest || !sameIdentity(printed, latest)) return undefined;
  return own.every((r) => sameFiledFigures(r, printed)) ? printed : undefined;
}

function sameIdentity(a: FiledRow, b: FiledRow): boolean {
  const key = (r: FiledRow) =>
    JSON.stringify([r.legalName, r.ssnStatus, r.ssnCiphertext, r.einStatus, r.einCiphertext]);
  return key(a) === key(b);
}

/** The W-2 can't be put together: a value can't be read or printed. Anything else is a failure of ours. */
function isCopyProblem(err: unknown): boolean {
  return (
    annualBlockBody(err) !== null ||
    err instanceof W2AsFiledError ||
    err instanceof FilingServiceError
  );
}

/** The link ends, and only the class of the reason is kept. */
function printEnded(err: unknown): W2PrintEndedError {
  console.error(`[filings] W-2 as filed: the PDF could not be made (${errorClass(err)})`);
  return new W2PrintEndedError();
}

/**
 * The PDF of a print. Writes nothing. Every refusal after the January gate is
 * W2PrintEndedError, so the answer never says why.
 */
export async function renderAsFiledPrint(
  deps: Deps,
  employeeId: number,
  year: number,
  printId: number | null,
  actorId: string,
): Promise<Buffer> {
  const { config } = deps;
  const today = assertAvailable(year, config);
  const target = { employeeId, year, printId, actorId, today };
  const { input, corrected } = await inW2Snapshot(deps.db, (db) =>
    openPrint({ db, config }, target),
  ).catch((err: unknown) => {
    throw isCopyProblem(err) ? printEnded(err) : err;
  });
  try {
    return await renderW2EmployeePacket(input, { corrected });
  } catch (err) {
    throw printEnded(err);
  }
}

// ---------------------------------------------------------------------------
// Given on paper
// ---------------------------------------------------------------------------

export function assertHandedOn(handedOn: string, earliest: string, today: string): void {
  if (!isIsoDate(handedOn) || handedOn > today || handedOn < earliest) throw new HandedOnError();
}

/**
 * The copy as given: the row of the filing, copied as it is stored, state numbers
 * included. Not freezeFigures, which reads the numbers on file now.
 */
async function copyFiledRow(tx: Tx, row: FiledRow): Promise<void> {
  const { employeeId, taxYear, hashVersion, boxesHash, figures, box15Ciphertexts } = row;
  await tx
    .insert(w2FurnishedFigures)
    .values({
      employeeId,
      taxYear,
      hashVersion,
      boxesHash,
      figures,
      box15Ciphertexts,
      source: "furnishing",
    })
    .onConflictDoNothing({
      target: [
        w2FurnishedFigures.employeeId,
        w2FurnishedFigures.taxYear,
        w2FurnishedFigures.hashVersion,
        w2FurnishedFigures.boxesHash,
      ],
    })
    .catch(() => {
      throw new AsFiledWriteError();
    });
  try {
    // An earlier copy may have left a row under this key.
    await loadVerified(tx, employeeId, taxYear, row);
  } catch (err) {
    if (err instanceof VersionUnreadableError || err instanceof VersionNotAvailableError) {
      throw new W2AsFiledError("w2_filed_unreadable");
    }
    throw err;
  }
}

async function insertHandedOver(
  tx: Tx,
  row: FiledRow,
  given: { corrected: boolean; furnishedAt: Date; actorId: string },
): Promise<number> {
  const { employeeId, taxYear, hashVersion, boxesHash } = row;
  const [inserted] = await tx
    .insert(w2Furnishings)
    .values({ employeeId, taxYear, hashVersion, boxesHash, method: "paper_handed", ...given })
    .returning({ id: w2Furnishings.id })
    .catch(() => {
      throw new AsFiledWriteError();
    });
  if (inserted === undefined) throw new AsFiledWriteError();
  return inserted.id;
}

/** Noon: the owner gives a day, not a time. */
function noonOf(date: string, appTz: string): Date {
  return new Date(localDayStart(date, appTz).getTime() + 12 * 3_600_000);
}

/** The same mark of the same print again. */
function isRepeat(link: AsFiledLink, body: { printId: number; handedOn: string }): boolean {
  return !link.unverified && link.printId === body.printId && link.handedOn === body.handedOn;
}

/**
 * The owner handed over or mailed the copies of a print. Recorded is the revision
 * that was printed, whatever changed since: that is the paper the employee has.
 * Again with the same print and day: the same answer, nothing written.
 */
export async function recordGivenAsFiled(
  deps: Deps,
  employeeId: number,
  year: number,
  body: { printId: number; handedOn: string; confirmed: string[]; textVersion: number },
  actorId: string,
): Promise<{ corrected: boolean }> {
  const { appTz } = deps.config;
  const { printId, handedOn, textVersion } = body;
  return deps.db.transaction(async (tx) => {
    await lockForFiling(tx, employeeId);
    const today = assertAvailable(year, deps.config);
    const prints = await printEventsOf(tx, [employeeId], year);
    const print = prints.find((p) => p.id === printId);
    if (!print) throw new W2PrintNotFoundError();
    const link = (await linksOf(tx, [employeeId], year)).get(employeeId);
    if (link && isRepeat(link, body)) return { corrected: link.corrected };
    const { revision, corrected } = print;
    const row = (await yearFiledRows(tx, [employeeId], year)).find((r) => r.revision === revision);
    const own = await ownCopiesOf(tx, [employeeId], year);
    const hasCopy = link !== undefined || own.has(employeeId);
    const refusal = mayRecord({
      delivered: hasCopy || isDelivered(await furnishingRows(tx, employeeId, year)),
      printedRowReadable: verifiedRow(row) !== null,
    });
    if (refusal === "w2_already_given") throw new W2AsFiledError(refusal);
    assertHandedOn(handedOn, earliestDay(prints, print, appTz), today);
    if (refusal || !row) throw new W2AsFiledError("w2_filed_unreadable");
    await copyFiledRow(tx, row);
    const furnishedAt = noonOf(handedOn, appTz);
    const furnishingId = await insertHandedOver(tx, row, { corrected, furnishedAt, actorId });
    await writeAsFiledEvent(tx, {
      action: GIVEN_AS_FILED,
      employeeId,
      actorId,
      after: {
        taxYear: year,
        revision,
        furnishingId,
        printId,
        handedOn,
        confirmed: [COPIES_AS_FILED],
        textVersion,
      },
    });
    return { corrected };
  });
}
