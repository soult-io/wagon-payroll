/**
 * PAY-317 M2, tests 23, 35 and 45 — the window in which the owner records their
 * own copies: what it says and asks, the dates it takes, every refusal, and what
 * the print window says about own copies. Independent test author, fail-first;
 * strings in pay-317-o-page-copy.ts, the page in pay-317-page-driver.ts. The
 * implementer may not edit this file. Synthetic data only.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cells, DAY, type List, row, today } from "./pay-316-pr2-fixtures.js";
import { all, byTag, openPages, type Page, type Pages } from "./pay-316-pr2-page.js";
import { MARKED, PLAIN } from "./pay-317-o-codes.js";
import * as O from "./pay-317-o-page-copy.js";
import * as T from "./pay-317-page-copy.js";
import {
  type Answer,
  button,
  buttons,
  canDismiss,
  choose,
  described,
  dismiss,
  docs,
  field,
  hasFocus,
  inOrder,
  isOff,
  later,
  listLoads,
  listWith,
  mayOwn,
  offer,
  ok,
  OWN,
  ownGiven,
  apart,
  posts,
  press,
  pressIn,
  refuses,
  seen,
  show,
  showsOnly,
  start,
  statusOf,
  tick,
  times,
  titleEl,
  titleOf,
  typeDate,
  urls,
  windowOf,
  windows,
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
const SAM = "Sam Ortiz";
const GOOD = "2027-01-20";
const OLDER = { ask: MARKED, earliest: "2027-01-08" };
const SUPPORT = { support: "w2_revisions_differ" };
const HINT = { ...SUPPORT, markHint: true };
const dateField = (p: Page) => field(windowOf(p), T.T58);
const mine = (p: Page, name = PAT) => field(windowOf(p), O.T141(name));
const marked = (p: Page) => field(windowOf(p), O.T143);

/** Pat's window. */
async function open(own: Over = {}, more: Partial<World> = {}) {
  const r = row(PAT, { filedMismatch: "differs" });
  const reason = "w2_identity_missing";
  const list = listWith([r], { asFiled: [offer(r, { reason })], ownCopy: [mayOwn(r, own)] });
  const w = world(list, more);
  const p = await show(pages, w);
  await press(p, docs(p, PAT), O.T121);
  return { r, w, p };
}
/** Everything filled in and sent. */
async function sent(answer?: Answer, own: Over = {}) {
  const opened = await open(own, answer === undefined ? {} : { own: answer });
  await typeDate(opened.p, GOOD);
  await tick(opened.p, O.T141(PAT));
  if ("ask" in own) await tick(opened.p, O.T143);
  await pressIn(opened.p, O.T149);
  return opened;
}
const post = (r: { employeeId: number }, over: Over = {}) => ({
  method: "POST",
  path: urls.own(r),
  body: { handedOn: GOOD, confirmed: PLAIN, textVersion: 1, ...over },
});

// ------------------------------------------------------------------ what it shows

describe("O. 23. what the window shows", () => {
  const FRAME = [T.T58, T.T59, T.T60, O.T141(PAT), O.T146(PAT), O.T148, T.T46, O.T149];

  it("the title, the lead, an empty date, one checkbox, what follows, and that it can be taken back", async () => {
    const { p } = await open();
    const d = windowOf(p);
    expect(titleOf(p)).toBe(O.T137(PAT));
    showsOnly(d, [O.T137(PAT), O.T138(PAT), ...FRAME]);
    inOrder(d, [O.T138(PAT), T.T58, O.T141(PAT), O.T146(PAT), O.T148, T.T46]);
    expect(dateField(p).value).toBe("");
    expect([mine(p).checked, mine(p).props.type]).toEqual([false, "checkbox"]);
    for (const help of [T.T59, T.T60]) expect(described(p, dateField(p))).toContain(help);
    expect(hasFocus(p, titleEl(p)), "the focus").toBe(true);
    expect(isOff(button(d, O.T149))).toBe(false);
    expect(O.saysWrongly(seen(d))).toEqual([]);
  });

  it("an older W-2 that differed: a second checkbox, with what to do when it isn't true", async () => {
    const { p } = await open(OLDER);
    const d = windowOf(p);
    showsOnly(d, [O.T137(PAT), O.T138(PAT), ...FRAME, O.T140(PAT), O.T143, O.T144(PAT)]);
    inOrder(d, [O.T141(PAT), O.T140(PAT), O.T143, O.T144(PAT), O.T146(PAT)]);
    expect(described(p, marked(p))).toContain(O.T144(PAT));
    expect(seen(d)).not.toContain(O.T139);
    expect(O.saysWrongly(seen(d))).toEqual([]);
  });

  it("for support: only if SSA has this W-2, as a warning before the date", async () => {
    const { p } = await open(SUPPORT);
    const d = windowOf(p);
    showsOnly(d, [O.T137(PAT), O.T138(PAT), O.T139, ...FRAME]);
    inOrder(d, [O.T138(PAT), O.T139, T.T58]);
    const [note] = all(d, (e) => e.props.role === "note" && seen(e) === O.T139);
    expect(note?.props).toMatchObject({ severity: "warn", "aria-live": "off" });
  });

  it("45. for support, and they have a W-2: what to compare, without a checkbox", async () => {
    const { r, w, p } = await open(HINT);
    const d = windowOf(p);
    showsOnly(d, [O.T137(PAT), O.T138(PAT), O.T139, ...FRAME, O.T218]);
    inOrder(d, [O.T141(PAT), O.T218, O.T146(PAT)]);
    expect(all(d, (e) => e.props.type === "checkbox")).toHaveLength(1);
    expect(described(p, button(d, O.T149))).toContain(O.T218);
    await typeDate(p, GOOD);
    await tick(p, O.T141(PAT));
    await pressIn(p, O.T149);
    expect(posts(w)).toEqual([post(r)]);
  });

  it.each(
    (
      [
        ["nothing", {}, false, false],
        ["an older W-2", OLDER, true, false],
        ["support", SUPPORT, false, false],
        ["support, and they have a W-2", HINT, false, true],
        ["support, with an older W-2", { ...SUPPORT, ...OLDER }, true, false],
      ] as [string, Over, boolean, boolean][]
    ).map(([name, own, box, hint]) => [name, box, hint, own] as const),
  )(
    "45. %s: the checkbox about CORRECTED %s, the sentence instead %s",
    async (_n, box, hint, own) => {
      const shown = seen(windowOf((await open(own)).p));
      expect([shown.includes(O.T143), shown.includes(O.T218)]).toEqual([box, hint]);
    },
  );
});

// ------------------------------------------------------------------ the date and the checkboxes

describe("O. 23. the date and the checkboxes", () => {
  it.each(["2026-12-01", "2027-01-11", GOOD, "2027-01-25"])(
    "%s: exactly the date and the confirmation are sent",
    async (date) => {
      const { r, w, p } = await open();
      await typeDate(p, date);
      await tick(p, O.T141(PAT));
      await pressIn(p, O.T149);
      expect(posts(w)).toEqual([post(r, { handedOn: date })]);
    },
  );

  it("with an older W-2: both confirmations", async () => {
    const { r, w } = await sent(undefined, OLDER);
    expect(posts(w)).toEqual([post(r, { confirmed: MARKED })]);
  });

  const [DEC, JAN, AUG, EIGHTH] = [
    "December 1, 2026",
    "January 1, 2026",
    "August 31, 2026",
    "January 8, 2027",
  ] as [string, string, string, string];
  const ALL = [
    T.T61,
    T.T62,
    O.T150(DEC),
    O.T150(JAN),
    O.T151(PAT, AUG),
    O.T152(PAT, EIGHTH),
    O.T153,
  ];
  it.each([
    ["none", "", {}, T.T61],
    ["no date", "January 20", {}, T.T61],
    ["a day that doesn't exist", "2027-02-30", {}, T.T61],
    ["tomorrow", "2027-01-26", {}, T.T62],
    ["the wrong year", "2026-01-20", {}, O.T150(DEC)],
    ["the day before the first one", "2026-11-30", {}, O.T150(DEC)],
    ["before the tax year, no day on file", "2025-12-31", { earliest: "2026-01-01" }, O.T150(JAN)],
    ["before the job ended", "2026-08-30", { earliest: "2026-08-31" }, O.T151(PAT, AUG)],
    ["before the older W-2", "2027-01-07", OLDER, O.T152(PAT, EIGHTH)],
  ] as [string, string, Over, string][])(
    "%s: an error at the field, and nothing is sent",
    async (_n, date, own, error) => {
      const { w, p } = await open(own);
      if (date !== "") await typeDate(p, date);
      await tick(p, O.T141(PAT));
      if ("ask" in own) await tick(p, O.T143);
      await pressIn(p, O.T149);
      expect(posts(w)).toEqual([]);
      expect(ALL.filter((e) => seen(windowOf(p)).includes(e))).toEqual([error]);
      expect(described(p, dateField(p)).endsWith(error)).toBe(true);
      expect(hasFocus(p, dateField(p)), "the focus").toBe(true);
      await typeDate(p, GOOD);
      await pressIn(p, O.T149);
      expect(posts(w)).toHaveLength(1);
    },
  );

  it("nothing filled in: every error at once, and the focus on the first field", async () => {
    const { w, p } = await open(OLDER);
    await pressIn(p, O.T149);
    expect(posts(w)).toEqual([]);
    for (const error of [T.T61, O.T142, O.T145]) expect(times(windowOf(p), error)).toBe(1);
    expect(hasFocus(p, dateField(p)), "the focus").toBe(true);
    expect(described(p, mine(p))).toContain(O.T142);
    expect(described(p, marked(p))).toContain(O.T145);
  });

  it.each([
    ["the first", 0, O.T142],
    ["the one about CORRECTED", 1, O.T145],
  ])("only %s checkbox is missing: its error, and the focus on it", async (_n, missing, error) => {
    const { w, p } = await open(OLDER);
    await typeDate(p, GOOD);
    await tick(p, missing === 0 ? O.T143 : O.T141(PAT));
    await pressIn(p, O.T149);
    expect(posts(w)).toEqual([]);
    const shown = [T.T61, O.T142, O.T145].filter((e) => seen(windowOf(p)).includes(e));
    expect(shown).toEqual([error]);
    expect(hasFocus(p, missing === 0 ? mine(p) : marked(p)), "the focus").toBe(true);
  });

  it("the server refuses the date: the error is at the field, and the answers stay", async () => {
    const { p } = await sent(refuses(400, "invalid_date"));
    expect(times(windowOf(p), O.T153)).toBe(1);
    expect(described(p, dateField(p))).toContain(O.T153);
    expect(hasFocus(p, dateField(p)), "the focus").toBe(true);
    expect(mine(p).checked).toBe(true);
  });
});

// ------------------------------------------------------------------ recorded, busy, refused

describe("O. 23. recorded", () => {
  it("the window closes, the list is read again, and the row says so", async () => {
    const { r, w, p } = await open();
    await typeDate(p, GOOD);
    await tick(p, O.T141(PAT));
    const { filedMismatch: _gone, ...left } = r;
    w.list = listWith([left], { ownCopyGiven: [ownGiven(r)] });
    await pressIn(p, O.T149);
    expect(windows(p)).toEqual([]);
    expect(listLoads(w)).toBe(2);
    expect(p.toasts).toEqual([
      expect.objectContaining({ severity: "success", summary: O.T157(PAT) }),
    ]);
    expect(p.focused()?.props.id).toBe("w2-employees");
    expect(seen(cells(p, PAT).Delivery)).toBe(`paper ${O.T158("20 Jan 2027")}`);
    expect(buttons(p.root, O.T121)).toEqual([]);
  });

  it("without a row: the focus goes to the heading of the list they are in now", async () => {
    const r = row(SAM);
    const w = world(
      listWith([], { asFiled: [offer(r, { now: "no_w2_now" })], ownCopy: [mayOwn(r)] }),
    );
    const p = await show(pages, w);
    await press(p, apart(p), O.T121);
    expect(titleOf(p)).toBe(O.T137(SAM));
    await typeDate(p, GOOD);
    await tick(p, O.T141(SAM));
    w.list = listWith([], { ownCopyGiven: [ownGiven(r, { now: "no_w2_now" })] });
    await pressIn(p, O.T149);
    expect(apart(p)).toBeUndefined();
    const [heading] = byTag(p.root, "h4").filter((e) => seen(e) === O.T166);
    expect(String(heading?.props.tabindex)).toBe("-1");
    expect(hasFocus(p, heading), "the focus").toBe(true);
  });

  it("the list doesn't load after it: the message that it is recorded stays true", async () => {
    const { w, p } = await open();
    await typeDate(p, GOOD);
    await tick(p, O.T141(PAT));
    w.list = null;
    await pressIn(p, O.T149);
    const done = p.toasts.filter((t) => t.severity === "success").map((t) => t.summary);
    expect(done).toEqual([O.T157(PAT)]);
    expect(seen(p.root)).toContain("We couldn't load the 2026 W-2 list.");
  });

  it("while it saves: the busy text, one request, and no way out until the answer", async () => {
    const { answer, give } = later();
    const { w, p } = await open({}, { own: answer });
    await typeDate(p, GOOD);
    await tick(p, O.T141(PAT));
    await start(p, windowOf(p), O.T149);
    const busy = button(windowOf(p), O.SAVING);
    expect([isOff(busy), isOff(button(windowOf(p), T.T46))]).toEqual([true, true]);
    expect(canDismiss(p)).toEqual([false, false]);
    expect(statusOf(p)).toContain(O.SAVING);
    give(ok({ id: OWN, corrected: false }));
    await p.settle();
    expect(windows(p)).toEqual([]);
    expect(posts(w)).toHaveLength(1);
  });
});

describe("O. 23. refused, or no answer", () => {
  it.each(Object.keys(O.REFUSED))(
    "%s: the reason, and closing reads the list again",
    async (code) => {
      const wanted = O.REFUSED[code]?.(PAT) as string;
      const { w, p } = await sent(refuses(409, code));
      expect(titleOf(p)).toBe(O.T154);
      showsOnly(windowOf(p), [O.T154, wanted, T.T55]);
      expect(seen(p.focused() ?? undefined)).toContain(wanted.slice(0, 40));
      expect(p.toasts).toEqual([]);
      await pressIn(p, T.T55);
      expect(windows(p)).toEqual([]);
      expect(listLoads(w)).toBe(2);
    },
  );

  it("too many tries: the message, and the answers stay for the next one", async () => {
    const { w, p } = await sent(refuses(429, "rate_limited"));
    const d = windowOf(p);
    expect(times(d, O.T155)).toBe(1);
    expect(seen(p.focused() ?? undefined)).toContain(O.T155);
    expect(titleOf(p)).toBe(O.T137(PAT));
    expect([dateField(p).value, mine(p).checked]).toEqual([GOOD, true]);
    w.own = ok({ id: OWN, corrected: false });
    await pressIn(p, O.T149);
    expect(windows(p)).toEqual([]);
    expect(posts(w)).toHaveLength(2);
  });

  it.each([
    ["no connection", "network"],
    ["an error of the server", refuses(500, "internal_error")],
  ] as const)("no clear answer, %s: look first", async (_n, own) => {
    const { w, p } = await sent(own);
    expect(times(windowOf(p), T.T79.row(PAT))).toBe(1);
    expect(buttons(windowOf(p), O.T149)).toEqual([]);
    await pressIn(p, T.T55);
    expect(windows(p)).toEqual([]);
    expect(listLoads(w)).toBe(2);
  });

  it("the same for somebody without a row", async () => {
    const list = listWith([], { ownCopy: [mayOwn(row(SAM), OLDER)] });
    const p = await show(pages, world(list, { own: "network" }));
    await press(p, apart(p), O.T121);
    await typeDate(p, GOOD);
    await tick(p, O.T141(SAM));
    await tick(p, O.T143);
    await pressIn(p, O.T149);
    expect(times(windowOf(p), O.T156(SAM))).toBe(1);
  });

  it.each([
    [400, "invalid_body"],
    [404, "not_found"],
  ])("%s %s: reload the page", async (status, error) => {
    const { p } = await sent(refuses(status, error));
    expect(times(windowOf(p), T.T105)).toBe(1);
  });
});

it.each([
  ["Cancel", (p: Page) => pressIn(p, T.T46)],
  ["Escape", (p: Page) => dismiss(p)],
] as const)(
  "O. 23. %s: nothing is sent, the focus goes back, and the next time it is empty",
  async (_n, close) => {
    const { w, p } = await open(OLDER);
    await typeDate(p, GOOD);
    await tick(p, O.T141(PAT));
    await tick(p, O.T143);
    await close(p);
    await p.settle();
    expect(windows(p)).toEqual([]);
    expect(p.focused()?.props["aria-label"]).toBe(O.T122(PAT));
    expect(posts(w)).toEqual([]);
    await press(p, docs(p, PAT), O.T121);
    expect([dateField(p).value, mine(p).checked, marked(p).checked]).toEqual(["", false, false]);
  },
);

it("O. 23. each window is about its own employee", async () => {
  const [one, two] = [PAT, "Quinn Other"].map((n) => row(n, { filedMismatch: "differs" })) as [
    ReturnType<typeof row>,
    ReturnType<typeof row>,
  ];
  const list: List = listWith([one, two], {
    ownCopy: [mayOwn(one, OLDER), mayOwn(two, { earliest: "2026-08-31" })],
  });
  const w = world(list);
  const p = await show(pages, w);
  await press(p, docs(p, "Quinn Other"), O.T121);
  expect(titleOf(p)).toBe(O.T137("Quinn Other"));
  expect(seen(windowOf(p))).not.toContain(O.T143);
  await typeDate(p, "2026-09-01");
  await tick(p, O.T141("Quinn Other"));
  await pressIn(p, O.T149);
  expect(posts(w)).toEqual([post(two, { handedOn: "2026-09-01" })]);
});

// ------------------------------------------------------------------ the window of a print

describe("O. 23. the print window, when it can't be printed", () => {
  async function printing(own: Over | null, answer?: Answer) {
    const r = row(PAT, { filedMismatch: "differs" });
    const list = listWith([r], {
      asFiled: [offer(r)],
      ownCopy: own === null ? [] : [mayOwn(r, own)],
    });
    const p = await show(pages, world(list, answer === undefined ? {} : { details: answer }));
    await press(p, docs(p, PAT), T.T1);
    return p;
  }

  it.each([T.T23, T.T24])('"%s": then the own copies are recorded here, once', async (answer) => {
    const p = await printing({});
    await choose(p, T.T20, answer);
    await choose(p, T.T25, T.T27);
    const d = windowOf(p);
    expect(times(d, O.T129)).toBe(1);
    inOrder(d, [O.T129, T.T44, T.T45(PAT)]);
    expect(seen(d)).not.toContain(O.T130);
  });

  it("with an older W-2: CORRECTED directly before it", async () => {
    const p = await printing(OLDER);
    await choose(p, T.T20, T.T23);
    inOrder(windowOf(p), [`${O.T130} ${O.T129}`, T.T44]);
  });

  it("the server refuses the print: the same after the next step", async () => {
    const p = await printing({}, refuses(409, "w2_identity_missing"));
    inOrder(windowOf(p), [T.T76(PAT), O.T129, T.T44]);
  });

  it("guard: a refusal with another next step, or nothing to record: not said", async () => {
    const other = await printing({}, refuses(409, "w2_already_given"));
    expect(seen(windowOf(other))).not.toContain(O.T129);
    const none = await printing(null);
    await choose(none, T.T20, T.T23);
    expect(seen(windowOf(none))).not.toContain(O.T129);
  });
});
