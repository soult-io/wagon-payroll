/**
 * PAY-303, part B — what the owner sees about a W-2 online that differs from
 * the filed one: that the app posts the corrected one, that paper is needed, or
 * that support has to look at it. The page is really rendered
 * (pay-316-pr2-page.ts), its columns and what a phone shows under each name; the
 * strings are typed out in pay-303-b-copy.ts. Independent test author. The
 * implementer may not edit this file. Synthetic data only. "guard:" = holds
 * without the change too.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { filingId } from "./pay-299b-harness.js";
import {
  BANNER,
  CHANGED,
  COPY_D,
  DONT_PRINT,
  GIVE_PAPER,
  MARK,
  NAME_NOTE,
  NEEDED,
  NOTE,
  PRINT,
  T192,
  T193,
  T194,
  T195,
  T196,
  T197,
  T211,
  T219,
  T221,
} from "./pay-303-b-copy.js";
import { boot303b, gap, notice } from "./pay-303-b-harness.js";
import { dailyRun, goTo } from "./pay-316-harness.js";
import { cells, FILING_PAGE, type Row, row, tags, today } from "./pay-316-pr2-fixtures.js";
import {
  all,
  byTag,
  byTestId,
  type El,
  openPages,
  type Page,
  type Pages,
} from "./pay-316-pr2-page.js";
import { type Env317, request, reset317 } from "./pay-317-harness.js";
import {
  button,
  buttons,
  copiesAgree,
  described,
  docs,
  inOrder,
  listWith,
  seen,
  show,
  times,
  world,
} from "./pay-317-page-driver.js";

let pages: Pages;
beforeAll(async () => {
  pages = await openPages();
});
afterAll(async () => pages.close());

const ANN = "Ann Online";
const BEA = "Bea Online";
const ONLINE = {
  consented: true,
  corrected: true,
  correctionToFurnish: true,
  furnished: "online",
  furnishedOn: "2027-01-08",
};
/** Somebody whose W-2 online differs from the filed one, with the state the server gives. */
const wrong = (name: string, filedCorrection?: string, over: Record<string, unknown> = {}): Row =>
  row(name, { ...ONLINE, ...(filedCorrection ? { filedCorrection } : {}), ...over });
const LEFT = { consented: false };
const open = (rows: readonly Row[], over: Record<string, unknown> = {}): Promise<Page> =>
  show(pages, world(listWith(rows, over)));

const labels = (p: Page, name: string): string[] =>
  tags(cells(p, name).Delivery).map(([label]) => label);
/** The notes of the page with this text, each with its paragraphs. */
const notesWith = (p: Page, start: string): { el: El; texts: string[] }[] =>
  all(p.root, (e) => e.props.role === "note" && seen(e).includes(start)).map((el) => ({
    el,
    texts: byTag(el, "p").map(seen),
  }));
const has = (p: Page, name: string, label: string): boolean =>
  buttons(docs(p, name), label).length > 0;

describe("PAY-303 B. the page", () => {
  beforeEach(() => today("2027-01-15"));
  afterEach(() => {
    vi.useRealTimers();
  });

  it("we will post it: the note above the list, a tag in the row, and no mark on paper", async () => {
    const p = await open([wrong(ANN, "to_post")]);
    const [found, ...more] = notesWith(p, T192);
    expect([found?.texts, more]).toEqual([NOTE, []]);
    expect(found?.el.props["aria-live"]).toBe("off");
    expect(String(found?.el.props.class)).toMatch(/\bdark-text\b/);
    expect(labels(p, ANN)).toEqual(["electronic", T194]);
    expect(seen(cells(p, ANN).Delivery)).toContain("Online since 8 Jan 2027");
    expect([has(p, ANN, COPY_D), has(p, ANN, PRINT), has(p, ANN, MARK)]).toEqual([
      true,
      true,
      false,
    ]);
    expect(seen(p.root)).not.toContain("corrected paper W-2");
    copiesAgree(p);
  });

  it("two of them: one note, and a tag for each", async () => {
    const p = await open([wrong(ANN, "to_post"), wrong(BEA, "to_post")]);
    expect(notesWith(p, T192)).toHaveLength(1);
    expect([labels(p, ANN), labels(p, BEA)]).toEqual([
      ["electronic", T194],
      ["electronic", T194],
    ]);
  });

  it("next to somebody whose business name was wrong: two notes, each with its own reason", async () => {
    const p = await open([
      wrong(ANN, "to_post"),
      wrong(BEA, undefined, { employerCorrectionOwed: true }),
    ]);
    expect(notesWith(p, T192).map((n) => n.texts)).toEqual([NOTE]);
    expect(notesWith(p, NAME_NOTE)).toHaveLength(1);
    expect(seen(notesWith(p, NAME_NOTE)[0]?.el)).not.toContain(T211);
    expect(labels(p, BEA)).toEqual(["electronic"]);
  });

  it("guard: only the business name was wrong: its own note alone", async () => {
    const p = await open([wrong(BEA, undefined, { employerCorrectionOwed: true })]);
    expect(notesWith(p, NAME_NOTE)).toHaveLength(1);
    for (const text of [T192, T193, T211]) expect(seen(p.root)).not.toContain(text);
  });

  it("they left and have no paper yet: what to do on paper, and that we post it", async () => {
    const p = await open([wrong(ANN, "to_post", LEFT)]);
    expect(notesWith(p, T192)).toHaveLength(1);
    expect(labels(p, ANN)).toEqual(["paper", NEEDED]);
    expect(times(docs(p, ANN), T195(ANN))).toBe(1);
    for (const label of [PRINT, MARK]) {
      expect(described(p, button(docs(p, ANN), label)), label).toContain(T195(ANN));
    }
    expect(seen(p.root)).toContain(BANNER(1));
    expect(seen(p.root)).not.toContain(T196);
    copiesAgree(p);
  });

  it("they left and the paper was given: the tag alone", async () => {
    const p = await open([wrong(ANN, "to_post", { ...LEFT, correctionToFurnish: false })]);
    expect(labels(p, ANN)).toEqual(["paper", T194]);
    expect(seen(docs(p, ANN))).not.toContain(T195(ANN));
    expect(has(p, ANN, MARK)).toBe(false);
    expect(notesWith(p, T192)).toHaveLength(1);
  });

  it("paper settles it: the tag, the mark, the banner, and why somebody electronic is counted", async () => {
    const p = await open([wrong(ANN, "on_paper")]);
    expect(labels(p, ANN)).toEqual(["electronic", NEEDED]);
    expect([has(p, ANN, PRINT), has(p, ANN, MARK)]).toEqual([true, true]);
    inOrder(p.root, [BANNER(1), T196]);
    expect(seen(p.root)).not.toContain(T192);
    copiesAgree(p);
  });

  it("paper for one electronic and one on paper: both are counted", async () => {
    const p = await open([wrong(ANN, "on_paper"), wrong(BEA, undefined, LEFT)]);
    inOrder(p.root, [BANNER(2), T196]);
  });

  it("guard: paper for somebody who withdrew: no sentence about a failed email", async () => {
    const p = await open([wrong(ANN, "on_paper", LEFT)]);
    expect(labels(p, ANN)).toEqual(["paper", NEEDED]);
    expect(seen(p.root)).toContain(BANNER(1));
    expect(seen(p.root)).not.toContain(T196);
    expect(has(p, ANN, MARK)).toBe(true);
  });

  it("support: the tag and the text, Copy D, and no print or mark", async () => {
    const p = await open([wrong(ANN, "support")]);
    expect(labels(p, ANN)).toEqual(["electronic", CHANGED]);
    expect(times(docs(p, ANN), T197(ANN))).toBe(1);
    expect(seen(docs(p, ANN)).replace(T197(ANN), "")).not.toContain(DONT_PRINT);
    expect([has(p, ANN, COPY_D), has(p, ANN, PRINT), has(p, ANN, MARK)]).toEqual([
      true,
      false,
      false,
    ]);
    expect(described(p, button(docs(p, ANN), COPY_D))).toContain(T197(ANN));
    for (const text of [T192, BANNER(1)]) expect(seen(p.root)).not.toContain(text);
    copiesAgree(p);
  });

  it("guard: support for the business name keeps its own text", async () => {
    const over = { employerCorrectionOwed: true, employerCorrectionBlocked: true };
    const p = await open([wrong(ANN, undefined, over)]);
    expect(labels(p, ANN)).toEqual(["electronic", CHANGED]);
    expect(times(docs(p, ANN), DONT_PRINT)).toBe(1);
    expect(seen(docs(p, ANN))).not.toContain(T197(ANN));
  });

  it("guard: posted: no tag, no note", async () => {
    const p = await open([
      wrong(ANN, undefined, { correctionToFurnish: false, furnishedOn: "2027-01-15" }),
    ]);
    expect(labels(p, ANN)).toEqual(["electronic"]);
    for (const text of [T192, T194, T196]) expect(seen(p.root)).not.toContain(text);
  });
});

describe("PAY-303 B. the message about failed emails", () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  const failed = (r: Row, failedOn: string, canPrint = true) => ({
    employeeId: r.employeeId,
    legalName: r.legalName,
    failedOn,
    canPrint,
  });
  const message = (p: Page): string[] => {
    const el = byTestId(p.root, "w2-undelivered-notices");
    return el ? byTag(el, "p").map(seen) : [];
  };

  /** 30 days after January 1 is January 31; after January 13, February 12. */
  const DAYS: [string, string, string, string][] = [
    ["before the due date", "2027-01-15", "2027-01-13", "February 1, 2027"],
    ["the 30th day is before the due date", "2027-01-15", "2027-01-01", "January 31, 2027"],
    ["the due date", "2027-02-01", "2027-01-13", "today"],
    ["the 30th day, before the due date", "2027-01-31", "2027-01-01", "today"],
    ["after the due date", "2027-02-05", "2027-01-13", "in time"],
    ["the last day before the 30th", "2027-02-11", "2027-01-13", "in time"],
    ["the 30th day, after the due date", "2027-02-12", "2027-01-13", "today"],
    ["after the 30th day", "2027-02-13", "2027-01-13", "over"],
    ["the due date, after the 30th day", "2027-02-01", "2027-01-01", "over"],
  ];
  it.each(DAYS)("we still post it, %s (%s)", async (_n, day, failedOn, when) => {
    today(day);
    const her = wrong(ANN, "to_post");
    const p = await open([her], { undeliveredNotices: [failed(her, failedOn)] });
    const on = `January ${Number(failedOn.slice(-2))}, 2027`;
    expect(message(p)).toEqual([T219(ANN, on, when)]);
  });

  it("two of them: a paragraph for each; a colleague is counted alone in the present one", async () => {
    today("2027-01-15");
    const her = wrong(ANN, "to_post");
    const bea = wrong(BEA, "to_post");
    const cal = row("Cal Right", { ...ONLINE, corrected: false, correctionToFurnish: false });
    const p = await open([her, bea, cal], {
      undeliveredNotices: [her, bea, cal].map((r) => failed(r, "2027-01-13")),
    });
    const on = "January 13, 2027";
    expect(new Set(message(p))).toEqual(
      new Set([
        GIVE_PAPER("Cal Right", on),
        T219(ANN, on, "February 1, 2027"),
        T219(BEA, on, "February 1, 2027"),
      ]),
    );
    expect(message(p)).toHaveLength(3);
  });

  it("guard: they left and have no paper yet, or paper settles it: the present paragraph", async () => {
    today("2027-01-15");
    for (const her of [wrong(ANN, "to_post", LEFT), wrong(ANN, "on_paper")]) {
      const p = await open([her], { undeliveredNotices: [failed(her, "2027-01-13")] });
      expect(message(p)).toEqual([GIVE_PAPER(ANN, "January 13, 2027")]);
    }
  });

  /** 30 days after January 13 is February 12. */
  const SUPPORT = (
    [
      ["before the 30th day", "2027-01-15", false],
      ["the 30th day", "2027-02-12", false],
      ["after the 30th day", "2027-02-13", true],
    ] as const
  ).flatMap(([when, day, isOver]) =>
    [true, false].map((canPrint) => [when, canPrint, day, isOver] as const),
  );
  it.each(SUPPORT)(
    "support, %s, canPrint %s: to contact support, and not to give paper",
    async (_n, canPrint, day, isOver) => {
      today(day);
      const her = wrong(ANN, "support");
      const p = await open([her], { undeliveredNotices: [failed(her, "2027-01-13", canPrint)] });
      expect(message(p)).toEqual([T221(ANN, "January 13, 2027", isOver)]);
    },
  );

  it.each([true, false])(
    "support for two, canPrint %s: a paragraph for each; a colleague is counted alone in the present one",
    async (canPrint) => {
      today("2027-01-15");
      const [her, bea] = [wrong(ANN, "support"), wrong(BEA, "support")];
      const cal = row("Cal Right", { ...ONLINE, corrected: false, correctionToFurnish: false });
      const on = "2027-01-13";
      const p = await open([her, bea, cal], {
        undeliveredNotices: [failed(her, on, canPrint), failed(bea, on, canPrint), failed(cal, on)],
      });
      const shown = "January 13, 2027";
      expect([...message(p)].sort()).toEqual(
        [GIVE_PAPER("Cal Right", shown), T221(ANN, shown, false), T221(BEA, shown, false)].sort(),
      );
    },
  );

  it("guard: nobody needs support: the present paragraph alone", async () => {
    today("2027-01-15");
    const cal = row("Cal Right", { ...ONLINE, corrected: false, correctionToFurnish: false });
    const p = await open([cal], { undeliveredNotices: [failed(cal, "2027-01-13")] });
    expect(message(p)).toEqual([GIVE_PAPER("Cal Right", "January 13, 2027")]);
  });
});

describe("PAY-303 B. the page with the real server", () => {
  let env: Env317;
  beforeAll(async () => {
    env = await boot303b();
  }, 180_000);
  afterAll(async () => env.close());
  beforeEach(async () => reset317(env));
  const live = async (): Promise<Page> =>
    pages.show(FILING_PAGE, {
      params: { id: String(await filingId(env)) },
      fetch: async (path, { method, body }) => {
        const res = await request(env, method as "GET", path, {
          ...(body === undefined ? {} : { body: JSON.parse(body) }),
        });
        return { status: res.statusCode, body: res.json() as unknown };
      },
    });

  it("before the daily run: the note and the tag; after it, neither", async () => {
    const { p: her } = await gap(env);
    const before = await live();
    expect(notesWith(before, T192).map((n) => n.texts)).toEqual([NOTE]);
    expect(labels(before, her.name)).toContain(T194);
    await dailyRun(env, 13);
    const after = await live();
    expect(notesWith(after, T192)).toEqual([]);
    expect(labels(after, her.name)).toEqual(["electronic"]);
  });

  it("the email failed: marked as given on the page, and the tag and the button are gone", async () => {
    const { p: her } = await gap(env);
    await notice(env, her, "failed");
    await goTo(env, 14);
    const p = await live();
    expect(labels(p, her.name)).toContain(NEEDED);
    await p.press(button(docs(p, her.name), MARK));
    await p.confirms.at(-1)?.accept?.();
    await p.settle();
    expect(labels(p, her.name)).toEqual(["electronic"]);
    expect(has(p, her.name, MARK)).toBe(false);
  });
});
