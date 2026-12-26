/**
 * PAY-304 item 3, PR 2 — migration 0036 (ruling 48): the `company.update`
 * audit rows decide who gets a corrected W-2, so no UPDATE or DELETE reaches
 * them; every other audit row stays as free as before; existing rows are kept;
 * and the index of ruling 44. Independent test author, fail-first on 900f324;
 * the implementer may not edit this file. Synthetic data only.
 */

import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ROOT } from "./pay-222-harness.js";

const DRIZZLE = resolve(ROOT, "packages/db/drizzle");
const tags = (): string[] =>
  (
    JSON.parse(readFileSync(resolve(DRIZZLE, "meta/_journal.json"), "utf8")) as {
      entries: { tag: string }[];
    }
  ).entries.map((e) => e.tag);
/** Fails the test, not the collection, while it does not exist. */
function tag0036(): string {
  const tag = tags().find((t) => t.startsWith("0036"));
  if (tag === undefined) throw new Error("migration 0036 is not in the journal");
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
async function outcome(pg: PGlite, sql: string): Promise<string> {
  try {
    await pg.query(sql);
    return "ok";
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}
const insert = (action: string, name = "Example Corp") =>
  `INSERT INTO audit_events (actor_id, action, entity, entity_id, before, after)
   VALUES ('synthetic', '${action}', 'company', '1', '{"legalName": "${name}"}', '{"legalName": "${name}"}')`;
const all = async (pg: PGlite) => (await pg.query("SELECT * FROM audit_events ORDER BY id")).rows;

describe("the audit rows of the profile saves", () => {
  let pg: PGlite;
  beforeAll(async () => {
    pg = new PGlite("memory://");
    await migrate(pg, () => true);
  }, 180_000);
  afterAll(async () => pg.close());
  beforeEach(async () => {
    await pg.exec("TRUNCATE audit_events");
    for (const a of ["company.update", "change_request.approve", "company.update_other"]) {
      expect(await outcome(pg, insert(a))).toBe("ok");
    }
  });

  it.each([
    ["UPDATE of one", "UPDATE audit_events SET after = '{}' WHERE action = 'company.update'"],
    ["UPDATE that changes nothing", "UPDATE audit_events SET actor_id = actor_id"],
    [
      "UPDATE that renames the action",
      "UPDATE audit_events SET action = 'x' WHERE action = 'company.update'",
    ],
    ["UPDATE of the time", "UPDATE audit_events SET created_at = now()"],
    ["UPDATE of all rows", "UPDATE audit_events SET entity_id = '2'"],
    ["DELETE of one", "DELETE FROM audit_events WHERE action = 'company.update'"],
    ["DELETE of all rows", "DELETE FROM audit_events"],
  ])("%s is refused, and no row changes", async (_n, sql) => {
    const before = await all(pg);
    const message = await outcome(pg, sql);
    expect(message).toMatch(/append-only/);
    expect(message).not.toContain("Example Corp");
    expect(await all(pg)).toEqual(before);
  });

  it("guard: other audit rows can still be changed and deleted, and new rows of both kinds inserted", async () => {
    const others = "WHERE action <> 'company.update'";
    expect([
      await outcome(pg, `UPDATE audit_events SET before = '{"address": "enc:v1:x"}' ${others}`),
      await outcome(pg, insert("company.update", "Renamed Fixture Inc")),
      await outcome(pg, insert("run.approve")),
    ]).toEqual(["ok", "ok", "ok"]);
    const { rows } = await pg.query<{ b: unknown }>(
      `SELECT before AS b FROM audit_events ${others} AND before ? 'address'`,
    );
    expect(rows).toHaveLength(2);
    expect(await outcome(pg, `DELETE FROM audit_events ${others}`)).toBe("ok");
    expect((await all(pg)).map((r) => (r as { action: string }).action)).toEqual([
      "company.update",
      "company.update",
    ]);
  });
});

describe("migration 0036", () => {
  it("is one file, journaled once, directly after 0035; the snapshot follows 0035 and drops nothing", () => {
    const tag = tag0036();
    const list = tags();
    expect({
      at: list.indexOf(tag),
      prev: list[list.indexOf(tag) - 1],
      n: list.filter((t) => t.startsWith("0036")).length,
      files: readdirSync(DRIZZLE).filter((f) => f.startsWith("0036")),
    }).toEqual({ at: 36, prev: "0035_w2_eins", n: 1, files: [`${tag}.sql`] });
    const snapshot = (n: string) =>
      JSON.parse(readFileSync(resolve(DRIZZLE, `meta/${n}_snapshot.json`), "utf8"));
    const [prev, snap] = [snapshot("0035"), snapshot("0036")];
    expect(snap.prevId).toBe(prev.id);
    expect(Object.keys(snap.tables).sort()).toEqual(Object.keys(prev.tables).sort());
    for (const t of Object.keys(prev.tables)) {
      expect([t, snap.tables[t].columns]).toEqual([t, prev.tables[t].columns]);
    }
  });

  it("only adds: an index and a trigger on audit_events, nothing on any other table", () => {
    const sql = readFileSync(resolve(DRIZZLE, `${tag0036()}.sql`), "utf8");
    const allowed = [
      /^create index (concurrently )?(if not exists )?"?\w+"? on "?audit_events"?/i,
      /^create (or replace )?function "?audit_events_\w+"?\(\)/i,
      /^create trigger "?\w+"?\s+before (update or delete|delete or update) on "?audit_events"?/i,
    ];
    const other = sql
      .split("--> statement-breakpoint")
      .map((s) => s.replace(/--[^\n]*\n?/g, "").trim())
      .filter((s) => s !== "" && !allowed.some((re) => re.test(s)));
    expect(other).toEqual([]);
  });

  it("(b) on a v1.41.0 database: every row is kept as it is, the old profile saves are protected too, and the history has its index", async () => {
    tag0036();
    const pg = new PGlite("memory://");
    try {
      await migrate(pg, (t) => t.slice(0, 4) <= "0035");
      const indexes = async () =>
        (
          await pg.query<{ d: string }>(
            "SELECT indexdef AS d FROM pg_indexes WHERE tablename = 'audit_events' ORDER BY 1",
          )
        ).rows.map((r) => r.d);
      const had = await indexes();
      await pg.exec(`
        INSERT INTO company (legal_name) VALUES ('Example Corp');
        ${insert("company.update")};
        ${insert("tax_filing.file")};
        ${insert("company.update", "Renamed Fixture Inc")};`);
      const before = JSON.stringify([
        await all(pg),
        (await pg.query("SELECT * FROM company")).rows,
      ]);
      await migrate(pg, (t) => t.slice(0, 4) === "0036");
      const after = JSON.stringify([await all(pg), (await pg.query("SELECT * FROM company")).rows]);
      expect(after).toBe(before);
      expect(await outcome(pg, "DELETE FROM audit_events")).toMatch(/append-only/);
      const added = (await indexes()).filter((d) => !had.includes(d));
      expect(added).toHaveLength(1);
      expect(added[0]).toMatch(/\(action|WHERE \(action = 'company\.update'/);
    } finally {
      await pg.close();
    }
  }, 180_000);
});
