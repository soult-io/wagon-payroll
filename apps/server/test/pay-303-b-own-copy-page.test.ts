/**
 * PAY-303, part B, next to the owner's own copies (PAY-317), page — what the row
 * says while the app still posts a corrected W-2 for the business name or address,
 * and while only support can correct the W-2 online. The page is really rendered
 * (pay-316-pr2-page.ts), its columns and what a phone shows under each name; the
 * strings are typed out in pay-303-b-copy.ts and pay-317-o-page-copy.ts.
 * Independent test author. The implementer may not edit this file. Synthetic data
 * only. "guard:" = holds without the change too.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { filingId } from "./pay-299b-harness.js";
import {
  CHANGED,
  COPY_D,
  DONT_PRINT,
  EIN_BANNER,
  MARK,
  NAME_NOTE,
  NAME_NOTES,
  NEEDED,
  PRINT,
  T190,
  T192,
  T194,
  T197,
} from "./pay-303-b-copy.js";
import { boot303b, gap } from "./pay-303-b-harness.js";
import { save } from "./pay-304e-harness.js";
import { addRuns, dailyRun, goTo, voidPay } from "./pay-316-harness.js";
import { PAPER_TAG, ROW } from "./pay-316-pr2-copy.js";
import { cells, FILING_PAGE, row, tags, today } from "./pay-316-pr2-fixtures.js";
import { all, byTag, openPages, type Page, type Pages } from "./pay-316-pr2-page.js";
import { AUGUST, type Env317, request } from "./pay-317-harness.js";
import { MARKED, own } from "./pay-317-o-harness.js";
import { T159, T160, T162, T163, T164, T165, T167 } from "./pay-317-o-page-copy.js";
import {
  buttons,
  copiesAgree,
  docs,
  inOrder,
  listWith,
  ownGiven,
  seen,
  show,
  showsOnly,
  times,
  world,
} from "./pay-317-page-driver.js";

let pages: Pages;
beforeAll(async () => {
  pages = await openPages();
});
afterAll(async () => pages.close());

type Over = Record<string, unknown>;
const ANN = "Ann Online";
const ONLINE = { consented: true, furnished: "online", furnishedOn: "2027-01-08" };
const LEFT = { ...ONLINE, consented: false };
const TO_POST = { employerCorrectionToPost: true };
const SUPPORT = { filedCorrection: "support" };
const MATCHES = { now: "matches", canRecordAgain: false };

/** Her row, with the owner's own copies on record. */
async function open(rowOver: Over, given: Over = {}, list: Over = {}): Promise<Page> {
  const her = row(ANN, { ...ONLINE, ...rowOver });
  const ownCopyGiven = [ownGiven(her, { ...MATCHES, ...given })];
  const p = await show(pages, world(listWith([her], { ownCopyGiven, ...list })));
  copiesAgree(p);
  return p;
}
/** The paragraphs of each note with this text. */
const notesWith = (p: Page, start: string): string[][] =>
  all(p.root, (e) => e.props.role === "note" && seen(e).includes(start)).map((e) =>
    byTag(e, "p").map(seen),
  );
const delivery = (p: Page) => tags(cells(p, ANN).Delivery).slice(1);
const checks = (p: Page) => tags(cells(p, ANN).Checks);

describe("PAY-303 B. the page: own copies, and the business name or address goes online", () => {
  beforeEach(() => today("2027-01-21"));
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ["electronic", ONLINE],
    ["she left, so her row is on paper", LEFT],
  ] as [string, Over][])(
    "%s: the text in the row, and the note above the list",
    async (_n, over) => {
      const p = await open({ ...over, ...TO_POST });
      inOrder(docs(p, ANN), [T159(ANN), T190(ANN), COPY_D, T167]);
      showsOnly(docs(p, ANN), [T159(ANN), T190(ANN), COPY_D, ROW.D, T167]);
      expect(notesWith(p, NAME_NOTE)).toEqual([NAME_NOTES]);
      expect(seen(p.root)).not.toContain(T192);
      expect(delivery(p)).toEqual([]);
      for (const label of [T194, NEEDED]) expect(seen(p.root)).not.toContain(label);
      for (const label of [MARK, PRINT]) expect(buttons(p.root, label)).toEqual([]);
    },
  );

  it.each([
    ["electronic", ONLINE],
    ["she left", LEFT],
  ] as [string, Over][])("guard: nothing to post, %s: neither text", async (_n, over) => {
    const p = await open(over);
    showsOnly(docs(p, ANN), [T159(ANN), COPY_D, ROW.D, T167]);
    for (const text of [T190(ANN), ...NAME_NOTES, T192]) expect(seen(p.root)).not.toContain(text);
  });

  it.each([
    ["the name or address", TO_POST],
    ["guard: another detail", { filedCorrection: "to_post" }],
  ] as [string, Over][])("%s: the text comes last of the messages", async (_n, over) => {
    const p = await open(over, { support: "w2_changed_after_filing", recordChanged: true });
    inOrder(docs(p, ANN), [T159(ANN), T163(ANN), T164(ANN), T190(ANN), COPY_D]);
    expect(times(docs(p, ANN), T190(ANN))).toBe(1);
  });
});

describe("PAY-303 B. the page: own copies, and only support can correct the W-2 online", () => {
  beforeEach(() => today("2027-01-21"));
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ["the W-2 here matches the filing", {}, [[PAPER_TAG, "warn"]]],
    ["it differs", { now: "differs" }, [[T160, "warn"]]],
  ] as [string, Over, [string, string][]][])(
    "%s: what is wrong, once, and one tag",
    async (_n, given, inChecks) => {
      const p = await open(SUPPORT, given);
      inOrder(docs(p, ANN), [T159(ANN), T197(ANN), COPY_D, T167]);
      showsOnly(docs(p, ANN), [T159(ANN), T197(ANN), COPY_D, ROW.D, T167]);
      expect(delivery(p)).toEqual([[T165, "warn"]]);
      expect(checks(p)).toEqual(inChecks);
      for (const text of [CHANGED, T192, NAME_NOTE]) expect(seen(p.root)).not.toContain(text);
      for (const label of [MARK, PRINT]) expect(buttons(p.root, label)).toEqual([]);
    },
  );

  it("the record of the filing changed too: that comes after it", async () => {
    const p = await open(SUPPORT, { recordChanged: true });
    showsOnly(docs(p, ANN), [T159(ANN), T197(ANN), T164(ANN), COPY_D, ROW.D, T167]);
    inOrder(docs(p, ANN), [T159(ANN), T197(ANN), T164(ANN), COPY_D]);
    expect(delivery(p)).toEqual([[T165, "warn"]]);
    expect(checks(p)).toEqual([[PAPER_TAG, "warn"]]);
  });

  it.each([
    ["the records differ", "w2_revisions_differ", T162],
    ["another W-2 after the filing", "w2_changed_after_filing", T163],
  ] as const)("the own copies have their own reason, %s: only that", async (_n, support, text) => {
    const p = await open(SUPPORT, { support });
    showsOnly(docs(p, ANN), [T159(ANN), text(ANN), COPY_D, ROW.D, T167]);
    expect(seen(p.root)).not.toContain(T197(ANN));
    expect(seen(p.root)).not.toContain(DONT_PRINT);
    expect(delivery(p)).toEqual([[T165, "warn"]]);
    expect(checks(p)).toEqual([[PAPER_TAG, "warn"]]);
  });

  it("the EIN as filed isn't recorded: its banner counts the colleague, and not her", async () => {
    const her = row(ANN, { ...ONLINE, ...SUPPORT });
    const bea = row("Bea Online", { ...ONLINE, corrected: true, correctionToFurnish: true });
    const list = (w2s: (typeof her)[]) =>
      listWith(w2s, { ownCopyGiven: [ownGiven(her, MATCHES)], einNotRecorded: true });
    const alone = await show(pages, world(list([her])));
    expect(seen(alone.root)).not.toContain(EIN_BANNER);
    const both = await show(pages, world(list([her, bea])));
    expect(seen(both.root)).toContain(EIN_BANNER);
  });
});

describe("PAY-303 B. the page with the real server: own copies, and the business name was called wrong", () => {
  let env: Env317;
  beforeAll(async () => {
    env = await boot303b();
  }, 180_000);
  afterAll(async () => env.close());

  it("before the daily run: both texts; after it, neither", async () => {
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
    const { p: her } = await gap(env, { change: () => save(env, "N", { name: "wrong" }) });
    await goTo(env, 14);
    await addRuns(env, her, [AUGUST]);
    await own(env, her, "2027-01-14", MARKED);
    await voidPay(env, her, AUGUST);
    const before = await live();
    expect(times(docs(before, her.name), T190(her.name))).toBe(1);
    expect(notesWith(before, NAME_NOTE)).toEqual([NAME_NOTES]);
    await dailyRun(env, 15);
    const after = await live();
    for (const text of [T190(her.name), NAME_NOTE]) expect(seen(after.root)).not.toContain(text);
  });
});
