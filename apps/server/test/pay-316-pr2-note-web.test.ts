/**
 * PAY-316 PR 2 — the note on the W-2/W-3 page: who was not sent their W-2, why,
 * and what to do (contract A, B1 and B5; copy 1.1 to 1.3, 5.1 to 5.4 and 6).
 * payroll-calc-auditor, fail-first on cd998872. The page is really rendered
 * (pay-316-pr2-page.ts); the strings are typed out in pay-316-pr2-copy.ts. The
 * implementer may not edit this file. Synthetic data only. "guard:" = green
 * before the change too.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  DANA,
  heading,
  LEE,
  LOAD_ERROR,
  lost,
  note,
  noteText,
  PENDING,
  PHASES,
  SAM,
  saysWrongly,
  type Situation,
  SITUATIONS,
  who,
} from "./pay-316-pr2-copy.js";
import { DAY, listOf, noteOf, row, showFiling, today } from "./pay-316-pr2-fixtures.js";
import {
  all,
  byId,
  byTag,
  byTestId,
  type El,
  openPages,
  type Page,
  type Pages,
  text,
} from "./pay-316-pr2-page.js";

import { T86_BOLD } from "./pay-317-page-copy.js";

let pages: Pages;
beforeAll(async () => {
  pages = await openPages();
});
afterAll(async () => pages.close());
afterEach(() => {
  vi.useRealTimers();
});

const show = (s: Situation): Promise<Page> => showFiling(pages, { list: listOf(s) });

describe.each(PHASES)("the whole note, word for word, phase %s", (phase) => {
  it.each(SITUATIONS)("%s", async (_n, s) => {
    today(DAY[phase]);
    const shown = text(noteOf(await show(s)));
    expect(shown).toBe(noteText(s, phase));
    expect(saysWrongly(shown)).toEqual([]);
  });
});

it.each([
  ["2027-01-13", "before"],
  ["2027-01-31", "before"],
  ["2027-02-01", "on"],
  ["2027-02-02", "late"],
  ["2027-03-04", "late"], // 31 days late
  ["2027-10-16", "late"], // the online W-2s are gone; the note stays
] as const)("the phase on %s: %s", async (day, phase) => {
  today(day);
  const s: Situation = { people: who("differs", DANA) };
  expect(text(noteOf(await show(s)))).toBe(noteText(s, phase));
});

describe("where it is, and how it is built", () => {
  const TWO: Situation = { people: [...who("differs", DANA), ...who("not_in_filing", LEE)] };
  async function parts(s: Situation): Promise<{ page: Page; el: El }> {
    today(DAY.before);
    const page = await show(s);
    const el = noteOf(page);
    if (el === undefined) throw new Error("the page has no note");
    return { page, el };
  }

  it("after the message that it is filed, before the W-3 card and the list; once", async () => {
    const { page } = await parts(TWO);
    const shown = text(page.root);
    const at = ["The worksheet is frozen.", heading(TWO, "before"), "W-3 totals", "Employee W-2s"];
    const found = at.map((s) => shown.indexOf(s));
    expect(found).not.toContain(-1);
    expect(found).toEqual([...found].sort((a, b) => a - b));
    expect(shown.split(heading(TWO, "before"))).toHaveLength(2);
  });

  it("a warning that can't be closed and isn't announced, with the heading as its name", async () => {
    const { el } = await parts(TWO);
    expect(el.props).toMatchObject({
      severity: "warn",
      closable: false,
      role: "note",
      "aria-live": "off",
      "aria-labelledby": "w2-not-sent",
    });
    expect(String(el.props.class)).toContain("dark-text");
    const [h3, ...more] = byTag(el, "h3");
    expect(more).toEqual([]);
    expect(h3?.props.id).toBe("w2-not-sent");
    expect(String(h3?.props.tabindex)).toBe("-1");
    expect(text(h3)).toBe(heading(TWO, "before"));
  });

  it("two reasons: names and the last part as h4, one numbered list per reason, then bullets", async () => {
    const { el } = await parts(TWO);
    const want = note(TWO, "before");
    expect(byTag(el, "h4").map(text)).toEqual([LEE, DANA, PENDING.W_H]);
    const lists = (tag: string) => byTag(el, tag).map((l) => byTag(l, "li").map(text));
    expect(lists("ol")).toEqual(want.blocks.map((b) => b.steps));
    expect(lists("ul")).toEqual([want.wList]);
  });

  it("one reason: no heading for the block", async () => {
    const { el } = await parts({ people: who("differs", DANA, LEE) });
    expect(byTag(el, "h4").map(text)).toEqual([PENDING.W_H]);
  });

  it("all names and the question at the end are bold", async () => {
    const { el } = await parts(TWO);
    const bold = byTag(el, "strong").map(text);
    expect(bold).toEqual(expect.arrayContaining([`${DANA} and ${LEE}`, T86_BOLD]));
  });

  it("loading the page moves no focus and announces nothing", async () => {
    const { page, el } = await parts(TWO);
    expect(page.focused()).toBeNull();
    expect(page.toasts).toEqual([]);
    expect(all(el, (e) => /status|alert/.test(String(e.props.role)))).toEqual([]);
  });

  it("a name with markup is shown as typed", async () => {
    const name = "Zoë <b>O'Neil</b> & Co";
    const s: Situation = { people: [...who("differs", DANA), ...who("not_in_filing", name)] };
    const { el } = await parts(s);
    expect(text(el)).toBe(noteText(s, "before"));
    expect(byTag(el, "b")).toEqual([]);
  });

  it("the only employee of the filing has no W-2 now: the note, and the list's own empty text", async () => {
    const s: Situation = { people: lost("differs", SAM) };
    const { page } = await parts(s);
    expect(text(noteOf(page))).toBe(noteText(s, "before"));
    expect(text(page.root)).toContain("No W-2 employees were paid in 2026.");
  });
});

describe("no note", () => {
  const none = (p: Page) => {
    expect(noteOf(p)).toBeUndefined();
    expect(byId(p.root, "w2-not-sent")).toBeUndefined();
    expect(text(p.root)).not.toMatch(/Not sent|See what to do|We have no record that/);
  };
  const nobody = { w2s: [row(DANA, { consented: true })], notSent: [], recomputeSafe: false };

  it("guard: nobody is named; no message that all were sent either", async () => {
    today(DAY.before);
    const p = await showFiling(pages, { list: nobody });
    none(p);
    expect(text(p.root)).not.toMatch(/\ball (?:W-2s )?(?:were )?sent\b/i);
  });
  it("guard: an answer without the new fields (an older server)", async () => {
    today(DAY.before);
    none(await showFiling(pages, { list: { w2s: nobody.w2s } }));
  });
  it("guard: the year is not filed", async () => {
    today(DAY.before);
    none(await showFiling(pages, { list: nobody, filed: false }));
  });
  it("guard: 2025, filed", async () => {
    today("2026-01-25");
    none(await showFiling(pages, { list: nobody, year: 2025 }));
  });

  it("the list of a filed year fails to load: no note, and the error says what can't be shown", async () => {
    today(DAY.before);
    const p = await showFiling(pages, { list: null });
    none(p);
    expect(text(byTestId(p.root, "w2-load-error"))).toBe(LOAD_ERROR);
  });
  it.each([
    ["2026, not filed", 2026, false],
    ["2025, filed", 2025, true],
    ["2025, not filed", 2025, false],
  ])("guard: %s: the error is as before", async (_n, year, filed) => {
    today(`${year + 1}-01-25`);
    const p = await showFiling(pages, { list: null, year, filed });
    none(p);
    expect(text(byTestId(p.root, "w2-load-error"))).toBe(
      `We couldn't load the ${year} W-2 list. Reload the page to try again. Until it loads, this page can't show whether any W-2 is on hold.`,
    );
  });
});
