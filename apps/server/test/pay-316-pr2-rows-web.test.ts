/**
 * PAY-316 PR 2 — the W-2 list of a filed year: the rows of the employees who
 * were not sent their W-2, the rows of paper employees, the banners, and the
 * answer to "Mark given on paper" (contract B2 to B4, B6, B7 and G5; copy 1.4,
 * 5.5 and 6). payroll-calc-auditor, fail-first on cd998872. The page is really
 * rendered (pay-316-pr2-page.ts); strings in pay-316-pr2-copy.ts. The
 * implementer may not edit this file. Synthetic data only. "guard:" = green
 * before the change too.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BLOCKED,
  COMPARE,
  COMPARE_BEFORE_2026,
  PAPER_BREAK,
  PAPER_TAG,
  PENDING,
  type Reason,
  REFUSED,
  ROW,
  saysWrongly,
} from "./pay-316-pr2-copy.js";
import {
  cells,
  columnStyle,
  DAY,
  type List,
  listOf,
  noteOf,
  type Row,
  row,
  showFiling,
  tags,
  today,
} from "./pay-316-pr2-fixtures.js";
import {
  all,
  byId,
  byTag,
  byTestId,
  type El,
  openPages,
  type Page,
  type Pages,
  pressable,
  text,
} from "./pay-316-pr2-page.js";

import { T1, T5, T6, T73, T100, T110 } from "./pay-317-page-copy.js";
import { differs, listWith, offer, showsOnly } from "./pay-317-page-driver.js";

let pages: Pages;
beforeAll(async () => {
  pages = await openPages();
});
afterAll(async () => pages.close());
beforeEach(() => today(DAY.before));
afterEach(() => {
  vi.useRealTimers();
});

const DANA = "Dana Reyes";
const LEE = "Lee Park";
const PAT = "Pat Paper";
type Over = Record<string, unknown>;
/** Dana, electronic and named; `over` goes on her row, `extra` are more rows. */
const danaNamed = (reason: Reason, over: Over = {}, extra: Row[] = []): List =>
  listOf({ people: [{ name: DANA, reason }] }, { over, extra });
const show = (list: List, opts = {}): Promise<Page> => showFiling(pages, { list, ...opts });
const docsOf = (p: Page, name: string): El => cells(p, name).Documents as El;
/** The texts that `el`'s aria-describedby names. */
const described = (p: Page, el: El): string =>
  String(el.props["aria-describedby"] ?? "")
    .split(" ")
    .map((id) => text(byId(p.root, id)))
    .join(" ");

/** A print from before the change; the W-2 of now has other figures. */
const CHANGED: Over = {
  corrected: true,
  correctionToFurnish: true,
  furnished: "printed",
  furnishedOn: "2027-01-08",
};

describe("the row of an employee who was not sent their W-2", () => {
  const REASONS: Reason[] = ["differs", "ein_not_recorded", "not_in_filing"];
  const NO_PRINT: Reason[] = ["differs", "ein_not_recorded"];

  it.each(REASONS)("%s: Checks and Delivery", async (reason) => {
    const c = cells(await show(danaNamed(reason)), DANA);
    expect(text(c.Checks)).toBe(ROW.checks);
    expect(tags(c.Delivery)).toEqual([
      ["electronic", "secondary"],
      [ROW.tag, "warn"],
    ]);
    expect(text(c.Delivery)).toBe(`electronic ${ROW.nothing} ${ROW.tag}`);
    expect(all(c.Delivery as El, (e) => e.props.role === "status")).toEqual([]);
  });

  it.each([
    ["nothing on record", { furnished: "none" }, ROW.nothing],
    ["printed", { furnished: "printed", furnishedOn: "2027-01-08" }, ROW.printed("8 Jan 2027")],
    [
      "downloaded by the employee",
      { furnished: "online", furnishedOn: "2027-01-08" },
      ROW.downloaded("8 Jan 2027"),
    ],
    ["unknown", { furnished: "unknown", furnishedOn: "2027-01-08" }, ROW.unknown],
  ])("the status: %s", async (_n, over, status) => {
    const c = cells(await show(danaNamed("differs", over)), DANA);
    expect(text(c.Delivery)).toBe(`electronic ${status} ${ROW.tag}`);
  });

  it.each(NO_PRINT)(
    "%s: Copy D to compare, nothing to print or to mark, and the link",
    async (reason) => {
      const p = await show(danaNamed(reason));
      const docs = docsOf(p, DANA);
      expect(text(docs)).toBe(`Download Copy D ${ROW.D} ${ROW.link}`);
      const copyD = pressable(docs, "Download Copy D");
      expect(copyD.map((e) => e.tag).sort()).toEqual(["a", "button"]);
      expect(copyD.map((e) => described(p, e))).toEqual([ROW.D, ROW.D]);
    },
  );

  it("not in the filing: read the note first, then Copy D and Print packet", async () => {
    const p = await show(danaNamed("not_in_filing"));
    const docs = docsOf(p, DANA);
    expect(text(docs)).toBe(`${ROW.F} Download Copy D Print packet ${ROW.link}`);
    for (const label of ["Download Copy D", "Print packet"]) {
      expect(pressable(docs, label).map((e) => described(p, e))).toEqual([ROW.F, ROW.F]);
    }
  });

  it("not in the filing, and the EIN isn't recorded: the same, without the compare text", async () => {
    const p = await show({ ...danaNamed("not_in_filing"), einNotRecorded: true });
    expect(text(docsOf(p, DANA))).toBe(`${ROW.F} Download Copy D Print packet ${ROW.link}`);
  });

  it.each([
    ["a print would say CORRECTED", CHANGED],
    ["the corrected copy may not match (R2-2)", { employerCorrectionBlocked: true }],
    ["both", { ...CHANGED, employerCorrectionBlocked: true }],
  ] as [string, Over][])("not in the filing, and %s: no print", async (_n, over) => {
    const docs = text(docsOf(await show(danaNamed("not_in_filing", over)), DANA));
    for (const s of [ROW.corrected, "Download Copy D", ROW.link]) expect(docs).toContain(s);
    expect(docs).not.toMatch(/Print packet|Print corrected|Mark given/);
  });

  it.each(REASONS)(
    "%s: the link names the employee and moves the focus to the note",
    async (reason) => {
      const p = await show(danaNamed(reason));
      const [link, ...more] = pressable(docsOf(p, DANA), ROW.link);
      expect(more).toEqual([]);
      expect(link?.tag).toBe("a");
      expect(link?.props).toMatchObject({ href: "#w2-not-sent", "aria-label": ROW.linkName(DANA) });
      await p.press(link);
      expect(p.focused()?.tag).toBe("h3");
      expect(p.focused()?.props.id).toBe("w2-not-sent");
    },
  );

  it("other check tags stay", async () => {
    const issues = [{ code: "box4_off_rate", severity: "warn" }];
    const c = cells(await show(danaNamed("differs", { issues, employerNotKnown: true })), DANA);
    const labels = tags(c.Checks).map(([label]) => label);
    expect(labels).toEqual(
      expect.arrayContaining(["Check Social Security", "Check business name and address"]),
    );
    expect(text(c.Checks)).not.toContain("No problems found");
    expect(text(c.Delivery)).toContain(ROW.tag);
  });

  it.each(NO_PRINT)(
    "%s, and the W-2 changed after a print: none of the texts for people who got theirs",
    async (reason) => {
      const c = cells(await show(danaNamed(reason, CHANGED)), DANA);
      expect(text(c.Documents)).toBe(`Download Copy D ${ROW.D} ${ROW.link}`);
      expect(text(c.Delivery)).toBe(`electronic ${ROW.printed("8 Jan 2027")} ${ROW.tag}`);
    },
  );
});

describe("a named employee counts in no banner that says they got it", () => {
  const OWED = { ...CHANGED, employerCorrectionOwed: true };
  const STUCK = { ...OWED, employerCorrectionBlocked: true };
  /** Lee was given his W-2 online: the banners are for him. */
  const lee = (over: Over, reason?: Reason) =>
    row(LEE, {
      consented: true,
      ...(reason && { filedMismatch: reason }),
      ...over,
      furnished: "online",
    });
  const banner = async (list: List, id: string) => {
    const el = byTestId((await show(list)).root, id);
    return el && text(el);
  };

  it("the W-2 changed, EIN not recorded: gone when she is the only one, else without her", async () => {
    const id = "w2-paper-correction-banner";
    expect(await banner(danaNamed("ein_not_recorded", CHANGED), id)).toBeUndefined();
    const both = danaNamed("ein_not_recorded", CHANGED, [lee(CHANGED, "ein_not_recorded")]);
    expect(await banner(both, id)).toBe(
      "1 employee's 2026 W-2 changed after they got it. Don't give them a new copy from this app. We didn't record which EIN you filed with, so the EIN on it could be wrong. Contact support.",
    );
  });

  it.each([
    ["a corrected copy goes online", "w2-filed-correction-online", OWED],
    ["support must make the corrected copy", "w2-filed-correction-blocked", STUCK],
  ])("%s: gone when she is the only one, else as for him alone", async (_n, id, over) => {
    const him = await banner({ w2s: [lee(over)], notSent: [] }, id);
    expect(him, "his own banner").toBeTruthy();
    expect(await banner(danaNamed("differs", over), id)).toBeUndefined();
    expect(await banner(danaNamed("differs", over, [lee(over)]), id)).toBe(him);
  });

  it.each([
    ["ein_not_recorded", CHANGED],
    ["differs", CHANGED],
    ["differs", OWED],
    ["differs", STUCK],
    ["not_in_filing", CHANGED],
  ] as [Reason, Over][])(
    "%s %j: the page doesn't say both that they got it and that we have no record",
    async (reason, over) => {
      const shown = text((await show(danaNamed(reason, over))).root);
      expect(shown).toContain("We have no record that we sent it");
      expect(shown).not.toMatch(
        /after they got|W-2 changed: contact support|Corrected copy needed/,
      );
      expect(shown).not.toContain("Mark given on paper");
    },
  );
});

describe("paper employees of a filed year", () => {
  const paperRow = (reason?: Reason, over: Over = {}): List => {
    const r = row(PAT, { ...(reason && { filedMismatch: reason }), ...over });
    const given = over.furnished === "paper" || over.furnished === "online";
    return listWith([r], {
      einNotRecorded: reason === "ein_not_recorded",
      // PAY-317: a W-2 that differs is printed as it was filed, or somebody has one already.
      ...(reason === "ein_not_recorded" && {
        asFiled: [offer(r, { reason: "w2_identity_not_recorded", ordinary: true })],
      }),
      ...(reason === "differs" &&
        over.employerCorrectionBlocked !== true &&
        (given ? { givenDiffers: [differs(r, "unknown")] } : { asFiled: [offer(r)] })),
    });
  };
  const GIVEN = { corrected: true, furnished: "paper", furnishedOn: "2027-01-08" };

  // W2 and G5: the warning stands above the buttons, also for somebody who left electronic delivery.
  // PAY-317: the print as filed takes the place of the ordinary one.
  it.each([
    ["nothing given yet", {}],
    [
      "printed before, then left electronic delivery",
      { furnished: "printed", furnishedOn: "2027-01-08" },
    ],
  ])("differs, %s: the warning, and only the print as filed", async (_n, over) => {
    const p = await show(paperRow("differs", over));
    showsOnly(docsOf(p, PAT), [
      ...byTag(docsOf(p, PAT), "p")
        .map(text)
        .filter((t) => PENDING.PAPER_D.includes(t)),
      T5,
      T1,
      "Download Copy D",
      T6,
    ]);
    expect(noteOf(p)).toBeUndefined();
    expect(saysWrongly(PENDING.PAPER_D)).toEqual([]);
  });

  it.each([
    ["not_in_filing", false, PENDING.PAPER_F],
    ["not_in_filing", true, PENDING.PAPER_F], // X3
    ["ein_not_recorded", true, COMPARE], // T6
  ] as [Reason, boolean, string][])(
    "%s (EIN not recorded: %s): its warning comes first and is the only one, the buttons stay",
    async (reason, einNotRecorded, warning) => {
      const p = await show({ ...paperRow(reason), einNotRecorded });
      const docs = docsOf(p, PAT);
      expect(text(docs)).toBe(`${warning} Download Copy D Print packet`);
      expect(pressable(docs, "Print packet").map((e) => described(p, e))).toEqual([
        warning,
        warning,
      ]);
      expect(saysWrongly(warning)).toEqual([]);
    },
  );

  it.each([
    ["the EIN isn't recorded and the W-2 changed", "ein_not_recorded", {}],
    ["the corrected copy may not match", "differs", { employerCorrectionBlocked: true }],
  ] as [string, Reason, Over][])(
    "guard: %s: only the text that sends to support",
    async (_n, reason, over) => {
      const p = await show(paperRow(reason, { ...CHANGED, ...over }));
      expect(text(docsOf(p, PAT))).toBe("Download Copy D Don't print a new copy. Contact support.");
    },
  );

  const ALL: Reason[] = ["differs", "ein_not_recorded", "not_in_filing"];

  it.each(ALL)("G-3: %s: the tag in Checks; no note and no other status", async (reason) => {
    const p = await show(paperRow(reason));
    expect(noteOf(p)).toBeUndefined();
    const c = cells(p, PAT);
    expect(tags(c.Checks)).toEqual([[PAPER_TAG, "warn"]]);
    expect(text(c.Checks)).toBe(PAPER_TAG);
    expect(text(c.Delivery)).toBe("paper Not yet given");
  });

  it("already given on paper: PAY-317's tag instead", async () => {
    const c = cells(await show(paperRow("differs", GIVEN)), PAT);
    expect(tags(c.Checks)).toEqual([[T73, "warn"]]);
  });

  it("G-3: other check tags stay", async () => {
    const issues = [{ code: "box4_off_rate", severity: "warn" }];
    const c = cells(await show(paperRow("differs", { issues, employerNotKnown: true })), PAT);
    expect(
      tags(c.Checks)
        .map(([label]) => label)
        .sort(),
    ).toEqual([PAPER_TAG, "Check Social Security", "Check business name and address"].sort());
  });

  it.each([
    ["PAPER-D", "differs", PENDING.PAPER_D, PAPER_BREAK.D],
    ["PAPER-F", "not_in_filing", PENDING.PAPER_F, PAPER_BREAK.F],
  ] as [string, Reason, string, string][])(
    "G-4: %s: two paragraphs in a wide column",
    async (_n, reason, whole, second) => {
      const p = await show(paperRow(reason));
      const at = whole.indexOf(second);
      expect(at).toBeGreaterThan(0);
      const paragraphs = byTag(docsOf(p, PAT), "p").map(text);
      const first = paragraphs.indexOf(whole.slice(0, at).trim());
      expect(first).toBeGreaterThanOrEqual(0);
      expect(paragraphs[first + 1]).toBe(whole.slice(at));
      expect(columnStyle(p, "Documents")).toContain("min(24rem, 75vw)");
    },
  );

  it("guard: G-4: no paper text on the page: the column is not that wide", async () => {
    for (const list of [paperRow(), danaNamed("differs")]) {
      const p = await show(list);
      expect(columnStyle(p, "Documents")).toMatch(/rem/);
      expect(columnStyle(p, "Documents")).not.toContain("24rem");
    }
  });

  it("guard: a W-2 that matches: the two buttons and nothing else", async () => {
    const c = cells(await show(paperRow()), PAT);
    expect(text(c.Documents)).toBe("Download Copy D Print packet");
    expect(text(c.Checks)).toBe("No problems found");
  });

  it.each([
    ["not_in_filing", "Download Copy D Print packet", "No problems found"],
    // PAY-317, 1.8: they may have the filed one, and this one isn't printed.
    ["differs", `${T110(PAT)} Download Copy D ${ROW.D}`, T73],
  ] as [Reason, string, string][])(
    "an electronic employee who was given a W-2, %s",
    async (reason, documents, checks) => {
      const given = { consented: true, furnished: "online", furnishedOn: "2027-01-08" };
      const c = cells(await show(paperRow(reason, given)), PAT);
      expect(text(c.Documents)).toBe(documents);
      expect(text(c.Checks)).toBe(checks);
      expect(text(c.Delivery)).toBe("electronic Online since 8 Jan 2027");
      expect(tags(c.Delivery)).toEqual([["electronic", "success"]]);
    },
  );

  it.each([
    ["2026, not filed", 2026, false],
    ["2025, filed", 2025, true],
  ])("guard: %s: rows as before", async (_n, year, filed) => {
    today(`${year + 1}-01-25`);
    const w2s = [row(DANA, { consented: true }), row(PAT)];
    const p = await show({ w2s, notSent: [], recomputeSafe: false }, { year, filed });
    expect([DANA, PAT].map((n) => text(docsOf(p, n)))).toEqual([
      "Download Copy D Print packet",
      "Download Copy D Print packet",
    ]);
    expect(text(cells(p, DANA).Delivery)).toBe("electronic Not yet given");
  });
});

it("guard: W3: 2025, filed, the EIN isn't recorded: the compare text as before", async () => {
  today("2026-01-25");
  const list = { w2s: [row(PAT)], notSent: [], recomputeSafe: false, einNotRecorded: true };
  const c = cells(await show(list, { year: 2025 }), PAT);
  expect(text(c.Checks)).toBe("No problems found");
  const docs = text(c.Documents);
  expect(docs).toContain(COMPARE_BEFORE_2026);
  expect(docs).not.toContain(COMPARE);
  expect(docs).toContain("Print packet");
});

describe('"Mark given on paper" is refused, because the page is older than the change', () => {
  /** Dana's corrected copy is owed on paper as this page knows it; the server names her by now. */
  async function mark(error: string): Promise<Page> {
    const old = row(DANA, { corrected: true, correctionToFurnish: true });
    const markPaper = { status: 409, body: { error } };
    const p = await show({ w2s: [old], notSent: [] }, { markPaper });
    await p.press(pressable(docsOf(p, DANA), "Mark given on paper")[0]);
    await p.confirms[0]?.accept?.();
    await p.settle();
    return p;
  }

  it("the message says what to do and stays until it is closed", async () => {
    const { toasts } = await mark("w2_not_as_filed");
    expect(toasts).toHaveLength(1);
    expect(toasts[0]).toMatchObject({ summary: REFUSED.summary, detail: REFUSED.detail(DANA) });
    expect(toasts[0]?.life).toBeUndefined();
  });

  it("guard: another refusal: as before, for five seconds", async () => {
    expect((await mark("w2_not_ready")).toasts).toEqual([
      { severity: "error", summary: REFUSED.summary, detail: "Request failed (409)", life: 5000 },
    ]);
  });
});

describe('W8: "Mark handed on paper" in the list of former employees is refused', () => {
  async function markHanded(error: string): Promise<Page> {
    const former = {
      employeeId: 77,
      legalName: DANA,
      terminationDate: "2027-01-20",
      accessThrough: "2027-10-15",
      signIn: "can_sign_in",
      paperHandedOn: null,
    };
    const p = await show(
      { w2s: [row(PAT)], notSent: [], formerEmployeeAccess: [former] },
      { markPaper: { status: 409, body: { error } } },
    );
    await p.press(pressable(p.root, "Mark handed on paper")[0]);
    await p.confirms[0]?.accept?.();
    await p.settle();
    return p;
  }

  it("the same message, and it stays until it is closed", async () => {
    const { toasts } = await markHanded("w2_not_as_filed");
    expect(toasts).toHaveLength(1);
    expect(toasts[0]).toMatchObject({ summary: REFUSED.summary, detail: REFUSED.detail(DANA) });
    expect(toasts[0]?.life).toBeUndefined();
  });

  it("guard: another refusal: as before", async () => {
    expect((await markHanded("w2_not_ready")).toasts).toEqual([
      {
        severity: "error",
        summary: "Could not mark the W-2 as handed",
        detail: "Request failed (409)",
        life: 5000,
      },
    ]);
  });
});

describe("R2-3: the saved copy of a W-2 can't be read", () => {
  const COPY = { code: "given_copy_unreadable", severity: "block" };
  const docs = async (issues: object[], filed: boolean) => {
    const list = { w2s: [row(LEE, { blocked: true, issues })], notSent: [] };
    return docsOf(await show(list, { filed }), LEE);
  };
  it.each([true, false])("filed: %s: Copy D stays next to the hold text", async (filed) => {
    const cell = await docs([COPY], filed);
    expect(text(cell)).toContain("On hold – see above");
    expect(
      pressable(cell, "Download Copy D")
        .map((e) => e.tag)
        .sort(),
    ).toEqual(["a", "button"]);
    expect(text(cell)).not.toMatch(/Print|Mark given/);
  });
  it("a warning beside it changes nothing", async () => {
    const cell = await docs([{ code: "box4_off_rate", severity: "warn" }, COPY], true);
    expect(pressable(cell, "Download Copy D")).toHaveLength(2);
  });
  it.each([true, false])(
    "guard: filed: %s: another hold too: only the hold text",
    async (filed) => {
      const ssn = { code: "ssn_unreadable", severity: "block" };
      expect(text(await docs([COPY, ssn], filed))).toBe("On hold – see above");
      expect(text(await docs([ssn], filed))).toBe("On hold – see above");
    },
  );
});

describe("a W-2 of the year is on hold", () => {
  const held = row(LEE, {
    blocked: true,
    issues: [{ code: "ssn_unreadable", severity: "block" }],
  });
  const banner = (p: Page) => text(byTestId(p.root, "w2-blocked-banner"));

  it.each(["before", "on", "late"] as const)("2026, filed, phase %s", async (phase) => {
    today(DAY[phase]);
    const shown = banner(await show({ w2s: [held], notSent: [] }));
    expect(shown).toBe(BLOCKED);
    expect(saysWrongly(shown)).toEqual([]);
  });

  it.each([
    ["2026, not filed", 2026, false, "February 1, 2027"],
    ["2025, filed", 2025, true, "February 2, 2026"],
    ["2025, not filed", 2025, false, "February 2, 2026"],
  ])("guard: %s: as before", async (_n, year, filed, due) => {
    today(`${year + 1}-01-25`);
    expect(banner(await show({ w2s: [held], notSent: [] }, { year, filed }))).toBe(
      `Some ${year} W-2s are on hold. You'll find them under "W-2s that need attention" below. Until every one is fixed, you can't download the W-3 or record this filing, so don't file yet. You can still print and hand out any ${year} W-2 that isn't on hold. They're due to employees by ${due}. Employees already got the "your W-2 is ready" email for ${year}. Anyone whose W-2 is on hold can't download it until it's fixed, so fix the items below soon.`,
    );
  });

  describe("W4: the whole year is on hold, filed: contact support first, with the one exception (PAY-317, T100)", () => {
    const TOLD = `Employees already got the "your W-2 is ready" email for 2026`;
    const WAIT = `Some 2026 W-2s are on hold. You'll find them under "W-2s that need attention" below. Until every one is fixed, you can't download the W-3 or record this filing. Don't file yet, and contact support before you hand out any 2026 W-2s. ${T100} ${TOLD}. Anyone whose W-2 is on hold can't download it until it's fixed, so fix the items below soon.`;
    const YEAR_ONLY = `The California tax on your 2026 W-2s doesn't match your issued pay runs. Until that's fixed, you can't download the W-3 or record this filing. Each W-2 can still be downloaded, but don't file or hand out 2026 W-2s yet. ${T100} You'll find the details under "W-2s that need attention" below. ${TOLD} and can still download their W-2s, so contact support soon.`;
    const yearIssues = [{ code: "reconciliation_mismatch", severity: "block", state: "CA" }];

    it.each([
      ["a state's tax doesn't match, and a W-2 is on hold too", [held], { yearIssues }, WAIT],
      ["a state's tax doesn't match", [row(PAT)], { yearIssues }, YEAR_ONLY],
      ["the form isn't in the app, and a W-2 is on hold", [held], { formAvailable: false }, WAIT],
    ] as [string, Row[], Over, string][])("%s", async (_n, w2s, over, want) => {
      expect(banner(await show({ w2s, notSent: [], ...over }))).toBe(want);
    });
  });

  it("with somebody who is not sent theirs: the banner and the note", async () => {
    const p = await show(danaNamed("differs", {}, [held]));
    expect(banner(p)).toBe(BLOCKED);
    expect(noteOf(p)).toBeDefined();
  });
});
