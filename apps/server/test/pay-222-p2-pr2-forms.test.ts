/**
 * PAY-222 part 2, PR 2 + PR 3 — C2: what a released W-2 and the W-3 print.
 * Box 15 shows the state code and a truly blank number; every other box is
 * the same as before the release, to the cent. payroll-calc-auditor,
 * fail-first on 22d3f2b. Contract and sources: pay-222-p2-pr2-harness.ts.
 *
 * Expected values come from the auditor's oracles (w2-state-oracle.ts,
 * w2-state-forms-oracle.ts), never from the code under test. The app does not
 * render a Copy A for the W-2 (it prints Copies B, C, 2 and D), so "Copy A"
 * is covered by the W-3 and the same input values.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as documents from "@payroll/documents";
import { w2InputFor, w3InputFor } from "../src/filings/annual.js";
import { type Env222, run } from "./pay-222-harness.js";
import {
  bootPr2,
  CA_AMOUNTS,
  CA_ID,
  caRun,
  copyD,
  holdFor,
  NC,
  noLogin,
  online,
  packet,
  pdf,
  REASONS,
  release,
  resetPr2,
  TOO_LONG,
  typeNumber,
  w3Url,
} from "./pay-222-p2-pr2-harness.js";
import { pageStrings } from "./pay-223-harness.js";
import { enterStateId } from "./w2-state-harness.js";
import {
  ALL_COPIES,
  expectedFilled,
  filledFields,
  textOf,
  W2_2026_ROWS,
  W3_2026,
  W3_CHECKED,
  w2Path,
} from "./w2-state-forms-oracle.js";
import { boxStrings, expBoxes, expLines, type FxRun, money, st } from "./w2-state-oracle.js";

let env: Env222;
beforeAll(async () => {
  env = await bootPr2();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => resetPr2(env));

const opts = { requireBundledForm: true };

/** Expected filled fields of Copies B, C, 2 and D; `ids` holds the numbers that print. */
function expW2(id: number, first: string, runs: readonly FxRun[], ids: Record<string, string>) {
  return expectedFilled(ALL_COPIES, {
    ein: "00-0000001",
    employerNameAddress: "Example Corp",
    controlNumber: String(id),
    employeeFirstName: first,
    employeeLastName: "Synthetic",
    boxes: boxStrings(expBoxes(runs, 2026)),
    states: expLines(runs, 2026).map((l) => ({
      state: l.state,
      stateId: ids[l.state] ?? null,
      box16: money(l.box16 ?? 0),
      box17: money(l.box17 ?? 0),
    })),
    locals: [],
  });
}

async function filledW2(id: number): Promise<Record<string, string | true>> {
  const input = await w2InputFor(env.deps, id, 2026, opts);
  const forms = await documents.prepareW2Forms(input, ALL_COPIES as never);
  expect(forms.length).toBe(1);
  return filledFields(forms[0]);
}

/** Expected filled fields of the W-3 over `all` employees' runs. */
function expW3Fields(all: readonly (readonly FxRun[])[], b15: string, id: string | null) {
  const boxes = all.map((r) => expBoxes(r, 2026));
  const lines = all.flatMap((r) => expLines(r, 2026));
  const sum = (k: "box1" | "box2" | "box3" | "box4" | "box5" | "box6") =>
    money(boxes.reduce((s, b) => s + b[k], 0));
  const out: Record<string, string | true> = {
    [W3_2026.w2Count.name]: String(all.length),
    [W3_2026.ein.name]: "00-0000001",
    [W3_2026.employerName.name]: "Example Corp",
    [W3_2026.box1Wages.name]: sum("box1"),
    [W3_2026.box2FederalWithheld.name]: sum("box2"),
    [W3_2026.box3SsWages.name]: sum("box3"),
    [W3_2026.box4SsTax.name]: sum("box4"),
    [W3_2026.box5MedicareWages.name]: sum("box5"),
    [W3_2026.box6MedicareTax.name]: sum("box6"),
    [W3_2026.box15State.name]: b15,
    [W3_2026.box16StateWages.name]: money(lines.reduce((s, l) => s + (l.box16 ?? 0), 0)),
    [W3_2026.box17StateTax.name]: money(lines.reduce((s, l) => s + (l.box17 ?? 0), 0)),
  };
  if (id !== null) out[W3_2026.box15StateId.name] = id;
  for (const n of W3_CHECKED) out[n] = true;
  return out;
}

async function filledW3(): Promise<Record<string, string | true>> {
  return filledFields(await documents.prepareW3(await w3InputFor(env.deps, 2026, opts)));
}

describe("oracle check", () => {
  it("guard: the oracle gives the amounts worked out by hand for one California run", () => {
    const b = boxStrings(expBoxes([caRun()], 2026));
    const [line] = expLines([caRun()], 2026);
    expect([
      b.box1Wages,
      b.box2FederalWithheld,
      b.box4SsTax,
      b.box6MedicareTax,
      money(line?.box17 ?? 0),
    ]).toEqual([...CA_AMOUNTS]);
  });
});

describe("C2: Copies B, C, 2 and D of a released W-2", () => {
  it.each(REASONS)(
    "%s: box 15 = CA and an empty number field; every other field as computed",
    async (reason) => {
      const id = await noLogin(env, "Cal Synthetic", [caRun()]);
      await holdFor(env, reason);
      await release(env);
      const input = await w2InputFor(env.deps, id, 2026, opts);
      const [doc] = await documents.prepareW2Forms(input, ALL_COPIES as never);
      const row = W2_2026_ROWS;
      expect(
        ALL_COPIES.map((c) => [
          textOf(doc, w2Path(c, row.state[0].sub)),
          textOf(doc, w2Path(c, row.stateId[0].sub)),
        ]),
      ).toEqual(ALL_COPIES.map(() => ["CA", ""]));
      expect(filledFields(doc)).toEqual(expW2(id, "Cal", [caRun()], {}));
    },
  );

  it("the released form equals the form with the number, minus the number", async () => {
    const id = await noLogin(env, "Cal Synthetic", [caRun()]);
    await release(env);
    const released = await filledW2(id);
    await typeNumber(env);
    const withNumber = await filledW2(id);
    expect(withNumber).toEqual(expW2(id, "Cal", [caRun()], { CA: CA_ID }));
    const numberFields = ALL_COPIES.map((c) => w2Path(c, W2_2026_ROWS.stateId[0].sub));
    expect(
      Object.fromEntries(Object.entries(withNumber).filter(([k]) => !numberFields.includes(k))),
    ).toEqual(released);
  });

  it("(g) two states, CA released and NC with a number: row 1 CA blank, row 2 NC with its number", async () => {
    const runs = [caRun(), run("2026-05", NC, 9_907)];
    const id = await noLogin(env, "Two Synthetic", runs);
    await enterStateId(env, "NC", "00000004");
    await release(env);
    expect(await filledW2(id)).toEqual(expW2(id, "Two", runs, { NC: "00000004" }));
  });

  it.each(REASONS)(
    "%s: the served PDFs show CA and the amounts, and no number, mask or placeholder",
    async (reason) => {
      const a = await online(env, "Cal Synthetic", [caRun()]);
      await holdFor(env, reason);
      await release(env);
      const served = [
        [copyD(a.employeeId), env.admin, [0]],
        ["/api/my/w2/2026/pdf", a.session, [0, 2, 4]],
        [packet(a.employeeId), env.admin, [0, 2, 4]],
      ] as const;
      for (const [url, who, formPages] of served) {
        const res = await pdf(env, url, who);
        expect(res.statusCode, `${url} ${res.statusCode}`).toBe(200);
        const pages = await pageStrings(res.rawPayload);
        for (const p of formPages) {
          expect(pages[p]).toEqual(expect.arrayContaining(["CA", ...CA_AMOUNTS]));
        }
        const text = pages.flat().join(" ");
        expect(text).not.toMatch(/PENDING|APPLIED|UNKNOWN|NONE|N\/A|•|\*\*/i);
        expect(text).not.toContain(TOO_LONG.slice(0, 10));
      }
    },
  );
});

describe("C2 / PR 3: the W-3 of a released year", () => {
  it.each(REASONS)(
    "%s: box 15 = CA and an empty number field; boxes c, 1-6, 16 and 17 = the sums of the W-2s",
    async (reason) => {
      await noLogin(env, "Cal Synthetic", [caRun()]);
      await noLogin(env, "Cam Synthetic", [caRun("2026-07")]);
      await holdFor(env, reason);
      await release(env);
      expect(await filledW3()).toEqual(expW3Fields([[caRun()], [caRun("2026-07")]], "CA", null));
      const res = await pdf(env, w3Url());
      expect(res.statusCode).toBe(200);
      expect((await pageStrings(res.rawPayload)).flat()).toEqual(
        expect.arrayContaining(["CA", "10246.94", "374.62"]), // 2 x 5,123.47 and 2 x 187.31
      );
    },
  );

  it("(g) several states: box 15 stays X with no number, before and after the release", async () => {
    const cal = [caRun()];
    const nora = [run("2026-05", NC, 9_907)];
    await noLogin(env, "Cal Synthetic", cal);
    await noLogin(env, "Nora Synthetic", nora);
    await enterStateId(env, "NC", "00000004");
    await release(env);
    const released = await filledW3();
    expect(released).toEqual(expW3Fields([cal, nora], "X", null));
    await typeNumber(env); // the same W-3 when CA has its number
    expect(await filledW3()).toEqual(released);
  });

  it("guard: one state with a number still prints it", async () => {
    await noLogin(env, "Cal Synthetic", [caRun()]);
    await typeNumber(env);
    expect(await filledW3()).toEqual(expW3Fields([[caRun()]], "CA", CA_ID));
  });

  it("guard: a zero-tax state without a number (no release needed) prints as before", async () => {
    const runs = [run("2026-03", st("CA"), 0)];
    const id = await noLogin(env, "Zed Synthetic", runs);
    expect(await filledW2(id)).toEqual(expW2(id, "Zed", runs, {}));
  });
});
