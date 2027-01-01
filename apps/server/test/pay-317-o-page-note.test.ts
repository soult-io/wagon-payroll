/**
 * PAY-317 M2, tests 1, 23 and 34 — the note and the email to the owner: how to
 * record their own copies, and what they say about an employee with an older
 * W-2 that differed: never that they have none. The texts for everybody else,
 * word for word, are in pay-316-pr2-note-web.test.ts, pay-317-page-email.test.ts
 * and pay-303-a-texts.test.ts. Independent test author, fail-first; strings in
 * pay-317-o-page-copy.ts. The implementer may not edit this file. Synthetic data
 * only.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  emailParts,
  join,
  type Phase,
  PHASES,
  type Situation,
  subject,
  type Who,
  who,
} from "./pay-316-pr2-copy.js";
import { DAY, listOf, noteOf, showFiling, today } from "./pay-316-pr2-fixtures.js";
import { bodyOfMail } from "./pay-316-pr2-harness.js";
import { byTag, type El, openPages, type Page, type Pages, text } from "./pay-316-pr2-page.js";
import { T207, T216 } from "./pay-303-a-copy.js";
import * as O from "./pay-317-o-page-copy.js";
import * as T from "./pay-317-page-copy.js";
import { seen, times } from "./pay-317-page-driver.js";

let pages: Pages;
beforeAll(async () => {
  pages = await openPages();
});
afterAll(async () => pages.close());
afterEach(() => {
  vi.useRealTimers();
});

const [ANN, LEE, SAM] = ["Ann Online", "Lee Park", "Sam Ortiz"] as [string, string, string];
const BELOW = "next to their name in the list below";
const EACH = "next to each name in the list below";
const ON_PAGE = "on the W-2/W-3 page";
/** Refused, so they need the owner's own copies; `olderCopy`: a different W-2 is out. */
const refused = (name: string, more: Partial<Who> = {}): Who => ({
  name,
  reason: "differs",
  asFiled: "w2_identity_missing",
  ...more,
});
const older = (name: string, more: Partial<Who> = {}): Who =>
  refused(name, { olderCopy: true, ...more });

const note = async (s: Situation, phase: Phase = "before"): Promise<El> => {
  today(DAY[phase]);
  const p: Page = await showFiling(pages, { list: listOf(s) });
  const el = noteOf(p);
  if (!el) throw new Error("the page has no note");
  return el;
};
const steps = (el: El): string[][] => byTag(el, "ol").map((l) => byTag(l, "li").map(seen));

/** The email as it is sent. */
async function email(s: Situation, phase: Phase, reminder = false) {
  const { w2NotSent } = await import("@payroll/notifications");
  const employees = s.people.map(({ name, reason, asFiled, noW2Now, olderCopy }) => ({
    legalName: name,
    reason,
    noW2Now: noW2Now === true,
    ...(asFiled === undefined
      ? {}
      : {
          asFiled: {
            canPrint: asFiled === "print",
            ...(asFiled === "print" ? {} : { reason: asFiled }),
            ...(olderCopy ? { olderCopy } : {}),
          },
        }),
  }));
  const mail = w2NotSent(
    { companyName: "Example Corp", brandName: "Wagon Payroll", appUrl: "https://pay.example" },
    {
      employees: employees as Parameters<typeof w2NotSent>[1]["employees"],
      year: 2026,
      dueDate: "2027-02-01",
      recomputeSafe: false,
      daysLeft: { before: 7, on: 0, late: -1 }[phase],
      reminder,
    },
  );
  return { subject: mail.subject, body: bodyOfMail(mail.html), plain: mail.text };
}
const WHEN = { before: "due in 7 days", on: "due today", late: "1 day late" };

// ------------------------------------------------------------------ where the button is

describe("O. 23. the note says where to record the own copies", () => {
  it.each([
    ["one with a row", [refused(ANN)], BELOW],
    ["two with rows", [refused(ANN), refused(LEE)], EACH],
    [
      "one without a row",
      [refused(SAM, { noW2Now: true })],
      `under "${SAM}'s 2026 W-2" in this note`,
    ],
    [
      "two without a row",
      [refused(LEE, { noW2Now: true }), refused(SAM, { noW2Now: true })],
      "under each name in this note",
    ],
    [
      "one of each",
      [refused(ANN), refused(SAM, { noW2Now: true })],
      `${EACH}. For ${SAM}, the button is in this note`,
    ],
  ] as [string, Who[], string][])("%s", async (_n, people, at) => {
    const el = await note({ people });
    const step = `Then select Mark own copies as given ${at}. They leave this list, and we stop emailing you about them.`;
    const [list = []] = steps(el);
    // After "Give them the employee copies", before what to do when the W-2 was wrong.
    expect(list[2]).toBe(step);
    expect(list[1]).toMatch(/^Give (them|each of them) the employee copies/);
    expect(list).toHaveLength(4);
    const already = `If it matches the one you filed, select Mark own copies as given ${at}. They leave this list, and we stop emailing you about them.`;
    expect(text(el).endsWith(`${T.T86_BOLD} ${already}`)).toBe(true);
  });

  it("the EIN as filed isn't recorded: the same step", async () => {
    const [list = []] = steps(await note({ people: who("ein_not_recorded", ANN) }));
    expect(list[2]).toBe(T.T128(BELOW, "page"));
  });

  it("not in the filing: in the step for somebody SSA has a W-2 for", async () => {
    const [list = []] = steps(await note({ people: who("not_in_filing", LEE) }));
    expect(list[1]).toBe(
      `If there is, give them the employee copies (B, C and 2) with the same amounts and EIN you sent. Don't print one from this app. Then select Mark own copies as given ${BELOW}.`,
    );
  });

  it("can be printed: in the last step of the print, for details that don't match", async () => {
    const [list = []] = steps(await note({ people: who("differs", ANN) }));
    expect(list[3]).toBe(
      "If the details don't match the W-2 you filed, or you're not sure, don't print it. Give them your own copies (B, C and 2) of the W-2 you filed, then select Mark own copies as given. If you don't have any, contact support.",
    );
  });

  it("nothing says any more that it can't be recorded", async () => {
    const people = [refused(ANN), ...who("differs", LEE), ...who("not_in_filing", SAM)];
    expect(text(await note({ people }))).not.toMatch(
      /can.t record|this note stays|nothing more to do/,
    );
  });
});

describe.each(PHASES)("O. 1. the email, phase %s", (phase) => {
  it.each([
    ["one", [refused(ANN)], ON_PAGE],
    ["two", [refused(ANN), refused(LEE)], `${ON_PAGE} for each of them`],
  ] as [string, Who[], string][])(
    "%s: how to record, and until when it comes",
    async (_n, people, at) => {
      const { body } = await email({ people }, phase);
      expect(body).toBe(emailParts({ people }, phase).join(" "));
      expect(body).toContain(
        `Then select Mark own copies as given ${at}. They leave the list on that page, and we stop emailing you about them.`,
      );
      expect(body).toContain(
        `Already gave them your own copy? If it matches the one you filed, select Mark own copies as given ${at}. ${
          phase === "late"
            ? "They then leave the list on that page."
            : "Until you do, you may get this email again."
        }`,
      );
      expect(body).not.toMatch(/can.t record|nothing more to do/);
    },
  );
});

// ------------------------------------------------------------------ an older, different W-2

/** That they have no W-2, or were sent none. */
const HAS_NONE =
  /their 2026 W-2s?\b(?! (is|are) (here|ready))|that we sent it\b|that we sent them or\b/;

describe.each(PHASES)("O. 34. everybody has an older W-2, phase %s", (phase) => {
  const PEOPLE: [string, Who[]][] = [
    ["one", [older(ANN)]],
    ["two", [older(ANN), older(LEE)]],
  ];
  it.each(PEOPLE)("the note, %s", async (_n, people) => {
    const names = people.map((p) => p.name);
    const el = await note({ people }, phase);
    const shown = text(el);
    expect(seen(byTag(el, "h3")[0])).toBe(O.T131(names, phase));
    expect(times(el, O.T132(names))).toBe(1);
    expect(shown).not.toContain("at the latest");
    expect(shown).not.toMatch(HAS_NONE);
    // CORRECTED is written before the copies are given.
    const [list = []] = steps(el);
    expect(list[0]).toMatch(/^Find your own cop/);
    expect(list[1]).toBe(O.T133());
    expect(list[2]).toMatch(/^Give (them|each of them) the employee copies/);
    expect(list[3]).toBe(T.T128(people.length === 1 ? BELOW : EACH, "page"));
    const already = T.T86(people.length === 1 ? BELOW : EACH);
    expect(shown.endsWith(`${already} ${O.T134()}`)).toBe(true);
    expect(O.saysWrongly(O.T132(names) + O.T134())).toEqual([]);
  });

  it.each(PEOPLE)("the email, %s", async (_n, people) => {
    const names = people.map((p) => p.name);
    const one = names.length === 1;
    for (const reminder of [false, true]) {
      const { subject: line, body } = await email({ people }, phase, reminder);
      expect(line).toBe(subject(names.length, WHEN[phase], reminder));
      expect(body.startsWith(O.T135(names, phase))).toBe(true);
      const at = `${ON_PAGE}${one ? "" : " for each of them"}`;
      for (const part of [
        O.T132(names),
        O.T133(),
        T.T128(at, "email"),
        `${T.T87(phase, at)} ${O.T134()}`,
      ])
        expect(body.split(part), part).toHaveLength(2);
      expect(body.includes(O.T136(one))).toBe(phase === "late");
      expect(body).not.toContain("at the latest");
      expect(body).not.toMatch(HAS_NONE);
      expect(body).not.toContain("The W-2 is still owed");
    }
  });
});

describe("O. 34. only some have an older W-2", () => {
  const MIXES: [string, Who[], string[], string[], boolean][] = [
    ["one of each", [refused(ANN), older(LEE)], [ANN], [LEE], false],
    ["two and one", [refused(ANN), refused(LEE), older(SAM)], [ANN, LEE], [SAM], false],
    [
      "one of them isn't in the filing",
      [older(ANN), ...who("not_in_filing", LEE)],
      [LEE],
      [ANN],
      true,
    ],
    [
      "two of the others, one of them not in the filing",
      [...who("not_in_filing", ANN), refused(LEE), older(SAM)],
      [ANN, LEE],
      [SAM],
      true,
    ],
  ];
  it.each(MIXES)("%s: the note", async (_n, people, others, has, missing) => {
    const el = await note({ people });
    expect(seen(byTag(el, "h3")[0])).toBe(
      `Give ${people.length} employees their 2026 W-2s by February 1, 2027`,
    );
    expect(times(el, O.T132_MIX(others, has, missing))).toBe(1);
    expect(seen(el).endsWith(O.T134(has))).toBe(true);
  });

  it.each(MIXES)("%s: the email", async (_n, people, others, has, missing) => {
    const { body } = await email({ people }, "before");
    expect(body.startsWith(`Please give ${join(people.map((p) => p.name))} their 2026 W-2s`)).toBe(
      true,
    );
    expect(body.split(O.T132_MIX(others, has, missing))).toHaveLength(2);
    expect(body.split(O.T134(has))).toHaveLength(2);
  });

  it("two in one block, one with an older W-2: the step names her", async () => {
    const [list = []] = steps(await note({ people: [refused(ANN), older(LEE)] }));
    expect(list[1]).toBe(O.T133([LEE]));
  });

  it("can be printed: CORRECTED on the own copies, in the step for details that don't match", async () => {
    const people = [older(ANN, { asFiled: "print" })];
    const [list = []] = steps(await note({ people }));
    const last = list.find((s) => s.startsWith("If the details don't match"));
    expect(last).toContain(O.T133());
    expect(last).toContain("select Mark own copies as given");
  });

  it("late: the date that is over isn't said when everybody has one, and stays in a mix", async () => {
    const late = "They were due by February 1, 2027 at the latest.";
    expect(text(await note({ people: [older(ANN), older(LEE)] }, "late"))).not.toContain(late);
    expect(text(await note({ people: [refused(ANN), older(LEE)] }, "late"))).toContain(late);
  });
});

// ------------------------------------------------------------------ everybody is for support

describe("O. 45. everybody is for support", () => {
  const LEFT = "w2_revisions_differ" as const;
  const one: Situation = { people: [older(ANN, { asFiled: LEFT })] };

  it("with an older W-2: the note asks for support, and says which W-2 is missing", async () => {
    const el = await note(one);
    expect(seen(byTag(el, "h3")[0])).toBe(T207([ANN]));
    expect(times(el, O.T132([ANN]))).toBe(1);
    expect(text(el).endsWith(T216)).toBe(true);
    for (const other of [O.T131([ANN], "before"), O.T134(), T.T86(BELOW)])
      expect(text(el)).not.toContain(other);
  });

  it("the email: the same", async () => {
    const { subject: line, body } = await email(one, "late");
    expect(line).toBe("Example Corp — Contact support about 1 employee's 2026 W-2, 1 day late");
    expect(body.split(O.T132([ANN]))).toHaveLength(2);
    expect(body).toContain(T216);
    for (const other of [O.T135([ANN], "late"), O.T134(), O.T136(true), "Mark own copies as given"])
      expect(body).not.toContain(other);
  });

  it("guard: the email never compares the copies with the W-2 they had", async () => {
    for (const people of [one.people, [refused(LEE, { asFiled: LEFT })]])
      expect((await email({ people }, "before")).body).not.toContain(O.T218);
  });
});

it.each(PHASES)(
  "no text of the note or the email tells what the employee sees, phase %s",
  async (phase) => {
    for (const people of [[refused(ANN)], [older(ANN)], [refused(ANN), older(LEE)]]) {
      const shown = [text(await note({ people }, phase)), (await email({ people }, phase)).body];
      expect(shown.flatMap(O.saysWrongly).filter((s) => s !== "on time or late")).toEqual([]);
      expect(shown.join(" ")).toContain("Mark own copies as given");
    }
  },
);
