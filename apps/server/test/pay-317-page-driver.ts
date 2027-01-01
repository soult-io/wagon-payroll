/**
 * PAY-317 M1, page — made-up answers of the server, and how a test uses the
 * page: by visible text, label and accessible name, never by the name of a
 * component. Independent test author; the implementer may not edit this file.
 * Synthetic data only. pay-317-page-live.test.ts shows the page with the real
 * server.
 *
 * No style sheet is loaded here, so what a phone shows under each name can be in
 * the page next to the columns Documents and Delivery. The tests look at the
 * columns; `desktop` leaves the names' cells out, and `copiesAgree` compares the
 * two. The browser spec checks what shows at each width.
 */

import { expect } from "vitest";
import {
  cells,
  FILING_PAGE,
  filingServer,
  type FilingOpts,
  type List,
  type Row,
  row,
} from "./pay-316-pr2-fixtures.js";
import {
  all,
  byId,
  byTag,
  El,
  type Page,
  type Pages,
  pressable,
  text,
} from "./pay-316-pr2-page.js";
import * as T from "./pay-317-page-copy.js";

// ------------------------------------------------------------------ what a reader sees

const SPOKEN = /\b(spoken|visually-hidden|sr-only|p-hidden-accessible)\b/;
const isSpoken = (e: El): boolean => SPOKEN.test(String(e.props.class ?? ""));
/** The text for the eye: without what only a screen reader gets. */
export function seen(el: El | undefined): string {
  if (el === undefined) return "";
  const copy = (e: El): El => {
    const out = new El(e.tag, e.value);
    out.props = e.props;
    out.style = e.style;
    out.children = e.children.filter((c) => !isSpoken(c)).map(copy);
    return out;
  };
  return text(copy(el));
}
/** `el` shows exactly these texts, in any order. */
export function showsOnly(el: El | undefined, parts: readonly string[]): void {
  let rest = seen(el);
  // The longest first: a button's label can be part of a sentence.
  for (const part of [...parts].sort((a, b) => b.length - a.length)) {
    expect(rest, `shows: ${part}`).toContain(part);
    rest = rest.replace(part, "\n");
  }
  expect(rest.replace(/\s+/g, " ").trim(), "and nothing else").toBe("");
}
/** These texts are in `el`, one after the other. */
export function inOrder(el: El | undefined, parts: readonly string[]): void {
  const shown = seen(el);
  let from = 0;
  for (const part of parts) {
    const at = shown.indexOf(part, from);
    expect(at, `missing or out of order: ${part}\nin: ${shown}`).toBeGreaterThanOrEqual(0);
    from = at + part.length;
  }
}
export const times = (el: El | undefined, part: string): number => seen(el).split(part).length - 1;
/** The texts that aria-describedby of `el` names; a field's wrapper may carry it. */
export function described(p: Page, el: El | undefined): string {
  const ids: string[] = [];
  for (let e: El | null = el ?? null; e && ids.length === 0; e = e.parent) {
    if (e.props.role === "dialog" || /^(td|table|section)$/.test(e.tag)) break;
    ids.push(...String(e.props["aria-describedby"] ?? "").split(" "));
    if (ids.join("") === "") ids.length = 0;
  }
  return ids.map((id) => seen(byId(p.root, id))).join(" ");
}

// ------------------------------------------------------------------ buttons and links

/** The accessible name. */
export const nameOf = (el: El): string => String(el.props["aria-label"] ?? text(el));
/** The buttons and links in `el` with this visible text. */
export const buttons = (el: El | undefined, label: string): El[] =>
  el ? all(el, (e) => /^(a|button)$/.test(e.tag) && seen(e) === label) : [];
export function button(el: El | undefined, label: string): El {
  const [found] = buttons(el, label);
  if (!found) throw new Error(`no "${label}" in: ${seen(el)}`);
  return found;
}
export const isOff = (el: El): boolean => el.props.disabled === true || el.props.disabled === "";
/** The document a link opens. */
export function hrefOf(el: El | undefined, label: string): string {
  const link = buttons(el, label).find((e) => e.tag === "a");
  if (!link) throw new Error(`no link "${label}"`);
  return String(link.props.href);
}

// ------------------------------------------------------------------ the window

export const windows = (p: Page): El[] => all(p.root, (e) => e.props.role === "dialog");
export function windowOf(p: Page): El {
  const open = windows(p);
  expect(open, "one window is open").toHaveLength(1);
  return open[0] as El;
}
export const titleOf = (p: Page): string => {
  const d = windowOf(p);
  const id = d.props["aria-labelledby"];
  return id === undefined ? String(d.props["aria-label"] ?? "") : seen(byId(d, String(id)));
};
/** The element with the title; it takes the focus. */
export const titleEl = (p: Page): El | undefined =>
  byId(windowOf(p), String(windowOf(p).props["aria-labelledby"]));
/** The focus is on `el`. Compared here: a failing toBe would print the whole page. */
export const hasFocus = (p: Page, el: El | undefined): boolean =>
  el !== undefined && p.focused() === el;
/** Escape, or the close icon; nothing happens while they are off. */
export async function dismiss(p: Page): Promise<void> {
  const d = windowOf(p);
  if (d.props.closable === false || d.props.closeOnEscape === false) return;
  (d.props.onDismiss as () => void)();
  await p.draw();
}
/** The two ways out that aren't a button. */
export const canDismiss = (p: Page): [unknown, unknown] => {
  const { closable, closeOnEscape } = windowOf(p).props;
  return [closable, closeOnEscape];
};

/** What the status lines of the window say to a screen reader. */
export const statusOf = (p: Page): string =>
  all(windowOf(p), (e) => e.props.role === "status")
    .flatMap((e) => all(e, (x) => x.tag === "#text"))
    .map((x) => x.value)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();

/** The recorded details: label and value. */
export function detailList(d: El): Record<string, string> {
  const out: Record<string, string> = {};
  let label = "";
  for (const e of all(d, (x) => x.tag === "dt" || x.tag === "dd")) {
    if (e.tag === "dt") {
      label = seen(e);
      out[label] = "";
    } else out[label] = `${out[label]} ${seen(e)}`.trim();
  }
  return out;
}

export function question(p: Page, title: string): El {
  const d = windowOf(p);
  const found = all(d, (e) => e.props.role === "radiogroup").filter(
    (e) =>
      String(e.props["aria-labelledby"] ?? "")
        .split(" ")
        .map((id) => seen(byId(d, id)))
        .join(" ") === title,
  );
  expect(found, `the question "${title}"`).toHaveLength(1);
  return found[0] as El;
}
/** The questions in order, by title. */
export const questions = (p: Page): string[] => {
  const d = windowOf(p);
  return all(d, (e) => e.props.role === "radiogroup").map((e) =>
    seen(byId(d, String(e.props["aria-labelledby"]))),
  );
};
/** The field that belongs to the label with this text. */
export function field(el: El, label: string): El {
  const found = byTag(el, "label").filter((l) => seen(l) === label);
  expect(found, `one label "${label}"`).toHaveLength(1);
  const [l] = found as [El];
  const input = l.props.for ? byId(el, String(l.props.for)) : byTag(l, "input")[0];
  if (input?.tag !== "input") throw new Error(`the label "${label}" belongs to no field`);
  return input;
}
export const choices = (p: Page, title: string): string[] =>
  byTag(question(p, title), "label").map(seen);
export const selected = (p: Page, title: string): string[] =>
  choices(p, title).filter((c) => field(question(p, title), c).checked);
/** Select a radio button or checkbox by its label. */
async function select(p: Page, input: El): Promise<void> {
  input.checked = input.props.type === "checkbox" ? !input.checked : true;
  p.fire(input, "change");
  await p.settle();
}
export const choose = (p: Page, title: string, label: string): Promise<void> =>
  select(p, field(question(p, title), label));
export const tick = (p: Page, label: string): Promise<void> => select(p, field(windowOf(p), label));
/** Type a date and leave the field. */
export async function typeDate(p: Page, value: string): Promise<void> {
  const input = field(windowOf(p), T.T58);
  input.value = value;
  p.fire(input, "input");
  p.fire(input, "change");
  await p.draw();
  p.fire(input, "blur");
  await p.settle();
}
export const press = (p: Page, el: El | undefined, label: string): Promise<void> =>
  p.press(button(el, label));
/** Press a button of the window, and wait for the page. */
export const pressIn = (p: Page, label: string): Promise<void> => press(p, windowOf(p), label);
/** Press it, but don't wait for the answer of the server. */
export async function start(p: Page, el: El | undefined, label: string): Promise<void> {
  p.fire(button(el, label), "click");
  await p.draw();
}

// ------------------------------------------------------------------ the server

export interface Reply {
  status: number;
  body: unknown;
}
/** "network": no answer comes; a promise: the answer comes later. */
export type Answer = Reply | "network" | Promise<Reply>;
export const ok = (body: unknown): Reply => ({ status: 200, body });
export const refuses = (status: number, error: string, more = {}): Reply => ({
  status,
  body: { error, ...more },
});
/** An answer that the test gives when it wants. */
export function later(): { answer: Promise<Reply>; give(r: Reply): void } {
  let give: (r: Reply) => void = () => {};
  const answer = new Promise<Reply>((done) => {
    give = done;
  });
  return { answer, give: (r) => give(r) };
}
export interface Sent {
  method: string;
  path: string;
  body: unknown;
}
/** What the server says now; a test changes it as it goes. */
export interface World extends Omit<FilingOpts, "list"> {
  list: List | null;
  /** A function: another answer for each employee, by the path of the request. */
  details: Answer | ((path: string) => Answer);
  prints: Answer;
  given: Answer;
  /** The owner records their own copies, and takes that back. */
  own: Answer;
  back: Answer;
  sent: Sent[];
  /** The next answers with the list, in the order they are asked for; then `list` again. */
  slow: { list: List; until: Promise<void> }[];
}
/** Something that the test lets happen when it wants. */
export function gate(): { until: Promise<void>; open(): void } {
  let open = () => {};
  const until = new Promise<void>((done) => {
    open = done;
  });
  return { until, open: () => open() };
}
export const world = (list: List, over: Partial<World> = {}): World => ({
  list,
  details: ok(details(list.w2s[0]?.legalName ?? "")),
  prints: { status: 201, body: { printId: PRINT, corrected: false } },
  given: ok({ furnished: "paper", corrected: false }),
  own: ok({ id: OWN, corrected: false }),
  back: ok({ takenBack: true }),
  sent: [],
  slow: [],
  ...over,
});
/** The id of the print that the server answers with. */
export const PRINT = 4711;
/** The id of the record of the owner's own copies. */
export const OWN = 815;
const isList = (method: string, path: string): boolean =>
  method === "GET" && path.startsWith("/api/admin/annual-forms/w2?");
/** The answer to one request; the list may have to wait for its turn. */
async function answerTo(
  w: World,
  method: string,
  path: string,
  init: { body?: string },
): Promise<Answer> {
  const next = isList(method, path) ? w.slow.shift() : undefined;
  if (next) {
    await next.until;
    return filingServer({ ...w, list: next.list })(path, { method, ...init });
  }
  if (/\/as-filed\/prints\?/.test(path)) return w.prints;
  if (/\/as-filed\/given-on-paper\?/.test(path)) return w.given;
  if (/\/own-copy-given\/take-back\?/.test(path)) return w.back;
  if (/\/own-copy-given\?/.test(path)) return w.own;
  if (/\/as-filed\?/.test(path))
    return typeof w.details === "function" ? w.details(path) : w.details;
  return filingServer(w)(path, { method, ...init });
}
export const show = (pages: Pages, w: World): Promise<Page> =>
  pages.show(FILING_PAGE, {
    params: { id: "7" },
    fetch: async (path, { method, body }) => {
      w.sent.push({ method, path, body: body === undefined ? undefined : JSON.parse(body) });
      const answer = await answerTo(w, method, path, body === undefined ? {} : { body });
      if (answer === "network") throw new TypeError("Failed to fetch");
      return answer;
    },
  });
const base = (r: { employeeId: number }) => `/api/admin/annual-forms/w2/${r.employeeId}`;
export const urls = {
  details: (r: { employeeId: number }) => `${base(r)}/as-filed?year=2026`,
  prints: (r: { employeeId: number }) => `${base(r)}/as-filed/prints?year=2026`,
  given: (r: { employeeId: number }) => `${base(r)}/as-filed/given-on-paper?year=2026`,
  own: (r: { employeeId: number }) => `${base(r)}/own-copy-given?year=2026`,
  back: (r: { employeeId: number }) => `${base(r)}/own-copy-given/take-back?year=2026`,
  packet: (r: { employeeId: number }) => `${base(r)}/print-packet?year=2026`,
};
/** The link to the PDF of this print, whatever the order of its two parameters. */
export function isPrintLink(href: string, r: { employeeId: number }, print = PRINT): void {
  const url = new URL(href, "https://pay.example");
  expect(url.pathname).toBe(`${base(r)}/as-filed/print-packet`);
  expect(Object.fromEntries(url.searchParams)).toEqual({ year: "2026", print: String(print) });
}
export const posts = (w: World): Sent[] => w.sent.filter((s) => s.method === "POST");
export const listLoads = (w: World): number =>
  w.sent.filter((s) => isList(s.method, s.path)).length;

// ------------------------------------------------------------------ the data

export const ASK = ["same_figures", "no_other_state", "nothing_in_7_to_14", "nothing_in_18_to_20"];
export const ASK_LINES = [
  "same_figures",
  "state_lines_same",
  "no_other_state",
  "nothing_in_7_to_14",
  "nothing_in_18_to_20",
];
const place = (line1: string) => ({
  line1,
  city: "Austin",
  state: "TX",
  zip: "78701",
  country: "US",
});
/** F, by hand: 6.2% and 1.45% of 5,123.47 are 317.66 and 74.29. */
export const details = (legalName: string, over: Record<string, unknown> = {}) => ({
  revision: 3,
  corrected: false,
  ask: ASK,
  legalName,
  ssnMasked: "••••0017",
  einMasked: "••••4321",
  boxes: {
    box1Wages: "5123.47",
    box2FederalWithheld: "611.29",
    box3SsWages: "5123.47",
    box4SsTax: "317.66",
    box5MedicareWages: "5123.47",
    box6MedicareTax: "74.29",
  },
  stateLines: [] as unknown[],
  formCount: 1,
  employeeAddress: place("1 Test Way") as unknown,
  employer: { name: "Example Corp", address: place("9 Sample Street") as unknown },
  ...over,
});
export const stateLine = (
  state: string,
  numberMasked: string | null,
  box16: string,
  box17: string,
  form = 1,
) => ({ state, numberMasked, box16, box17, form });

type Over = Record<string, unknown>;
type Who = { employeeId: number; legalName: string };
/** An entry of `asFiled`; it can be printed, unless `over` has a reason. */
export const offer = ({ employeeId, legalName }: Who, over: Over = {}) => {
  const canPrint = !("reason" in over);
  return {
    employeeId,
    legalName,
    now: "differs",
    revision: 3,
    canPrint,
    ...(canPrint ? { corrected: false, ask: ASK } : {}),
    ...over,
  };
};
/** A confirmed print of the 15th; the first of its kind was on the 14th. */
export const print = (over: Over = {}) => ({
  print: { id: PRINT, on: "2027-01-15", earliest: "2027-01-14", corrected: false, ...over },
});
export const handed = ({ employeeId, legalName }: Who, over: Over = {}) => ({
  employeeId,
  legalName,
  noW2Now: false,
  on: "2027-01-20",
  corrected: false,
  differsNow: true,
  recordChanged: false,
  ...over,
});
export const differs = ({ employeeId }: Who, has: string | null, over: Over = {}) => ({
  employeeId,
  has,
  bounced: false,
  canReprint: false,
  ...over,
});
/** An entry of `ownCopy`: their own copies can be recorded. */
export const mayOwn = ({ employeeId, legalName }: Who, over: Over = {}) => ({
  employeeId,
  legalName,
  ask: ["own_copies_as_filed"],
  earliest: "2026-12-01",
  ...over,
});
/** An entry of `ownCopyGiven`: recorded for the 20th. */
export const ownGiven = ({ employeeId, legalName }: Who, over: Over = {}) => ({
  id: OWN,
  employeeId,
  legalName,
  on: "2027-01-20",
  corrected: false,
  now: "differs",
  recordChanged: false,
  canRecordAgain: true,
  ...over,
});
export const unsent = ({ employeeId, legalName }: Who, noW2Now = false) => ({
  employeeId,
  legalName,
  reason: "differs",
  noW2Now,
});
/** What the list of a filed year has besides the rows. */
export const listWith = (w2s: readonly Row[], over: Over = {}): List => ({
  w2s,
  notSent: [],
  recomputeSafe: false,
  asFiled: [],
  givenAsFiled: [],
  givenDiffers: [],
  ownCopy: [],
  ownCopyGiven: [],
  ...over,
});
const DIFFERS = { filedMismatch: "differs" };
/** On paper, nothing given yet; the W-2 of now differs from the filing. */
export function onPaper(name: string, offered: Over = {}, rowOver: Over = {}) {
  const r = row(name, { ...DIFFERS, ...rowOver });
  return { r, list: listWith([r], { asFiled: [offer(r, offered)] }) };
}
/** Agreed to online W-2s, not sent, and named in the note. */
export function online(name: string, offered: Over = {}, rowOver: Over = {}) {
  const r = row(name, { ...DIFFERS, consented: true, ...rowOver });
  return {
    r,
    list: listWith([r], { asFiled: [offer(r, offered)], notSent: [unsent(r)] }),
  };
}
/** Nobody has a row: no W-2 now. `named`: they are in the note. */
export function gone(people: readonly { name: string; over?: Over; named?: boolean }[]): List {
  const all_ = people.map((p) => ({ ...p, r: row(p.name) }));
  return listWith([], {
    asFiled: all_.map(({ r, over }) => offer(r, { now: "no_w2_now", ...over })),
    notSent: all_.filter((p) => p.named).map(({ r }) => unsent(r, true)),
  });
}

// ------------------------------------------------------------------ where things are

export const docs = (p: Page, name: string): El => cells(p, name).Documents as El;
/** The rows of the W-2 list, as cells: Employee, Checks, Delivery, Documents and the boxes. */
const listRows = (p: Page): El[][] =>
  byTag(p.root, "table")
    .filter((t) => seen(t).startsWith("Employee Checks Delivery"))
    .flatMap((t) => byTag(t, "tr").map((tr) => byTag(tr, "td")))
    .filter((row) => row.length > 1);
/** The page without the names' cells of the W-2 list: each button is there once. */
export function desktop(p: Page): El {
  const names = new Set(listRows(p).map(([name]) => name));
  const copy = (e: El): El => {
    const out = new El(e.tag, e.value);
    Object.assign(out, { props: e.props, style: e.style });
    out.children = e.children.filter((c) => !names.has(c)).map(copy);
    return out;
  };
  return copy(p.root);
}
/** P7: what stands under a name says all that Documents and Delivery say; and no id is there twice. */
export function copiesAgree(p: Page): void {
  for (const [name, , delivery, documents] of listRows(p)) {
    if (name === undefined || all(name, (e) => /^(a|button)$/.test(e.tag)).length === 0) continue;
    for (const cell of [delivery, documents])
      for (const e of cell ? all(cell, (x) => x.tag === "#text" && x.value.trim() !== "") : [])
        expect(text(name), "under the name").toContain(e.value.replace(/\s+/g, " ").trim());
  }
  const ids = all(p.root, (e) => e.props.id !== undefined).map((e) => String(e.props.id));
  expect(
    ids.filter((id, i) => ids.indexOf(id) !== i),
    "ids used twice",
  ).toEqual([]);
}
/** The message of the people who are in neither the list nor the note (T102). */
export function apart(p: Page): El | undefined {
  const h3 = byTag(p.root, "h3").find((e) => seen(e) === T.T102);
  for (let e: El | null = h3 ?? null; e; e = e.parent) if (e.props.role === "note") return e;
  return undefined;
}

/** Answer the two questions of the usual print. */
export async function answerAll(p: Page): Promise<void> {
  await choose(p, T.T20, T.T22);
  await choose(p, T.T25, T.T26);
}
/** Open the first window from the row, on a page of `w`. */
export async function openPrint(pages: Pages, w: World, name: string): Promise<Page> {
  const p = await show(pages, w);
  await press(p, docs(p, name), T.T1);
  return p;
}
export async function openMark(pages: Pages, w: World, name: string): Promise<Page> {
  const p = await show(pages, w);
  await press(p, docs(p, name), T.T3);
  return p;
}
export { pressable };
