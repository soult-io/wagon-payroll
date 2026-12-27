/**
 * PAY-304 item 2, PR 2 — when POST /api/admin/tax-filings/:id/file asks, what
 * it asks, and what it refuses. Every refusal compares every row of every
 * table before and after. Independent test author, fail-first on 3094653; the
 * implementer may not edit this file. Contract: pay-304c-harness.ts.
 * "guard:" = green before the change too. Synthetic data only.
 *
 * No EIN on file; the first one is saved on January 10, 2027; the filing is
 * dated the 9th and recorded on the 12th, company time Europe/Madrid.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { cleanRun, type Env222, run } from "./pay-222-harness.js";
import { CA_ID, corruptNumber, openFiling, release, typeNumber } from "./pay-222-p2-pr2-harness.js";
import { insertFiling } from "./pay-236-harness.js";
import { companyEin, digits, EIN_A, EIN_B } from "./pay-299-harness.js";
import {
  beforeTransaction,
  boot299b,
  filedEin,
  filingId,
  put,
  saveEin,
  savedByOldImage,
  setClock,
  storedEins,
  typo,
} from "./pay-299b-harness.js";
import {
  allForms,
  type Box15,
  type BoxB,
  day,
  expForms,
  filedLines,
  firstEin,
  noon,
  person,
  reset304b,
  w3Hash,
} from "./pay-304b-harness.js";
import {
  type Ask,
  allTables,
  answer,
  expectRefused,
  fileSent,
  mask,
  needs,
  PAIRS,
  tryFile,
  written,
} from "./pay-304c-harness.js";
import { insertRuns, setEin } from "./w2-state-harness.js";
import { type FxRun, st } from "./w2-state-oracle.js";

let env: Env222;
beforeAll(async () => {
  env = await boot299b();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset304b(env));

const NY = [run("2026-03", st("NY"))];
const IL = [run("2026-04", st("IL"), 7_700)];
const CA = [run("2026-05", st("CA"), 1_234)];
const nothing = { figures: [], audit: [] };
const statusOf = async (id: number) =>
  (
    await env.t.pglite.query<{ status: string }>("SELECT status FROM tax_filings WHERE id = $1", [
      id,
    ])
  ).rows[0]?.status;

describe("what is asked when nothing is answered", () => {
  it.each([
    ["New York", NY, ["NY"]],
    ["Illinois and New York, in that order", [...NY, ...IL], ["IL", "NY"]],
    ["New York without tax", [run("2026-03", st("NY"), 0)], ["NY"]],
    ["no state line: box b only", [cleanRun()], []],
    ["California with its number, and New York", [...CA, ...NY], ["NY"]],
    ["California only: box b only", CA, []],
  ] satisfies [string, FxRun[], string[]][])("%s", async (_n, runs, states) => {
    await typeNumber(env, CA_ID, "CA");
    await person(env, "Fil Ed", runs);
    await firstEin(env);
    await expectRefused(env, await filingId(env), {}, needs({ states }));
  });

  it("states over several W-2s are named once each", async () => {
    await person(env, "Ann One", NY);
    await person(env, "Bob Two", [...IL, ...NY]);
    await person(env, "Cal Three", [run("2026-03", st("IL"), 0)]);
    await firstEin(env);
    await expectRefused(env, await filingId(env), {}, needs({ states: ["IL", "NY"] }));
  });

  it("a state the owner left blank before the first EIN is asked too; one with an entered number isn't", async () => {
    await typeNumber(env, "004170417", "NY");
    await person(env, "Fil Ed", [...NY, ...IL]);
    await release(env, "IL");
    await firstEin(env);
    await expectRefused(env, await filingId(env), {}, needs({ states: ["IL"] }));
  });

  it("ruling 38: a saved New York number that can't be read, left blank by the owner, is not asked; an answer for it is refused", async () => {
    await typeNumber(env, "004170417", "NY");
    await corruptNumber(env, "NY");
    await person(env, "Fil Ed", NY);
    await release(env, "NY");
    await firstEin(env);
    const id = await filingId(env);
    await expectRefused(env, id, {}, needs({ states: [] }));
    for (const [ein, box15] of PAIRS) {
      const sent = answer(ein, { NY: box15 });
      await expectRefused(env, id, { sent }, needs({ states: [] }));
    }
  });

  it("2025 has no state boxes: box b only", async () => {
    await person(env, "Fil Ed", [run("2025-03", st("NY")), ...NY]);
    await firstEin(env);
    const id = await filingId(env, 2025);
    await expectRefused(env, id, { filedOn: "2026-01-20" }, needs({ states: [] }));
  });

  it("added and corrected since: the mask of the EIN on file now", async () => {
    await person(env, "Fil Ed", NY);
    await firstEin(env);
    await typo(env, EIN_B);
    await expectRefused(env, await filingId(env), {}, needs({ ein: EIN_B, states: ["NY"] }));
  });
});

describe("an answer that is not the one asked for: the current questions again", () => {
  it.each([
    ["no state answered", answer("on_file"), ["IL", "NY"]],
    ["New York missing", answer("on_file", { IL: "ein" }), ["IL", "NY"]],
    ["Illinois missing", answer("none", { NY: "blank" }), ["IL", "NY"]],
    ["the mask of another EIN", answer("on_file", { IL: "ein", NY: "ein" }, EIN_B), ["IL", "NY"]],
    [
      "an empty mask",
      { ...answer("none", { IL: "blank", NY: "blank" }), einMasked: "" },
      ["IL", "NY"],
    ],
  ])("%s", async (_n, sent, states) => {
    await person(env, "Fil Ed", [...NY, ...IL]);
    await firstEin(env);
    await expectRefused(env, await filingId(env), { sent }, needs({ states }));
  });

  it.each(PAIRS)(
    "one state too many, box b %s, box 15 %s: Illinois is on no W-2",
    async (ein, box15) => {
      await person(env, "Fil Ed", NY);
      await firstEin(env);
      const sent = answer(ein, { IL: box15, NY: box15 });
      await expectRefused(env, await filingId(env), { sent }, needs({ states: ["NY"] }));
    },
  );

  it("a state in a 2025 filing", async () => {
    await person(env, "Fil Ed", [run("2025-03", st("NY"))]);
    await firstEin(env);
    const t = { filedOn: "2026-01-20", sent: answer("none", { NY: "blank" }) };
    await expectRefused(env, await filingId(env, 2025), t, needs({ states: [] }));
  });

  it("an answer for a state with an entered number", async () => {
    await typeNumber(env, "004170417", "NY");
    await person(env, "Fil Ed", NY);
    await firstEin(env);
    const sent = answer("on_file", { NY: "ein" });
    await expectRefused(env, await filingId(env), { sent }, needs({ states: [] }));
  });
});

describe("answers where nothing is asked: ask is null, and the same try without them is recorded", () => {
  /** Refused with `sent`; then recorded without, with the EIN status `status`. */
  async function unneeded(filedOn: string, states: Box15, status: string, onFile = EIN_A) {
    const id = await filingId(env);
    for (const ein of ["on_file", "none", "other"] as const) {
      const sent = answer(ein, ein === "on_file" ? states : {}, onFile);
      await expectRefused(env, id, { filedOn, sent }, needs(null));
    }
    const res = await tryFile(env, id, { filedOn });
    expect(res.statusCode, res.body).toBe(200);
    expect((await filedEin(env, id)).map((r) => r.status)).toEqual([status]);
  }

  it.each([
    ["on the day of the first EIN", 10],
    ["the day after", 11],
  ])("filed %s", async (_n, d) => {
    await person(env, "Fil Ed", NY);
    await firstEin(env);
    await unneeded(day(d), { NY: "ein" }, "recorded");
  });

  it("another EIN was in force on the filing date", async () => {
    await setEin(env, EIN_A);
    await person(env, "Fil Ed", NY);
    await noon(env, 10);
    await saveEin(env, EIN_B);
    await noon(env, 12);
    await unneeded(day(9), { NY: "ein" }, "recorded", EIN_B);
  });

  it("the first EIN was saved by an older version, so nobody knows (ruling 9)", async () => {
    await person(env, "Fil Ed", NY);
    await noon(env, 10);
    await savedByOldImage(env, EIN_A);
    await noon(env, 12);
    await unneeded(day(9), { NY: "ein" }, "not_recorded");
  });

  it("no EIN was ever on file", async () => {
    await person(env, "Tex As", [cleanRun()]);
    await noon(env, 12);
    await unneeded(day(9), {}, "missing");
  });

  it("no W-2 in the year", async () => {
    await firstEin(env);
    const id = await filingId(env);
    await expectRefused(env, id, { sent: answer("none") }, needs(null));
    expect((await tryFile(env, id)).statusCode).toBe(200);
  });

  it.each([
    ["940", 0],
    ["941", 1],
  ])("Form %s", async (formType, quarter) => {
    await person(env, "Fil Ed", NY);
    await firstEin(env);
    await env.t.pglite.query("DELETE FROM tax_filings WHERE form_type = $1", [formType]);
    const id = await insertFiling(env as never, { year: 2026, formType, quarter });
    await expectRefused(env, id, { sent: answer("on_file", { NY: "ein" }) }, needs(null));
    const res = await tryFile(env, id);
    const body = res.json() as Record<string, unknown>;
    expect([res.statusCode, Object.keys(body).sort(), body.employerAsFiled]).toEqual([
      200,
      ["employerAsFiled", "filing"],
      null,
    ]);
  });
});

describe("400: not an answer the page can give", () => {
  const good = answer("on_file", { NY: "ein" });
  const { einMasked: _m, ...noMask } = good;
  const { ein: _e, ...noEin } = good;
  const { box15: _b, ...noBox15 } = good;
  it.each([
    ["my EIN in box 15 with box b none", answer("none", { NY: "ein" })],
    ["my EIN in box 15 with box b a different EIN", answer("other", { NY: "ein" })],
    ["another number in box 15 with box b the EIN on file", answer("on_file", { NY: "other" })],
    ["one state right, one not", answer("other", { IL: "ein", NY: "blank" })],
    ["a state that is never asked", { ...good, box15: { NY: "ein", CA: "blank" } }],
    ["a state in lower case", { ...good, box15: { ny: "ein" } }],
    ["not sure in box b", { ...good, ein: "unsure" }],
    ["not sure in box 15", { ...good, box15: { NY: "unsure" } }],
    ["null for a state", { ...good, box15: { NY: null } }],
    ["a list of states", { ...good, box15: ["NY"] }],
    ["one more field", { ...good, note: "x" }],
    ["no mask", noMask],
    ["a mask that is a number", { ...good, einMasked: 1 }],
    ["no box b", noEin],
    ["no box 15", noBox15],
    ["null", null],
    ["a word", "on_file"],
  ])("%s", async (_n, sent) => {
    await person(env, "Fil Ed", [...NY, ...IL]);
    await firstEin(env);
    const id = await filingId(env);
    const want = [400, expect.objectContaining({ error: "invalid_body" })];
    await expectRefused(env, id, { sent }, want);
  });
});

describe("other refusals come first, with or without answers", () => {
  const TRIES = [
    ["without answers", {}],
    ["with the right answers", { sent: answer("on_file", { NY: "blank" }) }],
    ["with a wrong mask", { sent: answer("on_file", { NY: "blank" }, EIN_B) }],
  ] as const;

  it.each(TRIES)(
    "guard: the figures changed, %s: worksheet_changed, and the page's figures are refreshed",
    async (_n, t) => {
      if ("sent" in t) expect(t.sent.ein).toBe("on_file");
      const p = await person(env, "Fil Ed", NY);
      await firstEin(env);
      const id = await filingId(env);
      const { worksheetHash } = await openFiling(env, id);
      const more = [run("2026-06", st("NY"), 4_321)];
      await insertRuns(env, p.employeeId, more);
      const res = await tryFile(env, id, { ...t, hash: worksheetHash });
      expect([res.statusCode, res.json()]).toMatchObject([409, { error: "worksheet_changed" }]);
      expect(res.body).not.toContain("ask");
      const { rows } = await env.t.pglite.query<{ h: string }>(
        "SELECT worksheet_hash AS h FROM tax_filings WHERE id = $1",
        [id],
      );
      expect(rows).toEqual([{ h: w3Hash([{ ...p, runs: [...NY, ...more] }]) }]);
      expect(await written(env)).toMatchObject(nothing);
    },
  );

  it.each(TRIES)("guard: a filing date in the future, %s", async (_n, t) => {
    await person(env, "Fil Ed", NY);
    await firstEin(env);
    const want = [400, expect.objectContaining({ error: "invalid_input" })];
    await expectRefused(env, await filingId(env), { ...t, filedOn: day(13) }, want);
  });

  it.each(TRIES)("guard: a California W-2 on hold for its number, %s", async (_n, t) => {
    await person(env, "Fil Ed", [...NY, ...CA]);
    await firstEin(env);
    const want = [409, { error: "w2_not_ready", issues: ["missing_state_id"] }];
    await expectRefused(env, await filingId(env), { ...t, hash: "0".repeat(64) }, want);
  });
});

it("a refused try does not keep the worksheet it refreshed on the way", async () => {
  const p = await person(env, "Fil Ed", NY);
  await firstEin(env);
  const id = await filingId(env);
  await openFiling(env, id);
  const more = [run("2026-06", st("NY"), 4_321)];
  await insertRuns(env, p.employeeId, more);
  // The hash of today's figures, worked out here: the stored worksheet is still the old one.
  const hash = w3Hash([{ ...p, runs: [...NY, ...more] }]);
  await expectRefused(env, id, { hash }, needs({ states: ["NY"] }));
});

describe("the day of the first EIN is the company-local day; filed on January 9", () => {
  it.each([
    ["Europe/Madrid", "the day before, at noon", "2027-01-08T11:00:00Z", false],
    [
      "Europe/Madrid",
      "at 00:00:30 on the filing date (the day before in UTC)",
      "2027-01-08T23:00:30Z",
      false,
    ],
    ["Europe/Madrid", "at 23:59:30 on the filing date", "2027-01-09T22:59:30Z", false],
    [
      "Europe/Madrid",
      "at 00:00:30 the next day (still the filing date in UTC)",
      "2027-01-09T23:00:30Z",
      true,
    ],
    [
      "America/Chicago",
      "at 23:59:30 on the filing date (the next day in UTC)",
      "2027-01-10T05:59:30Z",
      false,
    ],
    ["America/Chicago", "at 00:00:30 the next day", "2027-01-10T06:00:30Z", true],
  ])("%s, saved %s", async (tz, _n, iso, asked) => {
    env.t.config.appTz = tz;
    const p = await person(env, "Fil Ed", NY);
    await setClock(env, iso);
    await saveEin(env, EIN_A);
    await noon(env, 12);
    const id = await filingId(env);
    const sent = answer("on_file", { NY: "blank" });
    if (asked) {
      await expectRefused(env, id, {}, needs({ states: ["NY"] }));
      expect((await tryFile(env, id, { sent })).statusCode).toBe(200);
    } else {
      await expectRefused(env, id, { sent }, needs(null));
      expect((await tryFile(env, id)).statusCode).toBe(200);
    }
    expect((await filedEin(env, id)).map((r) => r.ein)).toEqual([digits(EIN_A)]);
    expect(await filedLines(env, id, p.employeeId)).toEqual([["NY", asked ? null : "ein_default"]]);
  });
});

describe("(a) something changes between the question and the answer", () => {
  it("another EIN: the answer about the first one is refused; the new question is about the new one", async () => {
    const p = await person(env, "Fil Ed", NY);
    await firstEin(env);
    const id = await filingId(env);
    await expectRefused(env, id, {}, needs({ states: ["NY"] }));
    await typo(env, EIN_B);
    for (const [ein, box15] of PAIRS) {
      const sent = answer(ein, { NY: box15 });
      await expectRefused(env, id, { sent }, needs({ ein: EIN_B, states: ["NY"] }));
    }
    await fileSent(env, { ein: "on_file", box15: { NY: "ein" } }, EIN_B);
    expect(await allForms(env, [p])).toEqual(expForms([p], EIN_B, { NY: digits(EIN_B) }));
  });

  it.each(["on_file", "none", "other"] as BoxB[])(
    "the New York number is entered: box b %s is still asked, New York is not, and the number prints",
    async (ein) => {
      const p = await person(env, "Fil Ed", NY);
      await firstEin(env);
      const id = await filingId(env);
      await expectRefused(env, id, {}, needs({ states: ["NY"] }));
      await typeNumber(env, "004170417", "NY");
      const old = { sent: answer(ein, { NY: "blank" }) };
      await expectRefused(env, id, old, needs({ states: [] }));
      await fileSent(env, { ein, box15: {} });
      const shown = ein === "none" ? null : EIN_A;
      expect(await allForms(env, [p])).toEqual(expForms([p], shown, { NY: "004170417" }));
    },
  );

  it("another filing date, on which the EIN was on file: the questions go away, and come back with the first date", async () => {
    await person(env, "Fil Ed", NY);
    await firstEin(env);
    const id = await filingId(env);
    const sent = answer("none", { NY: "blank" });
    await expectRefused(env, id, { filedOn: day(10), sent }, needs(null));
    await expectRefused(env, id, { filedOn: day(9) }, needs({ states: ["NY"] }));
    expect((await tryFile(env, id, { sent })).statusCode).toBe(200);
  });
});

describe("an EIN save against marking filed: the other request runs to its end just before the transaction", () => {
  /** `other` first, then the filing `t`; the answer, and nothing recorded unless 200. */
  async function race(id: number, other: () => Promise<unknown>, t: Parameters<typeof tryFile>[2]) {
    const { worksheetHash: hash } = await openFiling(env, id);
    let between: string[] = [];
    const { result, transactions } = await beforeTransaction(
      env,
      0,
      async () => {
        await other();
        between = await allTables(env);
      },
      () => tryFile(env, id, { ...t, hash }),
    );
    expect(transactions).toBeGreaterThan(0);
    if (result.statusCode !== 200) expect(await allTables(env)).toEqual(between);
    return [result.statusCode, result.json()];
  }

  it.each([
    ["filed on the day before", 9, { states: ["NY"] } as Ask],
    ["guard: filed on the day of the save", 10, null],
  ])("%s: the first EIN is saved first", async (_n, d, ask) => {
    await person(env, "Fil Ed", NY);
    await release(env, "NY");
    await noon(env, 10);
    const id = await filingId(env);
    const got = await race(id, () => saveEin(env, EIN_A), { filedOn: day(d) });
    if (ask) expect(got).toEqual(needs(ask));
    else expect(got).toMatchObject([200, { einAsFiled: null }]);
    expect(await statusOf(id)).toBe(ask ? "ready" : "filed");
  });

  it.each(PAIRS)(
    "another EIN is saved first; the answer (box b %s, box 15 %s) was about the one before",
    async (ein, box15) => {
      await person(env, "Fil Ed", NY);
      await firstEin(env);
      const id = await filingId(env);
      const sent = answer(ein, { NY: box15 });
      const got = await race(id, () => typo(env, EIN_B), { sent });
      expect(got).toEqual(needs({ ein: EIN_B, states: ["NY"] }));
      expect(await statusOf(id)).toBe("ready");
    },
  );

  it("a New York number is saved first: New York is no longer asked", async () => {
    await person(env, "Fil Ed", NY);
    await firstEin(env);
    const t = { sent: answer("on_file", { NY: "ein" }) };
    const got = await race(await filingId(env), () => typeNumber(env, "004170417", "NY"), t);
    expect(got).toEqual(needs({ states: [] }));
  });

  it.each(PAIRS)(
    "the filing comes first (box b %s, box 15 %s), then the other EIN is saved: the year keeps what was answered",
    async (ein, box15) => {
      const p = await person(env, "Fil Ed", NY);
      const a = await firstEin(env);
      const id = await filingId(env);
      const { result } = await beforeTransaction(
        env,
        0,
        () => fileSent(env, { ein, box15: { NY: box15 } }),
        () => put(env, { ein: EIN_B, einChangeReason: "typed_wrong" }),
      );
      expect([result.statusCode, result.json()]).toMatchObject([200, { einChanged: true }]);
      const [row] = await filedEin(env, id);
      expect(row?.ct).toBe(ein === "on_file" ? a : null);
      expect(await companyEin(env)).not.toBe(a);
      const shown = ein === "none" ? null : EIN_A;
      const ids = { NY: box15 === "ein" ? digits(EIN_A) : null };
      expect(await allForms(env, [p])).toEqual(expForms([p], shown, ids));
    },
  );

  it("guard: the filing comes first, then the first EIN: recorded without an EIN, nothing was asked", async () => {
    const p = await person(env, "Fil Ed", NY);
    await release(env, "NY");
    await noon(env, 10);
    const id = await filingId(env);
    const { result } = await beforeTransaction(
      env,
      0,
      async () => {
        const res = await tryFile(env, id);
        expect([res.statusCode, res.json()]).toMatchObject([200, { einAsFiled: null }]);
      },
      () => put(env, { ein: EIN_A }),
    );
    expect(result.statusCode).toBe(200);
    expect((await storedEins(env)).map((r) => r.status)).toEqual(["missing", "recorded"]);
    expect((await filedEin(env, id)).map((r) => r.status)).toEqual(["missing"]);
    expect(await allForms(env, [p])).toEqual(expForms([p], null, { NY: null }));
  });
});

it("the mask in the question is the one the company page shows", async () => {
  await person(env, "Fil Ed", NY);
  await firstEin(env);
  const url = "/api/admin/company";
  const page = await env.t.app.inject({ method: "GET", url, headers: env.admin });
  const { einMasked } = (page.json() as { company: { einMasked: string } }).company;
  expect(einMasked).toBe(mask(EIN_A));
  const res = await tryFile(env, await filingId(env));
  expect(res.json()).toMatchObject({ ask: { einMasked } });
});
