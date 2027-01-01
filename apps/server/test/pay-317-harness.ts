/**
 * PAY-317 M1 (print a W-2 as it was filed, and record that copy as given) —
 * helpers of the independent test author. Fail-first: written against
 * 4fd4d734, before the change. Test-only; the implementer may not edit this
 * file. Synthetic data only (SSN area 900, EIN prefix 00, never issued).
 *
 * Published method, tax year 2026: 2026 General Instructions for Forms W-2 and
 * W-3, https://www.irs.gov/pub/irs-pdf/iw2w3.pdf (p. 28: an error found after
 * the W-2 went to the employee and before Copy A went to SSA needs a new W-2
 * marked CORRECTED; after the filing, a Form W-2c), and 26 CFR 31.6051-1.
 * Social Security 6.2% and Medicare 1.45% (Pub 15).
 *
 * Contract: pay-317-m1-server-contract.md; the numbers of the tests are those
 * of its sections 6, 8 and 10. The federal rulings F1 to F9 win over the first two.
 *
 * Amounts, by hand:
 *   MARCH         box 1 5,123.47  box 2   611.29  box 4 317.66  box 6  74.29
 *   MARCH + JUNE  box 1 6,123.47  box 2 1,222.58  box 4 379.66  box 6  88.79
 *   + AUGUST      box 1 8,123.47
 * F = the figures as filed, T = those of now. The days: copies given on the
 * 8th, filed on January 12, 2027, JUNE added on the 14th, printed on the 15th,
 * daily runs on the 21st and 22nd.
 */

import { expect } from "vitest";
import { login, sessionHeader, TEST_PASSWORD } from "./flow-helpers.js";
import { ADDRESS, type Env222, readablePii, run, SSN, TX } from "./pay-222-harness.js";
import { advanceClock } from "./pay-222-p2-pr1-harness.js";
import { copyD, packet, pdf } from "./pay-222-p2-pr2-harness.js";
import {
  expCopyD,
  expFrozen,
  expPacket,
  type FRow,
  furnRows,
  type Identity,
  markedOf,
  markedPages,
  pageStrings,
} from "./pay-223-harness.js";
import { EIN_A, versionD } from "./pay-299-harness.js";
import { clearMail, notifiedYear } from "./pay-295-harness.js";
import { BOX, type BoxC, boxLines } from "./pay-304e-harness.js";
import {
  addRuns,
  electronic,
  fileIt,
  goTo,
  iso,
  JUNE,
  MARCH,
  onPaper,
  type Person,
  reset316,
  theList,
} from "./pay-316-harness.js";
import { bootAdmins } from "./pay-316-pr2-harness.js";
import type { FxRun } from "./w2-state-oracle.js";

export const AUGUST = run("2026-08", TX, 0, { grossCents: 200_000 });
export const TEXT_VERSION = 1;

// ------------------------------------------------------------------ boot and reset

export interface Env317 extends Env222 {
  /** The session of a second admin. */
  admin2: Record<string, string>;
}

/** Two admins; created_at of a copy given and of an email follow the faked clock too. */
export async function boot317(logs: string[] = []): Promise<Env317> {
  const env = await bootAdmins(logs);
  advanceClock();
  const { sessionCookie } = await login(env.t, "pay316-b@example.com", TEST_PASSWORD);
  await env.t.pglite.exec(`
    CREATE FUNCTION pay317_at() RETURNS trigger AS $$
    BEGIN
      IF NEW.created_at = now() THEN
        NEW.created_at := (SELECT c.now FROM pay299b_clock c LIMIT 1);
      END IF;
      RETURN NEW;
    END $$ LANGUAGE plpgsql;
    CREATE TRIGGER pay317_at BEFORE INSERT ON w2_furnishings
      FOR EACH ROW EXECUTE FUNCTION pay317_at();
    CREATE TRIGGER pay317_at BEFORE INSERT ON email_outbox
      FOR EACH ROW EXECUTE FUNCTION pay317_at();`);
  return { ...env, admin2: sessionHeader(sessionCookie) };
}
export const reset317 = (env: Env222): Promise<void> => reset316(env);

// ------------------------------------------------------------------ people

/** On the electronic channel, with an SSN and a home address. */
export async function ann(
  env: Env222,
  runs: readonly FxRun[] = [MARCH],
  name = "Ann Online",
): Promise<Person> {
  const p = await electronic(env, name, runs);
  await readablePii(env, p.employeeId);
  return p;
}
/** On paper, with an SSN and a home address; can still agree. */
export async function pat(
  env: Env222,
  runs: readonly FxRun[] = [MARCH],
  name = "Pat Paper",
): Promise<Person> {
  const p = await onPaper(env, name, runs);
  await readablePii(env, p.employeeId);
  return p;
}
export const PEOPLE = [
  ["electronic", ann],
  ["on paper", pat],
] as const;

/** Filed on the 12th, `later` added on the 14th; it is the 15th and there is no mail. */
export async function filedThen(
  env: Env222,
  p: Person,
  later: readonly FxRun[] = [JUNE],
  filing: (env: Env222) => Promise<number> = fileIt,
): Promise<number> {
  const id = await filing(env);
  await goTo(env, 14);
  await addRuns(env, p, later);
  await goTo(env, 15);
  await clearMail(env);
  return id;
}
/** Ann, F = 5,123.47 and T = 6,123.47, on the 15th. `notified`: the year's notices went out. */
export async function annDiffers(env: Env222, notified = true): Promise<Person> {
  const p = await ann(env);
  if (notified) await notifiedYear(env);
  await filedThen(env, p);
  return p;
}

// ------------------------------------------------------------------ the questions

/** The codes asked, in the order of the contract (4.4). */
export const askOf = (
  o: { lines?: boolean; blank?: readonly string[]; employer?: boolean } = {},
): string[] => [
  "same_figures",
  ...(o.lines ? ["state_lines_same"] : []),
  "no_other_state",
  "nothing_in_7_to_14",
  "nothing_in_18_to_20",
  ...(o.blank ?? []).map((s) => `blank_number:${s}`),
  ...(o.employer ? ["employer_same"] : []),
];
/** Of a W-2 without a state line, as in Texas. */
export const ASK = askOf();

// ------------------------------------------------------------------ the routes

let client = 0;
/** One request from its own client address, unless `ip` is given. */
export function request(
  env: Env222,
  method: "GET" | "POST",
  url: string,
  o: { headers?: Record<string, string>; body?: unknown; ip?: string } = {},
) {
  client += 1;
  const ip = o.ip ?? `10.31.${Math.floor(client / 250)}.${(client % 250) + 1}`;
  return env.t.app.inject({
    method,
    url,
    headers: { ...(o.headers ?? env.admin), "x-forwarded-for": ip },
    remoteAddress: ip,
    ...(o.body === undefined ? {} : { payload: o.body as Record<string, unknown> }),
  });
}
export type Res = Awaited<ReturnType<typeof request>>;

type Id = { employeeId: number | string };
const base = (p: Id) => `/api/admin/annual-forms/w2/${p.employeeId}/as-filed`;
export const urls = {
  details: (p: Id, year: number | string = 2026) => `${base(p)}?year=${year}`,
  prints: (p: Id, year: number | string = 2026) => `${base(p)}/prints?year=${year}`,
  link: (p: Id, print: number | string, year: number | string = 2026) =>
    `${base(p)}/print-packet?year=${year}&print=${print}`,
  given: (p: Id, year: number | string = 2026) => `${base(p)}/given-on-paper?year=${year}`,
};
interface Opts {
  headers?: Record<string, string>;
  year?: number;
  ip?: string;
}
/** 2.1 */
export const details = (env: Env222, p: Person, o: Opts = {}) =>
  request(env, "GET", urls.details(p, o.year), o);
/** 2.2; the full set of a W-2 without a state line unless `confirmed` is given. */
export const confirm = (
  env: Env222,
  p: Person,
  body: Record<string, unknown> = {},
  o: Opts = {},
): Promise<Res> =>
  request(env, "POST", urls.prints(p, o.year), {
    ...o,
    body: { revision: 1, confirmed: ASK, textVersion: TEXT_VERSION, ...body },
  });
/** 2.3 */
export const openLink = (env: Env222, p: Person, print: number | string, o: Opts = {}) =>
  request(env, "GET", urls.link(p, print, o.year), o);
/** 2.4 */
export const markGiven = (
  env: Env222,
  p: Person,
  printId: unknown,
  handedOn: unknown,
  body: Record<string, unknown> = {},
  o: Opts = {},
): Promise<Res> =>
  request(env, "POST", urls.given(p, o.year), {
    ...o,
    body: {
      printId,
      handedOn,
      confirmed: ["copies_as_filed"],
      textVersion: TEXT_VERSION,
      ...body,
    },
  });

/** Status and body; "PDF" for a 200 that is one. */
export const said = (res: Res): [number, unknown] => {
  if (String(res.headers["content-type"]).startsWith("application/pdf")) {
    return [res.statusCode, "PDF"];
  }
  try {
    return [res.statusCode, res.json()];
  } catch {
    return [res.statusCode, res.body];
  }
};
export const errorOf = (res: Res): [number, unknown] => {
  const [status, body] = said(res);
  return [status, status < 400 ? "OK" : (body as { error?: unknown }).error];
};

/** Confirm the print; 201 with this mark. Returns the print's id. */
export async function printed(
  env: Env222,
  p: Person,
  o: { ask?: readonly string[]; corrected?: boolean; revision?: number } & Opts = {},
): Promise<number> {
  const { ask = ASK, corrected = false, revision = 1, ...opts } = o;
  const res = await confirm(env, p, { confirmed: ask, revision }, opts);
  expect(res.statusCode, `print: ${res.body}`).toBe(201);
  const body = res.json() as { printId: number; corrected: boolean };
  expect(body).toEqual({ printId: expect.any(Number), corrected });
  return body.printId;
}
/** Record the printed copy as given; 200 with this mark. */
export async function given(
  env: Env222,
  p: Person,
  printId: number,
  handedOn: string,
  corrected = false,
): Promise<void> {
  const res = await markGiven(env, p, printId, handedOn);
  expect(said(res), "mark").toEqual([200, { furnished: "paper", corrected }]);
}

// ------------------------------------------------------------------ a linked copy

export interface LinkOpts {
  handedOn?: string;
  corrected?: boolean;
  ask?: readonly string[];
  revision?: number;
  employerShown?: { name: string; address: unknown };
}
export interface Link {
  printId: number;
}
type Query = (text: string, params?: unknown[]) => Promise<unknown>;

/** One audit event of the contract (2.7), at the faked clock's time. Returns its id. */
export async function insertAudit(
  env: Env222,
  employeeId: number,
  action: string,
  after: Record<string, unknown>,
  q: Query = env.t.pglite.query.bind(env.t.pglite) as Query,
): Promise<number> {
  const { rows } = (await q(
    `INSERT INTO audit_events (actor_id, action, entity, entity_id, before, after, created_at)
     VALUES ($1, $2, 'employee', $3, NULL, $4::jsonb, $5) RETURNING id`,
    [env.admins.a, action, String(employeeId), JSON.stringify(after), new Date().toISOString()],
  )) as { rows: { id: number }[] };
  return Number(rows[0]?.id);
}
export const PRINTED = "w2_furnishing.printed_as_filed";
export const GIVEN = "w2_furnishing.given_as_filed";
export const REPRINTED = "w2_furnishing.reprinted_as_filed";

const today = () => new Date().toISOString().slice(0, 10);
export const printPayload = (o: LinkOpts = {}): Record<string, unknown> => ({
  taxYear: 2026,
  revision: o.revision ?? 1,
  corrected: o.corrected ?? false,
  addressAsOf: today(),
  confirmed: o.ask ?? ASK,
  textVersion: TEXT_VERSION,
  ...(o.employerShown ? { employerShown: o.employerShown } : {}),
});

/** Copy F's row and insert the paper_handed row of it; the furnishing's id. */
export async function insertPaperRow(
  env: Env222,
  p: Person,
  o: LinkOpts = {},
  q: Query = env.t.pglite.query.bind(env.t.pglite) as Query,
): Promise<number> {
  const key = [p.employeeId, o.revision ?? 1];
  await q(
    `INSERT INTO w2_furnished_figures
       (employee_id, tax_year, hash_version, boxes_hash, figures, box15_ciphertexts, source)
     SELECT employee_id, tax_year, hash_version, boxes_hash, figures, box15_ciphertexts, 'furnishing'
       FROM w2_filed_figures WHERE employee_id = $1 AND revision = $2
     ON CONFLICT DO NOTHING`,
    key,
  );
  const { rows } = (await q(
    `INSERT INTO w2_furnishings (employee_id, tax_year, boxes_hash, hash_version, corrected, method,
       actor_id, furnished_at, created_at)
     SELECT employee_id, tax_year, boxes_hash, hash_version, $3, 'paper_handed', $4, $5, $6
       FROM w2_filed_figures WHERE employee_id = $1 AND revision = $2 RETURNING id`,
    [
      ...key,
      o.corrected ?? false,
      env.admins.a,
      `${o.handedOn ?? today()}T11:00:00Z`,
      new Date().toISOString(),
    ],
  )) as { rows: { id: number }[] };
  const id = rows[0]?.id;
  if (id === undefined) throw new Error("the employee is not in this revision");
  return id;
}
/** What print and mark leave, by the contract's payloads: the reading side alone. */
export async function insertLink(
  env: Env222,
  p: Person,
  o: LinkOpts = {},
  q: Query = env.t.pglite.query.bind(env.t.pglite) as Query,
): Promise<Link> {
  const printId = await insertAudit(env, p.employeeId, PRINTED, printPayload(o), q);
  const furnishingId = await insertPaperRow(env, p, o, q);
  await insertAudit(
    env,
    p.employeeId,
    GIVEN,
    {
      taxYear: 2026,
      revision: o.revision ?? 1,
      furnishingId,
      printId,
      handedOn: o.handedOn ?? today(),
      confirmed: ["copies_as_filed"],
      textVersion: TEXT_VERSION,
    },
    q,
  );
  return { printId };
}

/**
 * How a test gets its linked copy. "inserted": rows and events by the
 * contract's payloads, so the reading side is tested without the routes.
 */
export const VIAS = ["inserted", "by the routes"] as const;
export type Via = (typeof VIAS)[number];
export async function linked(env: Env222, p: Person, via: Via, o: LinkOpts = {}): Promise<Link> {
  if (via === "inserted") return insertLink(env, p, o);
  const printId = await printed(env, p, {
    ask: o.ask ?? ASK,
    corrected: o.corrected ?? false,
    revision: o.revision ?? 1,
  });
  await given(env, p, printId, o.handedOn ?? today(), o.corrected ?? false);
  return { printId };
}

// ------------------------------------------------------------------ what is stored

const KEPT = ["email_outbox", "w2_furnishings", "w2_furnished_figures", "audit_events"];
async function kept(env: Env222, tables: readonly string[]): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {};
  for (const t of tables) {
    const { rows } = await env.t.pglite.query<{ j: string }>(
      `SELECT to_jsonb(x)::text AS j FROM ${t} x ORDER BY id`,
    );
    out[t] = rows.map((r) => r.j);
  }
  return out;
}
/** `fn` adds and changes no email, copy given, frozen figures or audit event. */
export async function nothing<T>(env: Env222, fn: () => Promise<T>): Promise<T> {
  const before = await kept(env, KEPT);
  const out = await fn();
  expect(await kept(env, KEPT), "nothing is written").toEqual(before);
  return out;
}
/** The answer is this one, and nothing is written. */
export async function refuses(
  env: Env222,
  act: () => Promise<Res>,
  status: number,
  body: unknown,
): Promise<void> {
  expect(said(await nothing(env, act))).toEqual([status, body]);
}
/** Details and print both answer 409 with this body, and nothing is written. */
export async function refusesBoth(
  env: Env222,
  p: Person,
  body: Record<string, unknown>,
  ask: readonly string[] = ASK,
  revision = 1,
): Promise<void> {
  await refuses(env, () => details(env, p), 409, body);
  await refuses(env, () => confirm(env, p, { confirmed: ask, revision }), 409, body);
}

export interface Event {
  id: number;
  actor_id: string;
  entity: string;
  entity_id: string;
  before: unknown;
  after: Record<string, unknown>;
}
export async function events(env: Env222, action: string, p?: Person): Promise<Event[]> {
  const { rows } = await env.t.pglite.query<Event>(
    `SELECT id::int AS id, actor_id, entity, entity_id, before, after FROM audit_events
      WHERE action = $1 AND ($2::text IS NULL OR entity_id = $2) ORDER BY id`,
    [action, p === undefined ? null : String(p.employeeId)],
  );
  return rows;
}
export const copiesOf = (env: Env222, p: Person): Promise<FRow[]> =>
  furnRows(env as never, p.employeeId, 2026);
export const methodsOf = async (env: Env222, p: Person): Promise<string[]> =>
  (await copiesOf(env, p)).map((r) => r.method);

/** The kinds of the emails about W-2s that `p` got: no other mail is left out. */
export async function w2Mails(env: Env222, p: Person): Promise<string[]> {
  const { rows } = await env.t.pglite.query<{ e: string }>(
    `SELECT event_type AS e FROM email_outbox
      WHERE user_id = $1 AND event_type LIKE 'w2\\_%' ORDER BY id`,
    [p.userId],
  );
  return rows.map((r) => r.e);
}

// ------------------------------------------------------------------ the list

export interface AsFiledEntry {
  employeeId: number;
  legalName: string;
  now: string;
  revision: number;
  canPrint: boolean;
  reason?: string;
  state?: string;
  /** The ordinary print packet is open for them; only when canPrint is false. */
  ordinary?: true;
  corrected?: boolean;
  /** They have a different W-2 from before the filing. */
  olderCopy?: true;
  ask?: string[];
  print?: { id: number; on: string; earliest: string; corrected: boolean };
}
export async function arrays(
  env: Env222,
  year = 2026,
): Promise<{ asFiled: AsFiledEntry[]; givenAsFiled: Record<string, unknown>[] }> {
  const body = (await theList(env, year)) as unknown as Record<string, unknown>;
  expect(Array.isArray(body.asFiled), "the list has asFiled").toBe(true);
  expect(Array.isArray(body.givenAsFiled), "the list has givenAsFiled").toBe(true);
  return body as never;
}
/** The employee's entry of `asFiled`; undefined without one. */
export const offered = async (env: Env222, p: Person): Promise<AsFiledEntry | undefined> =>
  (await arrays(env)).asFiled.find((e) => e.employeeId === p.employeeId);
export const recorded = async (env: Env222, p: Person) =>
  (await arrays(env)).givenAsFiled.find((e) => e.employeeId === p.employeeId);
/** An entry of `asFiled` that can be printed. */
export const canPrint = (p: Person, o: Partial<AsFiledEntry> = {}): AsFiledEntry => ({
  employeeId: p.employeeId,
  legalName: p.name,
  now: "differs",
  revision: 1,
  canPrint: true,
  corrected: false,
  ask: ASK,
  ...o,
});
/** One that can't. */
export const cannot = (p: Person, reason: string, o: Partial<AsFiledEntry> = {}): AsFiledEntry => ({
  employeeId: p.employeeId,
  legalName: p.name,
  now: "differs",
  revision: 1,
  canPrint: false,
  reason,
  ...o,
});
/** An entry of `givenAsFiled`. */
export const handed = (p: Person, on: string, o: Record<string, unknown> = {}) => ({
  employeeId: p.employeeId,
  legalName: p.name,
  noW2Now: false,
  on,
  corrected: false,
  differsNow: true,
  recordChanged: false,
  ...o,
});

// ------------------------------------------------------------------ what a PDF shows

export const HOME = [ADDRESS.line1, `${ADDRESS.city}, ${ADDRESS.state} ${ADDRESS.zip}`];
export interface Look {
  runs?: readonly FxRun[];
  name?: string;
  ssn?: string;
  ein?: string;
  /** Box f, line by line. */
  address?: readonly string[];
  box?: BoxC;
  /** Box 15 as printed, by state; a state without one is blank. */
  numbers?: Record<string, string | null>;
  corrected?: boolean;
}
const EMPLOYER = "\u0000employer";
function identity(p: Person, l: Look): Identity {
  const [first = "", ...last] = (l.name ?? p.name).split(" ");
  return {
    ssn: l.ssn ?? SSN,
    ein: l.ein ?? EIN_A,
    employer: EMPLOYER,
    control: String(p.employeeId),
    first,
    last: last.join(" "),
    address: [...(l.address ?? HOME)],
  };
}
const withBox = (pages: string[][], l: Look): string[][] =>
  pages.map((page) => page.flatMap((s) => (s === EMPLOYER ? boxLines(l.box ?? BOX.A) : [s])));
const figures = (l: Look) => expFrozen(l.runs ?? [MARCH], 2026);

/** Every string on every page of the employee packet (Copies B, C and 2), and the marked pages. */
export const packetLook = (p: Person, l: Look = {}) => {
  const f = figures(l);
  return {
    pages: withBox(expPacket(identity(p, l), f, l.numbers ?? {}), l),
    marked: l.corrected ? markedOf(f.formCount) : [],
  };
};
/** The same of Copy D, which is never marked. */
export const copyDLook = (p: Person, l: Look = {}) => ({
  pages: withBox(expCopyD(identity(p, l), figures(l), l.numbers ?? {}), l),
  marked: [],
});
export async function look(res: Res): Promise<{ pages: string[][]; marked: number[] }> {
  expect(said(res), "a PDF").toEqual([200, "PDF"]);
  return {
    pages: await pageStrings(res.rawPayload),
    marked: await markedPages(res.rawPayload),
  };
}
/** The four places a linked copy can be read, by name. `version`: its number. */
export const PLACES = {
  "the ordinary print packet": (env: Env222, p: Person) => pdf(env, packet(p.employeeId)),
  "the own download": (env: Env222, p: Person) => pdf(env, "/api/my/w2/2026/pdf", p.session),
} as const;
export const versionCopyD = (env: Env222, p: Person, version = 1) =>
  pdf(env, versionD(p.employeeId, version));
export const plainCopyD = (env: Env222, p: Person) => pdf(env, copyD(p.employeeId));

// ------------------------------------------------------------------ changes to an employee

export const SSN_NEW = "900-00-0039";
export const NAME_NEW = "Nora Renamed";
/** The employee asks and the owner approves, both now. */
export async function approved(
  env: Env222,
  p: Person,
  what: "legal_name" | "tax_id",
  value: string,
): Promise<void> {
  const payload =
    what === "tax_id"
      ? { taxId: value.replaceAll("-", "") }
      : { legalName: value, reason: "synthetic" };
  const asked = await request(env, "POST", "/api/change-requests", {
    headers: p.session,
    body: { requestType: what, payload, effectiveFrom: today() },
  });
  expect(asked.statusCode, asked.body).toBe(201);
  const { publicId } = (asked.json() as { request: { publicId: string } }).request;
  const res = await request(env, "POST", `/api/change-requests/${publicId}/approve`, {
    body: { effectiveFromOverride: today() },
  });
  expect(res.statusCode, res.body).toBe(200);
}
async function patch(env: Env222, p: Person, payload: Record<string, unknown>): Promise<void> {
  const res = await env.t.app.inject({
    method: "PATCH",
    url: `/api/admin/employees/${p.employeeId}`,
    headers: env.admin,
    payload,
  });
  expect(res.statusCode, res.body).toBe(200);
}
/** The owner types another SSN. */
export const typeSsn = (env: Env222, p: Person, ssn: string): Promise<void> =>
  patch(env, p, { taxId: ssn.replaceAll("-", "") });
export interface Mailing {
  line1: string;
  city: string;
  state: string;
  zip: string;
  country: string;
}
/** The owner types a mailing address, from today on. */
export const typeMailing = (env: Env222, p: Person, mailingAddress: Mailing): Promise<void> =>
  patch(env, p, { mailingAddress });
export const mailingAt = (line1: string): Mailing => ({
  line1,
  city: "Mailtown",
  state: "TX",
  zip: "75002",
  country: "US",
});
export const linesOf = (a: Mailing): string[] => [a.line1, `${a.city}, ${a.state} ${a.zip}`];

export async function leaves(env: Env222, p: Person, on = "2027-01-13"): Promise<void> {
  await env.t.pglite.query(
    "UPDATE employees SET status = 'terminated', termination_date = $2 WHERE id = $1",
    [p.employeeId, on],
  );
}
/** Change stored figures as no app path can: the table's triggers are off meanwhile. */
export async function pastGuard(env: Env222, table: string, sql: string): Promise<void> {
  await env.t.pglite.exec(`
    ALTER TABLE ${table} DISABLE TRIGGER USER;
    ${sql};
    ALTER TABLE ${table} ENABLE TRIGGER USER;`);
}
export { iso };
