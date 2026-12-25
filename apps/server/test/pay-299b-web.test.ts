/**
 * PAY-299 part 2: web copy and conditions for changing the EIN once W-2s were
 * given out. Expected strings are typed out from the final copy file, never
 * imported. The web app has no test runner, so its pure lib is tested here and
 * the page wiring is read from the source.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ROOT } from "./pay-222-harness.js";

type WebEin = typeof import("../../web/src/lib/ein-copy.js");
type State = Parameters<WebEin["einDialogContent"]>[0];
type Status = State["einStatus"];
type Year = State["w2sGiven"][number];
type Save = Parameters<WebEin["einSaveToasts"]>[0];
type Payload = Parameters<WebEin["hasOtherEdits"]>[0];
type Saved = Parameters<WebEin["hasOtherEdits"]>[1];

const ein = (await import(resolve(ROOT, "apps/web/src/lib/ein-copy.ts"))) as WebEin;

const open = (taxYear: number, employees: number): Year => ({ taxYear, employees, filed: false });
const filed = (taxYear: number, employees: number): Year => ({ taxYear, employees, filed: true });
const state = (einStatus: Status, ...w2sGiven: Year[]): State => ({ einStatus, w2sGiven });
const text = (value: string) => ({ kind: "text", text: value });
const warn = (value: string) => ({ kind: "warn", text: value });

describe("section 2: help under the EIN field", () => {
  const NEW_EIN =
    "If your business got a new EIN, talk to a tax professional before you enter it here. W-2s for wages paid under the old EIN usually keep it.";

  it.each<[Status, string | null, string, string]>([
    [
      "readable",
      "•••••0001",
      "Current EIN: •••••0001. Leave this blank to keep it. We store it encrypted.",
      "Change this only to fix a wrong number. If your business got a new EIN, talk to a tax professional before you change it here. W-2s for wages paid under the old EIN usually keep it.",
    ],
    [
      "missing",
      null,
      "No EIN saved yet. It's the 9-digit number the IRS gave your business. We store it encrypted.",
      NEW_EIN,
    ],
    [
      "unreadable",
      null,
      "We can't read the EIN we have on file, so please type it again. We store it encrypted.",
      NEW_EIN,
    ],
  ])("%s", (status, masked, first, second) => {
    expect(ein.einHelp(status, masked)).toEqual([first, second]);
  });
});

const A2 =
  "If you left your New York or Illinois account number blank, we use your EIN there. Corrected W-2s will show the EIN you just typed there too. A state number you typed in yourself stays as it is.";
const B3 =
  "If you typed in a state number that includes the wrong EIN, change it under State tax account numbers right after you save. If you sent W-2s, payroll tax returns or unemployment reports to a state with the wrong EIN, ask the state agency you sent them to how to correct them.";
const B4 =
  'If you filed Forms 941 (your quarterly payroll tax returns) or other federal tax forms with a wrong EIN, ask the IRS or a tax professional how to fix them. If a Form 941 for the same year has a wrong EIN, also enter that EIN in box h of your Form W-3, "Other EIN used this year".';
const E =
  "Use the EIN your business had when it paid these wages. If you've gotten a new EIN since then, don't enter the new one here yet.";

/** The strings that differ between one employee in one year and everything else. */
const ONE = {
  a1: "If the employee's W-2 shows a different EIN, we make a corrected one. If they get their W-2 online, they usually have the corrected one by the next morning, and we email them.",
  b1: "If the employee gets their W-2 on paper, print the corrected copy and give or mail it to them. We don't mail paper W-2s.",
  b2: "Wait until the employee has the corrected copy before you mark the W-2s as filed in this app. Your SSA due date stays the same.",
  missing:
    "If you save, we make a corrected W-2 for the employee. If they get their W-2 online, they usually have the corrected one by the next morning, and we email them.",
  unreadable:
    "If you save, the employee may need a corrected W-2. If they get their W-2 online, they usually have the corrected one by the next morning, and we email them.",
  unreadableB1:
    "If the employee needs a corrected copy on paper, print it and give or mail it to them. We don't mail paper W-2s.",
};
const MANY: typeof ONE = {
  a1: "We make a corrected W-2 for everyone whose W-2 shows a different EIN. Employees who get their W-2 online usually have the corrected one by the next morning, and we email them.",
  b1: "Print the corrected copies for employees who get their W-2 on paper, and give or mail them. We don't mail paper W-2s.",
  b2: "Wait until everyone has their corrected copy before you mark the W-2s as filed in this app. Your SSA due date stays the same.",
  missing:
    "If you save, we make a corrected W-2 for each of these employees. Employees who get their W-2 online usually have the corrected one by the next morning, and we email them.",
  unreadable:
    "If you save, these employees may need a corrected W-2. Employees who get their W-2 online usually have the corrected one by the next morning, and we email them.",
  unreadableB1:
    "If anyone needs a corrected copy on paper, print it and give or mail it to them. We don't mail paper W-2s.",
};

const Q_2026 =
  "Did you already file your 2026 W-2s with Social Security (SSA) under a wrong EIN? If so, select Cancel and mark them as filed first. Your employees need Form W-2c, not the corrected W-2s this app makes. If you can't mark them as filed, or if SSA got the right EIN, contact support before you save.";
const Q_2026_BLANK =
  "Did you already file your 2026 W-2s with Social Security (SSA) with no EIN or a wrong one? If so, select Cancel and mark them as filed first. Your employees need Form W-2c, not the corrected W-2s this app makes. If you can't mark them as filed, or if SSA got the right EIN, contact support before you save.";
const INTRO_1 = "1 employee already has their 2026 W-2.";
const BLANK_1 = "1 employee already has their 2026 W-2 with the EIN left blank.";

interface Case {
  name: string;
  given: Year[];
  who: typeof ONE;
  intro: string;
  introBlank: string;
  q: string;
  qBlank: string;
  a3?: string;
}
const CASES: Case[] = [
  {
    name: "1 employee, one year",
    given: [open(2026, 1)],
    who: ONE,
    intro: INTRO_1,
    introBlank: BLANK_1,
    q: Q_2026,
    qBlank: Q_2026_BLANK,
  },
  {
    name: "an open year without employees is ignored",
    given: [open(2026, 1), open(2025, 0)],
    who: ONE,
    intro: INTRO_1,
    introBlank: BLANK_1,
    q: Q_2026,
    qBlank: Q_2026_BLANK,
  },
  {
    name: "3 employees, one year",
    given: [open(2026, 3)],
    who: MANY,
    intro: "3 employees already have their 2026 W-2.",
    introBlank: "3 employees already have their 2026 W-2 with the EIN left blank.",
    q: Q_2026,
    qBlank: Q_2026_BLANK,
  },
  {
    name: "2 open years with 1 employee each, unsorted",
    given: [open(2027, 1), open(2026, 1)],
    who: MANY,
    intro: "1 employee already has their 2026 W-2. 1 employee already has their 2027 W-2.",
    introBlank:
      "1 employee already has their 2026 W-2 with the EIN left blank. 1 employee already has their 2027 W-2 with the EIN left blank.",
    q: "Did you already file any of your 2026 and 2027 W-2s with Social Security (SSA) under a wrong EIN? If so, select Cancel and mark those years as filed first. Those employees need Form W-2c, not the corrected W-2s this app makes. If you can't mark a year as filed, or if SSA got the right EIN, contact support before you save.",
    qBlank:
      "Did you already file any of your 2026 and 2027 W-2s with Social Security (SSA) with no EIN or a wrong one? If so, select Cancel and mark those years as filed first. Those employees need Form W-2c, not the corrected W-2s this app makes. If you can't mark a year as filed, or if SSA got the right EIN, contact support before you save.",
  },
  {
    name: "2025 filed with 0 employees, 2026 open",
    given: [filed(2025, 0), open(2026, 1)],
    who: ONE,
    intro: INTRO_1,
    introBlank: BLANK_1,
    q: Q_2026,
    qBlank: Q_2026_BLANK,
    a3: "Your 2025 W-2s are marked as filed, so this doesn't correct them. After you save, we'll tell you what to do if their EIN is wrong too.",
  },
  {
    name: "3 open and 2 filed years, unsorted",
    given: [open(2027, 4), filed(2024, 2), open(2025, 2), filed(2023, 1), open(2026, 1)],
    who: MANY,
    intro:
      "2 employees already have their 2025 W-2. 1 employee already has their 2026 W-2. 4 employees already have their 2027 W-2.",
    introBlank:
      "2 employees already have their 2025 W-2 with the EIN left blank. 1 employee already has their 2026 W-2 with the EIN left blank. 4 employees already have their 2027 W-2 with the EIN left blank.",
    q: "Did you already file any of your 2025, 2026 and 2027 W-2s with Social Security (SSA) under a wrong EIN? If so, select Cancel and mark those years as filed first. Those employees need Form W-2c, not the corrected W-2s this app makes. If you can't mark a year as filed, or if SSA got the right EIN, contact support before you save.",
    qBlank:
      "Did you already file any of your 2025, 2026 and 2027 W-2s with Social Security (SSA) with no EIN or a wrong one? If so, select Cancel and mark those years as filed first. Those employees need Form W-2c, not the corrected W-2s this app makes. If you can't mark a year as filed, or if SSA got the right EIN, contact support before you save.",
    a3: "Your 2023 and 2024 W-2s are marked as filed, so this doesn't correct them. After you save, we'll tell you what to do if their EIN is wrong too.",
  },
];

describe("section 3: dialog, EIN readable", () => {
  const readable = {
    title: "Why are you changing your EIN?",
    intro: INTRO_1,
    choices: [
      { value: "typed_wrong", label: "The old number was typed wrong" },
      { value: "new_ein", label: "We got a new EIN, or the business changed" },
      { value: "not_sure", label: "I'm not sure" },
    ],
  };
  const one = state("readable", open(2026, 1));

  it("before a choice: no follow-up and only Cancel", () => {
    expect(ein.einDialogContent(one, null)).toEqual({
      ...readable,
      parts: [],
      primary: null,
      cancel: true,
    });
  });

  it.each(CASES)("typed wrong: $name", ({ given, who, intro, q, a3 }) => {
    expect(ein.einDialogContent(state("readable", ...given), "typed_wrong")).toEqual({
      ...readable,
      intro,
      parts: [
        warn(q),
        { kind: "list", heading: "When you save", items: [who.a1, A2, ...(a3 ? [a3] : [])] },
        { kind: "list", heading: "What you need to do", items: [who.b1, who.b2, B3, B4] },
      ],
      primary: { action: "save", label: "Save and correct W-2s" },
      cancel: true,
    });
  });

  it.each([
    [
      "new_ein" as const,
      [
        "Don't change it here yet. W-2s for wages you paid under your old EIN usually keep the old EIN, so a new EIN isn't a reason to correct the ones you gave out.",
        "This app puts one EIN on all of a year's W-2s. If you paid wages under both EINs in the same year, talk to a tax professional before you give out more W-2s or file more tax forms.",
        "Before you change the EIN here, finish and file the forms for what you paid under the old EIN: W-2s, Forms 941 and 940, and any Forms 1099-NEC. Save a copy of each. If you print Forms 941, 940 or 1099-NEC again after the change, they'll show the new EIN. Mark the W-2s as filed so they keep the old EIN.",
      ],
    ],
    [
      "not_sure" as const,
      [
        "Nothing has changed. Look for the letter the IRS sent when you got your EIN. If you can't find it, call the IRS and ask for Letter 147C, which confirms your EIN.",
        'If the number you just typed is the only EIN the IRS has given your business, come back and choose "The old number was typed wrong". If you have letters with two different EINs, talk to a tax professional first.',
      ],
    ],
  ])("%s: only Keep the current EIN", (choice, paragraphs) => {
    expect(ein.einDialogContent(one, choice)).toEqual({
      ...readable,
      parts: paragraphs.map(text),
      primary: { action: "keep", label: "Keep the current EIN" },
      cancel: false,
    });
  });
});

describe("section 4: dialog, EIN missing or unreadable", () => {
  it.each(CASES)("missing: $name", ({ given, who, introBlank, qBlank, a3 }) => {
    expect(ein.einDialogContent(state("missing", ...given), null)).toEqual({
      title: "Add your EIN to W-2s already given out?",
      intro: null,
      choices: [],
      parts: [
        text(introBlank),
        text(E),
        warn(qBlank),
        text(who.missing),
        ...(a3 ? [text(a3)] : []),
        text(who.b1),
        text(who.b2),
        text(
          "If you already sent W-2s to a state without an EIN, ask that state how to correct them.",
        ),
      ],
      primary: { action: "save", label: "Save and correct W-2s" },
      cancel: true,
    });
  });

  it.each(CASES)("unreadable: $name", ({ given, who, intro, q, a3 }) => {
    expect(ein.einDialogContent(state("unreadable", ...given), null)).toEqual({
      title: "Save this EIN?",
      intro: null,
      choices: [],
      parts: [
        text("We can't read the EIN we have on file, so we can't tell if this is the same number."),
        text(intro),
        text(E),
        warn(q),
        text(who.unreadable),
        text(A2),
        ...(a3 ? [text(a3)] : []),
        text(who.unreadableB1),
        text(
          "Check the W-2 list the next day. If anyone needs a corrected copy, wait until they have it before you mark the W-2s as filed in this app. Your SSA due date stays the same.",
        ),
        text(B3),
        text(B4),
      ],
      primary: { action: "save", label: "Save EIN" },
      cancel: true,
    });
  });
});

describe("the reason and the 409 body", () => {
  it.each([
    ["readable", "typed_wrong"],
    ["missing", "not_on_file"],
    ["unreadable", "not_on_file"],
  ] as const)("%s sends %s", (status, reason) => {
    expect(ein.einReason(status)).toBe(reason);
  });

  const CODE = "ein_reason_required";
  const given = [filed(2025, 0), open(2026, 3)];
  const refusal = (body?: Record<string, unknown>, status = 409, code = CODE) =>
    ein.einRefusal({ status, code, body });

  it.each(["readable", "missing", "unreadable"])("reads a %s body", (einStatus) => {
    const got = refusal({ error: CODE, einStatus, w2sGiven: given });
    expect(got).toMatchObject({ einStatus, w2sGiven: given });
  });

  it("is null for any other error", () => {
    const body = { error: CODE, einStatus: "readable", w2sGiven: given };
    expect(refusal(body, 409, "conflict")).toBeNull();
    expect(refusal(body, 400)).toBeNull();
  });

  it.each<[string, Record<string, unknown> | undefined]>([
    ["no body", undefined],
    ["an empty body", {}],
    ["no status", { w2sGiven: given }],
    ["an unknown status", { einStatus: "typo", w2sGiven: given }],
    ["no years", { einStatus: "readable" }],
    ["years that are not a list", { einStatus: "readable", w2sGiven: { taxYear: 2026 } }],
    ["a null entry", { einStatus: "readable", w2sGiven: [null] }],
    [
      "a year as text",
      { einStatus: "readable", w2sGiven: [{ ...open(2026, 1), taxYear: "2026" }] },
    ],
    ["no count", { einStatus: "readable", w2sGiven: [{ taxYear: 2026, filed: false }] }],
    ["no filed flag", { einStatus: "readable", w2sGiven: [{ taxYear: 2026, employees: 1 }] }],
    ["one bad entry of two", { einStatus: "readable", w2sGiven: [open(2026, 1), {}] }],
  ])("is null for %s", (_name, body) => {
    expect(refusal(body)).toBeNull();
  });
});

describe("section 5: errors in the dialog", () => {
  const RETRY =
    "We can't tell whether that was saved. Check your connection and try again. Trying again is safe.";
  const STOP =
    "Nothing was saved. Close this window and try again. If this keeps happening, contact support.";

  it.each<[number | null, string | null, string, string]>([
    [
      409,
      "ein_reason_required",
      "changed",
      "Nothing was saved. Something changed while this window was open. Read this again, then choose what to do.",
    ],
    [null, null, "retry", RETRY],
    [500, "internal", "retry", RETRY],
    [503, null, "retry", RETRY],
    [
      400,
      "invalid_body",
      "stop",
      "Nothing was saved. Close this window, check the company profile, and try again.",
    ],
    [403, "forbidden", "stop", STOP],
    [404, "not_found", "stop", STOP],
    [409, "conflict", "stop", STOP],
    [429, null, "stop", STOP],
  ])("%s %s", (status, code, kind, message) => {
    expect(ein.einFailure(status, code)).toEqual({ kind, text: message });
  });

  it("leaves a 401 to the session handling", () => {
    expect(ein.einFailure(401, "unauthorized")).toBeNull();
  });

  it("closing after an unclear save", () => {
    expect(ein.EIN_UNSURE_TEXT).toBe(
      "We can't tell whether your changes were saved. Check the current EIN under the EIN field before you try again.",
    );
  });
});

describe("section 6: toasts", () => {
  const C1 =
    "We make a corrected W-2 for everyone whose W-2 shows a different EIN. Employees who get their W-2 online usually have the corrected one by the next morning, and we email them.";
  const C1U =
    "Some employees may need a corrected W-2. Employees who get their W-2 online usually have the corrected one by the next morning, and we email them.";
  const C2_2026 =
    "To see who needs a paper copy, open Tax filings, set the year to 2026, and select the W-2/W-3 row. Wait until everyone has their corrected copy before you mark the W-2s as filed.";
  const C2_2026_2027 =
    "To see who needs a paper copy, open Tax filings. For each of 2026 and 2027, set the year and select the W-2/W-3 row. Wait until everyone has their corrected copy before you mark the W-2s as filed.";
  const C2_THREE =
    "To see who needs a paper copy, open Tax filings. For each of 2025, 2026 and 2027, set the year and select the W-2/W-3 row. Wait until everyone has their corrected copy before you mark the W-2s as filed.";
  const D_2025 =
    "Your 2025 W-2s are marked as filed, so this didn't correct them. If you filed them with a wrong EIN, you'll need two sets of Forms W-2c and W-3c, and each employee needs copies of their Forms W-2c. This app doesn't make those forms. See the IRS instructions for Forms W-2 and W-3, or ask a tax professional. If you also sent W-2s, payroll tax returns or unemployment reports to a state with the wrong EIN, ask the state agency you sent them to how to correct them. If your Forms 941 also had the wrong EIN, ask the IRS or a tax professional how to fix them. If your business got a new EIN, that alone isn't a reason to correct them.";
  const D_2024_2025 =
    "Your 2024 and 2025 W-2s are marked as filed, so this didn't correct them. If you filed them with a wrong EIN, you'll need two sets of Forms W-2c and W-3c, and each employee needs copies of their Forms W-2c. This app doesn't make those forms. See the IRS instructions for Forms W-2 and W-3, or ask a tax professional. If you also sent W-2s, payroll tax returns or unemployment reports to a state with the wrong EIN, ask the state agency you sent them to how to correct them. If your Forms 941 also had the wrong EIN, ask the IRS or a tax professional how to fix them. If your business got a new EIN, that alone isn't a reason to correct them.";
  const D_2025_BLANK =
    "Your 2025 W-2s are marked as filed, so this didn't correct them. If you filed them with no EIN or a wrong one, ask SSA (800-772-6270) or a tax professional how to correct them. This app doesn't make the forms for that. If you also sent W-2s, payroll tax returns or unemployment reports to a state with no EIN or a wrong one, ask the state agency you sent them to how to correct them.";

  const profileSaved = { type: "success", summary: "Company profile saved" };
  const T4 = {
    type: "info",
    summary: "Company profile saved",
    detail: "That's the EIN we already have. No W-2s were corrected.",
  };
  const T6 = { ...profileSaved, detail: "Your EIN is saved." };
  const sticky = (detail: string, summary = "EIN saved") => ({
    type: "stickyInfo",
    summary,
    detail,
  });
  const FILED_2025 = "Your 2025 W-2s";

  type Row = [string, Status, Year[], Partial<Save>, object[]];
  const dialog: Partial<Save> = { fromDialog: true };
  const retry: Partial<Save> = { fromDialog: true, einChanged: false };
  const same: Partial<Save> = { einChanged: false };
  const filed25 = [filed(2025, 0)];
  const open26 = [open(2026, 1)];
  const both = [open(2026, 1), filed(2025, 2)];

  const ROWS: Row[] = [
    ["T1, open and filed years", "readable", both, { einTyped: false, ...same }, [profileSaved]],
    ["T1, no EIN on file", "missing", filed25, { einTyped: false, ...same }, [profileSaved]],
    ["T2", "readable", open26, dialog, [sticky(`${C1} ${C2_2026}`)]],
    ["T2", "missing", open26, dialog, [sticky(`${C1} ${C2_2026}`)]],
    ["T3", "unreadable", open26, dialog, [sticky(`${C1U} ${C2_2026}`)]],
    [
      "T2, 2 open years, unsorted",
      "readable",
      [open(2027, 1), open(2026, 2), open(2025, 0)],
      dialog,
      [sticky(`${C1} ${C2_2026_2027}`)],
    ],
    [
      "T3, 3 open years, unsorted",
      "unreadable",
      [open(2027, 1), open(2025, 2), open(2026, 1)],
      dialog,
      [sticky(`${C1U} ${C2_THREE}`)],
    ],
    ["T2 + D", "readable", both, dialog, [sticky(`${C1} ${C2_2026}`), sticky(D_2025, FILED_2025)]],
    [
      "T2 + D",
      "missing",
      both,
      dialog,
      [sticky(`${C1} ${C2_2026}`), sticky(D_2025_BLANK, FILED_2025)],
    ],
    [
      "T3 + D",
      "unreadable",
      both,
      dialog,
      [sticky(`${C1U} ${C2_2026}`), sticky(D_2025, FILED_2025)],
    ],
    ["retry, T2 and not T4", "readable", open26, retry, [sticky(`${C1} ${C2_2026}`)]],
    ["retry, T2", "missing", open26, retry, [sticky(`${C1} ${C2_2026}`)]],
    ["retry, T3", "unreadable", open26, retry, [sticky(`${C1U} ${C2_2026}`)]],
    [
      "retry, T2 + D",
      "readable",
      both,
      retry,
      [sticky(`${C1} ${C2_2026}`), sticky(D_2025, FILED_2025)],
    ],
    ["T4, W-2s given out", "readable", open26, same, [T4]],
    ["T4, all filed", "readable", filed25, same, [T4]],
    ["T4, no W-2s", "readable", [], same, [T4]],
    ["T5", "readable", filed25, {}, [sticky(D_2025)]],
    ["T5", "missing", filed25, {}, [sticky(D_2025_BLANK)]],
    ["T5", "unreadable", filed25, {}, [sticky(D_2025)]],
    [
      "T5, 2 filed years, unsorted",
      "readable",
      [filed(2025, 3), filed(2024, 1)],
      {},
      [sticky(D_2024_2025)],
    ],
    ["T6", "readable", [], {}, [T6]],
    ["T6", "missing", [], {}, [T6]],
    ["T6", "unreadable", [], {}, [T6]],
    ["T6, filed but not changed", "unreadable", filed25, same, [T6]],
  ];

  it.each(ROWS)("%s (EIN was %s)", (_name, status, given, over, toasts) => {
    const save: Save = {
      before: state(status, ...given),
      after: state("readable", ...given),
      einTyped: true,
      einChanged: true,
      fromDialog: false,
      ...over,
    };
    expect(ein.einSaveToasts(save)).toEqual(toasts);
  });

  it("takes the years from the answer, and leaves C2 out when none is open any more", () => {
    const save = (...after: Year[]): Save => ({
      before: state("missing", open(2026, 1)),
      after: state("readable", ...after),
      einTyped: true,
      einChanged: true,
      fromDialog: true,
    });
    expect(ein.einSaveToasts(save(open(2027, 1), open(2026, 1)))).toEqual([
      sticky(`${C1} ${C2_2026_2027}`),
    ]);
    expect(ein.einSaveToasts(save(filed(2025, 1)))).toEqual([
      sticky(C1),
      sticky(D_2025_BLANK, FILED_2025),
    ]);
  });
});

describe("section 7: closing without a save", () => {
  it.each([
    ["cancel", false, "Nothing was saved. The EIN you typed is still in the EIN field."],
    [
      "cancel",
      true,
      "Nothing was saved. Everything you typed is still here. To save only your other changes, clear the EIN field and select Save company profile.",
    ],
    ["keep", false, "Your EIN hasn't changed."],
    [
      "keep",
      true,
      "Your EIN hasn't changed. Your other changes aren't saved yet. To save them, select Save company profile.",
    ],
  ] as const)("%s, other edits %s", (closedWith, otherEdits, message) => {
    expect(ein.einNotSavedText(closedWith, otherEdits)).toBe(message);
  });

  const address = {
    line1: "1 Test St",
    city: "Testville",
    state: "NY",
    zip: "00001",
    country: "US",
  };
  const blank = { line1: "", city: "", state: "", zip: "", country: "US" };
  const saved: Saved = { legalName: "Example Co", address };
  const payload: Payload = { legalName: "Example Co", address, ein: "00-0000002" };
  const reordered = {
    country: "US",
    zip: "00001",
    state: "NY",
    city: "Testville",
    line1: "1 Test St",
  };

  it.each<[string, Partial<Payload>, Partial<Saved>, boolean]>([
    ["only the EIN typed", {}, {}, false],
    ["the same address in another key order", { address: reordered }, {}, false],
    ["an empty saved line 2", {}, { address: { ...address, line2: "" } }, false],
    ["no saved address, none typed", { address: blank }, { address: null }, false],
    ["no saved address, one typed", {}, { address: null }, true],
    [
      "no saved address, only a line 2 typed",
      { address: { ...blank, line2: "Unit 2" } },
      { address: null },
      true,
    ],
    ["the name", { legalName: "Example Two" }, {}, true],
    ["line 1", { address: { ...address, line1: "2 Test St" } }, {}, true],
    ["a new line 2", { address: { ...address, line2: "Unit 2" } }, {}, true],
    ["line 2 removed", {}, { address: { ...address, line2: "Unit 2" } }, true],
    ["the city", { address: { ...address, city: "Sampletown" } }, {}, true],
    ["the state", { address: { ...address, state: "IL" } }, {}, true],
    ["the ZIP", { address: { ...address, zip: "00002" } }, {}, true],
    ["the country", { address: { ...address, country: "CA" } }, {}, true],
  ])("other edits: %s", (_name, typed, stored, expected) => {
    expect(ein.hasOtherEdits({ ...payload, ...typed }, { ...saved, ...stored })).toBe(expected);
  });
});

describe("recording the filing", () => {
  it.each<[string, string[], string | null]>([
    [
      "a missing state number",
      ["missing_state_id"],
      "Not marked as filed. A state account number is missing. Look at the state number in box 15 of the W-2s you filed. If it's your EIN plus extra digits, or a different number, go to Config → Company → State tax account numbers and add it exactly as you filed it, with \"Use from tax year\" set to 2026, even if that page says we're using your EIN for New York or Illinois. If a window asks whether you've already filed, select Cancel and contact support. Otherwise, save the number, then mark the form as filed. If it's only your EIN, or there's no number, reload this page and mark the form as filed again. If this message comes back, contact support.",
    ],
    ["an unreadable SSN first", ["missing_state_id", "ssn_unreadable"], "Social Security number"],
    ["an unreadable EIN first", ["missing_state_id", "ein_unreadable"], "EIN"],
    [
      "the SSN before the EIN",
      ["missing_state_id", "ein_unreadable", "ssn_unreadable"],
      "Social Security number",
    ],
    ["a code without its own text", ["state_id_too_long"], null],
  ])("refused: %s", async (_name, issues, expected) => {
    const { markFiledRefusalText } = (await import(
      resolve(ROOT, "apps/web/src/lib/w2-issues.ts")
    )) as typeof import("../../web/src/lib/w2-issues.js");
    const got = markFiledRefusalText(issues, 2026);
    if (expected === null || expected.startsWith("Not")) expect(got).toBe(expected);
    else expect(got).toContain(`Not marked as filed. We can't read the ${expected} saved for`);
  });

  it("the note has a paragraph each on a name or address changed, on an EIN changed and on one added after the filing date, for the W-2/W-3 only", async () => {
    const view = readFileSync(
      resolve(ROOT, "apps/web/src/views/admin/AdminFilingDetailView.vue"),
      "utf8",
    ).replace(/\s+/g, " ");
    const [note = ""] =
      view.match(/<Message(?:(?!<Message).)*mark-filed-identity-note.*?<\/Message>/) ?? [];
    expect(note).toContain("filing.formType === 'w2_w3'");
    // PAY-304, ruling 40: help that is always there, not an announcement.
    expect(note).toMatch(/ role="note"/);
    expect(note).toMatch(/ aria-live="off"/);
    expect([...note.matchAll(/<p\b[^>]*>(.*?)<\/p>/g)].map((m) => m[1]?.trim())).toEqual([
      "Before you record this, check that each name, each Social Security number, and your EIN match what you sent. You can see them on each W-2: select Download Copy D on this page. The app keeps a copy of them as filed. If anything is different, don't record the filing yet. Contact support. One exception: you changed or added your EIN here after the filing date, and only the EIN is different (in box b, and in box 15 if we use your EIN there). Then read on.",
      "{{ MARK_FILED_EMPLOYER_TEXT }}",
      "Was there an EIN here on the filing date, and did you change it later? Copy D shows the new EIN, but we record the one that was here on the filing date. If that's the EIN you sent, you can record the filing. If that EIN was wrong, you still need to correct it with SSA. If you sent the new EIN, any other one, or none, don't record the filing. Contact support.",
      "Was there no EIN here on the filing date, and did you add one later? Copy D shows the EIN on file now, even if you sent none or a different one. You can still select Record filing. If we need to know what you sent, we'll ask before we record anything.",
    ]);
    // PAY-304 (pay-304-item3-copy.md, M1).
    const { MARK_FILED_EMPLOYER_TEXT } = (await import(
      resolve(ROOT, "apps/web/src/lib/w2-employer-copy.ts")
    )) as { MARK_FILED_EMPLOYER_TEXT: string };
    expect(MARK_FILED_EMPLOYER_TEXT).toBe(
      "Another exception: is only your business name or address different from what you sent? You can still record the filing. If they changed here after the filing date, Copy D shows the new ones. We record the ones that were here on the filing date, if we can tell. Keep your own copy of what you sent. If you also changed or added your EIN here after the filing date, the next two paragraphs tell you whether you can record the filing.",
    );
  });
});

describe("page wiring, read from the source", () => {
  const src = (path: string) =>
    readFileSync(resolve(ROOT, "apps/web/src", path), "utf8").replace(/\s+/g, " ");
  const view = () => src("views/admin/AdminConfigView.vue");
  const dialog = () => src("components/EinChangeDialog.vue");
  const stateNumbers = () => src("components/StateTaxAccountNumbers.vue");
  /** The template without its comments. */
  const template = (source: string) => {
    const [first, ...rest] = source.slice(source.indexOf("<template>")).split("<!--");
    return [first, ...rest.map((part) => part.slice(part.indexOf("-->") + 3))].join("");
  };
  const found = (source: string, pattern: RegExp) => source.match(pattern)?.[1] ?? "(not found)";
  /** From a function's definition to the next one. */
  const body = (source: string, name: string) =>
    found(source, new RegExp(`((?:function|const) ${name}\\b.*?)(?= function |</script>)`));

  it("the first save carries no reason; a 409 opens the dialog", () => {
    expect(view()).toContain("einRefusal(");
    expect(view()).not.toContain("einChangeReason");
  });

  it("the dialog has one request: the same payload plus the reason", () => {
    expect(dialog().match(/putCompany\(/g)).toHaveLength(1);
    expect(dialog()).toMatch(/\.\.\.(props\.)?payload\b/);
    expect(dialog()).toMatch(/einChangeReason: einReason\(/);
  });

  it("Keep clears the EIN field and nothing else in the form", () => {
    const closed = body(view(), found(view(), /@closed="(\w+)/));
    expect(closed).toMatch(/(keep|cancel).*companyForm\.value\.ein = ""/);
    expect(closed).not.toMatch(/companyForm\.value(\.(?!ein\b)\w+)? = /);
  });

  it("the payload is dropped and never stored outside the component", () => {
    const held = found(view(), /:payload="(\w+)/);
    expect(view()).toMatch(new RegExp(`\\b${held}\\.value = (null|undefined)`));
    for (const source of [view(), dialog()])
      expect(source).not.toMatch(/(local|session)Storage\.|defineStore\(|\buse\w+Store\(/);
  });

  it("the state numbers reload without a remount or losing a typed number", () => {
    expect(stateNumbers()).toMatch(/defineExpose\(\{[^}]*\bload\b/);
    const load = body(stateNumbers(), "load");
    expect(load).toContain("stateIds()");
    expect(load).not.toContain("typed.value =");
    expect(view()).toMatch(/\.value\??\.load\(\)/);
    expect(view()).not.toMatch(/<StateTaxAccountNumbers[^>]*:key=/);
  });

  it("focus: title on open, error box on error, the save button once hidden", () => {
    const title = found(template(dialog()), /<template #header>(.*?)<\/template>/);
    expect(title).toContain('tabindex="-1"');
    expect(title).toContain("autofocus");
    expect(dialog()).toMatch(/\.focus\(/);
    expect(dialog()).toMatch(/@after-hide=/);
    expect(dialog()).toMatch(/emit\(["']hidden["']/);
    expect(body(view(), found(view(), /@hidden="(\w+)/))).toMatch(/focus/i);
  });

  it("the choices are a labelled radio group outside any form", () => {
    const html = template(dialog());
    const group = found(html, /(<\w+[^>]*role="radiogroup"[^>]*>)/);
    for (const attr of ["aria-labelledby=", "aria-describedby=", 'aria-required="true"'])
      expect(group).toContain(attr);
    const radio = found(html, /(<RadioButton[^>]*>)/);
    expect(radio).toMatch(/\bname=/);
    expect(radio).toMatch(/:(input-id|inputId)=/);
    expect(html).toMatch(/<label[^>]*:for=/);
    expect(html).toContain('role="status"');
    expect(dialog()).toContain("What to do next is shown below the choices.");
    expect(html).not.toMatch(/<form\b/i);
  });

  it("the dialog shows neither the typed EIN nor the mask", () => {
    expect(template(dialog())).not.toMatch(/payload|einMasked/);
  });

  it("both help paragraphs describe the EIN field", () => {
    const input = found(view(), /(<InputText[^>]*\bid="ein"[^>]*>)/);
    const ids = found(input, /aria-describedby="([^"]*)"/).split(" ");
    expect(ids).toHaveLength(2);
    // The ids may be written out or bound in a loop over the two texts.
    for (const id of ids)
      expect(view()).toMatch(
        new RegExp(`<(small|p|div|span)[^>]*id="\`?${id.replace(/\d+$/, "")}`),
      );
    expect(view()).toContain("einHelp(");
  });

  it("the not-saved message sits in a status container that is always on the page", () => {
    const containers = template(view()).match(/<\w+[^>]*role="status"[^>]*>/g) ?? [];
    expect(containers.some((tag) => !/v-(if|show|else)/.test(tag))).toBe(true);
    expect(view()).toContain("einNotSavedText(");
    expect(view()).toContain("EIN_UNSURE_TEXT");
  });
});
