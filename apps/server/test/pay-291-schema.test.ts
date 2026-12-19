/**
 * PAY-291 — migration 0033_w2_filed_identity and the identity columns of
 * w2_filed_figures (acceptance 9 and 10). payroll-calc-auditor, fail-first
 * against 1defec1; the implementer may not edit this file. Synthetic only.
 */

import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { getTableColumns } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { w2FiledFigures } from "@payroll/db";
import { ROOT } from "./annual-w2-corrected-harness.js";
import { ALL_UNKNOWN, seal } from "./pay-291-harness.js";

const DRIZZLE = resolve(ROOT, "packages/db/drizzle");
const TAG = "0033_w2_filed_identity";
const APPEND_ONLY = "w2_filed_figures is append-only";
const KEY = "synthetic-schema-key";
const SSN_CT = seal("900000017", KEY);
const EIN_CT = seal("00-0000001", KEY);
const IDENTITY = "legal_name, ssn_status, ssn_ciphertext, ein_status, ein_ciphertext";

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
  await pg.query("INSERT INTO company (legal_name, ein) VALUES ('Example Corp', $1)", [EIN_CT]);
  await pg.query(
    `INSERT INTO employees (company_id, legal_name, hire_date, tax_id)
     VALUES (1, 'Upgrade Synthetic', '2024-01-01', $1), (1, 'Second Synthetic', '2024-01-01', $1)`,
    [SSN_CT],
  );
  await pg.query(
    `INSERT INTO tax_filings (form_type, year, quarter, due_date, status)
     VALUES ('w2_w3', 2026, 0, '2027-02-01', 'filed')`,
  );
}

function insert(pg: PGlite, o: Record<string, unknown> = {}): Promise<string> {
  const r: Record<string, unknown> = {
    filing_id: 1,
    revision: 1,
    employee_id: 1,
    tax_year: 2026,
    hash_version: 2,
    boxes_hash: "a".repeat(64),
    figures: JSON.stringify({ box1Cents: 1, stateLines: [], localLines: [] }),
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
}

const FULL = {
  legal_name: "Upgrade Synthetic",
  ssn_status: "recorded",
  ssn_ciphertext: SSN_CT,
  ein_status: "recorded",
  ein_ciphertext: EIN_CT,
};

describe("identity columns of w2_filed_figures", () => {
  let pg: PGlite;
  beforeAll(async () => {
    pg = new PGlite("memory://");
    await migrate(pg, () => true);
    await seedBase(pg);
  }, 180_000);
  afterAll(async () => pg.close());
  beforeEach(async () => {
    await pg.exec("TRUNCATE w2_filed_figures");
  });

  it("columns: the twelve of 0032 and exactly the five new ones, types and nullability (no new hash)", async () => {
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

  it("the Drizzle table carries the five columns under the spec's names", () => {
    const cols = Object.entries(getTableColumns(w2FiledFigures)).map(([k, c]) => [k, c.name]);
    expect(cols).toEqual(
      expect.arrayContaining([
        ["legalName", "legal_name"],
        ["ssnStatus", "ssn_status"],
        ["ssnCiphertext", "ssn_ciphertext"],
        ["einStatus", "ein_status"],
        ["einCiphertext", "ein_ciphertext"],
      ]),
    );
  });

  it("a row written without the new columns reads not recorded", async () => {
    expect(await insert(pg)).toBe("ok");
    const r = await pg.query(`SELECT ${IDENTITY} FROM w2_filed_figures`);
    expect(r.rows).toEqual([ALL_UNKNOWN]);
  });

  it("accepted: recorded values, missing values, and a name with surrounding spaces kept as given", async () => {
    expect({
      recorded: await insert(pg, FULL),
      missing: await insert(pg, {
        revision: 2,
        legal_name: "  Spaces Kept ",
        ssn_status: "missing",
        ein_status: "missing",
      }),
      ssnOnly: await insert(pg, {
        revision: 3,
        ssn_status: "recorded",
        ssn_ciphertext: SSN_CT,
      }),
    }).toEqual({ recorded: "ok", missing: "ok", ssnOnly: "ok" });
    const r = await pg.query("SELECT legal_name FROM w2_filed_figures WHERE revision = 2");
    expect(r.rows).toEqual([{ legal_name: "  Spaces Kept " }]);
  });

  describe.each(["ssn", "ein"] as const)("%s checks", (f) => {
    const st = `${f}_status`;
    const ct = `${f}_ciphertext`;
    const good = f === "ssn" ? SSN_CT : EIN_CT;
    it.each([
      ["nine digits as the ciphertext", { [st]: "recorded", [ct]: "900000017" }],
      ["'enc:v1:123456789'", { [st]: "recorded", [ct]: "enc:v1:123456789" }],
      ["49 characters after the prefix", { [st]: "recorded", [ct]: `enc:v1:${"A".repeat(49)}` }],
      [
        "a character outside base64url",
        { [st]: "recorded", [ct]: `enc:v1:${"A".repeat(50)}+900000017` },
      ],
      ["text before the prefix", { [st]: "recorded", [ct]: `900000017 ${good}` }],
      ["another version", { [st]: "recorded", [ct]: good.replace("enc:v1:", "enc:v2:") }],
      ["an empty ciphertext", { [st]: "recorded", [ct]: "" }],
      ["a ciphertext with status missing", { [st]: "missing", [ct]: good }],
      ["a ciphertext with status not_recorded", { [st]: "not_recorded", [ct]: good }],
      ["a ciphertext and no status", { [ct]: good }],
      ["recorded without a ciphertext", { [st]: "recorded" }],
      ["an unknown status", { [st]: "unknown" }],
      ["an unknown status with a ciphertext", { [st]: "filed", [ct]: good }],
      ["no status (NULL)", { [st]: null }],
    ])("refused: %s", async (_n, bad) => {
      // The same row with valid values is accepted, so the refusal is the constraint's.
      expect(await insert(pg, { [st]: "recorded", [ct]: good })).toBe("ok");
      expect(await insert(pg, { revision: 2, ...bad })).toMatch(
        /violates (check|not-null) constraint/i,
      );
    });
  });

  it("the trigger covers the new columns: every UPDATE and the DELETE raise, the row is unchanged", async () => {
    expect(await insert(pg, FULL)).toBe("ok");
    for (const set of [
      "legal_name = 'Someone Else'",
      "ssn_status = 'missing', ssn_ciphertext = NULL",
      "ein_status = 'not_recorded', ein_ciphertext = NULL",
    ]) {
      expect(await outcome(pg, `UPDATE w2_filed_figures SET ${set}`)).toContain(APPEND_ONLY);
    }
    expect(await outcome(pg, "DELETE FROM w2_filed_figures")).toContain(APPEND_ONLY);
    const r = await pg.query(`SELECT ${IDENTITY} FROM w2_filed_figures`);
    expect(r.rows).toEqual([FULL]);
  });
});

describe("migration 0033", () => {
  it("is one file, journaled once, directly after 0032", () => {
    const all = tags();
    expect({
      at: all.indexOf(TAG),
      prev: all[all.indexOf(TAG) - 1],
      n: all.filter((t) => t.startsWith("0033")).length,
      files: readdirSync(DRIZZLE).filter((f) => f.startsWith("0033")),
    }).toEqual({ at: 33, prev: "0032_w2_filed_figures", n: 1, files: [`${TAG}.sql`] });
  });

  it("guard (passes before the change): 0032 is byte-identical to the merged one", () => {
    const sql = readFileSync(resolve(DRIZZLE, "0032_w2_filed_figures.sql"));
    expect(createHash("sha256").update(sql).digest("hex")).toBe(
      "18374123aef2948af086646c3749e90fd3bc9cde9d680a8551e5493babafa600",
    );
  });

  it("is additive: only adds columns and constraints to w2_filed_figures", () => {
    const sql = readFileSync(resolve(DRIZZLE, `${TAG}.sql`), "utf8");
    const stmts = sql
      .split("--> statement-breakpoint")
      .map((s) => s.replace(/--[^\n]*\n?/g, "").trim())
      .filter((s) => s !== "");
    const allowed = /^alter table "?w2_filed_figures"? add (column|constraint) /i;
    expect(stmts.length).toBeGreaterThan(0);
    expect(stmts.filter((s) => !allowed.test(s) || /\b(drop|update|delete)\b/i.test(s))).toEqual(
      [],
    );
  });

  it("the Drizzle snapshot chains to 0032 and adds five columns to this table only", () => {
    const read = (n: string) =>
      JSON.parse(readFileSync(resolve(DRIZZLE, `meta/${n}_snapshot.json`), "utf8"));
    const prev = read("0032");
    const snap = read("0033");
    const T = "public.w2_filed_figures";
    const changed = Object.keys(snap.tables).filter(
      (k) => JSON.stringify(snap.tables[k]) !== JSON.stringify(prev.tables[k]),
    );
    const added = Object.keys(snap.tables[T].columns).filter((c) => !(c in prev.tables[T].columns));
    expect({
      chained: snap.prevId === prev.id,
      changed,
      added: added.sort(),
      kept: Object.keys(prev.tables).every((k) => k in snap.tables),
    }).toEqual({
      chained: true,
      changed: [T],
      added: ["ein_ciphertext", "ein_status", "legal_name", "ssn_ciphertext", "ssn_status"],
      kept: true,
    });
  });

  it("applies on a database that holds 0032 rows: their old columns are unchanged, the new ones read not recorded (also with an SSN, name and EIN on file), and the trigger still refuses", async () => {
    const pg = new PGlite("memory://");
    try {
      await migrate(pg, (t) => t.slice(0, 4) <= "0032");
      await seedBase(pg);
      expect([
        await insert(pg),
        await insert(pg, { employee_id: 2, box15_ciphertexts: '{"CA":"enc:v1:x"}' }),
        await insert(pg, { revision: 2, source: "corrected" }),
      ]).toEqual(["ok", "ok", "ok"]);
      const OLD =
        "id, filing_id, revision, employee_id, tax_year, hash_version, boxes_hash, figures, box15_ciphertexts, worksheet_hash, source, created_at";
      const old = async () =>
        JSON.stringify((await pg.query(`SELECT ${OLD} FROM w2_filed_figures ORDER BY id`)).rows);
      const before = await old();
      await migrate(pg, (t) => t.slice(0, 4) > "0032");
      expect(await old()).toBe(before);
      const r = await pg.query(`SELECT ${IDENTITY} FROM w2_filed_figures ORDER BY id`);
      expect(r.rows).toEqual([ALL_UNKNOWN, ALL_UNKNOWN, ALL_UNKNOWN]);
      expect(await outcome(pg, "DELETE FROM w2_filed_figures")).toContain(APPEND_ONLY);
    } finally {
      await pg.close();
    }
  }, 180_000);
});
