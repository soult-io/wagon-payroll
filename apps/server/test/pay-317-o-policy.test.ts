/**
 * PAY-317 M2, tests 12 and 13 — who may be recorded as given their own copies,
 * and what the owner is asked, as rules without a database. Independent test
 * author, fail-first; helpers in pay-317-o-harness.ts. The implementer may not
 * edit this file. Synthetic data only.
 */

import { describe, expect, it } from "vitest";

type Earlier = "same" | "different_before" | "different_after" | "unreadable";
interface Facts {
  yearFiled: boolean;
  now: "matches" | "differs" | "on_hold" | "no_w2_now";
  delivered: boolean;
  known: boolean;
  recorded: boolean;
  /** The records of the filing have different W-2s for them. */
  conflicting: boolean;
  noticeFailed: boolean;
  earlier: Earlier[];
}
interface Policy {
  mayRecordOwnCopy(f: Facts): string | null;
  /** One list for each record of the filing that has the employee. */
  ownCopyQuestions(perRevision: readonly (readonly Earlier[])[]): string[];
  supportReason(f: Record<string, unknown>, gotAnotherAfter: boolean): string | null;
}
/** Loaded in each test, so a missing function fails the test and not the file. */
const policy = async () =>
  (await import("../src/filings/w2-as-filed-policy.js" as string)) as Policy;

/** Working facts: given nothing, and the W-2 of now differs. */
const facts = (o: Partial<Facts> = {}): Facts => ({
  yearFiled: true,
  now: "differs",
  delivered: false,
  known: true,
  recorded: false,
  conflicting: false,
  noticeFailed: false,
  earlier: [],
  ...o,
});
/** Delivered, with nothing that asks for another copy. */
const has = (o: Partial<Facts> = {}) => facts({ delivered: true, earlier: ["same"], ...o });

const LINES: [string, Facts, string | null][] = [
  ["1. the year is not filed", facts({ yearFiled: false }), "w2_year_not_filed"],
  ["2. in no record of the filing, and no W-2 now", facts({ known: false }), "w2_not_in_filing"],
  ["3. an own copy or a copy as filed is recorded", facts({ recorded: true }), "w2_already_given"],
  ["4. the W-2 of now matches", facts({ now: "matches" }), "w2_matches_filing"],
  ["4a. two records differ, nothing was delivered", facts({ conflicting: true }), null],
  ["4a. two records differ, delivered: one of them", has({ conflicting: true }), null],
  [
    "4a. two records differ, delivered: a later one",
    has({ conflicting: true, earlier: ["different_after"] }),
    null,
  ],
  ["5. nothing was delivered", facts(), null],
  ["5. nothing was delivered, on hold", facts({ now: "on_hold" }), null],
  ["5. nothing was delivered, no W-2 now", facts({ now: "no_w2_now" }), null],
  ["6. delivered, and the notice failed", has({ noticeFailed: true }), null],
  ["7. delivered, and it differed before", has({ earlier: ["different_before"] }), null],
  ["8. delivered: the filed one", has(), "w2_already_given"],
  ["8. delivered: a later one", has({ earlier: ["different_after"] }), "w2_already_given"],
  ["8. delivered: one that can't be read", has({ earlier: ["unreadable"] }), "w2_already_given"],
];
/** What holds before the rest of the table is read. */
const FIRST: [string, Partial<Facts>, string][] = [
  ["the year is not filed", { yearFiled: false }, "w2_year_not_filed"],
  ["not known", { known: false }, "w2_not_in_filing"],
  ["recorded", { recorded: true }, "w2_already_given"],
  ["it matches", { now: "matches" }, "w2_matches_filing"],
];

describe("O. 12. who may be recorded", () => {
  it.each(LINES)("%s", async (_n, f, answer) => {
    expect((await policy()).mayRecordOwnCopy(f)).toBe(answer);
  });

  it("the first line that fits decides", async () => {
    const { mayRecordOwnCopy } = await policy();
    for (const [i, [name, change, answer]] of FIRST.entries()) {
      // Everything further down the table holds, too.
      const below = Object.assign({}, ...FIRST.slice(i).map(([, c]) => c)) as Partial<Facts>;
      for (const base of [
        facts({ conflicting: true }),
        has({ noticeFailed: true, earlier: ["different_before"] }),
      ]) {
        expect([name, mayRecordOwnCopy({ ...base, ...below, ...change })]).toEqual([name, answer]);
      }
    }
  });
});

describe("O. 13. and 45. what is asked", () => {
  it.each([
    ["in no record of the filing", [], false],
    ["no copy", [[]], false],
    ["the filed one", [["same"]], false],
    ["a later one", [["different_after"]], false],
    ["one that can't be read", [["unreadable"]], false],
    ["a different one from before", [["different_before"]], true],
    ["one of each", [["same", "different_after", "different_before"]], true],
    ["two records, no copy", [[], []], false],
    ["two records, the copy of the first", [["same"], ["different_before"]], false],
    ["two records, the copy of the second", [["different_before"], ["same"]], false],
    ["two records, a third version", [["different_before"], ["different_before"]], true],
    [
      "two records, both versions",
      [
        ["same", "different_before"],
        ["different_before", "same"],
      ],
      true,
    ],
    ["two records, a later one", [["different_after"], ["different_after"]], false],
    [
      "three records, and one has the copy",
      [["different_before"], ["same"], ["different_before"]],
      false,
    ],
  ] as [string, Earlier[][], boolean][])("%s: %j (CORRECTED: %s)", async (_n, copies, marked) => {
    expect((await policy()).ownCopyQuestions(copies)).toEqual([
      "own_copies_as_filed",
      ...(marked ? ["corrected_written"] : []),
    ]);
  });
});

describe("O. 31. when support has to say which W-2 is right", () => {
  const filed = {
    yearFiled: true,
    hasFiledRows: true,
    inLatestRevision: true,
    onlyInEarlierRevision: false,
    conflicting: false,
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
  const gone = { ...filed, inLatestRevision: false, onlyInEarlierRevision: true };
  const two = { ...filed, conflicting: true, revisionsAgree: false };
  const hidden = { name: "not_recorded", ssn: "not_recorded", ein: "not_recorded" };
  it.each([
    ["nothing of the kind", filed, false, null],
    ["only in an earlier record", gone, false, "w2_revisions_differ"],
    ["two records differ", two, false, "w2_revisions_differ"],
    ["two records differ, and another W-2 after the filing", two, true, "w2_revisions_differ"],
    [
      "two records differ, identity not recorded",
      { ...two, ...hidden },
      false,
      "w2_revisions_differ",
    ],
    ["two records with the same details", { ...filed, revisionsAgree: false }, false, null],
    ["another W-2 after the filing", filed, true, "w2_changed_after_filing"],
    ["both: the record of the filing comes first", gone, true, "w2_revisions_differ"],
    [
      "only in an earlier record, identity not recorded",
      { ...gone, ...hidden },
      false,
      "w2_revisions_differ",
    ],
    [
      "another W-2, identity not recorded",
      { ...filed, ...hidden },
      true,
      "w2_changed_after_filing",
    ],
    ["identity not recorded alone", { ...filed, ...hidden }, false, null],
  ] as [string, Record<string, unknown>, boolean, string | null][])(
    "%s: %4$s",
    async (_n, f, another, answer) => {
      expect((await policy()).supportReason(f, another)).toBe(answer);
    },
  );
});
