/**
 * PAY-222 part 2, PR 2 — migration 0034 and table w2_state_id_releases.
 * payroll-calc-auditor, fail-first on 22d3f2b; the implementer may not edit
 * this file. Synthetic data only. Addendum section 2: the table
 * has no unique index; repeats are stopped under the filing lock (endpoint and
 * in-force suites). "guard" = green before the change.
 */

import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ROOT } from "./pay-222-harness.js";
import { TABLE } from "./pay-222-p2-pr2-harness.js";

const DRIZZLE = resolve(ROOT, "packages/db/drizzle");

const tags = (): string[] =>
  (
    JSON.parse(readFileSync(resolve(DRIZZLE, "meta/_journal.json"), "utf8")) as {
      entries: { tag: string }[];
    }
  ).entries.map((e) => e.tag);

/** The 0034 tag; fails the test (not the collection) while it does not exist. */
function tag0034(): string {
  const tag = tags().find((t) => t.startsWith("0034"));
  if (tag === undefined) throw new Error("migration 0034 is not in the journal");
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

describe(`${TABLE}: columns, checks, append-only`, () => {
  let pg: PGlite;
  beforeAll(async () => {
    pg = new PGlite("memory://");
    await migrate(pg, () => true);
  }, 180_000);
  afterAll(async () => pg.close());
  beforeEach(async () => {
    await pg.exec(`TRUNCATE ${TABLE}`).catch(() => undefined);
  });

  const ins = (o: Record<string, unknown> = {}) => {
    const r: Record<string, unknown> = {
      tax_year: 2026,
      state_code: "CA",
      state_id_digest: null,
      reason: "missing_state_id",
      actor_id: "admin-synthetic",
      ...o,
    };
    const keys = Object.keys(r);
    return outcome(
      pg,
      `INSERT INTO ${TABLE} (${keys.join(", ")}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(", ")})`,
      Object.values(r),
    );
  };

  it("columns: exactly id, tax_year, state_code, state_id_digest (nullable), reason, actor_id, created_at", async () => {
    const cols = await pg.query<{ c: string; t: string; n: string }>(
      `SELECT column_name AS c, data_type AS t, is_nullable AS n FROM information_schema.columns
        WHERE table_name = '${TABLE}' ORDER BY column_name`,
    );
    expect(cols.rows.map((r) => [r.c, r.t, r.n])).toEqual([
      ["actor_id", "text", "NO"],
      ["created_at", "timestamp with time zone", "NO"],
      ["id", "integer", "NO"],
      ["reason", "text", "NO"],
      ["state_code", "text", "NO"],
      ["state_id_digest", "text", "YES"],
      ["tax_year", "integer", "NO"],
    ]);
  });

  it("no unique key besides the id: a second release after add + remove has the same year, state and digest", async () => {
    const digest = { state_id_digest: "a".repeat(64) };
    expect([await ins(), await ins(), await ins(digest), await ins(digest)]).toEqual([
      "ok",
      "ok",
      "ok",
      "ok",
    ]);
  });

  it("accepted: each reason, 2026 and 2100, a 64-hex digest or none", async () => {
    expect([
      await ins(),
      await ins({
        state_code: "NC",
        reason: "state_id_unreadable",
        state_id_digest: "a".repeat(64),
      }),
      await ins({
        state_code: "NY",
        reason: "state_id_too_long",
        state_id_digest: "0f".repeat(32),
      }),
      await ins({ tax_year: 2100 }),
    ]).toEqual(["ok", "ok", "ok", "ok"]);
  });

  it.each([
    ["tax year 2025", { tax_year: 2025 }],
    ["tax year 2101", { tax_year: 2101 }],
    ["no tax year", { tax_year: null }],
    ["lower-case state", { state_code: "nc" }],
    ["three-letter state", { state_code: "NCX" }],
    ["one-letter state", { state_code: "N" }],
    ["no state", { state_code: null }],
    ["upper-case digest", { state_id_digest: "A".repeat(64) }],
    ["short digest", { state_id_digest: "a".repeat(63) }],
    ["a ciphertext instead of a digest", { state_id_digest: "enc:v1:AAAA" }],
    ["reason ssn_unreadable", { reason: "ssn_unreadable" }],
    ["reason ein_unreadable", { reason: "ein_unreadable" }],
    ["no reason", { reason: null }],
    ["no actor", { actor_id: null }],
  ])("refused: %s", async (_name, bad) => {
    // The valid row is accepted, so the refusal is the constraint's.
    expect(await ins()).toBe("ok");
    expect(await ins({ state_code: "NC", ...bad })).toMatch(
      /violates (check|not-null) constraint/i,
    );
  });

  it("UPDATE and DELETE are refused by the append-only trigger; the row is unchanged", async () => {
    expect(await ins()).toBe("ok");
    const read = async () => (await pg.query(`SELECT * FROM ${TABLE}`)).rows;
    const before = await read();
    expect(await outcome(pg, `UPDATE ${TABLE} SET actor_id = 'x'`)).toMatch(/append-only/);
    expect(await outcome(pg, `DELETE FROM ${TABLE}`)).toMatch(/append-only/);
    expect(await read()).toEqual(before);
  });
});

describe("migration 0034", () => {
  it("is one file, journaled once, directly after 0033", () => {
    const tag = tag0034();
    const all = tags();
    expect({
      at: all.indexOf(tag),
      prev: all[all.indexOf(tag) - 1],
      n: all.filter((t) => t.startsWith("0034")).length,
      files: readdirSync(DRIZZLE).filter((f) => f.startsWith("0034")),
    }).toEqual({ at: 34, prev: "0033_w2_filed_identity", n: 1, files: [`${tag}.sql`] });
  });

  it("is additive: touches only the new table, its index, checks and trigger", () => {
    const sql = readFileSync(resolve(DRIZZLE, `${tag0034()}.sql`), "utf8");
    const allowed = [
      /^create table "w2_state_id_releases"/i,
      /^create unique index "?\w+"? on "w2_state_id_releases"/i,
      /^alter table "w2_state_id_releases" add constraint/i,
      /^create (or replace )?function "?w2_state_id_releases_\w+"?\(\)/i,
      /^create trigger "?\w+"?\s+before update or delete on "?w2_state_id_releases"?/i,
    ];
    const other = sql
      .split("--> statement-breakpoint")
      .map((s) => s.replace(/--[^\n]*\n?/g, "").trim())
      .filter((s) => s !== "" && !allowed.some((re) => re.test(s)));
    expect(other).toEqual([]);
  });

  it("the Drizzle snapshot chains to 0033 and drops nothing", () => {
    tag0034();
    const read = (n: string) =>
      JSON.parse(readFileSync(resolve(DRIZZLE, `meta/${n}_snapshot.json`), "utf8"));
    const prev = read("0033");
    const snap = read("0034");
    expect({
      chained: snap.prevId === prev.id,
      columns: Object.keys(snap.tables[`public.${TABLE}`]?.columns ?? {}).length,
      kept: Object.keys(prev.tables).every((k) => k in snap.tables),
    }).toEqual({ chained: true, columns: 7, kept: true });
  });

  it("(b) applies on a v1.36.0 database holding a filed 2025 W-2/W-3: every old row identical, the new table empty", async () => {
    tag0034();
    const pg = new PGlite("memory://");
    try {
      await migrate(pg, (t) => t.slice(0, 4) <= "0033");
      await pg.exec(`
        INSERT INTO company (legal_name, ein) VALUES ('Example Corp', 'enc:v1:synthetic');
        INSERT INTO employees (company_id, legal_name, hire_date)
          VALUES (1, 'Upgrade Synthetic', '2024-01-01');
        INSERT INTO company_state_ids (company_id, state_code, from_tax_year, state_id, created_by)
          VALUES (1, 'CA', 2026, 'enc:v1:${"A".repeat(60)}', 'test');
        INSERT INTO tax_filings (form_type, year, quarter, due_date, status, filed_on)
          VALUES ('w2_w3', 2025, 0, '2026-02-02', 'filed', '2026-01-20');
        INSERT INTO w2_furnishings (employee_id, tax_year, boxes_hash, hash_version, corrected, method)
          VALUES (1, 2025, '${"a".repeat(64)}', 1, false, 'paper_handed');`);
      const dump = async () => {
        const out: unknown[] = [];
        for (const t of ["tax_filings", "w2_furnishings", "company_state_ids", "employees"]) {
          out.push((await pg.query(`SELECT * FROM ${t} ORDER BY id`)).rows);
        }
        return JSON.stringify(out);
      };
      const before = await dump();
      await migrate(pg, (t) => t.slice(0, 4) > "0033");
      expect(await dump()).toBe(before);
      expect((await pg.query(`SELECT * FROM ${TABLE}`)).rows).toEqual([]);
    } finally {
      await pg.close();
    }
  }, 180_000);
});

describe("export guard", () => {
  it("guard: the export route and its document never name the table", () => {
    const text = ["apps/server/src/routes/export.ts", "docs/export-api.md"]
      .map((p) => readFileSync(resolve(ROOT, p), "utf8"))
      .join("\n");
    expect(/w2StateIdReleases|w2_state_id_releases/.test(text)).toBe(false);
  });
});
