/**
 * PAY-304 item 2, PR 1 — what the forms of a filed year print when New York
 * or Illinois was filed without a number: the W-3, Copy D, the employee
 * packet and a stored version. Independent test author, fail-first on
 * 3ef1428; the implementer may not edit this file. The rule, the sources and
 * how the filed rows get into the database: pay-304b-harness.ts. "guard:" =
 * green before the change too. Synthetic data only.
 *
 * Amounts, worked out by hand for one run of 5,123.47: federal 611.29, Social
 * Security 317.66, Medicare 74.29, state 187.31 (other states: as given).
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { cleanRun, type Env222, run } from "./pay-222-harness.js";
import { CA_ID, ciphertext, release, typeNumber } from "./pay-222-p2-pr2-harness.js";
import { digits, EIN_A } from "./pay-299-harness.js";
import { boot299b } from "./pay-299b-harness.js";
import {
  allForms,
  type Box15,
  type BoxB,
  expForms,
  fileAnswered,
  filedLines,
  firstEin,
  onList,
  person,
  type Printed,
  reset304b,
  w3Hash,
  w3Page,
  worksheetHashes,
} from "./pay-304b-harness.js";
import { st } from "./w2-state-oracle.js";

let env: Env222;
beforeAll(async () => {
  env = await boot299b();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset304b(env));

const A = digits(EIN_A);
const BOX_B: [BoxB, string | null][] = [
  ["on_file", EIN_A],
  ["none", null],
  ["other", EIN_A],
];
const EACH = (["NY", "IL"] as const).flatMap((state) =>
  BOX_B.map(([ein, shows]) => [state, ein, shows] as const),
);

it("guard: the oracle's W-3 of one New York run, by hand", () => {
  const people = [{ employeeId: 1, runs: [run("2026-03", st("NY"))] }];
  const amounts = ["5123.47", "611.29", "5123.47", "317.66", "5123.47", "74.29"];
  expect(w3Page(people, EIN_A, { NY: null }).slice(7)).toEqual([
    ...amounts,
    ...["NY", "5123.47", "187.31"],
  ]);
});

describe("one state, answered no number", () => {
  it.each(EACH)(
    "%s, tax withheld, box b %s: state, wages and tax print, the number is blank, nothing is on hold",
    async (state, ein, shows) => {
      const people = [await person(env, "Fil Ed", [run("2026-03", st(state))])];
      await firstEin(env);
      const id = await fileAnswered(env, people, { ein, box15: { [state]: "blank" } });
      expect(await onList(env, people[0]?.employeeId as number)).toEqual({
        blocked: false,
        sources: { [state]: null },
        numbers: [`warn state_id_released ${state}`],
      });
      expect(await allForms(env, people)).toEqual(expForms(people, shows, { [state]: null }));
      // Not one amount moves: the W-3 stored, the W-3 of today, and the one worked out here.
      expect(await worksheetHashes(env, id)).toEqual([w3Hash(people), w3Hash(people)]);
    },
  );

  it.each(EACH.filter(([, ein]) => ein !== "none"))(
    "%s, no tax withheld, box b %s: the number is blank, the tax prints as 0.00",
    async (state, ein, shows) => {
      const people = [await person(env, "Zed Zero", [run("2026-03", st(state), 0)])];
      await firstEin(env);
      const id = await fileAnswered(env, people, { ein, box15: { [state]: "blank" } });
      expect(await onList(env, people[0]?.employeeId as number)).toEqual({
        blocked: false,
        sources: { [state]: null },
        numbers: [`warn missing_state_id_zero_tax ${state}`],
      });
      const forms = expForms(people, shows, { [state]: null });
      expect(JSON.stringify(forms)).toContain('"0.00"');
      expect(await allForms(env, people)).toEqual(forms);
      expect(await worksheetHashes(env, id)).toEqual([w3Hash(people), w3Hash(people)]);
    },
  );

  it.each(BOX_B)(
    "New York with and without tax on two W-2s, box b %s: one answer, both blank, neither on hold",
    async (ein, shows) => {
      const people = [
        await person(env, "Tax Ed", [run("2026-03", st("NY"))]),
        await person(env, "Zed Zero", [run("2026-03", st("NY"), 0)]),
      ];
      await firstEin(env);
      await fileAnswered(env, people, { ein, box15: { NY: "blank" } });
      const rows = [];
      for (const p of people) rows.push(await onList(env, p.employeeId));
      const blank = { blocked: false, sources: { NY: null } };
      expect(rows).toEqual([
        { ...blank, numbers: ["warn state_id_released NY"] },
        { ...blank, numbers: ["warn missing_state_id_zero_tax NY"] },
      ]);
      expect(await allForms(env, people)).toEqual(expForms(people, shows, { NY: null }));
    },
  );
});

it.each(BOX_B)(
  "Config lists the answered state as left blank on a filed year, box b %s; the state on the EIN is not listed",
  async (ein) => {
    const people = [await person(env, "New York", [run("2026-03", st("NY"))])];
    if (ein === "on_file") {
      people.push(await person(env, "Ill Inois", [run("2026-03", st("IL"), 7_700)]));
    }
    await firstEin(env);
    const box15: Box15 = ein === "on_file" ? { IL: "ein", NY: "blank" } : { NY: "blank" };
    await fileAnswered(env, people, { ein, box15 });
    const url = "/api/admin/company/state-ids";
    const res = await env.t.app.inject({ method: "GET", url, headers: env.admin });
    expect((res.json() as { needed: unknown }).needed).toEqual([
      { stateCode: "NY", taxYear: 2026, reason: "released", filed: true, releasedNoRecord: 1 },
    ]);
  },
);

describe("several states", () => {
  it.each([
    ["Illinois blank, New York the EIN", { IL: "blank", NY: "ein" }, { IL: null, NY: A }],
    ["New York blank, Illinois the EIN", { IL: "ein", NY: "blank" }, { IL: A, NY: null }],
    ["both blank", { IL: "blank", NY: "blank" }, { IL: null, NY: null }],
  ] satisfies [string, Box15, Printed][])(
    "two W-2s and one without a state line: %s; the W-3 shows X and no number",
    async (_n, box15, printed) => {
      const people = [
        await person(env, "Ill Inois", [run("2026-03", st("IL"), 7_700)]),
        await person(env, "New York", [run("2026-03", st("NY"))]),
        await person(env, "Tex As", [cleanRun()]),
      ];
      await firstEin(env);
      const id = await fileAnswered(env, people, { ein: "on_file", box15 });
      expect(await allForms(env, people)).toEqual(expForms(people, EIN_A, printed));
      expect(await worksheetHashes(env, id)).toEqual([w3Hash(people), w3Hash(people)]);
    },
  );

  it.each([
    ["on_file", { IL: "blank", NY: "ein" }, { IL: null, NY: A }],
    ["on_file", { IL: "ein", NY: "blank" }, { IL: A, NY: null }],
    ["on_file", { IL: "blank", NY: "blank" }, { IL: null, NY: null }],
    ["other", { IL: "blank", NY: "blank" }, { IL: null, NY: null }],
    ["none", { IL: "blank", NY: "blank" }, { IL: null, NY: null }],
  ] satisfies [BoxB, Box15, Printed][])(
    "one W-2 with California (its own number), Illinois and New York, box b %s, %j: two forms, New York with the whole year's wages",
    async (ein, box15, printed) => {
      await typeNumber(env);
      const runs = [
        run("2026-03", st("NY")),
        run("2026-04", st("IL"), 7_700),
        run("2026-05", st("CA"), 1_234),
      ];
      const people = [await person(env, "Three States", runs)];
      await firstEin(env);
      const id = await fileAnswered(env, people, {
        ein,
        box15,
        entered: { CA: await ciphertext(env) },
      });
      const shows = ein === "none" ? null : EIN_A;
      const ids = { CA: CA_ID, ...printed };
      expect(await allForms(env, people)).toEqual(expForms(people, shows, ids));
      expect(await worksheetHashes(env, id)).toEqual([w3Hash(people), w3Hash(people)]);
    },
  );

  it.each(BOX_B)(
    "an entered New York number wins, box b %s: it prints; Illinois, answered no number, is blank",
    async (ein, shows) => {
      const number = "004170417";
      await typeNumber(env, number, "NY");
      const people = [
        await person(env, "Ill Inois", [run("2026-03", st("IL"), 7_700)]),
        await person(env, "New York", [run("2026-03", st("NY"))]),
      ];
      await firstEin(env);
      const entered = { NY: await ciphertext(env, "NY") };
      await fileAnswered(env, people, { ein, box15: { IL: "blank" }, entered });
      const [il, ny] = people.map((p) => p.employeeId) as [number, number];
      expect([await onList(env, il), await onList(env, ny)]).toEqual([
        { blocked: false, sources: { IL: null }, numbers: ["warn state_id_released IL"] },
        { blocked: false, sources: { NY: "entered" }, numbers: [] },
      ]);
      expect(await allForms(env, people)).toEqual(
        expForms(people, shows, { IL: null, NY: number }),
      );
    },
  );
});

describe("Illinois was released (left blank) before the first EIN was saved", () => {
  const filed = async (answer: "blank" | "ein") => {
    const people = [await person(env, "Ill Inois", [run("2026-03", st("IL"), 7_700)])];
    await release(env, "IL");
    await firstEin(env);
    const id = await fileAnswered(env, people, { ein: "on_file", box15: { IL: answer } });
    expect(await filedLines(env, id, people[0]?.employeeId as number)).toEqual([
      ["IL", answer === "ein" ? "ein_default" : null],
    ]);
    return people;
  };

  it("answered no number: blank, although the release no longer applies", async () => {
    const people = await filed("blank");
    expect(await allForms(env, people)).toEqual(expForms(people, EIN_A, { IL: null }));
  });

  it("guard: answered my EIN: the EIN prints, the old release does not come back", async () => {
    const people = await filed("ein");
    expect(await allForms(env, people)).toEqual(expForms(people, EIN_A, { IL: A }));
  });
});
