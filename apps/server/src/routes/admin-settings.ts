/**
 * Admin settings routes (frontend spec /admin/config + /admin/settings):
 * company profile (EIN masked on read), the W-2 contact (PAY-208, 26 CFR
 * 31.6051-1(j)(3)(v)(A)) and the audit-log viewers (auth_events +
 * audit_events, paginated, newest first).
 */

import type { FastifyInstance } from "fastify";
import { desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { auditEvents, authEvents, company } from "@payroll/db";
import type { Db } from "../db.js";
import type { AppConfig } from "../config.js";
import type { Guards } from "../plugins/guards.js";
import { refuseCrossSite } from "../plugins/fetch-site.js";
import { EMPLOYER_CHANGE_REASONS } from "../company/employer-change.js";
import {
  addressLeftOut,
  companyView,
  EIN_CHANGE_REASONS,
  saveCompanyProfile,
} from "../company/profile.js";
import { EIN_FORMAT } from "../crypto/sealed-value.js";
import { saveW2Contact, w2ContactForAdmin } from "../filings/w2-consent.js";

interface Deps {
  db: Db;
  config: AppConfig;
  guards: Guards;
}

const pagination = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

/** IRS EIN format: XX-XXXXXXX (dash optional on input, normalized before storage). */
const einSchema = z.string().regex(EIN_FORMAT, "ein must match XX-XXXXXXX");

const companyAddressSchema = z.object({
  line1: z.string().min(1).max(200),
  line2: z.string().max(200).optional(),
  city: z.string().min(1).max(100),
  state: z.string().min(1).max(100),
  zip: z.string().min(1).max(20),
  country: z.string().min(2).max(2),
});

/**
 * PAY-208: the W-2 contact. Name or department 1-200; phone 7-30 of digits,
 * spaces and + ( ) - .; email up to 254; mailing address optional (null =
 * use the company address).
 */
const w2ContactSchema = z.object({
  name: z.string().trim().min(1).max(200),
  phone: z
    .string()
    .trim()
    .min(7)
    .max(30)
    .regex(/^[0-9+().\-\s]+$/),
  email: z.string().trim().max(254).pipe(z.email()),
  mailingAddress: companyAddressSchema.nullable().optional(),
});

/** PAY-299: why the EIN changes. A real new EIN is never sent: the page does not save it. */
const einChangeReason = z.enum(EIN_CHANGE_REASONS);

/** PAY-304: whether the old name or address was wrong on the W-2s given out. "Not sure" is never sent. */
const employerReason = z.enum(EMPLOYER_CHANGE_REASONS).optional();
const EMPLOYER_CHANGE_KEYS = ["revision", "name", "address"];
/** Strict, by hand: zod's strictObject repeats an unknown key in the 400. */
const employerChange = z
  .looseObject({
    revision: z.number().int().min(0),
    name: employerReason,
    address: employerReason,
  })
  .refine((v) => Object.keys(v).every((k) => EMPLOYER_CHANGE_KEYS.includes(k)), "unknown key");

export function registerAdminSettingsRoutes(app: FastifyInstance, deps: Deps): void {
  const { db, config, guards } = deps;
  const admin = guards.requireRole("admin");

  app.get("/api/admin/company", { preHandler: admin }, async (_req, reply) => {
    const rows = await db.select().from(company).limit(1);
    const row = rows[0];
    if (!row) return reply.code(404).send({ error: "no_company" });
    return { company: await companyView(db, row, config.encryptionKey) };
  });

  // R3-6: it can send mail to every consenter (F1) — refused cross-site.
  app.put("/api/admin/company", { preHandler: [refuseCrossSite, admin] }, async (req, reply) => {
    const body = z
      .object({
        legalName: z.string().trim().min(1).max(200),
        address: companyAddressSchema.optional(),
        // Spec 11 (D19): admin-editable EIN — encrypted at rest, write-only.
        ein: einSchema.optional(),
        einChangeReason: einChangeReason.optional(),
        employerChange: employerChange.optional(),
      })
      .safeParse(req.body);
    if (!body.success) {
      const { issues } = body.error;
      const refused = await addressLeftOut(db, req.body, issues);
      if (refused) return reply.code(409).send(refused);
      return reply.code(400).send({ error: "invalid_body", details: issues });
    }

    // F1 ((j)(3)(vii)): the update, its audit row and any W-2 contact change
    // mail (the contact uses the company address) commit together. R3-3: the
    // row is read inside the transaction FOR UPDATE, so two saves of the same
    // new address compare against each other's result (one mail).
    const result = await saveCompanyProfile(db, config, body.data, req.authUser!.id);
    if (result === null) return reply.code(404).send({ error: "no_company" });
    if ("refused" in result) return reply.code(409).send(result.refused);
    return result;
  });

  /** PAY-208: the W-2 contact as entered + whether online W-2s can open. */
  app.get("/api/admin/company/w2-contact", { preHandler: admin }, async () => {
    return { w2Contact: await w2ContactForAdmin(db) };
  });

  /**
   * PAY-208: save the W-2 contact. Audited; a real change mails the new
   * details to every active consenter ((j)(3)(vii)). Refused cross-site.
   */
  app.put(
    "/api/admin/company/w2-contact",
    { preHandler: [refuseCrossSite, admin] },
    async (req, reply) => {
      const body = w2ContactSchema.safeParse(req.body);
      if (!body.success) {
        return reply
          .code(400)
          .send({ error: "invalid_body", fields: body.error.issues.map((i) => i.path.join(".")) });
      }
      const { name, phone, email, mailingAddress } = body.data;
      const out = await saveW2Contact({ db, config }, req.authUser!.id, {
        name,
        phone,
        email,
        mailingAddress: mailingAddress ?? null,
      });
      return { w2Contact: await w2ContactForAdmin(db), changed: out.changed };
    },
  );

  app.get("/api/admin/audit/auth-events", { preHandler: admin }, async (req) => {
    const q = pagination.parse(req.query);
    const [countRow] = await db.select({ total: sql<number>`count(*)::int` }).from(authEvents);
    const events = await db
      .select()
      .from(authEvents)
      .orderBy(desc(authEvents.id))
      .limit(q.limit)
      .offset(q.offset);
    // bigserial ids arrive as BigInt — JSON needs plain numbers.
    return {
      events: events.map((e) => ({ ...e, id: Number(e.id) })),
      total: countRow?.total ?? 0,
      limit: q.limit,
      offset: q.offset,
    };
  });

  app.get("/api/admin/audit/audit-events", { preHandler: admin }, async (req) => {
    const q = pagination.parse(req.query);
    const [countRow] = await db.select({ total: sql<number>`count(*)::int` }).from(auditEvents);
    const events = await db
      .select()
      .from(auditEvents)
      .orderBy(desc(auditEvents.id))
      .limit(q.limit)
      .offset(q.offset);
    return {
      events: events.map((e) => ({ ...e, id: Number(e.id) })),
      total: countRow?.total ?? 0,
      limit: q.limit,
      offset: q.offset,
    };
  });
}
