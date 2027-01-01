/**
 * PAY-317, rulings P8 and P5 — the company's day follows the time zone the
 * server is set to (APP_TZ), which GET /api/admin/tax-filings/:id gives as
 * `timeZone`; it moves on while the page stays open; a former employee whom
 * only support can help reads that in "Paper copy"; and two employees with the
 * same legal name in one email about W-2s that were not sent.
 * Independent test author; amounts, days and sources in pay-317-harness.ts,
 * strings in pay-317-page-copy.ts. The implementer may not edit this file.
 * Synthetic data only. "guard:" = also so before this change.
 *
 * The days, by hand. In January and February New York is five hours behind UTC,
 * Madrid one ahead and Tokyo nine ahead, so a day starts at 05:00 UTC in New
 * York, and at 23:00 and 15:00 UTC of the day before in Madrid and Tokyo.
 * The W-2 for 2026 is due February 1, 2027.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { registerAppTz } from "../src/payroll/run-dates.js";
import { recompute } from "./pay-236-harness.js";
import { filingId, setClock } from "./pay-299b-harness.js";
import {
  addRuns,
  electronic,
  fileIt,
  give,
  goTo,
  JUNE,
  MARCH,
  type Person,
  voidPay,
} from "./pay-316-harness.js";
import { emailParts, noteText, subject, who } from "./pay-316-pr2-copy.js";
import {
  FILING_PAGE,
  filingServer,
  type List,
  noteOf,
  type Row,
  row,
} from "./pay-316-pr2-fixtures.js";
import { bodyOfMail, EVENT, mailsOfA, markerOf, send } from "./pay-316-pr2-harness.js";
import {
  all,
  byTestId,
  type El,
  openPages,
  type Page,
  type Pages,
  text,
} from "./pay-316-pr2-page.js";
import {
  ann,
  boot317,
  type Env317,
  events,
  filedThen,
  GIVEN,
  leaves,
  markGiven,
  nothing,
  offered,
  pat,
  request,
  reset317,
} from "./pay-317-harness.js";
import { insertGiven } from "./pay-317-i-harness.js";
import { T210 } from "./pay-303-a-copy.js";
import { T183 } from "./pay-317-o-page-copy.js";
import * as T from "./pay-317-page-copy.js";
import {
  answerAll,
  apart,
  buttons,
  differs,
  docs,
  inOrder,
  listLoads,
  listWith,
  offer,
  posts,
  press,
  pressIn,
  print,
  seen,
  show,
  tick,
  typeDate,
  unsent,
  windowOf,
  windows,
  world,
} from "./pay-317-page-driver.js";

const HERE = Intl.DateTimeFormat().resolvedOptions().timeZone;
const [MADRID, NEW_YORK, TOKYO] = ["Europe/Madrid", "America/New_York", "Asia/Tokyo"] as const;
/** The offset in January, as getTimezoneOffset says it. */
const OFFSET = { [MADRID]: -60, [NEW_YORK]: 300, [TOKYO]: -540 };
type Zone = keyof typeof OFFSET;
const BROWSERS: Zone[] = [NEW_YORK, TOKYO, MADRID];

/** The browser's time zone from now on. */
function browserIn(zone: Zone): void {
  process.env.TZ = zone;
  expect(new Date("2027-01-15T12:00:00Z").getTimezoneOffset(), zone).toBe(OFFSET[zone]);
}

let env: Env317;
let pages: Pages;
/** The time zone the server is set to from now on. */
function serverIn(zone: Zone): void {
  env.t.config.appTz = zone;
  registerAppTz(zone);
}
beforeAll(async () => {
  pages = await openPages();
  env = await boot317();
}, 180_000);
afterAll(async () => {
  await pages.close();
  await env.close();
});
beforeEach(async () => {
  await reset317(env);
  serverIn(MADRID);
});
afterEach(() => {
  process.env.TZ = HERE;
  serverIn(MADRID);
});

/** The page with the real server behind it. */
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
/** Pages whose made-up server is set to `zone`; null: its answer has no `timeZone`. */
const pagesOf = (zone: Zone | null): Pages => ({
  ...pages,
  show: (file, o) =>
    pages.show(file, {
      ...o,
      fetch: async (path, init) => {
        const answer = await o.fetch(path, init);
        const isDetail = init.method === "GET" && /^\/api\/admin\/tax-filings\/\d+$/.test(path);
        if (zone === null || !isDetail) return answer;
        return { ...answer, body: { ...(answer.body as object), timeZone: zone } };
      },
    }),
});

// ------------------------------------------------------------------ the days

type Phase = "before" | "on" | "late";
/** For the names of the tests. */
const SAID = { before: "before", on: "on", late: "after" } as const;
const WHEN: Record<Phase, string> = {
  before: T.WHEN.by(T.DUE),
  on: T.WHEN.today,
  late: T.WHEN.late,
};
/** Half an hour before and after the due date starts, and before and after it ends. */
const AROUND_DUE: Record<Zone, [string, Phase][]> = {
  [NEW_YORK]: [
    ["2027-02-01T04:30:00Z", "before"],
    ["2027-02-01T05:30:00Z", "on"],
    ["2027-02-02T04:30:00Z", "on"],
    ["2027-02-02T05:30:00Z", "late"],
  ],
  [TOKYO]: [
    ["2027-01-31T14:30:00Z", "before"],
    ["2027-01-31T15:30:00Z", "on"],
    ["2027-02-01T14:30:00Z", "on"],
    ["2027-02-01T15:30:00Z", "late"],
  ],
  [MADRID]: [
    ["2027-01-31T22:30:00Z", "before"],
    ["2027-01-31T23:30:00Z", "on"],
    ["2027-02-01T22:30:00Z", "on"],
    ["2027-02-01T23:30:00Z", "late"],
  ],
};
const dueDays = (zone: Zone) =>
  AROUND_DUE[zone].map(([at, phase]) => [at, SAID[phase], phase] as const);
/** On both sides of the midnight that starts January 16: the day before, the day, the next one. */
const EVE = ["2027-01-14", "2027-01-15", "2027-01-16"] as const;
const DAY = ["2027-01-15", "2027-01-16", "2027-01-17"] as const;
const AROUND_MIDNIGHT: Record<Zone, [string, readonly [string, string, string]][]> = {
  [NEW_YORK]: [
    ["2027-01-16T04:30:00Z", EVE],
    ["2027-01-16T05:30:00Z", DAY],
  ],
  [TOKYO]: [
    ["2027-01-15T14:30:00Z", EVE],
    ["2027-01-15T15:30:00Z", DAY],
  ],
  [MADRID]: [
    ["2027-01-15T22:30:00Z", EVE],
    ["2027-01-15T23:30:00Z", DAY],
  ],
};
/** The email failed on January 13; February 12 is the last of the 30 days. */
const AROUND_30_DAYS: Record<Zone, [string, string][]> = {
  [NEW_YORK]: [
    ["2027-02-13T04:30:00Z", T.WHEN.late],
    ["2027-02-13T05:30:00Z", T.WHEN.over],
  ],
  [TOKYO]: [
    ["2027-02-12T14:30:00Z", T.WHEN.late],
    ["2027-02-12T15:30:00Z", T.WHEN.over],
  ],
  [MADRID]: [
    ["2027-02-12T22:30:00Z", T.WHEN.late],
    ["2027-02-12T23:30:00Z", T.WHEN.over],
  ],
};
/** What the server's answer says, and the zone the page then follows. */
const SERVERS: [string, Zone | null, Zone][] = [
  ["the server is in New York", NEW_YORK, NEW_YORK],
  ["the server is in Tokyo", TOKYO, TOKYO],
  ["guard: the answer has no time zone, so Madrid", null, MADRID],
];

// ------------------------------------------------------------------ the people of a filed year

const [ANN, PAT, LEE, KIM, SAM] = [
  "Ann Online",
  "Pat Paper",
  "Lee Park",
  "Kim Given",
  "Sam Ortiz",
] as [string, string, string, string, string];

/** Each place of a filed year that says something about the due date. */
function filedList(): List {
  const different = { filedMismatch: "differs" };
  const given = { ...different, furnishedOn: "2027-01-08" };
  const her = row(ANN, { ...different, consented: true });
  const paper = row(PAT, different);
  const lee = row(LEE, { ...given, consented: true, furnished: "online" });
  const kim = row(KIM, { ...given, furnished: "paper" });
  const sam = row(SAM);
  return listWith([her, paper, lee, kim], {
    asFiled: [offer(her, print()), offer(paper), offer(sam, { now: "no_w2_now" })],
    notSent: [unsent(her)],
    givenDiffers: [differs(lee, null, { bounced: true }), differs(kim, "different_before")],
    undeliveredNotices: [
      { employeeId: lee.employeeId, legalName: LEE, failedOn: "2027-01-13", canPrint: false },
    ],
  });
}
/** What those places say in this phase. */
function saysPhase(p: Page, phase: Phase): void {
  expect(text(noteOf(p)), "the note").toBe(noteText({ people: who("differs", ANN) }, phase));
  expect(seen(apart(p)), "without a W-2 now").toContain(T.T104(phase));
  expect(seen(docs(p, KIM)), "has another W-2").toContain(T.T108(KIM, phase));
  saysFailed(p, WHEN[phase]);
}
function saysFailed(p: Page, when: string): void {
  expect(seen(docs(p, LEE)), "our email failed: the row").toContain(T.T112(LEE, when));
  expect(seen(byTestId(p.root, "w2-undelivered-notices")), "our email failed: the message").toBe(
    T.T115([`${LEE} (email failed January 13, 2027)`], when),
  );
}
/** Print Pat's W-2 as filed: the second window has the phase; closing it loads the list again. */
async function printPat(p: Page): Promise<void> {
  await press(p, docs(p, PAT), T.T1);
  await answerAll(p);
  await pressIn(p, T.T47);
}

// ------------------------------------------------------------------ a year not filed yet

/** A W-2 with California's number left blank, one on hold, and a former employee. */
function unfiledList(): List {
  const blank = row(ANN, {
    issues: [{ code: "state_id_released", severity: "warn", state: "CA" }],
    stateLines: [
      { state: "CA", box16: "5123.47", box17: "187.31", form: 1, row: 1, stateIdSource: null },
    ],
  });
  const held = row(PAT, {
    blocked: true,
    issues: [{ code: "ssn_unreadable", severity: "block" }],
  });
  const left = row(LEE, { furnished: "online", furnishedOn: "2027-01-08" });
  return listWith([blank, held, left], { formerEmployeeAccess: [former(left)] });
}
/** Whether the due date is over, for the W-2s on hold and for SSA. */
function saysPastDue(p: Page, isLate: boolean): void {
  expect(seen(byTestId(p.root, "w2-blocked-banner")), "the W-2s on hold").toContain(
    `${isLate ? "They were due" : "They're due"} to employees by ${T.DUE}.`,
  );
  expect(seen(byTestId(p.root, "w3-state-id-released")), "SSA").toContain(
    isLate
      ? `Your SSA filing was due by ${T.DUE}. Once no W-2s are on hold, file as soon as you can, even without the number.`
      : `Once no W-2s are on hold, file with SSA by ${T.DUE}, even if you don't have the number yet.`,
  );
}

// ------------------------------------------------------------------ former employees

const HANDED = "Mark handed on paper";
const former = (r: Row, over: Record<string, unknown> = {}) => ({
  employeeId: r.employeeId,
  legalName: r.legalName,
  terminationDate: "2027-01-13",
  accessThrough: "2027-10-15",
  signIn: "can_sign_in",
  paperHandedOn: null,
  canMarkPaper: true,
  ...over,
});
const formerItem = (p: Page, name: string): El | undefined =>
  all(byTestId(p.root, "w2-former-access") as El, (e) => e.props.role === "listitem").find((e) =>
    seen(e).includes(name),
  );
/** What stands under "Paper copy". */
const paperCopy = (p: Page, name: string): string | undefined =>
  seen(formerItem(p, name)).split(" Paper copy ")[1];

// ------------------------------------------------------------------ 1. the server's zone

describe("N. GET /api/admin/tax-filings/:id gives the server's time zone", () => {
  it.each(BROWSERS)("%s, before the year is filed and after it", async (zone) => {
    await pat(env);
    serverIn(zone);
    const id = await filingId(env);
    const answer = async () => {
      const res = await request(env, "GET", `/api/admin/tax-filings/${id}`);
      expect(res.statusCode, res.body).toBe(200);
      return res.json() as { timeZone?: unknown; filing: { status: string } };
    };
    const before = await answer();
    expect([before.filing.status === "filed", before.timeZone]).toEqual([false, zone]);
    await fileIt(env);
    const after = await answer();
    expect([after.filing.status, after.timeZone]).toEqual(["filed", zone]);
  });
});

const LIVE = ([NEW_YORK, TOKYO] as const).flatMap((zone) =>
  BROWSERS.map((browser) => [zone, browser] as const),
);
describe.each(LIVE)("N. the server is in %s, the browser in %s", (zone, browser) => {
  it.each(AROUND_MIDNIGHT[zone])(
    "at %s, print and mark: the window and the server take the same days",
    async (at, [before, day, after]) => {
      serverIn(zone);
      const e = await pat(env);
      await filedThen(env, e);
      await setClock(env, at);
      browserIn(browser);
      const p = await live();
      await press(p, docs(p, e.name), T.T1);
      await answerAll(p);
      await pressIn(p, T.T47);
      await pressIn(p, T.T55);
      const made = (await offered(env, e))?.print;
      expect(made).toMatchObject({ on: day, earliest: day });

      await press(p, docs(p, e.name), T.T3);
      await tick(p, T.T65(e.name));
      for (const [wrong, error] of [
        [after, T.T62],
        [before, T.T63(`January ${Number(day.slice(-2))}, 2027`)],
      ] as const) {
        const res = await nothing(env, () => markGiven(env, e, made?.id, wrong));
        expect(res.statusCode, `the server, ${wrong}`).toBe(400);
        await typeDate(p, wrong);
        await pressIn(p, T.T68);
        expect(windows(p), wrong).toHaveLength(1);
        expect(seen(windowOf(p)), wrong).toContain(error);
      }
      await typeDate(p, day);
      await pressIn(p, T.T68);
      expect(windows(p).map(seen), day).toEqual([]);
      expect((await events(env, GIVEN, e)).map((x) => x.after.handedOn)).toEqual([day]);
    },
  );

  it.each(dueDays(zone))("at %s, the note: %s the due date", async (at, _said, phase) => {
    serverIn(zone);
    const e = await ann(env);
    await filedThen(env, e);
    await setClock(env, at);
    browserIn(browser);
    const p = await live();
    expect(text(noteOf(p))).toBe(noteText({ people: who("differs", e.name) }, phase));
  });
});

describe.each(SERVERS)("N. %s", (_n, given, zone) => {
  describe.each(BROWSERS)("the browser is in %s", (browser) => {
    it.each(dueDays(zone))("a filed year at %s: %s the due date", async (at, _said, phase) => {
      await setClock(env, at);
      browserIn(browser);
      const p = await show(pagesOf(given), world(filedList()));
      saysPhase(p, phase);
      await printPat(p);
      inOrder(windowOf(p), T.T52(PAT, phase));
    });

    it.each(dueDays(zone))(
      "a year not filed yet at %s: %s the due date",
      async (at, _said, phase) => {
        await setClock(env, at);
        browserIn(browser);
        const p = await show(pagesOf(given), world(unfiledList(), { filed: false }));
        saysPastDue(p, phase === "late");
      },
    );

    it.each(AROUND_30_DAYS[zone])("our email failed, at %s: %s", async (at, when) => {
      await setClock(env, at);
      browserIn(browser);
      saysFailed(await show(pagesOf(given), world(filedList())), when);
    });

    it.each(AROUND_MIDNIGHT[zone].map(([at, [, day]]) => [at, day] as const))(
      '"Mark as filed" at %s starts with %s',
      async (at, day) => {
        await setClock(env, at);
        browserIn(browser);
        const recorded: unknown[] = [];
        const answer = filingServer({ list: listWith([row(PAT)]), filed: false });
        const p = await pagesOf(given).show(FILING_PAGE, {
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
  });
});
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

// ------------------------------------------------------------------ 4. the page stays open

describe.each(SERVERS)("N. the page stays open past midnight, %s", (name, given, zone) => {
  const [eve, start, end, after] = AROUND_DUE[zone].map(([at]) => at) as [
    string,
    string,
    string,
    string,
  ];
  // The change of day is new also where the zone is not.
  const label = name.replace("guard: ", "");
  const NIGHTS: [string, string, Phase, string, Phase][] = [
    ["the day before to the due date", eve, "before", start, "on"],
    ["the due date to the day after", end, "on", after, "late"],
  ];

  it.each(NIGHTS)(`${label}: a filed year, %s`, async (_n, from, phase, to, next) => {
    await setClock(env, from);
    const w = world(filedList());
    const p = await show(pagesOf(given), w);
    saysPhase(p, phase);
    await printPat(p);
    await setClock(env, to);
    await pressIn(p, T.T55);
    expect(listLoads(w), "the list is loaded again").toBe(2);
    saysPhase(p, next);
    await printPat(p);
    inOrder(windowOf(p), T.T52(PAT, next));
  });

  it.each(NIGHTS)(`${label}: a year not filed yet, %s`, async (_n, from, phase, to, next) => {
    await setClock(env, from);
    const w = world(unfiledList(), { filed: false });
    const p = await show(pagesOf(given), w);
    saysPastDue(p, phase === "late");
    await setClock(env, to);
    await press(p, formerItem(p, LEE), HANDED);
    await p.confirms[0]?.accept?.();
    await p.settle();
    expect(listLoads(w), "the list is loaded again").toBe(2);
    saysPastDue(p, next === "late");
  });

  const DAYS = [
    ["2027-01-31", "2027-02-01", "2027-02-02"],
    ["2027-02-01", "2027-02-02", "2027-02-03"],
  ] as const;
  it.each(NIGHTS.map(([n, from, , to], i) => [n, from, to, DAYS[i] as (typeof DAYS)[0]] as const))(
    `${label}: the dates that can be recorded, %s`,
    async (_n, from, to, [today, tomorrow, dayAfter]) => {
      await setClock(env, from);
      const w = world(filedList());
      const p = await show(pagesOf(given), w);
      const tryDay = async (day: string) => {
        await typeDate(p, day);
        await pressIn(p, T.T68);
      };
      await press(p, docs(p, ANN), T.T3);
      await tick(p, T.T65(ANN));
      await tryDay(tomorrow);
      expect(seen(windowOf(p)), `${tomorrow}, on ${today}`).toContain(T.T62);
      await pressIn(p, T.T46);
      await printPat(p);
      await setClock(env, to);
      await pressIn(p, T.T55);
      expect(listLoads(w), "the list is loaded again").toBe(2);

      await press(p, docs(p, ANN), T.T3);
      await tick(p, T.T65(ANN));
      await tryDay(dayAfter);
      expect(seen(windowOf(p)), `${dayAfter}, on ${tomorrow}`).toContain(T.T62);
      await tryDay(tomorrow);
      expect(windows(p).map(seen)).toEqual([]);
      expect(posts(w).at(-1)?.body).toMatchObject({ handedOn: tomorrow });
    },
  );
});

// ------------------------------------------------------------------ 2. former employees

const GOT_ANOTHER = "w2_changed_after_filing";
const LEFT_OUT = "w2_revisions_differ";

describe("N. the paper copy of a former employee", () => {
  /** `reason`: why their W-2 can't be printed as filed. */
  const open = async (reason: string | null, over: Record<string, unknown> = {}) => {
    await goTo(env, 15);
    const her = row(ANN, { filedMismatch: "differs", consented: true });
    const list = listWith([her], {
      asFiled: [offer(her, reason === null ? {} : { reason })],
      notSent: [unsent(her)],
      formerEmployeeAccess: [former(her, { canMarkPaper: false, ...over })],
    });
    return show(pages, world(list));
  };

  it("she downloaded one W-2 before the filing and another after it: the reason and support", async () => {
    const e = await ann(env);
    await give(env, e, "employee_download");
    await filedThen(env, e);
    await insertGiven(env, e, {
      runs: [MARCH, JUNE],
      method: "employee_download",
      on: "2027-01-14",
    });
    await leaves(env, e);
    expect(await offered(env, e)).toMatchObject({ canPrint: false, reason: GOT_ANOTHER });
    const p = await live();
    expect(paperCopy(p, e.name)).toBe(T.refusal(GOT_ANOTHER, e.name));
    expect(buttons(formerItem(p, e.name), HANDED)).toEqual([]);
  });

  it.each([false, true])("got another W-2, the ordinary mark is open: %s", async (canMarkPaper) => {
    const p = await open(GOT_ANOTHER, { canMarkPaper });
    expect(paperCopy(p, ANN)).toBe(T.refusal(GOT_ANOTHER, ANN));
    expect(seen(formerItem(p, ANN))).not.toContain(T.T116);
    expect(buttons(p.root, HANDED)).toEqual([]);
  });

  it("left out of the latest record of the filing: that reason", async () => {
    const p = await open(LEFT_OUT);
    expect(paperCopy(p, ANN)).toBe(T.refusal(LEFT_OUT, ANN));
    expect(buttons(p.root, HANDED)).toEqual([]);
  });

  it("her W-2 can be printed as filed: where the button is", async () => {
    const p = await open(null);
    expect(paperCopy(p, ANN)).toBe(T183);
    expect(buttons(p.root, HANDED)).toEqual([]);
  });

  it.each([GOT_ANOTHER, LEFT_OUT, null])(
    "guard: handed a copy already, reason %s: the date",
    async (reason) => {
      const p = await open(reason, { paperHandedOn: "2027-01-14" });
      expect(paperCopy(p, ANN)).toBe("Handed January 14, 2027");
      expect(buttons(p.root, HANDED)).toEqual([]);
    },
  );
});

// ------------------------------------------------------------------ 3. two with the same name

describe("N. the email about two employees", () => {
  type Support = typeof GOT_ANOTHER | typeof LEFT_OUT;
  /** Both filed with 5,123.47; `first` has the lower employee id. */
  async function two(other = ANN): Promise<{ id: number; first: Person; second: Person }> {
    const first = await ann(env);
    const second = await ann(env, [MARCH], other);
    await electronic(env, "Bob Matches");
    const id = await fileIt(env);
    await goTo(env, 14);
    return { id, first, second };
  }
  /** `forSupport` can't be printed as filed, for this reason; the other one can. */
  async function make(id: number, reason: Support, forSupport: Person, other: Person) {
    if (reason === LEFT_OUT) {
      await voidPay(env, forSupport);
      await recompute(env as never, id);
      await addRuns(env, forSupport, [MARCH]);
    } else {
      await addRuns(env, forSupport, [JUNE]);
      await getsAnother(forSupport);
    }
    await addRuns(env, other, [JUNE]);
    expect(await offered(env, forSupport)).toMatchObject({ canPrint: false, reason });
    expect(await offered(env, other)).toMatchObject({ canPrint: true });
  }
  /** Today's 6,123.47, after the filing. */
  async function getsAnother(p: Person): Promise<void> {
    await insertGiven(env, p, {
      runs: [MARCH, JUNE],
      method: "employee_download",
      on: "2027-01-14",
    });
  }
  /** The emails that admin A gets on `day`. */
  async function on(day: string) {
    const before = (await mailsOfA(env)).length;
    await send(env, day);
    return (await mailsOfA(env)).slice(before);
  }
  const subjects = async (day: string) => (await on(day)).map((m) => m.subject);
  /** One email about both; its last line has the reason of `forSupport` only. */
  async function mailedTogether(day: string, when: string, reason: Support, a: Person, b: Person) {
    const mails = await on(day);
    expect(mails.map((m) => m.subject)).toEqual([subject(2, when)]);
    const keys = mails.flatMap((m) => /([^: ]+) -->$/.exec(markerOf(m))?.[1]?.split(",") ?? []);
    expect(keys.sort()).toEqual(
      [`${a.employeeId}-differs-${reason}`, `${b.employeeId}-differs`].sort(),
    );
  }
  const REASONS: Support[] = [GOT_ANOTHER, LEFT_OUT];
  const CASES = REASONS.flatMap((reason) =>
    ["first", "second"].map((which) => [reason, which] as const),
  );
  const pick = (t: { first: Person; second: Person }, which: string): [Person, Person] =>
    which === "first" ? [t.first, t.second] : [t.second, t.first];

  it.each(CASES)("the same name, %s for the %s: nobody is mailed again", async (reason, which) => {
    const t = await two();
    const [forSupport, other] = pick(t, which);
    await make(t.id, reason, forSupport, other);
    await mailedTogether("2027-01-16", "due in 16 days", reason, forSupport, other);
    for (const day of ["2027-01-16", "2027-01-17", "2027-01-18"])
      expect(await subjects(day), day).toEqual([]);
  });

  it.each([
    ["in the last week", "2027-01-25", "due in 7 days", "2027-01-26"],
    ["after the due date", "2027-02-02", "1 day late", "2027-02-03"],
  ])("the same name, %s: nobody is mailed again", async (_n, day, when, next) => {
    const t = await two();
    await make(t.id, GOT_ANOTHER, t.first, t.second);
    await mailedTogether(day, when, GOT_ANOTHER, t.first, t.second);
    expect(await subjects(next)).toEqual([]);
  });

  const aboutOne = {
    // PAY-303: one alone, and for support.
    subject: T210(1, "due in 15 days"),
    body: (name: string) =>
      emailParts({ people: [{ name, reason: "differs", asFiled: GOT_ANOTHER }] }, "before").join(
        " ",
      ),
  };
  /** One email, about `p` alone, who got another W-2; and none on the day after. */
  async function mailedAlone(p: Person): Promise<void> {
    const mails = await on("2027-01-17");
    expect(mails.map((m) => [m.subject, bodyOfMail(m.bodyHtml)])).toEqual([
      [aboutOne.subject, aboutOne.body(p.name)],
    ]);
    expect(markerOf(mails[0] as (typeof mails)[0])).toContain(
      `:${p.employeeId}-differs-${GOT_ANOTHER} `,
    );
    expect(await subjects("2027-01-18")).toEqual([]);
  }

  it.each(CASES)(
    "the same name, %s for the %s, then the other one gets another W-2: one email",
    async (reason, which) => {
      const t = await two();
      const [forSupport, other] = pick(t, which);
      await make(t.id, reason, forSupport, other);
      await mailedTogether("2027-01-16", "due in 16 days", reason, forSupport, other);
      await getsAnother(other);
      expect(await offered(env, other)).toMatchObject({ canPrint: false, reason: GOT_ANOTHER });
      await mailedAlone(other);
    },
  );

  describe("the last line says only the reason of each, two names", () => {
    async function reasonsOnly(): Promise<void> {
      const { rows } = await env.t.pglite.query<{ body: string }>(
        `UPDATE email_outbox
            SET body_html = regexp_replace(body_html, '-w2_[a-z_]+(?=[^<>]*-->$)', '', 'g')
          WHERE event_type = $1 RETURNING body_html AS body`,
        [EVENT],
      );
      expect(rows.length).toBeGreaterThan(0);
      for (const { body } of rows)
        expect(body).toMatch(/<!-- w2-not-sent:2026:first:\d+-differs,\d+-differs -->$/);
    }
    it.each(REASONS)("%s: no second email, and one when the other's state changes", async (r) => {
      const { id, first, second } = await two(LEE);
      await make(id, r, first, second);
      await mailedTogether("2027-01-16", "due in 16 days", r, first, second);
      await reasonsOnly();
      expect(await subjects("2027-01-16")).toEqual([]);
      await getsAnother(second);
      await mailedAlone(second);
    });
    it.each(REASONS)("%s: no email on the next days", async (r) => {
      const { id, first, second } = await two(LEE);
      await make(id, r, first, second);
      await mailedTogether("2027-01-16", "due in 16 days", r, first, second);
      await reasonsOnly();
      for (const day of ["2027-01-17", "2027-01-18"]) expect(await subjects(day)).toEqual([]);
    });
  });
});
