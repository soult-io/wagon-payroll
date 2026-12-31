/**
 * PAY-317 M2, tests 18 to 22 — migration 0037: the table of the owner's own
 * copies, its rules and its trigger; the audit events that say what was printed
 * or given become append-only; every row of a database of the release before is
 * kept as it is. Independent test author, fail-first; the implementer may not
 * edit this file. Synthetic data only.
 */

import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ROOT, setPii, UNREADABLE } from "./pay-222-harness.js";
import { save } from "./pay-304e-harness.js";
import {
  addRuns,
  dailyRun,
  fileIt,
  give,
  goTo,
  JUNE,
  MARCH,
  type Person,
} from "./pay-316-harness.js";
import { ann, boot317, type Env317, given, pat, printed, reset317 } from "./pay-317-harness.js";
import { bounce } from "./pay-317-i-harness.js";

const DRIZZLE = resolve(ROOT, "packages/db/drizzle");
const TABLE = "w2_own_copies_given";
const tags = (): string[] =>
  (
    JSON.parse(readFileSync(resolve(DRIZZLE, "meta/_journal.json"), "utf8")) as {
      entries: { tag: string }[];
    }
  ).entries.map((e) => e.tag);
/** Fails the test, not the collection, while it does not exist. */
function tag0037(): string {
  const tag = tags().find((t) => t.startsWith("0037"));
  if (tag === undefined) throw new Error("migration 0037 is not in the journal");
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
const all = async (pg: PGlite, table: string) =>
  (
    await pg.query<{ j: string }>(`SELECT to_jsonb(x)::text AS j FROM ${table} x ORDER BY j`)
  ).rows.map((r) => r.j);

const EVENTS = [
  "w2_furnishing.printed_as_filed",
  "w2_furnishing.given_as_filed",
  "w2_furnishing.reprinted_as_filed",
  "w2_furnishing.own_copy_given",
  "w2_furnishing.own_copy_taken_back",
];
const event = (action: string) =>
  `INSERT INTO audit_events (actor_id, action, entity, entity_id, after)
   VALUES ('synthetic', '${action}', 'employee', '1', '{"taxYear": 2026}')`;

describe("O. 18. migration 0037", () => {
  const json = (name: string) =>
    JSON.parse(readFileSync(resolve(DRIZZLE, `meta/${name}.json`), "utf8"));

  it("is one file, journaled once, directly after 0036; its snapshot adds this table only", () => {
    const tag = tag0037();
    const list = tags();
    expect({
      at: list.indexOf(tag),
      prev: list[list.indexOf(tag) - 1],
      n: list.filter((t) => t.startsWith("0037")).length,
      files: readdirSync(DRIZZLE).filter((f) => f.startsWith("0037")),
    }).toEqual({ at: 37, prev: "0036_company_update_audit", n: 1, files: [`${tag}.sql`] });
    const [prev, snap] = [json("0036_snapshot"), json("0037_snapshot")];
    expect(snap.prevId).toBe(prev.id);
    const { [`public.${TABLE}`]: added, ...others } = snap.tables;
    expect(others).toEqual(prev.tables);
    expect(Object.keys(added.columns).sort()).toEqual([
      "actor_id",
      "corrected",
      "created_at",
      "employee_id",
      "filed_revision",
      "handed_on",
      "id",
      "takes_back",
      "tax_year",
    ]);
  });

  it("touches its own table and two triggers, nothing else", () => {
    const sql = readFileSync(resolve(DRIZZLE, `${tag0037()}.sql`), "utf8");
    const allowed = [
      /^create table "?w2_own_copies_given"?/i,
      /^alter table "?w2_own_copies_given"? add constraint/i,
      /^create (unique )?index "?\w+"? on "?w2_own_copies_given"?/i,
      /^create (or replace )?function "?(w2_own_copies_given|audit_events)_\w+"?\(\)/i,
      /^create trigger "?\w+"?\s+before (update or delete|delete or update) on "?(w2_own_copies_given|audit_events)"?/i,
    ];
    const other = sql
      .split("--> statement-breakpoint")
      .map((s) => s.replace(/--[^\n]*\n?/g, "").trim())
      .filter((s) => s !== "" && !allowed.some((re) => re.test(s)));
    expect(other).toEqual([]);
  });
});

/** Employees 1 and 2; own copies 1 (of 1) and 2 (of 2), and 1 is taken back by 3. */
const OWN = `
  INSERT INTO ${TABLE} (employee_id, tax_year, filed_revision, handed_on, corrected, actor_id) VALUES
    (1, 2026, 1, '2027-01-15', false, 'synthetic'),
    (2, 2026, NULL, '2026-01-01', true, 'synthetic');
  INSERT INTO ${TABLE} (employee_id, tax_year, takes_back, actor_id) VALUES (1, 2026, 1, 'synthetic');`;

describe("O. 19. and 20. the rules of the database", () => {
  let pg: PGlite;
  beforeAll(async () => {
    pg = new PGlite("memory://");
    await migrate(pg, () => true);
    await pg.exec(`
      INSERT INTO company (legal_name) VALUES ('Example Corp');
      INSERT INTO employees (company_id, legal_name, hire_date)
        SELECT id, unnest(ARRAY['Ann Online', 'Bob Matches']), '2026-01-01' FROM company;`);
  }, 180_000);
  afterAll(async () => pg.close());

  describe("the audit events", () => {
    beforeEach(async () => {
      await pg.exec("TRUNCATE audit_events");
      for (const a of [...EVENTS, "company.update", "w2_furnishing.paper_handed", "run.approve"]) {
        expect(await outcome(pg, event(a))).toBe("ok");
      }
    });

    it.each(EVENTS)("%s: no UPDATE and no DELETE", async (action) => {
      const before = await all(pg, "audit_events");
      const where = `WHERE action = '${action}'`;
      for (const sql of [
        `UPDATE audit_events SET after = '{}' ${where}`,
        `UPDATE audit_events SET actor_id = actor_id ${where}`,
        `UPDATE audit_events SET action = 'x' ${where}`,
        `UPDATE audit_events SET created_at = now() ${where}`,
        `DELETE FROM audit_events ${where}`,
      ]) {
        expect([sql, await outcome(pg, sql)]).toEqual([sql, expect.stringMatching(/append-only/)]);
      }
      expect(await all(pg, "audit_events")).toEqual(before);
      expect(await outcome(pg, event(action)), "a new one").toBe("ok");
    });

    it("guard: all rows at once: refused", async () => {
      const before = await all(pg, "audit_events");
      expect(await outcome(pg, "DELETE FROM audit_events")).toMatch(/append-only/);
      expect(await all(pg, "audit_events")).toEqual(before);
    });

    it("guard: company.update stays protected; every other action stays free", async () => {
      expect(await outcome(pg, "DELETE FROM audit_events WHERE action = 'company.update'")).toMatch(
        /append-only/,
      );
      for (const action of ["w2_furnishing.paper_handed", "run.approve"]) {
        const where = `WHERE action = '${action}'`;
        expect(await outcome(pg, `UPDATE audit_events SET after = '{}' ${where}`)).toBe("ok");
        expect(await outcome(pg, `DELETE FROM audit_events ${where}`)).toBe("ok");
      }
    });
  });

  describe("the table", () => {
    beforeEach(async () => {
      await pg.exec(`TRUNCATE ${TABLE} RESTART IDENTITY; ${OWN}`);
    });

    it.each([
      "UPDATE T SET handed_on = '2027-01-14' WHERE id = 1",
      "UPDATE T SET id = id",
      "UPDATE T SET takes_back = NULL WHERE id = 3",
      "DELETE FROM T WHERE id = 1",
      "DELETE FROM T",
    ])("%s: refused", async (sql) => {
      const before = await all(pg, TABLE);
      expect(await outcome(pg, sql.replace(" T", ` ${TABLE}`))).toMatch(/append-only/);
      expect(await all(pg, TABLE)).toEqual(before);
    });

    const copy = (o: Record<string, string>) => {
      const row: Record<string, string> = {
        employee_id: "1",
        tax_year: "2026",
        filed_revision: "1",
        handed_on: "'2027-01-15'",
        corrected: "false",
        actor_id: "'synthetic'",
        ...o,
      };
      return `INSERT INTO ${TABLE} (${Object.keys(row).join(", ")})
        VALUES (${Object.values(row).join(", ")})`;
    };
    /** A taking back; by default of own copy 2, which is employee 2's. */
    const back = (o: Record<string, string> = {}) =>
      copy({
        employee_id: "2",
        filed_revision: "NULL",
        handed_on: "NULL",
        corrected: "NULL",
        takes_back: "2",
        ...o,
      });

    it.each([
      ["an own copy", copy({})],
      ["on the first day of the tax year", copy({ handed_on: "'2026-01-01'" })],
      ["without a revision", copy({ filed_revision: "NULL" })],
      ["for 2100", copy({ tax_year: "2100", handed_on: "'2101-01-15'" })],
      ["a taking back", back()],
    ])("%s: stored", async (_n, sql) => {
      expect(await outcome(pg, sql)).toBe("ok");
    });

    const CHECK = (name: string) => new RegExp(`${TABLE}_${name}`);
    it.each([
      ["the year 2025", copy({ tax_year: "2025" }), CHECK("tax_year_check")],
      [
        "the year 2101",
        copy({ tax_year: "2101", handed_on: "'2102-01-15'" }),
        CHECK("tax_year_check"),
      ],
      ["revision 0", copy({ filed_revision: "0" }), CHECK("revision_check")],
      ["a day before the tax year", copy({ handed_on: "'2025-12-31'" }), CHECK("handed_on_check")],
      ["no day", copy({ handed_on: "NULL" }), CHECK("kind_check")],
      ["no answer about CORRECTED", copy({ corrected: "NULL" }), CHECK("kind_check")],
      ["a taking back with a day", back({ handed_on: "'2027-01-15'" }), CHECK("kind_check")],
      ["a taking back with a mark", back({ corrected: "false" }), CHECK("kind_check")],
      ["a taking back with a revision", back({ filed_revision: "1" }), CHECK("kind_check")],
      ["no admin", copy({ actor_id: "NULL" }), /actor_id/],
      ["an employee that doesn't exist", copy({ employee_id: "9" }), /employee_id/],
      [
        "a second taking back of one",
        back({ employee_id: "1", takes_back: "1" }),
        CHECK("takes_back_uniq"),
      ],
      ["a taking back for another employee", back({ employee_id: "1" }), CHECK("takes_back_fk")],
      ["a taking back for another year", back({ tax_year: "2027" }), CHECK("takes_back_fk")],
      ["a taking back of itself", back({ id: "50", takes_back: "50" }), CHECK("takes_back_check")],
      [
        "a taking back of a later one",
        back({ id: "1000", takes_back: "1001" }),
        CHECK("takes_back_(check|fk)"),
      ],
    ])("%s: refused", async (_n, sql, message) => {
      const before = await all(pg, TABLE);
      expect(await outcome(pg, sql)).toMatch(message);
      expect(await all(pg, TABLE)).toEqual(before);
    });

    it("a taking back of a row with a higher id that exists: refused", async () => {
      expect(await outcome(pg, copy({ id: "2000", employee_id: "2" }))).toBe("ok");
      expect(await outcome(pg, back({ id: "1999", takes_back: "2000" }))).toMatch(
        CHECK("takes_back_check"),
      );
    });
  });

  it("22. the three events that were there before: kept, then protected", async () => {
    tag0037();
    const old = new PGlite("memory://");
    try {
      await migrate(old, (t) => t.slice(0, 4) <= "0036");
      for (const a of EVENTS.slice(0, 3)) expect(await outcome(old, event(a))).toBe("ok");
      const before = await all(old, "audit_events");
      await migrate(old, (t) => t.slice(0, 4) === "0037");
      expect(await all(old, "audit_events")).toEqual(before);
      for (const a of EVENTS.slice(0, 3)) {
        const sql = `DELETE FROM audit_events WHERE action = '${a}'`;
        expect([a, await outcome(old, sql)]).toEqual([a, expect.stringMatching(/append-only/)]);
      }
    } finally {
      await old.close();
    }
  }, 180_000);
});

describe("O. 21. the data of the release before", () => {
  let env: Env317;
  beforeAll(async () => {
    env = await boot317();
  }, 180_000);
  afterAll(async () => env.close());
  beforeEach(async () => reset317(env));

  /**
   * A filed year with W-2s given out in every way: posted, posted with a notice
   * that came back, on paper, printed only, downloaded only, printed and given
   * as filed, one that differs and one on hold; it is the 18th.
   */
  async function lived(): Promise<void> {
    await ann(env, [MARCH], "Posted Online");
    const failed = await ann(env, [MARCH], "Failed Notice");
    const paper = await pat(env, [MARCH], "Handed Paper");
    const opened = await pat(env, [MARCH], "Opened Print");
    const early = await ann(env, [MARCH], "Loaded Early");
    await give(env, early, "employee_download", 7);
    await give(env, paper, "paper_handed", 7);
    await give(env, opened, "admin_print", 7);
    await dailyRun(env, 8);
    await bounce(env, failed);
    await goTo(env, 9);
    await save(env, "N", { name: "changed" });
    await goTo(env, 10);
    const people: Person[] = [];
    for (const name of ["Differs Later", "Given Filed", "Held Later"]) {
      people.push(await ann(env, [MARCH], name));
    }
    const [differs, linked, held] = people as [Person, Person, Person];
    await fileIt(env);
    await goTo(env, 14);
    for (const p of [differs, linked]) await addRuns(env, p, [JUNE]);
    await setPii(env, held.employeeId, { taxId: UNREADABLE });
    await goTo(env, 15);
    await given(env, linked, await printed(env, linked), "2027-01-15");
    await dailyRun(env, 18);
  }

  it("every row of every table is the same after the migration", async () => {
    tag0037();
    await lived();
    const old = new PGlite("memory://");
    try {
      await migrate(old, (t) => t.slice(0, 4) <= "0036");
      const { rows } = await old.query<{ t: string }>(
        `SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`,
      );
      const names = rows.map((r) => `"${r.t}"`);
      await old.exec("SET session_replication_role = replica");
      for (const name of names) {
        await old.exec(`DELETE FROM ${name}`);
        for (const json of await all(env.t.pglite, name)) {
          await old.query(
            `INSERT INTO ${name} SELECT * FROM jsonb_populate_record(NULL::${name}, $1::jsonb)`,
            [json],
          );
        }
      }
      await old.exec("SET session_replication_role = DEFAULT");
      const state = async () => {
        const out: [string, string[]][] = [];
        for (const name of names) out.push([name, await all(old, name)]);
        return out;
      };
      const before = await state();
      const filled = before.filter(([, r]) => r.length > 0).map(([n]) => n.replaceAll('"', ""));
      expect(filled).toEqual(
        expect.arrayContaining([
          "audit_events",
          "email_outbox",
          "employees",
          "payroll_entries",
          "tax_filings",
          "w2_delivery_consents",
          "w2_filed_figures",
          "w2_furnished_figures",
          "w2_furnishings",
        ]),
      );
      await migrate(old, (t) => t.slice(0, 4) === "0037");
      expect(await state()).toEqual(before);
      expect(await all(old, TABLE)).toEqual([]);
    } finally {
      await old.close();
    }
  }, 180_000);

  it("guard: two more daily runs: no email, no new copy and no amount moved", async () => {
    await lived();
    const TABLES = [
      "email_outbox",
      "w2_furnishings",
      "w2_furnished_figures",
      "w2_filed_figures",
      "tax_filings",
      "tax_deposits",
      "payroll_runs",
      "payroll_entries",
      "w2_delivery_consents",
      "audit_events",
    ];
    const state = async () => {
      const out: Record<string, string[]> = {};
      for (const t of TABLES) out[t] = await all(env.t.pglite, t);
      return out;
    };
    const before = await state();
    await dailyRun(env, 19);
    await dailyRun(env, 20);
    expect(await state()).toEqual(before);
  });
});
