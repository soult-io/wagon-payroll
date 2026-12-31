/**
 * PAY-317 M1, test 56 — the rules a tax specialist can change, without a
 * database: who may print (contract 4.1, in its order), who may record (4.2),
 * the CORRECTED mark (4.3) and the questions (4.4).
 * Independent test author, fail-first; contract in pay-317-harness.ts. The
 * implementer may not edit this file.
 */

import { describe, expect, it } from "vitest";

type Copy = "same" | "different_before" | "different_after" | "unreadable";
interface Facts {
  yearFiled: boolean;
  hasFiledRows: boolean;
  inLatestRevision: boolean;
  delivered: boolean;
  revisionsAgree: boolean;
  matchesNow: boolean;
  filedReadable: boolean;
  name: string;
  ssn: string;
  ein: string;
  employer: string;
  states: { state: string; numberBlank: boolean; sent?: string }[];
  earlier: Copy[];
}
interface Policy {
  mayPrint(f: Facts): { code: string; state?: string } | null;
  markFor(earlier: readonly Copy[]): boolean;
  questionsFor(f: Pick<Facts, "states" | "employer">): string[];
  mayRecord(f: { delivered: boolean; printedRowReadable: boolean }): string | null;
}
/** By a computed URL: a missing module fails the test, not the collection. */
async function policy(): Promise<Policy> {
  const url = new URL("../src/filings/w2-as-filed-policy.ts", import.meta.url).pathname;
  return (await import(/* @vite-ignore */ url)) as Policy;
}

const GOOD: Facts = {
  yearFiled: true,
  hasFiledRows: true,
  inLatestRevision: true,
  delivered: false,
  revisionsAgree: true,
  matchesNow: false,
  filedReadable: true,
  name: "recorded",
  ssn: "recorded",
  ein: "recorded",
  employer: "known",
  states: [],
  earlier: [],
};
const NY_OTHER = { state: "NY", numberBlank: true, sent: "other" };

/** What breaks each row of table 4.1, in its order. */
const ROWS: [string, Partial<Facts>, { code: string; state?: string }][] = [
  ["the year is not filed", { yearFiled: false }, { code: "w2_year_not_filed" }],
  ["already given", { delivered: true }, { code: "w2_already_given" }],
  ["the filing has no rows", { hasFiledRows: false }, { code: "w2_filed_unreadable" }],
  ["not in the latest revision", { inLatestRevision: false }, { code: "w2_not_in_filing" }],
  ["the revisions differ", { revisionsAgree: false }, { code: "w2_revisions_differ" }],
  ["it matches now", { matchesNow: true }, { code: "w2_matches_filing" }],
  ["the filed row can't be read", { filedReadable: false }, { code: "w2_filed_unreadable" }],
  [
    "a number was filed that we don't have",
    { states: [NY_OTHER] },
    { code: "w2_state_number_not_stored", state: "NY" },
  ],
  ["the name is not recorded", { name: "not_recorded" }, { code: "w2_identity_not_recorded" }],
  ["the SSN is missing", { ssn: "missing" }, { code: "w2_identity_missing" }],
  ["box c can't be known", { employer: "refuse" }, { code: "w2_employer_not_known" }],
  ["a download can't be read", { earlier: ["unreadable"] }, { code: "w2_not_ready" }],
  [
    "a later download differs",
    { earlier: ["different_after"] },
    { code: "w2_changed_after_filing" },
  ],
];

describe("56. who may print (4.1)", () => {
  it("nothing in the way: yes", async () => {
    expect((await policy()).mayPrint(GOOD)).toBeNull();
  });

  it.each(ROWS)("%s", async (_n, broken, want) => {
    expect((await policy()).mayPrint({ ...GOOD, ...broken })).toEqual(want);
  });

  it.each(ROWS.map(([name, , want], i) => [name, i, want] as const))(
    "%s: it comes before every row below it",
    async (_n, i, want) => {
      const { mayPrint } = await policy();
      for (const [, below] of ROWS.slice(i + 1)) {
        expect(mayPrint({ ...GOOD, ...below, ...ROWS[i]?.[1] })).toEqual(want);
      }
      // `earlier` holds both kinds at once: unreadable wins.
      const all = Object.assign(
        {},
        GOOD,
        ...ROWS.slice(i)
          .map(([, b]) => b)
          .reverse(),
      ) as Facts;
      expect(mayPrint(all)).toEqual(want);
    },
  );

  it.each([
    [{ ssn: "not_recorded" }, "w2_identity_not_recorded"],
    [{ ein: "not_recorded" }, "w2_identity_not_recorded"],
    [{ ein: "missing" }, "w2_identity_missing"],
    [{ ssn: "not_recorded", ein: "missing" }, "w2_identity_not_recorded"],
    [{ ssn: "missing", ein: "not_recorded" }, "w2_identity_not_recorded"],
    [{ earlier: ["different_after", "unreadable"] }, "w2_not_ready"],
    [{ earlier: ["different_before", "different_after"] }, "w2_changed_after_filing"],
  ] as [Partial<Facts>, string][])("%j: %s", async (broken, code) => {
    expect((await policy()).mayPrint({ ...GOOD, ...broken })).toEqual({ code });
  });

  it("the first state by code is named", async () => {
    const states = [NY_OTHER, { state: "IL", numberBlank: true, sent: "other" }];
    expect((await policy()).mayPrint({ ...GOOD, states })).toEqual({
      code: "w2_state_number_not_stored",
      state: "IL",
    });
  });

  it.each([
    ["box c is to be asked", { employer: "ask" }],
    ["a blank number", { states: [{ state: "NY", numberBlank: true, sent: "blank" }] }],
    ["a blank number without an answer", { states: [{ state: "CA", numberBlank: true }] }],
    ["the EIN as a state's number", { states: [{ state: "NY", numberBlank: false, sent: "ein" }] }],
    ["downloads from before the filing", { earlier: ["same", "different_before"] }],
  ] as [string, Partial<Facts>][])("%s: doesn't refuse", async (_n, facts) => {
    expect((await policy()).mayPrint({ ...GOOD, ...facts })).toBeNull();
  });
});

describe("56. who may record (4.2)", () => {
  it.each([
    [false, true, null],
    [true, true, "w2_already_given"],
    [false, false, "w2_filed_unreadable"],
    [true, false, "w2_already_given"],
  ])("given %s, the printed row readable %s: %s", async (delivered, printedRowReadable, want) => {
    expect((await policy()).mayRecord({ delivered, printedRowReadable })).toBe(want);
  });
});

describe("56. the CORRECTED mark (4.3)", () => {
  it.each([
    [[], false],
    [["same"], false],
    [["same", "same"], false],
    [["different_before"], true],
    [["same", "different_before"], true],
    [["different_before", "same"], true],
  ] as [Copy[], boolean][])("%j: %s", async (earlier, want) => {
    expect((await policy()).markFor(earlier)).toBe(want);
  });
});

describe("56. the questions (4.4)", () => {
  const line = (state: string, numberBlank = false) => ({ state, numberBlank });
  it.each([
    [[], "known", []],
    [[line("CA")], "known", []],
    [[line("CA", true)], "known", ["blank_number:CA"]],
    [
      [line("NY", true), line("CA"), line("AL", true)],
      "known",
      ["blank_number:AL", "blank_number:NY"],
    ],
    [[], "ask", ["employer_same"]],
    [[line("CA", true)], "ask", ["blank_number:CA", "employer_same"]],
  ] as [{ state: string; numberBlank: boolean }[], string, string[]][])(
    "%j, box c %s",
    async (states, employer, last) => {
      expect((await policy()).questionsFor({ states, employer })).toEqual([
        "same_figures",
        ...(states.length > 0 ? ["state_lines_same"] : []),
        "no_other_state",
        "nothing_in_7_to_14",
        "nothing_in_18_to_20",
        ...last,
      ]);
    },
  );
});
