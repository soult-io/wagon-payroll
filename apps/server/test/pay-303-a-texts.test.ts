/**
 * PAY-303, part A — what the owner reads about a filed year's record that was
 * recomputed: the "Recompute worksheet" window before saving, the text about an
 * employee who has a W-2, and the note and the email when everybody in them is
 * for support. The page is really rendered (pay-316-pr2-page.ts); the strings
 * are typed out in pay-303-a-copy.ts.
 * Independent test author. The implementer may not edit this file. Synthetic
 * data only. "guard:" = holds without the change too.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { recompute } from "./pay-236-harness.js";
import { clearMail } from "./pay-295-harness.js";
import {
  RETURN_TEXT,
  T200,
  T201,
  T202,
  T203,
  T204,
  T206,
  T206_FAILED,
  T207,
  T208,
  T209,
  T210,
  T215,
  T216,
  T217,
} from "./pay-303-a-copy.js";
import { addRuns, fileIt, goTo, JUNE } from "./pay-316-harness.js";
import {
  emailParts,
  heading,
  noteText,
  PHASES,
  type Situation,
  type Who,
  who,
} from "./pay-316-pr2-copy.js";
import {
  DAY,
  FILING_PAGE,
  filingServer,
  listOf,
  noteOf,
  row,
  showFiling,
  today,
} from "./pay-316-pr2-fixtures.js";
import { bodyOfMail, mailsOfA, send } from "./pay-316-pr2-harness.js";
import {
  all,
  byTestId,
  type El,
  openPages,
  type Page,
  type Pages,
  text,
} from "./pay-316-pr2-page.js";
import { ann, boot317, type Env317, reset317 } from "./pay-317-harness.js";
import {
  button,
  described,
  differs,
  docs,
  inOrder,
  later,
  listWith,
  type Reply,
  seen,
  show,
  times,
  windowOf,
  world,
} from "./pay-317-page-driver.js";

let pages: Pages;
beforeAll(async () => {
  pages = await openPages();
});
afterAll(async () => pages.close());

const ANN = "Ann Online";
const LEE = "Lee Park";
const LEFT = "w2_revisions_differ";
const GOT = "w2_changed_after_filing";

describe('PAY-303 A. the "Recompute worksheet" window', () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  const SAVE = /^Recompute Forms? /;
  const FIRST_TEXT = "Recalculates the worksheet from issued pay runs and current settings";
  const same = { beforeWorksheet: null, afterWorksheet: null, beforeHash: "a", afterHash: "a" };

  async function opened(
    o: { formType?: string; year?: number; quarter?: number; preview?: Promise<Reply> } = {},
  ): Promise<Page> {
    const { formType = "w2_w3", year = 2026, quarter = 0 } = o;
    today("2027-01-15");
    const answer = filingServer({ list: listWith([row(ANN)]), year });
    const p = await pages.show(FILING_PAGE, {
      params: { id: "7" },
      fetch: async (path, init) => {
        if (path.endsWith("/recompute")) return o.preview ?? { status: 200, body: same };
        const got = await answer(path, init);
        const body = got.body as { filing?: object };
        if (body.filing === undefined) return got;
        return { ...got, body: { ...body, filing: { ...body.filing, formType, quarter } } };
      },
    });
    p.fire(button(p.root, "Recompute worksheet"), "click");
    if (o.preview === undefined) await p.settle();
    else await p.draw();
    return p;
  }
  function messageOf(p: Page): El {
    const [found] = all(windowOf(p), (e) => e.props.role === "note" && seen(e).includes(T200));
    expect(found, "the warning").toBeDefined();
    return found as El;
  }
  const saveButton = (p: Page): El | undefined =>
    all(windowOf(p), (e) => e.tag === "button" && SAVE.test(seen(e)))[0];

  it("W-2/W-3 of 2026: the warning, its first line in bold, and nothing about Form 941-X", async () => {
    const p = await opened();
    const message = messageOf(p);
    expect(seen(message)).toBe([T200, T201, T202, T203, T204].join(" "));
    expect(all(message, (e) => e.tag === "strong").map(seen)).toEqual([T200]);
    expect(message.props).toMatchObject({ severity: "warn", "aria-live": "off" });
    expect(String(message.props.class)).toMatch(/\bdark-text\b/);
    inOrder(windowOf(p), [FIRST_TEXT, T200, "Reason (required", "This rewrites the saved"]);
    expect(seen(windowOf(p))).not.toContain("941-X");
    expect(seen(windowOf(p))).not.toContain(T215);
  });

  it("the button that saves is described by it", async () => {
    const p = await opened();
    expect(described(p, saveButton(p))).toContain([T200, T201].join(" "));
  });

  it("it is there while the preview loads, and when no figure changes", async () => {
    const wait = later();
    const p = await opened({ preview: wait.answer });
    const atOnce = times(windowOf(p), T200);
    wait.give({ status: 200, body: same });
    await p.settle();
    expect(seen(windowOf(p))).toContain("No figures change.");
    expect([atOnce, times(windowOf(p), T200)]).toEqual([1, 1]);
  });

  it("W-2/W-3 of 2025: its own paragraph", async () => {
    const p = await opened({ year: 2025 });
    expect(times(windowOf(p), T215)).toBe(1);
    for (const other of [T200, "941-X"]) expect(seen(windowOf(p))).not.toContain(other);
  });

  it.each([
    ["Form 941", "941", 3],
    ["Form 940", "940", 0],
  ])("guard: %s: the paragraph about the return", async (_n, formType, quarter) => {
    const p = await opened({ formType, quarter });
    expect(times(windowOf(p), RETURN_TEXT)).toBe(1);
    for (const other of [T200, "W-2c"]) expect(seen(windowOf(p))).not.toContain(other);
  });
});

describe("PAY-303 A. somebody who has a W-2, and our record was changed", () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  /** With `failed`: Ann's email failed on January 13; 30 days after it is February 12. */
  async function open(day: string, failed: boolean): Promise<Page> {
    today(day);
    const given = { consented: true, furnished: "online", furnishedOn: "2027-01-08" };
    const her = row(ANN, { filedMismatch: "differs", ...given });
    const notice = {
      employeeId: her.employeeId,
      legalName: ANN,
      failedOn: "2027-01-13",
      canPrint: false,
    };
    const list = listWith([her], {
      givenDiffers: [differs(her, "filed", { bounced: failed, recordChanged: true })],
      undeliveredNotices: failed ? [notice] : [],
    });
    return show(pages, world(list));
  }

  it("her row: no new W-2, and support", async () => {
    const p = await open("2027-01-15", false);
    expect(times(docs(p, ANN), T206(ANN))).toBe(1);
    expect(seen(p.root)).not.toContain("Contact support before you give them a W-2.");
  });

  it.each([
    ["the 30th day after her email failed", "2027-02-12", false],
    ["the day after that", "2027-02-13", true],
  ])("%s: the message, and the row", async (_n, day, isOver) => {
    const p = await open(day, true);
    const message = byTestId(p.root, "w2-undelivered-notices");
    expect(times(message, T206_FAILED(ANN, "January 13, 2027", isOver))).toBe(1);
    expect(times(docs(p, ANN), T206(ANN))).toBe(1);
  });
});

const person = (name: string, asFiled: NonNullable<Who["asFiled"]>): Who => ({
  name,
  reason: "differs",
  asFiled,
});
const ONLY_SUPPORT: [string, Situation][] = [
  ["one whose record was changed", { people: [person(ANN, LEFT)] }],
  ["one who got another W-2", { people: [person(ANN, GOT)] }],
  ["two whose record was changed", { people: [person(ANN, LEFT), person(LEE, LEFT)] }],
  ["one of each", { people: [person(ANN, GOT), person(LEE, LEFT)] }],
];
/** What asks the owner to give out a W-2 now. */
const GIVE_NOW = /Give (them|Ann|\d)|Please give|Paper is fine|Still give it|nothing more to do/;

/** The email as it is sent. */
async function rendered(s: Situation, daysLeft: number, reminder: boolean) {
  const { w2NotSent } = await import("@payroll/notifications");
  const employees = s.people.map(({ name, reason, asFiled }) => ({
    legalName: name,
    reason,
    noW2Now: false,
    ...(asFiled === undefined || asFiled === "print"
      ? {}
      : { asFiled: { canPrint: false, reason: asFiled } }),
  }));
  return w2NotSent(
    { companyName: "Example Corp", brandName: "Wagon Payroll", appUrl: "https://pay.example" },
    {
      employees: employees as Parameters<typeof w2NotSent>[1]["employees"],
      year: 2026,
      dueDate: "2027-02-01",
      recomputeSafe: false,
      daysLeft,
      reminder,
    },
  );
}

describe.each(PHASES)("PAY-303 A. everybody is for support, phase %s", (phase) => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each(ONLY_SUPPORT)("the note, word for word: %s", async (_n, s) => {
    today(DAY[phase]);
    const names = s.people.map((p) => p.name);
    const one = names.length === 1;
    const got = s.people.some((p) => p.asFiled === GOT);
    const shown = text(noteOf(await showFiling(pages, { list: listOf(s) })));
    expect(shown).toBe(noteText(s, phase));
    expect(shown.startsWith(T207(names))).toBe(true);
    expect(shown).toContain(T208(one, phase));
    expect(shown.includes(T217(one))).toBe(got);
    expect(shown.endsWith(T216)).toBe(true);
    expect(shown).not.toMatch(GIVE_NOW);
  });

  it.each(ONLY_SUPPORT)("the email, word for word: %s", async (_n, s) => {
    const daysLeft = { before: 7, on: 0, late: -1 }[phase];
    const when = { before: "due in 7 days", on: "due today", late: "1 day late" }[phase];
    const names = s.people.map((p) => p.name);
    for (const reminder of [false, true]) {
      const mail = await rendered(s, daysLeft, reminder);
      const body = bodyOfMail(mail.html);
      expect(mail.subject).toBe(T210(names.length, when, reminder));
      expect(body).toBe(emailParts(s, phase).join(" "));
      expect(body.startsWith(T209(names, phase))).toBe(true);
      expect(body).not.toMatch(GIVE_NOW);
    }
  });
});

describe("PAY-303 A. somebody else is in it too", () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  const MIXED: Situation = { people: [person(ANN, LEFT), ...who("not_in_filing", LEE)] };

  it("guard: the note keeps its heading and what follows it", async () => {
    today(DAY.before);
    const shown = text(noteOf(await showFiling(pages, { list: listOf(MIXED) })));
    expect(heading(MIXED, "before")).toBe("Give 2 employees their 2026 W-2s by February 1, 2027");
    expect(shown.startsWith(heading(MIXED, "before"))).toBe(true);
    expect(shown).toContain("Paper is fine");
    expect(shown).not.toContain("Contact support about");
  });

  it("the note and the email, word for word, with the reason for the one for support", async () => {
    today(DAY.before);
    const shown = text(noteOf(await showFiling(pages, { list: listOf(MIXED) })));
    expect(shown).toBe(noteText(MIXED, "before"));
    const mail = await rendered(MIXED, 7, false);
    expect(mail.subject).toBe("Example Corp — Give 2 employees their 2026 W-2s, due in 7 days");
    expect(bodyOfMail(mail.html)).toBe(emailParts(MIXED, "before").join(" "));
  });
});

describe("PAY-303 A. with the real server", () => {
  let env: Env317;
  beforeAll(async () => {
    env = await boot317();
  }, 180_000);
  afterAll(async () => env.close());
  beforeEach(async () => reset317(env));

  it("given nothing, and a recompute stored other pay: the email to the owner", async () => {
    const p = await ann(env);
    const id = await fileIt(env);
    await goTo(env, 14);
    await addRuns(env, p, [JUNE]);
    await recompute(env as never, id);
    await clearMail(env);
    await send(env, DAY.before);
    const mails = await mailsOfA(env);
    expect(mails.map((m) => m.subject)).toEqual([T210(1, "due in 7 days")]);
    expect(bodyOfMail(mails[0]?.bodyHtml ?? "")).toBe(
      emailParts({ people: [person(p.name, LEFT)] }, "before").join(" "),
    );
  });
});
