/**
 * PAY-299 PR 1 — migration 0035 and table w2_eins ("Data model").
 * payroll-calc-auditor, fail-first on 5fa4e21; the implementer may not edit
 * this file. Synthetic data only.
 *
 * Not tested, reported: "only the lowest id can be missing or unknown" is a
 * rule of the writer; the spec lists no database check for it.
 */

import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ROOT } from "./pay-222-harness.js";
import { seal } from "./pay-291-harness.js";

const TABLE = "w2_eins";
const DRIZZLE = resolve(ROOT, "packages/db/drizzle");

const tags = (): string[] =>
  (
    JSON.parse(readFileSync(resolve(DRIZZLE, "meta/_journal.json"), "utf8")) as {
      entries: { tag: string }[];
    }
  ).entries.map((e) => e.tag);

/** The 0035 tag; fails the test (not the collection) while it does not exist. */
function tag0035(): string {
  const tag = tags().find((t) => t.startsWith("0035"));
  if (tag === undefined) throw new Error("migration 0035 is not in the journal");
  return tag;
}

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

/** The shortest ciphertext a stored EIN can have (nine digits): 50 characters. */
const CT = seal("000000001", "synthetic key");

describe(`${TABLE}: columns, checks, append-only`, () => {
  let pg: PGlite;
  beforeAll(async () => {
    pg = new PGlite("memory://");
    await migrate(pg, () => true);
  }, 180_000);
  afterAll(async () => pg.close());

  const ins = (status: string | null, ct: string | null) =>
    outcome(pg, `INSERT INTO ${TABLE} (status, ein_ciphertext) VALUES ($1, $2)`, [status, ct]);

  it("columns: exactly id, status, ein_ciphertext (nullable), created_at", async () => {
    const cols = await pg.query<{ c: string; t: string; n: string }>(
      `SELECT column_name AS c, data_type AS t, is_nullable AS n FROM information_schema.columns
        WHERE table_name = '${TABLE}' ORDER BY column_name`,
    );
    expect(cols.rows.map((r) => [r.c, r.t, r.n])).toEqual([
      ["created_at", "timestamp with time zone", "NO"],
      ["ein_ciphertext", "text", "YES"],
      ["id", "integer", "NO"],
      ["status", "text", "NO"],
    ]);
  });

  it("accepted: recorded with a ciphertext, missing and unknown without; ids and dates by default", async () => {
    expect(CT.length).toBe("enc:v1:".length + 50);
    expect([
      await ins("missing", null),
      await ins("unknown", null),
      await ins("recorded", CT),
    ]).toEqual(["ok", "ok", "ok"]);
    const { rows } = await pg.query<{ id: number; at: Date | null }>(
      `SELECT id, created_at AS at FROM ${TABLE} ORDER BY id`,
    );
    expect(rows.map((r) => [r.id, r.at instanceof Date])).toEqual([
      [1, true],
      [2, true],
      [3, true],
    ]);
  });

  it.each([
    ["recorded without a ciphertext", "recorded", null],
    ["missing with a ciphertext", "missing", CT],
    ["unknown with a ciphertext", "unknown", CT],
    ["another status", "other", null],
    ["another status with a ciphertext", "other", CT],
    ["no status", null, null],
    ["no status with a ciphertext", null, CT],
    ["an EIN in plain text", "recorded", "00-0000001"],
    ["the prefix alone", "recorded", "enc:v1:"],
    ["49 characters", "recorded", CT.slice(0, -1)],
    ["a character outside base64url", "recorded", `${CT}=`],
    ["text before the prefix", "recorded", `x${CT}`],
    ["an empty text", "recorded", ""],
  ])("refused: %s", async (_name, status, ct) => {
    // The valid row is accepted, so the refusal is the constraint's.
    expect(await ins("recorded", CT)).toBe("ok");
    expect(await ins(status, ct)).toMatch(/violates (check|not-null) constraint/i);
  });

  it("UPDATE and DELETE are refused by the append-only trigger; the rows are unchanged", async () => {
    expect(await ins("recorded", CT)).toBe("ok");
    const read = async () => (await pg.query(`SELECT * FROM ${TABLE} ORDER BY id`)).rows;
    const before = await read();
    expect(await outcome(pg, `UPDATE ${TABLE} SET created_at = now()`)).toMatch(/append-only/);
    expect(await outcome(pg, `DELETE FROM ${TABLE}`)).toMatch(/append-only/);
    expect(await read()).toEqual(before);
  });
});

describe("migration 0035", () => {
  it("is one file, journaled once, directly after 0034", () => {
    const tag = tag0035();
    const all = tags();
    expect({
      at: all.indexOf(tag),
      prev: all[all.indexOf(tag) - 1],
      n: all.filter((t) => t.startsWith("0035")).length,
      files: readdirSync(DRIZZLE).filter((f) => f.startsWith("0035")),
    }).toEqual({ at: 35, prev: "0034_w2_state_id_releases", n: 1, files: [`${tag}.sql`] });
  });

  it("is additive: touches only the new table, its checks and trigger", () => {
    const sql = readFileSync(resolve(DRIZZLE, `${tag0035()}.sql`), "utf8");
    const allowed = [
      /^create table "w2_eins"/i,
      /^alter table "w2_eins" add constraint/i,
      /^create (or replace )?function "?w2_eins_\w+"?\(\)/i,
      /^create trigger "?\w+"?\s+before update or delete on "?w2_eins"?/i,
    ];
    const other = sql
      .split("--> statement-breakpoint")
      .map((s) => s.replace(/--[^\n]*\n?/g, "").trim())
      .filter((s) => s !== "" && !allowed.some((re) => re.test(s)));
    expect(other).toEqual([]);
  });

  it("the Drizzle snapshot chains to 0034 and drops nothing", () => {
    tag0035();
    const snapshot = (n: string) =>
      JSON.parse(readFileSync(resolve(DRIZZLE, `meta/${n}_snapshot.json`), "utf8"));
    const prev = snapshot("0034");
    const snap = snapshot("0035");
    expect({
      chained: snap.prevId === prev.id,
      columns: Object.keys(snap.tables[`public.${TABLE}`]?.columns ?? {}).length,
      kept: Object.keys(prev.tables).every((k) => k in snap.tables),
    }).toEqual({ chained: true, columns: 4, kept: true });
  });

  it("(b) applies on a v1.37.0 database with a filed 2025 W-2/W-3 and copies given: every old row identical, no backfill", async () => {
    tag0035();
    const pg = new PGlite("memory://");
    try {
      await migrate(pg, (t) => t.slice(0, 4) <= "0034");
      const hash = "a".repeat(64);
      await pg.exec(`
        INSERT INTO company (legal_name, ein) VALUES ('Example Corp', '${CT}');
        INSERT INTO employees (company_id, legal_name, hire_date)
          VALUES (1, 'Upgrade Synthetic', '2024-01-01');
        INSERT INTO tax_filings (form_type, year, quarter, due_date, status, filed_on)
          VALUES ('w2_w3', 2025, 0, '2026-02-02', 'filed', '2026-01-20');
        INSERT INTO w2_furnishings (employee_id, tax_year, boxes_hash, hash_version, corrected, method)
          VALUES (1, 2025, '${hash}', 1, false, 'paper_handed');
        INSERT INTO w2_furnished_figures (employee_id, tax_year, boxes_hash, hash_version, figures, source)
          VALUES (1, 2025, '${hash}', 1, '{"box1Cents": 1}', 'furnishing');
        INSERT INTO w2_filed_figures (filing_id, revision, employee_id, tax_year, hash_version,
            boxes_hash, figures, worksheet_hash, source, ein_status, ein_ciphertext)
          VALUES (1, 1, 1, 2025, 1, '${hash}', '{"box1Cents": 1}', '${hash}', 'filed', 'recorded', '${CT}');`);
      const dump = async () => {
        const out: unknown[] = [];
        for (const t of [
          "company",
          "tax_filings",
          "w2_furnishings",
          "w2_furnished_figures",
          "w2_filed_figures",
        ]) {
          out.push((await pg.query(`SELECT * FROM ${t} ORDER BY id`)).rows);
        }
        return JSON.stringify(out);
      };
      const before = await dump();
      await migrate(pg, (t) => t.slice(0, 4) > "0034");
      expect(await dump()).toBe(before);
      expect((await pg.query(`SELECT * FROM ${TABLE}`)).rows).toEqual([]);
    } finally {
      await pg.close();
    }
  }, 180_000);
});

it("guard: the export route and its document name neither the table nor the digest", () => {
  const text = ["apps/server/src/routes/export.ts", "docs/export-api.md"]
    .map((p) => readFileSync(resolve(ROOT, p), "utf8"))
    .join("\n");
  expect(/w2Eins|w2_eins|einDigest/.test(text)).toBe(false);
});
