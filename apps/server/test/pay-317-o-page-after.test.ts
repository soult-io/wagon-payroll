/**
 * PAY-317 M2, tests 23, 31, 40 and 44 — after the owner recorded their own
 * copies: the row, the section for those without a row, the messages that stay,
 * taking the record back, and the cell of a former employee. Independent test
 * author, fail-first; strings in pay-317-o-page-copy.ts, the page in
 * pay-317-page-driver.ts. The implementer may not edit this file. Synthetic data
 * only.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ROW } from "./pay-316-pr2-copy.js";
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
import { T206 } from "./pay-303-a-copy.js";
import { MARKED } from "./pay-317-o-codes.js";
import * as O from "./pay-317-o-page-copy.js";
import * as T from "./pay-317-page-copy.js";
import {
  type Answer,
  apart,
  button,
  buttons,
  canDismiss,
  copiesAgree,
  described,
  differs,
  dismiss,
  docs,
  hasFocus,
  inOrder,
  isOff,
  later,
  listLoads,
  listWith,
  mayOwn,
  nameOf,
  offer,
  ok,
  OWN,
  ownGiven,
  posts,
  press,
  pressIn,
  print,
  refuses,
  seen,
  show,
  showsOnly,
  start,
  times,
  titleEl,
  titleOf,
  unsent,
  urls,
  windowOf,
  windows,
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
const [PAT, ANN, SAM, LEE] = ["Pat Paper", "Ann Online", "Sam Ortiz", "Lee Park"] as [
  string,
  string,
  string,
  string,
];
const COPY_D = "Download Copy D";
const GIVEN_ON = O.T158("20 Jan 2027");
const DIFFER = { support: "w2_revisions_differ" };
const ANOTHER = { support: "w2_changed_after_filing" };

const recorded = (own: Over = {}, rowOver: Over = {}, name = PAT) => {
  const r = row(name, rowOver);
  return { r, list: listWith([r], { ownCopyGiven: [ownGiven(r, own)] }) };
};
/** The section of those without a row. */
function section(p: Page): El | undefined {
  const [h] = byTag(p.root, "h4").filter((e) => seen(e) === O.T166);
  for (let e = h?.parent ?? null; e; e = e.parent) if (buttons(e, O.T167).length > 0) return e;
  return undefined;
}
async function open(list: List): Promise<Page> {
  const p = await show(pages, world(list));
  copiesAgree(p);
  return p;
}

// ------------------------------------------------------------------ the row

describe("O. 23. the row of somebody with a record", () => {
  it.each([
    ["on paper", {}, "paper"],
    ["electronic", { consented: true }, "electronic"],
    [
      "electronic, and an older W-2 went online",
      { consented: true, furnished: "online", furnishedOn: "2027-01-08" },
      "electronic",
    ],
  ] as [string, Over, string][])("%s, the W-2 here differs", async (_n, over, channel) => {
    const p = await open(recorded({}, over).list);
    const c = cells(p, PAT);
    expect(seen(c.Delivery)).toBe(`${channel} ${GIVEN_ON}`);
    expect(tags(c.Checks)).toEqual([[O.T160, "warn"]]);
    showsOnly(docs(p, PAT), [O.T159(PAT), COPY_D, ROW.D, O.T167]);
    inOrder(docs(p, PAT), [O.T159(PAT), COPY_D, ROW.D, O.T167]);
    expect(described(p, button(docs(p, PAT), COPY_D))).toContain(ROW.D);
    for (const back of buttons(docs(p, PAT), O.T167)) {
      expect(nameOf(back)).toBe(O.T168(PAT));
      expect(described(p, back)).toContain(O.T159(PAT));
    }
    expect([noteOf(p), apart(p)]).toEqual([undefined, undefined]);
    expect(O.saysWrongly(seen(docs(p, PAT)))).toEqual([]);
  });

  it("the W-2 here matches: no tag, and still no print or mark", async () => {
    const p = await open(recorded({ now: "matches", canRecordAgain: false }).list);
    expect(tags(cells(p, PAT).Checks)).toEqual([]);
    expect(seen(cells(p, PAT).Delivery)).toBe(`paper ${GIVEN_ON}`);
    expect(seen(docs(p, PAT))).not.toMatch(/Print packet|Print corrected|Mark given/);
    expect(seen(p.root)).not.toContain(T.T118);
  });

  it("whether CORRECTED was confirmed isn't told, either way", async () => {
    const texts = [];
    for (const corrected of [true, false])
      texts.push(seen(docs(await open(recorded({ corrected }).list), PAT)));
    expect(texts[0]).toBe(texts[1]);
    expect(texts[0]).toContain(O.T159(PAT));
    expect(texts[0]).not.toContain("CORRECTED");
  });

  it.each([
    ["the records of the filing differ", DIFFER, [O.T162(PAT)], true],
    [
      "the same, and it changed after the copies were recorded: one message",
      { ...DIFFER, recordChanged: true },
      [O.T162(PAT)],
      true,
    ],
    ["another W-2 after the filing", ANOTHER, [O.T163(PAT)], true],
    ["the record of the filing changed", { recordChanged: true }, [O.T164(PAT)], false],
    [
      "the same, and the W-2 here matches",
      { recordChanged: true, now: "matches" },
      [O.T164(PAT)],
      false,
    ],
    [
      "another W-2, and the record changed",
      { ...ANOTHER, recordChanged: true },
      [O.T163(PAT), O.T164(PAT)],
      true,
    ],
  ] as [string, Over, string[], boolean][])("31. %s", async (_n, own, messages, support) => {
    const p = await open(recorded(own).list);
    showsOnly(docs(p, PAT), [O.T159(PAT), ...messages, COPY_D, ROW.D, O.T167]);
    inOrder(docs(p, PAT), [O.T159(PAT), ...messages, COPY_D, O.T167]);
    const delivery = tags(cells(p, PAT).Delivery);
    expect(delivery.slice(1)).toEqual(support ? [[O.T165, "warn"]] : []);
    for (const m of messages) {
      const [el] = all(docs(p, PAT), (e) => e.props.role === "note" && seen(e) === m);
      expect(el?.props["aria-live"]).toBe("off");
    }
  });

  it("the message about Form W-2c names the tags that are there", async () => {
    const own = row(PAT);
    const other = row(LEE, {
      filedMismatch: "differs",
      furnished: "paper",
      furnishedOn: "2027-01-08",
    });
    const lead = async (list: List) => {
      const [el] = all(
        (await open(list)).root,
        (e) => e.props.role === "note" && seen(e).includes(T.T118),
      );
      return seen(el);
    };
    const ownCopyGiven = [ownGiven(own)];
    const givenDiffers = [differs(other, "filed")];
    expect(await lead(listWith([own], { ownCopyGiven }))).toBe(`${O.T161} ${T.T118}`);
    expect(await lead(listWith([own, other], { ownCopyGiven, givenDiffers }))).toBe(
      `${O.T161_BOTH} ${T.T118}`,
    );
    expect(await lead(listWith([other], { givenDiffers }))).toBe(`${T.T120} ${T.T118}`);
  });
});

// ------------------------------------------------------------------ without a row

describe("O. 23. those without a row", () => {
  const gone = (own: Over = {}) => ownGiven(row(SAM), { now: "no_w2_now", ...own });

  it("a quiet section directly above the W-2 list, and it can be taken back there", async () => {
    const p = await open(listWith([row(PAT)], { ownCopyGiven: [gone()] }));
    const el = section(p);
    showsOnly(el, [O.T166, SAM, GIVEN_ON, O.T159(SAM), O.T167]);
    inOrder(el, [O.T166, SAM, GIVEN_ON, O.T159(SAM), O.T167]);
    expect(byTag(el as El, "strong").map(seen)).toContain(SAM);
    expect(tags(el)).toEqual([]);
    expect(all(el as El, (e) => e.props.severity === "warn")).toEqual([]);
    inOrder(p.root, [O.T166, "Employee W-2s"]);
    expect(nameOf(button(el, O.T167))).toBe(O.T168(SAM));
  });

  it("with the messages that stay, each under its own name", async () => {
    const lee = ownGiven(row(LEE), { now: "no_w2_now", ...DIFFER });
    const p = await open(listWith([], { ownCopyGiven: [lee, gone({ recordChanged: true })] }));
    inOrder(section(p), [
      O.T166,
      LEE,
      GIVEN_ON,
      O.T165,
      O.T159(LEE),
      O.T162(LEE),
      SAM,
      GIVEN_ON,
      O.T159(SAM),
      O.T164(SAM),
    ]);
  });

  it("guard: everybody has a row: no such section", async () => {
    expect(seen((await open(recorded().list)).root)).not.toContain(O.T166);
  });
});

// ------------------------------------------------------------------ taking it back

describe("O. 44. taking it back", () => {
  async function opened(own: Over = {}, back?: Answer) {
    const { r, list } = recorded(own);
    const w = world(list, back === undefined ? {} : { back });
    const p = await show(pages, w);
    await press(p, docs(p, PAT), O.T167);
    return { r, w, p };
  }
  const FRAME = [O.T169(PAT), O.T170(PAT, "January 20, 2027"), O.NEXT, O.T171(PAT), O.T176, O.T177];

  it.each([
    ["it can be recorded again", {}, true, O.T175],
    ["the same, for support", { ...DIFFER }, false, O.T175],
    ["the same, after another W-2", { ...ANOTHER }, true, O.T175],
    ["not again: the W-2 matches", { now: "matches", canRecordAgain: false }, true, O.T173],
    ["not again: no W-2 here", { now: "no_w2_now", canRecordAgain: false }, true, O.T214],
    ["not again, and it still differs", { canRecordAgain: false }, true, O.T214],
  ] as [string, Over, boolean, string][])("%s", async (_n, own, mayPost, again) => {
    const { p } = await opened(own);
    const d = windowOf(p);
    expect(titleOf(p)).toBe(O.T169(PAT));
    showsOnly(d, [...FRAME, O.T172(PAT, mayPost), again]);
    inOrder(d, [O.NEXT, O.T171(PAT), O.T172(PAT, mayPost), again]);
    expect(byTag(d, "li").map(seen)).toEqual([O.T171(PAT), O.T172(PAT, mayPost)]);
    const bold = byTag(d, "strong").map(seen);
    expect(bold.includes(again)).toBe(own.canRecordAgain === false);
    expect(described(p, button(d, O.T177)).includes(again)).toBe(own.canRecordAgain === false);
    expect(button(d, O.T177).props.severity).toBe("danger");
    expect(hasFocus(p, titleEl(p)), "the focus").toBe(true);
    const order = all(d, (e) => e.tag === "button").map(seen);
    expect(order.indexOf(O.T176)).toBeLessThan(order.indexOf(O.T177));
    expect(O.saysWrongly(seen(d))).toEqual([]);
  });

  it("taken back: its number is sent, and everything of before is there again", async () => {
    const { r, w, p } = await opened();
    w.list = listWith([{ ...r, filedMismatch: "differs" }], {
      asFiled: [offer(r)],
      ownCopy: [mayOwn(r)],
    });
    await pressIn(p, O.T177);
    expect(posts(w)).toEqual([{ method: "POST", path: urls.back(r), body: { id: OWN } }]);
    expect(windows(p)).toEqual([]);
    expect(listLoads(w)).toBe(2);
    expect(p.toasts).toEqual([
      expect.objectContaining({ severity: "success", summary: O.T178(PAT) }),
    ]);
    expect(p.focused()?.props["aria-label"]).toBe(O.T122(PAT));
    expect(seen(p.root)).not.toMatch(/taken back|Own copies given/);
    inOrder(docs(p, PAT), [T.T1, O.T123(PAT), O.T121]);
  });

  it("taken back, and the button isn't there: the focus goes to the note, else to the list", async () => {
    const { r, w, p } = await opened({ now: "matches", canRecordAgain: false });
    w.list = listWith([r]);
    await pressIn(p, O.T177);
    expect(p.focused()?.props.id).toBe("w2-employees");

    const other = await opened();
    other.w.list = listWith([{ ...other.r, consented: true, filedMismatch: "differs" }], {
      notSent: [unsent(other.r)],
    });
    await pressIn(other.p, O.T177);
    const [heading] = byTag(noteOf(other.p) as El, "h3");
    expect(hasFocus(other.p, heading), "the focus").toBe(true);
  });

  it("somebody without a row", async () => {
    const sam = row(SAM);
    const own = ownGiven(sam, { now: "no_w2_now", canRecordAgain: false });
    const w = world(listWith([], { ownCopyGiven: [own] }));
    const p = await show(pages, w);
    await press(p, section(p), O.T167);
    expect(titleOf(p)).toBe(O.T169(SAM));
    w.list = listWith([]);
    await pressIn(p, O.T177);
    expect(posts(w)).toEqual([{ method: "POST", path: urls.back(sam), body: { id: OWN } }]);
    expect(section(p)).toBeUndefined();
  });

  it.each([
    ["Keep the record", (p: Page) => pressIn(p, O.T176)],
    ["Escape", (p: Page) => dismiss(p)],
  ] as const)("%s: nothing is sent, and the focus goes back", async (_n, close) => {
    const { w, p } = await opened();
    await close(p);
    await p.settle();
    expect(windows(p)).toEqual([]);
    expect(posts(w)).toEqual([]);
    expect(p.focused()?.props["aria-label"]).toBe(O.T168(PAT));
  });

  it("while it saves: the busy text, and no way out until the answer", async () => {
    const { answer, give } = later();
    const { w, p } = await opened({}, answer);
    await start(p, windowOf(p), O.T177);
    expect([O.SAVING, O.T176].map((b) => isOff(button(windowOf(p), b)))).toEqual([true, true]);
    expect(canDismiss(p)).toEqual([false, false]);
    give(ok({ takenBack: true }));
    await p.settle();
    expect(windows(p)).toEqual([]);
    expect(posts(w)).toHaveLength(1);
  });

  it.each([
    ["an old page", refuses(400, "invalid_body"), T.T105],
    ["no such record", refuses(404, "not_found"), T.T105],
    ["no connection", "network", T.T79.row(PAT)],
    ["an error of the server", refuses(500, "internal_error"), T.T79.row(PAT)],
  ] as [string, Answer, string][])("%s: what to do, and the list again", async (_n, back, said) => {
    const { w, p } = await opened({}, back);
    await pressIn(p, O.T177);
    expect(times(windowOf(p), said)).toBe(1);
    expect(buttons(windowOf(p), O.T177)).toEqual([]);
    expect(p.toasts).toEqual([]);
    await pressIn(p, T.T55);
    expect(listLoads(w)).toBe(2);
  });

  it("too many tries: it can be tried again", async () => {
    const { w, p } = await opened({}, refuses(429, "rate_limited"));
    await pressIn(p, O.T177);
    expect(times(windowOf(p), O.T155)).toBe(1);
    w.back = ok({ takenBack: true });
    await pressIn(p, O.T177);
    expect(windows(p)).toEqual([]);
  });
});

// ------------------------------------------------------------------ former employees

describe("O. 40. the paper copy of a former employee", () => {
  const former = (r: { employeeId: number; legalName: string }) => ({
    employeeId: r.employeeId,
    legalName: r.legalName,
    terminationDate: "2027-01-13",
    accessThrough: "2027-10-15",
    signIn: "can_sign_in",
    paperHandedOn: null,
    canMarkPaper: false,
  });
  const ONLINE = {
    filedMismatch: "differs",
    consented: true,
    furnished: "online",
    furnishedOn: "2027-01-08",
  };
  /** What stands under "Paper copy"; the cell never has a button for these copies. */
  async function cell(r: Row, hasRow: boolean, over: Over): Promise<string> {
    const list = listWith(hasRow ? [r] : [], { formerEmployeeAccess: [former(r)], ...over });
    const p = await open(list);
    const access = byTestId(p.root, "w2-former-access") as El;
    const item = all(access, (e) => e.props.role === "listitem").find((e) => seen(e).includes(ANN));
    for (const label of [O.T121, T.T1, T.T3, O.T167, "Mark handed on paper"])
      expect(buttons(item, label)).toEqual([]);
    return seen(item).split(" Paper copy ")[1] ?? "";
  }
  const BELOW = "next to their name in the list below";
  const ABOVE = `under "${ANN}'s 2026 W-2" further up on this page`;

  it.each([
    ["can be printed", true, {}, O.T183],
    ["can be printed, no row", false, {}, O.T185(ANN)],
    ["printed, not marked", true, print(), O.T184],
    ["printed, not marked, no row", false, print(), O.T186(ANN)],
    [
      "printed, and it can't be printed again",
      true,
      { reason: "w2_identity_missing", ...print() },
      O.T184,
    ],
  ] as [string, boolean, Over, string][])(
    "%s: where the button is",
    async (_n, hasRow, over, said) => {
      const r = row(ANN, { ...ONLINE, furnished: "none", furnishedOn: null });
      const now = hasRow ? {} : { now: "no_w2_now" };
      const lists = { asFiled: [offer(r, { ...now, ...over })], ownCopy: [mayOwn(r)] };
      expect(await cell(r, hasRow, lists)).toBe(said);
    },
  );

  it("the place that is named has that button", async () => {
    const r = row(ANN, { ...ONLINE, furnished: "none", furnishedOn: null });
    const inRow = await open(listWith([r], { asFiled: [offer(r, print())], ownCopy: [mayOwn(r)] }));
    for (const label of [T.T1, T.T3, O.T121])
      expect(buttons(docs(inRow, ANN), label).length).toBeGreaterThan(0);
    const now = { now: "no_w2_now", ...print() };
    const above = await open(listWith([], { asFiled: [offer(r, now)], ownCopy: [mayOwn(r)] }));
    inOrder(apart(above), [T.T10(ANN), T.T1, T.T3, O.T121]);
  });

  it.each([
    ["can be recorded", true, {}, T.T116_WITH(BELOW)],
    ["can be recorded, no row", false, {}, T.T116_WITH(ABOVE)],
    ["with an older W-2", true, { ask: MARKED, earliest: "2027-01-08" }, T.T116_WITH(BELOW, true)],
  ] as [string, boolean, Over, string][])(
    "can't be printed, and %s: the own copies",
    async (_n, hasRow, own, said) => {
      const r = row(ANN, ONLINE);
      const lists = {
        givenDiffers: [differs(r, null, { bounced: true })],
        ownCopy: [mayOwn(r, own)],
      };
      expect(await cell(r, hasRow, lists)).toBe(said);
    },
  );

  it("nothing to record: only which copies", async () => {
    const r = row(ANN, ONLINE);
    expect(await cell(r, true, { givenDiffers: [differs(r, "filed")] })).toBe(T.T116);
  });

  it("recorded: the day", async () => {
    const r = row(ANN, { ...ONLINE, filedMismatch: undefined });
    expect(await cell(r, true, { ownCopyGiven: [ownGiven(r)] })).toBe("Handed January 20, 2027");
  });

  it.each([
    ["another W-2 after the filing", { changedAfter: true }, O.R5(ANN)],
    ["guard: the record of the filing changed", { recordChanged: true }, T206(ANN)],
    ["guard: both", { changedAfter: true, recordChanged: true }, T206(ANN)],
  ] as [string, Over, string][])("%s: support", async (_n, over, said) => {
    const r = row(ANN, ONLINE);
    const own = mayOwn(r, { support: "w2_revisions_differ" });
    const lists = { givenDiffers: [differs(r, "unknown", over)], ownCopy: [own] };
    expect(await cell(r, true, lists)).toBe(said);
  });
});

it("O. 23. no id is there twice, with every kind of entry on one page", async () => {
  const [a, b, c] = [PAT, ANN, LEE].map((n) => row(n, { filedMismatch: "differs" })) as [
    Row,
    Row,
    Row,
  ];
  const sam = row(SAM);
  const p = await open(
    listWith([a, b, { ...c, filedMismatch: undefined }], {
      asFiled: [offer(a), offer(b, print())],
      ownCopy: [mayOwn(a), mayOwn(b, { ask: MARKED })],
      ownCopyGiven: [ownGiven(c), ownGiven(sam, { id: 9, now: "no_w2_now" })],
    }),
  );
  for (const [place, name] of [
    [docs(p, PAT), PAT],
    [docs(p, ANN), ANN],
  ] as const)
    expect(nameOf(button(place, O.T121))).toBe(O.T122(name));
  expect(byId(p.root, "w2-employees")).toBeDefined();
  expect(O.saysWrongly(seen(section(p)))).toEqual([]);
});
