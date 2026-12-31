/**
 * PAY-304 item 2, PR 2 — no EIN, ciphertext or digest in any answer, log line,
 * console line, audit event or mail; the mask only in `ask` and `einAsFiled`.
 * Independent test author, fail-first on 3094653; the implementer may not edit
 * this file. Contract: pay-304c-harness.ts. "guard:" = green before the change
 * too. Synthetic data only.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type Env222, run } from "./pay-222-harness.js";
import { consoleOf } from "./pay-222-p2-pr1-harness.js";
import { online, openFiling, sha256 } from "./pay-222-p2-pr2-harness.js";
import { companyEin, digits, EIN_A, EIN_B } from "./pay-299-harness.js";
import { boot299b, failWrite, filedEin, filingId, storedEins, typo } from "./pay-299b-harness.js";
import { firstEin, person, reset304b, rowsOf, touch } from "./pay-304b-harness.js";
import { allTables, answer, mask, PAIRS, tryFile } from "./pay-304c-harness.js";
import { st } from "./w2-state-oracle.js";

const logs: string[] = [];
let env: Env222;
beforeAll(async () => {
  env = await boot299b(logs);
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset304b(env));

const NY = [run("2026-03", st("NY"))];

/** Which secrets `texts` show, by name; never the value. */
async function leaked(texts: readonly string[]): Promise<string[]> {
  const cts = [await companyEin(env), ...(await storedEins(env)).map((r) => r.ct)].filter(
    (c): c is string => c !== null,
  );
  const named: [string, string][] = [
    ...[EIN_A, EIN_B].flatMap((e): [string, string][] => [
      ["an EIN", e],
      ["the digits of an EIN", digits(e)],
    ]),
    ...cts.map((c): [string, string] => ["the digest of a ciphertext", sha256(c)]),
    ["a ciphertext", "enc:v1:"],
    ["the key of the digest", "einDigest"],
  ];
  return [...new Set(named.filter(([, v]) => texts.some((t) => t.includes(v))).map(([n]) => n))];
}

/** What requests write to the log and the console while `fn` runs. */
async function heard(fn: () => Promise<unknown>): Promise<string[]> {
  const from = logs.length;
  const printed = await consoleOf(fn);
  expect(logs.length).toBeGreaterThan(from); // the log really is captured
  return [...logs.slice(from), ...printed];
}

/** The paths of a JSON value whose string shows a mask. */
function masks(v: unknown, path = ""): string[] {
  if (typeof v === "string") return v.includes("••••") ? [path] : [];
  if (v === null || typeof v !== "object") return [];
  return Object.entries(v).flatMap(([k, x]) => masks(x, path === "" ? k : `${path}.${k}`));
}
const NONE = { leaked: [], masks: [] };

const NOT_RECORDED = '"reason":"w2_identity_not_recorded"';
/**
 * PAY-317: the list also says why the W-2 as filed can't be printed: a code, and
 * the state of a number that isn't stored. Only with box b "other" does the W-2
 * differ from the filing. Its amounts are the filed ones, so the ordinary packet
 * is open for this employee on paper.
 */
function asFiledOf(ein: string, box15: string): unknown[] {
  if (ein !== "other") return [];
  const why =
    box15 === "other"
      ? { reason: "w2_state_number_not_stored", state: "NY" }
      : { reason: "w2_identity_not_recorded" };
  const employeeId = expect.any(Number) as unknown;
  return [
    {
      employeeId,
      legalName: "Fil Ed",
      now: "differs",
      revision: 1,
      canPrint: false,
      ordinary: true,
      ...why,
    },
  ];
}

it.each(PAIRS)(
  "asked, refused, answered (box b %s, box 15 %s): nothing in answers, logs, audit events or mails; the mask only where it is meant to be",
  async (ein, box15) => {
    await person(env, "Fil Ed", NY);
    await firstEin(env);
    await typo(env, EIN_B);
    const id = await filingId(env);
    const { worksheetHash: hash } = await openFiling(env, id);
    const bodies: string[] = [];
    const sent = answer(ein, { NY: box15 }, EIN_B);
    const lines = await heard(async () => {
      for (const t of [
        {},
        { sent: answer(ein, { NY: box15 }) }, // about the EIN before
        { sent: { ...sent, ein: "unsure" } },
        { sent },
        { sent }, // already recorded
      ]) {
        bodies.push((await tryFile(env, id, { ...t, hash })).body);
      }
    });
    expect(bodies.map((b) => masks(JSON.parse(b)))).toEqual([
      ["ask.einMasked"],
      ["ask.einMasked"],
      [],
      ein === "on_file" ? [] : ["einAsFiled.currentMasked"],
      [],
    ]);
    const stored = [
      ...(await rowsOf(env, "audit_events")).filter((r) => r.includes("tax_filing.")),
      ...(await rowsOf(env, "email_outbox")),
    ];
    expect(stored).toHaveLength(1);
    const quiet = [...lines, ...stored];
    expect({ leaked: await leaked([...bodies, ...quiet]), masks: masks(quiet) }).toEqual(NONE);
    // The audit event names the answers by code only.
    const { after } = JSON.parse(stored[0] ?? "{}") as { after: Record<string, unknown> };
    expect(after.w2OwnerAnswers).toEqual({ ein, box15: { NY: box15 } });

    for (const url of [
      `/api/admin/tax-filings/${id}`,
      `/api/admin/tax-filings/${id}/recompute`,
      "/api/admin/tax-filings?year=2026",
      "/api/admin/annual-forms/w2?year=2026",
      "/api/admin/company/state-ids",
    ]) {
      const res = await env.t.app.inject({ method: "GET", url, headers: env.admin });
      expect([url, res.statusCode, await leaked([res.body])]).toEqual([url, 200, []]);
      // PAY-316 V3, rule C: the W-2 list gives this one reason, a code; it still says nothing else.
      const reason = '"filedMismatch":"ein_not_recorded"';
      const isGiven = ein === "other" && url.includes("annual-forms");
      expect([url, res.body.split(reason).length - 1]).toEqual([url, isGiven ? 1 : 0]);
      if (url.includes("annual-forms")) {
        expect((res.json() as { asFiled: unknown }).asFiled).toEqual(asFiledOf(ein, box15));
      }
      // Each code is taken out once, so a second one, or the old field, still fails.
      const rest = [reason, ...(isGiven ? [NOT_RECORDED] : [])].reduce(
        (body, code) => body.replace(code, ""),
        res.body,
      );
      expect([url, /ein_?status|not_recorded|w2OwnerAnswers/i.test(rest)]).toEqual([url, false]);
    }
  },
);

it.each([
  ["as the mask", { ...answer("on_file", { NY: "ein" }), einMasked: EIN_A }],
  ["as the answer for box b", { ...answer("on_file", { NY: "ein" }), ein: EIN_A }],
  ["as the answer for box 15", { ...answer("on_file"), box15: { NY: digits(EIN_A) } }],
])("a whole EIN typed %s: refused, not repeated in the answer or the log", async (_n, sent) => {
  await person(env, "Fil Ed", NY);
  await firstEin(env);
  const id = await filingId(env);
  const { worksheetHash: hash } = await openFiling(env, id);
  const before = await allTables(env);
  let body = "";
  let status = 0;
  const lines = await heard(async () => {
    const res = await tryFile(env, id, { sent, hash });
    ({ body, statusCode: status } = res);
  });
  const { error } = JSON.parse(body) as { error: string };
  expect(["400 invalid_body", "409 filing_answers_needed"]).toContain(`${status} ${error}`);
  expect(await leaked([body, ...lines])).toEqual([]);
  expect(await allTables(env)).toEqual(before);
});

const UNKNOWN = `Typed ${EIN_A}`;
it.each([
  ["beside the answers", { ...answer("on_file", { NY: "ein" }), [UNKNOWN]: "x" }],
  ["among the states", { ...answer("on_file"), box15: { NY: "ein", [UNKNOWN]: "blank" } }],
])(
  "an unknown field name %s: 400, and the name isn't repeated in the answer or the log",
  async (_n, sent) => {
    await person(env, "Fil Ed", NY);
    await firstEin(env);
    const id = await filingId(env);
    const { worksheetHash: hash } = await openFiling(env, id);
    let body = "";
    let status = 0;
    const lines = await heard(async () => {
      const res = await tryFile(env, id, { sent, hash });
      ({ body, statusCode: status } = res);
    });
    expect([status, JSON.parse(body)]).toMatchObject([400, { error: "invalid_body" }]);
    expect([body, ...lines].filter((t) => t.includes("Typed"))).toEqual([]);
    expect(await leaked([body, ...lines])).toEqual([]);
  },
);

describe("a write fails while the answers are recorded: nothing shown, nothing kept, the next try works", () => {
  it.each(
    (["on_file", "other"] as const).flatMap((ein) =>
      (
        [
          ["the figures as filed", "w2_filed_figures", "INSERT", "true"],
          ["the filing", "tax_filings", "UPDATE", "NEW.status = 'filed'"],
          ["the audit event", "audit_events", "INSERT", "NEW.action = 'tax_filing.file'"],
        ] as const
      ).map(([n, ...w]) => [ein, n, ...w] as const),
    ),
  )("box b %s: %s", async (ein, _n, table, event, when) => {
    await person(env, "Fil Ed", NY);
    await firstEin(env);
    const id = await filingId(env);
    const { worksheetHash: hash } = await openFiling(env, id);
    const sent = answer(ein, { NY: "blank" });
    const before = await allTables(env);
    const heal = await failWrite(env, table, event, when);
    let body = "";
    let status = 0;
    let lines: string[];
    try {
      lines = await heard(async () => {
        const res = await tryFile(env, id, { sent, hash });
        ({ body, statusCode: status } = res);
      });
    } finally {
      await heal();
    }
    expect(status).toBe(500);
    expect(await allTables(env)).toEqual(before);
    const quiet = [body, ...lines];
    expect({ leaked: await leaked(quiet), masks: masks(quiet) }).toEqual(NONE);
    expect((await tryFile(env, id, { sent, hash })).statusCode).toBe(200);
    expect(await filedEin(env, id)).toHaveLength(1);
  });
});

it("guard: an employee and a visitor are refused, without the mask", async () => {
  const olga = await online(env, "Olga Online", NY);
  await touch(env);
  await firstEin(env);
  const id = await filingId(env);
  const { worksheetHash: hash } = await openFiling(env, id);
  const before = await allTables(env);
  const got = [];
  for (const headers of [olga.session, {}]) {
    for (const t of [{}, { sent: answer("on_file", { NY: "ein" }) }]) {
      const res = await tryFile(env, id, { ...t, hash, headers });
      got.push([res.statusCode, res.body.includes(mask(EIN_A)), res.body.includes("ask")]);
    }
  }
  expect(got).toEqual([
    [403, false, false],
    [403, false, false],
    [403, false, false],
    [403, false, false],
  ]);
  expect(await allTables(env)).toEqual(before);
});
