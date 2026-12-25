/**
 * PAY-304 item 3, PR 1 (box c, the employer's name and address, as given and
 * as filed: the reading side) — test helpers of the independent test author.
 * Fail-first: written against bfd303a (v1.41.0). Test-only; the implementer
 * may not edit this file. Synthetic data only (EIN prefix 00, never issued;
 * employees without an SSN).
 *
 * Published method: 2026 General Instructions for Forms W-2 and W-3,
 * https://www.irs.gov/instructions/iw2w3 — an error found after the W-2 went
 * to the employee and before Copy A went to SSA: a new W-2 marked CORRECTED.
 * A move or a rename is no error. No amount depends on box c.
 *
 * Contract (pay-304-item3-rulings.md, which win; pay-304-item3-design.md):
 *  - The history of box c is the audit log: every `company.update` event has
 *    legalName and address before and after. A marked save (PR 2) adds
 *    after.employerChange with the reasons, { name?, address? }: wrong|changed.
 *  - The figures of a W-2 have the optional key
 *      employer: { name, address: { line1, line2?, city, state, zip, country } | null }
 *    only while box c is not the original: the value before the first marked
 *    save, or the value on file when there is none.
 *  - Ruling 17: a copy without the key, given before an UNMARKED change that
 *    is not formatting only, is not known: it prints what Copy D prints, has
 *    employerNotKnown: true, and is never corrected by itself.
 *
 * Nothing in PR 1 writes a mark. `save` leaves what a profile save leaves: the
 * company row and the audit event. The first test of
 * pay-304e-employer-history.test.ts compares it with the real route.
 *
 * Amounts: reset304e registers an afterEach that compares boxes 1-6, 16 and
 * 17, the W-3 worksheet and its hash with the auditor's own figures, and every
 * deposit, 941 and 940 row with the row at the start. Every PDF is compared as
 * a whole, so a wrong amount on a form fails the same assertion as box c.
 */

import { createHash } from "node:crypto";
import { afterEach, expect, vi } from "vitest";
import { annualTick } from "../src/payroll/scheduler.js";
import { pageContent, pdfLib, shownStrings } from "./annual-w2-corrected-harness.js";
import { type Env222, run } from "./pay-222-harness.js";
import { consoleOf } from "./pay-222-p2-pr1-harness.js";
import {
  copyD,
  mails,
  noLogin,
  online,
  openFiling,
  packet,
  pdf,
  w2Row,
  w3Url,
} from "./pay-222-p2-pr2-harness.js";
import { expFrozen, type Frozen, frozenRows, furnRows, type Ids } from "./pay-223-harness.js";
import { filedRows, insertFiling } from "./pay-236-harness.js";
import { digits, EIN_A, givePaper, hashOf, myW2, versionD } from "./pay-299-harness.js";
import {
  ADDRESS_OLD,
  boot299b,
  filingId,
  NAME,
  postFile,
  reset299b,
  setClock,
} from "./pay-299b-harness.js";
import {
  packetOf,
  plain,
  type Printed,
  rowsOf,
  w2Pages,
  w3Hash,
  w3Page,
} from "./pay-304b-harness.js";
import { insertRuns } from "./w2-state-harness.js";
import {
  apiLines,
  boxStrings,
  canonicalSha,
  expBoxes,
  expLines,
  expW3,
  type FxRun,
  st,
} from "./w2-state-oracle.js";

// ------------------------------------------------------------------ box c

export interface Address {
  line1: string;
  line2?: string;
  city: string;
  state: string;
  zip: string;
  country: string;
}
export interface BoxC {
  name: string;
  address: Address | null;
}
const MOVED = {
  line1: "22 Moved Road",
  line2: "Suite 5",
  city: "Peoria",
  state: "IL",
  zip: "61602",
  country: "US",
};
const THIRD = { ...ADDRESS_OLD, line1: "333 Third Street", city: "Chicago", zip: "60601" };
const RENAMED = "Renamed Fixture Inc";

/** Every box c of these tests, by a short label. A is on file at the start. */
export const BOX = {
  A: { name: NAME, address: ADDRESS_OLD },
  B: { name: NAME, address: MOVED },
  C: { name: NAME, address: THIRD },
  N: { name: RENAMED, address: ADDRESS_OLD },
  NB: { name: RENAMED, address: MOVED },
  /** No address on file. */
  none: { name: NAME, address: null },
  /** A, written in another way. */
  a: {
    name: "EXAMPLE  corp",
    address: { ...ADDRESS_OLD, line1: "1  FIXTURE way", city: "springfield" },
  },
} satisfies Record<string, BoxC>;
export type Label = keyof typeof BOX;

/** What box c prints, line by line. */
export const boxLines = ({ name, address: a }: BoxC): string[] => [
  name,
  ...(a ? [a.line1, ...(a.line2 ? [a.line2] : []), `${a.city}, ${a.state} ${a.zip}`] : []),
];

// ------------------------------------------------------------------ people

export interface Person {
  employeeId: number;
  name: string;
  runs: FxRun[];
  /** The runs before an amount changed. */
  was?: FxRun[];
  ids: Ids;
  printed: Printed;
  session?: Record<string, string>;
  userId?: string;
}
export const NY_RUN = run("2026-03", st("NY"));
export const NY_RUN_2025 = run("2025-03", st("NY"));

let cast: Person[] = [];
let baseline: { year: number; rows: string[] } | null = null;

type Extra = Partial<Pick<Person, "ids" | "printed">>;
const NEW_YORK = {
  ids: { NY: { source: "ein_default" } } as Ids,
  printed: { NY: digits(EIN_A) } as Printed,
};
/** Put someone made by the test itself on the year's list. */
export function join(p: Omit<Person, "ids" | "printed">, extra: Extra = {}): Person {
  const person = { ...NEW_YORK, ...extra, ...p };
  cast.push(person);
  return person;
}
/** Gets the W-2 on paper; no login, so no mail. */
export async function paper(
  env: Env222,
  name: string,
  runs: FxRun[] = [NY_RUN],
  extra: Extra = {},
): Promise<Person> {
  return join({ employeeId: await noLogin(env, name, runs), name, runs }, extra);
}
/** Agreed to get the W-2 online: the daily job posts it. */
export async function onl(
  env: Env222,
  name: string,
  runs: FxRun[] = [NY_RUN],
  extra: Extra = {},
): Promise<Person> {
  const p = await online(env, name, runs);
  await touch(env);
  return join({ ...p, name, runs }, extra);
}

/** One more run in June: +$1,000.00 wages, +$25.00 New York tax. */
export const JUNE = run("2026-06", st("NY"), 2_500, { grossCents: 100_000 });
export async function moreWages(env: Env222, p: Person): Promise<void> {
  await insertRuns(env, p.employeeId, [JUNE]);
  p.was = p.runs;
  p.runs = [...p.runs, JUNE];
}
export async function voidJune(env: Env222, p: Person): Promise<void> {
  await env.t.pglite.query(
    `UPDATE payroll_runs SET status = 'void', voided_at = now(), void_reason = 'synthetic'
      WHERE employee_id = $1 AND pay_date = $2`,
    [p.employeeId, JUNE.payDate],
  );
  p.was = p.runs;
  p.runs = p.runs.filter((r) => r !== JUNE);
}

// ------------------------------------------------------------------ boot, reset, clock

/** boot299b; furnished_at follows the faked clock too. */
export async function boot304e(logs: string[] = []): Promise<Env222> {
  const env = await boot299b(logs);
  await env.t.pglite.exec(`
    CREATE FUNCTION pay304e_at() RETURNS trigger AS $$
    BEGIN
      IF NEW.furnished_at = now() THEN
        NEW.furnished_at := (SELECT c.now FROM pay299b_clock c LIMIT 1);
      END IF;
      RETURN NEW;
    END $$ LANGUAGE plpgsql;
    CREATE TRIGGER pay304e_at BEFORE INSERT ON w2_furnishings
      FOR EACH ROW EXECUTE FUNCTION pay304e_at();`);
  return env;
}

export const touch = (env: Env222) => setClock(env, new Date().toISOString());
/** One hour later. Every step below starts with it, so no two steps share an instant. */
export const step = (env: Env222) => setClock(env, new Date(Date.now() + 3_600_000).toISOString());
export const goTo = (env: Env222, iso: string) => setClock(env, iso);
export const localDay = (): string => new Date().toISOString().slice(0, 10);

/** A on file since before the log starts; three deposits, four 941s and two 940s. */
export async function reset304e(env: Env222): Promise<void> {
  await reset299b(env);
  cast = [];
  baseline = null;
  await env.t.pglite.exec(`
    INSERT INTO tax_deposits (jurisdiction, period_start, amount, due_date, status, deposited_on)
    VALUES ('federal', '2026-03-01', '1394.15', '2026-04-15', 'deposited', '2026-04-14'),
           ('NY', '2026-03-01', '187.31', '2026-04-30', 'overdue', NULL),
           ('federal', '2026-12-01', '12.34', '2027-01-15', 'pending', NULL)`);
  for (const quarter of [1, 2, 3, 4]) {
    await insertFiling(env as never, { year: 2026, formType: "941", quarter });
  }
  // The daily job makes the 940 of a year with wages; made here, it is there from the start.
  for (const year of [2025, 2026]) await insertFiling(env as never, { year, formType: "940" });
  await env.t.pglite.exec("SELECT setval('tax_filings_id_seq', 500)");
  await step(env);
}

// ------------------------------------------------------------------ no amount moves

const other = async (env: Env222): Promise<string[]> => {
  const { rows } = await env.t.pglite.query<{ id: number }>(
    "SELECT id FROM tax_filings WHERE form_type <> 'w2_w3' ORDER BY id",
  );
  for (const { id } of rows) await openFiling(env, id); // refreshes an unfiled worksheet
  const filings = await rowsOf(env, "tax_filings", ["updated_at"]);
  return [...(await rowsOf(env, "tax_deposits")), ...filings.filter((r) => !r.includes('"w2_w3"'))];
};
/** Taken at the first step, when the wages are in. */
export async function start(env: Env222): Promise<void> {
  if (baseline === null) baseline = { year: 2026, rows: await other(env) };
}
const paidIn = (year: number) =>
  cast.filter((p) => p.runs.some((r) => r.payDate.startsWith(`${year}-`)));

/** Boxes 1-6, 16 and 17, the W-3 and its hash; the deposits, 941s and 940. */
export async function sameAmounts(env: Env222): Promise<void> {
  if (baseline === null) throw new Error("no step ran");
  await touch(env);
  for (const year of [2025, 2026]) {
    const people = paidIn(year);
    if (people.length === 0) continue;
    for (const p of people) {
      const row = await w2Row(env, p.employeeId, year);
      const want = boxStrings(expBoxes(p.runs, year));
      expect(row).toEqual(expect.objectContaining(want));
      if (year < 2026) continue;
      const lines = (row.stateLines as Record<string, unknown>[]).map(
        ({ stateIdSource: _s, ...l }) => l,
      );
      expect(lines).toEqual(
        apiLines(expLines(p.runs, year), {}).map(({ stateIdSource: _s, ...l }) => l),
      );
    }
    const { worksheet, worksheetHash } = await openFiling(env, await filingId(env, year));
    expect(worksheetHash).toBe(w3Hash(people, year));
    if (year >= 2026) {
      expect(worksheet).toEqual(
        expW3(
          year,
          people.map((p) => ({ runs: p.runs })),
        ),
      );
    }
  }
  expect(await other(env)).toEqual(baseline.rows);
}
/** Call once per file: 0.00 change after every test. */
export function noAmountMoves(env: () => Env222): void {
  afterEach(async () => sameAmounts(env()));
}
/** A test that changes an amount on purpose: the 941 and 940 follow it. */
export async function newBaseline(env: Env222): Promise<void> {
  const before = baseline?.rows.filter((r) => r.includes('"eftps_confirmation"'));
  baseline = { year: 2026, rows: await other(env) };
  const now = baseline.rows.filter((r) => r.includes('"eftps_confirmation"'));
  if (before) expect(now).toEqual(before);
}

// ------------------------------------------------------------------ saves

export interface Reasons {
  name?: "wrong" | "changed";
  address?: "wrong" | "changed";
}
/** company.legal_name and company.address, past the page: no event. */
export async function sqlBox(env: Env222, box: BoxC): Promise<void> {
  await env.t.pglite.query("UPDATE company SET legal_name = $1, address = $2::jsonb", [
    box.name,
    box.address === null ? null : JSON.stringify(box.address),
  ]);
}
export async function onFile(env: Env222): Promise<{ legalName: string; address: unknown }> {
  const { rows } = await env.t.pglite.query<{ legalName: string; address: unknown }>(
    'SELECT legal_name AS "legalName", address FROM company',
  );
  return rows[0] as { legalName: string; address: unknown };
}
type Query = (text: string, params?: unknown[]) => Promise<unknown>;
/** The event of a save; no `reasons` = unmarked (v1.41.0, or PR 1 alone). */
export async function insertEvent(
  env: Env222,
  e: { before: object; after: object; reasons?: Reasons | undefined; at?: string },
  q: Query = env.t.pglite.query.bind(env.t.pglite) as Query,
): Promise<void> {
  await q(
    `INSERT INTO audit_events (actor_id, action, entity, entity_id, before, after, created_at)
     VALUES ('synthetic', 'company.update', 'company', $1, $2::jsonb, $3::jsonb, $4)`,
    [
      String(env.companyId),
      JSON.stringify(e.before),
      JSON.stringify({
        ...e.after,
        ...(e.reasons === undefined ? {} : { employerChange: e.reasons }),
      }),
      e.at ?? new Date().toISOString(),
    ],
  );
}
export const asSaved = (box: BoxC) => ({ legalName: box.name, address: box.address });

/** What a profile save leaves. `reasons` = a marked save; {} = marked, nothing asked. */
export async function save(
  env: Env222,
  to: Label | BoxC,
  reasons?: Reasons,
  q: Query = env.t.pglite.query.bind(env.t.pglite) as Query,
): Promise<void> {
  const box = typeof to === "string" ? BOX[to] : to;
  const found = (await q('SELECT legal_name AS "legalName", address FROM company')) as {
    rows: object[];
  };
  await q("UPDATE company SET legal_name = $1, address = $2::jsonb", [
    box.name,
    box.address === null ? null : JSON.stringify(box.address),
  ]);
  await insertEvent(env, { before: found.rows[0] as object, after: asSaved(box), reasons }, q);
}
/** One hour later: save. */
export async function change(env: Env222, to: Label | BoxC, reasons?: Reasons): Promise<void> {
  await start(env);
  await step(env);
  await save(env, to, reasons);
}

// ------------------------------------------------------------------ giving W-2s

/** One run of the daily job; no part of it may fail. */
export async function daily(env: Env222): Promise<void> {
  await start(env);
  await step(env);
  const lines = await consoleOf(() => annualTick(env.deps));
  expect(lines.filter((l) => /fail(ed|ure)?\b(?!"?:\s*0)/i.test(l))).toEqual([]);
  await touch(env);
}
/** Print the packet and record it as handed over; what the packet showed. */
export async function hand(env: Env222, p: Person, year = 2026): Promise<string> {
  await start(env);
  await step(env);
  const shown = await prints(env, "packet", p, { year });
  await givePaper(env, p.employeeId, year);
  return shown;
}

// ------------------------------------------------------------------ what the forms show

/** All the places that print box c of one employee's W-2. */
export type Place = "packet" | "copy D" | "download" | `version ${number}` | `my version ${number}`;

const withBox = (page: string[], box: BoxC): string[] => {
  const at = page.indexOf(NAME);
  if (at < 0) throw new Error("the oracle page has no employer");
  return [...page.slice(0, at), ...boxLines(box), ...page.slice(at + boxLines(BOX.A).length)];
};
export interface Look {
  year?: number;
  ein?: string;
  /** Boxes besides BOX, by label. */
  more?: Record<string, BoxC>;
}

const readStreams = new Map<string, string[]>();
/** The strings of one stream. The printed parts are the same on every form, so each is read once. */
// biome-ignore lint/suspicious/noExplicitAny: pdf-lib objects (see pdfLib)
function stringsOf(stream: any): string[] {
  const raw = stream.getContents() as Uint8Array;
  const key = `${createHash("sha256").update(raw).digest("hex")} ${stream.dict.toString()}`;
  let strings = readStreams.get(key);
  if (strings === undefined) {
    const plainBytes =
      stream instanceof pdfLib.PDFRawStream ? pdfLib.decodePDFRawStream(stream).decode() : raw;
    strings = shownStrings(Buffer.from(plainBytes).toString("latin1")).filter((s) => s !== "");
    readStreams.set(key, strings);
  }
  return strings;
}

/**
 * What `form` (pay-304b-harness.ts) reads from a PDF, from one parse in place
 * of two: the strings of its filled pages, and whether a page says CORRECTED.
 */
export async function readForm(env: Env222, url: string, headers = env.admin) {
  const res = await pdf(env, url, headers);
  expect(res.statusCode, `${url} ${res.body.slice(0, 160)}`).toBe(200);
  const doc = await pdfLib.PDFDocument.load(res.rawPayload);
  const pages: string[][] = [];
  let corrected = false;
  for (let i = 0; i < doc.getPageCount(); i += 1) {
    const page: string[] = [];
    const seen = new Set<unknown>();
    // biome-ignore lint/suspicious/noExplicitAny: pdf-lib objects (see pdfLib)
    const walk = (resources: any) => {
      for (const [, ref] of resources?.lookup(pdfLib.PDFName.of("XObject"))?.entries() ?? []) {
        const s = doc.context.lookup(ref);
        if (seen.has(s) || !s || typeof s.getContents !== "function") continue;
        seen.add(s);
        page.push(...stringsOf(s));
        walk(s.dict.lookup(pdfLib.PDFName.of("Resources")));
      }
    };
    walk(doc.getPage(i).node.Resources());
    if (page.length > 0) pages.push(page);
    corrected ||= shownStrings(pageContent(doc, i)).some((s) => s.trim() === "CORRECTED");
  }
  return { pages, corrected };
}

/** The label of the box c on a whole expected form; the pages when nothing fits. */
function labelOf(
  got: { pages: string[][]; corrected: boolean },
  expected: (box: BoxC) => { was: string; pages: string[][] }[],
  o: Look,
): string {
  const same = (a: string[][], b: string[][]) => JSON.stringify(a) === JSON.stringify(b);
  for (const [label, box] of Object.entries({ ...BOX, ...o.more })) {
    for (const { was, pages } of expected(box)) {
      if (same(got.pages, pages)) return `${was}${label}${got.corrected ? " CORRECTED" : ""}`;
    }
  }
  return JSON.stringify(got);
}

/** What one form of `p` shows: the label of its box c, "old " with the earlier amounts, CORRECTED. */
export async function prints(env: Env222, place: Place, p: Person, o: Look = {}): Promise<string> {
  const year = o.year ?? 2026;
  const [, mine, n] = /^(my )?version (\d+)$/.exec(place) ?? [];
  const url =
    n !== undefined
      ? mine
        ? myW2(Number(n), year)
        : versionD(p.employeeId, Number(n), year)
      : place === "packet"
        ? packet(p.employeeId, year)
        : place === "copy D"
          ? copyD(p.employeeId, year)
          : myW2(undefined, year);
  const employee = place === "download" || mine !== undefined;
  const got = await readForm(env, url, employee ? (p.session as never) : env.admin);
  const isPacket = employee || place === "packet";
  return labelOf(
    got,
    (box) =>
      [{ was: "", runs: p.runs }, ...(p.was ? [{ was: "old ", runs: p.was }] : [])].map(
        ({ was, runs }) => {
          const pages = w2Pages({ ...p, runs }, o.ein ?? EIN_A, p.printed, year).map((page) =>
            withBox(page, box),
          );
          return { was, pages: isPacket ? packetOf(pages).pages : plain(pages).pages };
        },
      ),
    o,
  );
}

/** Boxes e to g and every amount of the W-3 (2026). */
export async function w3Prints(env: Env222, ids: Printed = {}, o: Look = {}): Promise<string> {
  const people = paidIn(2026);
  const only = { ...people[0]?.printed, ...ids };
  return labelOf(
    await readForm(env, w3Url()),
    (box) => [{ was: "", pages: [withBox(w3Page(people, o.ein ?? EIN_A, only), box)] }],
    o,
  );
}

// ------------------------------------------------------------------ what is stored

/** The `employer` key of a box c. */
export const keyOf = ({ name, address: a }: BoxC) => ({
  name,
  address: a && {
    line1: a.line1,
    ...(a.line2 ? { line2: a.line2 } : {}),
    city: a.city,
    state: a.state,
    zip: a.zip,
    country: a.country,
  },
});
export type Figures304e = Frozen & { employer?: unknown };

/** The hash with the key inside it; without the key, today's hash. */
export function hashWith(employeeId: number, year: number, f: Figures304e): string {
  const { employer, ...rest } = f;
  if (employer === undefined) return hashOf(employeeId, year, rest);
  const boxes = {
    employeeId,
    taxYear: year,
    box1: f.box1Cents,
    box2: f.box2Cents,
    box3: f.box3Cents,
    box4: f.box4Cents,
    box5: f.box5Cents,
    box6: f.box6Cents,
    employer,
  };
  if (year < 2026) return canonicalSha({ v: 1, ...boxes });
  return canonicalSha({
    v: 2,
    ...boxes,
    formCount: f.formCount,
    stateLines: f.stateLines.map((l) => ({
      state: l.state,
      form: l.form,
      row: l.row,
      box16: l.box16Cents,
      box17: l.box17Cents,
      stateIdSource: l.stateIdSource,
      stateIdDigest: l.stateIdDigest,
    })),
    localLines: [],
  });
}
/** The figures of `p`, with the key of `box`, or without one. */
export const figuresOf = (p: Person, box: BoxC | null, year = 2026, runs = p.runs): Figures304e => {
  const f = expFrozen(runs, year, p.ids);
  return box === null ? f : { ...f, employer: keyOf(box) };
};

/** "no key" or the label of the key that `figures` has; the hash must cover it. */
function keyLabel(p: Person, year: number, hash: string, figures: unknown): string {
  for (const [was, runs] of [["", p.runs] as const, ["old ", p.was ?? p.runs] as const]) {
    for (const [label, box] of [["no key", null] as const, ...Object.entries(BOX)]) {
      const want = figuresOf(p, box, year, [...runs]);
      if (hash !== hashWith(p.employeeId, year, want)) continue;
      expect(figures, "the stored figures are what the hash covers").toEqual(want);
      return `${was}${label}`;
    }
  }
  return `unexpected figures ${JSON.stringify(figures)}`;
}

/** Every copy given to `p`, in order: "method key [CORRECTED]". */
export async function given(env: Env222, p: Person, year = 2026): Promise<string[]> {
  const frozen = await frozenRows(env as never, p.employeeId);
  return (await furnRows(env as never, p.employeeId, year)).map((r) => {
    const f = frozen.find((x) => x.tax_year === year && x.boxes_hash === r.boxes_hash);
    const label = f ? keyLabel(p, year, r.boxes_hash, f.figures) : "unfrozen";
    return `${r.method} ${label}${r.corrected ? " CORRECTED" : ""}`;
  });
}
/** Every figure as filed: "revision key", one per W-2. */
export async function filedKeys(env: Env222, id: number): Promise<string[]> {
  return (await filedRows(env as never, id)).map((r) => {
    const p = cast.find((x) => x.employeeId === r.employee_id) as Person;
    return `${r.revision} ${keyLabel(p, r.tax_year, r.boxes_hash, r.figures)}`;
  });
}

/** The flag is `true` or absent; any other value stops the test. */
function flag(o: Record<string, unknown>): boolean {
  if (!("employerNotKnown" in o)) return false;
  expect(o.employerNotKnown).toBe(true);
  return true;
}
type Versions = (Record<string, unknown> & { current: boolean })[];
/** The admin list row: corrected, still owed, not known; per version not known, and which is current. */
export async function listed(env: Env222, p: Person, year = 2026) {
  const row = await w2Row(env, p.employeeId, year);
  const versions = row.versions as Versions;
  return {
    blocked: row.blocked,
    corrected: row.corrected,
    owed: row.correctionToFurnish,
    notKnown: flag(row),
    versions: versions.map(flag),
    current: versions.findIndex((v) => v.current) + 1,
  };
}
/** A W-2 that stands: no mark, nothing owed, version 1 is the current one. */
export const stands = (notKnown = false) => ({
  blocked: false,
  corrected: false,
  owed: false,
  notKnown,
  versions: [notKnown],
  current: 1,
});
/** The employee's own list: per version, not known. */
export async function myVersions(env: Env222, p: Person, year = 2026): Promise<boolean[]> {
  const res = await env.t.app.inject({
    method: "GET",
    url: "/api/my/w2",
    headers: p.session as never,
  });
  expect(res.statusCode, res.body).toBe(200);
  const { w2s } = res.json() as { w2s: { year: number; versions: Versions }[] };
  return (w2s.find((w) => w.year === year)?.versions ?? []).map(flag);
}
export const changedMails = async (env: Env222, p: Person): Promise<number> =>
  (await mails(env, p.userId as string, "w2_changed")).length;

// ------------------------------------------------------------------ filing

/** Mark the year filed on `filedOn`, one hour from now. Returns the filing's id. */
export async function fileOn(env: Env222, filedOn: string, year = 2026): Promise<number> {
  await start(env);
  await step(env);
  const id = await filingId(env, year);
  const res = await postFile(env, id, filedOn);
  expect(res.statusCode, res.body).toBe(200);
  return id;
}
/** The filing page says that box c as filed is not known. */
export async function filedNotKnown(env: Env222, id: number): Promise<boolean> {
  const res = await env.t.app.inject({
    method: "GET",
    url: `/api/admin/tax-filings/${id}`,
    headers: env.admin,
  });
  expect(res.statusCode, res.body).toBe(200);
  return flag(res.json() as Record<string, unknown>);
}
/** `w2EmployerAsFiled` of the filing's audit event. */
export async function filedAudit(env: Env222, id: number): Promise<unknown> {
  const { rows } = await env.t.pglite.query<{ v: unknown }>(
    `SELECT after -> 'w2EmployerAsFiled' AS v FROM audit_events
      WHERE action = 'tax_filing.file' AND entity_id = $1`,
    [String(id)],
  );
  expect(rows).toHaveLength(1);
  return rows[0]?.v ?? null;
}

export const isFaked = () => vi.isFakeTimers();

// ------------------------------------------------------------------ interleaving

type Client = { query: Query };

/** `other` runs just before the first statement that locks the company row. */
export async function beforeCompanyLock<T>(
  env: Env222,
  other: (q: Query) => Promise<void>,
  fn: () => Promise<T>,
): Promise<{ result: T; ran: boolean }> {
  const pg = env.t.pglite as unknown as {
    transaction: (cb: (c: Client) => Promise<unknown>) => Promise<unknown>;
  };
  const orig = pg.transaction;
  let ran = false;
  const hooked = (client: Client) =>
    new Proxy(client, {
      get(target, prop) {
        const v = Reflect.get(target, prop) as unknown;
        if (typeof v !== "function") return v;
        const bound = (v as (...a: unknown[]) => Promise<unknown>).bind(target);
        if (prop !== "query") return bound;
        return async (...args: unknown[]) => {
          const text = String(args[0]).toLowerCase().replaceAll('"', "");
          if (!ran && /from company\b[\s\S]*for (share|update)/.test(text)) {
            ran = true;
            await other(bound as Query);
          }
          return bound(...args);
        };
      },
    });
  pg.transaction = (cb) => orig.call(pg, (client) => cb(hooked(client)));
  try {
    return { result: await fn(), ran };
  } finally {
    pg.transaction = orig;
  }
}
