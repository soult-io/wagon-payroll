/**
 * PAY-222 part 2, PR 2 + 3: web copy and conditions for sending W-2s with a
 * state's account number left blank. Expected strings are typed out from the
 * final copy file, never imported. The web app has no test runner, so its pure
 * lib is tested here and the page wiring is read from the source.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ROOT } from "./pay-222-harness.js";

type WebRelease = typeof import("../../web/src/lib/w2-state-release.js");
type WebStateIds = typeof import("../../web/src/lib/state-id-copy.js");
type WebIssues = typeof import("../../web/src/lib/w2-issues.js");

const load = (name: string) => import(resolve(ROOT, `apps/web/src/lib/${name}.ts`));
const release = (await load("w2-state-release")) as WebRelease;
const stateIds = (await load("state-id-copy")) as WebStateIds;
const issues = (await load("w2-issues")) as WebIssues;
const src = (path: string) =>
  readFileSync(resolve(ROOT, "apps/web/src", path), "utf8").replace(/\s+/g, " ");

type Row = Parameters<WebRelease["stateHoldItems"]>[0]["rows"][number];
type Given = Parameters<WebRelease["stateHoldItems"]>[0]["given"][number];
type Issue = Row["issues"][number];

const DUE = "2027-02-01";
const NO_SSA =
  "If the number is the only change, don't send it to SSA. This app doesn't make Form W-2c.";

const block = (code: Issue["code"], state?: string): Issue => ({
  code,
  severity: "block",
  ...(state ? { state } : {}),
});
const missing = (state = "CA") => block("missing_state_id", state);
const releasedIssue = (state = "CA"): Issue => ({
  code: "state_id_released",
  severity: "warn",
  state,
});

const NAMES = ["", "Ana One", "Ben Two", "Cal Three", "Dee Four"];
function row(employeeId: number, rowIssues: Issue[], over: Partial<Row> = {}): Row {
  const states = [...new Set(rowIssues.flatMap((i) => (i.state ? [i.state] : [])))];
  return {
    employeeId,
    legalName: NAMES[employeeId] ?? `Employee ${employeeId}`,
    issues: rowIssues,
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
    ...over,
  };
}
const paper = { consented: false } as const;
const given = (employeeId: number, otherChange = false, state = "CA"): Given => ({
  state,
  employeeId,
  otherChange,
});

function items(rows: Row[], g: Given[] = [], over = {}) {
  return release.stateHoldItems({
    rows,
    given: g,
    year: 2026,
    loaded: true,
    formAvailable: true,
    filed: false,
    yearOnHold: false,
    ...over,
  });
}
function item(rows: Row[], g: Given[] = [], state = "CA") {
  const found = items(rows, g).find((i) => i.hold.state === state);
  if (!found) throw new Error(`no item for ${state}`);
  return found;
}

describe('1. "W-2s that need attention": the per-state item', () => {
  it("shows one item per state in code order; none when a release is not possible", () => {
    const rows = [row(1, [missing("NC")]), row(2, [missing("CA")]), row(3, [missing("CA")])];
    expect(items(rows).map((i) => [i.heading, i.tag])).toEqual([
      ["California account number", "Holds 2 W-2s"],
      ["North Carolina account number", "Holds 1 W-2"],
    ]);
    for (const off of [
      { loaded: false },
      { formAvailable: false },
      { filed: true },
      { yearOnHold: true },
      { year: 2025 },
    ]) {
      expect(items(rows, [], off), JSON.stringify(off)).toEqual([]);
    }
    expect(items([row(1, [block("ssn_unreadable")])])).toEqual([]);
    expect(items([row(1, [releasedIssue()])])).toEqual([]);
  });

  it("the tag counts W-2s that also have another problem", () => {
    const rows = [row(1, [missing()]), row(2, [missing(), block("ssn_unreadable")])];
    expect(item(rows).tag).toBe("Holds 2 W-2s");
  });

  it("how to fix it: first matching row", () => {
    const fix = (code: Issue["code"], state = "CA", g: Given[] = []) =>
      item([row(1, [block(code, state)])], g, state).fix;
    expect(fix("missing_state_id")).toBe(
      "Try to get the number first. It's the account number you use to pay California the income tax you withhold. Look on letters from California or in your online account there, or ask California. If you haven't registered with California as an employer, do that now. Then add the number under Config → Company → State tax account numbers.",
    );
    expect(fix("state_id_unreadable")).toBe(
      "If you have your California account number, type it in again under Config → Company → State tax account numbers.",
    );
    expect(fix("state_id_too_long")).toBe(
      "Check the saved number against the paperwork California sent you. If it has a typo, fix it under Config → Company → State tax account numbers.",
    );
    const onW2 =
      "Your California number is on a 2026 W-2 you already gave out. If it's right, copy it from there and add it under Config → Company → State tax account numbers.";
    expect(fix("state_id_unreadable", "CA", [given(1)])).toBe(onW2);
    expect(fix("missing_state_id", "CA", [given(1, true)])).toBe(onW2);
    // New York and Illinois win over a number on a given W-2.
    expect(fix("state_id_too_long", "NY", [given(1, false, "NY")])).toBe(
      "Try to fix the number first. For New York, it's usually your EIN, plus any extra digits New York gave you. Check your EIN under Config → Company → Company profile, and your New York number under State tax account numbers.",
    );
    expect(fix("missing_state_id", "IL")).toMatch(/^Try to fix the number first\. For Illinois,/);
  });

  it("the offer (and with it the button): ready, waiting, kept, none", () => {
    expect(release.sendWithoutLabel("NC")).toBe("Send without the North Carolina number");
    expect(item([row(1, [missing()])]).offer).toBe(
      "Can't get the number in time? You can send Ana One's W-2 with the California account number left blank.",
    );
    expect(item([1, 2, 3].map((id) => row(id, [missing()]))).offer).toBe(
      "Can't get the number in time? You can send these 3 W-2s with the California account number left blank: Ana One, Ben Two and Cal Three.",
    );
    const two = [missing("CA"), missing("NC")];
    expect(item([row(1, two)]).offer).toBe(
      "Can't get the number in time? Ana One also needs at least one other state's number. You can send the W-2 without these numbers, one state at a time.",
    );
    expect(item([row(1, two), row(2, two)]).offer).toBe(
      "Can't get the number in time? Ana One and Ben Two also need at least one other state's number. You can send their W-2s without these numbers, one state at a time.",
    );
    // Addendum test 17: only kept rows, no date condition.
    expect(item([row(1, [missing()])], [given(1)]).offer).toBe(
      "Can't get the number in time to file with SSA? You can file with it left blank. W-2s you already gave out stay as they are.",
    );
    // Hidden: every held W-2 also has another kind of problem.
    expect(item([row(1, [missing(), block("ssn_unreadable")])]).offer).toBeNull();
    expect(item([row(1, [missing(), block("ssn_unreadable")])], [given(1)]).offer).toBeNull();
  });
});

function dialog(rows: Row[], g: Given[] = [], over: { late?: boolean; state?: string } = {}) {
  return release.releaseDialogContent({
    hold: item(rows, g, over.state).hold,
    rows,
    given: g,
    year: 2026,
    dueDate: DUE,
    late: over.late ?? false,
  });
}
const BOX15 =
  "Box 15 shows California with no account number. The California wages and any tax withheld still show.";

describe("2. confirm dialog", () => {
  it("fixed lines", () => {
    expect(release.releaseLeadText("CA")).toBe(
      "Only do this if you can't get the California number in time. If you have it, add it instead.",
    );
    expect(release.RELEASE_NEXT_TEXT).toBe(
      "When you get the number, look at the W-3 section of this page for what to do next.",
    );
    expect(release.RELEASE_FINAL_TEXT).toBe("This can't be undone.");
  });

  it("one ready, electronic, nothing else held", () => {
    expect(dialog([row(1, [missing()])])).toEqual({
      title: "Send 1 W-2 without the California number?",
      ready: { heading: "This W-2 will be ready:", items: ["Ana One · Delivery: electronic"] },
      noneReady: null,
      held: null,
      bullets: [
        BOX15,
        "Where Delivery is electronic, we email the employee that their W-2 is ready to download.",
      ],
      confirmLabel: "Send without the number",
      busyLabel: "Sending…",
    });
  });

  it("several ready; outdated consent is paper; not late and late", () => {
    const rows = [
      row(1, [missing()], paper),
      row(2, [missing()], { consentOutdated: true }),
      row(3, [missing()]),
    ];
    const d = dialog(rows);
    expect(d.title).toBe("Send 3 W-2s without the California number?");
    expect(d.ready).toEqual({
      heading: "These W-2s will be ready:",
      items: [
        "Ana One · Delivery: paper",
        "Ben Two · Delivery: paper",
        "Cal Three · Delivery: electronic",
      ],
    });
    expect(d.bullets[2]).toBe(
      "Where Delivery is paper, print the W-2 and give or mail it by February 1, 2027. We don't mail paper W-2s.",
    );
    expect(dialog(rows, [], { late: true }).bullets[2]).toBe(
      "Where Delivery is paper, print the W-2 and give or mail it now. We don't mail paper W-2s.",
    );
  });

  it("repeat: the employee may already have the same W-2 with the number blank", () => {
    const rows = [
      row(1, [missing()], { ...paper, furnished: "printed" }),
      row(2, [missing()], { furnished: "online" }),
    ];
    expect(dialog(rows).bullets.slice(1)).toEqual([
      "Where Delivery is electronic, we email the employee that their W-2 is ready to download, unless they already have the same W-2 with the number left blank.",
      "Where Delivery is paper, print the W-2 and give or mail it by February 1, 2027, unless you already gave them the same W-2 with the number left blank. We don't mail paper W-2s.",
    ]);
    expect(dialog(rows, [], { late: true }).bullets[2]).toBe(
      "Where Delivery is paper, print the W-2 and give or mail it now, unless you already gave them the same W-2 with the number left blank. We don't mail paper W-2s.",
    );
    // A given W-2 with the number on it is not a repeat.
    const changed = [row(1, [missing()], { furnished: "online" })];
    expect(dialog(changed, [given(1, true)]).bullets).toEqual([
      BOX15,
      "Where Delivery is electronic, we email the employee that their W-2 is ready to download.",
      "Ana One's W-2 has other changes, so they'll need a corrected copy. The California number will be blank on it. If the number on their current W-2 is right, select Cancel and add that number first.",
    ]);
  });

  it("held list: what is left to fix, state-ID labels with the state, the later-blank sentence", () => {
    const rows = [
      row(1, [missing()]),
      row(2, [missing("CA"), missing("NJ")]),
      row(3, [missing(), block("ssn_unreadable")]),
      row(4, [block("address_unreadable")]),
    ];
    expect(dialog(rows).held).toEqual({
      heading: "These W-2s stay on hold:",
      items: [
        "Ben Two: State number missing (New Jersey)",
        "Cal Three: SSN unreadable",
        "Dee Four: Address unreadable",
      ],
      note: "When the rest is fixed, the W-2s for Ben Two and Cal Three will also have the California number left blank, unless you add the number first.",
    });
    expect(dialog(rows.slice(0, 2)).held).toEqual({
      heading: "This W-2 stays on hold:",
      items: ["Ben Two: State number missing (New Jersey)"],
      note: "When the rest is fixed, Ben Two's W-2 will also have the California number left blank, unless you add the number first.",
    });
    // Kept and unrelated W-2s don't count for that sentence.
    expect(dialog(rows, [given(2), given(3)]).held?.note).toBeNull();
  });

  it("none ready: waiting only, kept only", () => {
    const waiting = dialog([row(1, [missing("CA"), missing("NC")])]);
    expect(waiting).toMatchObject({
      title: "Leave the California number blank?",
      ready: null,
      noneReady: "No W-2 will be ready yet.",
      bullets: [],
      confirmLabel: "Leave the number blank",
      busyLabel: "Saving…",
    });
    const one = dialog([row(1, [missing()])], [given(1)]);
    expect(one).toMatchObject({ ready: null, noneReady: null, held: null });
    expect(one.bullets).toEqual([
      "Ana One already has a 2026 W-2 with a California number on it. That W-2 stays as it is, and they won't get a new one.",
    ]);
    const two = dialog([row(1, [missing()]), row(2, [missing()])], [given(1), given(2)]);
    expect(two.bullets).toEqual([
      "Ana One and Ben Two already have 2026 W-2s with a California number on them. Those W-2s stay as they are, and they won't get new ones.",
    ]);
  });

  it("errors: each 409 closes, anything else can be tried again", () => {
    const fail = (code: string | null) => release.releaseFailure(code, "CA", 2026);
    expect(fail("w2_year_filed")).toEqual({
      retry: false,
      text: "Nothing was changed. The 2026 W-2/W-3 is already marked as filed. If an employee still needs a W-2, contact support.",
    });
    expect(fail("w2_year_on_hold")).toEqual({
      retry: false,
      text: "Nothing was changed. Something is holding every 2026 W-2. Close this window to see what to fix, then try again.",
    });
    expect(fail("state_id_not_held")).toEqual({
      retry: false,
      text: "Nothing was changed. No 2026 W-2 is on hold for your California account number now. Someone may have added the number or sent the W-2s already. Close this window to see the current list.",
    });
    expect(fail("w2_not_available")).toEqual({
      retry: false,
      text: "Nothing was changed. 2026 W-2s can't go out before January 1, 2027.",
    });
    expect(fail(null)).toEqual({
      retry: true,
      text: "We can't tell whether that went through. Check your connection and try again. Trying again is safe.",
    });
  });
});

describe("3. toast after success", () => {
  function toast(before: Row[], after: Row[], over: object = {}, g: Given[] = []) {
    return release.releaseToast({
      hold: item(before, g).hold,
      rows: after,
      dueDate: DUE,
      late: false,
      stillHeld: 0,
      ...over,
    });
  }
  const held = (n: number, over: Partial<Row> = {}) =>
    [1, 2, 3].slice(0, n).map((id) => row(id, [missing()], over));
  const done = (n: number, over: Partial<Row> = {}) =>
    [1, 2, 3].slice(0, n).map((id) => row(id, [releasedIssue()], over));

  it("nothing to print", () => {
    expect(toast(held(1), done(1))).toEqual({
      sticky: false,
      summary: "Number left blank",
      detail: "1 W-2 is no longer on hold.",
    });
    expect(toast(held(3), done(3), { stillHeld: 1 }).detail).toBe(
      "3 W-2s are no longer on hold. 1 W-2 is still on hold.",
    );
    // Paper, but the employee already has it: nothing to print.
    expect(toast(held(1, paper), done(1, { ...paper, furnished: "printed" })).sticky).toBe(false);
  });

  it("to print: one, several, late, corrected, mixed", () => {
    expect(toast(held(1, paper), done(1, paper))).toEqual({
      sticky: true,
      summary: "Print 1 W-2",
      detail:
        "Select Print packet for Ana One, then give or mail it by February 1, 2027. We don't mail paper W-2s.",
    });
    expect(toast(held(2, paper), done(2, paper), { stillHeld: 2 })).toEqual({
      sticky: true,
      summary: "Print 2 W-2s",
      detail:
        "Select Print packet for Ana One and Ben Two, then give or mail them by February 1, 2027. We don't mail paper W-2s. 2 W-2s are still on hold.",
    });
    const fix = { ...paper, furnished: "printed", corrected: true, correctionToFurnish: true };
    const corrected = done(1, fix as Partial<Row>);
    expect(toast(held(1, paper), corrected, { late: true }).detail).toBe(
      "Select Print corrected W-2 for Ana One, then give or mail it now. We don't mail paper W-2s.",
    );
    const mixed = [...corrected, row(2, [releasedIssue()], paper), row(3, [releasedIssue()])];
    expect(toast(held(3), mixed).detail).toBe(
      "Select Print packet or Print corrected W-2 for Ana One and Ben Two, then give or mail them by February 1, 2027. We don't mail paper W-2s.",
    );
  });

  it("none released", () => {
    const waiting = [row(1, [missing("CA"), missing("NC")])];
    expect(toast(waiting, waiting, { stillHeld: 1 })).toEqual({
      sticky: true,
      summary: "Still on hold",
      detail:
        'The California number will be left blank, but no W-2 is ready yet. See what else is needed under "W-2s that need attention".',
    });
    expect(toast(held(1), done(1), {}, [given(1)])).toEqual({
      sticky: true,
      summary: "Number left blank",
      detail: "W-2s you already gave out stay as they are.",
    });
  });
});

describe("4. the released issue on a W-2 and the count banner", () => {
  it("tag and both sentences", () => {
    const issue = releasedIssue();
    const ctx = { legalName: "Ana One", year: 2026 };
    expect(issues.w2IssueLabel(issue)).toBe("State number left blank");
    expect(issues.w2IssueText(issue, ctx)).toBe(
      "The California account number is left blank in box 15 of Ana One's W-2. The California wages and any tax withheld still show. California may still need the number, so get it as soon as you can.",
    );
    expect(issues.w2IssueText(issue, { ...ctx, kept: true })).toBe(
      "Ana One already has a 2026 W-2 with the California number on it, and that W-2 stays as it is. If you print it again, it still shows the number. Your own copy (Copy D) leaves it blank.",
    );
    expect(release.keepsGivenW2([given(1)], "CA", 1)).toBe(true);
    expect(release.keepsGivenW2([given(1, true)], "CA", 1)).toBe(false);
    expect(release.keepsGivenW2([given(1)], "NC", 1)).toBe(false);
  });

  it("w2WarningsOnlyText: one and several", () => {
    expect(issues.w2WarningsOnlyText(1, 2026)).toBe(
      "1 W-2 for 2026 has something worth a second look. It isn't on hold.",
    );
    expect(issues.w2WarningsOnlyText(2, 2026)).toBe(
      "2 W-2s for 2026 have something worth a second look. None of them are on hold.",
    );
  });

  it("9. filed year: no sentence asks for a number", () => {
    const text = (code: Issue["code"]) =>
      issues.w2IssueText({ code, state: "CA" }, { legalName: "Ana One", year: 2026, filed: true });
    for (const code of ["missing_state_id", "state_id_unreadable", "state_id_too_long"] as const) {
      expect(text(code)).toBe(
        "There's a problem with the California account number for Ana One's 2026 W-2. This year is marked as filed, so contact support.",
      );
    }
    expect(text("missing_state_id_zero_tax")).toBe(
      "Ana One earned wages in California with no California tax withheld, so this W-2 can go out without a California account number. It will show the California wages with the number left blank.",
    );
  });
});

const OPEN_ONLY = "Your W-2s and W-3 show California in box 15 with the account number left blank.";
const KEPT_STAY = " W-2s you already gave out with the number on them stay as they are.";

describe("5. W-3 card", () => {
  function card(rows: Row[], g: Given[] = [], over = {}) {
    return release.releasedCardTexts({
      rows,
      given: g,
      dueDate: DUE,
      late: false,
      held: false,
      filed: false,
      canMarkFiled: true,
      ...over,
    });
  }
  const ca = [row(1, [releasedIssue()])];
  const three = [row(1, [releasedIssue("NC"), releasedIssue("CA")]), row(2, [releasedIssue("OR")])];

  it("nothing released: no text", () => {
    expect(card([row(1, [missing()])])).toEqual([]);
  });

  it("one state, not filed, not late, nothing held", () => {
    expect(card(ca)).toEqual([
      OPEN_ONLY,
      "File with SSA by February 1, 2027, even if you don't have the number yet. SSA doesn't use state account numbers. If SSA's online form won't take a blank box, don't make up a number. Contact SSA by February 1, 2027.",
      "When you get the number: if you haven't filed with SSA yet, add it under Config → Company → State tax account numbers, and we make corrected W-2s. You print the paper ones. If you already sent W-2s to California, ask California how to correct them.",
      "Already filed with SSA? Select Mark as filed before you do anything else, and don't add the number in the app.",
      "Reporting to California is separate, and it has its own due dates. California may not accept your reports without the number, so keep trying to get it. Leaving the number blank doesn't change what you owe California. Any tax you withheld still has to be reported and paid on time.",
    ]);
  });

  it("a zero-tax W-2 that keeps its number: the card and the dialog say so", () => {
    const rows = [
      ...ca,
      row(2, [{ code: "missing_state_id_zero_tax", severity: "warn", state: "CA" }]),
    ];
    expect(card(rows, [given(2)])[0]).toBe(OPEN_ONLY + KEPT_STAY);
    expect(release.releasedMarkFiledTexts(rows, [given(2)])[0]).toBe(OPEN_ONLY + KEPT_STAY);
    // Another box changed, or the number is another state's: it doesn't stay.
    expect(card(rows, [given(2, true)])[0]).toBe(OPEN_ONLY);
    expect(card(rows, [{ ...given(2), state: "NC" }])[0]).toBe(OPEN_ONLY);
  });

  it("no number on file and nothing released: says when a given W-2 keeps its number", async () => {
    const filing: typeof import("../../web/src/lib/w2-filing.js") = await load("w2-filing");
    const text =
      "Your W-2s and W-3 show California in box 15 with no California account number, because we don't have one on file. Some states require the number on the W-2. If California gave you one, add it under Config → Company → State tax account numbers before you file. If you don't have one, ask California whether you need it.";
    expect(filing.box15MissingIdText("CA")).toBe(text);
    expect(filing.box15MissingIdText("CA", true)).toBe(
      "Your W-2s and W-3 show California in box 15 with no California account number, because we don't have one on file. W-2s you already gave out with the number on them stay as they are. Some states require the number on the W-2. If California gave you one, add it under Config → Company → State tax account numbers before you file. If you don't have one, ask California whether you need it.",
    );
  });

  it("SSA line: late, held, both; Mark as filed disabled", () => {
    expect(card(ca, [], { late: true })[1]).toBe(
      "Your SSA filing was due by February 1, 2027. File as soon as you can, even without the number. SSA doesn't use state account numbers. If SSA's online form won't take a blank box, don't make up a number. Contact SSA.",
    );
    const held = card(ca, [], { held: true, canMarkFiled: false });
    expect(held[1]).toBe(
      "Once no W-2s are on hold, file with SSA by February 1, 2027, even if you don't have the number yet. SSA doesn't use state account numbers. If SSA's online form won't take a blank box, don't make up a number. Contact SSA by February 1, 2027.",
    );
    expect(held[3]).toBe(
      "Already filed with SSA? Don't add the number in the app. Contact support.",
    );
    expect(card(ca, [], { late: true, held: true })[1]).toBe(
      "Your SSA filing was due by February 1, 2027. Once no W-2s are on hold, file as soon as you can, even without the number. SSA doesn't use state account numbers. If SSA's online form won't take a blank box, don't make up a number. Contact SSA.",
    );
  });

  it("opening: W-2s cover several states; a kept W-2", () => {
    const other = row(2, [{ ...missing("NC"), severity: "info" }]);
    expect(card([...ca, other])[0]).toBe(
      "Your W-2s with California on them have the California account number left blank in box 15.",
    );
    expect(card(ca, [given(1)])[0]).toBe(OPEN_ONLY + KEPT_STAY);
    expect(card(ca, [given(1, true)])[0]).toBe(OPEN_ONLY);
  });

  it("three states: names in code order, generic sentences", () => {
    const texts = card(three);
    expect(texts[0]).toBe(
      "Your W-2s with California, North Carolina and Oregon on them have those account numbers left blank in box 15.",
    );
    expect(texts[2]).toBe(
      "When you get a number: if you haven't filed with SSA yet, add it under Config → Company → State tax account numbers, and we make corrected W-2s. You print the paper ones. If you already sent W-2s to that state, ask it how to correct them.",
    );
    expect(texts[4]).toBe(
      "Reporting to California, North Carolina and Oregon is separate, and each has its own due dates. They may not accept your reports without the number, so keep trying to get it. Leaving a number blank doesn't change what you owe. Any tax you withheld still has to be reported and paid on time.",
    );
  });

  it("filed: Form W-2c replaces the SSA lines; left out when every W-2 is kept", () => {
    const texts = card(ca, [], { filed: true });
    expect(texts).toHaveLength(3);
    expect(texts[1]).toBe(
      `When you get the number, give each employee affected a Form W-2c (a corrected W-2), and ask California whether it wants one too. ${NO_SSA}`,
    );
    expect(card(three, [], { filed: true })[1]).toBe(
      `When you get a number, give each employee affected a Form W-2c (a corrected W-2), and ask that state whether it wants one too. ${NO_SSA}`,
    );
    const kept = card(ca, [given(1)], { filed: true });
    expect(kept).toHaveLength(2);
    expect(kept.join(" ")).not.toContain("W-2c");
  });
});

describe('6. "Mark as filed" dialog', () => {
  const LAST =
    "If you have the number now and haven't filed with SSA yet, select Cancel and add it first.";
  it("one employee, several, none (all kept), several states, nothing released", () => {
    const ca = (n: number) => [1, 2, 3].slice(0, n).map((id) => row(id, [releasedIssue()]));
    expect(release.releasedMarkFiledTexts(ca(1), [])).toEqual([
      OPEN_ONLY,
      "You can still record this filing.",
      `If you get the number later, you'll need to give Ana One a Form W-2c (a corrected W-2) and ask California whether it wants one too. ${NO_SSA}`,
      LAST,
    ]);
    expect(release.releasedMarkFiledTexts(ca(3), [given(3)])[2]).toBe(
      `If you get the number later, you'll need to give 2 employees a Form W-2c (a corrected W-2) and ask California whether it wants one too. ${NO_SSA}`,
    );
    expect(release.releasedMarkFiledTexts(ca(1), [given(1)])).toEqual([
      OPEN_ONLY + KEPT_STAY,
      "You can still record this filing.",
      LAST,
    ]);
    const both = [row(1, [releasedIssue("CA"), releasedIssue("NC")])];
    expect(release.releasedMarkFiledTexts(both, [])[2]).toBe(
      `If you get a number later, you'll need to give each employee affected a Form W-2c (a corrected W-2) and ask that state whether it wants one too. ${NO_SSA}`,
    );
    expect(release.releasedMarkFiledTexts([row(1, [missing()])], [])).toEqual([]);
  });
});

type IdList = Parameters<WebStateIds["stateIdSaveConfirm"]>[0] &
  Parameters<WebStateIds["stateIdRemoveParagraphs"]>[0] &
  Parameters<WebStateIds["releasedYearRefusedText"]>[0];
const savedRow = (stateCode: string, fromTaxYear: number) => ({
  stateCode,
  fromTaxYear,
  idMasked: "••••1234",
  source: "entered" as const,
});
const count = (employees: number, taxYear = 2026, stateCode = "CA") => ({
  stateCode,
  taxYear,
  employees,
});
const idList = (over: Partial<IdList> = {}): IdList => ({
  stateIds: [],
  needed: [],
  furnished: [],
  furnishedBlank: [],
  unreadable: [],
  hasEin: true,
  ...over,
});
const CA26 = { stateCode: "CA", fromTaxYear: 2026 };

describe("8.1 save confirm", () => {
  const ask = (over: Partial<IdList>) => stateIds.stateIdSaveConfirm(idList(over), CA26);
  const filedFirst = (years: string) =>
    `Have you already filed your ${years} W-2s with SSA? If so, select Cancel and mark the filing as filed. If you can't mark it as filed, contact support. Your employees need a Form W-2c, not the corrected W-2s this app makes.`;
  const SENT = "If you already sent W-2s to California, ask California how to correct them.";

  it("no given W-2 in the years covered: no confirm", () => {
    expect(ask({})).toBeNull();
    expect(ask({ furnished: [count(2, 2026, "NC")] })).toBeNull();
    const later = { stateIds: [savedRow("CA", 2027)], furnished: [count(2, 2027)] };
    expect(ask(later)).toBeNull();
  });

  it("number on, readable number saved: the existing sentence", () => {
    const got = ask({ stateIds: [savedRow("CA", 2026)], furnished: [count(1)] });
    expect(got?.header).toBe("Change the number on W-2s already given out?");
    expect(got?.paragraphs).toEqual([
      filedFirst("2026"),
      "1 employee already has their 2026 W-2 with your California account number on it. If you save a different number, they get a corrected W-2: if they get their W-2 online, we email them; if they get it on paper, you'll need to print and hand them a corrected copy. If you're typing the same number again, nothing changes and no one gets a corrected W-2.",
      SENT,
    ]);
  });

  it("number on, none saved or unreadable: only a different number corrects (PAY-294)", () => {
    const one =
      "1 employee already has their 2026 W-2 with a California number on it. If you save a different number, they get a corrected W-2: if they get their W-2 online, we email them; if they get it on paper, you'll need to print and hand them a corrected copy. If it's the same number and nothing else on the W-2 has changed, they keep the W-2 they have.";
    expect(ask({ furnished: [count(1)] })?.paragraphs[1]).toBe(one);
    expect(
      ask({ stateIds: [savedRow("CA", 2026)], unreadable: [CA26], furnished: [count(1)] })
        ?.paragraphs[1],
    ).toBe(one);
    expect(ask({ furnished: [count(3)] })?.paragraphs[1]).toBe(
      "3 employees already have their 2026 W-2 with a California number on it. If you save a different number, each of them gets a corrected W-2: employees who get their W-2 online are emailed, and you'll need to print and hand out corrected copies for the others. If it's the same number and nothing else on the W-2 has changed, they keep the W-2 they have.",
    );
  });

  it("blank on all: other header; one and several", () => {
    const got = ask({ furnished: [count(1)], furnishedBlank: [count(1)] });
    expect(got).toEqual({
      header: "Add the number to W-2s already given out?",
      paragraphs: [
        filedFirst("2026"),
        "1 employee already has their 2026 W-2 with the California number left blank. If you save this number, they get a corrected W-2: if they get their W-2 online, we email them; if they get it on paper, you'll need to print and hand them a corrected copy.",
        SENT,
      ],
    });
    const two = ask({ furnished: [count(2)], furnishedBlank: [count(2)] });
    expect(two?.paragraphs[1]).toBe(
      "2 employees already have their 2026 W-2 with the California number left blank. If you save this number, each of them gets a corrected W-2: employees who get their W-2 online are emailed, and you'll need to print and hand out corrected copies for the others.",
    );
  });

  it("blank, and a readable number is saved (too long for box 15): only a different number corrects", () => {
    const saved = { stateIds: [savedRow("CA", 2026)] };
    expect(
      ask({ ...saved, furnished: [count(1)], furnishedBlank: [count(1)] })?.paragraphs[1],
    ).toBe(
      "1 employee already has their 2026 W-2 with the California number left blank. If you save a different number, they get a corrected W-2: if they get their W-2 online, we email them; if they get it on paper, you'll need to print and hand them a corrected copy.",
    );
    expect(
      ask({ ...saved, furnished: [count(2)], furnishedBlank: [count(2)] })?.paragraphs[1],
    ).toBe(
      "2 employees already have their 2026 W-2 with the California number left blank. If you save a different number, each of them gets a corrected W-2: employees who get their W-2 online are emailed, and you'll need to print and hand out corrected copies for the others.",
    );
    const unreadable = { ...saved, unreadable: [CA26] };
    expect(
      ask({ ...unreadable, furnished: [count(1)], furnishedBlank: [count(1)] })?.paragraphs[1],
    ).toContain("If you save this number, they get");
  });

  it("a filed year's blank W-2s are not promised a corrected one", () => {
    const got = ask({ furnished: [count(2, 2027)], furnishedBlank: [count(3, 2026)] });
    expect(got?.header).toBe("Change the number on W-2s already given out?");
    expect(got?.paragraphs).toHaveLength(3);
    expect(got?.paragraphs.join(" ")).not.toContain("2026");
  });

  it("some on, some blank, over two years: each count and year on its own", () => {
    const got = ask({
      furnished: [count(3), count(2, 2027)],
      furnishedBlank: [count(1)],
    });
    expect(got?.header).toBe("Change the number on W-2s already given out?");
    expect(got?.paragraphs).toHaveLength(4);
    expect(got?.paragraphs[0]).toBe(filedFirst("2026 and 2027"));
    expect(got?.paragraphs[1]).toMatch(/^4 employees already have their 2026 and 2027 W-2 with a/);
    expect(got?.paragraphs[2]).toMatch(/^1 employee already has their 2026 W-2 with the/);
  });
});

describe("8.2 remove confirm", () => {
  const remove = (over: Partial<IdList>, target = savedRow("CA", 2026)) =>
    stateIds.stateIdRemoveParagraphs(idList({ stateIds: [target], ...over }), target);
  const HOLD =
    "If you remove it, W-2s that show California tax withheld, including ones you already gave out, go on hold until you add a number again or choose to send them without it.";

  it("nothing given out: the number, then the hold", () => {
    expect(remove({})).toEqual([
      "Remove California number ••••1234 (used from 2026)? You won't be able to see the full number again, so you'd need to type it in again to add it back.",
      HOLD,
    ]);
  });

  it("given out with the number: one and several; blank copies don't count", () => {
    expect(remove({ furnished: [count(1)] }).slice(1)).toEqual([
      "1 employee already has their 2026 W-2 with a California number on it. If the saved number is right, keep it. If it's wrong, replace it with the right one, and we'll make corrected W-2s.",
      HOLD,
    ]);
    expect(remove({ furnished: [count(5)], furnishedBlank: [count(3)] })[1]).toBe(
      "2 employees already have their 2026 W-2 with a California number on it. If the saved number is right, keep it. If it's wrong, replace it with the right one, and we'll make corrected W-2s.",
    );
    expect(remove({ furnished: [count(2)], furnishedBlank: [count(2)] })).toHaveLength(2);
  });

  it("falls back to an earlier number or the EIN: said only when W-2s were given out", () => {
    const later = savedRow("CA", 2027);
    const rows = { stateIds: [savedRow("CA", 2026), later] };
    expect(remove(rows, later)).toHaveLength(1);
    expect(remove({ ...rows, furnished: [count(1, 2027)] }, later)[2]).toBe(
      "If you remove it, we use your earlier California number instead. If that's a different number, employees who already have a W-2 with this number get a corrected one.",
    );
    const ny = savedRow("NY", 2026);
    expect(remove({}, ny)).toHaveLength(1);
    expect(remove({ furnished: [count(1, 2026, "NY")] }, ny)[2]).toBe(
      "If you remove it, we use your EIN instead, and employees who already have a W-2 with this number get a corrected one.",
    );
    expect(remove({ hasEin: false }, ny)[1]).toMatch(/^If you remove it, W-2s that show New York/);
  });
});

describe('8.3 "Still needed" and 8.4 refused save', () => {
  const rel = (filed: boolean, taxYear = 2026, releasedNoRecord: number | null = 0) => ({
    stateCode: "CA",
    taxYear,
    reason: "released" as const,
    filed,
    releasedNoRecord,
  });
  const W2C = `Your 2026 W-2s are marked as filed with the California number left blank. When you get the number, give each employee affected a Form W-2c (a corrected W-2), and ask California whether it wants one too. ${NO_SSA}`;

  it("released, not filed: the button shows", () => {
    const got = stateIds.stillNeeded(rel(false), []);
    expect(got.canAdd).toBe(true);
    expect(got.text).toBe(
      "Add your California account number when you get it. Your 2026 W-2s show California wages, and the number is left blank for now. If you've already filed them with SSA, mark the filing as filed instead, and don't add the number in the app. If you can't mark it as filed, contact support.",
    );
  });

  it("released, filed: no button; Form W-2c with a blank copy or no copy on record", () => {
    expect(stateIds.stillNeeded(rel(true), [count(1)])).toMatchObject({ text: W2C, canAdd: false });
    expect(stateIds.stillNeeded(rel(true, 2026, 1), []).text).toBe(W2C);
    // The count failed: say what to do rather than leave it out.
    expect(stateIds.stillNeeded(rel(true, 2026, null), []).text).toBe(W2C);
    expect(stateIds.stillNeeded(rel(true), [count(1, 2027), count(1, 2026, "NC")])).toMatchObject({
      text: "Your 2026 W-2s are marked as filed with the California number left blank. W-2s you already gave out with the number on them stay as they are.",
      canAdd: false,
    });
  });

  it("the other reasons are unchanged", () => {
    const need = (reason: "tax_withheld" | "wages_only") =>
      stateIds.stillNeeded({ stateCode: "NC", taxYear: 2026, reason }, []);
    expect(need("tax_withheld")).toEqual({
      text: "Add your North Carolina account number. Your 2026 W-2s show North Carolina tax withheld, so they stay on hold until you add the number or choose to send them without it.",
      severity: "warn",
      canAdd: true,
    });
    // A W-2 already given with the number on it stays as it is.
    expect(need("wages_only")).toEqual({
      text: "Your 2026 W-2s show North Carolina wages but no North Carolina tax withheld. W-2s you haven't given out yet will print without a North Carolina account number unless you add one. If North Carolina gave you a number, add it below.",
      severity: "info",
      canAdd: true,
    });
  });

  it("Add number fills in the earliest year that isn't filed (addendum test 17)", () => {
    const needed = [
      rel(true, 2026),
      rel(false, 2028),
      { stateCode: "CA", taxYear: 2027, reason: "tax_withheld" as const },
      { stateCode: "NC", taxYear: 2026, reason: "wages_only" as const },
    ];
    expect(stateIds.earliestNeededYear(needed, "CA")).toBe(2027);
    expect(stateIds.earliestNeededYear([rel(true)], "CA")).toBeNull();
  });

  it("refused save for a released filed year", () => {
    const refused = (over: Partial<IdList>, target = CA26) =>
      stateIds.releasedYearRefusedText(idList(over), target, "2027");
    const w2c =
      "Your 2026 W-2s are marked as filed with the California number left blank, so the number can't be added for 2026. Give each employee affected a Form W-2c (a corrected W-2) instead. If the number is the only change, don't send it to SSA. To use the number on later W-2s, set \"Use from tax year\" to 2027 and save again.";
    expect(refused({ needed: [rel(true)], furnishedBlank: [count(1)] })).toBe(w2c);
    expect(refused({ needed: [rel(true, 2026, 2)] })).toBe(w2c);
    expect(refused({ needed: [rel(true)] })).toBe(
      'Your 2026 W-2s are marked as filed with the California number left blank, so the number can\'t be added for 2026. To use the number on later W-2s, set "Use from tax year" to 2027 and save again.',
    );
    expect(refused({ needed: [rel(false)] })).toBeNull();
    expect(refused({ needed: [rel(true)] }, { stateCode: "NC", fromTaxYear: 2026 })).toBeNull();
    expect(refused({ needed: [rel(true)] }, { stateCode: "CA", fromTaxYear: 2027 })).toBeNull();
  });
});

describe("page wiring (source)", () => {
  const view = src("views/admin/AdminFilingDetailView.vue");
  const dialogSrc = src("components/StateIdReleaseDialog.vue");

  it("a release, and closing after an error, reload the whole filing before the toast", () => {
    expect(view).toMatch(/async function reloadAfterRelease\(\)[^{]*\{ await load\(\);/);
    expect(view).toMatch(
      /async function onReleased\([^{]*\{.*?await reloadAfterRelease\(\);.*?releaseToast\(/,
    );
    expect(view).toContain('@released="onReleased"');
    expect(view).toContain('@closed-after-error="reloadAfterRelease"');
    expect(dialogSrc).not.toContain("load()");
  });

  it("after a failed reload the toast uses the rows from before the release", () => {
    expect(view).toMatch(/async function load\(\) \{ loadedAll = false;/);
    expect(view).toMatch(/loadedAll = !w2LoadError\.value; \} catch \(err\)/);
    expect(view).toContain("rows: loadedAll ? w2Rows.value : before");
  });

  it("removing a number of a filed year is refused in words that hold for a blank W-2 too", () => {
    expect(src("components/StateTaxAccountNumbers.vue")).toContain(
      "`This number is saved for a year you've already marked as filed, so it can't be removed. If $",
    );
  });

  it("the button shows only with an offer, and the old box 15 warning hides when filed", () => {
    expect(view).toMatch(/<template v-if="item\.offer">.*?sendWithoutLabel\(item\.hold\.state\)/);
    expect(view).toContain("filed.value || releasedTexts.value.length > 0 ? null");
  });

  it("Escape and the close icon are off while busy", () => {
    expect(dialogSrc).toContain(':closable="!busy"');
    expect(dialogSrc).toContain(':close-on-escape="!busy"');
  });
});
