/**
 * PAY-317 M2, tests 23, 35 and 41 — the page with the real server behind it: own
 * copies are recorded, shown to the owner and to the employee, and taken back;
 * and every "today" is the company's day, whatever the browser's time zone is or
 * knows. Independent test author, fail-first; strings in
 * pay-317-o-page-copy.ts, the page in pay-317-page-driver.ts. The implementer
 * may not edit this file. Synthetic data only.
 *
 * The page runs in this process, so the browser's time zone is process.env.TZ.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { registerAppTz } from "../src/payroll/run-dates.js";
import { filingId, setClock } from "./pay-299b-harness.js";
import { leaves } from "./pay-317-harness.js";
import {
  cells,
  FILING_PAGE,
  filingServer,
  FORMER_PAGE,
  noteOf,
  PAYSLIPS_PAGE,
  row,
} from "./pay-316-pr2-fixtures.js";
import {
  all,
  byId,
  byTestId,
  type El,
  openPages,
  type Page,
  type Pages,
  text,
} from "./pay-316-pr2-page.js";
import { voidPay } from "./pay-316-harness.js";
import {
  ann,
  annDiffers,
  AUGUST,
  boot317,
  type Env317,
  filedThen,
  pat,
  request,
  reset317,
} from "./pay-317-harness.js";
import { MARKED } from "./pay-317-o-codes.js";
import { bouncedAnn, olderDownload, own, ownRows, takeBack } from "./pay-317-o-harness.js";
import * as O from "./pay-317-o-page-copy.js";
import * as T from "./pay-317-page-copy.js";
import {
  apart,
  buttons,
  docs,
  inOrder,
  listWith,
  mayOwn,
  posts,
  press,
  pressIn,
  seen,
  show,
  tick,
  times,
  titleOf,
  typeDate,
  windowOf,
  windows,
  world,
} from "./pay-317-page-driver.js";

const HERE = Intl.DateTimeFormat().resolvedOptions().timeZone;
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
  vi.restoreAllMocks();
  process.env.TZ = HERE;
  serverIn("Europe/Madrid");
});
function serverIn(zone: string): void {
  env.t.config.appTz = zone;
  registerAppTz(zone);
}

/** A page with the real server, as the owner or as somebody else. */
const live = async (file = FILING_PAGE, headers = env.admin): Promise<Page> =>
  pages.show(file, {
    params: { id: String(await filingId(env)) },
    fetch: async (path, { method, body }) => {
      const res = await request(env, method as "GET", path, {
        headers,
        ...(body === undefined ? {} : { body: JSON.parse(body) }),
      });
      return { status: res.statusCode, body: res.json() as unknown };
    },
  });
/** The window is open: fill it in and record. */
async function record(p: Page, name: string, day: string, marked = false): Promise<void> {
  expect(titleOf(p)).toBe(O.T137(name));
  await typeDate(p, day);
  await tick(p, O.T141(name));
  if (marked) await tick(p, O.T143);
  await pressIn(p, O.T149);
  expect(windows(p).map(seen)).toEqual([]);
  expect(p.toasts.map((t) => t.summary)).toEqual([O.T157(name)]);
}

describe("O. 23. recorded and taken back, with the real server", () => {
  it.each([
    ["electronic", annDiffers, "electronic"],
    [
      "on paper",
      async (e: Env317) => {
        const p = await pat(e);
        await filedThen(e, p);
        return p;
      },
      "paper",
    ],
  ] as const)("%s", async (_n, make, channel) => {
    const e = await make(env);
    const p = await live();
    const before = seen(docs(p, e.name));
    await press(p, docs(p, e.name), O.T121);
    await record(p, e.name, "2027-01-14");
    expect((await ownRows(env, e)).map((r) => [r.handed_on, r.corrected])).toEqual([
      ["2027-01-14", false],
    ]);
    expect(noteOf(p)).toBeUndefined();
    expect(seen(cells(p, e.name).Delivery)).toBe(`${channel} ${O.T158("14 Jan 2027")}`);
    inOrder(docs(p, e.name), [O.T159(e.name), "Download Copy D", O.T167]);

    await press(p, docs(p, e.name), O.T167);
    inOrder(windowOf(p), [O.T170(e.name, "January 14, 2027"), O.T175]);
    await pressIn(p, O.T177);
    expect(p.toasts.at(-1)?.summary).toBe(O.T178(e.name));
    expect(seen(docs(p, e.name))).toBe(before);
    expect(await ownRows(env, e)).toHaveLength(2);
  });

  it("an older download with other figures: both confirmations, and the day of that copy is the first", async () => {
    const e = await olderDownload(env, [AUGUST]);
    const p = await live();
    await press(p, docs(p, e.name), O.T121);
    await typeDate(p, "2027-01-07");
    await pressIn(p, O.T149);
    expect(seen(windowOf(p))).toContain(O.T152(e.name, "January 8, 2027"));
    await record(p, e.name, "2027-01-08", true);
    expect((await ownRows(env, e)).map((r) => r.corrected)).toEqual([true]);
  });

  it("without a W-2 now: from the note to the section above the list, and back", async () => {
    const e = await annDiffers(env);
    await voidPay(env, e);
    const p = await live();
    await press(p, noteOf(p), O.T121);
    await record(p, e.name, "2027-01-15");
    expect([noteOf(p), apart(p)]).toEqual([undefined, undefined]);
    expect(seen(p.root)).toContain(O.T166);
    await press(p, p.root, O.T167);
    await pressIn(p, O.T177);
    expect(seen(p.root)).not.toContain(O.T166);
    expect(buttons(noteOf(p), O.T121).length).toBeGreaterThan(0);
  });

  it("the email failed: the message goes with its last person", async () => {
    const e = await bouncedAnn(env);
    const p = await live();
    expect(byTestId(p.root, "w2-undelivered-notices")).toBeDefined();
    await press(p, docs(p, e.name), O.T121);
    await record(p, e.name, "2027-01-15");
    expect(byTestId(p.root, "w2-undelivered-notices")).toBeUndefined();
  });

  it("recorded meanwhile for another day: nothing is saved, and the page says so", async () => {
    const e = await annDiffers(env);
    const p = await live();
    await press(p, docs(p, e.name), O.T121);
    await own(env, e, "2027-01-13");
    await typeDate(p, "2027-01-14");
    await tick(p, O.T141(e.name));
    await pressIn(p, O.T149);
    expect(times(windowOf(p), O.REFUSED.w2_already_given?.(e.name) as string)).toBe(1);
    await pressIn(p, T.T55);
    expect(seen(cells(p, e.name).Delivery)).toContain(O.T158("13 Jan 2027"));
  });
});

describe("O. 36. what the employee sees, with the real server", () => {
  const COMPANY = "Example Corp";
  it("her Payslips page, until it is taken back", async () => {
    const e = await annDiffers(env);
    const id = await own(env, e);
    const told = O.T180(COMPANY, "January 15, 2027");
    expect(text((await live(PAYSLIPS_PAGE, e.session)).root)).toContain(told);
    expect((await takeBack(env, e, id)).statusCode).toBe(200);
    expect(text((await live(PAYSLIPS_PAGE, e.session)).root)).not.toContain("recorded that they");
  });

  it("a former employee, with another W-2 online before the filing: the download stays", async () => {
    const e = await olderDownload(env, [AUGUST]);
    await own(env, e, "2027-01-15", MARKED);
    await leaves(env, e);
    const shown = text((await live(FORMER_PAGE, e.session)).root);
    expect(shown).toContain(`${O.T220(COMPANY, "January 15, 2027")} Download PDF`);
    expect(shown).not.toContain(O.T181());
    expect(shown).not.toContain("CORRECTED");
  });
});

// ------------------------------------------------------------------ the company's day

/** The clock, and the day then at the company. */
const DAYS: [string, string, string, string, string][] = [
  ["Europe/Madrid", "America/New_York", "2027-01-15T23:30:00Z", "2027-01-16", "2027-01-17"],
  ["America/New_York", "Europe/Madrid", "2027-01-16T04:30:00Z", "2027-01-15", "2027-01-16"],
  ["America/New_York", "Asia/Tokyo", "2027-01-15T15:30:00Z", "2027-01-15", "2027-01-16"],
  ["Asia/Tokyo", "America/New_York", "2027-01-15T15:30:00Z", "2027-01-16", "2027-01-17"],
];
describe("O. 35. the last day that can be recorded is the company's", () => {
  it.each(DAYS)(
    "company in %s, browser in %s, at %s: %s, and not %s",
    async (zone, browser, at, day, next) => {
      const e = await ann(env);
      await filedThen(env, e);
      await setClock(env, at);
      serverIn(zone);
      process.env.TZ = browser;
      const p = await live();
      await press(p, docs(p, e.name), O.T121);
      await typeDate(p, next);
      await tick(p, O.T141(e.name));
      await pressIn(p, O.T149);
      expect(seen(windowOf(p))).toContain(T.T62);
      await typeDate(p, day);
      await pressIn(p, O.T149);
      expect(windows(p).map(seen)).toEqual([]);
      expect((await ownRows(env, e)).map((r) => r.handed_on)).toEqual([day]);
    },
  );
});

describe("O. 41. the browser", () => {
  const PAT = "Pat Paper";
  /** Made-up answers; the filing says that the company is in `timeZone`. */
  const inZone = (timeZone: string): Pages => ({
    ...pages,
    show: (file, o) =>
      pages.show(file, {
        ...o,
        fetch: async (path, init) => {
          const answer = await o.fetch(path, init);
          const isDetail = /^\/api\/admin\/tax-filings\/\d+$/.test(path);
          return isDetail ? { ...answer, body: { ...(answer.body as object), timeZone } } : answer;
        },
      }),
  });
  /** Records `day` after `next` was refused as in the future. */
  async function lastDay(zone: string, day: string, next: string): Promise<void> {
    const r = row(PAT, { filedMismatch: "differs" });
    const w = world(listWith([r], { ownCopy: [mayOwn(r)] }));
    const p = await show(inZone(zone), w);
    await press(p, docs(p, PAT), O.T121);
    await typeDate(p, next);
    await tick(p, O.T141(PAT));
    await pressIn(p, O.T149);
    expect(seen(windowOf(p))).toContain(T.T62);
    await typeDate(p, day);
    await pressIn(p, O.T149);
    expect(posts(w).map((s) => (s.body as { handedOn: string }).handedOn)).toEqual([day]);
  }

  it("it doesn't know the company's time zone: the page opens, and goes by Madrid", async () => {
    await setClock(env, "2027-01-15T23:30:00Z");
    await lastDay("Mars/Olympus_Mons", "2027-01-16", "2027-01-17");
  });

  it("it writes dates in another order: the same day", async () => {
    await setClock(env, "2027-01-15T12:00:00Z");
    const { get } = Object.getOwnPropertyDescriptor(Intl.DateTimeFormat.prototype, "format") as {
      get: () => (d?: Date | number) => string;
    };
    vi.spyOn(Intl.DateTimeFormat.prototype, "format", "get").mockImplementation(function (
      this: Intl.DateTimeFormat,
    ) {
      const format = get.call(this);
      if (this.resolvedOptions().locale !== "en-CA") return format;
      return (d) => format(d).split("-").reverse().join(".");
    });
    expect(new Intl.DateTimeFormat("en-CA").format(new Date())).toMatch(/^\d+\D.*2027$/);
    await lastDay("Europe/Madrid", "2027-01-15", "2027-01-16");
  });

  it('guard: "Mark as filed": a typed later day is sent, and the server\'s sentence shows', async () => {
    await setClock(env, "2027-01-15T12:00:00Z");
    const message = "The filing date can't be in the future.";
    const answer = filingServer({ list: listWith([row(PAT)]), filed: false });
    const sent: unknown[] = [];
    const p = await inZone("Europe/Madrid").show(FILING_PAGE, {
      params: { id: "7" },
      fetch: async (path, init) => {
        if (init.method === "POST") {
          sent.push(JSON.parse(init.body ?? "null"));
          return { status: 400, body: { error: "invalid_input", message } };
        }
        const { status, body } = await answer(path, init);
        const { filing } = body as { filing?: object };
        const worksheet = { form: "w2_w3", year: 2026, employeeCount: 1, box1Wages: "5123.47" };
        return {
          status,
          body: filing ? { ...(body as object), filing: { ...filing, worksheet } } : body,
        };
      },
    });
    await press(p, p.root, "Mark as filed");
    const [input] = all(byId(p.root, "filedOn") as El, (e) => e.tag === "input");
    if (!input) throw new Error("no field for the filing date");
    input.value = "2027-01-16";
    p.fire(input, "input");
    await p.draw();
    p.fire(input, "blur");
    await p.settle();
    await press(p, p.root, "Record filing");
    expect(sent).toEqual([expect.objectContaining({ filedOn: "2027-01-16" })]);
    expect(`${seen(p.root)} ${JSON.stringify(p.toasts)}`).toContain(message);
  });
});
