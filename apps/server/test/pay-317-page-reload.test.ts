/**
 * PAY-317 M1, page — two employees, one after the other, while the list is
 * still being read again: each window shows, sends and focuses only its own
 * employee, and an older answer never replaces a newer one
 * (pay-317-m1-ux.md, 1.3, 1.4, 3 and 4). Independent test author. The page is
 * really rendered (pay-316-pr2-page.ts); strings in pay-317-page-copy.ts. The
 * implementer may not edit this file. Synthetic data only.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cells, DAY, type List, row, today } from "./pay-316-pr2-fixtures.js";
import { type El, openPages, type Page, type Pages } from "./pay-316-pr2-page.js";
import * as T from "./pay-317-page-copy.js";
import {
  answerAll,
  buttons,
  choose,
  detailList,
  details,
  docs,
  field,
  gate,
  hasFocus,
  isOff,
  later,
  listWith,
  offer,
  ok,
  posts,
  press,
  pressIn,
  print,
  PRINT,
  type Reply,
  seen,
  selected,
  show,
  start,
  tick,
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

const A = row("Amy First", { filedMismatch: "differs" });
const B = row("Ben Second", { filedMismatch: "differs" });
/** Ben's figures and revision are his own. */
const DETAILS: Record<number, Reply> = {
  [A.employeeId]: ok(details(A.legalName)),
  [B.employeeId]: ok(
    details(B.legalName, {
      revision: 8,
      ssnMasked: "••••0028",
      boxes: { ...details("").boxes, box1Wages: "7000.00" },
    }),
  ),
};
const idOf = (path: string): number => Number(/w2\/(\d+)\/as-filed/.exec(path)?.[1]);
/** Both on paper; those in `printed` have a print. */
const listOf = (printed: readonly (typeof A)[] = []): List =>
  listWith([A, B], {
    asFiled: [A, B].map((r) =>
      offer(r, printed.includes(r) ? print({ id: PRINT + r.employeeId }) : {}),
    ),
  });
const worldOf = (printed: readonly (typeof A)[] = [], over: Partial<World> = {}): World =>
  world(listOf(printed), { details: (path) => DETAILS[idOf(path)] as Reply, ...over });
const focusInWindow = (p: Page): boolean => {
  for (let e: El | null = p.focused(); e; e = e.parent) if (e === windowOf(p)) return true;
  return false;
};
/** Select the button behind the window, if the page lets anybody. */
async function pressBehind(p: Page, name: string, label: string): Promise<void> {
  const [b] = buttons(docs(p, name), label);
  if (b && !isOff(b)) p.fire(b, "click");
  await p.draw();
}
/** Ben's window, untouched, and nothing of Amy in it. */
function isBens(p: Page): void {
  expect(windows(p)).toHaveLength(1);
  expect(titleOf(p)).toBe(T.T11(B.legalName));
  expect(seen(windowOf(p))).not.toContain(A.legalName);
  expect(detailList(windowOf(p))).toMatchObject({
    [T.T13.name]: B.legalName,
    [T.T13.ssn]: "••••0028",
    [T.T15[0] as string]: "$7,000.00",
  });
}
describe("another window is open when the list comes", () => {
  it("print: the focus and the window stay, and Ben's own details are confirmed", async () => {
    const list = gate();
    const w = worldOf();
    const p = await show(pages, w);
    await press(p, docs(p, A.legalName), T.T1);
    await answerAll(p);
    await pressIn(p, T.T47);
    w.slow.push({ list: listOf([A]), until: list.until });
    await start(p, windowOf(p), T.T55);
    expect(windows(p)).toEqual([]);
    await start(p, docs(p, B.legalName), T.T1);
    isBens(p);
    for (const q of [T.T20, T.T25]) expect(selected(p, q)).toEqual([]);
    expect(focusInWindow(p)).toBe(true);
    await pressBehind(p, A.legalName, T.T1);
    isBens(p);

    list.open();
    await p.settle();
    isBens(p);
    expect(focusInWindow(p)).toBe(true);
    // Amy's row has the new list, behind the window.
    expect(seen(cells(p, A.legalName).Delivery)).toContain(T.T8("15 Jan 2027"));
    for (const label of [T.T1, T.T3]) await pressBehind(p, A.legalName, label);
    isBens(p);

    await answerAll(p);
    await pressIn(p, T.T47);
    expect(titleOf(p)).toBe(T.T50(B.legalName));
    expect(posts(w).map((s) => [s.path, (s.body as { revision: number }).revision])).toEqual([
      [urls.prints(A), 3],
      [urls.prints(B), 8],
    ]);
  });

  it("mark: the focus and the window stay, and Ben's own print is recorded", async () => {
    const list = gate();
    const w = worldOf([A, B]);
    const p = await show(pages, w);
    await press(p, docs(p, A.legalName), T.T3);
    await typeDate(p, "2027-01-20");
    await tick(p, T.T65(A.legalName));
    w.slow.push({ list: listOf([B]), until: list.until });
    await start(p, windowOf(p), T.T68);
    expect(windows(p)).toEqual([]);
    await start(p, docs(p, B.legalName), T.T3);
    const isBensMark = () => {
      expect(windows(p)).toHaveLength(1);
      expect(titleOf(p)).toBe(T.T56(B.legalName));
      expect(seen(windowOf(p))).not.toContain(A.legalName);
      expect(focusInWindow(p)).toBe(true);
    };
    isBensMark();
    expect(field(windowOf(p), T.T58).value).toBe("");
    expect(field(windowOf(p), T.T65(B.legalName)).checked).toBe(false);
    await pressBehind(p, A.legalName, T.T3);
    list.open();
    await p.settle();
    isBensMark();
    await typeDate(p, "2027-01-21");
    await tick(p, T.T65(B.legalName));
    await pressIn(p, T.T68);
    expect(posts(w).map((s) => [s.path, (s.body as { printId: number }).printId])).toEqual([
      [urls.given(A), PRINT + A.employeeId],
      [urls.given(B), PRINT + B.employeeId],
    ]);
  });

  it("Amy's details come after her window was closed and Ben's opened: his stay", async () => {
    const amys = later();
    const w = worldOf([], {
      details: (path) =>
        idOf(path) === A.employeeId ? amys.answer : (DETAILS[B.employeeId] as Reply),
    });
    const p = await show(pages, w);
    await start(p, docs(p, A.legalName), T.T1);
    await start(p, windowOf(p), T.T46);
    expect(windows(p)).toEqual([]);
    await start(p, docs(p, B.legalName), T.T1);
    isBens(p);
    await answerNow(p);
    amys.give(DETAILS[A.employeeId] as Reply);
    await p.settle();
    isBens(p);
    expect(focusInWindow(p)).toBe(true);
    await pressIn(p, T.T47);
    expect(posts(w)).toEqual([
      expect.objectContaining({
        path: urls.prints(B),
        body: expect.objectContaining({ revision: 8 }),
      }),
    ]);
  });
});

describe("the second window is opened and cancelled before the list comes", () => {
  const CASES = [
    [
      "print",
      T.T1,
      [],
      T.T55,
      async (p: Page) => {
        await answerAll(p);
        await pressIn(p, T.T47);
      },
    ],
    [
      "mark",
      T.T3,
      [A, B],
      T.T68,
      async (p: Page) => {
        await typeDate(p, "2027-01-20");
        await tick(p, T.T65(A.legalName));
      },
    ],
  ] as const;
  it.each(CASES)("%s: the focus stays on Ben's button", async (_n, label, printed, end, fill) => {
    const list = gate();
    const w = worldOf(printed);
    const p = await show(pages, w);
    await press(p, docs(p, A.legalName), label);
    await fill(p);
    w.slow.push({ list: listOf([A, B]), until: list.until });
    await start(p, windowOf(p), end);
    expect(windows(p)).toEqual([]);
    await start(p, docs(p, B.legalName), label);
    await start(p, windowOf(p), T.T46);
    expect(windows(p)).toEqual([]);
    const isOnBens = () =>
      expect(hasFocus(p, buttons(docs(p, B.legalName), label)[0]), "the focus").toBe(true);
    isOnBens();
    list.open();
    await p.settle();
    expect(seen(cells(p, A.legalName).Delivery)).toContain(T.T8("15 Jan 2027"));
    isOnBens();
  });
});
/** The two answers, while another request has no answer yet. */
async function answerNow(p: Page): Promise<void> {
  for (const [q, a] of [
    [T.T20, T.T22],
    [T.T25, T.T26],
  ] as const) {
    void choose(p, q, a);
    await p.draw();
  }
}

describe("a window for another employee starts empty", () => {
  it("print", async () => {
    const p = await show(pages, worldOf());
    await press(p, docs(p, A.legalName), T.T1);
    await answerAll(p);
    await pressIn(p, T.T46);
    await press(p, docs(p, B.legalName), T.T1);
    isBens(p);
    for (const q of [T.T20, T.T25]) expect(selected(p, q)).toEqual([]);
  });
  it("mark", async () => {
    const p = await show(pages, worldOf([A, B]));
    await press(p, docs(p, A.legalName), T.T3);
    await typeDate(p, "2027-01-26");
    await pressIn(p, T.T68);
    expect(seen(windowOf(p))).toContain(T.T62);
    await pressIn(p, T.T46);
    await press(p, docs(p, B.legalName), T.T3);
    expect(field(windowOf(p), T.T58).value).toBe("");
    expect(seen(windowOf(p))).not.toMatch(/in the future|Check this box only/);
  });
});

it("two lists come in the wrong order: the newer one stays", async () => {
  const [first, second] = [gate(), gate()];
  const w = worldOf();
  const p = await show(pages, w);
  w.slow.push(
    { list: listOf([A]), until: first.until },
    { list: listOf([A, B]), until: second.until },
  );
  for (const r of [A, B]) {
    await start(p, docs(p, r.legalName), T.T1);
    await answerNow(p);
    await start(p, windowOf(p), T.T47);
    expect(titleOf(p)).toBe(T.T50(r.legalName));
    await start(p, windowOf(p), T.T55);
  }
  second.open();
  await p.draw();
  const both = () => {
    for (const r of [A, B]) {
      expect(seen(cells(p, r.legalName).Delivery)).toContain(T.T8("15 Jan 2027"));
      expect(buttons(docs(p, r.legalName), T.T3).length).toBeGreaterThan(0);
    }
  };
  both();
  first.open();
  await p.settle();
  both();
});
