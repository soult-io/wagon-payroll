/**
 * PAY-317 M1, page — the window "Mark given on paper" for a W-2 printed as it
 * was filed (pay-317-m1-ux.md, 1.4, 1.5, 2.4, 2.6, 2.7, 3 and 4). Independent
 * test author, fail-first: written against a051f7f2, before the page. The page
 * is really rendered (pay-316-pr2-page.ts); strings in pay-317-page-copy.ts.
 * The implementer may not edit this file. Synthetic data only.
 *
 * The first print of this copy was on January 14, 2027, the last on the 15th;
 * it is the 25th. So the dates from the 14th to the 25th can be recorded.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cells, DAY, noteOf, row, today } from "./pay-316-pr2-fixtures.js";
import { byId, byTag, type El, openPages, type Page, type Pages } from "./pay-316-pr2-page.js";
import * as T from "./pay-317-page-copy.js";
import {
  apart,
  type Answer,
  button,
  buttons,
  canDismiss,
  described,
  dismiss,
  docs,
  field,
  hasFocus,
  gone,
  handed,
  inOrder,
  isOff,
  later,
  listLoads,
  listWith,
  offer,
  ok,
  online,
  onPaper,
  openMark,
  posts,
  press,
  pressIn,
  print,
  PRINT,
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

const PAT = "Pat Paper";
const ANN = "Ann Online";
const GOOD = "2027-01-20";
const dateField = (p: Page) => field(windowOf(p), T.T58);
const box = (p: Page) => field(windowOf(p), T.T65(PAT));

async function open(given?: Answer) {
  const { r, list } = onPaper(PAT, print());
  const w = world(list, given === undefined ? {} : { given });
  return { r, w, p: await openMark(pages, w, PAT) };
}
/** Everything filled in and sent. */
async function sent(given?: Answer, date = GOOD) {
  const opened = await open(given);
  await typeDate(opened.p, date);
  await tick(opened.p, T.T65(PAT));
  await pressIn(opened.p, T.T68);
  return opened;
}

describe("what the window shows", () => {
  it("the title, the lead, an empty date, an empty checkbox, and that it can't be undone", async () => {
    const { p } = await open();
    expect(titleOf(p)).toBe(T.T56(PAT));
    const d = windowOf(p);
    showsOnly(d, [T.T56(PAT), T.T57(PAT), T.T58, T.T59, T.T60, T.T65(PAT), T.T67, T.T46, T.T68]);
    inOrder(d, [T.T57(PAT), T.T58, T.T65(PAT), T.T67, T.T46]);
    expect(dateField(p).value).toBe("");
    expect(box(p).checked).toBe(false);
    expect(box(p).props.type).toBe("checkbox");
    expect(byTag(d, "strong").map(seen)).toContain(T.T67);
    expect(described(p, dateField(p))).toContain(T.T59);
    expect(described(p, dateField(p))).toContain(T.T60);
    expect(hasFocus(p, titleEl(p)), "the focus").toBe(true);
    expect(String(titleEl(p)?.props.tabindex)).toBe("-1");
  });
});

describe("the date and the checkbox", () => {
  it.each(["2027-01-14", "2027-01-15", GOOD, "2027-01-25"])(
    "%s can be recorded: exactly the print, the date and the confirmation are sent",
    async (date) => {
      const { r, w } = await sent(undefined, date);
      expect(posts(w)).toEqual([
        {
          method: "POST",
          path: urls.given(r),
          body: {
            printId: PRINT,
            handedOn: date,
            confirmed: ["copies_as_filed"],
            textVersion: 1,
          },
        },
      ]);
    },
  );

  it.each([
    ["none", "", T.T61],
    ["no date", "January 20", T.T61],
    ["a day that doesn't exist", "2027-02-30", T.T61],
    ["tomorrow", "2027-01-26", T.T62],
    ["the day before the first print", "2027-01-13", T.T63("January 14, 2027")],
  ])("%s: an error at the field, and nothing is sent", async (_n, date, error) => {
    const { w, p } = await open();
    if (date !== "") await typeDate(p, date);
    await tick(p, T.T65(PAT));
    await pressIn(p, T.T68);
    expect(posts(w)).toEqual([]);
    const d = windowOf(p);
    expect(times(d, error)).toBe(1);
    for (const other of [T.T61, T.T62, T.T63("January 14, 2027"), T.T66])
      if (other !== error) expect(seen(d)).not.toContain(other);
    expect(described(p, dateField(p))).toMatch(new RegExp(`${error.replaceAll(".", "\\.")}$`));
    expect(hasFocus(p, dateField(p)), "the focus").toBe(true);
    // The right date takes the error away and can be sent.
    await typeDate(p, GOOD);
    await pressIn(p, T.T68);
    expect(posts(w)).toHaveLength(1);
  });

  it("the checkbox isn't checked: an error at it, and nothing is sent", async () => {
    const { w, p } = await open();
    await typeDate(p, GOOD);
    await pressIn(p, T.T68);
    expect(posts(w)).toEqual([]);
    expect(times(windowOf(p), T.T66)).toBe(1);
    expect(described(p, box(p))).toContain(T.T66);
    expect(seen(windowOf(p))).not.toContain(T.T61);
    await tick(p, T.T65(PAT));
    await pressIn(p, T.T68);
    expect(posts(w)).toHaveLength(1);
  });

  it("checked and unchecked again: not sent", async () => {
    const { w, p } = await open();
    await typeDate(p, GOOD);
    await tick(p, T.T65(PAT));
    await tick(p, T.T65(PAT));
    await pressIn(p, T.T68);
    expect(posts(w)).toEqual([]);
  });

  it("the server refuses the date: the error is at the field, and the rest stays", async () => {
    const { p } = await sent(refuses(400, "invalid_date"));
    expect(times(windowOf(p), T.T64)).toBe(1);
    expect(described(p, dateField(p))).toContain(T.T64);
    expect(hasFocus(p, dateField(p)), "the focus").toBe(true);
    expect(box(p).checked).toBe(true);
  });
});

describe("recorded", () => {
  it("on paper: the window closes, the list is read again, and the row shows the date", async () => {
    const { r, w, p } = await open();
    await typeDate(p, GOOD);
    await tick(p, T.T65(PAT));
    const { filedMismatch: _gone, ...matched } = r;
    w.list = listWith([{ ...matched, furnished: "paper", furnishedOn: GOOD }], {
      givenAsFiled: [handed(r)],
    });
    await pressIn(p, T.T68);
    expect(windows(p)).toEqual([]);
    expect(listLoads(w)).toBe(2);
    expect(p.toasts).toEqual([
      expect.objectContaining({ severity: "success", summary: T.T69(PAT) }),
    ]);
    expect(p.focused()?.props.id).toBe("w2-employees");
    expect(seen(cells(p, PAT).Delivery)).toBe(`paper ${T.T70("20 Jan 2027")}`);
    expect(buttons(docs(p, PAT), T.T1)).toEqual([]);
    expect(buttons(docs(p, PAT), T.T3)).toEqual([]);
  });

  it("named in the note: gone from it, and the note stays for the others", async () => {
    const ann = online(ANN, print());
    const lee = online("Lee Park");
    const w = world(
      listWith([ann.r, lee.r], {
        asFiled: [offer(ann.r, print()), offer(lee.r)],
        notSent: [unsent(ann.r), unsent(lee.r)],
      }),
    );
    const p = await openMark(pages, w, ANN);
    await typeDate(p, GOOD);
    await tick(p, T.T65(ANN));
    w.list = listWith([{ ...ann.r, furnished: "paper", furnishedOn: GOOD }, lee.r], {
      asFiled: [offer(lee.r)],
      notSent: [unsent(lee.r)],
      givenAsFiled: [handed(ann.r)],
    });
    await pressIn(p, T.T68);
    expect(seen(noteOf(p))).toContain("Give Lee Park their 2026 W-2");
    expect(seen(noteOf(p))).not.toContain(ANN);
    const { Delivery } = cells(p, ANN);
    expect(seen(Delivery)).toBe(`electronic ${T.T70("20 Jan 2027")}`);
  });

  it("the last one of the note: the note is gone", async () => {
    const { r, list } = online(ANN, print());
    const w = world(list);
    const p = await openMark(pages, w, ANN);
    await typeDate(p, GOOD);
    await tick(p, T.T65(ANN));
    w.list = listWith([{ ...r, furnished: "paper", furnishedOn: GOOD }], {
      givenAsFiled: [handed(r)],
    });
    await pressIn(p, T.T68);
    expect(noteOf(p)).toBeUndefined();
  });

  describe("without a W-2 now", () => {
    const SAM = "Sam Ortiz";
    const LEE = "Lee Park";
    const marked = async (named: boolean, stays: boolean) => {
      const people = [
        { name: SAM, over: print(), named },
        ...(stays ? [{ name: LEE, named }] : []),
      ];
      const w = world(gone(people));
      const p = await show(pages, w);
      const where = () => (named ? noteOf(p) : apart(p));
      await press(p, where(), T.T3);
      expect(titleOf(p)).toBe(T.T56(SAM));
      await typeDate(p, GOOD);
      await tick(p, T.T65(SAM));
      const rest = stays ? gone([{ name: LEE, named }]) : listWith([]);
      w.list = {
        ...rest,
        givenAsFiled: [handed({ employeeId: 9, legalName: SAM }, { noW2Now: true })],
      };
      await pressIn(p, T.T68);
      return { p, where };
    };
    it.each([
      ["the note", true],
      ["the message below its place", false],
    ])("in %s, and others stay in it: the focus goes to its heading", async (_n, named) => {
      const { p, where } = await marked(named, true);
      expect(seen(where())).toContain(LEE);
      expect(seen(where())).not.toContain(SAM);
      expect(hasFocus(p, byTag(where() as El, "h3")[0]), "the focus").toBe(true);
    });
    it.each([
      ["the note", true],
      ["the message below its place", false],
    ])("in %s, the only one: it is gone, and the focus goes to the filing", async (_n, named) => {
      const { p, where } = await marked(named, false);
      expect(where()).toBeUndefined();
      expect(hasFocus(p, byId(p.root, "filing-filed")), "the focus").toBe(true);
      expect(p.toasts.map((t) => t.summary)).toEqual([T.T69(SAM)]);
    });
  });

  it("the list doesn't load after it: the message that it is marked stays true", async () => {
    const { w, p } = await open();
    await typeDate(p, GOOD);
    await tick(p, T.T65(PAT));
    w.list = null;
    await pressIn(p, T.T68);
    expect(p.toasts.filter((t) => t.severity === "success").map((t) => t.summary)).toEqual([
      T.T69(PAT),
    ]);
    expect(seen(p.root)).toContain("We couldn't load the 2026 W-2 list.");
  });
});

describe("while it saves, and when it fails", () => {
  it("the busy text, one request for a double click, and no way out until the answer", async () => {
    const { answer, give } = later();
    const { w, p } = await open(answer);
    await typeDate(p, GOOD);
    await tick(p, T.T65(PAT));
    await start(p, windowOf(p), T.T68);
    const busy = button(windowOf(p), T.T68_BUSY);
    expect(isOff(busy)).toBe(true);
    expect(() => p.fire(busy, "click")).toThrow(/disabled/);
    expect(isOff(button(windowOf(p), T.T46))).toBe(true);
    expect(canDismiss(p)).toEqual([false, false]);
    expect(statusOf(p)).toContain(T.T68_BUSY);
    give(ok({ furnished: "paper", corrected: false }));
    await p.settle();
    expect(windows(p)).toEqual([]);
    expect(posts(w)).toHaveLength(1);
  });

  it.each([
    ["w2_already_given", T.MARK_REFUSED.w2_already_given(PAT)],
    ["w2_filed_unreadable", T.MARK_REFUSED.w2_filed_unreadable(PAT)],
  ])("refused, %s: the reason, and closing reads the list again", async (code, wanted) => {
    const { w, p } = await sent(refuses(409, code));
    expect(titleOf(p)).toBe(T.T75_MARK);
    showsOnly(windowOf(p), [T.T75_MARK, wanted, T.T55]);
    expect(seen(p.focused() ?? undefined)).toContain(wanted.slice(0, 40));
    await pressIn(p, T.T55);
    expect(windows(p)).toEqual([]);
    expect(listLoads(w)).toBe(2);
    expect(p.toasts).toEqual([]);
  });

  it.each([
    ["no connection", "network"],
    ["an error of the server", refuses(500, "internal_error")],
  ] as const)("no clear answer, %s: look first, then try again", async (_n, given) => {
    const { w, p } = await sent(given);
    const d = windowOf(p);
    expect(times(d, T.T79.row(PAT))).toBe(1);
    expect(buttons(d, T.T68)).toEqual([]);
    expect(buttons(d, T.T46)).toEqual([]);
    expect(seen(p.focused() ?? undefined)).toContain(T.T79.row(PAT));
    expect(p.toasts).toEqual([]);
    await pressIn(p, T.T55);
    expect(windows(p)).toEqual([]);
    expect(listLoads(w)).toBe(2);
  });

  it("the same for somebody without a row: look at the top of the page", async () => {
    const w = world(gone([{ name: "Sam Ortiz", over: print() }]), { given: "network" });
    const p = await show(pages, w);
    await press(p, apart(p), T.T3);
    await typeDate(p, GOOD);
    await tick(p, T.T65("Sam Ortiz"));
    await pressIn(p, T.T68);
    expect(times(windowOf(p), T.T79.noRow)).toBe(1);
    expect(seen(windowOf(p))).not.toContain("look at Delivery");
  });

  it.each([
    [400, "invalid_body"],
    [404, "not_found"],
  ])("%s %s: reload the page", async (status, error) => {
    const { p } = await sent(refuses(status, error));
    expect(times(windowOf(p), T.T105)).toBe(1);
    expect(p.toasts).toEqual([]);
  });
});

describe("closing without recording", () => {
  it.each([
    ["Cancel", (p: Page) => pressIn(p, T.T46)],
    ["Escape", (p: Page) => dismiss(p)],
  ] as const)(
    "%s: the focus goes back to the button, and the date is empty next time",
    async (_n, close) => {
      const { r, w, p } = await open();
      await typeDate(p, GOOD);
      await tick(p, T.T65(PAT));
      await close(p);
      await p.settle();
      expect(windows(p)).toEqual([]);
      expect(p.focused()?.props["aria-label"]).toBe(T.T4(r.legalName));
      expect(posts(w)).toEqual([]);
      await press(p, docs(p, PAT), T.T3);
      expect(dateField(p).value).toBe("");
      expect(box(p).checked).toBe(false);
    },
  );
});

it("each window is about its own employee", async () => {
  const [one, two] = [PAT, "Quinn Other"].map((n) => row(n, { filedMismatch: "differs" }));
  if (!one || !two) throw new Error("unreachable");
  const w = world(
    listWith([one, two], {
      asFiled: [offer(one, print()), offer(two, print({ id: 99, earliest: GOOD }))],
    }),
  );
  const p = await openMark(pages, w, "Quinn Other");
  expect(titleOf(p)).toBe(T.T56("Quinn Other"));
  await typeDate(p, "2027-01-15");
  await tick(p, T.T65("Quinn Other"));
  await pressIn(p, T.T68);
  expect(seen(windowOf(p))).toContain(T.T63("January 20, 2027"));
  await typeDate(p, "2027-01-21");
  await pressIn(p, T.T68);
  expect(posts(w)).toEqual([
    expect.objectContaining({
      path: urls.given(two),
      body: expect.objectContaining({ printId: 99, handedOn: "2027-01-21" }),
    }),
  ]);
});
