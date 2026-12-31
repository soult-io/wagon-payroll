/**
 * PAY-304 item 2: web copy and conditions of the questions about the W-2s as
 * filed, of the message after recording them, and of the texts about a filed
 * year. Expected strings are typed out from section 9 of the final copy file,
 * never imported. The web app has no test runner, so its pure lib is tested
 * here; the page is tested in e2e/tests/filing-questions.spec.ts. A name that
 * starts with "guard:" marks a text that must stay as it is.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ROOT } from "./pay-222-harness.js";

type Questions = typeof import("../../web/src/lib/filing-questions.js");
type NotRecordedCopy = typeof import("../../web/src/lib/ein-not-recorded-copy.js");
type FiledEin = typeof import("../../web/src/lib/filed-ein-copy.js");
type StateIds = typeof import("../../web/src/lib/state-id-copy.js");
type Release = typeof import("../../web/src/lib/w2-state-release.js");
type Issues = typeof import("../../web/src/lib/w2-issues.js");

type BoxB = "on_file" | "none" | "other" | "unsure";
type Box15 = "ein" | "blank" | "other" | "unsure";
type State = "IL" | "NY";
type Answered = Partial<Record<string, Box15>>;
type Sent = NonNullable<ReturnType<Questions["sentAnswers"]>>;

const load = (name: string) => import(resolve(ROOT, `apps/web/src/lib/${name}.ts`));

/** A module that may not exist yet: each test that uses it then fails by itself, and says why. */
async function loadNew<T extends object>(name: string): Promise<{ lib: T }> {
  const file = `apps/web/src/lib/${name}.ts`;
  let real: Record<string | symbol, unknown> = {};
  let problem = "";
  try {
    real = await load(name);
  } catch (err) {
    problem = `${file} can't be loaded: ${String(err)}`;
  }
  const lib = new Proxy({} as T, {
    get(_target, key) {
      if (problem) throw new Error(problem);
      if (!(key in real)) throw new Error(`${file} has no export "${String(key)}"`);
      return real[key];
    },
  });
  return { lib };
}

const { lib: q } = await loadNew<Questions>("filing-questions");
const { lib: notRecorded } = await loadNew<NotRecordedCopy>("ein-not-recorded-copy");
const filedEin = (await load("filed-ein-copy")) as FiledEin;
const stateIds = (await load("state-id-copy")) as StateIds;
const release = (await load("w2-state-release")) as Release;
const issues = (await load("w2-issues")) as Issues;

const MASK = "••••1234";
const STATES: State[] = ["IL", "NY"];
const NAME: Record<State, string> = { IL: "Illinois", NY: "New York" };
const ask = (...states: string[]) => ({ einMasked: MASK, states });

const SENT_WRONG =
  "You'll need two sets of Forms W-2c and W-3c, and each employee needs copies of their Forms W-2c. This app doesn't make those forms. See the IRS instructions for Forms W-2 and W-3, or ask a tax professional. If you also sent W-2s, payroll tax returns or unemployment reports to a state with the wrong EIN, ask the state agency you sent them to how to correct them. If your Forms 941 also had the wrong EIN, ask the IRS or a tax professional how to fix them.";
const NO_MATCH_OR_NONE =
  "Our record doesn't match what you sent. Contact support. If the EIN you sent was wrong, you'll also need to correct it with SSA. If you sent none, or \"Applied For\", ask SSA (800-772-6270) whether you need to correct the W-2s.";
const SENT_NONE =
  "Ask SSA (800-772-6270) or a tax professional whether you need to correct the W-2s, and how. This app doesn't make the forms for that. If you also sent W-2s, payroll tax returns or unemployment reports to a state without an EIN, ask that state agency too.";

describe("step 2: the lead and box b", () => {
  it("the lead names the year and the filing date", () => {
    expect(q.questionLead(2026, "2027-01-20")).toEqual([
      "Nothing is recorded yet. First, we need to know what was on the 2026 W-2s you sent to Social Security (SSA).",
      "We're asking because we had no EIN on file on January 20, 2027, your filing date. One was added later.",
      "Use the copy you saved when you filed, on paper or as a PDF. Don't go by a new download from this app. It may not match what you sent.",
    ]);
    const other = q.questionLead(2027, "2028-03-01").join(" ");
    expect(other).toContain("the 2027 W-2s");
    expect(other).toContain("on March 1, 2028, your filing date");
    expect(other).not.toContain("2026");
  });

  it("the filing date does not move a day in a time zone behind UTC", () => {
    const before = process.env["TZ"];
    process.env["TZ"] = "America/Los_Angeles";
    try {
      expect(new Date("2027-01-01T00:00:00Z").getDate()).toBe(31);
      expect(q.questionLead(2026, "2027-01-01")[1]).toContain("on January 1, 2027, your");
    } finally {
      if (before === undefined) delete process.env["TZ"];
      else process.env["TZ"] = before;
    }
  });

  it("the question, and its help with and without a Copy D", () => {
    expect(q.BOX_B_QUESTION).toBe("Which EIN was in box b of those W-2s?");
    const first =
      'Box b is called "Employer identification number (EIN)". If you have the W-3, look at box e too.';
    expect(q.boxBHelp(false)).toEqual([first]);
    expect(q.boxBHelp(true)).toEqual([
      first,
      "To compare all 9 digits, open a Copy D from this app. It shows the EIN on file here now, not what you sent.",
    ]);
  });

  it("the four choices", () => {
    expect(q.boxBChoices(MASK)).toEqual([
      {
        value: "on_file",
        label: "EIN ••••1234, the one on file here now. All 9 digits match.",
      },
      { value: "none", label: 'No EIN, or "Applied For"' },
      { value: "other", label: "A different EIN" },
      { value: "unsure", label: "I'm not sure, or my W-2s don't all show the same" },
    ]);
    expect(q.boxBChoices("••••5678")[0]?.label).toContain("EIN ••••5678, the one");
  });
});

describe("step 2: box 15", () => {
  it.each<[State, string, string]>([
    [
      "IL",
      "What was in box 15 for Illinois?",
      'Box 15 is called "Employer\'s state ID number". Look at every 2026 W-2 with Illinois on it, even if it shows no Illinois tax. Your answer covers all of them.',
    ],
    [
      "NY",
      "What was in box 15 for New York?",
      'Box 15 is called "Employer\'s state ID number". Look at every 2026 W-2 with New York on it, even if it shows no New York tax. Your answer covers all of them.',
    ],
  ])("%s: the question and its help", (state, question, help) => {
    expect(q.box15Question(state)).toBe(question);
    expect(q.box15Help(2026, state)).toBe(help);
    expect(q.box15Help(2027, state)).toBe(help.replace("2026", "2027"));
  });

  it("the choices after the EIN on file", () => {
    expect(q.box15Choices("on_file", MASK)).toEqual([
      { value: "ein", label: "The same EIN as in box b, ••••1234, with nothing after it" },
      { value: "blank", label: 'No number, or "Applied For"' },
      { value: "unsure", label: "Something else, or I'm not sure" },
    ]);
  });

  it.each<BoxB>(["none", "other"])("the choices after box b: %s", (ein) => {
    expect(q.box15Choices(ein, MASK)).toEqual([
      {
        value: "other",
        label: "It showed a number",
        detail: "Any number: your EIN, an EIN plus extra digits, or another one.",
      },
      { value: "blank", label: 'No number, or "Applied For"' },
      { value: "unsure", label: "I'm not sure, or these W-2s don't all show the same" },
    ]);
  });

  it("no choices while box b is not sure", () => {
    expect(q.box15Choices("unsure", MASK)).toEqual([]);
  });
});

describe("changing box b: which box 15 answers stay", () => {
  // "Not sure" after the EIN on file also means "something else", so it goes too (ruling 34).
  it.each<[BoxB, Box15, BoxB, boolean]>([
    ["on_file", "ein", "none", false],
    ["on_file", "ein", "other", false],
    ["on_file", "ein", "unsure", true],
    ["on_file", "blank", "none", true],
    ["on_file", "blank", "other", true],
    ["on_file", "blank", "unsure", true],
    ["on_file", "unsure", "none", false],
    ["on_file", "unsure", "other", false],
    ["none", "other", "on_file", false],
    ["none", "other", "other", true],
    ["none", "other", "unsure", true],
    ["none", "blank", "on_file", true],
    ["none", "blank", "other", true],
    ["none", "unsure", "on_file", false],
    ["none", "unsure", "other", true],
    ["other", "other", "on_file", false],
    ["other", "other", "none", true],
    ["other", "other", "unsure", true],
    ["other", "blank", "on_file", true],
    ["other", "blank", "none", true],
    ["other", "unsure", "on_file", false],
    ["other", "unsure", "none", true],
  ])("box b %s, box 15 %s, then box b %s: kept is %s", (from, answer, to, kept) => {
    const got = q.answerBoxB({ ein: from, box15: { NY: answer } }, to, MASK);
    expect(got.ein).toBe(to);
    expect(got.box15["NY"]).toBe(kept ? answer : undefined);
    expect(q.openQuestions(got, ask("NY"))).toEqual(kept ? [] : ["NY"]);
  });

  it("each state by itself, and the answers passed in are not changed", () => {
    const before = { ein: "on_file" as const, box15: { IL: "ein", NY: "blank" } as Answered };
    const got = q.answerBoxB(before, "none", MASK);
    expect(got.box15["IL"]).toBeUndefined();
    expect(got.box15["NY"]).toBe("blank");
    expect(before).toEqual({ ein: "on_file", box15: { IL: "ein", NY: "blank" } });
  });

  it("through not sure and back: hidden answers come back, or go when they no longer fit", () => {
    const hidden = q.answerBoxB({ ein: "on_file", box15: { NY: "ein" } }, "unsure", MASK);
    expect(q.answerBoxB(hidden, "on_file", MASK).box15["NY"]).toBe("ein");
    expect(q.answerBoxB(hidden, "other", MASK).box15["NY"]).toBeUndefined();
  });

  it("the first answer to box b", () => {
    expect(q.answerBoxB({ ein: null, box15: {} }, "none", MASK)).toEqual({
      ein: "none",
      box15: {},
    });
  });
});

const NOT_SURE_ITEM = {
  bold: "You're not sure.",
  text: "Look at the copy you saved when you filed. When you know, come back and select Mark as filed.",
};
const CONFIG_ITEM: Record<State, { bold: string; text: string }> = {
  NY: {
    bold: "EIN ••••1234 plus extra digits, or another number.",
    text: `Close this window. Go to Config → Company → State tax account numbers and add the New York number exactly as you sent it, with "Use from tax year" set to 2026, even if that page says we're using your EIN for New York. If a window asks whether you've already filed, select Cancel and contact support. Otherwise, save the number, then mark the form as filed. If the number you sent was wrong, also add the right one, with "Use from tax year" set to 2027. Then give each employee affected a Form W-2c (a corrected W-2) with the right number, and ask New York whether it wants one too. SSA doesn't need a correction for the New York number alone. This app doesn't make Form W-2c.`,
  },
  IL: {
    bold: "EIN ••••1234 plus extra digits, or another number.",
    text: `Close this window. Go to Config → Company → State tax account numbers and add the Illinois number exactly as you sent it, with "Use from tax year" set to 2026, even if that page says we're using your EIN for Illinois. If a window asks whether you've already filed, select Cancel and contact support. Otherwise, save the number, then mark the form as filed. If it was a temporary number, ask Illinois which number to use now, and add that one too, with "Use from tax year" set to 2027. If the number you sent was wrong, also add the right one, with "Use from tax year" set to 2027. Then give each employee affected a Form W-2c (a corrected W-2) with the right number, and ask Illinois whether it wants one too. If it does, file it online, not on paper. SSA doesn't need a correction for the Illinois number alone. This app doesn't make Form W-2c.`,
  },
};
const SUPPORT_ITEM: Record<State, { bold: string; text: string }> = {
  NY: {
    bold: "A number that isn't 9 to 12 digits, for example one that starts with TF, or W-2s that don't all show the same.",
    text: "Contact support.",
  },
  IL: {
    bold: "A number that doesn't have 9 or 12 digits, or W-2s that don't all show the same.",
    text: "Contact support.",
  },
};

describe("guidance for an answer that can't be recorded", () => {
  it("box b: only for not sure", () => {
    expect(q.boxBGuidance("unsure")).toEqual({
      bold: "We can't record this yet, and that's OK.",
      lead: "This app doesn't send anything to SSA, so what you filed doesn't change while you look.",
      items: [
        {
          bold: "You have a copy.",
          text: "The EIN is in box b of each W-2. When you know what it shows, come back and select Mark as filed.",
        },
        {
          bold: "You have no copy.",
          text: "Ask SSA (800-772-6270) if they can tell you which EIN they received.",
        },
        { bold: "Your W-2s don't all show the same.", text: "Contact support." },
      ],
    });
    for (const ein of [null, "on_file", "none", "other"] as const)
      expect(q.boxBGuidance(ein)).toBeNull();
  });

  it.each(STATES)("box 15 for %s, box b on file: Config or support", (state) => {
    const at = (year: number) =>
      q.box15Guidance({ ein: "on_file", answer: "unsure", state, einMasked: MASK, year });
    expect(at(2026)).toEqual({
      bold: null,
      lead: `We can't record this yet. What to do depends on what box 15 shows for ${NAME[state]}.`,
      items: [CONFIG_ITEM[state], SUPPORT_ITEM[state], NOT_SURE_ITEM],
    });
    const later = at(2027)?.items[0]?.text;
    expect(later).toContain('"Use from tax year" set to 2027, even if');
    expect(later).toContain('also add the right one, with "Use from tax year" set to 2028.');
    expect(later).not.toContain("2026");
  });

  it.each(
    STATES.flatMap((state) => (["none", "other"] as const).map((ein) => [state, ein] as const)),
  )("box 15 for %s, box b %s: no Config", (state, ein) => {
    const got = q.box15Guidance({ ein, answer: "unsure", state, einMasked: MASK, year: 2026 });
    expect(got).toEqual({
      bold: null,
      lead: "We can't record this yet.",
      items: [
        NOT_SURE_ITEM,
        {
          bold: `The W-2s with ${NAME[state]} on them don't all show the same.`,
          text: "Contact support.",
        },
      ],
    });
  });

  it("box 15: none for an answer that can be recorded, or without one", () => {
    const pairs: [BoxB, Box15 | undefined][] = [
      ["on_file", "ein"],
      ["on_file", "blank"],
      ["on_file", undefined],
      ["none", "other"],
      ["none", "blank"],
      ["none", undefined],
      ["other", "other"],
      ["other", "blank"],
      ["other", undefined],
    ];
    for (const [ein, answer] of pairs)
      for (const state of STATES)
        expect(
          q.box15Guidance({ ein, answer, state, einMasked: MASK, year: 2026 }),
          `${ein}, ${answer}, ${state}`,
        ).toBeNull();
  });
});

describe("warnings that don't stop the owner", () => {
  const EINS = [null, "on_file", "none", "other", "unsure"] as const;
  const ANSWERS = [undefined, "ein", "blank", "other", "unsure"] as const;

  it.each<[State, string]>([
    [
      "IL",
      "Check both boxes again. You said box b had no EIN, but box 15 for Illinois showed a number. That can happen. If both answers are right, you can go on. If not, change the wrong one.",
    ],
    [
      "NY",
      "Check both boxes again. You said box b had no EIN, but box 15 for New York showed a number. That can happen. If both answers are right, you can go on. If not, change the wrong one.",
    ],
  ])("check both boxes, %s: only box b none with a number in box 15", (state, text) => {
    for (const ein of EINS)
      for (const answer of ANSWERS)
        expect(q.checkBothText(ein, answer, state), `${ein}, ${answer}`).toBe(
          ein === "none" && answer === "other" ? text : null,
        );
  });

  it.each([
    [
      "efile",
      "E-file (IRS authorized provider)",
      'You chose E-file as the method. SSA asks for an EIN when W-2s are sent online, so look at your saved copy once more. If it shows no EIN, or "Applied For", you can go on.',
    ],
    [
      "letterstream",
      "Mail (Letterstream)",
      "Did you send these W-2s online? SSA asks for an EIN when W-2s are sent online, so look at your saved copy once more. The method you chose is Mail (Letterstream). If that's not right, select Back and change it.",
    ],
    [
      "other",
      "Other",
      "Did you send these W-2s online? SSA asks for an EIN when W-2s are sent online, so look at your saved copy once more. The method you chose is Other. If that's not right, select Back and change it.",
    ],
  ])("sent online, method %s: only box b none", (value, label, text) => {
    for (const ein of EINS)
      expect(q.onlineWarning(ein, { value, label }), String(ein)).toBe(
        ein === "none" ? text : null,
      );
  });
});

describe("what is open, what can be recorded, what is sent", () => {
  type Row = [BoxB | null, Answered, string[], Omit<Sent, "einMasked"> | null];
  it.each<Row>([
    [null, {}, ["ein"], null],
    [null, { NY: "blank" }, ["ein"], null],
    ["on_file", {}, ["NY"], null],
    ["on_file", { NY: "ein" }, [], { ein: "on_file", box15: { NY: "ein" } }],
    ["on_file", { NY: "blank" }, [], { ein: "on_file", box15: { NY: "blank" } }],
    ["on_file", { NY: "unsure" }, [], null],
    ["none", {}, ["NY"], null],
    ["none", { NY: "other" }, [], { ein: "none", box15: { NY: "other" } }],
    ["none", { NY: "blank" }, [], { ein: "none", box15: { NY: "blank" } }],
    ["none", { NY: "unsure" }, [], null],
    ["other", {}, ["NY"], null],
    ["other", { NY: "other" }, [], { ein: "other", box15: { NY: "other" } }],
    ["other", { NY: "blank" }, [], { ein: "other", box15: { NY: "blank" } }],
    ["other", { NY: "unsure" }, [], null],
    ["unsure", {}, [], null],
    ["unsure", { NY: "ein" }, [], null],
    ["unsure", { NY: "blank" }, [], null],
    ["unsure", { NY: "other" }, [], null],
    ["unsure", { NY: "unsure" }, [], null],
  ])("New York asked: box b %s, box 15 %j", (ein, box15, open, sent) => {
    const answers = { ein, box15 };
    expect(q.openQuestions(answers, ask("NY"))).toEqual(open);
    expect(q.canRecord(answers, ask("NY"))).toBe(sent !== null);
    expect(q.sentAnswers(answers, ask("NY"))).toEqual(sent && { einMasked: MASK, ...sent });
  });

  it.each<[Answered, string[], boolean]>([
    [{}, ["IL", "NY"], false],
    [{ IL: "ein" }, ["NY"], false],
    [{ NY: "blank" }, ["IL"], false],
    [{ NY: "unsure" }, ["IL"], false],
    [{ IL: "ein", NY: "unsure" }, [], false],
    [{ IL: "unsure", NY: "ein" }, [], false],
    [{ IL: "ein", NY: "ein" }, [], true],
    [{ IL: "ein", NY: "blank" }, [], true],
    [{ IL: "blank", NY: "ein" }, [], true],
    [{ IL: "blank", NY: "blank" }, [], true],
  ])("both states asked, box b on file: %j", (box15, open, can) => {
    const answers = { ein: "on_file" as const, box15 };
    for (const both of [ask("IL", "NY"), ask("NY", "IL")]) {
      expect(q.openQuestions(answers, both)).toEqual(open);
      expect(q.canRecord(answers, both)).toBe(can);
      const sent = q.sentAnswers(answers, both);
      expect(sent).toEqual(can ? { einMasked: MASK, ein: "on_file", box15 } : null);
    }
  });

  it.each<"on_file" | "none" | "other">(["on_file", "none", "other"])(
    "no state asked: box b %s is enough",
    (ein) => {
      const answers = { ein, box15: {} };
      expect(q.openQuestions(answers, ask())).toEqual([]);
      expect(q.canRecord(answers, ask())).toBe(true);
      expect(q.sentAnswers(answers, ask())).toEqual({ einMasked: MASK, ein, box15: {} });
    },
  );

  it("an answer for a state that isn't asked neither counts nor is sent", () => {
    const answers = { ein: "none" as const, box15: { IL: "unsure", NY: "blank" } as Answered };
    expect(q.canRecord(answers, ask("NY"))).toBe(true);
    expect(q.sentAnswers(answers, ask("NY"))?.box15).toEqual({ NY: "blank" });
  });

  it("the errors at an open question", () => {
    expect(q.openQuestionError("ein")).toBe("Choose an answer for box b.");
    expect(q.openQuestionError("IL")).toBe("Choose an answer for Illinois.");
    expect(q.openQuestionError("NY")).toBe("Choose an answer for New York.");
  });
});

describe("step 3: the rows to check", () => {
  const rows = (sent: Omit<Sent, "einMasked">, reference = "") =>
    q.summaryRows({
      filedOn: "2027-01-20",
      method: "Mail (Letterstream)",
      reference,
      sent: { einMasked: MASK, ...sent },
    });
  const DATE = { label: "Filing date", value: "January 20, 2027" };
  const METHOD = { label: "Method", value: "Mail (Letterstream)" };

  it("the EIN on file, both states in code order, and a reference", () => {
    const box15 = { NY: "blank", IL: "ein" } as const;
    expect(rows({ ein: "on_file", box15 }, "Job 0417")).toEqual([
      DATE,
      METHOD,
      { label: "Reference", value: "Job 0417" },
      { label: "Box b, EIN", value: "EIN ••••1234" },
      {
        label: "Box 15, Illinois",
        value: "The same EIN as in box b, ••••1234, with nothing after it",
      },
      { label: "Box 15, New York", value: "No number" },
    ]);
  });

  it("none, a number in box 15, no reference", () => {
    expect(rows({ ein: "none", box15: { NY: "other" } })).toEqual([
      DATE,
      METHOD,
      { label: "Box b, EIN", value: 'No EIN, or "Applied For"' },
      { label: "Box 15, New York", value: "A number. We don't record which one." },
    ]);
  });

  it("a different EIN, no state asked", () => {
    expect(rows({ ein: "other", box15: {} })).toEqual([
      DATE,
      METHOD,
      { label: "Box b, EIN", value: "A different EIN. We don't record the number." },
    ]);
  });
});

// ------------------------------------------------- the message after recording

type Content = NonNullable<ReturnType<FiledEin["filedEinContent"]>>;
type Pieces = Content["lead"][number];
type Note = { heading: string; paragraphs: string[] };

const FILING = { year: 2026, filedOn: "2027-01-20" };
const NOTICE = {
  on_file: null,
  none: { status: "missing", filedMasked: null, currentMasked: MASK },
  other: { status: "not_recorded", filedMasked: null, currentMasked: MASK },
} as const;
const plain = (pieces: Pieces) => pieces.map((p) => (typeof p === "string" ? p : p.mask)).join("");
const spoken = (pieces: Pieces) =>
  pieces.map((p) => (typeof p === "string" ? p : p.spoken)).join("");

function message(
  ein: "on_file" | "none" | "other",
  box15: Sent["box15"] = {},
  filing = FILING,
  uploadFailed = false,
): Content {
  const got = filedEin.filedEinContent(NOTICE[ein], filing, uploadFailed, {
    einMasked: MASK,
    ein,
    box15,
  });
  if (!got) throw new Error("no message");
  return got;
}
const shown = (c: Content) => ({ ...c, lead: c.lead.map(plain) });

const NOTES: Record<string, Note> = {
  "N1-NY": {
    heading: "New York number in box 15",
    paragraphs: [
      "Your 2026 W-2s are recorded with no New York number in box 15. For New York, the number is usually your EIN, plus any extra digits New York gave you. Once you're sure of it, give each employee affected a Form W-2c (a corrected W-2), and ask New York whether it wants one too. If the number is the only change, don't send the W-2c to SSA. This app doesn't make Form W-2c.",
      "Any New York returns or reports you sent without the right number may need correcting too. Ask New York.",
    ],
  },
  "N1-IL": {
    heading: "Illinois number in box 15",
    paragraphs: [
      "Your 2026 W-2s are recorded with no Illinois number in box 15. For Illinois, the number is usually your EIN, plus any extra digits Illinois gave you. Once you're sure of it, give each employee affected a Form W-2c (a corrected W-2), and ask Illinois whether it wants one too. If it does, file it online, not on paper. If the number is the only change, don't send the W-2c to SSA. This app doesn't make Form W-2c.",
      "Any Illinois returns or reports you sent without the right number may need correcting too. Ask Illinois.",
    ],
  },
  "N2-NY": {
    heading: "New York number in box 15",
    paragraphs: [
      "Your 2026 W-2s are recorded with no New York number in box 15. For New York, the number is usually your EIN, plus any extra digits New York gave you. Once you're sure of it, give each employee affected a Form W-2c (a corrected W-2), and ask New York whether it wants one too. SSA doesn't need a correction for the New York number alone. The missing EIN in box b is a separate question: see \"What to do now\" above. This app doesn't make Form W-2c.",
    ],
  },
  "N2-IL": {
    heading: "Illinois number in box 15",
    paragraphs: [
      "Your 2026 W-2s are recorded with no Illinois number in box 15. For Illinois, the number is usually your EIN, plus any extra digits Illinois gave you. Once you're sure of it, give each employee affected a Form W-2c (a corrected W-2), and ask Illinois whether it wants one too. If it does, file it online, not on paper. SSA doesn't need a correction for the Illinois number alone. The missing EIN in box b is a separate question: see \"What to do now\" above. This app doesn't make Form W-2c.",
    ],
  },
  "N3-NY": {
    heading: "New York number in box 15",
    paragraphs: [
      "Your 2026 W-2s are recorded with no New York number in box 15. For New York, the number is usually the EIN that was right for those wages, plus any extra digits New York gave you. Once you're sure of it, give each employee affected a Form W-2c (a corrected W-2), and ask New York whether it wants one too. If the EIN in box b was right and the New York number is the only change, don't send the W-2c to SSA. This app doesn't make Form W-2c.",
      "If you sent New York returns or reports with a wrong number or none, ask New York how to correct them.",
    ],
  },
  "N3-IL": {
    heading: "Illinois number in box 15",
    paragraphs: [
      "Your 2026 W-2s are recorded with no Illinois number in box 15. For Illinois, the number is usually the EIN that was right for those wages, plus any extra digits Illinois gave you. Once you're sure of it, give each employee affected a Form W-2c (a corrected W-2), and ask Illinois whether it wants one too. If it does, file it online, not on paper. If the EIN in box b was right and the Illinois number is the only change, don't send the W-2c to SSA. This app doesn't make Form W-2c.",
      "If you sent Illinois returns or reports with a wrong number or none, ask Illinois how to correct them.",
    ],
  },
  "N4-NY": {
    heading: "New York number in box 15",
    paragraphs: [
      "The New York number is blank in our record of this filing because we didn't record the one you sent. Keep your own copy, because the blank isn't a copy of what you sent.",
      "If the number you sent was right and your employees' copies show it too, you don't need to correct it. If only their copies don't, ask a tax professional how to fix them. If the number you sent was wrong, give each employee affected a Form W-2c (a corrected W-2) with the right number, and ask New York whether it wants one too. This app doesn't make Form W-2c.",
      "If you also sent New York returns or reports with the wrong number, ask New York how to correct them.",
    ],
  },
  "N4-IL": {
    heading: "Illinois number in box 15",
    paragraphs: [
      "The Illinois number is blank in our record of this filing because we didn't record the one you sent. Keep your own copy, because the blank isn't a copy of what you sent.",
      "If the number you sent was right and your employees' copies show it too, you don't need to correct it. If only their copies don't, ask a tax professional how to fix them. If the number you sent was wrong, give each employee affected a Form W-2c (a corrected W-2) with the right number, and ask Illinois whether it wants one too. If it does, file it online, not on paper. This app doesn't make Form W-2c.",
      "If you also sent Illinois returns or reports with the wrong number, ask Illinois how to correct them.",
    ],
  },
};
const LAST_AFTER_NONE: Record<string, string> = {
  "N4-NY":
    "If you used a temporary New York number (it starts with TF), tell New York your EIN on Form DTF-95 and use the EIN from then on.",
  "N4-IL":
    "If you used a temporary Illinois number, ask Illinois which number to use now that you have an EIN.",
};
/** N5 and N6 end the N4 note, only after box b "none". */
function note(id: string, ein: string): Note {
  const base = NOTES[id];
  if (!base) throw new Error(`no note ${id}`);
  const last = ein === "none" ? LAST_AFTER_NONE[id] : undefined;
  return last ? { ...base, paragraphs: [...base.paragraphs, last] } : base;
}

describe("the message after recording", () => {
  it("A: the EIN on file, no state asked; also without a notice from the server", () => {
    const expected = {
      title: "Filing recorded",
      lead: [
        "We recorded that you sent your 2026 W-2s to Social Security (SSA) with EIN ••••1234 in box b, because that's what you told us. We didn't check it with SSA.",
        "If that was the right EIN for those wages, there's nothing to fix about the EIN in box b.",
      ],
      subheading: "If something's not right",
      items: [
        { bold: "You sent ••••1234, but it was wrong.", text: SENT_WRONG },
        { bold: "You sent another EIN, or none.", text: NO_MATCH_OR_NONE },
      ],
      closing: null,
      notes: [],
      uploadFailed: null,
    };
    expect(shown(message("on_file"))).toEqual(expected);
    const sent = { einMasked: MASK, ein: "on_file" as const, box15: {} };
    const absent = filedEin.filedEinContent(undefined, FILING, false, sent);
    expect(absent && shown(absent)).toEqual(expected);
  });

  it.each<[Sent["box15"], string | null]>([
    [{ IL: "ein" }, "Illinois"],
    [{ NY: "ein" }, "New York"],
    [{ NY: "ein", IL: "ein" }, "Illinois and New York"],
    [{ IL: "ein", NY: "blank" }, "Illinois"],
    [{ IL: "blank", NY: "ein" }, "New York"],
    [{ IL: "blank", NY: "blank" }, null],
  ])("A: only the states on the EIN are named, %j", (box15, states) => {
    const got = shown(message("on_file", box15));
    const named = states ? [`We also recorded the same number in box 15 for ${states}.`] : [];
    expect(got.lead.slice(1)).toEqual([
      ...named,
      "If that was the right EIN for those wages, there's nothing to fix about the EIN in box b.",
    ]);
    expect(got.items.slice(2)).toEqual(
      states
        ? [
            {
              bold: `Box 15 for ${states} showed something else.`,
              text: "Our record doesn't match what you sent. Contact support.",
            },
          ]
        : [],
    );
  });

  it("B: none", () => {
    expect(shown(message("none"))).toEqual({
      title: "Filing recorded without an EIN",
      lead: [
        "There's one more thing to do.",
        'We recorded your 2026 W-2s as sent to Social Security (SSA) without an EIN, because you told us box b had none, or "Applied For". Box b stays blank on Copy D of the 2026 W-2s in this app, even though EIN ••••1234 is on file now.',
      ],
      subheading: "What to do now",
      items: [{ bold: "Ask about the W-2s you sent.", text: SENT_NONE }],
      closing: null,
      notes: [],
      uploadFailed: null,
    });
  });

  it("C: a different EIN", () => {
    expect(shown(message("other"))).toEqual({
      title: "Filing recorded. Keep a copy of what you sent.",
      lead: [
        "We recorded that you sent your 2026 W-2s to Social Security (SSA). You told us box b had a different EIN from the one on file here. We didn't record that number.",
        "Copy D of the 2026 W-2s and the W-3 in this app show the EIN on file now, ••••1234, which isn't the one you sent. Don't use any 2026 W-2 or W-3 from this app as a copy of what you sent, and don't give one to employees.",
        "Keep your own copy of the W-2s and W-3 you sent for at least 4 years.",
      ],
      subheading: "Was the EIN you sent the right one?",
      items: [
        { bold: "It was wrong.", text: SENT_WRONG },
        {
          bold: "It was right.",
          text: "That means it was your business's own EIN, the one on your Forms 941 for those wages. Then you don't need to correct the EIN with SSA. Your employees' W-2s should show it too. If theirs don't, ask a tax professional.",
        },
        {
          bold: "It was a previous owner's EIN.",
          text: "Treat it as wrong, and ask a tax professional.",
        },
        {
          bold: "It was the EIN of a payroll agent or another company.",
          text: "Ask them or a tax professional whether it was the right one before you correct anything.",
        },
      ],
      closing:
        "Some employees may have a W-2 from this app with no EIN, or with the EIN on file now. Compare them with what you sent.",
      notes: [],
      uploadFailed: null,
    });
  });

  it.each<["on_file" | "none" | "other", Sent["box15"], string[]]>([
    ["on_file", { IL: "ein" }, []],
    ["on_file", { NY: "ein" }, []],
    ["on_file", { IL: "blank" }, ["N1-IL"]],
    ["on_file", { NY: "blank" }, ["N1-NY"]],
    ["on_file", { IL: "ein", NY: "ein" }, []],
    ["on_file", { IL: "ein", NY: "blank" }, ["N1-NY"]],
    ["on_file", { IL: "blank", NY: "ein" }, ["N1-IL"]],
    ["on_file", { NY: "blank", IL: "blank" }, ["N1-IL", "N1-NY"]],
    ["none", { IL: "blank" }, ["N2-IL"]],
    ["none", { NY: "blank" }, ["N2-NY"]],
    ["none", { IL: "other" }, ["N4-IL"]],
    ["none", { NY: "other" }, ["N4-NY"]],
    ["none", { NY: "blank", IL: "blank" }, ["N2-IL", "N2-NY"]],
    ["none", { IL: "blank", NY: "other" }, ["N2-IL", "N4-NY"]],
    ["none", { IL: "other", NY: "blank" }, ["N4-IL", "N2-NY"]],
    ["none", { NY: "other", IL: "other" }, ["N4-IL", "N4-NY"]],
    ["other", { IL: "blank" }, ["N3-IL"]],
    ["other", { NY: "blank" }, ["N3-NY"]],
    ["other", { IL: "other" }, ["N4-IL"]],
    ["other", { NY: "other" }, ["N4-NY"]],
    ["other", { NY: "blank", IL: "blank" }, ["N3-IL", "N3-NY"]],
    ["other", { IL: "blank", NY: "other" }, ["N3-IL", "N4-NY"]],
    ["other", { IL: "other", NY: "blank" }, ["N4-IL", "N3-NY"]],
    ["other", { NY: "other", IL: "other" }, ["N4-IL", "N4-NY"]],
  ])("notes: box b %s, box 15 %j", (ein, box15, ids) => {
    const got = message(ein, box15);
    expect(got.notes).toEqual(ids.map((id) => note(id, ein)));
    // The rest of B and C doesn't depend on box 15.
    if (ein !== "on_file") {
      const { notes: _with, ...rest } = shown(got);
      const { notes: _without, ...alone } = shown(message(ein));
      expect(rest).toEqual(alone);
    }
  });

  it.each(["on_file", "none", "other"] as const)(
    "box b %s: the year is the filing's, and a failed upload only adds its line",
    (ein) => {
      const next = { year: 2028, filedOn: "2029-01-20" };
      const got = message(ein, { IL: "blank", NY: "blank" }, next);
      expect(got.notes).toHaveLength(2);
      const later = JSON.stringify(got);
      expect(later).toContain("2028 W-2s");
      expect(later).not.toContain("2026");
      expect(shown(message(ein, { NY: "blank" }, FILING, true))).toEqual({
        ...shown(message(ein, { NY: "blank" })),
        uploadFailed:
          "Your confirmation PDF didn't upload. After you close this window, add it under Attachments on this page.",
      });
    },
  );

  it.each([
    ["on_file", 0, "with EIN ending in 1 2 3 4 in box b, because"],
    ["none", 1, "even though EIN ending in 1 2 3 4 is on file now."],
    ["other", 1, "the EIN on file now, ending in 1 2 3 4, which isn't"],
  ] as const)("box b %s: a screen reader hears the digits", (ein, paragraph, text) => {
    expect(spoken(message(ein).lead[paragraph] ?? [])).toContain(text);
  });

  it("guard: without answers, no notice means no message, and an EIN not recorded keeps its text", () => {
    expect(filedEin.filedEinContent(null, FILING, true, null)).toBeNull();
    const got = filedEin.filedEinContent(NOTICE.other, FILING, false, null);
    expect(got?.subheading).toBe("If the EIN wasn't right, or you're not sure");
  });
});

// ------------------------------------------------------- texts of a filed year

describe("marking as filed refused for a missing state number", () => {
  const text = (year: number) =>
    `Not marked as filed. A state account number is missing. Look at the state number in box 15 of the W-2s you filed. If it's your EIN plus extra digits, or a different number, go to Config → Company → State tax account numbers and add it exactly as you filed it, with "Use from tax year" set to ${year}, even if that page says we're using your EIN for New York or Illinois. If a window asks whether you've already filed, select Cancel and contact support. Otherwise, save the number, then mark the form as filed. If it's only your EIN, or there's no number, reload this page and mark the form as filed again. If this message comes back, contact support.`;

  it.each([2026, 2027])("names the year %s and says to try again first", (year) => {
    expect(issues.markFiledRefusalText(["missing_state_id"], year)).toBe(text(year));
  });

  it("guard: the unreadable numbers come first, other codes have no text", () => {
    const refusal = (codes: unknown) => issues.markFiledRefusalText(codes, 2026);
    expect(refusal(["missing_state_id", "ein_unreadable"])).toContain("We can't read the EIN");
    expect(refusal(["missing_state_id", "ssn_unreadable"])).toContain("Social Security number");
    expect(refusal(["negative_amount"])).toBeNull();
    expect(refusal(undefined)).toBeNull();
  });
});

const T: Record<State, string> = {
  NY: "If the W-2s you sent to SSA and your employees' copies all show the right New York number, you don't need to correct it. If only the employees' copies don't, ask a tax professional how to fix them. If the W-2s you sent had no New York number or a wrong one, find the right one first. For New York, it's usually the EIN that was right for those wages, plus any extra digits New York gave you. Then give each employee affected a Form W-2c (a corrected W-2), and ask New York whether it wants one too. SSA doesn't need a correction for the New York number alone. This app doesn't make Form W-2c.",
  IL: "If the W-2s you sent to SSA and your employees' copies all show the right Illinois number, you don't need to correct it. If only the employees' copies don't, ask a tax professional how to fix them. If the W-2s you sent had no Illinois number or a wrong one, find the right one first. For Illinois, it's usually the EIN that was right for those wages, plus any extra digits Illinois gave you. Then give each employee affected a Form W-2c (a corrected W-2), and ask Illinois whether it wants one too. If it does, file it online, not on paper. SSA doesn't need a correction for the Illinois number alone. This app doesn't make Form W-2c.",
};

describe("Config: a filed year with the number left blank", () => {
  const released = (stateCode: string, filed = true, releasedNoRecord: number | null = 0) => ({
    stateCode,
    taxYear: 2026,
    reason: "released" as const,
    filed,
    releasedNoRecord,
  });
  const blankCopy = (stateCode: string) => ({ stateCode, taxYear: 2026, employees: 1 });

  it.each(STATES)("still needed, %s: some W-2 lacks the number", (state) => {
    const expected = {
      text: `Your 2026 W-2s are marked as filed. In this app, the ${NAME[state]} number is left blank on Copy D. ${T[state]}`,
      severity: "warn",
      canAdd: false,
    };
    expect(stateIds.stillNeeded(released(state), [blankCopy(state)])).toEqual(expected);
    expect(stateIds.stillNeeded(released(state, true, 2), [])).toEqual(expected);
    // The count failed.
    expect(stateIds.stillNeeded(released(state, true, null), [])).toEqual(expected);
  });

  it.each(STATES)("still needed, %s: every W-2 given out has the number", (state) => {
    expect(stateIds.stillNeeded(released(state), [])).toEqual({
      text: `Your 2026 W-2s are marked as filed. In this app, the ${NAME[state]} number on them is left blank. W-2s you already gave out with the number on them stay as they are.`,
      severity: "info",
      canAdd: false,
    });
  });

  it("guard: still needed for another state, and for a year not filed", () => {
    expect(stateIds.stillNeeded(released("CA"), [blankCopy("CA")]).text).toBe(
      "Your 2026 W-2s are marked as filed with the California number left blank. When you get the number, give each employee affected a Form W-2c (a corrected W-2), and ask California whether it wants one too. If the number is the only change, don't send it to SSA. This app doesn't make Form W-2c.",
    );
    expect(stateIds.stillNeeded(released("NY", false), []).text).toBe(
      "Add your New York account number when you get it. Your 2026 W-2s show New York wages, and the number is left blank for now. If you've already filed them with SSA, mark the filing as filed instead, and don't add the number in the app. If you can't mark it as filed, contact support.",
    );
  });

  const refused = (state: string, lacks: boolean) =>
    stateIds.releasedYearRefusedText(
      {
        stateIds: [],
        needed: [released(state)],
        furnishedBlank: lacks ? [blankCopy(state)] : [],
      },
      { stateCode: state, fromTaxYear: 2026 },
      "2027",
    );

  it.each<[State, string]>([
    [
      "NY",
      "Your 2026 W-2s are marked as filed, so the New York number can't be added for 2026. If the W-2s you sent had no New York number or a wrong one, give each employee affected a Form W-2c (a corrected W-2) with the right number instead, and ask New York whether it wants one too. If only the employees' copies lack it, ask a tax professional how to fix them. SSA doesn't need a correction for the New York number alone. To use the number on later W-2s, set \"Use from tax year\" to 2027 and save again.",
    ],
    [
      "IL",
      "Your 2026 W-2s are marked as filed, so the Illinois number can't be added for 2026. If the W-2s you sent had no Illinois number or a wrong one, give each employee affected a Form W-2c (a corrected W-2) with the right number instead, and ask Illinois whether it wants one too. If it does, file it online, not on paper. If only the employees' copies lack it, ask a tax professional how to fix them. SSA doesn't need a correction for the Illinois number alone. To use the number on later W-2s, set \"Use from tax year\" to 2027 and save again.",
    ],
  ])("a refused save, %s: with and without a W-2 that lacks the number", (state, text) => {
    expect(refused(state, true)).toBe(text);
    expect(refused(state, false)).toBe(
      `Your 2026 W-2s are marked as filed, so the ${NAME[state]} number can't be added for 2026. To use the number on later W-2s, set "Use from tax year" to 2027 and save again.`,
    );
  });

  it("guard: a refused save for another state", () => {
    expect(refused("CA", true)).toBe(
      "Your 2026 W-2s are marked as filed with the California number left blank, so the number can't be added for 2026. Give each employee affected a Form W-2c (a corrected W-2) instead. If the number is the only change, don't send it to SSA. To use the number on later W-2s, set \"Use from tax year\" to 2027 and save again.",
    );
  });
});

type CardInput = Parameters<Release["releasedCardTexts"]>[0];
type CardRow = CardInput["rows"][number];

/** A W-2 with a line per state; `blank`: the states whose number was left blank. */
function w2(employeeId: number, states: string[], blank = states): CardRow {
  return {
    employeeId,
    legalName: `Employee ${employeeId}`,
    issues: blank.map((state) => ({ code: "state_id_released", severity: "warn", state })),
    stateLines: states.map((state, i) => ({
      state,
      box16: "100.00",
      box17: "1.00",
      form: 1,
      row: i === 0 ? 1 : 2,
      stateIdSource: null,
    })),
    consented: true,
    consentOutdated: false,
    furnished: "none",
    corrected: false,
    correctionToFurnish: false,
  };
}
const card = (rows: CardRow[], over: Partial<CardInput> = {}) =>
  release.releasedCardTexts({
    rows,
    given: [],
    dueDate: "2027-02-01",
    late: false,
    held: false,
    filed: true,
    canMarkFiled: false,
    ...over,
  });
const reporting = (s: string) =>
  `Reporting to ${s} is separate, and it has its own due dates. If you sent ${s} returns or reports with a wrong number or none, ask ${s} how to correct them. A missing number on your W-2s doesn't change what you owe ${s}. Any tax you withheld still has to be reported and paid on time.`;
const OLD_REPORTING_NY =
  "Reporting to New York is separate, and it has its own due dates. New York may not accept your reports without the number, so keep trying to get it. Leaving the number blank doesn't change what you owe New York. Any tax you withheld still has to be reported and paid on time.";

describe("W-3 card of a filed year with the number left blank", () => {
  it.each(STATES)("%s alone", (state) => {
    const s = NAME[state];
    expect(card([w2(1, [state])])).toEqual([
      `In this app, your W-2s and W-3 show ${s} in box 15 with the account number left blank.`,
      T[state],
      reporting(s),
    ]);
  });

  it.each(STATES)("%s, and a state with its number: the opening names the W-2s only", (state) => {
    const s = NAME[state];
    expect(card([w2(1, [state, "NC"], [state])])[0]).toBe(
      `In this app, your W-2s with ${s} on them have the ${s} account number left blank in box 15.`,
    );
  });

  it.each(STATES)("%s, every W-2 given out has the number: nothing to correct", (state) => {
    const s = NAME[state];
    const given = [{ state, employeeId: 1, otherChange: false }];
    expect(card([w2(1, [state])], { given })).toEqual([
      `In this app, your W-2s and W-3 show ${s} in box 15 with the account number left blank. W-2s you already gave out with the number on them stay as they are.`,
      reporting(s),
    ]);
  });

  it("both: one opening, then one set of paragraphs per state, Illinois first", () => {
    const [opening, ...rest] = card([w2(1, ["NY"]), w2(2, ["IL"])]);
    expect(opening).toBe(
      "In this app, your W-2s with Illinois and New York on them have those account numbers left blank in box 15.",
    );
    expect(rest).toEqual([T.IL, reporting("Illinois"), T.NY, reporting("New York")]);
  });

  it.each<[State, string[]]>([
    ["IL", [reporting("Illinois"), T.NY, reporting("New York")]],
    ["NY", [T.IL, reporting("Illinois"), reporting("New York")]],
  ])(
    "both, and every %s W-2 given out has the number: nothing to correct there",
    (state, texts) => {
      const given = [{ state, employeeId: state === "NY" ? 1 : 2, otherChange: false }];
      expect(card([w2(1, ["NY"]), w2(2, ["IL"])], { given }).slice(1)).toEqual(texts);
    },
  );

  it("New York next to California: California's paragraph names its own number", () => {
    const [opening, ...rest] = card([w2(1, ["NY"]), w2(2, ["CA"])]);
    expect(opening).toBe(
      "In this app, your W-2s with California and New York on them have those account numbers left blank in box 15.",
    );
    expect(rest).toHaveLength(4);
    const own = rest.indexOf(
      "When you get the California number, give each employee affected a Form W-2c (a corrected W-2), and ask California whether it wants one too. If the number is the only change, don't send the W-2c to SSA. This app doesn't make Form W-2c.",
    );
    expect(own).toBeGreaterThanOrEqual(0);
    expect(rest[own + 1]).toMatch(/^Reporting to California is separate/);
    expect(rest).toContain(T.NY);
    expect(rest[rest.indexOf(T.NY) + 1]).toBe(reporting("New York"));
    expect(rest.join(" ")).not.toContain("that state");
  });

  it("guard: other states alone keep their texts", () => {
    expect(card([w2(1, ["CA"])])).toEqual([
      "Your W-2s and W-3 show California in box 15 with the account number left blank.",
      "When you get the number, give each employee affected a Form W-2c (a corrected W-2), and ask California whether it wants one too. If the number is the only change, don't send it to SSA. This app doesn't make Form W-2c.",
      "Reporting to California is separate, and it has its own due dates. California may not accept your reports without the number, so keep trying to get it. Leaving the number blank doesn't change what you owe California. Any tax you withheld still has to be reported and paid on time.",
    ]);
    expect(card([w2(1, ["CA"]), w2(2, ["NC"])])[1]).toBe(
      "When you get a number, give each employee affected a Form W-2c (a corrected W-2), and ask that state whether it wants one too. If the number is the only change, don't send it to SSA. This app doesn't make Form W-2c.",
    );
  });

  it("guard: New York in a year not filed, on the card and in the form", () => {
    const rows = [w2(1, ["NY"])];
    const opening = "Your W-2s and W-3 show New York in box 15 with the account number left blank.";
    const texts = card(rows, { filed: false, canMarkFiled: true });
    expect(texts).toHaveLength(5);
    expect(texts[0]).toBe(opening);
    expect(texts[2]).toMatch(/^When you get the number: if you haven't filed with SSA yet, add it/);
    expect(texts[4]).toBe(OLD_REPORTING_NY);
    expect(release.releasedMarkFiledTexts(rows, [])[0]).toBe(opening);
  });
});

describe("W-2 list: a number left blank", () => {
  const text = (state: string, over: { filed?: boolean; kept?: boolean }) =>
    issues.w2IssueText(
      { code: "state_id_released", state },
      { legalName: "Ana One", year: 2026, ...over },
    );
  const old = (s: string) =>
    `The ${s} account number is left blank in box 15 of Ana One's W-2. The ${s} wages and any tax withheld still show. ${s} may still need the number, so get it as soon as you can.`;

  it.each(STATES)("%s in a filed year", (state) => {
    const s = NAME[state];
    expect(text(state, { filed: true })).toBe(
      `In this app, the ${s} account number is left blank in box 15 of Ana One's W-2. The ${s} wages and any tax withheld still show. See the W-3 section above.`,
    );
  });

  it("guard: another state, a year not filed, and a W-2 that keeps its number", () => {
    expect(text("CA", { filed: true })).toBe(old("California"));
    for (const state of STATES) expect(text(state, { filed: false })).toBe(old(NAME[state]));
    expect(text("NY", { filed: true, kept: true })).toBe(
      "Ana One already has a 2026 W-2 with the New York number on it, and that W-2 stays as it is. If you print it again, it still shows the number. Your own copy (Copy D) leaves it blank.",
    );
  });
});

describe("a filed year whose EIN is not known", () => {
  it("the banner: one employee, several", () => {
    expect(notRecorded.changedW2Banner(1, 2026)).toBe(
      "1 employee's 2026 W-2 changed after they got it. Don't give them a new copy from this app. We didn't record which EIN you filed with, so the EIN on it could be wrong. Contact support.",
    );
    expect(notRecorded.changedW2Banner(3, 2027)).toBe(
      "3 employees' 2027 W-2s changed after they got them. Don't give them new copies from this app. We didn't record which EIN you filed with, so the EIN on them could be wrong. Contact support.",
    );
  });

  it("the texts in a row", () => {
    expect(notRecorded.CHANGED_W2_TAG).toBe("W-2 changed: contact support");
    expect(notRecorded.DONT_PRINT_TEXT).toBe("Don't print a new copy. Contact support.");
    expect(notRecorded.CONTACT_SUPPORT_TEXT).toBe("Contact support");
    // PAY-316 T6 and W3: from 2026; an earlier year keeps the old text (pay-316-pr2-rows-web.test.ts).
    const compare = notRecorded.COMPARE_BEFORE_GIVING as string | ((year: number) => string);
    expect(typeof compare === "function" ? compare(2026) : compare).toBe(
      "We didn't record which EIN you filed with. Before you give this W-2 out, compare it with what you sent. If box b or any amount is different, don't give it out. Contact support.",
    );
  });
});

// The browser test covers what the page does; it can't see a log or a store.
it("the questions keep the answers out of storage, stores and logs, read from the source", () => {
  const source = readFileSync(resolve(ROOT, "apps/web/src/components/FilingQuestions.vue"), "utf8");
  expect(source).not.toMatch(/(local|session)Storage\b|defineStore\(|\bconsole\./);
});
