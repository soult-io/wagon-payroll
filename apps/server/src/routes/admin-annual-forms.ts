/**
 * Admin annual-forms routes (PAY-11 + PAY-19): per-employee W-2 list +
 * on-demand W-2 PDFs, and the W-3 transmittal PDF. PDFs render from figures
 * computed out of frozen issued-run entries and are never stored
 * (payslip/1099 doctrine). The W-2 JSON list carries NO PII — SSN/address/
 * EIN only ever enter the rendered PDF, decrypted at render time. W-2s for
 * a tax year unlock on January 1 of the following year (the service
 * enforces the gate).
 *
 * PAY-19 (D1/D4): the per-employee PDF is the official Copy D (employer
 * records); the print packet (Copies B/C/2 + IRS instructions) exists so
 * the admin can physically furnish W-2s to employees who have NOT consented
 * to electronic delivery — the list rows carry a `consented` flag for that.
 *
 * PAY-162: list box figures are formatCents strings (null while an
 * internal_mismatch / negative_amount issue stands) with `issues` (codes
 * only) and `blocked`. A missing federal tax_config row answers 409
 * missing_tax_config; a blocked W-2 answers 409 w2_not_ready on every PDF
 * route; a year with no bundled official form answers 409
 * form_not_available before any PII is read. No body ever carries an amount.
 *
 * Spec 24 (PAY-116) PR-2: list rows carry stateLines (box 15 state, box 16/17
 * strings or null, form, row, the ID's source — never the ID or its mask),
 * localLines [] and formCount; the response carries yearIssues (year-level
 * reconciliation_mismatch per state). Only legacy_state_runs issues carry
 * amounts (admin JSON only).
 *
 * Spec 24 (PAY-116) PR-4: issue codes ssn_unreadable / address_unreadable
 * (no state) hold a W-2 whose SSN or box f address does not decrypt, on the
 * list and as 409 w2_not_ready on every PDF route. The list adds `notified`
 * (the year's "your W-2 is ready" email went out) and `stateChecks` (per
 * state: box 17 total, issued-run withholding, attributed legacy, the
 * amount marked as deposited — UI-only, never hashed — and reconciled; []
 * before 2026 and while any W-2's boxes are withheld). Admin JSON only.
 *
 * PAY-222 part 2: the list adds `stateNumberGiven` (which given W-2s show an
 * account number that now holds the W-2 or was left blank; ids and state
 * codes only), and POST …/w2/:year/state-id-releases sends the year's W-2s
 * with one state's number left blank (answers counts or a fixed code).
 *
 * PAY-208: `consented` is the electronic channel of the listed year; rows
 * add `consentOutdated` (agreed to earlier terms), the response adds
 * `reconsentNeeded`, `contactReady` and `undeliveredNotices` (names only).
 */

import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { hasTemplate, renderW2AdminCopyD, renderW3Pdf } from "@payroll/documents";
import type { Db } from "../db.js";
import { employerOnW2s } from "../company/w2-employer.js";
import { einNotRecorded } from "../company/w2-ein.js";
import type { AppConfig } from "../config.js";
import type { Guards } from "../plugins/guards.js";
import {
  annualBlockBody,
  isW2Available,
  isW2Blocked,
  notifiedYears,
  type W2Figures,
  w2AvailableOn,
  w2BoxStrings,
  w2FiguresWithYearIssues,
  w2InputFor,
  type W2StateCheck,
  w2StateChecks,
  w3InputFor,
  withCopyHolds,
} from "../filings/annual.js";
import {
  type FiledCorrectionState,
  type FiledMismatch,
  formatCents,
  stateIdReleaseBody,
} from "@payroll/shared";
import type { W2Issue } from "../filings/w2-boxes.js";
import { electronicW2Channel, readW2Contact, reconsentNeededFor } from "../filings/w2-consent.js";
import { filedCorrectionsOf } from "../filings/w2-filed-correction.js";
import {
  employerCorrectionsToPost,
  formerEmployeeW2Access,
  undeliveredW2Notices,
} from "../filings/w2-furnish.js";
import { asFiledView } from "../filings/w2-as-filed-list.js";
import { givenW2View } from "../filings/w2-given-view.js";
import { W2AsFiledError } from "../filings/w2-as-filed-policy.js";
import { filedYearView } from "../filings/w2-not-sent.js";
import { ownCopyView } from "../filings/w2-own-copy-given.js";
import { givenCopiesOf, releaseW2StateId, stateNumbersGiven } from "../filings/w2-state-release.js";
import { noStore, PDF_RATE_LIMIT, refuseCrossSite } from "../plugins/fetch-site.js";
import { FilingServiceError } from "../filings/shared.js";
import { localDate } from "../payroll/run-dates.js";
import { actorOf, safeIssues } from "./params.js";
import {
  FrozenFiguresRaceError,
  type FurnishingView,
  furnishAndRender,
  W2NotAsFiledError,
  furnishingViews,
  markFurnishedOnPaper,
} from "../filings/w2-furnish.js";
import {
  type AdminW2VersionView,
  adminW2Versions,
  type EmployerFlag,
  employerFlags,
  parseVersionParam,
  renderW2VersionCopyD,
  VersionNotAvailableError,
  VersionUnreadableError,
} from "../filings/w2-versions.js";

interface Deps {
  db: Db;
  config: AppConfig;
  guards: Guards;
  /** Test override: the wall clock for the (j)(6) window (PAY-217). */
  clock?: () => Date;
}

const yearQuery = z.object({ year: z.coerce.number().int().min(2020).max(2100) });

const yearParam = z.object({
  year: z
    .string()
    .regex(/^\d{4}$/)
    .transform(Number),
});

const NULL_BOXES = {
  box1Wages: null,
  box2FederalWithheld: null,
  box3SsWages: null,
  box4SsTax: null,
  box5MedicareWages: null,
  box6MedicareTax: null,
};

const NOT_FURNISHED: FurnishingView = {
  corrected: false,
  correctionToFurnish: false,
  furnished: "none",
  furnishedOn: null,
};

/**
 * One W-2 list row: box strings (or null), issues, blocked — never cents.
 * PAY-206 (R8): + corrected, correctionToFurnish, furnished, furnishedOn.
 */
function listRow(
  f: W2Figures,
  consented: boolean,
  consentOutdated: boolean,
  furnishing: FurnishingView | undefined,
  versions: AdminW2VersionView[] | undefined,
  employerFlag: EmployerFlag | undefined,
  filed: {
    mismatch: FiledMismatch | undefined;
    correction: FiledCorrectionState | undefined;
    employerToPost: boolean;
  },
) {
  const { employeeId, legalName, issues } = f;
  const boxes = f.box1Cents === null ? NULL_BOXES : w2BoxStrings(f);
  return {
    employeeId,
    legalName,
    ...boxes,
    stateLines: f.stateLines.map((l) => ({
      state: l.state,
      box16: l.box16Cents === null ? null : formatCents(l.box16Cents),
      box17: l.box17Cents === null ? null : formatCents(l.box17Cents),
      form: l.form,
      row: l.row,
      stateIdSource: l.stateIdSource,
    })),
    localLines: [],
    formCount: f.formCount,
    issues,
    blocked: isW2Blocked(f),
    consented,
    consentOutdated,
    ...(furnishing ?? NOT_FURNISHED),
    // PAY-223 (D-8): every furnished version, any method (no amount or hash).
    versions: versions ?? [],
    // PAY-304: nobody can tell which employer name and address their W-2 shows.
    ...employerFlag,
    ...(filed.mismatch && { filedMismatch: filed.mismatch }),
    ...(filed.correction && { filedCorrection: filed.correction }),
    ...(filed.employerToPost && { employerCorrectionToPost: true as const }),
  };
}

/** Parse :employeeId + ?year=, or send 400. */
function employeeYear(
  req: { params: unknown; query: unknown },
  reply: { code: (n: number) => { send: (b: unknown) => unknown } },
): { employeeId: number; year: number } | null {
  const employeeId = Number((req.params as { employeeId: string }).employeeId);
  if (!Number.isInteger(employeeId) || employeeId <= 0) {
    reply.code(400).send({ error: "invalid_id" });
    return null;
  }
  const q = yearQuery.safeParse(req.query);
  if (!q.success) {
    reply.code(400).send({ error: "invalid_year", details: q.error.issues });
    return null;
  }
  return { employeeId, year: q.data.year };
}

/** The answer of a known refusal; anything else is thrown again. */
export function serviceError(
  err: unknown,
  reply: { code: (n: number) => { send: (b: unknown) => unknown } },
) {
  // PAY-162: W-2/W-3 refusals — fixed bodies, codes and year only.
  const block = annualBlockBody(err);
  if (block) return reply.code(409).send(block);
  // PAY-223: a state ID re-entered mid-record rolled the furnishing back; retry.
  if (err instanceof FrozenFiguresRaceError) return reply.code(409).send({ error: "w2_not_ready" });
  if (err instanceof W2NotAsFiledError) return reply.code(409).send({ error: "w2_not_as_filed" });
  if (err instanceof W2AsFiledError) {
    const { code, state } = err;
    return reply.code(409).send({ error: code, ...(state === undefined ? {} : { state }) });
  }
  if (err instanceof FilingServiceError) {
    const status = err.code === "not_found" ? 404 : err.code === "invalid_input" ? 400 : 409;
    return reply.code(status).send({ error: err.code, message: err.message });
  }
  throw err;
}

/**
 * PAY-223 (D-8): Copy D of furnished version `n` — the frozen figures, never
 * marked, no window gate, nothing recorded. 404 not_found for an unknown,
 * unfrozen or never-furnished version; 409 w2_version_unreadable when the
 * frozen figures fail the integrity check.
 */
async function sendVersionCopyD(
  deps: { db: Db; config: AppConfig },
  employeeId: number,
  year: number,
  n: number,
  reply: FastifyReply,
) {
  try {
    const pdf = await renderW2VersionCopyD(deps, employeeId, year, n);
    return reply
      .header("content-type", "application/pdf")
      .header(
        "content-disposition",
        `inline; filename="w2-${year}-employee-${employeeId}-copy-d-v${n}.pdf"`,
      )
      .send(pdf);
  } catch (err) {
    if (err instanceof VersionNotAvailableError) {
      return reply.code(404).send({ error: "not_found" });
    }
    if (err instanceof VersionUnreadableError) {
      return reply.code(409).send({ error: "w2_version_unreadable" });
    }
    return serviceError(err, reply);
  }
}

export function registerAdminAnnualFormRoutes(app: FastifyInstance, deps: Deps): void {
  const { db, config, guards } = deps;
  const admin = guards.requireRole("admin");
  const notStored = { preHandler: admin, onSend: noStore };

  /** Per-employee W-2 figures for the year (review list — figures, no PII). */
  app.get("/api/admin/annual-forms/w2", notStored, async (req, reply) => {
    const q = yearQuery.safeParse(req.query);
    if (!q.success) return reply.code(400).send({ error: "invalid_year", details: q.error.issues });
    let figures: W2Figures[];
    let yearIssues: W2Issue[];
    let stateChecks: W2StateCheck[];
    try {
      const out = await w2FiguresWithYearIssues(db, q.data.year);
      ({ figures, yearIssues } = out);
      stateChecks = await w2StateChecks(db, q.data.year, out.stateSection);
    } catch (err) {
      return serviceError(err, reply);
    }
    const ids = figures.map((f) => f.employeeId);
    // PAY-208: `consented` = the electronic channel of THIS year.
    const electronic = await electronicW2Channel(db, ids, q.data.year);
    const outdated = await reconsentNeededFor(db, ids, q.data.year);
    const furnishing = await furnishingViews({ db, config }, q.data.year, figures);
    const employer = await employerOnW2s(db, q.data.year);
    const versions = await adminW2Versions({ db, config }, q.data.year, figures, employer);
    const flags = await employerFlags(db, ids, q.data.year, employer);
    // PAY-316: which W-2s don't match the filing, and who is not sent theirs for it.
    const compared = { figures, yearIssues };
    const filedView = await filedYearView({ db, config }, q.data.year, compared);
    // PAY-317: who may need the W-2 as it was filed, and who was given it.
    const { asFiled, givenAsFiled } = await asFiledView({ db, config }, q.data.year, figures);
    // PAY-317: who may be, and who was, given the owner's own copies.
    const own = await ownCopyView({ db, config }, q.data.year, figures);
    const settled = new Set([...givenAsFiled, ...own.ownCopyGiven].map((g) => g.employeeId));
    // PAY-317: who has a W-2 that may differ from the filing, and which copies may still go out.
    const given = await givenW2View(db, q.data.year, figures);
    // PAY-303: whose W-2 online differs from the filed one, and what corrects it.
    const corrections = await filedCorrectionsOf({ db, config }, q.data.year, figures);
    const employerToPost = await employerCorrectionsToPost(
      { db, config },
      q.data.year,
      figures,
      corrections,
    );
    const undelivered = await undeliveredW2Notices(db, q.data.year, config.appTz);
    // PAY-217 step (b): former employees who can still get this W-2 online.
    const former = await formerEmployeeW2Access(
      { db, config },
      q.data.year,
      figures,
      localDate((deps.clock ?? (() => new Date()))(), config.appTz),
    );
    return {
      year: q.data.year,
      available: isW2Available(q.data.year, localDate(new Date(), config.appTz)),
      availableOn: w2AvailableOn(q.data.year),
      // PAY-162 (D3): the official W-2/W-3 form is bundled for the year.
      formAvailable: hasTemplate(q.data.year, "fw2") && hasTemplate(q.data.year, "fw3"),
      w2s: withCopyHolds(q.data.year, figures).map((f) =>
        listRow(
          f,
          electronic.has(f.employeeId),
          outdated.has(f.employeeId),
          furnishing.get(f.employeeId),
          versions.get(f.employeeId),
          flags.get(f.employeeId),
          {
            mismatch: settled.has(f.employeeId)
              ? undefined
              : filedView.mismatches.get(f.employeeId),
            correction: corrections.get(f.employeeId)?.state,
            employerToPost: employerToPost.has(f.employeeId),
          },
        ),
      ),
      notSent: filedView.notSent,
      recomputeSafe: filedView.recomputeSafe,
      yearIssues,
      notified: (await notifiedYears(db)).includes(q.data.year),
      stateChecks,
      stateNumberGiven: stateNumbersGiven(
        q.data.year,
        figures,
        await givenCopiesOf(db, q.data.year, figures),
      ),
      einNotRecorded: await einNotRecorded(db, q.data.year),
      // PAY-208 (2.2d): employees who must agree to the current terms to
      // get this year's W-2 online; the W-2 contact (A6) is on file.
      reconsentNeeded: outdated.size,
      contactReady: (await readW2Contact(db)).ready,
      // PAY-208 ((j)(5)(ii)): consented notices of the year that bounced.
      undeliveredNotices: undelivered.map((u) => ({
        ...u,
        canPrint: given.canPrint(u.employeeId),
      })),
      formerEmployeeAccess: former.map((f) => ({
        ...f,
        canMarkPaper: given.canMarkPaper(f.employeeId),
      })),
      givenDiffers: given.givenDiffers,
      asFiled: asFiled.map((e) =>
        !e.canPrint && given.canPrint(e.employeeId) ? { ...e, ordinary: true } : e,
      ),
      givenAsFiled,
      ...own,
    };
  });

  /**
   * Copy D for one employee (employer records; PII at render time only).
   * Round 3 R5: refused cross-site / same-site before auth; 20/min per client.
   */
  app.get(
    "/api/admin/annual-forms/w2/:employeeId/pdf",
    {
      preHandler: [refuseCrossSite, admin],
      onSend: noStore,
      config: { rateLimit: PDF_RATE_LIMIT },
    },
    async (req, reply) => {
      const employeeId = Number((req.params as { employeeId: string }).employeeId);
      if (!Number.isInteger(employeeId) || employeeId <= 0) {
        return reply.code(400).send({ error: "invalid_id" });
      }
      const q = yearQuery.safeParse(req.query);
      if (!q.success)
        return reply.code(400).send({ error: "invalid_year", details: q.error.issues });
      // PAY-223 (D-8): ?version=n — Copy D of a frozen version.
      const version = parseVersionParam(req.query);
      if (version === "invalid") return reply.code(400).send({ error: "invalid_version" });
      if (version !== null) {
        return sendVersionCopyD({ db, config }, employeeId, q.data.year, version, reply);
      }
      try {
        const input = await w2InputFor({ db, config }, employeeId, q.data.year, {
          requireBundledForm: true,
        });
        const pdf = await renderW2AdminCopyD(input);
        return reply
          .header("content-type", "application/pdf")
          .header(
            "content-disposition",
            `inline; filename="w2-${q.data.year}-employee-${employeeId}-copy-d.pdf"`,
          )
          .send(pdf);
      } catch (err) {
        return serviceError(err, reply);
      }
    },
  );

  /**
   * Print-ready employee packet (Copies B/C/2 + IRS instructions) for one
   * employee — the physical-furnishing route for employees who have not
   * consented to electronic delivery (D4). Consent-independent. PAY-206:
   * records admin_print (the printed copy can reach the employee) before
   * rendering; CORRECTED when the employee may hold other figures.
   */
  app.get(
    "/api/admin/annual-forms/w2/:employeeId/print-packet",
    // PAY-206 review round D10: refused cross-site / same-site; 20/min per client.
    {
      preHandler: [refuseCrossSite, admin],
      onSend: noStore,
      config: { rateLimit: PDF_RATE_LIMIT },
    },
    async (req, reply) => {
      const target = employeeYear(req, reply);
      if (!target) return reply;
      try {
        const pdf = await furnishAndRender({ db, config }, target.employeeId, target.year, {
          method: "admin_print",
          actorId: req.authUser!.id,
        });
        return reply
          .header("content-type", "application/pdf")
          .header(
            "content-disposition",
            `inline; filename="w2-${target.year}-employee-${target.employeeId}-print-packet.pdf"`,
          )
          .send(pdf);
      } catch (err) {
        return serviceError(err, reply);
      }
    },
  );

  /**
   * PAY-206 (R8): the admin gave the employee the current W-2 on paper.
   * Idempotent; audit w2_furnishing.paper_handed. No amounts in the body.
   */
  app.post(
    "/api/admin/annual-forms/w2/:employeeId/furnished-on-paper",
    { preHandler: admin },
    async (req, reply) => {
      const target = employeeYear(req, reply);
      if (!target) return reply;
      try {
        const { corrected } = await markFurnishedOnPaper(
          { db, config },
          target.employeeId,
          target.year,
          req.authUser!.id,
        );
        return { furnished: "paper", corrected };
      } catch (err) {
        return serviceError(err, reply);
      }
    },
  );

  /** PAY-222 part 2: send the year's W-2s with one state's account number left blank. */
  app.post(
    "/api/admin/annual-forms/w2/:year/state-id-releases",
    { preHandler: admin },
    async (req, reply) => {
      const params = yearParam.safeParse(req.params);
      if (!params.success) {
        return reply.code(400).send({ error: "invalid_year", details: safeIssues(params.error) });
      }
      const body = stateIdReleaseBody.safeParse(req.body);
      if (!body.success) {
        return reply.code(400).send({ error: "invalid_body", details: safeIssues(body.error) });
      }
      const { year } = params.data;
      const result = await releaseW2StateId({ db, config }, year, body.data.state, actorOf(req));
      if (!result.ok) return reply.code(409).send({ error: result.error });
      const { released, stillHeld } = result;
      return reply.code(201).send({ released, stillHeld });
    },
  );

  /**
   * On-demand W-3 transmittal PDF for the year (admin-only). PR-3 R7: refused
   * cross-site / same-site before auth; 20/min per client, like the W-2 PDFs.
   */
  app.get(
    "/api/admin/annual-forms/w3/pdf",
    { preHandler: [refuseCrossSite, admin], config: { rateLimit: PDF_RATE_LIMIT } },
    async (req, reply) => {
      const q = yearQuery.safeParse(req.query);
      if (!q.success)
        return reply.code(400).send({ error: "invalid_year", details: q.error.issues });
      try {
        const input = await w3InputFor({ db, config }, q.data.year, { requireBundledForm: true });
        const pdf = await renderW3Pdf(input);
        return reply
          .header("content-type", "application/pdf")
          .header("content-disposition", `inline; filename="w3-${q.data.year}.pdf"`)
          .send(pdf);
      } catch (err) {
        return serviceError(err, reply);
      }
    },
  );
}
