/**
 * Spec 24 (PAY-116) §7 "State IDs" — the employer's state tax account
 * numbers (W-2 box 15). Admin only; write-only values.
 *
 * - GET    /api/admin/company/state-ids — entered rows (masked), the IL/NY
 *   EIN defaults (masked), the states that still need a number, and
 *   (Spec 24 (PAY-116) PR-4) `furnished`: per state and unfiled tax year,
 *   how many employees already got a W-2 with that state on it (counts only).
 *   PAY-222 part 2: `needed` lists a state whose number the owner left blank
 *   as "released", with `filed` and `releasedNoRecord` (employees with such a
 *   W-2 and none on record, a count; null = unknown); `furnishedBlank` (the furnished W-2s
 *   without the number; also kept for a released state once the year is
 *   filed); `unreadable` (saved rows that do not decrypt); `hasEin`.
 * - PUT    /api/admin/company/state-ids/:stateCode — body
 *   `{ stateId, fromTaxYear? = 2026 }`; upsert, 200 with the masked row and
 *   `unchanged` (PR-4: the identical value writes nothing).
 * - DELETE /api/admin/company/state-ids/:stateCode/:fromTaxYear — 204; no
 *   such row → 404 NOT_FOUND and no audit row.
 *
 * Params and body are parsed before any query (M1); a failure is 400 with
 * `safeIssues` only, never the submitted value. PUT and DELETE are refused
 * with 409 state_id_year_filed when they would change the ID of a filed
 * W-2/W-3 year (company/state-ids.ts). Plaintext never leaves the server.
 */

import type { FastifyInstance } from "fastify";
import { and, asc, eq, gte, sql } from "drizzle-orm";
import { company, companyStateIds, payrollRuns } from "@payroll/db";
import {
  normalizeStateId,
  STATE_ID_MIN_YEAR,
  stateIdDeleteParams,
  stateIdPutBody,
  stateIdPutParams,
} from "@payroll/shared";
import type { AppConfig } from "../config.js";
import type { Db } from "../db.js";
import type { Guards } from "../plugins/guards.js";
import {
  decrypts,
  deleteStateId,
  einDefaults,
  maskEinDefault,
  maskStateId,
  neededStates,
  writeStateId,
} from "../company/state-ids.js";
import { storedEin } from "../company/w2-ein.js";
import { w2StateLinesForYear } from "../filings/annual.js";
import { filedW2Years, furnishedStateCounts } from "../filings/w2-furnish.js";
import { releasedWithoutRecord } from "../filings/w2-state-release.js";
import { actorOf, NOT_FOUND, safeIssues } from "./params.js";

interface Deps {
  db: Db;
  config: AppConfig;
  guards: Guards;
}

export function registerAdminStateIdRoutes(app: FastifyInstance, deps: Deps): void {
  const { db, config, guards } = deps;
  const admin = guards.requireRole("admin");
  const key = config.encryptionKey;

  async function theCompany() {
    const rows = await db.select({ id: company.id, ein: company.ein }).from(company).limit(1);
    return rows[0] ?? null;
  }

  /** releasedWithoutRecord, or null = unknown (logged) when the year's W-2s can't be computed. */
  async function noRecordCounts(year: number): Promise<Map<string, number> | null> {
    try {
      return await releasedWithoutRecord(db, year);
    } catch {
      app.log.warn("[state-ids] needed: one year's released W-2s could not be counted");
      return null;
    }
  }

  /**
   * States on a 2026+ W-2 line without a box 15 ID, from the planner (the
   * same lines the W-2 prints; brief A3). A year whose lines cannot be
   * planned is skipped with a fixed-message log; the GET never fails on it.
   */
  async function neededFromPlanner() {
    const years = await db
      .selectDistinct({ year: sql<number>`extract(year from ${payrollRuns.payDate})::int` })
      .from(payrollRuns)
      .where(
        and(
          eq(payrollRuns.status, "issued"),
          gte(payrollRuns.payDate, `${STATE_ID_MIN_YEAR}-01-01`),
        ),
      );
    const filed = await filedW2Years(db);
    const yearLines: Parameters<typeof neededStates>[0][number][] = [];
    for (const { year } of years) {
      const taxYear = Number(year);
      try {
        for (const lines of await w2StateLinesForYear(db, taxYear)) {
          yearLines.push({ taxYear, filed: filed.has(taxYear), lines });
        }
      } catch {
        app.log.warn("[state-ids] needed: one year's W-2 state lines could not be planned");
      }
    }
    const needed = neededStates(yearLines);
    const counts = new Map<number, Map<string, number> | null>();
    for (const n of needed) {
      if (n.reason === "released" && !counts.has(n.taxYear)) {
        counts.set(n.taxYear, await noRecordCounts(n.taxYear));
      }
    }
    return needed.map((n) => {
      if (n.reason !== "released") return n;
      const count = counts.get(n.taxYear);
      return { ...n, releasedNoRecord: count ? (count.get(n.stateCode) ?? 0) : null };
    });
  }

  app.get("/api/admin/company/state-ids", { preHandler: admin }, async (_req, reply) => {
    const owner = await theCompany();
    if (!owner) return reply.code(404).send({ error: "no_company" });

    const rows = await db
      .select()
      .from(companyStateIds)
      .where(eq(companyStateIds.companyId, owner.id))
      .orderBy(asc(companyStateIds.stateCode), asc(companyStateIds.fromTaxYear));
    const yearsByState = new Map<string, number[]>();
    for (const r of rows) {
      yearsByState.set(r.stateCode, [...(yearsByState.get(r.stateCode) ?? []), r.fromTaxYear]);
    }
    const ein = storedEin(owner.ein);

    const stateIds = rows.map((r) => ({
      stateCode: r.stateCode,
      fromTaxYear: r.fromTaxYear,
      idMasked: maskStateId(r.stateId, key),
      source: "entered" as const,
    }));

    // Listed while some year from 2026 on still uses the EIN (no row from 2026).
    const defaults =
      ein === null
        ? []
        : einDefaults(STATE_ID_MIN_YEAR, yearsByState, true).map((stateCode) => ({
            stateCode,
            idMasked: maskEinDefault(ein, key),
            source: "ein_default" as const,
          }));

    const needed = await neededFromPlanner();

    const { furnished, furnishedBlank } = await furnishedStateCounts(db);

    const unreadable = rows
      .filter((r) => !decrypts(r.stateId, key))
      .map((r) => ({ stateCode: r.stateCode, fromTaxYear: r.fromTaxYear }));

    return {
      stateIds,
      defaults,
      needed,
      furnished,
      furnishedBlank,
      unreadable,
      hasEin: ein !== null,
    };
  });

  app.put("/api/admin/company/state-ids/:stateCode", { preHandler: admin }, async (req, reply) => {
    const params = stateIdPutParams.safeParse(req.params);
    if (!params.success) {
      return reply.code(400).send({ error: "invalid_params", details: safeIssues(params.error) });
    }
    const body = stateIdPutBody.safeParse(req.body);
    if (!body.success) {
      return reply.code(400).send({ error: "invalid_body", details: safeIssues(body.error) });
    }
    const { stateCode } = params.data;
    const normalized = normalizeStateId(stateCode, body.data.stateId);
    if (!normalized.ok) {
      return reply.code(400).send({
        error: "invalid_body",
        details: [{ path: ["stateId"], code: "custom", message: normalized.message }],
      });
    }

    const owner = await theCompany();
    if (!owner) return reply.code(404).send({ error: "no_company" });
    const target = { companyId: owner.id, stateCode, fromTaxYear: body.data.fromTaxYear };
    const result = await writeStateId(db, key, target, normalized.value, actorOf(req));
    if (result.status === 409) {
      return reply.code(409).send({ error: result.error, firstOpenYear: result.firstOpenYear });
    }
    return {
      stateId: {
        stateCode,
        fromTaxYear: target.fromTaxYear,
        idMasked: result.idMasked,
        source: "entered" as const,
      },
      unchanged: result.unchanged,
    };
  });

  app.delete(
    "/api/admin/company/state-ids/:stateCode/:fromTaxYear",
    { preHandler: admin },
    async (req, reply) => {
      const params = stateIdDeleteParams.safeParse(req.params);
      if (!params.success) {
        return reply.code(400).send({ error: "invalid_params", details: safeIssues(params.error) });
      }
      const owner = await theCompany();
      if (!owner) return reply.code(404).send({ error: "no_company" });
      const result = await deleteStateId(
        db,
        key,
        { companyId: owner.id, ...params.data },
        actorOf(req),
      );
      if (result.status === 409) {
        return reply.code(409).send({ error: result.error, firstOpenYear: result.firstOpenYear });
      }
      if (result.status === 404) return reply.code(404).send(NOT_FOUND);
      return reply.code(204).send();
    },
  );
}
