/**
 * PAY-317 M1, tests 51 to 55, 58 and 60 — what must not change (2025, a year
 * that isn't filed, the W-3 and the filing's record, copies given without a
 * link) and what must not leak: whole SSNs, EINs and state numbers, hashes,
 * ciphertexts, and amounts outside the details.
 * Independent test author, fail-first; contract, amounts and days in
 * pay-317-harness.ts. The implementer may not edit this file. Synthetic data
 * only.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ADDRESS, CA_ID, run, SSN, TX } from "./pay-222-harness.js";
import { consoleOf } from "./pay-222-p2-pr1-harness.js";
import { caRun, pdf, typeNumber, w3Url } from "./pay-222-p2-pr2-harness.js";
import { expFrozen, expHash, insertFrozen } from "./pay-223-harness.js";
import { digits, EIN_A, EIN_B } from "./pay-299-harness.js";
import { failWrite } from "./pay-299b-harness.js";
import { clearMail, got, notifiedYear, oneNotice } from "./pay-295-harness.js";
import { BOX, sqlBox } from "./pay-304e-harness.js";
import {
  addRuns,
  amounts,
  answer,
  AS_FILED,
  download,
  fileIt,
  give,
  goTo,
  JUNE,
  mark,
  MARCH,
  type Person,
  print,
  theList,
  TODAY,
  twoRuns,
  voidPay,
} from "./pay-316-harness.js";
import {
  ann,
  annDiffers,
  approved,
  arrays,
  askOf,
  boot317,
  confirm,
  details,
  type Env317,
  errorOf,
  events,
  filedThen,
  GIVEN,
  insertLink,
  linked,
  look,
  markGiven,
  NAME_NEW,
  nothing,
  openLink,
  packetLook,
  pastGuard,
  pat,
  PRINTED,
  printed,
  refusesBoth,
  REPRINTED,
  type Res,
  reset317,
  said,
  SSN_NEW,
  versionCopyD,
  VIAS,
} from "./pay-317-harness.js";
import { list } from "./w2-state-harness.js";

/** While on, every PDF fails with an error that quotes what it was printing. */
const broken = vi.hoisted(() => ({ on: false }));
vi.mock("@payroll/documents", async (importOriginal) => {
  const orig = (await importOriginal()) as Record<string, unknown>;
  const failing = Object.entries(orig)
    .filter(([name, value]) => name.startsWith("render") && typeof value === "function")
    .map(([name, value]) => [
      name,
      (...args: unknown[]) => {
        if (broken.on) throw new Error(`can't draw ${JSON.stringify(args)}`);
        return (value as (...a: unknown[]) => unknown)(...args);
      },
    ]);
  return { ...orig, ...Object.fromEntries(failing) };
});

const logs: string[] = [];
let env: Env317;
beforeAll(async () => {
  env = await boot317(logs);
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset317(env));

describe("H. unchanged", () => {
  it("51. 2025: the four routes don't know the year; print and mark show today's figures", async () => {
    const p = await ann(env, [run("2025-03", TX, 0)]);
    await fileIt(env, 12, 2025);
    await goTo(env, 14);
    await addRuns(env, p, [run("2025-06", TX, 0, { grossCents: 100_000 })]);
    const INVALID = [400, "invalid_year"];
    const o = { year: 2025 };
    expect(errorOf(await nothing(env, () => details(env, p, o)))).toEqual(INVALID);
    expect(errorOf(await nothing(env, () => confirm(env, p, {}, o)))).toEqual(INVALID);
    expect(errorOf(await nothing(env, () => openLink(env, p, 1, o)))).toEqual(INVALID);
    const marked = () => markGiven(env, p, 1, "2027-01-14", {}, o);
    expect(errorOf(await nothing(env, marked))).toEqual(INVALID);
    expect(await arrays(env, 2025)).toMatchObject({ asFiled: [], givenAsFiled: [] });
    expect(await amounts(await print(env, p, 2025))).toEqual([TODAY]);
    expect((await mark(env, p, 2025)).statusCode).toBe(200);
  });

  it("51. 2026, not filed: refused, and both lists are empty", async () => {
    const p = await ann(env);
    await give(env, p, "employee_download");
    await addRuns(env, p, [JUNE]);
    await refusesBoth(env, p, { error: "w2_year_not_filed" });
    expect(await arrays(env)).toMatchObject({ asFiled: [], givenAsFiled: [] });
    expect(await amounts(await print(env, p))).toEqual([TODAY]);
    expect((await mark(env, p)).statusCode).toBe(200);
  });

  it.each(VIAS)(
    "52. the W-3, its worksheet, the filing and the figures as filed: not one byte (%s)",
    async (via) => {
      const p = await annDiffers(env);
      const state = async () => {
        const out: unknown[] = [Buffer.from((await pdf(env, w3Url())).rawPayload).toString("hex")];
        for (const t of ["tax_filings", "w2_filed_figures"]) {
          const { rows } = await env.t.pglite.query(
            `SELECT to_jsonb(x)::text AS j FROM ${t} x ORDER BY id`,
          );
          out.push(rows);
        }
        return out;
      };
      const before = await state();
      await linked(env, p, via);
      expect(await state()).toEqual(before);
    },
  );

  describe("53. a paper copy that no event names", () => {
    /** Handed over on the 8th by the ordinary mark, filed on the 12th. */
    async function handedBefore(changed: boolean): Promise<Person> {
      const p = await ann(env);
      await notifiedYear(env);
      await give(env, p, "paper_handed");
      await filedThen(env, p, changed ? [JUNE] : []);
      return p;
    }
    it("it matches: print, mark and download show the W-2, and nothing is sent", async () => {
      const p = await handedBefore(false);
      expect(await amounts(await print(env, p))).toEqual([AS_FILED]);
      expect((await mark(env, p)).statusCode).toBe(200);
      expect(await amounts(await download(env, p))).toEqual([AS_FILED]);
      await clearMail(env);
      await twoRuns(env);
      expect((await got(env, p)).mails).toEqual([]);
    });

    it("another amount since: her download stays that copy, and nothing is sent", async () => {
      const p = await handedBefore(true);
      expect(await amounts(await download(env, p))).toEqual([AS_FILED]);
      const row = (await theList(env)).w2s.find((r) => r.employeeId === p.employeeId);
      expect(row).toMatchObject({ filedMismatch: "differs", furnished: "paper" });
      await twoRuns(env);
      expect(await got(env, p)).toEqual({ mails: [], rows: ["paper_handed"] });
    });

    it("it is in neither new list", async () => {
      await handedBefore(true);
      expect(await arrays(env)).toMatchObject({ asFiled: [], givenAsFiled: [] });
    });
  });
});

// ------------------------------------------------------------------ privacy

const SECRETS: [string, RegExp][] = [
  ["an SSN", new RegExp([SSN, SSN_NEW].flatMap((s) => [s, s.replaceAll("-", "")]).join("|"))],
  ["an EIN", new RegExp([EIN_A, EIN_B, digits(EIN_A), digits(EIN_B)].join("|"))],
  ["a state number", new RegExp(CA_ID)],
  ["a hash", /\b[0-9a-f]{64}\b/i],
  ["a ciphertext", /enc:v1:/],
];
/** Of MARCH and MARCH + JUNE, as printed and in cents. */
const AMOUNTS: [string, RegExp] = ["an amount", /5123\.47|6123\.47|512347|612347|611\.29|187\.31/];
const NAMES: [string, RegExp] = ["a name", /Ann Online|Nora Renamed/];
const HOME: [string, RegExp] = ["a home address", new RegExp(ADDRESS.line1)];
const shows = (texts: readonly string[], what: [string, RegExp][]) =>
  what.filter(([, re]) => texts.some((t) => re.test(t))).map(([n]) => n);
/** The log and the console while `fn` runs. */
async function heard(fn: () => Promise<unknown>): Promise<string[]> {
  const from = logs.length;
  const printedLines = await consoleOf(fn);
  expect(logs.length, "the log is captured").toBeGreaterThan(from);
  return [...logs.slice(from), ...printedLines];
}
const CA_ASK = askOf({ lines: true });
/** Ann with a California W-2 and number, F and T differ. */
async function californian(): Promise<Person> {
  const p = await ann(env, [caRun()]);
  await typeNumber(env);
  await filedThen(env, p);
  return p;
}

describe("H. 54. the details", () => {
  it("every value of the filing, with the last digits only, and no audit event", async () => {
    const p = await californian();
    const res = await nothing(env, () => details(env, p));
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toEqual({
      revision: 1,
      corrected: false,
      ask: CA_ASK,
      legalName: "Ann Online",
      ssnMasked: "••••0017",
      einMasked: "••••0001",
      boxes: {
        box1Wages: "5123.47",
        box2FederalWithheld: "611.29",
        box3SsWages: "5123.47",
        box4SsTax: "317.66",
        box5MedicareWages: "5123.47",
        box6MedicareTax: "74.29",
      },
      stateLines: [
        {
          state: "CA",
          numberMasked: "••••5544",
          box16: "5123.47",
          box17: "187.31",
          form: 1,
        },
      ],
      formCount: 1,
      employeeAddress: ADDRESS,
      employer: { name: BOX.A.name, address: BOX.A.address },
    });
    expect(shows([res.body], SECRETS)).toEqual([]);
  });

  it.each([
    ["1234", "34"],
    ["12345", "45"],
    ["1", ""],
    ["1234567", "567"],
  ])("a state number of a few characters, %s, shows half of them at most", async (number, want) => {
    const GA_RUN = run("2026-03", { workState: "GA", kind: "progressive", exempt: false });
    const p = await ann(env, [GA_RUN]);
    await typeNumber(env, number, "GA");
    await filedThen(env, p);
    const res = await details(env, p);
    const { stateLines } = res.json() as { stateLines?: unknown[] };
    expect(stateLines).toEqual([
      expect.objectContaining({ state: "GA", numberMasked: `••••${want}` }),
    ]);
  });

  it("the 21st call in a minute: 429", async () => {
    const p = await annDiffers(env);
    const statuses: number[] = [];
    for (let i = 0; i < 21; i += 1) {
      statuses.push((await details(env, p, { ip: "10.33.0.1" })).statusCode);
    }
    expect(statuses).toEqual([...Array.from({ length: 20 }, () => 200), 429]);
  });

  it("the list has no state number, masked or not", async () => {
    const p = await californian();
    await printed(env, p, { ask: CA_ASK });
    const { body } = await list(env, 2026);
    expect(body).toContain("asFiled");
    expect(body).not.toMatch(/5544|numberMasked/);
  });
});

describe("H. 55. nothing leaks", () => {
  it("events, log, errors and answers of the whole way", async () => {
    const p = await californian();
    const bodies: string[] = [];
    const lines = await heard(async () => {
      const seen = async (res: Res | Promise<Res>) => {
        const r = await res;
        if (said(r)[1] !== "PDF") bodies.push(r.body);
        return r;
      };
      await seen(confirm(env, p, { confirmed: [] }));
      await seen(confirm(env, p, { confirmed: ["no"] }));
      const made = await seen(confirm(env, p, { confirmed: CA_ASK }));
      expect(made.statusCode, made.body).toBe(201);
      const { printId } = made.json() as { printId: number };
      await seen(openLink(env, p, printId));
      await seen(openLink(env, p, printId + 1));
      await seen(markGiven(env, p, printId, "2027-02-30"));
      await seen(markGiven(env, p, printId, "2027-01-15"));
      await seen(details(env, p));
      await seen(print(env, p) as never);
      const { asFiled, givenAsFiled } = await arrays(env);
      expect(givenAsFiled).toHaveLength(1);
      bodies.push(JSON.stringify([asFiled, givenAsFiled]).replaceAll("Ann Online", ""));
      expect(shows([(await list(env, 2026)).body], SECRETS)).toEqual([]);
      await twoRuns(env);
    });
    expect(shows(bodies, [...SECRETS, AMOUNTS, NAMES, HOME])).toEqual([]);
    expect(shows(lines, [...SECRETS, AMOUNTS, NAMES, HOME])).toEqual([]);
    const stored = [];
    for (const action of [PRINTED, GIVEN, REPRINTED]) stored.push(...(await events(env, action)));
    expect(stored.map((e) => e.entity_id)).toEqual(Array(3).fill(String(p.employeeId)));
    expect(shows([JSON.stringify(stored)], [...SECRETS, AMOUNTS, NAMES, HOME])).toEqual([]);
  });

  /** `act` fails with a 500 when `table` can't be written; nothing stays, nothing leaks; then it works. */
  async function failsOnce(
    table: string,
    when: string,
    act: () => Promise<Res>,
    done: number,
  ): Promise<void> {
    const heal = await failWrite(env, table, "INSERT", when);
    let res: Res | undefined;
    const lines = await heard(async () => {
      try {
        res = await nothing(env, act);
      } finally {
        await heal();
      }
    });
    expect(res?.statusCode).toBe(500);
    const said500 = [res?.body ?? "", ...lines];
    expect(shows(said500, [...SECRETS, AMOUNTS, NAMES, HOME])).toEqual([]);
    expect(said500.join("\n")).not.toMatch(/Failing row|synthetic failure|insert into/i);
    expect((await act()).statusCode).toBe(done);
  }
  const action = (name: string) => `NEW.action = '${name}'`;

  it("the print's event can't be written", async () => {
    const p = await californian();
    const act = () => confirm(env, p, { confirmed: CA_ASK });
    await failsOnce("audit_events", action(PRINTED), act, 201);
  });

  it.each([
    ["the figures", "w2_furnished_figures", "true"],
    ["the copy", "w2_furnishings", "true"],
    ["the event", "audit_events", action(GIVEN)],
  ])("%s of the mark can't be written", async (_n, table, when) => {
    const p = await californian();
    const printId = await printed(env, p, { ask: CA_ASK });
    await failsOnce(table, when, () => markGiven(env, p, printId, "2027-01-15"), 200);
  });

  it.each(VIAS)("the event of a reprint can't be written (%s)", async (via) => {
    const p = await californian();
    await linked(env, p, via, { ask: CA_ASK });
    const act = () => print(env, p) as unknown as Promise<Res>;
    await failsOnce("audit_events", action(REPRINTED), act, 200);
  });

  it("the PDF behind the link can't be drawn: the link has ended, and only that is said", async () => {
    const p = await californian();
    const printId = await printed(env, p, { ask: CA_ASK });
    let res: Res | undefined;
    const lines = await heard(async () => {
      broken.on = true;
      try {
        res = await nothing(env, () => openLink(env, p, printId));
      } finally {
        broken.on = false;
      }
    });
    expect(said(res as Res)).toEqual([410, { error: "w2_print_ended" }]);
    expect(shows(lines, [...SECRETS, AMOUNTS, NAMES, HOME])).toEqual([]);
    expect(lines.join("\n")).not.toContain("can't draw");
    expect((await openLink(env, p, printId)).statusCode).toBe(200);
  });
});

describe("H. 58. an event that doesn't fit its copy puts the W-2 on hold", () => {
  const audit = (set: string, action: string) =>
    pastGuard(env, "audit_events", `UPDATE audit_events SET ${set} WHERE action = '${action}'`);
  const copy = (set: string) =>
    pastGuard(env, "w2_furnishings", `UPDATE w2_furnishings SET ${set}`);
  const setAfter = (key: string, value: number) =>
    `after = jsonb_set(after, '{${key}}', '${value}')`;

  it.each([
    ["the copy is only a print", () => copy("method = 'admin_print'")],
    [
      "the copy has other figures than the filing",
      async (p) => {
        const runs = [MARCH, JUNE];
        const hash = expHash(p.employeeId, runs, 2026);
        await insertFrozen(env as never, {
          employeeId: p.employeeId,
          taxYear: 2026,
          version: 2,
          hash,
          figures: expFrozen(runs, 2026),
          box15: null,
        });
        await copy(`boxes_hash = '${hash}'`);
      },
    ],
    ["the copy has another kind of hash", () => copy("hash_version = 1")],
    ["the filing has no such revision", () => audit(setAfter("revision", 3), GIVEN)],
    ["the print was somebody else's", () => audit("entity_id = '999999'", PRINTED)],
    ["the print was of another year", () => audit(setAfter("taxYear", 2025), PRINTED)],
    ["the print was of another revision", () => audit(setAfter("revision", 2), PRINTED)],
  ] as [string, (p: Person) => Promise<unknown>][])("%s (inserted)", async (_n, spoil) => {
    const p = await annDiffers(env);
    await insertLink(env, p);
    // Without the link, the W-2 of now would go out, with today's name.
    await voidPay(env, p, JUNE);
    await approved(env, p, "legal_name", NAME_NEW);
    await approved(env, p, "tax_id", SSN_NEW);
    await spoil(p);
    expect(answer(await download(env, p))).toEqual([409, "w2_not_ready"]);
    expect(answer(await print(env, p))).toEqual([409, "w2_not_ready"]);
    const row = (await theList(env)).w2s.find((r) => r.employeeId === p.employeeId);
    expect(row?.blocked).toBe(true);
  });
});

describe("H. 58. an event that can't be used holds only its own employee", () => {
  const change = (sql: string) => pastGuard(env, "audit_events", sql);
  /** The event of Ann of this kind gets this payload. */
  const payload = (action: string, after: string) => (p: Person) =>
    change(
      `UPDATE audit_events SET after = ${after} WHERE action = '${action}' AND entity_id = '${p.employeeId}'`,
    );
  const SPOILT = [
    [
      "the print's event is missing",
      (p) =>
        change(
          `DELETE FROM audit_events WHERE action = '${PRINTED}' AND entity_id = '${p.employeeId}'`,
        ),
    ],
    ["the mark's payload is a text", payload(GIVEN, `'"synthetic"'::jsonb`)],
    ["the mark's payload is empty", payload(GIVEN, "'{}'::jsonb")],
    ["the mark names no copy", payload(GIVEN, "after - 'furnishingId'")],
    ["the mark names its print by a word", payload(GIVEN, `after || '{"printId": "one"}'`)],
    ["the mark's revision is a word", payload(GIVEN, `after || '{"revision": "one"}'`)],
    ["the print doesn't say whether it was marked", payload(PRINTED, "after - 'corrected'")],
    ["the print's address date is no date", payload(PRINTED, `after || '{"addressAsOf": "x"}'`)],
  ] as [string, (p: Person) => Promise<unknown>][];

  it.each(SPOILT)("%s (inserted)", async (_n, spoil) => {
    const p = await ann(env);
    const cara = await ann(env, [MARCH], "Cara Linked");
    const bob = await ann(env, [MARCH], "Bob Matches");
    await notifiedYear(env);
    await filedThen(env, p);
    for (const x of [p, cara]) await insertLink(env, x);
    // Without the link, the W-2 of now would go out, with today's name.
    await voidPay(env, p, JUNE);
    await approved(env, p, "legal_name", NAME_NEW);
    await approved(env, p, "tax_id", SSN_NEW);
    await spoil(p);

    // theList expects a 200.
    const rows = (await theList(env)).w2s;
    expect(rows.map((r) => [r.employeeId, r.blocked]).sort()).toEqual([
      [p.employeeId, true],
      [cara.employeeId, false],
      [bob.employeeId, false],
    ]);
    const { givenAsFiled } = await arrays(env);
    expect(givenAsFiled.map((e) => e.employeeId)).toEqual([cara.employeeId]);

    expect(answer(await download(env, p))).toEqual([409, "w2_not_ready"]);
    expect(answer(await print(env, p))).toEqual([409, "w2_not_ready"]);
    // Copy D of the copy she was given: whatever it answers, not today's name or SSN.
    const copy = await versionCopyD(env, p);
    const words = copy.statusCode === 200 ? (await look(copy)).pages.flat() : [copy.body];
    expect(words.join(" ")).not.toMatch(new RegExp(`Nora|Renamed|${SSN_NEW}`));

    expect(await look(await download(env, cara))).toEqual(packetLook(cara));
    expect(await look(await print(env, cara))).toEqual(packetLook(cara));
    await clearMail(env);
    await twoRuns(env);
    expect(await got(env, p)).toEqual({ mails: [], rows: ["paper_handed"] });
    expect(await got(env, bob)).toEqual(oneNotice());
  });
});

describe("H. 60. a character the form can't print", () => {
  const NOT_READY = [409, "w2_not_ready"];
  async function refusedPrint(p: Person): Promise<void> {
    const res = await nothing(env, () => confirm(env, p));
    expect(errorOf(res)).toEqual(NOT_READY);
    expect(res.body).not.toContain("Ł");
  }

  it("in the name", async () => {
    const p = await pat(env, [MARCH], "Ann Łukasik");
    await filedThen(env, p);
    await refusedPrint(p);
  });

  it("in the address", async () => {
    const p = await annDiffers(env);
    const mailingAddress = {
      line1: "1 Łódź Street",
      city: "Testville",
      state: "TX",
      zip: "75001",
      country: "US",
    };
    const res = await env.t.app.inject({
      method: "PATCH",
      url: `/api/admin/employees/${p.employeeId}`,
      headers: env.admin,
      payload: { mailingAddress },
    });
    expect(res.statusCode, res.body).toBe(200);
    await refusedPrint(p);
  });

  it("in the business name", async () => {
    await sqlBox(env, { name: "Łódź Fixture Inc", address: BOX.A.address });
    const p = await ann(env);
    await filedThen(env, p);
    await refusedPrint(p);
  });
});
