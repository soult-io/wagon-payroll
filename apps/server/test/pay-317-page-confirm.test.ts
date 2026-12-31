/**
 * PAY-317 M1, page — the first two windows of "Print W-2 as filed": compare and
 * confirm, then open and print (pay-317-m1-ux.md, 1.2, 1.3, 2.2, 2.3, 2.6, 2.7,
 * 3 and 4). Independent test author, fail-first: written against a051f7f2,
 * before the page. The page is really rendered (pay-316-pr2-page.ts); strings
 * in pay-317-page-copy.ts. The implementer may not edit this file. Synthetic
 * data only.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cells, DAY, today } from "./pay-316-pr2-fixtures.js";
import { all, byTag, type El, openPages, type Page, type Pages } from "./pay-316-pr2-page.js";
import * as T from "./pay-317-page-copy.js";
import {
  answerAll,
  ASK,
  ASK_LINES,
  button,
  buttons,
  canDismiss,
  choices,
  choose,
  described,
  detailList,
  details,
  dismiss,
  docs,
  field,
  hasFocus,
  hrefOf,
  inOrder,
  isOff,
  isPrintLink,
  later,
  listLoads,
  offer,
  ok,
  onPaper,
  openPrint,
  posts,
  press,
  pressIn,
  print,
  PRINT,
  question,
  questions,
  refuses,
  seen,
  selected,
  show,
  showsOnly,
  start,
  stateLine,
  statusOf,
  times,
  titleEl,
  titleOf,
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
type Over = Record<string, unknown>;
/** Pat's window, with these details. */
async function open(over: Over = {}, more: Parameters<typeof world>[1] = {}) {
  const { r, list } = onPaper(PAT);
  const w = world(list, { details: ok(details(PAT, over)), ...more });
  const p = await openPrint(pages, w, PAT);
  return { r, w, p };
}
const CA_BLANK = {
  ask: [...ASK_LINES, "blank_number:CA"],
  stateLines: [stateLine("CA", null, "5123.47", "187.31")],
};
const NO_EMPLOYER = { ask: [...ASK, "employer_same"] };
const Q_CA = T.T29("California", PAT);

describe("what the window shows", () => {
  it("the title, how to compare, the recorded details and the two questions", async () => {
    const { r, w, p } = await open();
    expect(w.sent.filter((s) => s.path.includes("/as-filed"))).toEqual([
      { method: "GET", path: urls.details(r), body: undefined },
    ]);
    expect(titleOf(p)).toBe(T.T11(PAT));
    const d = windowOf(p);
    inOrder(d, [T.T12(PAT), T.T13.name, T.T20, T.T18, T.T25, T.T46]);
    const { [T.T17.label]: address, ...rest } = detailList(d);
    expect(rest).toEqual({
      [T.T13.name]: PAT,
      [T.T13.ssn]: "••••0017",
      [T.T13.ein]: "••••4321",
      [T.T13.employer]: expect.stringMatching(/^Example Corp.*9 Sample Street.*Austin, TX 78701/),
      [T.T15[0] as string]: "$5,123.47",
      [T.T15[1] as string]: "$611.29",
      [T.T15[2] as string]: "$5,123.47",
      [T.T15[3] as string]: "$317.66",
      [T.T15[4] as string]: "$5,123.47",
      [T.T15[5] as string]: "$74.29",
      [T.T16.label]: T.T16.none,
    });
    expect(address).toMatch(/1 Test Way.*Austin, TX 78701/);
    expect(questions(p)).toEqual([T.T20, T.T25]);
    expect(choices(p, T.T20)).toEqual([T.T22, T.T23, T.T24]);
    expect(choices(p, T.T25)).toEqual([T.T26, T.T27, T.T24]);
    for (const q of [T.T20, T.T25]) expect(selected(p, q)).toEqual([]);
    for (const s of [T.T19(PAT), T.T28, T.T44, T.T45(PAT), T.T49]) expect(seen(d)).not.toContain(s);
    expect(isOff(button(d, T.T47))).toBe(false);
  });

  it("a zero amount shows as $0.00", async () => {
    const boxes = { ...details(PAT).boxes, box2FederalWithheld: "0.00" };
    const { p } = await open({ boxes });
    expect(detailList(windowOf(p))[T.T15[1] as string]).toBe("$0.00");
  });

  it("state lines: the masked number, no number, a short one, and which W-2 when there are several", async () => {
    const { p } = await open({
      ask: [...ASK_LINES, "blank_number:NY"],
      formCount: 2,
      stateLines: [
        stateLine("CA", "••••6789", "5123.47", "187.31"),
        stateLine("NY", null, "100.00", "0.00"),
        stateLine("OH", "••••42", "200.00", "3.10", 2),
      ],
    });
    const shown = detailList(windowOf(p))[T.T16.label] ?? "";
    const lines = [
      `W-2 #1: ${T.T16.line("California", "••••6789", "$5,123.47", "$187.31")}`,
      `W-2 #1: ${T.T16.line("New York", null, "$100.00", "$0.00")}`,
      `W-2 #2: ${T.T16.line("Ohio", "••••42", "$200.00", "$3.10")}`,
    ];
    expect(shown).toBe(lines.join(" "));
  });

  it("one W-2: the state line doesn't say which", async () => {
    const { p } = await open({
      ask: ASK_LINES,
      stateLines: [stateLine("CA", "••••6789", "5123.47", "187.31")],
    });
    expect(detailList(windowOf(p))[T.T16.label]).toBe(
      T.T16.line("California", "••••6789", "$5,123.47", "$187.31"),
    );
  });

  it("the dots of a mask are for the eye, also when fewer than four characters show", async () => {
    const { p } = await open({
      ask: ASK_LINES,
      stateLines: [stateLine("OH", "••••42", "200.00", "3.10")],
    });
    const dots = all(windowOf(p), (e) => e.tag === "#text" && e.value.includes("••••"));
    expect(dots.length).toBeGreaterThanOrEqual(3);
    for (const el of dots) {
      const hidden = [];
      for (let e: El | null = el; e; e = e.parent) hidden.push(String(e.props["aria-hidden"]));
      expect(hidden, el.value).toContain("true");
    }
  });

  it("no address on file: it says so, and the print can go on", async () => {
    const { p } = await open({ employeeAddress: null });
    expect(detailList(windowOf(p))[T.T17.label]).toBe(T.T17.none);
    expect(buttons(windowOf(p), T.T47)).toHaveLength(1);
  });

  it.each([
    ["without a state line", {}, [T.T21.figures, T.T21.noState]],
    [
      "with one",
      { ask: ASK_LINES, stateLines: [stateLine("CA", "••••6789", "1.00", "1.00")] },
      [T.T21.figures, T.T21.lines, T.T21.noOther],
    ],
  ] as [string, Over, string[]][])(
    "what the first question covers, %s, is a list that is read with it",
    async (_n, over, items) => {
      const { p } = await open(over);
      const d = windowOf(p);
      expect(byTag(d, "li").map(seen)).toEqual(items);
      for (const item of items) expect(described(p, question(p, T.T20))).toContain(item);
      const others = [T.T21.lines, T.T21.noOther, T.T21.noState].filter((s) => !items.includes(s));
      for (const s of others) expect(seen(d)).not.toContain(s);
    },
  );

  it("Maryland: why boxes 18 to 20 are empty", async () => {
    const { p } = await open({
      ask: ASK_LINES,
      stateLines: [stateLine("MD", "••••6789", "5123.47", "187.31")],
    });
    expect(described(p, question(p, T.T25))).toContain(T.T18);
    expect(described(p, question(p, T.T25))).toContain(T.T28);
  });

  it("CORRECTED: a warning before the details", async () => {
    const { p } = await open({ corrected: true });
    const d = windowOf(p);
    inOrder(d, [T.T12(PAT), T.T19(PAT), T.T13.name]);
    const message = all(d, (e) => e.props.severity === "warn");
    expect(message.map(seen)).toContain(T.T19(PAT));
  });

  it("the business name isn't known: it is asked, line by line, and isn't among the details", async () => {
    const { p } = await open(NO_EMPLOYER);
    const d = windowOf(p);
    expect(detailList(d)).not.toHaveProperty(T.T13.employer);
    expect(questions(p)).toEqual([T.T20, T.T25, T.T35]);
    expect(choices(p, T.T35)).toEqual([T.T37, T.T38, T.T24]);
    inOrder(d, [T.T25, T.T35, "Example Corp", "9 Sample Street", "Austin, TX 78701", T.T47]);
    const help = described(p, question(p, T.T35));
    for (const s of [T.T36, "Example Corp", "9 Sample Street"]) expect(help).toContain(s);
  });

  it("a state without a number: asked once per state, after the first two questions", async () => {
    const { p } = await open({
      ask: [...ASK_LINES, "blank_number:CA", "blank_number:NY", "employer_same"],
      formCount: 1,
      stateLines: [
        stateLine("CA", null, "5123.47", "187.31"),
        stateLine("NY", null, "100.00", "0.00"),
      ],
    });
    const ny = T.T29("New York", PAT);
    expect(questions(p)).toEqual([T.T20, T.T25, Q_CA, ny, T.T35]);
    for (const [q, state] of [
      [Q_CA, "California"],
      [ny, "New York"],
    ] as const) {
      expect(choices(p, q)).toEqual([T.T31, T.T32, T.T24]);
      expect(described(p, question(p, q))).toContain(T.T30(state));
    }
    // Tax was withheld for California, none for New York.
    await choose(p, Q_CA, T.T31);
    expect(seen(windowOf(p))).toContain(T.T33("California", PAT));
    expect(seen(windowOf(p))).not.toContain(T.T34("California"));
    await choose(p, ny, T.T31);
    expect(seen(windowOf(p))).toContain(T.T34("New York"));
    expect(seen(windowOf(p))).not.toContain(T.T33("New York", PAT));
  });

  it("every question is required and named, and every choice has its own label", async () => {
    const { p } = await open({ ...CA_BLANK, ask: [...CA_BLANK.ask, "employer_same"] });
    const d = windowOf(p);
    for (const q of questions(p)) {
      expect(String(question(p, q).props["aria-required"]), q).toBe("true");
      expect(question(p, q).props["aria-invalid"] ?? false, q).toBe(false);
      for (const c of choices(p, q)) expect(field(question(p, q), c).props.type).toBe("radio");
    }
    const ids = all(p.root, (e) => e.props.id !== undefined).map((e) => String(e.props.id));
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
    expect(all(d, (e) => e.props.role === "radiogroup")).toHaveLength(4);
  });
});

describe("the print needs every answer", () => {
  const CASES: [string, Over, [string, string][], string[]][] = [
    [
      "the usual print: two answers, all codes",
      {},
      [
        [T.T20, T.T22],
        [T.T25, T.T26],
      ],
      ASK,
    ],
    [
      "a state line, a blank number and the business name",
      { ...CA_BLANK, ask: [...CA_BLANK.ask, "employer_same"] },
      [
        [T.T20, T.T22],
        [T.T25, T.T26],
        [Q_CA, T.T31],
        [T.T35, T.T37],
      ],
      [...ASK_LINES, "blank_number:CA", "employer_same"],
    ],
  ];
  describe.each(CASES)("%s", (_n, over, answers, codes) => {
    it("the request has exactly the codes that were asked, and the revision that was shown", async () => {
      const { r, w, p } = await open({ ...over, revision: 5 });
      for (const [q, a] of answers) await choose(p, q, a);
      await pressIn(p, T.T47);
      expect(posts(w)).toEqual([
        {
          method: "POST",
          path: urls.prints(r),
          body: { revision: 5, confirmed: expect.any(Array), textVersion: 1 },
        },
      ]);
      const [{ body } = { body: {} }] = posts(w);
      const { confirmed } = body as { confirmed: string[] };
      expect([...confirmed].sort()).toEqual([...codes].sort());
    });

    it.each(answers.map(([q]) => q))("open: %s", async (left) => {
      const { w, p } = await open(over);
      for (const [q, a] of answers) if (q !== left) await choose(p, q, a);
      await pressIn(p, T.T47);
      expect(posts(w)).toEqual([]);
      expect(times(windowOf(p), T.T49)).toBe(1);
      const q = question(p, left);
      expect(String(q.props["aria-invalid"])).toBe("true");
      expect(described(p, q)).toMatch(new RegExp(`${T.T49.replace(".", "\\.")}$`));
      expect(hasFocus(p, field(q, choices(p, left)[0] as string)), "the focus").toBe(true);
      for (const [other] of answers.filter(([o]) => o !== left))
        expect(String(question(p, other).props["aria-invalid"] ?? false)).toBe("false");
      // Answering it takes the error away.
      await choose(p, left, answers.find(([o]) => o === left)?.[1] as string);
      expect(seen(windowOf(p))).not.toContain(T.T49);
    });
  });

  it("nothing answered: the focus goes to the first question", async () => {
    const { w, p } = await open();
    await pressIn(p, T.T47);
    expect(posts(w)).toEqual([]);
    expect(hasFocus(p, field(question(p, T.T20), T.T22)), "the focus").toBe(true);
  });
});

describe('"No" and "I\'m not sure" send nothing and say what to do', () => {
  const FULL = { ...CA_BLANK, ask: [...CA_BLANK.ask, "employer_same"] };
  const YES: [string, string][] = [
    [T.T20, T.T22],
    [T.T25, T.T26],
    [Q_CA, T.T31],
    [T.T35, T.T37],
  ];
  const NOT: [string, string, string][] = [
    [T.T20, T.T23, T.T39(PAT)],
    [T.T20, T.T24, T.T41],
    [T.T25, T.T27, T.T39(PAT)],
    [T.T25, T.T24, T.T41],
    [Q_CA, T.T32, T.T40("California", PAT)],
    [Q_CA, T.T24, T.T42("California")],
    [T.T35, T.T38, T.T43(PAT)],
    [T.T35, T.T24, T.T43(PAT)],
  ];
  it.each(NOT)("%s %s", async (q, a, guidance) => {
    const { w, p } = await open(FULL);
    for (const [other, yes] of YES) await choose(p, other, yes);
    const quiet = statusOf(p);
    await choose(p, q, a);
    const d = windowOf(p);
    // Under its question, before the next one; the ways out once, under the last one.
    const next = questions(p)[questions(p).indexOf(q) + 1];
    inOrder(d, [q, guidance, ...(next ? [next] : []), T.T44, T.T45(PAT), T.T55]);
    for (const s of [guidance, T.T44, T.T45(PAT)]) expect(times(d, s)).toBe(1);
    expect(buttons(d, T.T47)).toEqual([]);
    expect(buttons(d, T.T46)).toEqual([]);
    expect(buttons(d, T.T55)).toHaveLength(1);
    // A status line says that something appeared.
    expect(statusOf(p)).not.toBe("");
    expect(statusOf(p)).not.toBe(quiet);
    // Changing the answer brings the print back.
    await choose(p, q, YES.find(([o]) => o === q)?.[1] as string);
    expect(seen(windowOf(p))).not.toContain(guidance);
    expect(seen(windowOf(p))).not.toContain(T.T44);
    expect(buttons(windowOf(p), T.T47)).toHaveLength(1);
    await choose(p, q, a);
    await pressIn(p, T.T55);
    expect(windows(p)).toEqual([]);
    expect(posts(w)).toEqual([]);
    // The action stays for another try.
    expect(buttons(docs(p, PAT), T.T1).length).toBeGreaterThan(0);
  });

  it.each([T.T23, T.T24])(
    "%s after an open question was marked: no question asks for an answer any more",
    async (answer) => {
      const { p } = await open(FULL);
      await pressIn(p, T.T47);
      expect(times(windowOf(p), T.T49)).toBeGreaterThan(0);
      await choose(p, T.T20, answer);
      expect(times(windowOf(p), T.T49)).toBe(0);
      for (const q of questions(p)) {
        expect(String(question(p, q).props["aria-invalid"] ?? false), q).toBe("false");
        expect(described(p, question(p, q))).not.toContain(T.T49);
      }
    },
  );

  it("two answers that aren't yes: each has its guidance, the ways out show once", async () => {
    const { p } = await open();
    await choose(p, T.T20, T.T23);
    await choose(p, T.T25, T.T24);
    const d = windowOf(p);
    inOrder(d, [T.T20, T.T39(PAT), T.T25, T.T41, T.T44, T.T45(PAT)]);
    expect(times(d, T.T44)).toBe(1);
    expect(times(d, T.T45(PAT))).toBe(1);
  });

  it.each([
    ["on", true],
    ["late", false],
  ] as const)("more time can be asked for, phase %s: %s", async (phase, offered) => {
    today(DAY[phase]);
    const { p } = await open();
    await choose(p, T.T20, T.T24);
    expect(times(windowOf(p), T.T44)).toBe(1);
    expect(times(windowOf(p), T.T45(PAT))).toBe(offered ? 1 : 0);
  });
});

describe("open and print", () => {
  async function confirmed(over: Over = {}, answer: Over = {}) {
    const opened = await open(over, {
      prints: { status: 201, body: { printId: PRINT, corrected: false, ...answer } },
    });
    await answerAll(opened.p);
    await pressIn(opened.p, T.T47);
    return opened;
  }

  it.each(["before", "on", "late"] as const)("the steps, phase %s", async (phase) => {
    today(DAY[phase]);
    const { r, p } = await confirmed();
    expect(titleOf(p)).toBe(T.T50(PAT));
    const d = windowOf(p);
    const steps = T.T52(PAT, phase);
    expect(byTag(d, "ol").map((l) => byTag(l, "li").map(seen))).toEqual([steps]);
    showsOnly(d, [T.T50(PAT), T.T51, ...steps, T.T54, T.T99, T.T53, T.T55]);
    inOrder(d, [T.T51, ...steps, T.T54, T.T99]);
    isPrintLink(hrefOf(d, T.T53), r);
  });

  it("the PDF opens in a new tab, and the link says so to a screen reader", async () => {
    const { p } = await confirmed();
    const link = buttons(windowOf(p), T.T53).find((e) => e.tag === "a");
    expect(link?.props.target).toBe("_blank");
    expect(link?.props["aria-label"] ?? "").toBe("");
    const spoken = all(link as El, (e) => e.tag === "#text").map((e) => e.value.trim());
    expect(spoken.filter((s) => s !== "")).toEqual([T.T53, T.T53_SPOKEN]);
  });

  it.each([
    [true, 1],
    [false, 0],
  ])("CORRECTED is what the server decided: %s", async (corrected, n) => {
    const { p } = await confirmed({ corrected: !corrected }, { corrected });
    expect(times(windowOf(p), T.T19(PAT))).toBe(n);
  });

  it("the focus goes to the new title", async () => {
    const { p } = await confirmed();
    expect(hasFocus(p, titleEl(p)), "the focus").toBe(true);
    expect(seen(p.focused() ?? undefined)).toBe(T.T50(PAT));
    expect(String(titleEl(p)?.props.tabindex)).toBe("-1");
  });

  it("the window stays until it is closed; then the list is read again, and the row offers to mark it", async () => {
    const { r, w, p } = await confirmed();
    expect(listLoads(w)).toBe(1);
    const { print: printed } = print({ on: "2027-01-25", earliest: "2027-01-25" });
    w.list = { ...w.list, w2s: [r], asFiled: [offer(r, { print: printed })] } as never;
    await pressIn(p, T.T55);
    expect(windows(p)).toEqual([]);
    expect(listLoads(w)).toBe(2);
    expect(buttons(docs(p, PAT), T.T3).length).toBeGreaterThan(0);
    expect(p.focused()?.props["aria-label"]).toBe(T.T4(PAT));
    expect(p.toasts).toEqual([]);
  });
});

describe("refused", () => {
  const YEAR = { year: 2026 };
  const ON_OPENING: [T.Code, Over, string][] = [
    ["w2_identity_not_recorded", {}, ""],
    ["w2_identity_missing", {}, ""],
    ["w2_filed_unreadable", {}, ""],
    ["w2_revisions_differ", {}, ""],
    ["w2_changed_after_filing", {}, ""],
    ["w2_employer_not_known", {}, ""],
    ["w2_not_in_filing", {}, ""],
    ["w2_matches_filing", {}, ""],
    ["w2_already_given", {}, ""],
    ["w2_year_not_filed", {}, ""],
    ["form_not_available", YEAR, ""],
    ["w2_not_ready", { issues: ["given_copy_unreadable"] }, ""],
    ["w2_state_number_not_stored", { state: "NY" }, "New York"],
  ];
  /** The window says this and nothing else, and can only be closed; that reads the list again. */
  async function refused(p: Page, w: ReturnType<typeof world>, wanted: string): Promise<void> {
    const loads = listLoads(w);
    expect(titleOf(p)).toBe(T.T75);
    showsOnly(windowOf(p), [T.T75, wanted, T.T55]);
    const box = p.focused();
    expect(seen(box ?? undefined)).toContain(wanted.slice(0, 40));
    expect(String(box?.props.tabindex)).toBe("-1");
    await pressIn(p, T.T55);
    expect(windows(p)).toEqual([]);
    expect(listLoads(w)).toBe(loads + 1);
  }

  it.each(ON_OPENING)("on opening: %s", async (code, more, state) => {
    const { w, p } = await open({}, { details: refuses(409, code, more) });
    await refused(p, w, T.refusalInWindow(code, PAT, "before", state));
    expect(posts(w)).toEqual([]);
  });

  it.each([...ON_OPENING, ["w2_filed_changed", {}, ""] as [T.Code, Over, string]])(
    "on confirming: %s",
    async (code, more, state) => {
      const { w, p } = await open({}, { prints: refuses(409, code, more) });
      await answerAll(p);
      await pressIn(p, T.T47);
      expect(posts(w)).toHaveLength(1);
      await refused(p, w, T.refusalInWindow(code, PAT, "before", state));
    },
  );

  it("after the due date: no word about more time", async () => {
    today(DAY.late);
    const { w, p } = await open({}, { details: refuses(409, "w2_identity_missing") });
    await refused(p, w, T.refusalInWindow("w2_identity_missing", PAT, "late"));
  });

  it("our record changed while the window was open: the next try shows the new details, and asks again", async () => {
    const { w, p } = await open({}, { prints: refuses(409, "w2_filed_changed") });
    await answerAll(p);
    await pressIn(p, T.T47);
    await pressIn(p, T.T55);
    const boxes = { ...details(PAT).boxes, box1Wages: "6123.47" };
    w.details = ok(details(PAT, { revision: 4, boxes }));
    w.prints = { status: 201, body: { printId: PRINT, corrected: false } };
    await p.press(button(docs(p, PAT), T.T1));
    expect(detailList(windowOf(p))[T.T15[0] as string]).toBe("$6,123.47");
    for (const q of [T.T20, T.T25]) expect(selected(p, q)).toEqual([]);
    await answerAll(p);
    await pressIn(p, T.T47);
    expect(posts(w).at(-1)?.body).toMatchObject({ revision: 4 });
  });
});

describe("while it works, and when it fails", () => {
  it("opening: the title at once, no button to print yet, and the focus on the title", async () => {
    const { r, list } = onPaper(PAT);
    const { answer, give } = later();
    const w = world(list, { details: answer });
    const p = await show(pages, w);
    await start(p, docs(p, PAT), T.T1);
    expect(titleOf(p)).toBe(T.T11(PAT));
    expect(hasFocus(p, titleEl(p)), "the focus").toBe(true);
    expect(all(windowOf(p), (e) => e.props.skeleton === true).length).toBeGreaterThan(0);
    expect(buttons(windowOf(p), T.T47)).toEqual([]);
    give(ok(details(r.legalName)));
    await p.settle();
    expect(buttons(windowOf(p), T.T47)).toHaveLength(1);
    expect(hasFocus(p, titleEl(p)), "the focus").toBe(true);
  });

  it("confirming: the busy text, one request for a double click, and no way out until the answer", async () => {
    const { answer, give } = later();
    const { w, p } = await open({}, { prints: answer });
    await answerAll(p);
    await start(p, windowOf(p), T.T47);
    const d = windowOf(p);
    const busy = button(d, T.T48);
    expect(isOff(busy)).toBe(true);
    expect(() => p.fire(busy, "click")).toThrow(/disabled/);
    expect(isOff(button(d, T.T46))).toBe(true);
    expect(canDismiss(p)).toEqual([false, false]);
    await dismiss(p);
    expect(windows(p)).toHaveLength(1);
    expect(statusOf(p)).toContain(T.T48);
    give({ status: 201, body: { printId: PRINT, corrected: false } });
    await p.settle();
    expect(titleOf(p)).toBe(T.T50(PAT));
    expect(posts(w)).toHaveLength(1);
  });

  it.each([
    ["no connection", "network", T.T77],
    ["an error of the server", refuses(500, "internal_error"), T.T77],
    ["too many PDFs", refuses(429, "rate_limited"), T.T80],
  ] as const)("the details don't load, %s: try again", async (_n, details_, message) => {
    const { w, p } = await open({}, { details: details_ });
    const d = windowOf(p);
    expect(titleOf(p)).toBe(T.T11(PAT));
    showsOnly(d, [T.T11(PAT), message, T.T46, T.TRY_AGAIN]);
    expect(seen(p.focused() ?? undefined)).toContain(message);
    w.details = ok(details(PAT));
    await pressIn(p, T.TRY_AGAIN);
    expect(hasFocus(p, titleEl(p)), "the focus on the title").toBe(true);
    expect(seen(windowOf(p))).not.toContain(message);
    expect(questions(p)).toEqual([T.T20, T.T25]);
  });

  it.each([
    ["no connection", "network", T.T78],
    ["an error of the server", refuses(500, "internal_error"), T.T78],
    ["too many PDFs", refuses(429, "rate_limited"), T.T80],
  ] as const)("the PDF isn't made, %s: the answers stay", async (_n, prints, message) => {
    const { w, p } = await open({}, { prints });
    await answerAll(p);
    await pressIn(p, T.T47);
    const d = windowOf(p);
    expect(times(d, message)).toBe(1);
    expect(seen(p.focused() ?? undefined)).toContain(message);
    expect(selected(p, T.T20)).toEqual([T.T22]);
    expect(selected(p, T.T25)).toEqual([T.T26]);
    expect(p.toasts).toEqual([]);
    w.prints = { status: 201, body: { printId: PRINT, corrected: false } };
    await pressIn(p, T.T47);
    expect(titleOf(p)).toBe(T.T50(PAT));
    expect(posts(w)[1]).toEqual(posts(w)[0]);
  });

  it("the server asks a question that this page doesn't know: reload it, and nothing can be confirmed", async () => {
    const { w, p } = await open({ ask: [...ASK, "nothing_in_box_99"] });
    expect(times(windowOf(p), T.T105)).toBe(1);
    expect(buttons(windowOf(p), T.T47)).toEqual([]);
    expect(posts(w)).toEqual([]);
  });

  it("the page is older than the questions: reload it", async () => {
    const { p } = await open({}, { prints: refuses(400, "invalid_body") });
    await answerAll(p);
    await pressIn(p, T.T47);
    expect(times(windowOf(p), T.T105)).toBe(1);
    expect(seen(windowOf(p))).not.toContain(T.T78);
  });
});

describe("closing without a print", () => {
  /** The same button is in Documents and under the name; one of them is hidden at each width. */
  const PLACES = [
    ["Documents", "Employee"],
    ["Employee", "Documents"],
  ] as const;
  const KINDS = [
    ["print", T.T1, {}],
    ["mark", T.T3, print()],
  ] as const;
  const FOCUS = KINDS.flatMap(([kind, label, over]) =>
    PLACES.map(([from, to]) => [kind, from, to, label, over] as const),
  );
  it.each(FOCUS)(
    "%s, opened from %s, which is hidden meanwhile: the focus goes to the same button in %s",
    async (_n, from, to, label, over) => {
      const p = await show(pages, world(onPaper(PAT, over).list));
      const row = cells(p, PAT);
      const other = button(row[to], label);
      await press(p, row[from], label);
      (row[from] as El).style.display = "none";
      await pressIn(p, T.T46);
      expect(windows(p)).toEqual([]);
      expect(hasFocus(p, other), "the focus").toBe(true);
    },
  );
  it.each(KINDS)(
    "%s, both are hidden: the focus goes to the list's heading",
    async (_n, label, over) => {
      const p = await show(pages, world(onPaper(PAT, over).list));
      const row = cells(p, PAT);
      await press(p, row.Documents, label);
      for (const cell of [row.Documents, row.Employee]) (cell as El).style.display = "none";
      await pressIn(p, T.T46);
      expect(windows(p)).toEqual([]);
      expect(seen(p.focused() ?? undefined)).toBe("Employee W-2s");
    },
  );

  it.each([
    ["Cancel", (p: Page) => pressIn(p, T.T46)],
    ["Escape", (p: Page) => dismiss(p)],
  ] as const)("%s: the focus goes back to the button, and nothing is sent", async (_n, close) => {
    const { r, list } = onPaper(PAT);
    const w = world(list);
    const p = await show(pages, w);
    const opener = button(docs(p, PAT), T.T1);
    await p.press(opener);
    await choose(p, T.T20, T.T22);
    await close(p);
    await p.settle();
    expect(windows(p)).toEqual([]);
    expect(p.focused()?.props["aria-label"]).toBe(T.T2(r.legalName));
    expect(posts(w)).toEqual([]);
    // The answers are gone.
    await p.press(button(docs(p, PAT), T.T1));
    expect(selected(p, T.T20)).toEqual([]);
  });
});
