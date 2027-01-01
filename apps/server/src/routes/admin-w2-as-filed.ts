/**
 * PAY-317: the admin prints a filed year's W-2 as it was filed and records that
 * it was given (filings/w2-as-filed.ts). Tax years from 2026.
 *
 * - GET as-filed: what would print, for the owner to compare with the W-2 they
 *   filed. SSN, EIN and state numbers masked only.
 * - POST as-filed/prints: the owner's answers; a print.
 * - GET as-filed/print-packet: the PDF of a print, for its admin, on its day.
 * - POST as-filed/given-on-paper: the day the copies were handed over or mailed.
 * - POST own-copy-given: the day the owner handed over or mailed their own copies
 *   of the W-2 they filed (filings/w2-own-copy-given.ts).
 * - POST own-copy-given/take-back: takes that record back.
 *
 * All of them are refused cross-site and same-site before auth, and no answer is
 * cached. A refusal is a fixed code; an unexpected failure is one fixed body and
 * a log line with the error class.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
  COPIES_AS_FILED,
  CORRECTED_WRITTEN,
  isAsFiledQuestion,
  OWN_COPIES_AS_FILED,
  W2_AS_FILED_TEXT_VERSION,
  W2_CONSENT_GATE_FROM_TAX_YEAR,
  W2_OWN_COPY_TEXT_VERSION,
  W2_PRINT_ENDED_TEXT,
} from "@payroll/shared";
import { z } from "zod";
import type { AppConfig } from "../config.js";
import type { Db } from "../db.js";
import { errorClass } from "../filings/shared.js";
import {
  asFiledDetails,
  confirmAsFiledPrint,
  HandedOnError,
  recordGivenAsFiled,
  renderAsFiledPrint,
  W2PrintEndedError,
  W2PrintNotFoundError,
} from "../filings/w2-as-filed.js";
import {
  OwnCopyNotFoundError,
  recordOwnCopy,
  takeBackOwnCopy,
} from "../filings/w2-own-copy-given.js";
import { noStore, PDF_RATE_LIMIT, refuseCrossSite } from "../plugins/fetch-site.js";
import type { Guards } from "../plugins/guards.js";
import { serviceError } from "./admin-annual-forms.js";
import { actorOf, NOT_FOUND, parseEmployeeId, safeIssues } from "./params.js";

interface Deps {
  db: Db;
  config: AppConfig;
  guards: Guards;
}

const asFiledYearQuery = z.object({
  year: z
    .string()
    .regex(/^\d{4}$/)
    .transform(Number)
    .pipe(z.number().min(W2_CONSENT_GATE_FROM_TAX_YEAR).max(2100)),
});

const id = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const textVersion = z.literal(W2_AS_FILED_TEXT_VERSION);

const noRepeat = (codes: readonly string[]) => new Set(codes).size === codes.length;

const printBody = z.strictObject({
  revision: id,
  confirmed: z.array(z.string().refine(isAsFiledQuestion)).refine(noRepeat),
  textVersion,
});

const givenBody = z.strictObject({
  printId: id,
  handedOn: z.string(),
  confirmed: z.tuple([z.literal(COPIES_AS_FILED)]),
  textVersion,
});

const ownCopyBody = z.strictObject({
  handedOn: z.string(),
  confirmed: z.array(z.enum([OWN_COPIES_AS_FILED, CORRECTED_WRITTEN])).refine(noRepeat),
  textVersion: z.literal(W2_OWN_COPY_TEXT_VERSION),
});

/** A row id is an int4; a larger number would be a database error. */
const takeBackBody = z.strictObject({ id: z.number().int().positive().max(2_147_483_647) });

interface Target {
  employeeId: number;
  year: number;
}

/** :employeeId and ?year=, or a 400. */
function targetOf(req: FastifyRequest, reply: FastifyReply): Target | null {
  const employeeId = parseEmployeeId(req.params);
  if (employeeId === null) {
    reply.code(400).send({ error: "invalid_id" });
    return null;
  }
  const q = asFiledYearQuery.safeParse(req.query);
  if (!q.success) {
    reply.code(400).send({ error: "invalid_year", details: safeIssues(q.error) });
    return null;
  }
  return { employeeId, year: q.data.year };
}

/** The body, or a 400 that never echoes it. */
function bodyOf<T>(schema: z.ZodType<T>, req: FastifyRequest, reply: FastifyReply): T | null {
  const body = schema.safeParse(req.body);
  if (body.success) return body.data;
  reply.code(400).send({ error: "invalid_body", details: safeIssues(body.error) });
  return null;
}

/** `?print=` as an id; null: it is none, so there is no such print. */
function printIdOf(query: unknown): number | null {
  const raw = (query as { print?: unknown }).print;
  return typeof raw === "string" && /^[1-9]\d{0,14}$/.test(raw) ? Number(raw) : null;
}

/** The link opens in a tab, so a browser gets a sentence to read. */
function sendEnded(req: FastifyRequest, reply: FastifyReply) {
  reply.code(410);
  if (req.headers.accept?.includes("text/html")) {
    return reply.type("text/plain; charset=utf-8").send(W2_PRINT_ENDED_TEXT);
  }
  return reply.send({ error: "w2_print_ended" });
}

function refuse(err: unknown, req: FastifyRequest, reply: FastifyReply) {
  if (err instanceof W2PrintEndedError) return sendEnded(req, reply);
  if (err instanceof W2PrintNotFoundError || err instanceof OwnCopyNotFoundError)
    return reply.code(404).send(NOT_FOUND);
  if (err instanceof HandedOnError) return reply.code(400).send({ error: "invalid_date" });
  try {
    return serviceError(err, reply);
  } catch {
    // Fixed text only: a query error carries its parameters.
    req.log.error(`W-2 as filed: request failed (${errorClass(err)})`);
    return reply.code(500).send({ error: "internal_error" });
  }
}

export function registerAdminW2AsFiledRoutes(app: FastifyInstance, deps: Deps): void {
  const { db, config, guards } = deps;
  const w2 = "/api/admin/annual-forms/w2/:employeeId";
  const base = `${w2}/as-filed`;
  const guarded = {
    preHandler: [refuseCrossSite, guards.requireRole("admin")],
    onSend: noStore,
  };
  // The first three decrypt.
  const limited = { ...guarded, config: { rateLimit: PDF_RATE_LIMIT } };

  app.get(base, limited, async (req, reply) => {
    const target = targetOf(req, reply);
    if (!target) return reply;
    try {
      return await asFiledDetails({ db, config }, target.employeeId, target.year);
    } catch (err) {
      return refuse(err, req, reply);
    }
  });

  app.post(`${base}/prints`, limited, async (req, reply) => {
    const target = targetOf(req, reply);
    const body = target && bodyOf(printBody, req, reply);
    if (!body) return reply;
    const { employeeId, year } = target;
    try {
      const print = await confirmAsFiledPrint({ db, config }, employeeId, year, body, actorOf(req));
      return reply.code(201).send(print);
    } catch (err) {
      return refuse(err, req, reply);
    }
  });

  app.get(`${base}/print-packet`, limited, async (req, reply) => {
    const target = targetOf(req, reply);
    if (!target) return reply;
    const { employeeId, year } = target;
    const printId = printIdOf(req.query);
    try {
      const pdf = await renderAsFiledPrint({ db, config }, employeeId, year, printId, actorOf(req));
      return reply
        .header("content-type", "application/pdf")
        .header(
          "content-disposition",
          `inline; filename="w2-${year}-employee-${employeeId}-print-packet.pdf"`,
        )
        .send(pdf);
    } catch (err) {
      return refuse(err, req, reply);
    }
  });

  app.post(`${base}/given-on-paper`, guarded, async (req, reply) => {
    const target = targetOf(req, reply);
    const body = target && bodyOf(givenBody, req, reply);
    if (!body) return reply;
    const { employeeId, year } = target;
    try {
      const { corrected } = await recordGivenAsFiled(
        { db, config },
        employeeId,
        year,
        body,
        actorOf(req),
      );
      return { furnished: "paper", corrected };
    } catch (err) {
      return refuse(err, req, reply);
    }
  });

  app.post(`${w2}/own-copy-given`, limited, async (req, reply) => {
    const target = targetOf(req, reply);
    const body = target && bodyOf(ownCopyBody, req, reply);
    if (!body) return reply;
    const { employeeId, year } = target;
    try {
      return await recordOwnCopy({ db, config }, employeeId, year, body, actorOf(req));
    } catch (err) {
      return refuse(err, req, reply);
    }
  });

  app.post(`${w2}/own-copy-given/take-back`, limited, async (req, reply) => {
    const target = targetOf(req, reply);
    const body = target && bodyOf(takeBackBody, req, reply);
    if (!body) return reply;
    const { employeeId, year } = target;
    try {
      await takeBackOwnCopy({ db, config }, employeeId, year, body.id, actorOf(req));
      return { takenBack: true };
    } catch (err) {
      return refuse(err, req, reply);
    }
  });
}
