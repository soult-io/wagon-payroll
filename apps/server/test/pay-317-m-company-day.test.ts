/**
 * PAY-317, ruling P8 — every "today" of the W-2/W-3 page is the day at the
 * company, Europe/Madrid, whatever the time zone of the browser: the dates that
 * can be recorded, the phases before, on and after the due date, and the filing
 * date that "Mark as filed" starts with. Independent test author; amounts, days
 * and sources in pay-317-harness.ts, strings in pay-317-page-copy.ts. The
 * implementer may not edit this file. Synthetic data only.
 *
 * The page runs in this process, so the browser's time zone is process.env.TZ;
 * Node reads it again when it is set, and `zone` checks that. In January Madrid
 * is one hour ahead of UTC, New York five behind and Tokyo nine ahead.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { filingId, setClock } from "./pay-299b-harness.js";
import { noteText, who } from "./pay-316-pr2-copy.js";
import { FILING_PAGE, filingServer, noteOf, row } from "./pay-316-pr2-fixtures.js";
import { byTestId, openPages, type Page, type Pages, text } from "./pay-316-pr2-page.js";
import {
  boot317,
  type Env317,
  events,
  filedThen,
  GIVEN,
  offered,
  pat,
  request,
  reset317,
} from "./pay-317-harness.js";
import * as T from "./pay-317-page-copy.js";
import {
  answerAll,
  apart,
  differs,
  docs,
  inOrder,
  listWith,
  offer,
  press,
  pressIn,
  seen,
  show,
  tick,
  times,
  typeDate,
  unsent,
  windowOf,
  windows,
  world,
} from "./pay-317-page-driver.js";

const HERE = Intl.DateTimeFormat().resolvedOptions().timeZone;
/** The browser's time zone from now on; `minutes`: its offset in January, as getTimezoneOffset says it. */
function zone(name: string, minutes: number): void {
  process.env.TZ = name;
  expect(new Date("2027-01-15T12:00:00Z").getTimezoneOffset(), name).toBe(minutes);
}
const ZONES = [
  ["America/New_York", 300],
  ["Asia/Tokyo", -540],
  ["Europe/Madrid", -60],
] as const;

let env: Env317;
let pages: Pages;
beforeAll(async () => {
  pages = await openPages();
  env = await boot317();
}, 180_000);
afterAll(async () => {
  await pages.close();
  await env.close();
});
beforeEach(async () => reset317(env));
afterEach(() => {
  process.env.TZ = HERE;
});

/** The page with the real server behind it. */
const open = async (): Promise<Page> =>
  pages.show(FILING_PAGE, {
    params: { id: String(await filingId(env)) },
    fetch: async (path, { method, body }) => {
      const res = await request(env, method as "GET", path, {
        ...(body === undefined ? {} : { body: JSON.parse(body) }),
      });
      return { status: res.statusCode, body: res.json() as unknown };
    },
  });

/** The clock, and the company's day then: the day before, the day, the next one. */
const AROUND_MIDNIGHT: [string, string, string, string][] = [
  ["2027-01-15T15:30:00Z", "2027-01-14", "2027-01-15", "2027-01-16"],
  ["2027-01-15T23:30:00Z", "2027-01-15", "2027-01-16", "2027-01-17"],
  ["2027-01-16T00:30:00Z", "2027-01-15", "2027-01-16", "2027-01-17"],
  ["2027-01-16T04:30:00Z", "2027-01-15", "2027-01-16", "2027-01-17"],
];
/** The clock on both sides of midnight in Madrid, before and after the due date. */
const PHASES = [
  ["2027-01-31T22:30:00Z", "before", T.WHEN.by(T.DUE)],
  ["2027-01-31T23:30:00Z", "on", T.WHEN.today],
  ["2027-02-01T22:30:00Z", "on", T.WHEN.today],
  ["2027-02-01T23:30:00Z", "late", T.WHEN.late],
] as const;

/** The W-3 of one W-2 with box 1 5,123.47; without it the filing can't be recorded. */
const W3 = {
  form: "w2_w3",
  year: 2026,
  employeeCount: 1,
  box1Wages: "5123.47",
  box2FederalWithheld: "611.29",
  box3SsWages: "5123.47",
  box4SsTax: "317.66",
  box5MedicareWages: "5123.47",
  box6MedicareTax: "74.29",
};

describe.each(ZONES)("M. the browser is in %s", (name, minutes) => {
  it.each(AROUND_MIDNIGHT)(
    "print and mark at %s: %s is before the print, %s is recorded, %s is in the future",
    async (at, before, day, after) => {
      const e = await pat(env);
      await filedThen(env, e);
      await setClock(env, at);
      zone(name, minutes);
      const p = await open();
      await press(p, docs(p, e.name), T.T1);
      await answerAll(p);
      await pressIn(p, T.T47);
      await pressIn(p, T.T55);
      expect((await offered(env, e))?.print).toMatchObject({ on: day, earliest: day });

      await press(p, docs(p, e.name), T.T3);
      await tick(p, T.T65(e.name));
      for (const [wrong, error] of [
        [after, T.T62],
        [before, T.T63(`January ${Number(day.slice(-2))}, 2027`)],
      ] as const) {
        await typeDate(p, wrong);
        await pressIn(p, T.T68);
        expect(windows(p), wrong).toHaveLength(1);
        expect(seen(windowOf(p)), wrong).toContain(error);
      }
      await typeDate(p, day);
      await pressIn(p, T.T68);
      expect(windows(p), day).toEqual([]);
      const given = await events(env, GIVEN, e);
      expect(given.map((x) => x.after.handedOn)).toEqual([day]);
    },
  );

  it.each(PHASES)("the texts about the due date at %s: %s", async (at, phase, when) => {
    await setClock(env, at);
    zone(name, minutes);
    const [ANN, PAT, LEE, KIM, SAM] = [
      "Ann Online",
      "Pat Paper",
      "Lee Park",
      "Kim Given",
      "Sam Ortiz",
    ] as [string, string, string, string, string];
    const different = { filedMismatch: "differs" };
    const ann = row(ANN, { ...different, consented: true });
    const paper = row(PAT, different);
    const lee = row(LEE, {
      ...different,
      consented: true,
      furnished: "online",
      furnishedOn: "2027-01-08",
    });
    const kim = row(KIM, { ...different, furnished: "paper", furnishedOn: "2027-01-08" });
    const sam = row(SAM);
    const list = listWith([ann, paper, lee, kim], {
      asFiled: [offer(ann), offer(paper), offer(sam, { now: "no_w2_now" })],
      notSent: [unsent(ann)],
      givenDiffers: [differs(lee, null, { bounced: true }), differs(kim, "different_before")],
      undeliveredNotices: [
        { employeeId: lee.employeeId, legalName: LEE, failedOn: "2027-01-13", canPrint: false },
      ],
    });
    const p = await show(pages, world(list));
    expect(text(noteOf(p))).toBe(noteText({ people: who("differs", ANN) }, phase));
    expect(seen(apart(p))).toContain(T.T104(phase));
    expect(seen(docs(p, KIM))).toContain(T.T108(KIM, phase));
    expect(seen(docs(p, LEE))).toContain(T.T112(LEE, when));
    expect(
      times(
        byTestId(p.root, "w2-undelivered-notices"),
        T.T115([`${LEE} (email failed January 13, 2027)`], when),
      ),
    ).toBe(1);

    await press(p, docs(p, PAT), T.T1);
    await answerAll(p);
    await pressIn(p, T.T47);
    inOrder(windowOf(p), T.T52(PAT, phase));
  });

  it.each(AROUND_MIDNIGHT.map(([at, , day]) => [at, day] as const))(
    '"Mark as filed" at %s: the filing date is %s',
    async (at, day) => {
      await setClock(env, at);
      zone(name, minutes);
      const recorded: unknown[] = [];
      const answer = filingServer({ list: listWith([row("Pat Paper")]), filed: false });
      const p = await pages.show(FILING_PAGE, {
        params: { id: "7" },
        fetch: async (path, init) => {
          if (init.method === "POST") {
            recorded.push(JSON.parse(init.body ?? "null"));
            return { status: 409, body: { error: "synthetic" } };
          }
          const { status, body } = await answer(path, init);
          const { filing } = body as { filing?: object };
          return {
            status,
            body: filing ? { ...(body as object), filing: { ...filing, worksheet: W3 } } : body,
          };
        },
      });
      await press(p, p.root, "Mark as filed");
      await press(p, p.root, "Record filing");
      expect(recorded).toEqual([expect.objectContaining({ filedOn: day })]);
    },
  );

  /** The email failed on January 13; 30 days later is February 12, a day that ends at 23:00 UTC. */
  it.each([
    ["2027-02-12T22:30:00Z", "the last of the 30 days", T.WHEN.late],
    ["2027-02-12T23:30:00Z", "the day after them", T.WHEN.over],
  ])("our email failed, at %s, %s", async (at, _n, when) => {
    await setClock(env, at);
    zone(name, minutes);
    const LEE = "Lee Park";
    const lee = row(LEE, {
      filedMismatch: "differs",
      consented: true,
      furnished: "online",
      furnishedOn: "2027-01-08",
    });
    const list = listWith([lee], {
      givenDiffers: [differs(lee, null, { bounced: true })],
      undeliveredNotices: [
        { employeeId: lee.employeeId, legalName: LEE, failedOn: "2027-01-13", canPrint: false },
      ],
    });
    const p = await show(pages, world(list));
    expect(seen(docs(p, LEE))).toContain(T.T112(LEE, when));
    expect(seen(byTestId(p.root, "w2-undelivered-notices"))).toBe(
      T.T115([`${LEE} (email failed January 13, 2027)`], when),
    );
  });
});
