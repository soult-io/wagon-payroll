/**
 * PAY-317 M1, tests 32 to 38 — what the owner is asked before a print as filed
 * (rulings L3, C3, S1 to S9): boxes 1 to 6 and every state line are the filed
 * ones, nothing else was on the filed W-2, a number that our record has blank
 * was blank there too, and box c when our record can't tell it.
 * Independent test author, fail-first; contract, amounts and days in
 * pay-317-harness.ts. The implementer may not edit this file. Synthetic data
 * only.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CA_ID, run } from "./pay-222-harness.js";
import { caRun, release, typeNumber } from "./pay-222-p2-pr2-harness.js";
import { digits, EIN_A } from "./pay-299-harness.js";
import { saveEin, setClock } from "./pay-299b-harness.js";
import type { Box15, BoxB } from "./pay-304b-harness.js";
import { fileSent } from "./pay-304c-harness.js";
import { asSaved, BOX, insertEvent, save, sqlBox } from "./pay-304e-harness.js";
import { fileIt, goTo, type Person, theList } from "./pay-316-harness.js";
import {
  ann,
  annDiffers,
  arrays,
  ASK,
  askOf,
  boot317,
  canPrint,
  cannot,
  confirm,
  details,
  type Env317,
  events,
  filedThen,
  given,
  linked,
  look,
  type Look,
  nothing,
  offered,
  openLink,
  packetLook,
  pat,
  PLACES,
  PRINTED,
  printed,
  refuses,
  refusesBoth,
  reset317,
  said,
  VIAS,
} from "./pay-317-harness.js";
import { setEin } from "./w2-state-harness.js";
import { type FxRun, st } from "./w2-state-oracle.js";

let env: Env317;
beforeAll(async () => {
  env = await boot317();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset317(env));

/** Details and list ask exactly this, in this order; then the print shows `l`. */
async function asks(p: Person, ask: string[], l: Look): Promise<number> {
  expect(said(await details(env, p))).toEqual([200, expect.objectContaining({ ask })]);
  expect(await offered(env, p)).toEqual(canPrint(p, { ask }));
  const printId = await printed(env, p, { ask });
  expect(await look(await openLink(env, p, printId))).toEqual(packetLook(p, l));
  return printId;
}
const NC_ZERO = run("2026-04", st("NC"), 0, { grossCents: 200_000 });
const NY_RUN = run("2026-03", st("NY"));
const MD_RUN = run("2026-03", st("MD"), 30_000);

/** Pat's California W-2 was sent with the number left blank. */
async function released(): Promise<Person> {
  const p = await pat(env, [caRun()]);
  await release(env);
  await filedThen(env, p);
  return p;
}
/** No EIN was on file on the filing date, the 9th; the owner answered what the forms showed. */
async function answered(ein: BoxB, box15: Box15, runs: FxRun[] = [NY_RUN]): Promise<Person> {
  await setEin(env, null);
  const p = await ann(env, runs);
  await goTo(env, 10);
  await saveEin(env, EIN_A, "not_on_file");
  await filedThen(env, p, undefined, async () => {
    await goTo(env, 12);
    return (await fileSent(env, { ein, box15 })).id;
  });
  return p;
}

describe("E. the questions", () => {
  it("32. no state line: four questions", async () => {
    expect(ASK).toEqual([
      "same_figures",
      "no_other_state",
      "nothing_in_7_to_14",
      "nothing_in_18_to_20",
    ]);
    await asks(await annDiffers(env), ASK, {});
  });

  it("32. with a state line: that line, too", async () => {
    const p = await ann(env, [caRun()]);
    await typeNumber(env);
    await filedThen(env, p);
    const ask = [
      "same_figures",
      "state_lines_same",
      "no_other_state",
      "nothing_in_7_to_14",
      "nothing_in_18_to_20",
    ];
    await asks(p, ask, { runs: [caRun()], numbers: { CA: CA_ID } });
  });

  it("33. a number the owner left blank: asked for, and prints blank", async () => {
    await asks(await released(), askOf({ lines: true, blank: ["CA"] }), { runs: [caRun()] });
  });

  it("33. a line without withholding and without a number", async () => {
    const p = await ann(env, [NC_ZERO]);
    await filedThen(env, p);
    await asks(p, askOf({ lines: true, blank: ["NC"] }), { runs: [NC_ZERO] });
  });

  it("33. two states, one of them blank: one question, for that state", async () => {
    const p = await ann(env, [caRun(), NC_ZERO]);
    await typeNumber(env);
    await filedThen(env, p);
    const l = { runs: [caRun(), NC_ZERO], numbers: { CA: CA_ID } };
    await asks(p, askOf({ lines: true, blank: ["NC"] }), l);
  });

  it('33. New York was answered "blank" at the filing: asked, and prints blank', async () => {
    const p = await answered("on_file", { NY: "blank" });
    await asks(p, askOf({ lines: true, blank: ["NY"] }), { runs: [NY_RUN] });
  });

  it.each([
    ["none", "other", { error: "w2_state_number_not_stored", state: "NY" }],
    ["other", "other", { error: "w2_state_number_not_stored", state: "NY" }],
    ["none", "blank", { error: "w2_identity_missing" }],
    ["other", "blank", { error: "w2_identity_not_recorded" }],
  ] as [BoxB, "blank" | "other", { error: string; state?: string }][])(
    "34. EIN %s and New York %s at the filing",
    async (ein, ny, body) => {
      const p = await answered(ein, { NY: ny });
      await refusesBoth(env, p, body, askOf({ lines: true, blank: ["NY"] }));
      const { error, ...state } = body;
      expect(await offered(env, p)).toEqual(cannot(p, error, state));
    },
  );

  it("34. two states that weren't stored: the first by code", async () => {
    const runs = [NY_RUN, run("2026-04", st("IL"), 9_900, { grossCents: 200_000 })];
    const p = await answered("none", { IL: "other", NY: "other" }, runs);
    await refusesBoth(env, p, { error: "w2_state_number_not_stored", state: "IL" });
  });

  it("36. Maryland, whose box 17 holds the local tax: boxes 18 to 20 are asked, amounts as filed", async () => {
    const p = await ann(env, [MD_RUN]);
    await typeNumber(env, "12345678", "MD");
    await filedThen(env, p);
    await asks(p, askOf({ lines: true }), { runs: [MD_RUN], numbers: { MD: "12345678" } });
  });

  it("36. New York: boxes 18 to 20 are asked, amounts as filed", async () => {
    const p = await ann(env, [NY_RUN]);
    await filedThen(env, p);
    await asks(p, askOf({ lines: true }), { runs: [NY_RUN], numbers: { NY: digits(EIN_A) } });
  });
});

describe("E. every question needs its yes", () => {
  const FULL = askOf({ lines: true, blank: ["CA"] });
  const without = (code: string) => FULL.filter((c) => c !== code);

  it("35. one left out, one too many, or another state's: nothing is written", async () => {
    const p = await released();
    const wrong = [
      ...FULL.map(without),
      [],
      [...FULL, "employer_same"],
      [...FULL, "blank_number:NC"],
      [...without("blank_number:CA"), "blank_number:NC"],
    ];
    for (const confirmed of wrong) {
      const res = await nothing(env, () => confirm(env, p, { confirmed }));
      expect([confirmed, ...said(res)]).toEqual([confirmed, 409, { error: "w2_filed_changed" }]);
    }
    await printed(env, p, { ask: FULL });
  });

  it.each([
    ["a repeated code", { confirmed: [...FULL, "same_figures"] }],
    ["an unknown code", { confirmed: [...FULL, "all_good"] }],
    ["no", { confirmed: [...without("blank_number:CA"), "no"] }],
    ["not_sure", { confirmed: [...without("blank_number:CA"), "not_sure"] }],
    ["another text version", { textVersion: 2 }],
    ["no text version", { textVersion: undefined }],
    ["one more key", { corrected: false }],
    ["no revision", { revision: undefined }],
    ["codes that are no list", { confirmed: "same_figures" }],
  ] as [string, Record<string, unknown>][])("35. %s: 400, nothing is written", async (_n, body) => {
    const p = await released();
    const res = await nothing(env, () => confirm(env, p, { confirmed: FULL, ...body }));
    expect(said(res)).toEqual([400, expect.objectContaining({ error: "invalid_body" })]);
    expect(res.body).not.toContain("all_good");
  });
});

describe("E. box c", () => {
  const EMPLOYER_ASK = askOf({ employer: true });
  const onFileNow = { name: BOX.NB.name, address: BOX.NB.address };

  /** The last save says B and the file says NB, so nobody can tell box c on the filing date. */
  async function notKnown(): Promise<Person> {
    const p = await ann(env);
    await goTo(env, 7);
    await save(env, "B", { address: "changed" });
    await goTo(env, 8);
    await sqlBox(env, BOX.NB);
    await filedThen(env, p);
    return p;
  }

  it("37. [O1] not known: name and address on file are shown and asked, and kept with the print", async () => {
    const p = await notKnown();
    expect(said(await details(env, p))).toEqual([
      200,
      expect.objectContaining({ ask: EMPLOYER_ASK, employer: onFileNow }),
    ]);
    await asks(p, EMPLOYER_ASK, { box: BOX.NB });
    const [event] = await events(env, PRINTED, p);
    expect(event?.after).toMatchObject({ confirmed: EMPLOYER_ASK, employerShown: onFileNow });
  });

  it.each(VIAS)(
    "37. [O1] the business changes after the mark: her copy keeps the confirmed box c (%s)",
    async (via) => {
      const p = await notKnown();
      await linked(env, p, via, { ask: EMPLOYER_ASK, employerShown: onFileNow });
      await goTo(env, 18);
      await save(env, "C", { address: "changed" });
      for (const [place, open] of Object.entries(PLACES)) {
        expect(await look(await open(env, p)), place).toEqual(packetLook(p, { box: BOX.NB }));
      }
      const row = (await theList(env)).w2s.find((r) => r.employeeId === p.employeeId);
      expect(JSON.stringify(row)).not.toContain("employerNotKnown");
    },
  );

  it("37. [O1] a later save that changes nothing: still asked", async () => {
    const p = await notKnown();
    await save(env, "NB");
    await asks(p, EMPLOYER_ASK, { box: BOX.NB });
  });

  const NOT_KNOWN = { error: "w2_employer_not_known" };
  async function neverAsked(p: Person): Promise<void> {
    await refusesBoth(env, p, NOT_KNOWN, EMPLOYER_ASK);
    await refuses(env, () => confirm(env, p), 409, NOT_KNOWN);
    expect(await offered(env, p)).toEqual(cannot(p, NOT_KNOWN.error));
  }

  it.each([
    ["the day after the filing date", "2027-01-13T11:00:00Z"],
    ["on the filing day, after the filing was recorded", "2027-01-12T15:00:00Z"],
  ])("37. [O1] not known, and the business changed %s: refused", async (_n, at) => {
    const p = await notKnown();
    await setClock(env, at);
    await save(env, "C", { address: "changed" });
    await goTo(env, 15);
    await neverAsked(p);
  });

  it("37. [O1] not known, and it changed between the filing date and the record of it: refused", async () => {
    const p = await ann(env);
    await goTo(env, 7);
    await save(env, "B", { address: "changed" });
    await goTo(env, 8);
    await sqlBox(env, BOX.NB);
    await goTo(env, 11);
    await save(env, "C", { address: "changed" });
    await filedThen(env, p, undefined, (e) => fileIt(e, 10));
    await neverAsked(p);
  });

  it("37. [O1] not known, and the name on file was called wrong before: refused", async () => {
    const p = await ann(env);
    await goTo(env, 7);
    await save(env, "N", { name: "wrong" });
    await goTo(env, 8);
    await sqlBox(env, BOX.A);
    await filedThen(env, p);
    await neverAsked(p);
  });

  it("37. [O1] not known, and one save can't be read: refused", async () => {
    const p = await ann(env);
    await goTo(env, 7);
    // It doesn't say which address was there before.
    await insertEvent(env, { before: { legalName: BOX.A.name }, after: asSaved(BOX.A) });
    await setClock(env, "2027-01-07T12:00:00Z");
    await save(env, "B", { address: "changed" });
    await goTo(env, 8);
    await sqlBox(env, BOX.NB);
    await filedThen(env, p);
    await neverAsked(p);
  });

  it("38. known, and called wrong after the filing: prints as filed, not asked", async () => {
    const p = await ann(env);
    await filedThen(env, p);
    await goTo(env, 13);
    await save(env, "N", { name: "wrong" });
    await goTo(env, 15);
    const printId = await asks(p, ASK, { box: BOX.A });
    await given(env, p, printId, "2027-01-15");
    expect((await arrays(env)).asFiled).toEqual([]);
  });
});
