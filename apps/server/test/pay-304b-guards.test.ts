/**
 * PAY-304 item 2, PR 1 — years filed by v1.40.0, whose rows the new reader
 * also reads: released, without tax, box b missing or not known, no state
 * line, a state other than New York and Illinois. Every form, issue and hash
 * must stay what it is. All filed through the real route and all green on
 * 3ef1428 ("guard:"); a reader that takes too much turns them red.
 * Independent test author; the implementer may not edit this file. Synthetic
 * data only. The first block checks the test helper itself: the rows that
 * pay-304b-harness.ts writes are the rows the app writes.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { cleanRun, type Env222, hold, holdMail, run, visible } from "./pay-222-harness.js";
import { ciphertext, corruptNumber, release, typeNumber } from "./pay-222-p2-pr2-harness.js";
import { recompute } from "./pay-236-harness.js";
import { digits, EIN_A, EIN_B } from "./pay-299-harness.js";
import { boot299b, file, filedEin, savedByOldImage, storedEins, typo } from "./pay-299b-harness.js";
import {
  allForms,
  dailyJob,
  expForms,
  FILED_ON,
  fileAnswered,
  filedLines,
  firstEin,
  type Named,
  noon,
  onList,
  person,
  type Printed,
  reset304b,
  rowsOf,
  w3Hash,
  worksheetHashes,
} from "./pay-304b-harness.js";
import { insertRuns, setEin } from "./w2-state-harness.js";
import { type FxRun, st } from "./w2-state-oracle.js";

let env: Env222;
beforeAll(async () => {
  env = await boot299b();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset304b(env));

const A = digits(EIN_A);
const NY = [run("2026-03", st("NY"))];
const ZERO = [run("2026-03", st("NY"), 0)];

describe("the helper writes what the app writes", () => {
  /** The filing, its figures and its audit event, without ids, times and what PR 2 adds. */
  async function written() {
    const audits = await rowsOf(env, "audit_events", ["id", "created_at"]);
    return {
      filing: (await rowsOf(env, "tax_filings", ["id", "created_at", "updated_at"])).filter((r) =>
        r.includes('"w2_w3"'),
      ),
      figures: await rowsOf(env, "w2_filed_figures", ["id", "filing_id", "created_at"]),
      audit: audits
        .map((r) => JSON.parse(r) as Record<string, unknown>)
        .filter((r) => r.action === "tax_filing.file")
        .map(({ actor_id: _who, entity_id: _id, ...r }) => {
          const { w2OwnerAnswers: _new, ...after } = r.after as Record<string, unknown>;
          return { ...r, after };
        }),
    };
  }
  const unfile = async () => {
    await env.t.pglite.exec(`DELETE FROM audit_events WHERE action = 'tax_filing.file';
      TRUNCATE w2_filed_figures; DELETE FROM tax_filings WHERE form_type = 'w2_w3'`);
  };

  it("guard: box b recorded, both states on the EIN, a California number: filed by the app on the day of the EIN", async () => {
    await typeNumber(env);
    const runs = [...NY, run("2026-04", st("IL"), 7_700), run("2026-05", st("CA"), 1_234)];
    const people = [await person(env, "Three States", runs), await person(env, "Zed Zero", ZERO)];
    await firstEin(env);
    await file(env, "2027-01-10");
    const real = await written();
    expect(real.figures).toHaveLength(2);
    await unfile();
    await fileAnswered(env, people, {
      ein: "on_file",
      box15: { IL: "ein", NY: "ein" },
      entered: { CA: await ciphertext(env) },
      filedOn: "2027-01-10",
    });
    expect(await written()).toEqual(real);
  });

  it("guard: box b missing, no New York number (released): filed by the app before the EIN", async () => {
    const people = [await person(env, "Fil Ed", NY), await person(env, "Zed Zero", ZERO)];
    await release(env, "NY");
    await noon(env, 9);
    await file(env, FILED_ON);
    const real = await written();
    expect(real.figures).toHaveLength(2);
    await unfile();
    await firstEin(env);
    await fileAnswered(env, people, { ein: "none", box15: { NY: "blank" } });
    expect(await written()).toEqual(real);
  });
});

/**
 * Filed through the real route on the 9th, then: every form and issue; after
 * a later EIN, two daily jobs and a correction the same again; no filed row
 * changes. Box b missing: nothing is on file when it is filed, and the first
 * EIN is saved on the 10th (filed after that, PR 2 asks the owner first).
 */
async function staysAsFiled(
  people: readonly Named[],
  want: { ein: string | null; ids: Printed; numbers: string[][]; lines: unknown[] },
): Promise<void> {
  await noon(env, 9);
  const id = await file(env, FILED_ON);
  if (want.ein === null) await firstEin(env);
  const filed = await rowsOf(env, "w2_filed_figures");
  const check = async () => {
    const lines = [];
    const numbers = [];
    for (const { employeeId } of people) {
      lines.push(await filedLines(env, id, employeeId));
      const row = await onList(env, employeeId);
      expect(row.blocked).toBe(false);
      numbers.push(row.numbers);
    }
    expect({ lines, numbers }).toEqual({ lines: want.lines, numbers: want.numbers });
    expect(await allForms(env, people)).toEqual(expForms(people, want.ein, want.ids));
    expect(await worksheetHashes(env, id)).toEqual([w3Hash(people), w3Hash(people)]);
  };
  await check();
  await noon(env, 16);
  await typo(env, EIN_B);
  await dailyJob(env);
  await dailyJob(env);
  await recompute(env as never, id);
  await check();
  expect(await rowsOf(env, "w2_filed_figures")).toEqual(filed);
}

describe("filed by v1.40.0 with box b missing", () => {
  it.each(["NY", "IL"])("guard: %s released, on two W-2s, one without tax", async (state) => {
    const people = [
      await person(env, "Fil Ed", [run("2026-03", st(state))]),
      await person(env, "Zed Zero", [run("2026-03", st(state), 0)]),
    ];
    await release(env, state);
    await staysAsFiled(people, {
      ein: null,
      ids: { [state]: null },
      lines: [[[state, null]], [[state, null]]],
      numbers: [[`warn state_id_released ${state}`], [`warn missing_state_id_zero_tax ${state}`]],
    });
  });

  it("guard: New York without tax only, nothing released: it is not shown as released", async () => {
    const people = [await person(env, "Zed Zero", ZERO)];
    await staysAsFiled(people, {
      ein: null,
      ids: { NY: null },
      lines: [[["NY", null]]],
      numbers: [["warn missing_state_id_zero_tax NY"]],
    });
    const res = await env.t.app.inject({
      method: "GET",
      url: "/api/admin/company/state-ids",
      headers: env.admin,
    });
    expect((res.json() as { needed: unknown[] }).needed).toEqual([]);
  });

  it("guard: no state line", async () => {
    const people = [await person(env, "Tex As", [cleanRun()])];
    await staysAsFiled(people, { ein: null, ids: {}, lines: [[]], numbers: [[]] });
  });

  it("guard: an entered New York number and California released", async () => {
    const number = "004170417";
    await typeNumber(env, number, "NY");
    const people = [await person(env, "Two States", [...NY, run("2026-05", st("CA"), 1_234)])];
    await release(env, "CA");
    await staysAsFiled(people, {
      ein: null,
      ids: { CA: null, NY: number },
      lines: [
        [
          ["CA", null],
          ["NY", "entered"],
        ],
      ],
      numbers: [["warn state_id_released CA"]],
    });
  });
});

describe("filed by v1.40.0 with an EIN in box b", () => {
  it("guard: New York and Illinois on the EIN; California released, and without tax: only California is blank", async () => {
    await setEin(env, EIN_A);
    const people = [
      await person(env, "Three States", [
        ...NY,
        run("2026-04", st("IL"), 7_700),
        run("2026-05", st("CA"), 1_234),
      ]),
      await person(env, "Cal Zero", [run("2026-05", st("CA"), 0)]),
    ];
    await release(env, "CA");
    await staysAsFiled(people, {
      ein: EIN_A,
      ids: { CA: null, IL: A, NY: A },
      lines: [
        [
          ["CA", null],
          ["IL", "ein_default"],
          ["NY", "ein_default"],
        ],
        [["CA", null]],
      ],
      numbers: [["warn state_id_released CA"], ["warn missing_state_id_zero_tax CA"]],
    });
  });

  it("guard: a New York number that can't be read, released: blank with the reason it was released for, also without tax", async () => {
    await setEin(env, EIN_A);
    await typeNumber(env, "004170417", "NY");
    await corruptNumber(env, "NY");
    const people = [await person(env, "Fil Ed", NY), await person(env, "Zed Zero", ZERO)];
    await release(env, "NY");
    await staysAsFiled(people, {
      ein: EIN_A,
      ids: { NY: null },
      lines: [[["NY", null]], [["NY", null]]],
      // Without tax too: this W-2 was held for the number, so the release is its reason.
      numbers: [["warn state_id_released NY"], ["warn state_id_released NY"]],
    });
  });

  it("guard: not known which EIN (an older version saved it without a record): the EIN on file, also as the New York number", async () => {
    await setEin(env, EIN_A);
    const p = await person(env, "Fil Ed", NY);
    await noon(env, 10);
    await savedByOldImage(env, EIN_B);
    await noon(env, 12);
    expect(await storedEins(env)).toEqual([]);
    const id = await file(env, FILED_ON);
    expect((await filedEin(env, id)).map((r) => r.status)).toEqual(["not_recorded"]);
    expect(await filedLines(env, id, p.employeeId)).toEqual([["NY", "ein_default"]]);
    expect(await allForms(env, [p])).toEqual(expForms([p], EIN_B, { NY: digits(EIN_B) }));
    expect((await onList(env, p.employeeId)).numbers).toEqual([]);
  });
});

it("guard: the hold warning mail still names New York when the owner released it", async () => {
  await person(env, "Nina Released", NY);
  await release(env, "NY");
  await noon(env, 9);
  await file(env, FILED_ON);
  await firstEin(env);
  await (await hold()).sendW2HoldWarnings(env.deps, { today: "2027-01-20" });
  const [mail] = await holdMail(env);
  const text = visible(mail?.bodyHtml ?? "");
  expect(text).toContain("New York");
  expect(text).toContain("Nina Released");
});

it("guard: a year that is not filed takes nothing from a filed one: an open 2026 after 2025", async () => {
  const runs: FxRun[] = [run("2025-03", st("NY"))];
  const p = await person(env, "Fil Ed", runs);
  await firstEin(env);
  await fileAnswered(env, [p], { ein: "none", box15: {}, year: 2025 });
  await insertRuns(env, p.employeeId, NY);
  const open = { ...p, runs: [...runs, ...NY] };
  expect(await allForms(env, [open])).toEqual(expForms([open], EIN_A, { NY: A }));
});
