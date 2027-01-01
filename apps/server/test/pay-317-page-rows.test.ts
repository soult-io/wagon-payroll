/**
 * PAY-317 M1, page — what the W-2/W-3 page of a filed year shows for each case:
 * the rows, the note, the people without a row, the W-2s that were given, the
 * notices that bounced, former employees and the banners
 * (pay-317-m1-ux.md, 1.1, 1.5, 1.7, 1.8, 2.1, 2.5, 2.8, 2.10, 3, 4 and 5).
 * Independent test author, fail-first: written against a051f7f2, before the
 * page. The page is really rendered (pay-316-pr2-page.ts); strings in
 * pay-317-page-copy.ts. The implementer may not edit this file. Synthetic data
 * only. "guard:" = green before the change too.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { COMPARE, ROW } from "./pay-316-pr2-copy.js";
import {
  cells,
  DAY,
  type List,
  noteOf,
  type Row,
  row,
  tags,
  today,
} from "./pay-316-pr2-fixtures.js";
import {
  all,
  byId,
  byTag,
  byTestId,
  type El,
  openPages,
  type Page,
  type Pages,
} from "./pay-316-pr2-page.js";
import { T216, T217 } from "./pay-303-a-copy.js";
import * as T from "./pay-317-page-copy.js";
import {
  apart,
  button,
  buttons,
  copiesAgree,
  described,
  desktop,
  differs,
  docs,
  gone,
  handed,
  hrefOf,
  inOrder,
  listWith,
  nameOf,
  offer,
  online,
  onPaper,
  press,
  print,
  seen,
  show,
  showsOnly,
  times,
  titleOf,
  unsent,
  urls,
  type World,
  world,
} from "./pay-317-page-driver.js";

let pages: Pages;
beforeAll(async () => {
  pages = await openPages();
});
afterAll(async () => pages.close());
beforeEach(() => today(DAY.before));
afterEach(() => {
  vi.useRealTimers();
});

type Over = Record<string, unknown>;
const PAT = "Pat Paper";
const ANN = "Ann Online";
const SAM = "Sam Ortiz";
const LEE = "Lee Park";
const PHASES = ["before", "on", "late"] as const;
const COPY_D = "Download Copy D";
const ON_HOLD = "On hold – see above";
/** Second paragraph of the text on a paper row, as before. */
const PAPER_W2C =
  "If the name, SSN, EIN, an amount, or a code or checkbox on what you sent was wrong, they also need a Form W-2c (a corrected W-2), which this app doesn't make. Send it to SSA too, with a Form W-3c, unless only the state or local boxes (15 to 20) were wrong. A wrong EIN needs two sets.";
const ORDINARY = /Print packet|Print corrected W-2|Corrected copy needed/;
async function open(list: List, over: Partial<World> = {}): Promise<Page> {
  const p = await show(pages, world(list, over));
  copiesAgree(p);
  return p;
}
/** Every copy of a button has this name and description. */
function named(p: Page, cell: El, label: string, name: string, help: string): void {
  const found = buttons(cell, label);
  expect(found.length, label).toBeGreaterThan(0);
  for (const b of found) {
    expect(nameOf(b)).toBe(name);
    expect(described(p, b)).toContain(help);
  }
}

// ------------------------------------------------------------------ can be printed

describe("a W-2 that can be printed as it was filed", () => {
  it("on paper: what is printed, the button, and Copy D that isn't for checking it", async () => {
    const { list } = onPaper(PAT);
    const p = await open(list);
    showsOnly(docs(p, PAT), [T.T88, PAPER_W2C, T.T5, T.T1, COPY_D, T.T6]);
    inOrder(docs(p, PAT), [T.T5, T.T1, COPY_D, T.T6]);
    named(p, docs(p, PAT), T.T1, T.T2(PAT), T.T5);
    expect(described(p, button(docs(p, PAT), COPY_D))).toContain(T.T6);
    expect(noteOf(p)).toBeUndefined();
    expect(apart(p)).toBeUndefined();
    expect(seen(cells(p, PAT).Delivery)).toBe("paper Not yet given");
    expect(tags(cells(p, PAT).Checks)).toEqual([["Check before giving out", "warn"]]);
  });

  it("named in the note: the same button, and the link to the note stays", async () => {
    const p = await open(online(ANN).list);
    showsOnly(docs(p, ANN), [T.T5, T.T1, COPY_D, T.T6, ROW.link]);
    named(p, docs(p, ANN), T.T1, T.T2(ANN), T.T5);
    expect(seen(cells(p, ANN).Delivery)).toBe(`electronic ${ROW.nothing} ${ROW.tag}`);
    // The button is in the row, so the note has none.
    expect(buttons(noteOf(p), T.T1)).toEqual([]);
  });

  it.each([
    [PAT, () => onPaper(PAT, print()), "paper "],
    [ANN, () => online(ANN, print()), "electronic "],
  ] as const)(
    "%s, printed: the second button too, and the day of the print",
    async (name, make, channel) => {
      const { list } = make();
      const p = await open(list);
      inOrder(docs(p, name), [T.T5, T.T1, T.T3, COPY_D, T.T6]);
      const third = buttons(docs(p, name), T.T3);
      expect(third.map(nameOf)).toEqual(third.map(() => T.T4(name)));
      expect(third.length).toBeGreaterThan(0);
      expect(seen(cells(p, name).Delivery)).toMatch(
        new RegExp(`^${channel}${T.T8("15 Jan 2027")}`),
      );
      expect(seen(cells(p, name).Delivery)).not.toMatch(/Not yet given|Not recorded as given/);
    },
  );

  it.each([
    ["on paper", false],
    ["electronic", true],
  ])("on hold, %s: the button under the hold text, with its own help", async (_n, consented) => {
    const r = row(LEE, {
      consented,
      blocked: true,
      issues: [{ code: "ssn_unreadable", severity: "block" }],
    });
    const p = await open(listWith([r], { asFiled: [offer(r, { now: "on_hold" })] }));
    showsOnly(docs(p, LEE), [ON_HOLD, T.T7, T.T1]);
    inOrder(docs(p, LEE), [ON_HOLD, T.T7, T.T1]);
    named(p, docs(p, LEE), T.T1, T.T2(LEE), T.T7);
    expect(seen(p.root)).not.toContain(T.T5);
  });

  it("nobody else gets the button: a W-2 that matches stays as it is", async () => {
    const { r, list } = onPaper(PAT);
    const quinn = row("Quinn Matches");
    const p = await open({ ...list, w2s: [r, quinn] });
    expect(seen(docs(p, "Quinn Matches"))).toBe(`${COPY_D} Print packet`);
  });

  it("the wide column", async () => {
    const p = await open(online(ANN).list);
    const th = byTag(p.root, "th").find((e) => seen(e) === "Documents");
    expect(JSON.stringify(th?.props.style)).toContain("min(24rem, 75vw)");
  });
});

// ------------------------------------------------------------------ can't be printed

const REFUSED: [T.Code, Over, string][] = [
  ["w2_identity_not_recorded", {}, ""],
  ["w2_identity_missing", {}, ""],
  ["w2_filed_unreadable", {}, ""],
  ["w2_revisions_differ", {}, ""],
  ["w2_changed_after_filing", {}, ""],
  ["w2_employer_not_known", {}, ""],
  ["w2_not_ready", {}, ""],
  ["w2_state_number_not_stored", { state: "NY" }, "New York"],
];
describe("a W-2 that can't be printed as it was filed", () => {
  describe.each(REFUSED)("%s", (reason, more, state) => {
    const over = { reason, ...more };
    it("on paper: the reason and the next step in the row, and no button", async () => {
      const p = await open(onPaper(PAT, over).list);
      const wanted = T.refusal(reason, PAT, state);
      showsOnly(docs(p, PAT), [wanted, PAPER_W2C, COPY_D, ROW.D]);
      inOrder(docs(p, PAT), [wanted, COPY_D, ROW.D]);
      expect(buttons(p.root, T.T1)).toEqual([]);
    });

    it("on hold: the reason in the row, also for an electronic employee", async () => {
      const r = row(LEE, {
        consented: true,
        blocked: true,
        issues: [{ code: "ssn_unreadable", severity: "block" }],
      });
      const list = listWith([r], { asFiled: [offer(r, { now: "on_hold", ...over })] });
      showsOnly(docs(await open(list), LEE), [ON_HOLD, T.refusal(reason, LEE, state)]);
    });

    it("named in the note: the reason is there, and the row is as before", async () => {
      const p = await open(online(ANN, over).list);
      const wanted = T.refusal(reason, ANN, state);
      expect(times(noteOf(p), wanted)).toBe(1);
      expect(seen(docs(p, ANN))).toBe(`${COPY_D} ${ROW.D} ${ROW.link}`);
    });

    it("no W-2 now: the reason in the message below the note's place", async () => {
      const p = await open(gone([{ name: SAM, over }]));
      showsOnly(apart(p), [T.T102, T.T103([SAM]), T.T10(SAM), T.refusal(reason, SAM, state)]);
    });
  });

  it("a print that can't be repeated because our record changed: what to do with it", async () => {
    const p = await open(onPaper(PAT, { reason: "w2_revisions_differ", ...print() }).list);
    showsOnly(docs(p, PAT), [T.T9, PAPER_W2C, T.T3, COPY_D, T.T6]);
    inOrder(docs(p, PAT), [T.T9, T.T3]);
    named(p, docs(p, PAT), T.T3, T.T4(PAT), T.T9);
    expect(seen(cells(p, PAT).Delivery)).toBe(`paper ${T.T8("15 Jan 2027")}`);
  });

  it("the same when the employee is no longer in our record", async () => {
    const over = { reason: "w2_not_in_filing", now: "no_w2_now", ...print() };
    const p = await open(gone([{ name: SAM, over }]));
    inOrder(apart(p), [T.T10(SAM), T.T9, T.T3]);
    expect(seen(apart(p))).not.toContain("isn't in our record of the W-2s you filed");
    expect(buttons(apart(p), T.T1)).toEqual([]);
  });

  it.each([
    ["paper", {}],
    ["electronic", { consented: true }],
  ])(
    "the W-2 here matches again, %s: the print can be marked, and the ordinary buttons are back",
    async (channel, rowOver) => {
      const r = row(PAT, rowOver);
      const over = { now: "matches", reason: "w2_matches_filing", ordinary: true, ...print() };
      const p = await open(listWith([r], { asFiled: [offer(r, over)] }));
      showsOnly(docs(p, PAT), [T.T98, T.T3, COPY_D, "Print packet"]);
      named(p, docs(p, PAT), T.T3, T.T4(PAT), T.T98);
      expect(seen(cells(p, PAT).Delivery)).toBe(`${channel} ${T.T8("15 Jan 2027")}`);
    },
  );

  it("guard: the ordinary print is open, electronic: the row keeps its usual text and buttons", async () => {
    const r = row(PAT, { consented: true });
    const over = { reason: "w2_employer_not_known", ordinary: true };
    const p = await open(listWith([r], { asFiled: [offer(r, over)] }));
    expect(seen(docs(p, PAT))).toBe(`${COPY_D} Print packet`);
    expect(seen(cells(p, PAT).Checks)).toBe("No problems found");
  });

  it("another reason after a print: the reason, and the print can be marked", async () => {
    const p = await open(onPaper(PAT, { reason: "w2_changed_after_filing", ...print() }).list);
    showsOnly(docs(p, PAT), [
      T.refusal("w2_changed_after_filing", PAT),
      T.T98,
      T.T3,
      PAPER_W2C,
      COPY_D,
      T.T6,
    ]);
    inOrder(docs(p, PAT), [T.refusal("w2_changed_after_filing", PAT), T.T98, T.T3]);
  });

  describe("the EIN as filed isn't recorded, on paper", () => {
    const reason = "w2_identity_not_recorded";
    const make = (over: Over): List => ({
      ...onPaper(PAT, { reason, ...over }, { filedMismatch: "ein_not_recorded" }).list,
      einNotRecorded: true,
    });

    it("the amounts are the filed ones: the text to compare and Print packet, without a second reason", async () => {
      const p = await open(make({ ordinary: true }));
      expect(seen(docs(p, PAT))).toBe(`${COMPARE} ${COPY_D} Print packet`);
      expect(described(p, button(docs(p, PAT), "Print packet"))).toBe(COMPARE);
      expect(seen(p.root)).not.toContain("We won't guess.");
    });

    it.each([
      ["nothing given yet", {}],
      ["printed before", { corrected: true, furnished: "printed", furnishedOn: "2027-01-08" }],
    ])(
      "other amounts, %s: the reason and the next step, and nothing ordinary",
      async (_n, rowOver) => {
        const list = make({});
        const p = await open({ ...list, w2s: list.w2s.map((r) => ({ ...r, ...rowOver })) });
        showsOnly(docs(p, PAT), [T.refusal(reason, PAT), COPY_D, ROW.D]);
        for (const cell of Object.values(cells(p, PAT))) {
          expect(seen(cell)).not.toMatch(ORDINARY);
          expect(buttons(cell, T.T3)).toEqual([]);
        }
      },
    );
  });

  it("the same on hold: the reason shows", async () => {
    const r = row(PAT, { blocked: true, issues: [{ code: "ssn_unreadable", severity: "block" }] });
    const reason = "w2_identity_not_recorded";
    const list = listWith([r], {
      einNotRecorded: true,
      asFiled: [offer(r, { now: "on_hold", reason })],
    });
    showsOnly(docs(await open(list), PAT), [ON_HOLD, T.refusal(reason, PAT)]);
  });
});

/** P6: on paper, no W-2 given yet, and a correction of the business name that the app can't make. */
describe("the correction of the business name is blocked, and nobody gave them a W-2 yet", () => {
  const FLAG = "Don't print a new copy. Contact support.";
  const TAG = "W-2 changed: contact support";
  const OWED = { corrected: true, correctionToFurnish: true, employerCorrectionOwed: true };
  const FLAGS: [string, Over][] = [
    ["the flag alone", { employerCorrectionBlocked: true }],
    ["also marked as owed", { ...OWED, employerCorrectionBlocked: true }],
  ];
  const BANNERS = [
    "w2-paper-correction-banner",
    "w2-filed-correction-owed",
    "w2-filed-correction-online",
    "w2-filed-correction-blocked",
  ];
  const blockedBanner = (p: Page): string => seen(byTestId(p.root, "w2-filed-correction-blocked"));

  describe.each(FLAGS)("%s", (_n, flags) => {
    it.each([
      ["nothing printed yet", {}, "paper Not yet given"],
      ["printed as filed", print(), `paper ${T.T8("15 Jan 2027")}`],
    ])(
      "can be printed as filed, %s: that action and its texts only",
      async (_m, over, delivery) => {
        const p = await open(onPaper(PAT, over, flags).list);
        const cell = docs(p, PAT);
        const again = "print" in over ? [T.T3] : [];
        showsOnly(cell, [T.T88, PAPER_W2C, T.T5, T.T1, ...again, COPY_D, T.T6]);
        named(p, cell, T.T1, T.T2(PAT), T.T5);
        expect(seen(cells(p, PAT).Delivery)).toBe(delivery);
        for (const c of Object.values(cells(p, PAT))) {
          expect(seen(c)).not.toMatch(ORDINARY);
          expect(seen(c)).not.toMatch(/contact support/i);
          // Only the button of the print as filed, never the ordinary one.
          for (const b of buttons(c, T.T3)) expect(nameOf(b)).toBe(T.T4(PAT));
        }
        expect(BANNERS.filter((id) => byTestId(p.root, id))).toEqual([]);
      },
    );

    it("can be printed as filed: the message for support counts the others only", async () => {
      const { r, list } = onPaper(PAT, {}, flags);
      const lee = row(LEE, {
        ...OWED,
        employerCorrectionBlocked: true,
        filedMismatch: "differs",
        furnished: "paper",
        furnishedOn: "2027-01-08",
      });
      const p = await open({ ...list, w2s: [r, lee] });
      expect(blockedBanner(p)).toMatch(/^1 employee still needs a corrected 2026 W-2/);
      expect(seen(docs(p, LEE))).toContain(FLAG);
      expect(seen(docs(p, PAT))).not.toContain(FLAG);
    });

    it("can't be printed as filed: the text of the flag, and no second reason", async () => {
      const reason = "w2_changed_after_filing";
      const p = await open(onPaper(PAT, { reason }, flags).list);
      expect(seen(docs(p, PAT))).toBe(`${COPY_D} ${FLAG}`);
      expect(seen(p.root)).not.toContain(T.refusal(reason, PAT));
      expect(tags(cells(p, PAT).Delivery)).toContainEqual([TAG, "warn"]);
      expect(blockedBanner(p)).toMatch(/^1 employee still needs a corrected 2026 W-2/);
    });

    it("can't be printed again, but there is a print: it can be marked", async () => {
      const reason = "w2_changed_after_filing";
      const p = await open(onPaper(PAT, { reason, ...print() }, flags).list);
      named(p, docs(p, PAT), T.T3, T.T4(PAT), "");
      expect(seen(docs(p, PAT))).toContain(FLAG);
      expect(seen(p.root)).not.toContain(T.refusal(reason, PAT));
      expect(seen(docs(p, PAT))).not.toMatch(ORDINARY);
      expect(buttons(docs(p, PAT), T.T1)).toEqual([]);
      await press(p, docs(p, PAT), T.T3);
      expect(titleOf(p)).toBe(T.T56(PAT));
    });
  });
});

describe("no ordinary print or mark while the W-2 differs from the filing", () => {
  const CASES: [string, () => { r: Row; list: List }][] = [
    ["on paper", () => onPaper(PAT)],
    [
      "on paper, printed before the change",
      () => onPaper(PAT, {}, { furnished: "printed", furnishedOn: "2027-01-08" }),
    ],
    ["on paper, can't be printed as filed", () => onPaper(PAT, { reason: "w2_identity_missing" })],
    ["named in the note", () => online(PAT)],
    [
      "given before",
      () => {
        const r = row(PAT, {
          filedMismatch: "differs",
          furnished: "paper",
          furnishedOn: "2027-01-08",
        });
        return { r, list: listWith([r], { givenDiffers: [differs(r, "filed")] }) };
      },
    ],
  ];
  it.each(CASES)("%s", async (_n, make) => {
    const p = await open(make().list);
    const cellsOfRow = Object.values(cells(p, PAT));
    for (const cell of cellsOfRow) expect(seen(cell)).not.toMatch(ORDINARY);
    for (const cell of cellsOfRow) expect(buttons(cell, T.T3)).toEqual([]);
    expect(seen(cells(p, PAT).Employee)).not.toContain("Corrected");
  });
});

// ------------------------------------------------------------------ the note

describe("the note", () => {
  const note = (p: Page): El => {
    const el = noteOf(p);
    if (!el) throw new Error("the page has no note");
    return el;
  };
  const steps = (el: El): string[][] => byTag(el, "ol").map((l) => byTag(l, "li").map(seen));
  const WRONG = {
    one: "Was the name, SSN, EIN, an amount, or a code or checkbox wrong on the one you sent? Still give it to them. They also need a Form W-2c (a corrected W-2). See below.",
    several:
      "Was a name, SSN, EIN, amount, code or checkbox wrong on one you sent? Still give it to the employee. They also need a Form W-2c (a corrected W-2). See below.",
  };
  const two = (over: Over = {}) => {
    const a = online(ANN);
    const b = online(LEE, over);
    return listWith([a.r, b.r], {
      asFiled: [offer(a.r), offer(b.r, over)],
      notSent: [unsent(a.r), unsent(b.r)],
    });
  };

  it("one employee: print, give, mark, or give the own copy; and what is wrong stays last", async () => {
    const p = await open(online(ANN).list);
    expect(steps(note(p))).toEqual([[...T.printSteps([ANN], [], "page"), WRONG.one]]);
    expect(byTag(note(p), "h4").map(seen)).not.toContain(ANN);
    expect(seen(note(p))).not.toContain("Find your own copy of the W-2 you sent");
    expect(times(note(p), T.T86("next to their name in the list below"))).toBe(1);
    expect(byTag(note(p), "strong").map(seen)).toContain(T.T86_BOLD);
  });

  it("several", async () => {
    const p = await open(two());
    expect(steps(note(p))).toEqual([[...T.printSteps([ANN, LEE], [], "page"), WRONG.several]]);
  });

  it("one can be printed, the other can't: two blocks with names, and each has its own steps", async () => {
    const p = await open(two({ reason: "w2_identity_missing" }));
    expect(byTag(note(p), "h4").map(seen).slice(0, 2)).toEqual([ANN, LEE]);
    const [first = [], second = []] = steps(note(p));
    expect(first).toEqual([...T.printSteps([ANN], [], "page"), WRONG.one]);
    expect(second[0]).toMatch(/^Find your own copy of the W-2 you sent to Social Security/);
    expect(second.join(" ")).not.toContain("Print W-2 as filed");
    inOrder(note(p), [
      ANN,
      first[0] as string,
      LEE,
      "We won't send it while the W-2 here is different",
      T.refusal("w2_identity_missing", LEE),
      second[0] as string,
    ]);
  });

  it("somebody for support: named with the reason and its next step, and no steps to give out copies", async () => {
    const wanted = T.refusal("w2_revisions_differ", LEE);
    const p = await open(two({ reason: "w2_revisions_differ" }));
    expect(byTag(note(p), "h3").map(seen)).toEqual([
      "Give 2 employees their 2026 W-2s by February 1, 2027",
    ]);
    expect(byTag(note(p), "h4").map(seen).slice(0, 2)).toEqual([ANN, LEE]);
    expect(steps(note(p))).toEqual([[...T.printSteps([ANN], [], "page"), WRONG.one]]);
    expect(seen(note(p))).toContain(`${WRONG.one} ${LEE} ${wanted} If a name, SSN, EIN`);
  });

  it("only people for support: their reasons, and no steps at all", async () => {
    const a = online(ANN);
    const b = online(LEE);
    const p = await open(
      listWith([a.r, b.r], {
        asFiled: [
          offer(a.r, { reason: "w2_changed_after_filing" }),
          offer(b.r, { reason: "w2_revisions_differ" }),
        ],
        notSent: [unsent(a.r), unsent(b.r)],
      }),
    );
    expect(steps(note(p))).toEqual([]);
    expect(seen(note(p))).toContain(
      `${T217(false)} ${T.refusal("w2_changed_after_filing", ANN)} ${T.refusal("w2_revisions_differ", LEE)} ${T216}`,
    );
    expect(seen(note(p))).not.toMatch(/copies \(B, C and 2\)|Find your own cop/);
  });

  it("without a W-2 now: the button is in the note, under the steps", async () => {
    const p = await open(gone([{ name: SAM, named: true }]));
    expect(steps(note(p))[0]?.[0]).toBe(T.printSteps([SAM], [SAM], "page")[0]);
    inOrder(note(p), [WRONG.one, T.T10(SAM), T.T1]);
    named(p, note(p), T.T1, T.T2(SAM), T.T5);
    expect(apart(p)).toBeUndefined();
    expect(buttons(p.root, T.T1)).toHaveLength(buttons(note(p), T.T1).length);
    await press(p, note(p), T.T1);
    expect(titleOf(p)).toBe(T.T11(SAM));
  });

  it("printed, without a W-2 now: the day of the print, and the second button", async () => {
    const p = await open(gone([{ name: SAM, named: true, over: print() }]));
    inOrder(note(p), [T.T10(SAM), T.T8("15 Jan 2027"), T.T1, T.T3]);
    named(p, note(p), T.T3, T.T4(SAM), "");
  });

  it("only some have no row: the first step says whose button is in the note", async () => {
    const a = online(ANN);
    const sam = row(SAM);
    const p = await open(
      listWith([a.r], {
        asFiled: [offer(a.r), offer(sam, { now: "no_w2_now" })],
        notSent: [unsent(a.r), unsent(sam, true)],
      }),
    );
    expect(steps(note(p))[0]?.[0]).toBe(T.printSteps([ANN, SAM], [SAM], "page")[0]);
    expect(buttons(note(p), T.T1).map(nameOf)).toEqual(buttons(note(p), T.T1).map(() => T.T2(SAM)));
  });

  it("nobody is named twice by its buttons: each employee has one place", async () => {
    const people = [ANN, LEE].map((n) => online(n));
    const sam = row(SAM);
    const pat = onPaper(PAT);
    const p = await open(
      listWith([...people.map(({ r }) => r), pat.r], {
        asFiled: [
          ...people.map(({ r }) => offer(r)),
          offer(sam, { now: "no_w2_now" }),
          offer(pat.r),
        ],
        notSent: [...people.map(({ r }) => unsent(r)), unsent(sam, true)],
      }),
    );
    for (const name of [ANN, LEE, PAT]) {
      expect(buttons(docs(p, name), T.T1).map(nameOf)).toEqual([T.T2(name)]);
    }
    expect(buttons(desktop(p), T.T1).filter((b) => nameOf(b) === T.T2(SAM))).toHaveLength(1);
    expect(buttons(desktop(p), T.T1)).toHaveLength(4);
  });
});

// ------------------------------------------------------------------ in neither the list nor the note

describe("employees without a row whom the note doesn't name", () => {
  it.each(PHASES)("one, phase %s: the message, the button, and by when", async (phase) => {
    today(DAY[phase]);
    const p = await open(gone([{ name: SAM }]));
    showsOnly(apart(p), [T.T102, T.T103([SAM]), T.T104(phase), T.T10(SAM), T.T5, T.T1]);
    inOrder(apart(p), [T.T102, T.T103([SAM]), T.T104(phase), T.T10(SAM), T.T1]);
    named(p, apart(p) as El, T.T1, T.T2(SAM), T.T5);
  });

  it("several: one message, each with their own buttons or reason", async () => {
    const p = await open(
      gone([
        { name: LEE, over: print() },
        { name: PAT, over: { reason: "w2_identity_missing" } },
        { name: SAM },
      ]),
    );
    const el = apart(p);
    inOrder(el, [
      T.T103([LEE, PAT, SAM]),
      T.T104("before").slice("Select ".length),
      T.T10(LEE),
      T.T8("15 Jan 2027"),
      T.T1,
      T.T3,
      T.T10(PAT),
      T.refusal("w2_identity_missing", PAT),
      T.T10(SAM),
      T.T1,
    ]);
    // The step names those who can be printed for.
    const step = seen(
      byTag(el as El, "p").find((e) => seen(e).includes("give or mail the copies")),
    );
    expect([LEE, PAT, SAM].filter((name) => step.includes(name))).toEqual([LEE, SAM]);
    expect(new Set(buttons(el, T.T1).map(nameOf))).toEqual(new Set([T.T2(LEE), T.T2(SAM)]));
    expect(buttons(el, T.T3).map(nameOf)).toEqual(buttons(el, T.T3).map(() => T.T4(LEE)));
    expect(buttons(el, T.T3).length).toBeGreaterThan(0);
  });

  it("nobody in it can be printed for: no word about the button", async () => {
    const p = await open(gone([{ name: PAT, over: { reason: "w2_identity_missing" } }]));
    expect(seen(apart(p))).not.toContain("Select Print W-2 as filed");
  });

  it("a quiet warning with its heading as its name, after the note and before the W-3 card", async () => {
    const a = online(ANN);
    const sam = row(SAM);
    const p = await open(
      listWith([a.r], {
        asFiled: [offer(a.r), offer(sam, { now: "no_w2_now" })],
        notSent: [unsent(a.r)],
      }),
    );
    const el = apart(p) as El;
    expect(el.props).toMatchObject({ severity: "warn", role: "note", "aria-live": "off" });
    const h3 = byId(el, String(el.props["aria-labelledby"]));
    expect(h3?.tag).toBe("h3");
    expect(seen(h3)).toBe(T.T102);
    expect(String(h3?.props.tabindex)).toBe("-1");
    inOrder(p.root, ["Give Ann Online their 2026 W-2", T.T102, "W-3 totals"]);
    expect(seen(noteOf(p))).not.toContain(SAM);
    await press(p, el, T.T1);
    expect(titleOf(p)).toBe(T.T11(SAM));
  });
});

// ------------------------------------------------------------------ recorded as given

describe("a W-2 as filed that was recorded as given", () => {
  const given = (over: Over = {}, rowOver: Over = {}) => {
    const r = row(PAT, { furnished: "paper", furnishedOn: "2027-01-20", ...rowOver });
    return { r, list: listWith([r], { givenAsFiled: [handed(r, over)] }) };
  };

  it("the W-2 here differs: when it was given, what differs, and the same copy again", async () => {
    const { r, list } = given();
    const p = await open(list);
    const c = cells(p, PAT);
    expect(seen(c.Delivery)).toBe(`paper ${T.T70("20 Jan 2027")}`);
    expect(tags(c.Checks)).toEqual([[T.T73, "warn"]]);
    expect(seen(c.Checks)).toBe(T.T73);
    showsOnly(docs(p, PAT), [T.T71, COPY_D, T.T106(PAT), T.T72]);
    inOrder(docs(p, PAT), [T.T71, COPY_D, T.T106(PAT), T.T72]);
    named(p, docs(p, PAT), T.T72, T.T72_NAME(PAT), T.T106(PAT));
    expect(hrefOf(docs(p, PAT), T.T72)).toBe(urls.packet(r));
  });

  it("the W-2 here matches: no warning, and the same copy again", async () => {
    const p = await open(given({ differsNow: false }).list);
    expect(seen(cells(p, PAT).Checks)).toBe("No problems found");
    showsOnly(docs(p, PAT), [COPY_D, T.T106(PAT), T.T72]);
  });

  it("our record of the filing changed: nothing more to print", async () => {
    const p = await open(given({ recordChanged: true }).list);
    showsOnly(docs(p, PAT), [T.T74, COPY_D]);
    expect(buttons(p.root, T.T72)).toEqual([]);
  });

  it("the W-2 here is on hold: the same copy can still be printed", async () => {
    const issues = [{ code: "ssn_unreadable", severity: "block" }];
    const { r, list } = given({}, { blocked: true, issues });
    const p = await open(list);
    expect(seen(docs(p, PAT))).toContain(T.T106(PAT));
    expect(hrefOf(docs(p, PAT), T.T72)).toBe(urls.packet(r));
    expect(seen(docs(p, PAT))).not.toMatch(ORDINARY);
  });

  it("electronic: no tag that it wasn't sent, and never that it was on time", async () => {
    const p = await open(given({}, { consented: true }).list);
    expect(seen(cells(p, PAT).Delivery)).toBe(`electronic ${T.T70("20 Jan 2027")}`);
    expect(seen(p.root)).not.toMatch(/on time|Not sent/);
  });

  it("no W-2 now: nothing left to show", async () => {
    const list = listWith([], {
      givenAsFiled: [handed({ employeeId: 9, legalName: SAM }, { noW2Now: true })],
    });
    expect(seen((await open(list)).root)).not.toContain(SAM);
  });
});

// ------------------------------------------------------------------ have a W-2, and the one here differs

describe("employees who have a W-2, and whose W-2 here differs from the filing", () => {
  const GIVEN = { furnished: "paper", furnishedOn: "2027-01-08" };
  const ONLINE = { consented: true, furnished: "online", furnishedOn: "2027-01-08" };
  const make = (has: string | null, over: Over = {}, rowOver: Over = GIVEN, extra: Over = {}) => {
    const r = row(PAT, { filedMismatch: "differs", ...rowOver });
    return { r, list: listWith([r], { givenDiffers: [differs(r, has, over)], ...extra }) };
  };
  const failed = (r: Row, failedOn: string, canPrint = false) => ({
    employeeId: r.employeeId,
    legalName: r.legalName,
    failedOn,
    canPrint,
  });

  it.each([
    ["on paper", GIVEN, "paper Given on paper 8 Jan 2027"],
    ["online", ONLINE, "electronic Online since 8 Jan 2027"],
  ])("they have the filed figures, %s: nothing to do", async (_n, rowOver, delivery) => {
    const p = await open(make("filed", {}, rowOver).list);
    const c = cells(p, PAT);
    expect(tags(c.Checks)).toEqual([[T.T73, "warn"]]);
    expect(seen(c.Checks)).toBe(T.T73);
    expect(seen(c.Delivery)).toBe(delivery);
    showsOnly(docs(p, PAT), [T.T107(PAT), COPY_D, ROW.D]);
    inOrder(docs(p, PAT), [T.T107(PAT), COPY_D]);
    expect(described(p, button(docs(p, PAT), COPY_D))).toContain(T.T107(PAT));
  });

  it.each(PHASES)("other figures from before the filing, phase %s", async (phase) => {
    today(DAY[phase]);
    const p = await open(make("different_before").list);
    showsOnly(docs(p, PAT), [T.T108(PAT, phase), COPY_D, ROW.D]);
    expect(tags(cells(p, PAT).Delivery)).toContainEqual([T.T114, "warn"]);
  });

  it("nobody can tell: compare, and no tag", async () => {
    const p = await open(make("unknown").list);
    showsOnly(docs(p, PAT), [T.T110(PAT), COPY_D, ROW.D]);
    expect(seen(cells(p, PAT).Delivery)).toBe("paper Given on paper 8 Jan 2027");
  });

  describe("the same copy again", () => {
    it.each([
      ["filed", { canReprint: true }, GIVEN, true, true],
      ["filed", { canReprint: true }, ONLINE, true, false],
      ["filed", { canReprint: false }, GIVEN, false, false],
      ["unknown", { canReprint: true }, GIVEN, false, false],
      ["different_before", { canReprint: true }, GIVEN, false, false],
      ["filed", { canReprint: true, bounced: true }, ONLINE, false, false],
    ] as [string, Over, Over, boolean, boolean][])(
      "%s, %j, %j: offered: %s, with the question about a lost copy: %s",
      async (has, over, rowOver, again, lost) => {
        const { r, list } = make(has, over, rowOver);
        const p = await open(list);
        expect(buttons(docs(p, PAT), T.T72).length > 0).toBe(again);
        expect(seen(p.root).includes(T.T106(PAT))).toBe(lost);
        if (!again) return;
        expect(hrefOf(docs(p, PAT), T.T72)).toBe(urls.packet(r));
        named(p, docs(p, PAT), T.T72, T.T72_NAME(PAT), T.T107(PAT));
        if (lost) named(p, docs(p, PAT), T.T72, T.T72_NAME(PAT), T.T106(PAT));
      },
    );
  });

  describe("our email bounced", () => {
    const bounced = (has: string | null, failedOn: string) => {
      const { r, list } = make(has, { bounced: true }, ONLINE);
      return { ...list, undeliveredNotices: [failed(r, failedOn)] };
    };
    /**
     * By hand. The email failed on January 13: 30 days later is February 12, so
     * the W-2 is due first, on February 1. It failed on December 30: 30 days
     * later is January 29, before the due date.
     */
    const DAYS: [string, string, string][] = [
      ["2027-01-13", "2027-01-25", T.WHEN.by("February 1, 2027")],
      ["2027-01-13", "2027-02-01", T.WHEN.today],
      ["2027-01-13", "2027-02-02", T.WHEN.late],
      ["2026-12-30", "2027-01-25", T.WHEN.by("January 29, 2027")],
      ["2026-12-30", "2027-01-29", T.WHEN.today],
      ["2026-12-30", "2027-01-30", T.WHEN.over],
      ["2027-01-13", "2027-02-12", T.WHEN.late],
      ["2027-01-13", "2027-02-13", T.WHEN.over],
      ["2027-01-02", "2027-01-25", T.WHEN.by("February 1, 2027")],
      ["2027-01-01", "2027-01-25", T.WHEN.by("January 31, 2027")],
    ];
    it.each(DAYS)("failed on %s, today is %s: %s", async (failedOn, day, when) => {
      today(day);
      const p = await open(bounced(null, failedOn));
      showsOnly(docs(p, PAT), [T.T112(PAT, when), COPY_D, ROW.D]);
      expect(tags(cells(p, PAT).Delivery)).toContainEqual([T.T114, "warn"]);
      const long = { "2027-01-13": "January 13, 2027", "2026-12-30": "December 30, 2026" }[
        failedOn
      ];
      if (long) expect(times(p.root, T.T115([`${PAT} (email failed ${long})`], when))).toBe(1);
    });

    it("the ordinary print is open for them: still the W-2 that was filed, not today's text", async () => {
      const list = bounced(null, "2027-01-13");
      const [notice] = list.undeliveredNotices;
      const p = await open({ ...list, undeliveredNotices: [{ ...notice, canPrint: true }] });
      const when = T.WHEN.by("February 1, 2027");
      const who = [`${PAT} (email failed January 13, 2027)`];
      expect(times(p.root, T.T115(who, when))).toBe(1);
      expect(seen(p.root)).not.toContain("Give them a paper copy within 30 days.");
      showsOnly(docs(p, PAT), [T.T112(PAT, when), COPY_D, ROW.D]);
    });

    it("they also have an older W-2 with other details: CORRECTED", async () => {
      const p = await open(bounced("different_before", "2027-01-13"));
      const when = T.WHEN.by("February 1, 2027");
      showsOnly(docs(p, PAT), [T.T112(PAT, when), T.T113, COPY_D, ROW.D]);
      inOrder(docs(p, PAT), [T.T112(PAT, when), T.T113]);
    });

    it.each(["filed", "unknown"])("the older one: %s: no word about CORRECTED", async (has) => {
      const p = await open(bounced(has, "2027-01-13"));
      expect(seen(docs(p, PAT))).toContain("didn't arrive");
      expect(seen(docs(p, PAT))).not.toContain("CORRECTED");
      expect(seen(docs(p, PAT))).not.toContain(T.T107(PAT));
    });

    it("several: the earliest date of all of them counts", async () => {
      const people = [row(ANN, ONLINE), row(LEE, ONLINE)] as const;
      const list = listWith(people, {
        undeliveredNotices: [failed(people[0], "2027-01-13"), failed(people[1], "2026-12-30")],
      });
      const who = [
        `${ANN} (email failed January 13, 2027)`,
        `${LEE} (email failed December 30, 2026)`,
      ];
      for (const [day, when] of [
        ["2027-01-25", T.WHEN.by("January 29, 2027")],
        ["2027-01-29", T.WHEN.today],
        ["2027-01-30", T.WHEN.over],
      ] as const) {
        today(day);
        expect(times((await open(list)).root, T.T115(who, when))).toBe(1);
      }
    });

    it("some can be printed: today's text for them, and each is named once", async () => {
      const people = [row(ANN, ONLINE), row(LEE, ONLINE), row(SAM, ONLINE)] as const;
      const list = listWith(people, {
        undeliveredNotices: [
          failed(people[0], "2027-01-13", true),
          failed(people[1], "2027-01-14"),
          failed(people[2], "2027-01-14", true),
        ],
      });
      const p = await open(list);
      const at = (name: string, day: number) => `${name} (email failed January ${day}, 2027)`;
      expect(times(p.root, T.NOTICE_FAILED([at(ANN, 13), at(SAM, 14)]))).toBe(1);
      expect(times(p.root, T.T115([at(LEE, 14)], T.WHEN.by("February 1, 2027")))).toBe(1);
      expect(times(p.root, "(email failed")).toBe(3);
    });

    it("guard: all can be printed: today's text alone", async () => {
      const r = row(ANN, ONLINE);
      const p = await open(listWith([r], { undeliveredNotices: [failed(r, "2027-01-13", true)] }));
      expect(times(p.root, T.NOTICE_FAILED([`${ANN} (email failed January 13, 2027)`]))).toBe(1);
      expect(seen(p.root)).not.toContain("We can't print the W-2");
    });
  });

  describe("the message about Form W-2c", () => {
    const messageOf = (p: Page): El | undefined =>
      all(p.root, (e) => e.props.role === "note" && seen(e).includes(T.T118))[0];

    it("once above the list, whoever is in it, with the tag it is about first", async () => {
      const rows = [ANN, LEE, PAT].map((n) => row(n, { filedMismatch: "differs", ...GIVEN }));
      const kinds = ["filed", "different_before", "unknown"];
      const p = await open(
        listWith(rows, { givenDiffers: rows.map((r, i) => differs(r, kinds[i] ?? null)) }),
      );
      expect(times(p.root, T.T118)).toBe(1);
      expect(times(p.root, T.T120)).toBe(1);
      const el = messageOf(p) as El;
      expect(seen(el)).toBe(`${T.T120} ${T.T118}`);
      expect(byTag(el, "strong").map(seen)).toEqual([T.T120]);
      expect(String(el.props["aria-live"])).toBe("off");
      const order = all(
        p.root,
        (e) => e === el || e.props.id === "w2-employees" || e === cells(p, ANN).Documents,
      );
      expect(order.map((e) => (e === el ? "message" : e.tag))).toEqual(["h4", "message", "td"]);
    });

    it("nobody has such a W-2: no message", async () => {
      expect(seen((await open(onPaper(PAT).list)).root)).not.toContain(T.T120);
    });
  });

  it("a correction of the business name is owed: the row keeps its tag and its buttons", async () => {
    const r = row(PAT, {
      filedMismatch: "differs",
      ...GIVEN,
      corrected: true,
      correctionToFurnish: true,
      employerCorrectionOwed: true,
    });
    const p = await open(listWith([r]));
    expect(buttons(docs(p, PAT), "Print corrected W-2").length).toBeGreaterThan(0);
    expect(buttons(docs(p, PAT), T.T3).length).toBeGreaterThan(0);
    expect(tags(cells(p, PAT).Delivery)).toContainEqual(["Corrected copy needed", "warn"]);
    expect(seen(p.root)).not.toContain(T.T120);
  });

  it("the correction of the business name is blocked: that text stays, and none of these", async () => {
    const p = await open(
      make(
        "filed",
        { canReprint: true },
        {
          ...GIVEN,
          corrected: true,
          correctionToFurnish: true,
          employerCorrectionOwed: true,
          employerCorrectionBlocked: true,
        },
      ).list,
    );
    expect(seen(docs(p, PAT))).toBe(`${COPY_D} Don't print a new copy. Contact support.`);
    expect(seen(p.root)).not.toContain(T.T118);
  });

  it("other check tags stay", async () => {
    const issues = [{ code: "box4_off_rate", severity: "warn" }];
    const p = await open(make("filed", {}, { ...GIVEN, issues }).list);
    expect(
      tags(cells(p, PAT).Checks)
        .map(([label]) => label)
        .sort(),
    ).toEqual(["Check Social Security", T.T73]);
  });
});

// ------------------------------------------------------------------ former employees

describe("former employees who can still get the W-2 online", () => {
  const former = (r: Row, over: Over = {}) => ({
    employeeId: r.employeeId,
    legalName: r.legalName,
    terminationDate: "2027-01-20",
    accessThrough: "2027-10-15",
    signIn: "can_sign_in",
    paperHandedOn: null,
    canMarkPaper: true,
    ...over,
  });
  const item = (p: Page, name: string): El =>
    all(byTestId(p.root, "w2-former-access") as El, (e) => e.props.role === "listitem").find((e) =>
      seen(e).includes(name),
    ) as El;

  it("the W-2 here differs from the filing: a text instead of the button; the others keep it", async () => {
    const ann = row(ANN, {
      filedMismatch: "differs",
      furnished: "online",
      furnishedOn: "2027-01-08",
    });
    const lee = row(LEE, { furnished: "online", furnishedOn: "2027-01-08" });
    const p = await open(
      listWith([ann, lee], {
        givenDiffers: [differs(ann, "filed")],
        formerEmployeeAccess: [former(ann, { canMarkPaper: false }), former(lee)],
      }),
    );
    expect(seen(item(p, ANN))).toMatch(new RegExp(`Paper copy ${T.T116.replaceAll(".", "\\.")}$`));
    expect(buttons(item(p, ANN), "Mark handed on paper")).toEqual([]);
    expect(seen(item(p, LEE))).not.toContain(T.T116);
    expect(buttons(item(p, LEE), "Mark handed on paper")).toHaveLength(1);
    const intro = seen(byTag(byTestId(p.root, "w2-former-access") as El, "p")[0]);
    expect(intro.endsWith(T.T117)).toBe(true);
    expect(intro).not.toContain(T.T117_BEFORE);
  });

  it("the ordinary mark is open for them: the text all the same", async () => {
    const ann = row(ANN, {
      filedMismatch: "differs",
      furnished: "online",
      furnishedOn: "2027-01-08",
    });
    const p = await open(
      listWith([ann], {
        givenDiffers: [differs(ann, "different_before", { canReprint: true })],
        formerEmployeeAccess: [former(ann, { canMarkPaper: true })],
      }),
    );
    expect(seen(item(p, ANN))).toContain(T.T116);
    expect(buttons(p.root, "Mark handed on paper")).toEqual([]);
  });

  it.each([
    ["2026, not filed", 2026, false],
    ["2025, filed", 2025, true],
  ])("guard: %s: the introduction as before", async (_n, year, filed) => {
    today(`${year + 1}-01-25`);
    const lee = row(LEE);
    const p = await open(listWith([lee], { formerEmployeeAccess: [former(lee)] }), { year, filed });
    const intro = seen(byTag(byTestId(p.root, "w2-former-access") as El, "p")[0]);
    expect(intro.endsWith(T.T117_BEFORE)).toBe(true);
  });
});

// ------------------------------------------------------------------ the whole year on hold

describe("the whole year is on hold, filed", () => {
  const yearIssues = [{ code: "reconciliation_mismatch", severity: "block", state: "CA" }];
  const held = (over: Over = {}) => {
    const ann = row(ANN, { consented: true });
    const pat = row(PAT);
    const sam = row(SAM);
    return listWith([ann, pat], {
      yearIssues,
      asFiled: [
        offer(ann, { now: "on_hold" }),
        offer(pat, { now: "on_hold", reason: "w2_identity_missing" }),
        offer(sam, { now: "no_w2_now" }),
      ],
      ...over,
    });
  };

  it("the buttons show in the rows and in the message; there is no note", async () => {
    const p = await open(held());
    expect(noteOf(p)).toBeUndefined();
    inOrder(docs(p, ANN), [T.T7, T.T1]);
    named(p, docs(p, ANN), T.T1, T.T2(ANN), T.T7);
    expect(seen(docs(p, PAT))).toContain(T.refusal("w2_identity_missing", PAT));
    expect(buttons(apart(p), T.T1).map(nameOf)).toContain(T.T2(SAM));
  });

  it.each([true, false])("the banner names the exception, told by email: %s", async (notified) => {
    const p = await open(held({ notified }));
    const banner = seen(byTestId(p.root, "w2-blocked-banner"));
    inOrder(byTestId(p.root, "w2-blocked-banner"), [
      `Each W-2 can still be downloaded, but don't file or hand out 2026 W-2s yet. ${T.T100} You'll find the details under "W-2s that need attention" below.`,
    ]);
    expect(banner.split(T.T100)).toHaveLength(2);
  });

  it("a W-2 is on hold too: the same after its own sentence", async () => {
    const lee = row(LEE, {
      blocked: true,
      issues: [{ code: "ssn_unreadable", severity: "block" }],
    });
    const list = held();
    const p = await open({ ...list, w2s: [...list.w2s, lee] });
    expect(seen(byTestId(p.root, "w2-blocked-banner"))).toContain(
      `Don't file yet, and contact support before you hand out any 2026 W-2s. ${T.T100} Employees already got`,
    );
  });

  it("no text points to Print packet: the other sentences of the two messages stay", async () => {
    const p = await open(held({ contactReady: false, reconsentNeeded: 2 }));
    expect(seen(byTestId(p.root, "w2-contact-missing"))).toBe(T.T96_HOLD);
    expect(seen(byTestId(p.root, "w2-reconsent-banner"))).toBe(T.T95_HOLD(2));
  });

  it("guard: not filed: the banner as before", async () => {
    const list = listWith([row(ANN, { consented: true })], { yearIssues });
    const p = await open(list, { filed: false });
    expect(seen(byTestId(p.root, "w2-blocked-banner"))).toContain(
      "but don't file or hand out 2026 W-2s yet. You'll find the details",
    );
  });
});

// ------------------------------------------------------------------ the other texts

describe("texts that name the way to print", () => {
  const banners = { contactReady: false, reconsentNeeded: 1 };

  it("filed: they name both buttons", async () => {
    const p = await open(listWith([row(PAT)], banners));
    expect(seen(byTestId(p.root, "w2-contact-missing"))).toBe(T.T96);
    expect(seen(byTestId(p.root, "w2-reconsent-banner"))).toBe(T.T95(1));
    const two = await open(listWith([row(PAT)], { ...banners, reconsentNeeded: 2 }));
    expect(seen(byTestId(two.root, "w2-reconsent-banner"))).toBe(T.T95(2));
    expect(times(two.root, T.T94)).toBe(1);
    expect(seen(two.root)).toContain("Social Security numbers are stored encrypted. For employees");
    expect(seen(two.root)).not.toContain(T.T94_BEFORE);
  });

  it("filed, one W-2 on hold: look for the button first", async () => {
    const lee = row(LEE, {
      blocked: true,
      issues: [{ code: "ssn_unreadable", severity: "block" }],
    });
    const p = await open(listWith([lee]));
    const banner = seen(byTestId(p.root, "w2-blocked-banner"));
    expect(banner.endsWith(`A hold doesn't change the due date. ${T.T90}`)).toBe(true);
    expect(banner).not.toContain(T.T100);
  });

  it("not filed: a state without a number: some states require it", async () => {
    const line = {
      state: "CA",
      box16: "1.00",
      box17: "1.00",
      form: 1,
      row: 1,
      stateIdSource: null,
    };
    const p = await open(listWith([row(PAT, { stateLines: [line] })]), { filed: false });
    expect(seen(byTestId(p.root, "w3-box15-missing-id"))).toBe(
      `Your W-2s and W-3 show California in box 15 with no California account number, because we don't have one on file. ${T.T97("California")}`,
    );
  });

  it("an ordinary mark that is refused: follow the note or the text next to the name", async () => {
    const old = row(PAT, { corrected: true, correctionToFurnish: true });
    const p = await open(listWith([old]), {
      markPaper: { status: 409, body: { error: "w2_not_as_filed" } },
    });
    await press(p, docs(p, PAT), T.T3);
    await p.confirms[0]?.accept?.();
    await p.settle();
    expect(p.toasts).toEqual([
      { severity: "error", summary: "Could not mark the W-2 as given", detail: T.T89(PAT) },
    ]);
  });
});

describe("other years and an older list", () => {
  const NEW =
    /Print W-2 as filed|we recorded as filed|not the ones you filed|Different from what|REISSUED|Not in the W-2 list below|We can't print the W-2s? you filed/;
  const line = {
    state: "CA",
    box16: "1.00",
    box17: "1.00",
    form: 1,
    row: 1,
    stateIdSource: "entered",
  };
  const rows = () => [
    row(PAT),
    row(ANN, { consented: true, furnished: "online", furnishedOn: "2027-01-08" }),
    row(LEE, { corrected: true, correctionToFurnish: true, stateLines: [line] }),
  ];

  it.each([
    ["2026, not filed", 2026, false],
    ["2025, filed", 2025, true],
    ["2025, not filed", 2025, false],
    ["2024, filed", 2024, true],
  ])("guard: %s: every button and text as before", async (_n, year, filed) => {
    today(`${year + 1}-01-25`);
    const w2s = rows();
    const undeliveredNotices = [
      { employeeId: w2s[1]?.employeeId, legalName: ANN, failedOn: "2027-01-13", canPrint: true },
    ];
    const list = listWith(w2s, { reconsentNeeded: 1, contactReady: false, undeliveredNotices });
    const p = await open(list, { year, filed });
    expect(seen(docs(p, PAT))).toBe(`${COPY_D} Print packet`);
    expect(seen(docs(p, ANN))).toBe(`${COPY_D} Print packet`);
    expect(seen(docs(p, LEE))).toBe(`${COPY_D} Print corrected W-2 ${T.T3}`);
    expect(seen(p.root)).toContain(T.T94_BEFORE);
    expect(seen(byTestId(p.root, "w2-reconsent-banner"))).toBe(T.T95_BEFORE(1, year));
    if (year >= 2026) expect(seen(byTestId(p.root, "w2-contact-missing"))).toBe(T.T96_BEFORE);
    expect(seen(byTestId(p.root, "w2-undelivered-notices"))).toBe(
      T.NOTICE_FAILED([`${ANN} (email failed January 13, 2027)`], year),
    );
    expect(seen(p.root)).not.toMatch(NEW);
  });

  it("not filed: a notice that can't be printed for now has today's text too", async () => {
    const r = row(ANN, { consented: true, blocked: true });
    const undeliveredNotices = [
      { employeeId: r.employeeId, legalName: ANN, failedOn: "2027-01-13", canPrint: false },
    ];
    const p = await open(listWith([r], { undeliveredNotices }), { filed: false });
    expect(seen(byTestId(p.root, "w2-undelivered-notices"))).toBe(
      T.NOTICE_FAILED([`${ANN} (email failed January 13, 2027)`]),
    );
  });

  it("guard: the form isn't in the app: no button to print or to mark", async () => {
    const p = await open(listWith([row(PAT)], { formAvailable: false }));
    expect(buttons(p.root, T.T1)).toEqual([]);
    expect(buttons(p.root, T.T3)).toEqual([]);
  });
});
