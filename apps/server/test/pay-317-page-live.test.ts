/**
 * PAY-317 M1 — the W-2/W-3 page with the real server behind it: an owner prints
 * a W-2 as it was filed, records it as given, and the employee leaves the note;
 * and what the page may never show (pay-317-m1-ux.md, 1.1 to 1.8).
 * Independent test author, fail-first: written against a051f7f2, before the
 * page. Amounts, days and sources: pay-317-harness.ts. The implementer may not
 * edit this file. Synthetic data only.
 *
 * F: box 1 5,123.47; the W-2 of now: 6,123.47. Filed January 12, 2027, changed
 * on the 14th; it is the 15th.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setPii, SSN, UNREADABLE } from "./pay-222-harness.js";
import { digits, EIN_A } from "./pay-299-harness.js";
import { filingId } from "./pay-299b-harness.js";
import {
  addRuns,
  fileIt,
  give,
  goTo,
  JUNE,
  type Person,
  reset316,
  voidPay,
} from "./pay-316-harness.js";
import { cells, FILING_PAGE, noteOf, tags } from "./pay-316-pr2-fixtures.js";
import { all, byTestId, type El, openPages, type Page, type Pages } from "./pay-316-pr2-page.js";
import {
  ann,
  boot317,
  type Env317,
  filedThen,
  leaves,
  linked,
  look,
  packetLook,
  pat,
  request,
} from "./pay-317-harness.js";
import { bounce, has, lists, listsSay, receives, thenFiled } from "./pay-317-i-harness.js";
import * as T from "./pay-317-page-copy.js";
import {
  answerAll,
  apart,
  buttons,
  detailList,
  docs,
  hrefOf,
  press,
  pressIn,
  seen,
  tick,
  times,
  titleOf,
  typeDate,
  windowOf,
  windows,
} from "./pay-317-page-driver.js";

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
beforeEach(async () => reset316(env));

/** The page asks the real server, as the owner. */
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

/** Whole numbers, a stored hash or a ciphertext, anywhere in the page: also in an attribute. */
function private_(p: Page): void {
  const parts: string[] = [];
  const walk = (e: El): void => {
    parts.push(
      e.value,
      JSON.stringify(e.props, (_k, v) => (typeof v === "function" ? null : v)),
    );
    for (const c of e.children) walk(c);
  };
  walk(p.root);
  const whole = parts.join("\n");
  for (const n of [SSN, EIN_A]) {
    expect(whole).not.toContain(n);
    expect(whole).not.toContain(digits(n));
    expect(whole).not.toContain(n.replaceAll("-", ""));
  }
  expect(whole).not.toMatch(/enc:v1:|\b[0-9a-f]{64}\b/);
}

/** From the first button to the row that says it was given. */
async function printAndMark(p: Page, name: string, where: () => El | undefined): Promise<string> {
  await press(p, where(), T.T1);
  expect(titleOf(p)).toBe(T.T11(name));
  const shown = detailList(windowOf(p));
  expect(shown).toMatchObject({
    [T.T13.name]: name,
    [T.T13.ssn]: `••••${SSN.slice(-4)}`,
    [T.T15[0] as string]: "$5,123.47",
    [T.T15[3] as string]: "$317.66",
    [T.T15[5] as string]: "$74.29",
  });
  private_(p);
  await answerAll(p);
  await pressIn(p, T.T47);
  expect(titleOf(p)).toBe(T.T50(name));
  const href = hrefOf(windowOf(p), T.T53);
  await pressIn(p, T.T55);
  await press(p, where(), T.T3);
  await typeDate(p, "2027-01-15");
  await tick(p, T.T65(name));
  await pressIn(p, T.T68);
  expect(windows(p)).toEqual([]);
  expect(p.toasts.map((t) => [t.severity, t.summary])).toEqual([["success", T.T69(name)]]);
  private_(p);
  return href;
}
const pdfOf = async (path: string) => look(await request(env, "GET", path));

describe("print, give, record", () => {
  it.each([
    ["electronic, named in the note", ann, "Ann Online", "electronic"],
    ["on paper", pat, "Pat Paper", "paper"],
  ] as const)("%s", async (_n, make, name, channel) => {
    const e: Person = await make(env);
    await filedThen(env, e);
    const p = await open();
    expect(noteOf(p) === undefined).toBe(channel === "paper");
    const href = await printAndMark(p, name, () => docs(p, name));

    // The PDF shows the W-2 as filed, B, C and 2, and so does the copy again.
    expect(await pdfOf(href)).toEqual(packetLook(e));
    const c = cells(p, name);
    expect(seen(c.Delivery)).toBe(`${channel} ${T.T70("15 Jan 2027")}`);
    expect(tags(c.Checks)).toEqual([[T.T73, "warn"]]);
    expect(seen(c.Documents)).toContain(T.T71);
    expect(await pdfOf(hrefOf(c.Documents, T.T72))).toEqual(packetLook(e));
    expect(noteOf(p)).toBeUndefined();
    expect(buttons(p.root, T.T1)).toEqual([]);
  });

  it.each([
    ["electronic: in the note", ann, "Ann Online", noteOf],
    ["on paper: in its own message", pat, "Pat Paper", apart],
  ] as const)("without a W-2 now, %s", async (_n, make, name, where) => {
    const e: Person = await make(env);
    // Somebody else keeps the year's list from being empty.
    await pat(env, undefined, "Quinn Matches");
    await filedThen(env, e, []);
    await voidPay(env, e);
    const p = await open();
    const href = await printAndMark(p, name, () => where(p));
    expect(await pdfOf(href)).toEqual(packetLook(e));
    expect(where(p)).toBeUndefined();
    expect(seen(p.root)).not.toContain(name);
  });

  it("the next day the link has ended, and the print can still be marked", async () => {
    const e = await pat(env);
    await filedThen(env, e);
    const p = await open();
    await press(p, docs(p, e.name), T.T1);
    await answerAll(p);
    await pressIn(p, T.T47);
    const href = hrefOf(windowOf(p), T.T53);
    await goTo(env, 16);
    const res = await request(env, "GET", href, { headers: { ...env.admin, accept: "text/html" } });
    expect([res.statusCode, res.body]).toEqual([410, T.T81]);
    const later = await open();
    expect(seen(cells(later, e.name).Delivery)).toBe(`paper ${T.T8("15 Jan 2027")}`);
    await press(later, docs(later, e.name), T.T3);
    await typeDate(later, "2027-01-14");
    await tick(later, T.T65(e.name));
    await pressIn(later, T.T68);
    expect(seen(windowOf(later))).toContain(T.T63("January 15, 2027"));
  });
});

describe("somebody who has a W-2", () => {
  /** Where her own copies can be recorded. */
  const BELOW = "next to their name in the list below";
  it("their W-2 here is the one they got, not the one that was filed: nobody is told to print it", async () => {
    const e = await ann(env);
    // 5,123.47 posted on the 8th; the email failed, and she left.
    await receives(env, e, "online, the notice bounced, and she left");
    await goTo(env, 10);
    await addRuns(env, e, [JUNE]);
    // Filed with 6,123.47 on the 12th; that run is voided on the 14th.
    await fileIt(env);
    await goTo(env, 14);
    await voidPay(env, e, JUNE);
    await goTo(env, 15);
    // The ordinary print is open: it would be the copy she was sent.
    expect(await listsSay(env, e)).toEqual({ canPrint: true, canMarkPaper: true });
    const p = await open();
    const when = T.WHEN.by(T.DUE);
    expect(times(p.root, T.T115([`${e.name} (email failed January 8, 2027)`], when, BELOW))).toBe(
      1,
    );
    expect(seen(p.root)).not.toContain("Give them a paper copy within 30 days.");
    expect(seen(docs(p, e.name))).toContain(T.T112(e.name, when));
    expect(times(p.root, T.T116_WITH(BELOW))).toBe(1);
    expect(buttons(p.root, "Mark handed on paper")).toEqual([]);
    expect(seen(docs(p, e.name))).not.toMatch(/Print packet|Print corrected|Mark given/);
  });

  it.each([
    ["on paper", "on paper", "electronic Given on paper 8 Jan 2027"],
    ["online", "online", "electronic Online since 8 Jan 2027"],
  ] as const)("given %s before the change: they need nothing", async (_n, how, delivery) => {
    const e = await has(env, how);
    await thenFiled(env, e);
    const p = await open();
    const c = cells(p, e.name);
    expect(seen(c.Documents)).toContain(T.T107(e.name));
    expect(seen(c.Documents)).not.toMatch(/Print packet|Print corrected|Mark given/);
    expect(seen(c.Delivery)).toBe(delivery);
    expect(times(p.root, T.T118)).toBe(1);
    private_(p);
  });

  it("downloaded, given as filed, left, and the W-2 here is on hold: the day she got the paper", async () => {
    const e = await ann(env);
    await give(env, e, "employee_download");
    await thenFiled(env, e);
    await leaves(env, e);
    await linked(env, e, "by the routes");
    await setPii(env, e.employeeId, { taxId: UNREADABLE });
    const { formerEmployeeAccess } = (await lists(env)) as { formerEmployeeAccess: unknown[] };
    expect(formerEmployeeAccess).toEqual([
      expect.objectContaining({ employeeId: e.employeeId, paperHandedOn: null }),
    ]);
    const p = await open();
    const former = byTestId(p.root, "w2-former-access");
    const [item] = former ? all(former, (x) => x.props.role === "listitem") : [];
    expect(seen(item)).toMatch(/Paper copy Handed January 15, 2027$/);
    expect(buttons(item, "Mark handed on paper")).toEqual([]);
    private_(p);
  });

  it("the notice bounced: the row and the message above the list say the same date", async () => {
    const e = await ann(env);
    await receives(env, e, "online");
    await bounce(env, e);
    await thenFiled(env, e);
    const p = await open();
    // The email failed on the 8th; 30 days later is February 7, so the due date is first.
    const when = T.WHEN.by(T.DUE);
    expect(seen(cells(p, e.name).Documents)).toContain(T.T112(e.name, when));
    expect(times(p.root, T.T115([`${e.name} (email failed January 8, 2027)`], when, BELOW))).toBe(
      1,
    );
    expect(tags(cells(p, e.name).Delivery)).toContainEqual([T.T114, "warn"]);
  });
});
