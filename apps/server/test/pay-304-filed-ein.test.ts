/**
 * PAY-304 item 1 — POST /api/admin/tax-filings/:id/file tells the owner when
 * the EIN recorded as filed is not the one on file: `einAsFiled`, null or
 * { status, filedMasked, currentMasked }, W-2/W-3 only. Independent test
 * author, fail-first on b3e7731; the implementer may not edit this file.
 * Synthetic data only (EIN prefix 00, never issued). "guard:" = green before
 * the change too.
 *
 * Which EIN is recorded is PAY-299's (pay-299b-filing-date.test.ts): the one
 * in force on the filing date, a change on that day included. Company time
 * zone Europe/Madrid; the clock runs from 2027-01-06 to 2027-01-14.
 * Item 2: "missing" with an EIN on file now is the owner's answer "none"
 * (`sent`); the other answers are in pay-304c-answers.test.ts.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { cleanRun, type Env222 } from "./pay-222-harness.js";
import { consoleOf } from "./pay-222-p2-pr1-harness.js";
import { noLogin, sha256 } from "./pay-222-p2-pr2-harness.js";
import { commitRecompute, insertFiling, previewHash } from "./pay-236-harness.js";
import {
  companyEin,
  digits,
  EIN_A,
  EIN_B,
  EIN_C,
  filedDigests,
  storeCompanyEin,
} from "./pay-299-harness.js";
import {
  boot299b,
  everything,
  file,
  filedEin,
  filingId,
  getCompany,
  postFile,
  reset299b,
  saveEin,
  savedByOldImage,
  setClock,
  storedEins,
} from "./pay-299b-harness.js";
import { answer } from "./pay-304c-harness.js";
import { insertRuns, setEin } from "./w2-state-harness.js";

/** Another number than EIN_A with the same last four digits. */
const EIN_A_TWIN = "00-1110001";
const FIELD = "einAsFiled";

const logs: string[] = [];
let env: Env222;
let employee: number;
beforeAll(async () => {
  env = await boot299b(logs);
}, 180_000);
afterAll(async () => env.close());

const day = (d: number) => `2027-01-${String(d).padStart(2, "0")}`;
const noon = (d: number) => setClock(env, `${day(d)}T11:00:00Z`);

beforeEach(async () => {
  await reset299b(env);
  await noon(6);
  employee = await noLogin(env, "Fil Ed", [cleanRun()]);
});

/** Who saved which EIN on which day of January; "old" is an image before PAY-299. */
type Step = ["new" | "old", number, string];

async function play(steps: readonly Step[]): Promise<void> {
  for (const [image, d, ein] of steps) {
    await noon(d);
    if (image === "old") await savedByOldImage(env, ein);
    else await saveEin(env, ein);
  }
  await noon(14);
}

/** Record the year's W-2/W-3 as filed; the whole answer. */
async function record(
  filedOn: string,
  year = 2026,
  sent?: object,
): Promise<Record<string, unknown>> {
  const res = await postFile(env, await filingId(env, year), filedOn, undefined, sent);
  expect(res.statusCode, res.body).toBe(200);
  return res.json() as Record<string, unknown>;
}

const mask = (ein: string) => `••••${ein.slice(-4)}`;
const message = (status: string, filed: string | null, current: string) => ({
  status,
  filedMasked: filed === null ? null : mask(filed),
  currentMasked: mask(current),
});

interface Case {
  none?: true;
  steps: Step[];
  filed: number;
  /** The owner's answers; only where they are asked for. */
  sent?: object;
  recorded: string;
  want: ReturnType<typeof message> | null;
}

const MESSAGES: [string, Case][] = [
  [
    "different: changed after the filing date",
    {
      steps: [["new", 10, EIN_B]],
      filed: 9,
      recorded: "recorded",
      want: message("different", EIN_A, EIN_B),
    },
  ],
  [
    "different: changed before and after the filing date",
    {
      steps: [
        ["new", 8, EIN_B],
        ["new", 10, EIN_C],
      ],
      filed: 9,
      recorded: "recorded",
      want: message("different", EIN_B, EIN_C),
    },
  ],
  [
    "different: changed on the filing date and again later",
    {
      steps: [
        ["new", 9, EIN_B],
        ["new", 10, EIN_C],
      ],
      filed: 9,
      recorded: "recorded",
      want: message("different", EIN_B, EIN_C),
    },
  ],
  [
    "different: the last change by an older image",
    {
      steps: [
        ["new", 8, EIN_B],
        ["old", 10, EIN_C],
      ],
      filed: 9,
      recorded: "recorded",
      want: message("different", EIN_B, EIN_C),
    },
  ],
  [
    "different: another number with the same last four digits",
    {
      steps: [["new", 10, EIN_A_TWIN]],
      filed: 9,
      recorded: "recorded",
      want: message("different", EIN_A, EIN_A_TWIN),
    },
  ],
  [
    "missing: the first EIN added after the filing date",
    {
      none: true,
      steps: [["new", 10, EIN_A]],
      filed: 9,
      sent: answer("none"),
      recorded: "missing",
      want: message("missing", null, EIN_A),
    },
  ],
  [
    "missing: added and corrected after the filing date",
    {
      none: true,
      steps: [
        ["new", 10, EIN_A],
        ["new", 11, EIN_B],
      ],
      filed: 9,
      sent: answer("none", {}, EIN_B),
      recorded: "missing",
      want: message("missing", null, EIN_B),
    },
  ],
  [
    "not_recorded: an older image changed it after the filing date",
    {
      steps: [["old", 10, EIN_B]],
      filed: 9,
      recorded: "not_recorded",
      want: message("not_recorded", null, EIN_B),
    },
  ],
  [
    "not_recorded: an older image saved the same number again after the filing date",
    {
      steps: [["old", 10, EIN_A]],
      filed: 9,
      recorded: "not_recorded",
      want: message("not_recorded", null, EIN_A),
    },
  ],
];

const NOTHING_TO_SAY: [string, Case][] = [
  ["never changed", { steps: [], filed: 9, recorded: "recorded", want: null }],
  [
    "changed before the filing date",
    { steps: [["new", 8, EIN_B]], filed: 9, recorded: "recorded", want: null },
  ],
  [
    "changed on the filing date",
    { steps: [["new", 9, EIN_B]], filed: 9, recorded: "recorded", want: null },
  ],
  [
    "changed and changed back before recording",
    {
      steps: [
        ["new", 10, EIN_B],
        ["new", 12, EIN_A],
      ],
      filed: 9,
      recorded: "recorded",
      want: null,
    },
  ],
  ["none then and none now", { none: true, steps: [], filed: 9, recorded: "missing", want: null }],
];

/** The filed number is on file under another ciphertext. */
const OTHER_CIPHERTEXT: [string, Case][] = [
  [
    "saved again by an older image",
    {
      steps: [
        ["new", 8, EIN_B],
        ["old", 10, EIN_B],
      ],
      filed: 9,
      recorded: "recorded",
      want: null,
    },
  ],
  [
    "saved again by an older image, without the dash",
    {
      steps: [
        ["new", 8, EIN_B],
        ["old", 10, digits(EIN_B)],
      ],
      filed: 9,
      recorded: "recorded",
      want: null,
    },
  ],
  [
    "changed, and changed back by an older image",
    {
      steps: [
        ["new", 10, EIN_B],
        ["old", 12, EIN_A],
      ],
      filed: 9,
      recorded: "recorded",
      want: null,
    },
  ],
];

async function check(c: Case): Promise<void> {
  if (c.none) await setEin(env, null);
  await play(c.steps);
  const body = await record(day(c.filed), 2026, c.sent);
  const [filed] = await filedEin(env, await filingId(env));
  expect(filed?.status).toBe(c.recorded);
  expect(body[FIELD]).toEqual(c.want);
}

describe("a W-2/W-3 is recorded and there is something to say", () => {
  it.each(MESSAGES)("%s", async (_n, c) => {
    await check(c);
    expect(c.want?.currentMasked).toBe((await getCompany(env)).einMasked);
  });

  it("the field stands next to the filing, not in it", async () => {
    await play([["new", 10, EIN_B]]);
    const body = await record(day(9));
    expect(Object.keys(body).sort()).toEqual([FIELD, "employerAsFiled", "filing"]);
    expect(body.filing).toMatchObject({ status: "filed", filedOn: day(9) });
    expect(body.filing).not.toHaveProperty(FIELD);
  });
});

describe("a W-2/W-3 is recorded and there is nothing to say: null, not absent", () => {
  it.each(NOTHING_TO_SAY)("%s", async (_n, c) => check(c));

  it.each(OTHER_CIPHERTEXT)("the same number under another ciphertext: %s", async (_n, c) => {
    await check(c);
    const [filed] = await filedEin(env, await filingId(env));
    expect(filed?.ct).not.toBe(await companyEin(env));
  });

  it("the same number, on file in plain text", async () => {
    await storeCompanyEin(env, EIN_A);
    expect((await record(day(6)))[FIELD]).toBeNull();
  });

  it.each([
    ["with a record of the change", "new"],
    ["by an older image", "old"],
  ] as const)("no employees in the year, the EIN changed %s", async (_n, image) => {
    await env.t.pglite.exec("TRUNCATE payroll_runs CASCADE");
    await play([[image, 10, EIN_B]]);
    const body = await record(day(9));
    expect(await filedEin(env, await filingId(env))).toEqual([]);
    expect(body[FIELD]).toBeNull();
  });
});

it("the 2025 filing recorded in 2027 after a change: its own filing date counts, and 2026 has nothing to say", async () => {
  await insertRuns(env, employee, [cleanRun(2025)]);
  await play([["new", 10, EIN_B]]);
  expect((await record("2026-01-20", 2025))[FIELD]).toEqual(message("different", EIN_A, EIN_B));
  expect((await record(day(12)))[FIELD]).toBeNull();
});

it.each([
  ["940", 0],
  ["941", 1],
])("guard: Form %s after a change: the field is absent", async (formType, quarter) => {
  await play([["new", 10, EIN_B]]);
  const id = await insertFiling(env as never, { year: 2026, formType, quarter });
  const res = await postFile(env, id, day(9));
  expect(res.statusCode, res.body).toBe(200);
  const body = res.json() as Record<string, unknown>;
  expect([Object.keys(body).sort(), body.employerAsFiled]).toEqual([
    ["employerAsFiled", "filing"],
    null,
  ]);
});

describe("guard: a refused filing has no field", () => {
  const STALE = "0".repeat(64);
  const CHANGED: Step[] = [["new", 10, EIN_B]];
  const UNCERTAIN: Step[] = [
    ["new", 7, EIN_B],
    ["old", 8, EIN_C],
    ["new", 10, EIN_A],
  ];
  it.each([
    ["the figures changed", CHANGED, day(9), STALE, 409, "worksheet_changed"],
    ["a filing date in the future", CHANGED, day(15), STALE, 400, "invalid_input"],
    ["not a date", CHANGED, "soon", STALE, 400, "invalid_body"],
    ["nobody knows the EIN in force", UNCERTAIN, day(9), undefined, 409, "w2_not_ready"],
  ] as const)("%s", async (_n, steps, filedOn, hash, status, error) => {
    await play(steps);
    const res = await postFile(env, await filingId(env), filedOn, hash);
    expect([res.statusCode, res.json()]).toMatchObject([status, { error }]);
    expect(res.body).not.toContain(FIELD);
    expect(res.body).not.toContain("••••");
  });

  it("recorded twice", async () => {
    await play(CHANGED);
    const id = await file(env, day(9));
    const res = await postFile(env, id, day(9), STALE);
    expect([res.statusCode, res.json()]).toMatchObject([409, { error: "invalid_transition" }]);
    expect(res.body).not.toContain(FIELD);
  });
});

describe("guard: nothing new is stored", () => {
  it.each([
    ["different", "new", { employees: 1, incomplete: 0 }],
    ["not_recorded", "old", { employees: 1, incomplete: 1 }],
  ] as const)(
    "%s: the audit event, the figures and every other table are as before",
    async (status, image, w2Identities) => {
      const a = await companyEin(env);
      await play([[image, 10, EIN_B]]);
      const id = await filingId(env);
      const untouched = async () =>
        (await everything(env))
          .split("\n")
          .filter((l) => !/^(tax_filings|w2_filed_figures|audit_events) /.test(l));
      const before = await untouched();
      await file(env, day(9));

      const { rows } = await env.t.pglite.query(
        `SELECT entity, entity_id, before, after FROM audit_events
          WHERE action LIKE 'tax_filing.%'`,
      );
      expect(rows).toEqual([
        {
          entity: "tax_filing",
          entity_id: String(id),
          before: { status: "ready", dueDate: "2027-02-01" },
          after: {
            status: "filed",
            filedOn: day(9),
            filingMethod: "mail",
            filingReference: "SYNTH-299",
            w2Identities,
          },
        },
      ]);
      expect(await filedEin(env, id)).toEqual([
        status === "different"
          ? { status: "recorded", ct: a, ein: digits(EIN_A) }
          : { status, ct: null, ein: null },
      ]);
      expect(await filedDigests(env, id)).toEqual([[1, undefined, true]]);
      expect(await untouched()).toEqual(before);
      expect(await everything(env)).not.toMatch(/einAsFiled|filedMasked|currentMasked/);
    },
  );
});

it("guard: no other route has the field", async () => {
  await play([["new", 10, EIN_B]]);
  const id = await file(env, day(9));
  const one = `/api/admin/tax-filings/${id}`;
  for (const url of [
    one,
    "/api/admin/tax-filings",
    "/api/admin/tax-filings?year=2026&formType=w2_w3",
    `${one}/recompute`,
    `${one}/attachments`,
    "/api/admin/company",
    "/api/admin/annual-forms/w2?year=2026",
    "/api/admin/audit/audit-events?limit=200",
  ]) {
    const res = await env.t.app.inject({ method: "GET", url, headers: env.admin });
    expect([url, res.statusCode]).toEqual([url, 200]);
    expect([url, /einAsFiled|filedMasked|currentMasked/.test(res.body)]).toEqual([url, false]);
  }
  const corrected = await commitRecompute(env as never, id, await previewHash(env as never, id));
  expect([corrected.statusCode, corrected.body.includes(FIELD)]).toEqual([200, false]);
});

describe("masks only", () => {
  // Clock values are left out: their digits can contain an EIN's zeros by chance.
  const clean = (l: string) => l.replace(/"(?:time|responseTime)":[\d.e-]+/g, '"clock":0');

  /** Which secrets `texts` show, by name; never the value. */
  async function leaked(texts: readonly string[], before: string | null): Promise<string[]> {
    const cts = [before, await companyEin(env), ...(await storedEins(env)).map((r) => r.ct)].filter(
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

  it.each([
    ["different", false, "new"],
    ["missing", true, "new"],
    ["not_recorded", false, "old"],
  ] as const)(
    "%s: no EIN, ciphertext or digest in the answer or the log, and no mask in the log",
    async (status, none, image) => {
      if (none) await setEin(env, null);
      const before = await companyEin(env);
      await play([[image, 10, EIN_B]]);
      const id = await filingId(env);
      const from = logs.length;
      let text = "";
      const sent = none ? answer("none", {}, EIN_B) : undefined;
      const printed = await consoleOf(async () => {
        text = (await postFile(env, id, day(9), undefined, sent)).body;
      });
      const lines = [...logs.slice(from).map(clean), ...printed];
      expect(lines.length).toBeGreaterThan(0);
      expect(JSON.parse(text)).toMatchObject({ [FIELD]: { status } });
      expect({
        answer: await leaked([text], before),
        log: await leaked(lines, before),
      }).toEqual({ answer: [], log: [] });
      expect(lines.filter((l) => l.includes("••••") || l.includes(FIELD))).toEqual([]);
    },
  );
});
