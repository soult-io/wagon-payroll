/**
 * PAY-236: each employee's W-2 figures as filed (w2_filed_figures).
 *
 * A Form W-2c reports the "previously reported" amounts as they were on the
 * W-2 filed with SSA. The live figures can still move after filing (a
 * tax_config edit, a void), and the W-3 worksheet keeps totals only, so the
 * per-employee figures are frozen when the W-2/W-3 is marked filed and again,
 * as the next revision, when its worksheet is corrected. Append-only; the
 * figures on file are the rows of the highest revision.
 *
 * No amount, hash, ciphertext or id is ever logged or returned from here.
 */

import { and, asc, desc, eq, inArray, notExists, sql } from "drizzle-orm";
import { employees, payrollRuns, taxFilings, w2FiledFigures } from "@payroll/db";
import type { Db } from "../db.js";
import type { WorksheetW3 } from "./annual.js";
import {
  type Deps,
  errorClass,
  FILING_CLOSE_LOCK,
  FilingServiceError,
  type TaxFilingRow,
  worksheetHash,
} from "./shared.js";
import { sumCents, type W2BoxesCents } from "./w2-boxes.js";
import { frozenColumns, type W2HashFigures, w2FiguresHash } from "./w2-furnish-core.js";
import { STATE_BOXES_FROM_YEAR } from "./w2-state.js";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * The insert failed. Fixed message: a drizzle query error carries its
 * parameters (amounts, hashes, ciphertexts) in its message.
 */
class FiledFiguresWriteError extends Error {
  constructor() {
    super("W-2 figures as filed could not be saved");
    this.name = "FiledFiguresWriteError";
  }
}

interface FiledBatch {
  filing: Pick<TaxFilingRow, "id" | "year">;
  figures: readonly (W2HashFigures & { employeeId: number })[];
  /** The hash of the W-3 worksheet these figures add up to. */
  worksheetHash: string;
  source: "filed" | "corrected" | "reconstructed";
}

/** The rows of the filing's highest revision; [] when it has none. */
async function latestRevision(tx: Tx, filingId: number) {
  const top = tx
    .select({ revision: w2FiledFigures.revision })
    .from(w2FiledFigures)
    .where(eq(w2FiledFigures.filingId, filingId))
    .orderBy(desc(w2FiledFigures.revision))
    .limit(1);
  return tx
    .select({
      revision: w2FiledFigures.revision,
      employeeId: w2FiledFigures.employeeId,
      hashVersion: w2FiledFigures.hashVersion,
      boxesHash: w2FiledFigures.boxesHash,
      worksheetHash: w2FiledFigures.worksheetHash,
    })
    .from(w2FiledFigures)
    .where(and(eq(w2FiledFigures.filingId, filingId), eq(w2FiledFigures.revision, sql`(${top})`)));
}

type FigureKey = Pick<
  typeof w2FiledFigures.$inferSelect,
  "employeeId" | "hashVersion" | "boxesHash" | "worksheetHash"
>;

/** Same employees, figures and worksheet (the hashes cover every figure). */
function sameFigures(a: readonly FigureKey[], b: readonly FigureKey[]): boolean {
  const key = (r: FigureKey) =>
    `${r.employeeId}:${r.hashVersion}:${r.boxesHash}:${r.worksheetHash}`;
  const known = new Set(a.map(key));
  return a.length === b.length && b.every((r) => known.has(key(r)));
}

/**
 * Append one revision: a row per employee in `figures`. Writes nothing when
 * the latest revision already holds exactly these figures. The caller holds
 * FILING_CLOSE_LOCK and the filing's row lock in `tx`, so the revision number
 * cannot race, and has proven that `figures` add up to `worksheetHash`.
 * FrozenFiguresRaceError when an entered state ID changed since the read.
 */
export async function freezeFiledFigures(tx: Tx, batch: FiledBatch): Promise<void> {
  const { filing, source } = batch;
  const latest = await latestRevision(tx, filing.id);
  if (batch.figures.length === 0) {
    if (latest.length === 0) return;
    // An empty revision cannot be stored: the old figures would stay "on file".
    throw new FilingServiceError(
      "invalid_transition",
      "no employee has payroll left in this year, so this cannot be the W-3 you filed",
    );
  }
  const revision = (latest[0]?.revision ?? 0) + 1;
  const rows: (typeof w2FiledFigures.$inferInsert & FigureKey)[] = [];
  for (const f of batch.figures) {
    rows.push({
      filingId: filing.id,
      revision,
      employeeId: f.employeeId,
      taxYear: filing.year,
      boxesHash: w2FiguresHash(f.employeeId, filing.year, f),
      ...(await frozenColumns(tx, filing.year, f)),
      worksheetHash: batch.worksheetHash,
      source,
    });
  }
  if (sameFigures(latest, rows)) return;
  try {
    await tx.insert(w2FiledFigures).values(rows);
  } catch {
    throw new FiledFiguresWriteError();
  }
}

// ---------------------------------------------------------------------------
// W-2/W-3s marked filed before this release
// ---------------------------------------------------------------------------

/**
 * Who was paid as a W-2 employee in `year`: `paid` by a run that still
 * stands, `ever` also by a voided one. A voided run counts in `ever` because
 * the filed totals may have come from it.
 */
async function yearEmployees(tx: Tx, year: number): Promise<{ paid: number[]; ever: number[] }> {
  const rows = await tx
    .selectDistinct({ employeeId: payrollRuns.employeeId, status: payrollRuns.status })
    .from(payrollRuns)
    .innerJoin(employees, eq(payrollRuns.employeeId, employees.id))
    .where(
      and(
        eq(employees.employmentType, "w2"),
        inArray(payrollRuns.status, ["issued", "void"]),
        sql`${payrollRuns.payDate} BETWEEN ${`${year}-01-01`} AND ${`${year}-12-31`}`,
      ),
    );
  return {
    paid: rows.filter((r) => r.status === "issued").map((r) => r.employeeId),
    ever: [...new Set(rows.map((r) => r.employeeId))],
  };
}

const STORED_MONEY = /^\d+\.\d{2}$/;

/** Boxes 1-6 of a stored W-3 worksheet in exact cents; null when any is malformed. */
function storedBoxes(w: Partial<WorksheetW3>): W2BoxesCents | null {
  const stored: unknown[] = [
    w.box1Wages,
    w.box2FederalWithheld,
    w.box3SsWages,
    w.box4SsTax,
    w.box5MedicareWages,
    w.box6MedicareTax,
  ];
  const cents: number[] = [];
  for (const v of stored) {
    if (typeof v !== "string" || !STORED_MONEY.test(v)) return null;
    cents.push(sumCents(v));
  }
  const [box1Cents, box2Cents, box3Cents, box4Cents, box5Cents, box6Cents] = cents as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  return { box1Cents, box2Cents, box3Cents, box4Cents, box5Cents, box6Cents };
}

type BackfillOutcome = "frozen" | "unreconstructable" | "nothing";

/**
 * One filed W-2/W-3 without figures. With a single W-2 the W-3 totals ARE
 * that employee's boxes, so they are rebuilt from the stored filed worksheet,
 * never from today's figures. Only provable cases: a year whose worksheet
 * covers boxes 1-6 alone (before STATE_BOXES_FROM_YEAR), a worksheet that
 * matches its hash, and one employee who is the only W-2 employee ever paid
 * in the year.
 */
async function backfillOneInTx(tx: Tx, filingId: number): Promise<BackfillOutcome> {
  await tx.execute(FILING_CLOSE_LOCK);
  if ((await latestRevision(tx, filingId)).length > 0) return "nothing";
  const [filing] = await tx
    .select()
    .from(taxFilings)
    .where(eq(taxFilings.id, filingId))
    .limit(1)
    .for("update");
  if (!filing) return "nothing";
  const worksheet = filing.worksheet as Partial<WorksheetW3> | null;
  const hash = filing.worksheetHash;
  if (!worksheet || !hash || worksheetHash(worksheet) !== hash) return "unreconstructable";
  const { paid, ever } = await yearEmployees(tx, filing.year);
  if (worksheet.employeeCount === 0 && ever.length === 0) return "nothing";
  const [employeeId] = paid;
  const boxes = storedBoxes(worksheet);
  if (
    filing.year >= STATE_BOXES_FROM_YEAR ||
    worksheet.employeeCount !== 1 ||
    ever.length !== 1 ||
    employeeId === undefined ||
    boxes === null
  ) {
    return "unreconstructable";
  }
  await freezeFiledFigures(tx, {
    filing,
    figures: [{ ...boxes, employeeId, formCount: 1, stateLines: [] }],
    worksheetHash: hash,
    source: "reconstructed",
  });
  return "frozen";
}

/**
 * Give every W-2/W-3 marked filed by an earlier release its employee's
 * figures (backfillOneInTx). Runs at boot and on the daily tick, each filing
 * in its own transaction; a failure is rolled back, logged by error class
 * only and retried next time. Idempotent. Returns counts only;
 * `unreconstructable` filings are left without figures.
 */
export async function backfillFiledW2Figures(
  deps: Deps,
): Promise<{ frozen: number; unreconstructable: number; failed: number }> {
  const filings = await deps.db
    .select({ id: taxFilings.id })
    .from(taxFilings)
    .where(
      and(
        eq(taxFilings.formType, "w2_w3"),
        eq(taxFilings.status, "filed"),
        notExists(
          deps.db
            .select({ one: sql`1` })
            .from(w2FiledFigures)
            .where(eq(w2FiledFigures.filingId, taxFilings.id)),
        ),
      ),
    )
    .orderBy(asc(taxFilings.year));
  const counts = { frozen: 0, unreconstructable: 0, failed: 0 };
  for (const { id } of filings) {
    try {
      const outcome = await deps.db.transaction((tx) => backfillOneInTx(tx, id));
      if (outcome !== "nothing") counts[outcome] += 1;
    } catch (err) {
      counts.failed += 1;
      // Class only: no year, id, hash or amount.
      console.error(`[filings] W-2 filed figures backfill: one filing failed (${errorClass(err)})`);
    }
  }
  return counts;
}
