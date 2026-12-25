/**
 * PAY-236: each employee's W-2 figures as filed (w2_filed_figures).
 *
 * A Form W-2c reports the "previously reported" amounts as they were on the
 * W-2 filed with SSA. The live figures can still move after filing (a
 * tax_config edit, a void), and the W-3 worksheet keeps totals only, so the
 * per-employee figures are frozen when the W-2/W-3 is marked filed and again,
 * as the next revision, when its worksheet is corrected. Append-only; the
 * figures on file are the rows of the highest revision. PAY-291: each row also
 * keeps the name, SSN and EIN as filed (w2-filed-identity.ts).
 *
 * No amount, hash, ciphertext or id is ever logged or returned from here.
 */

import { and, asc, desc, eq, inArray, notExists, sql } from "drizzle-orm";
import { auditEvents, employees, payrollRuns, taxFilings, w2FiledFigures } from "@payroll/db";
import type { Db } from "../db.js";
import type { Tx } from "../payroll/locks.js";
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
import { type FiledIdentity, identitiesCarriedForward } from "./w2-filed-identity.js";
import {
  type FrozenFigures,
  frozenColumns,
  provenFigures,
  type W2HashFigures,
  w2FiguresHash,
} from "./w2-furnish-core.js";
import { STATE_BOXES_FROM_YEAR } from "./w2-state.js";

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
  /**
   * PAY-291, source "filed" only: the identities as filed, by employee. Every
   * other source carries the filing's earlier ones forward (unknown if none).
   */
  identities?: ReadonlyMap<number, FiledIdentity>;
}

/** Every row of the filing, newest revision first; [] when it has none. */
async function filedRowsOf(tx: Tx, filingId: number) {
  return tx
    .select({
      revision: w2FiledFigures.revision,
      employeeId: w2FiledFigures.employeeId,
      hashVersion: w2FiledFigures.hashVersion,
      boxesHash: w2FiledFigures.boxesHash,
      worksheetHash: w2FiledFigures.worksheetHash,
      legalName: w2FiledFigures.legalName,
      ssnStatus: w2FiledFigures.ssnStatus,
      ssnCiphertext: w2FiledFigures.ssnCiphertext,
      einStatus: w2FiledFigures.einStatus,
      einCiphertext: w2FiledFigures.einCiphertext,
    })
    .from(w2FiledFigures)
    .where(eq(w2FiledFigures.filingId, filingId))
    .orderBy(desc(w2FiledFigures.revision), asc(w2FiledFigures.employeeId));
}

/**
 * The figures on file of a filed year, by employee. One is missing when there
 * is no row for the employee or it fails its hash: then nobody can tell.
 */
export async function figuresAsFiled(
  db: Pick<Db, "select">,
  year: number,
): Promise<Map<number, FrozenFigures>> {
  const rows = await db
    .select({
      revision: w2FiledFigures.revision,
      employeeId: w2FiledFigures.employeeId,
      boxesHash: w2FiledFigures.boxesHash,
      figures: w2FiledFigures.figures,
    })
    .from(w2FiledFigures)
    .innerJoin(taxFilings, eq(w2FiledFigures.filingId, taxFilings.id))
    .where(
      and(
        eq(taxFilings.formType, "w2_w3"),
        eq(taxFilings.status, "filed"),
        eq(taxFilings.year, year),
      ),
    )
    .orderBy(desc(w2FiledFigures.revision));
  const out = new Map<number, FrozenFigures>();
  for (const r of rows) {
    if (r.revision !== rows[0]?.revision) break;
    const figures = provenFigures(r.employeeId, year, r);
    if (figures !== null) out.set(r.employeeId, figures);
  }
  return out;
}

type FigureKey = Pick<
  typeof w2FiledFigures.$inferSelect,
  "employeeId" | "hashVersion" | "boxesHash" | "worksheetHash"
>;

/**
 * Same employees, figures and worksheet (the hashes cover every figure). The
 * identity is left out on purpose: it never makes a new revision.
 */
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
  const earlier = await filedRowsOf(tx, filing.id);
  const latest = earlier.filter((r) => r.revision === earlier[0]?.revision);
  if (batch.figures.length === 0) {
    if (latest.length === 0) return;
    // An empty revision cannot be stored: the old figures would stay "on file".
    throw new FilingServiceError(
      "invalid_transition",
      "no employee has payroll left in this year, so this cannot be the W-3 you filed",
    );
  }
  const revision = (latest[0]?.revision ?? 0) + 1;
  const identities =
    batch.identities ??
    identitiesCarriedForward(
      earlier,
      batch.figures.map((f) => f.employeeId),
    );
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
      ...identities.get(f.employeeId),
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

function storedCents(v: unknown): number | null {
  return typeof v === "string" && STORED_MONEY.test(v) ? sumCents(v) : null;
}

/** Boxes 1-6 of a stored W-3 worksheet in exact cents; null when any is malformed. */
function storedBoxes(w: Partial<WorksheetW3>): W2BoxesCents | null {
  const stored = {
    box1Cents: storedCents(w.box1Wages),
    box2Cents: storedCents(w.box2FederalWithheld),
    box3Cents: storedCents(w.box3SsWages),
    box4Cents: storedCents(w.box4SsTax),
    box5Cents: storedCents(w.box5MedicareWages),
    box6Cents: storedCents(w.box6MedicareTax),
  };
  return Object.values(stored).includes(null) ? null : (stored as W2BoxesCents);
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
  const [existing] = await tx
    .select({ id: w2FiledFigures.id })
    .from(w2FiledFigures)
    .where(eq(w2FiledFigures.filingId, filingId))
    .limit(1);
  if (existing) return "nothing";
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
  await tx.insert(auditEvents).values({
    actorId: "scheduler",
    action: "tax_filing.reconstruct_w2_figures",
    entity: "tax_filing",
    entityId: String(filingId),
    after: { source: "reconstructed" },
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
