/**
 * PAY-304: the QA seed as a process of its own — independent test author;
 * test-only, the implementer may not edit this file. Written against 6cdc4ea.
 *
 * `node dist/cli/seed-qa.js` never calls buildApp, so what buildApp registers
 * for the process (company time zone, field key) is missing there. The other
 * seed suites boot the app first and can't see that. This file never calls
 * buildApp: it boots PGlite itself, as the CLI does with a real database, and
 * loads the app's modules anew for each run (startProcess), so nothing an
 * earlier run registered is left.
 *
 * The database is persistent on QA. Each test starts from a copy of one that
 * was seeded once, adds what the running app leaves there, blanks the unfiled
 * annual worksheets so the seed has to compute them, and seeds again. The
 * worksheets must come back as they were: no wage changed.
 *
 * "guard:" = green on the code it was written against. Synthetic data only.
 */

import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { PGliteDialect } from "kysely";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import * as schema from "@payroll/db";
import { loadConfig } from "../src/config.js";
import type { Db } from "../src/db.js";
import { runMigrations } from "./helpers.js";

const TODAY = "2026-12-26";

const config = loadConfig({
  nodeEnv: "test",
  logLevel: "silent",
  baseUrl: "http://localhost",
  sessionSecret: "test-secret-0123456789abcdef0123456789abcdef",
  appTz: "America/New_York",
});

type Registered = "nothing" | "time zone" | "time zone and field key";

/** The app's modules as a new process has them, plus what buildApp would register. */
async function startProcess(registered: Registered = "nothing") {
  vi.resetModules();
  if (registered !== "nothing") {
    (await import("../src/payroll/run-dates.js")).registerAppTz(config.appTz);
  }
  if (registered === "time zone and field key") {
    (await import("../src/crypto/field-encryption.js")).registerFieldKey(config.encryptionKey);
  }
}

const dbOf = (pglite: PGlite) => drizzle(pglite, { schema }) as unknown as Db;

/** What cli/seed-qa.ts does, in a process with `registered`. */
async function seed(pglite: PGlite, registered: Registered = "nothing") {
  await startProcess(registered);
  const { createAuth } = await import("../src/auth/auth.js");
  const { seedQaDataset } = await import("../src/qa/seed-qa.js");
  const db = dbOf(pglite);
  const auth = createAuth({ config, db, dialect: new PGliteDialect({ pglite }) });
  return seedQaDataset({ db, auth, config }, { today: TODAY });
}

/** The annual filing rows as stored. */
async function annualFilings(pglite: PGlite) {
  const { rows } = await pglite.query<{ form_type: string; year: number; worksheet: unknown }>(
    `SELECT id, form_type, year, status, due_date::text, filed_on::text, worksheet, worksheet_hash
       FROM tax_filings WHERE form_type IN ('940', 'w2_w3') ORDER BY year, form_type`,
  );
  return rows;
}

// ------------------------------------------------------------------ the databases

/** Seeded once at TODAY; never changed afterwards. */
let seeded: PGlite;
let asSeeded: Awaited<ReturnType<typeof annualFilings>>;
const open: PGlite[] = [];

beforeAll(async () => {
  seeded = new PGlite("memory://");
  await runMigrations(seeded);
  await seed(seeded);
  asSeeded = await annualFilings(seeded);
});
afterEach(async () => {
  vi.doUnmock("../src/db.js");
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.restoreAllMocks();
  await Promise.all(open.splice(0).map((p) => p.close()));
});
afterAll(async () => seeded?.close());

async function copyOfSeeded(): Promise<PGlite> {
  const pglite = (await seeded.clone()) as PGlite;
  open.push(pglite);
  return pglite;
}

const blankWorksheets = (pglite: PGlite) =>
  pglite.exec(`UPDATE tax_filings SET worksheet = NULL, worksheet_hash = NULL
                WHERE form_type IN ('940', 'w2_w3') AND status <> 'filed'`);

/** Seeds again: it finds its data, and every annual filing is as in `expected`. */
async function expectSeedsAgain(
  pglite: PGlite,
  registered: Registered = "nothing",
  expected: unknown = asSeeded,
): Promise<void> {
  const { payroll, users } = await seed(pglite, registered);
  expect({ issued: payroll.issued, adminCreated: users.admin.created }).toEqual({
    issued: 0,
    adminCreated: false,
  });
  expect(await annualFilings(pglite)).toEqual(expected);
}

// ------------------------------------------------------------------ what the running app leaves

type Method = "backfill" | "portal_notice" | "admin_print";

/** Every 2025 W-2 given out by each method in turn, with its frozen figures. */
async function giveW2s(pglite: PGlite, ...methods: Method[]): Promise<void> {
  await startProcess();
  const { w2FiguresForYear } = await import("../src/filings/annual.js");
  const { freezeFigures, w2FiguresHash } = await import("../src/filings/w2-furnish-core.js");
  const db = dbOf(pglite);
  const figures = await w2FiguresForYear(db, 2025);
  expect(figures).toHaveLength(3);
  for (const f of figures) {
    if (f.box1Cents === null) throw new Error("a 2025 W-2 of the seed has no figures");
    const { employeeId } = f;
    const boxesHash = w2FiguresHash(employeeId, 2025, f);
    await freezeFigures(db, {
      employeeId,
      taxYear: 2025,
      figures: f,
      boxesHash,
      source: "furnishing",
    });
    for (const method of methods) {
      await pglite.query(
        `INSERT INTO w2_furnishings
           (employee_id, tax_year, boxes_hash, hash_version, corrected, method, furnished_at)
         VALUES ($1, 2025, $2, 1, false, $3, '2026-01-12T16:00:00Z')`,
        [employeeId, boxesHash, method],
      );
    }
  }
}

/** One profile save that moves the company; its audit event is dated `at`. */
async function moveCompany(pglite: PGlite, line1: string, at: string): Promise<void> {
  const box = `json_build_object('legalName', legal_name, 'address', address)::jsonb`;
  const { rows } = await pglite.query<{ box: unknown }>(`SELECT ${box} AS box FROM company`);
  const address = { line1, city: "Springfield", state: "IL", zip: "62701", country: "US" };
  await pglite.query("UPDATE company SET address = $1::jsonb", [JSON.stringify(address)]);
  await pglite.query(
    `INSERT INTO audit_events (actor_id, action, entity, entity_id, before, after, created_at)
     SELECT 'synthetic', 'company.update', 'company', id::text, $1::jsonb, ${box}, $2 FROM company`,
    [JSON.stringify(rows[0]?.box), at],
  );
}

/** The 2025 W-2/W-3 marked filed on 2026-01-20: the row and its audit event. */
async function fileW3(pglite: PGlite): Promise<void> {
  const { rows } = await pglite.query<{ id: number }>(
    `UPDATE tax_filings SET status = 'filed', filed_on = '2026-01-20', filing_method = 'mail'
      WHERE form_type = 'w2_w3' AND year = 2025 RETURNING id`,
  );
  expect(rows).toHaveLength(1);
  await pglite.query(
    `INSERT INTO audit_events (actor_id, action, entity, entity_id, before, after, created_at)
     VALUES ('synthetic', 'tax_filing.file', 'tax_filing', $1, '{"status":"ready"}'::jsonb,
             '{"status":"filed","filedOn":"2026-01-20","filingMethod":"mail"}'::jsonb,
             '2026-01-20T17:00:00Z')`,
    [String(rows[0]?.id)],
  );
}

// ------------------------------------------------------------------ tests

describe("PAY-304 the QA seed in a process that never built the app", () => {
  it("guard: a fresh database is seeded, and seeded again", async () => {
    const fresh = new PGlite("memory://");
    open.push(fresh);
    await runMigrations(fresh);
    const first = await seed(fresh);
    expect(first.payroll).toMatchObject({ existing: 0, latestCoveredYear: 2026 });
    const rows = await annualFilings(fresh);
    expect(rows.map((r) => [r.year, r.form_type, r.worksheet !== null])).toEqual([
      [2025, "940", true],
      [2025, "w2_w3", true],
      [2026, "940", true],
    ]);
    await blankWorksheets(fresh);
    await expectSeedsAgain(fresh, "nothing", rows);
  });

  const given: [string, Method[]][] = [
    ["by the backfill", ["backfill"]],
    ["by the backfill, then online", ["backfill", "portal_notice"]],
    ["guard: online", ["portal_notice"]],
    ["guard: by admin print", ["admin_print"]],
    ["guard: online, then by the backfill", ["portal_notice", "backfill"]],
  ];
  it.each(given)("%s: 2025 W-2s were given out, and the seed works again", async (_, methods) => {
    const pglite = await copyOfSeeded();
    await giveW2s(pglite, ...methods);
    await blankWorksheets(pglite);
    await expectSeedsAgain(pglite);
  });

  const filed: [string, Method[]][] = [
    ["none given out", []],
    ["given out by the backfill", ["backfill"]],
    ["given out online", ["portal_notice"]],
  ];
  it.each(filed)(
    "guard: the 2025 W-2/W-3 is filed, W-2s %s, the address changed before and after: the seed works again",
    async (_, methods) => {
      const pglite = await copyOfSeeded();
      await moveCompany(pglite, "1 Before Filing Road", "2026-01-05T17:00:00Z");
      if (methods.length > 0) await giveW2s(pglite, ...methods);
      await fileW3(pglite);
      await moveCompany(pglite, "2 After Filing Road", "2026-02-10T17:00:00Z");
      const before = await annualFilings(pglite);
      expect(before.filter((r) => r.form_type === "w2_w3")).toMatchObject([{ status: "filed" }]);
      await blankWorksheets(pglite);
      await expectSeedsAgain(pglite, "nothing", before);
    },
  );

  it("the command itself, src/cli/seed-qa.ts, works on a database with backfilled W-2s", async () => {
    const pglite = await copyOfSeeded();
    await giveW2s(pglite, "backfill");
    await blankWorksheets(pglite);
    vi.resetModules();
    vi.doMock("../src/db.js", async (original) => ({
      ...(await original<typeof import("../src/db.js")>()),
      createDb: () => ({
        db: dbOf(pglite),
        dialect: new PGliteDialect({ pglite }),
        close: async () => {},
      }),
    }));
    vi.stubEnv("BASE_URL", config.baseUrl); // vitest sets "/"
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${TODAY}T12:00:00Z`) });
    vi.spyOn(console, "log").mockImplementation(() => {});
    await import("../src/cli/seed-qa.js");
    expect(await annualFilings(pglite)).toEqual(asSeeded);
  });

  it("registers the time zone and the field key of the config it was given", async () => {
    await seed(await copyOfSeeded());
    // The modules of the process that seeded: no reset since.
    const { appTz } = await import("../src/payroll/run-dates.js");
    const { fieldKey } = await import("../src/crypto/field-encryption.js");
    expect(appTz()).toBe(config.appTz);
    expect(fieldKey() === config.encryptionKey).toBe(true);
  });
});

describe("PAY-304 the seed stores what a process with the app's registrations stores", () => {
  const all: Registered = "time zone and field key";

  it("2025 W-2s given out by the backfill: the same annual filings with nothing registered", async () => {
    const [alone, withApp] = [await copyOfSeeded(), await copyOfSeeded()];
    for (const pglite of [alone, withApp]) {
      await giveW2s(pglite, "backfill");
      await blankWorksheets(pglite);
    }
    await expectSeedsAgain(withApp, all);
    await expectSeedsAgain(alone, "nothing", await annualFilings(withApp));
  });

  it.each<[string, string | null]>([
    ["a readable EIN", null],
    ["an EIN that does not decrypt", `enc:v1:${"A".repeat(60)}`],
  ])(
    "guard: %s: the field key changes neither the worksheets nor the block codes",
    async (_, ein) => {
      const codes: string[][] = [];
      for (const registered of ["time zone", all] as const) {
        const pglite = await copyOfSeeded();
        if (ein) await pglite.query("UPDATE company SET ein = $1", [ein]);
        await giveW2s(pglite, "backfill");
        await blankWorksheets(pglite);
        await expectSeedsAgain(pglite, registered);
        // Read by the app afterwards, which always has the key.
        await startProcess(all);
        const { yearW2BlockCodes } = await import("../src/filings/annual.js");
        codes.push(await yearW2BlockCodes(dbOf(pglite), 2025));
      }
      const expected = ein ? ["ein_unreadable"] : [];
      expect(codes).toEqual([expected, expected]);
    },
  );
});
