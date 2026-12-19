/**
 * PAY-236 — table w2_filed_figures and migration 0032 on a v1.34.0 database
 * (acceptance A9), and the export guard. payroll-calc-auditor, fail-first
 * against 96caaf0; the implementer may not edit this file. Synthetic only.
 */

import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "@payroll/db";
import { ROOT } from "./annual-w2-corrected-harness.js";
import { insertRunWithEntries, need, rehash } from "./pay-223-harness.js";
import { expFigures, expWorksheet, filedModule, paid, sha } from "./pay-236-harness.js";
import { monthly } from "./w2-state-oracle.js";

const DRIZZLE = resolve(ROOT, "packages/db/drizzle");
const TAG = "0032_w2_filed_figures";
const APPEND_ONLY = "w2_filed_figures is append-only";
const FIG = {
  box1Cents: 1,
  box2Cents: 0,
  box3Cents: 1,
  box4Cents: 0,
  box5Cents: 1,
  box6Cents: 0,
  formCount: 1,
  stateLines: [],
  localLines: [],
};

const tags = (): string[] =>
  (
    JSON.parse(readFileSync(resolve(DRIZZLE, "meta/_journal.json"), "utf8")) as {
      entries: { tag: string }[];
    }
  ).entries.map((e) => e.tag);

async function migrate(pg: PGlite, filter: (tag: string) => boolean): Promise<void> {
  for (const tag of tags().filter(filter)) {
    const text = readFileSync(resolve(DRIZZLE, `${tag}.sql`), "utf8");
    for (const part of text.split("--> statement-breakpoint")) {
      if (!part.trim()) continue;
      try {
        await pg.exec(part);
      } catch (err) {
        if (!tag.startsWith("0001")) throw err; // btree_gist, as helpers.ts
      }
    }
  }
}

async function outcome(pg: PGlite, sql: string, params: unknown[] = []): Promise<string> {
  try {
    await pg.query(sql, params);
    return "ok";
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

async function seedBase(pg: PGlite): Promise<void> {
  await pg.query(
    "INSERT INTO company (legal_name, ein) VALUES ('Example Corp', 'enc:v1:synthetic')",
  );
  await pg.query(
    `INSERT INTO employees (company_id, legal_name, hire_date)
     VALUES (1, 'Upgrade Synthetic', '2024-01-01'), (1, 'Second Synthetic', '2024-01-01')`,
  );
}

describe("w2_filed_figures: columns, key, checks, append-only", () => {
  let pg: PGlite;
  beforeAll(async () => {
    pg = new PGlite("memory://");
    await migrate(pg, () => true);
    await seedBase(pg);
    await pg.query(
      `INSERT INTO tax_filings (form_type, year, quarter, due_date, status)
       VALUES ('w2_w3', 2026, 0, '2027-02-01', 'filed'), ('w2_w3', 2025, 0, '2026-02-02', 'filed')`,
    );
  }, 180_000);
  afterAll(async () => pg.close());
  beforeEach(async () => {
    await pg.exec("TRUNCATE w2_filed_figures").catch(() => undefined);
  });

  const ins = (o: Record<string, unknown> = {}) => {
    const r: Record<string, unknown> = {
      filing_id: 1,
      revision: 1,
      employee_id: 1,
      tax_year: 2026,
      hash_version: 2,
      boxes_hash: "a".repeat(64),
      figures: JSON.stringify(FIG),
      box15_ciphertexts: null,
      worksheet_hash: "b".repeat(64),
      source: "filed",
      ...o,
    };
    const keys = Object.keys(r);
    return outcome(
      pg,
      `INSERT INTO w2_filed_figures (${keys.join(", ")}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(", ")})`,
      Object.values(r),
    );
  };

  it("columns: exactly the S1 set, types and nullability", async () => {
    const cols = await pg.query<{ c: string; t: string; n: string }>(
      `SELECT column_name AS c, data_type AS t, is_nullable AS n FROM information_schema.columns
        WHERE table_name = 'w2_filed_figures' ORDER BY column_name`,
    );
    expect(cols.rows.map((r) => [r.c, r.t, r.n])).toEqual([
      ["box15_ciphertexts", "jsonb", "YES"],
      ["boxes_hash", "text", "NO"],
      ["created_at", "timestamp with time zone", "NO"],
      ["ein_ciphertext", "text", "YES"],
      ["ein_status", "text", "NO"],
      ["employee_id", "integer", "NO"],
      ["figures", "jsonb", "NO"],
      ["filing_id", "integer", "NO"],
      ["hash_version", "smallint", "NO"],
      ["id", "integer", "NO"],
      ["legal_name", "text", "YES"],
      ["revision", "integer", "NO"],
      ["source", "text", "NO"],
      ["ssn_ciphertext", "text", "YES"],
      ["ssn_status", "text", "NO"],
      ["tax_year", "integer", "NO"],
      ["worksheet_hash", "text", "NO"],
    ]);
  });

  it("UPDATE and DELETE raise the append-only message; the row is unchanged", async () => {
    expect(await ins()).toBe("ok");
    expect(await outcome(pg, "UPDATE w2_filed_figures SET source = 'corrected'")).toContain(
      APPEND_ONLY,
    );
    expect(await outcome(pg, "DELETE FROM w2_filed_figures")).toContain(APPEND_ONLY);
    const rows = await pg.query("SELECT source, figures FROM w2_filed_figures");
    expect(rows.rows).toEqual([{ source: "filed", figures: FIG }]);
  });

  it("unique (filing, revision, employee) only: the same hash is accepted in another revision, employee or filing", async () => {
    expect({
      first: await ins(),
      duplicate: /unique|duplicate/i.test(await ins({ boxes_hash: "c".repeat(64) })),
      revision2: await ins({ revision: 2 }),
      employee2: await ins({ employee_id: 2 }),
      filing2: await ins({ filing_id: 2, tax_year: 2025, hash_version: 1 }),
    }).toEqual({
      first: "ok",
      duplicate: true,
      revision2: "ok",
      employee2: "ok",
      filing2: "ok",
    });
  });

  it.each([
    ["revision 0", { revision: 0 }],
    ["tax year 2019", { tax_year: 2019 }],
    ["tax year 2101", { tax_year: 2101 }],
    ["hash version 3", { hash_version: 3 }],
    ["uppercase figures hash", { boxes_hash: "A".repeat(64) }],
    ["short figures hash", { boxes_hash: "a".repeat(63) }],
    ["uppercase worksheet hash", { worksheet_hash: "B".repeat(64) }],
    ["short worksheet hash", { worksheet_hash: "b".repeat(63) }],
    ["no worksheet hash", { worksheet_hash: null }],
    ["figures as an array", { figures: "[]" }],
    ["box 15 as an array", { box15_ciphertexts: '["enc:v1:x"]' }],
    [
      "box 15 on version 1",
      { hash_version: 1, tax_year: 2025, box15_ciphertexts: '{"CA":"enc:v1:x"}' },
    ],
    ["source 'furnishing'", { source: "furnishing" }],
    ["unknown employee", { employee_id: 987_654 }],
    ["unknown filing", { filing_id: 987_654 }],
  ])("refused: %s", async (_name, bad) => {
    // The valid row is accepted, so the refusal is the constraint's.
    expect(await ins()).toBe("ok");
    expect(await ins({ revision: 2, ...bad })).toMatch(/violates|null value/i);
  });

  it("accepted: each source, and box 15 as an object on version 2", async () => {
    expect([
      await ins({ box15_ciphertexts: '{"CA":"enc:v1:x"}' }),
      await ins({ revision: 2, source: "corrected" }),
      await ins({ revision: 3, source: "reconstructed" }),
    ]).toEqual(["ok", "ok", "ok"]);
  });

  it("@payroll/db exports w2FiledFigures", () => {
    expect(typeof (schema as Record<string, unknown>).w2FiledFigures).toBe("object");
  });
});

describe("migration 0032", () => {
  it("is one file, journaled once, directly after 0031", () => {
    const all = tags();
    expect({
      at: all.indexOf(TAG),
      prev: all[all.indexOf(TAG) - 1],
      n: all.filter((t) => t.startsWith("0032")).length,
      files: readdirSync(DRIZZLE).filter((f) => f.startsWith("0032")),
    }).toEqual({ at: 32, prev: "0031_passkey_prompt_state", n: 1, files: [`${TAG}.sql`] });
  });

  it("is additive: touches only the new table, its indexes, keys and trigger", () => {
    const sql = readFileSync(resolve(DRIZZLE, `${TAG}.sql`), "utf8");
    const allowed = [
      /^create table "w2_filed_figures"/i,
      /^create (unique )?index "\w+" on "w2_filed_figures"/i,
      /^alter table "w2_filed_figures" add constraint/i,
      /^create (or replace )?function w2_filed_figures_\w+\(\)/i,
      /^create trigger "?\w+"?\s+before update or delete on "?w2_filed_figures"?/i,
    ];
    const other = sql
      .split("--> statement-breakpoint")
      .map((s) => s.replace(/--[^\n]*\n?/g, "").trim())
      .filter((s) => s !== "" && !allowed.some((re) => re.test(s)));
    expect(other).toEqual([]);
  });

  it("the Drizzle snapshot chains to 0031, matches the columns and the key, and drops nothing", () => {
    const read = (n: string) =>
      JSON.parse(readFileSync(resolve(DRIZZLE, `meta/${n}_snapshot.json`), "utf8"));
    const prev = read("0031");
    const snap = read("0032");
    const t = snap.tables["public.w2_filed_figures"];
    const keys = [
      ...Object.values(t.uniqueConstraints as Record<string, { columns: string[] }>).map(
        (u) => u.columns,
      ),
      ...Object.values(
        t.indexes as Record<string, { isUnique: boolean; columns: { expression: string }[] }>,
      )
        .filter((i) => i.isUnique)
        .map((i) => i.columns.map((c) => c.expression)),
    ];
    expect({
      chained: snap.prevId === prev.id,
      columns: Object.keys(t.columns).length,
      keys,
      kept: Object.keys(prev.tables).every((k) => k in snap.tables),
    }).toEqual({
      chained: true,
      columns: 12,
      keys: [["filing_id", "revision", "employee_id"]],
      kept: true,
    });
  });

  it("A9: applies on a v1.34.0 database with a filed 2025 W-2/W-3: every old row identical, the table empty; the backfill then reconstructs the filed W-2", async () => {
    const pg = new PGlite("memory://");
    try {
      await migrate(pg, (t) => t.slice(0, 4) <= "0031");
      await seedBase(pg);
      const db = drizzle(pg, { schema });
      const runs = paid([
        monthly("2025-05", null, undefined, { grossCents: 321_045, fitCents: 28_801 }),
        monthly("2025-06", null, undefined, { grossCents: 123_435, fitCents: 6_410 }),
      ]);
      for (const r of runs) {
        await insertRunWithEntries({ t: { db } } as never, 1, r, r.entries);
      }
      const ws = expWorksheet([{ runs }], 2025);
      await pg.query(
        `INSERT INTO tax_filings (form_type, year, quarter, due_date, status, worksheet, worksheet_hash, filed_on)
         VALUES ('w2_w3', 2025, 0, '2026-02-02', 'filed', $1::jsonb, $2, '2026-01-20')`,
        [JSON.stringify(ws), sha(ws)],
      );
      const dump = async () => {
        const out: unknown[] = [];
        for (const t of ["tax_filings", "payroll_runs", "payroll_entries", "employees"]) {
          out.push((await pg.query(`SELECT * FROM ${t} ORDER BY id`)).rows);
        }
        return JSON.stringify(out);
      };
      const before = await dump();
      await migrate(pg, (t) => t.slice(0, 4) > "0031");
      expect(await dump()).toBe(before);
      expect((await pg.query("SELECT * FROM w2_filed_figures")).rows).toEqual([]);

      const { loadConfig } = await import("../src/config.js");
      const run = need(await filedModule(), "backfillFiledW2Figures");
      expect(await run({ db, config: loadConfig({ nodeEnv: "test" }) })).toEqual({
        frozen: 1,
        unreconstructable: 0,
        failed: 0,
      });
      const figures = expFigures(runs, 2025);
      const rows = await pg.query(
        "SELECT filing_id, revision, employee_id, boxes_hash, figures, worksheet_hash, source FROM w2_filed_figures",
      );
      expect(rows.rows).toEqual([
        {
          filing_id: 1,
          revision: 1,
          employee_id: 1,
          boxes_hash: rehash(1, 2025, 1, figures),
          figures,
          worksheet_hash: sha(ws),
          source: "reconstructed",
        },
      ]);
      expect(await outcome(pg, "DELETE FROM w2_filed_figures")).toContain(APPEND_ONLY);
      expect(await dump()).toBe(before);
    } finally {
      await pg.close();
    }
  }, 180_000);
});

describe("export guard (passes before the change)", () => {
  it("the export route and its document never name the table", () => {
    const text = ["apps/server/src/routes/export.ts", "docs/export-api.md"]
      .map((p) => readFileSync(resolve(ROOT, p), "utf8"))
      .join("\n");
    expect(/w2FiledFigures|w2_filed_figures/.test(text)).toBe(false);
  });
});
