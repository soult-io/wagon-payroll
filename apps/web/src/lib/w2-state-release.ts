/**
 * PAY-222 part 2: display logic and copy for sending W-2s with a state's
 * account number left blank (filing page, confirm dialog, toast, W-3 card,
 * "Mark as filed" dialog). Pure: no Vue, no I/O. The grouping comes from
 * stateIdHolds (@payroll/shared), the same helper the server uses.
 */

import {
  EIN_DEFAULT_STATES,
  isStateIdBlock,
  isStateIdBlockCode,
  joinLabels,
  keptKey,
  keptKeys,
  longIsoDate,
  releasedSsaText,
  STATE_ID_MIN_YEAR,
  type StateIdHold,
  type StateNumberGiven,
  stateIdHolds,
  stateName,
  usesEin,
  W2C_NOT_TO_SSA_OR_HERE,
  w2cWhenNumberArrivesText,
} from "@payroll/shared";
import { askAboutW2c, blankNumberText, GIVE_W2C, NO_W2C_FORM } from "./ein-state-copy";
import type { W2FiguresRow, W2Issue } from "./api";
import { box15MissingKept, KEPT_W2S_STAY, lineStates } from "./w2-filing";
import { w2IssueLabel } from "./w2-issues";

/** The W-2 list fields this copy reads. */
export type ReleaseRow = Pick<
  W2FiguresRow,
  | "employeeId"
  | "legalName"
  | "issues"
  | "stateLines"
  | "consented"
  | "consentOutdated"
  | "furnished"
  | "corrected"
  | "correctionToFurnish"
>;

const FIX_IN_CONFIG = "Config → Company → State tax account numbers";

/** Paper delivery: no online consent, or one on earlier terms. */
function isPaper(row: ReleaseRow): boolean {
  return !row.consented || row.consentOutdated;
}

/** The employee's given W-2 already shows the state's number: kept as it is, or changed since. */
function givenKind(
  given: readonly StateNumberGiven[],
  state: string | undefined,
  employeeId: number,
): "first" | "kept" | "changed" {
  if (keepsGivenW2(given, state, employeeId)) return "kept";
  return given.some((g) => g.state === state && g.employeeId === employeeId) ? "changed" : "first";
}

/** The given W-2 with the state's number on it stays in force. */
export function keepsGivenW2(
  given: readonly StateNumberGiven[],
  state: string | undefined,
  employeeId: number,
): boolean {
  return state !== undefined && keptKeys(given).has(keptKey(state, employeeId));
}

/** The W-2s with a block for the state's account number. */
function heldFor(rows: readonly ReleaseRow[], state: string): ReleaseRow[] {
  return rows.filter((r) => r.issues.some((i) => isStateIdBlock(i, state)));
}

function pick(rows: readonly ReleaseRow[], ids: readonly number[]): ReleaseRow[] {
  return rows.filter((r) => ids.includes(r.employeeId));
}

function names(rows: readonly ReleaseRow[]): string {
  return joinLabels(rows.map((r) => r.legalName));
}

// ------------------------------------------------ "W-2s that need attention"

export function sendWithoutLabel(state: string): string {
  return `Send without the ${stateName(state)} number`;
}

/** One state's item in the "W-2s that need attention" list. */
export interface StateHoldItem {
  hold: StateIdHold;
  heading: string;
  tag: string;
  fix: string;
  /** What a release does, next to the button; null = no button. */
  offer: string | null;
}

function fixText(hold: StateIdHold, year: number, onGivenW2: boolean): string {
  const s = stateName(hold.state);
  if ((EIN_DEFAULT_STATES as readonly string[]).includes(hold.state)) {
    return `Try to fix the number first. For ${s}, it's usually your EIN, plus any extra digits ${s} gave you. Check your EIN under Config → Company → Company profile, and your ${s} number under State tax account numbers.`;
  }
  if (onGivenW2) {
    return `Your ${s} number is on a ${year} W-2 you already gave out. If it's right, copy it from there and add it under ${FIX_IN_CONFIG}.`;
  }
  if (hold.reason === "state_id_unreadable") {
    return `If you have your ${s} account number, type it in again under ${FIX_IN_CONFIG}.`;
  }
  if (hold.reason === "state_id_too_long") {
    return `Check the saved number against the paperwork ${s} sent you. If it has a typo, fix it under ${FIX_IN_CONFIG}.`;
  }
  return `Try to get the number first. It's the account number you use to pay ${s} the income tax you withhold. Look on letters from ${s} or in your online account there, or ask ${s}. If you haven't registered with ${s} as an employer, do that now. Then add the number under ${FIX_IN_CONFIG}.`;
}

function offerText(hold: StateIdHold, rows: readonly ReleaseRow[]): string | null {
  const s = stateName(hold.state);
  const ready = pick(rows, hold.ready);
  const waiting = pick(rows, hold.waiting);
  if (ready.length === 1) {
    return `Can't get the number in time? You can send ${names(ready)}'s W-2 with the ${s} account number left blank.`;
  }
  if (ready.length > 1) {
    return `Can't get the number in time? You can send these ${ready.length} W-2s with the ${s} account number left blank: ${names(ready)}.`;
  }
  if (waiting.length === 1) {
    return `Can't get the number in time? ${names(waiting)} also needs at least one other state's number. You can send the W-2 without these numbers, one state at a time.`;
  }
  if (waiting.length > 1) {
    return `Can't get the number in time? ${names(waiting)} also need at least one other state's number. You can send their W-2s without these numbers, one state at a time.`;
  }
  if (hold.kept.length > 0) {
    return "Can't get the number in time to file with SSA? You can file with it left blank. W-2s you already gave out stay as they are.";
  }
  return null;
}

/** The per-state items; [] when a release isn't possible for the year at all. */
export function stateHoldItems(list: {
  rows: readonly ReleaseRow[];
  given: readonly StateNumberGiven[];
  year: number;
  loaded: boolean;
  formAvailable: boolean;
  filed: boolean;
  yearOnHold: boolean;
}): StateHoldItem[] {
  if (!list.loaded || !list.formAvailable || list.filed || list.yearOnHold) return [];
  if (list.year < STATE_ID_MIN_YEAR) return [];
  return stateIdHolds(list.rows, list.given).map((hold) => {
    const held = heldFor(list.rows, hold.state);
    const onGivenW2 = held.some((r) => givenKind(list.given, hold.state, r.employeeId) !== "first");
    return {
      hold,
      heading: `${stateName(hold.state)} account number`,
      tag: held.length === 1 ? "Holds 1 W-2" : `Holds ${held.length} W-2s`,
      fix: fixText(hold, list.year, onGivenW2),
      offer: offerText(hold, list.rows),
    };
  });
}

// ------------------------------------------------------------ confirm dialog

export interface ReleaseDialogContent {
  title: string;
  ready: { heading: string; items: string[] } | null;
  noneReady: string | null;
  held: { heading: string; items: string[]; note: string | null } | null;
  bullets: string[];
  confirmLabel: string;
  busyLabel: string;
}

/** The W-2s still on hold after the release, with what is left to fix on each. */
function heldAfter(rows: readonly ReleaseRow[], state: string, given: readonly StateNumberGiven[]) {
  const held = rows.flatMap((row) => {
    const left = row.issues.filter((i) => i.severity === "block" && !isStateIdBlock(i, state));
    return left.length > 0 ? [{ row, left }] : [];
  });
  if (held.length === 0) return null;
  const s = stateName(state);
  const blankLater = heldFor(
    held.map((h) => h.row),
    state,
  ).filter((r) => !keepsGivenW2(given, state, r.employeeId));
  let note: string | null = null;
  if (blankLater.length === 1) {
    note = `When the rest is fixed, ${names(blankLater)}'s W-2 will also have the ${s} number left blank, unless you add the number first.`;
  } else if (blankLater.length > 1) {
    note = `When the rest is fixed, the W-2s for ${names(blankLater)} will also have the ${s} number left blank, unless you add the number first.`;
  }
  return {
    heading: held.length === 1 ? "This W-2 stays on hold:" : "These W-2s stay on hold:",
    items: held.map(({ row, left }) => `${row.legalName}: ${left.map(blockLabel).join(", ")}`),
    note,
  };
}

function blockLabel(issue: W2Issue): string {
  const label = w2IssueLabel(issue);
  return issue.state && isStateIdBlockCode(issue.code)
    ? `${label} (${stateName(issue.state)})`
    : label;
}

/** How the ready W-2s reach the employees, by Delivery. */
function deliveryBullets(
  ready: readonly ReleaseRow[],
  repeat: boolean,
  dueDate: string,
  late: boolean,
): string[] {
  const bullets: string[] = [];
  if (ready.some((r) => !isPaper(r))) {
    const unless = repeat
      ? ", unless they already have the same W-2 with the number left blank"
      : "";
    bullets.push(
      `Where Delivery is electronic, we email the employee that their W-2 is ready to download${unless}.`,
    );
  }
  if (ready.some(isPaper)) {
    const when = late ? "now" : `by ${longIsoDate(dueDate)}`;
    const unless = repeat
      ? ", unless you already gave them the same W-2 with the number left blank"
      : "";
    bullets.push(
      `Where Delivery is paper, print the W-2 and give or mail it ${when}${unless}. We don't mail paper W-2s.`,
    );
  }
  return bullets;
}

function keptBullets(kept: readonly ReleaseRow[], s: string, year: number): string[] {
  if (kept.length === 0) return [];
  return [
    kept.length === 1
      ? `${names(kept)} already has a ${year} W-2 with a ${s} number on it. That W-2 stays as it is, and they won't get a new one.`
      : `${names(kept)} already have ${year} W-2s with a ${s} number on them. Those W-2s stay as they are, and they won't get new ones.`,
  ];
}

export function releaseDialogContent(input: {
  hold: StateIdHold;
  rows: readonly ReleaseRow[];
  given: readonly StateNumberGiven[];
  year: number;
  dueDate: string;
  late: boolean;
}): ReleaseDialogContent {
  const { hold, rows, given, year, dueDate, late } = input;
  const s = stateName(hold.state);
  const ready = pick(rows, hold.ready);
  const n = ready.length;
  const kindOf = (r: ReleaseRow) => givenKind(given, hold.state, r.employeeId);
  const repeat = ready.some((r) => r.furnished !== "none" && kindOf(r) === "first");
  const kept = heldFor(rows, hold.state).filter((r) => kindOf(r) === "kept");
  const changed = ready.filter((r) => kindOf(r) === "changed");
  const manyTitle = n === 1 ? "Send 1 W-2" : `Send ${n} W-2s`;
  return {
    title: n === 0 ? `Leave the ${s} number blank?` : `${manyTitle} without the ${s} number?`,
    ready:
      n === 0
        ? null
        : {
            heading: n === 1 ? "This W-2 will be ready:" : "These W-2s will be ready:",
            items: ready.map(
              (r) => `${r.legalName} · Delivery: ${isPaper(r) ? "paper" : "electronic"}`,
            ),
          },
    noneReady: n === 0 && hold.waiting.length > 0 ? "No W-2 will be ready yet." : null,
    held: heldAfter(rows, hold.state, given),
    bullets: [
      ...(n > 0
        ? [
            `Box 15 shows ${s} with no account number. The ${s} wages and any tax withheld still show.`,
          ]
        : []),
      ...deliveryBullets(ready, repeat, dueDate, late),
      ...keptBullets(kept, s, year),
      ...changed.map(
        (r) =>
          `${r.legalName}'s W-2 has other changes, so they'll need a corrected copy. The ${s} number will be blank on it. If the number on their current W-2 is right, select Cancel and add that number first.`,
      ),
    ],
    confirmLabel: n > 0 ? "Send without the number" : "Leave the number blank",
    busyLabel: n > 0 ? "Sending…" : "Saving…",
  };
}

/** First line of the dialog body. */
export function releaseLeadText(state: string): string {
  return `Only do this if you can't get the ${stateName(state)} number in time. If you have it, add it instead.`;
}

/** Last lines of the dialog body. */
export const RELEASE_NEXT_TEXT =
  "When you get the number, look at the W-3 section of this page for what to do next.";
export const RELEASE_FINAL_TEXT = "This can't be undone.";

/**
 * Why the release failed. `code` = the code of a 409, else null (network
 * error, 5xx, 400): then nothing is known, and trying again is safe.
 */
export function releaseFailure(
  code: string | null,
  state: string,
  year: number,
): { text: string; retry: boolean } {
  switch (code) {
    case "w2_year_filed":
      return {
        text: `Nothing was changed. The ${year} W-2/W-3 is already marked as filed. If an employee still needs a W-2, contact support.`,
        retry: false,
      };
    case "w2_year_on_hold":
      return {
        text: `Nothing was changed. Something is holding every ${year} W-2. Close this window to see what to fix, then try again.`,
        retry: false,
      };
    case "state_id_not_held":
      return {
        text: `Nothing was changed. No ${year} W-2 is on hold for your ${stateName(state)} account number now. Someone may have added the number or sent the W-2s already. Close this window to see the current list.`,
        retry: false,
      };
    case "w2_not_available":
      return {
        text: `Nothing was changed. ${year} W-2s can't go out before January 1, ${year + 1}.`,
        retry: false,
      };
    default:
      return {
        text: "We can't tell whether that went through. Check your connection and try again. Trying again is safe.",
        retry: true,
      };
  }
}

// --------------------------------------------------------------------- toast

export interface ReleaseToast {
  /** Stays until closed: it tells the owner what to do next. */
  sticky: boolean;
  summary: string;
  detail: string;
}

function printButtons(rows: readonly ReleaseRow[]): string {
  const corrected = rows.filter((r) => r.corrected).length;
  if (corrected === 0) return "Print packet";
  return corrected === rows.length ? "Print corrected W-2" : "Print packet or Print corrected W-2";
}

/** `hold` as the owner confirmed it; `rows` as reloaded after the release. */
export function releaseToast(input: {
  hold: StateIdHold;
  rows: readonly ReleaseRow[];
  dueDate: string;
  late: boolean;
  stillHeld: number;
}): ReleaseToast {
  const { hold, dueDate, late, stillHeld } = input;
  const n = hold.ready.length;
  if (n === 0) {
    return hold.waiting.length > 0
      ? {
          sticky: true,
          summary: "Still on hold",
          detail: `The ${stateName(hold.state)} number will be left blank, but no W-2 is ready yet. See what else is needed under "W-2s that need attention".`,
        }
      : {
          sticky: true,
          summary: "Number left blank",
          detail: "W-2s you already gave out stay as they are.",
        };
  }
  let still = "";
  if (stillHeld === 1) still = " 1 W-2 is still on hold.";
  else if (stillHeld > 1) still = ` ${stillHeld} W-2s are still on hold.`;
  const print = pick(input.rows, hold.ready).filter(
    (r) => isPaper(r) && (r.furnished === "none" || r.correctionToFurnish),
  );
  if (print.length === 0) {
    const done = n === 1 ? "1 W-2 is no longer on hold." : `${n} W-2s are no longer on hold.`;
    return { sticky: false, summary: "Number left blank", detail: `${done}${still}` };
  }
  const it = print.length === 1 ? "it" : "them";
  const when = late ? "now" : `by ${longIsoDate(dueDate)}`;
  return {
    sticky: true,
    summary: print.length === 1 ? "Print 1 W-2" : `Print ${print.length} W-2s`,
    detail: `Select ${printButtons(print)} for ${names(print)}, then give or mail ${it} ${when}. We don't mail paper W-2s.${still}`,
  };
}

// --------------------------------------- after a release: W-3 card, mark filed

/** Each W-2 and state with the number left blank. */
function releasedPairs(rows: readonly ReleaseRow[], given: readonly StateNumberGiven[]) {
  return rows.flatMap((r) =>
    r.issues.flatMap((i) =>
      i.code === "state_id_released" && i.state
        ? [
            {
              state: i.state,
              employeeId: r.employeeId,
              legalName: r.legalName,
              kept: keepsGivenW2(given, i.state, r.employeeId),
            },
          ]
        : [],
    ),
  );
}

function statesOf(pairs: readonly { state: string }[]): string[] {
  return [...new Set(pairs.map((p) => p.state))].sort((a, b) => (a < b ? -1 : 1));
}

/** `asSent` false: what the app shows, which may not be what was sent (PAY-304). */
function openingText(
  rows: readonly ReleaseRow[],
  given: readonly StateNumberGiven[],
  states: readonly string[],
  asSent = true,
): string {
  const joined = joinLabels(states.map(stateName));
  const your = asSent ? "Your" : "In this app, your";
  let text = `${your} W-2s with ${joined} on them have those account numbers left blank in box 15.`;
  if (states.length === 1) {
    text =
      lineStates(rows).length === 1
        ? `${your} W-2s and W-3 show ${joined} in box 15 with the account number left blank.`
        : `${your} W-2s with ${joined} on them have the ${joined} account number left blank in box 15.`;
  }
  // From `given`, not the released pairs: a zero-tax W-2 that keeps its number has no released issue.
  const kept = states.some((s) => box15MissingKept(given, s));
  return kept ? `${text} ${KEPT_W2S_STAY}` : text;
}

/** When the number arrives, before filing: `one` = the only released state's name. */
function numberArrivesText(one: string | null): string {
  const first = one ? "When you get the number" : "When you get a number";
  const last = one
    ? `If you already sent W-2s to ${one}, ask ${one} how to correct them.`
    : "If you already sent W-2s to that state, ask it how to correct them.";
  return `${first}: if you haven't filed with SSA yet, add it under ${FIX_IN_CONFIG}, and we make corrected W-2s. You print the paper ones. ${last}`;
}

/** Reporting to one state while its number is blank, in general. */
function reportingText(s: string): string {
  return `Reporting to ${s} is separate, and it has its own due dates. ${s} may not accept your reports without the number, so keep trying to get it. Leaving the number blank doesn't change what you owe ${s}. Any tax you withheld still has to be reported and paid on time.`;
}

/**
 * PAY-304: one state's paragraphs in a filed year with a blank Illinois or New
 * York number. Those two usually have their number already: it is the EIN.
 */
function filedStateTexts(state: string, lacking: boolean): string[] {
  const s = stateName(state);
  if (usesEin(state)) {
    return [
      ...(lacking ? [blankNumberText(state)] : []),
      `Reporting to ${s} is separate, and it has its own due dates. If you sent ${s} returns or reports with a wrong number or none, ask ${s} how to correct them. A missing number on your W-2s doesn't change what you owe ${s}. Any tax you withheld still has to be reported and paid on time.`,
    ];
  }
  const arrives = `When you get the ${s} number, ${GIVE_W2C}, and ${askAboutW2c(state)} If the number is the only change, don't send the W-2c to SSA. ${NO_W2C_FORM}`;
  return [...(lacking ? [arrives] : []), reportingText(s)];
}

/** W-3 card paragraphs while a state's number is left blank; [] when none is. */
export function releasedCardTexts(input: {
  rows: readonly ReleaseRow[];
  given: readonly StateNumberGiven[];
  dueDate: string;
  late: boolean;
  /** A W-2 is on hold, or the year is. */
  held: boolean;
  filed: boolean;
  canMarkFiled: boolean;
}): string[] {
  const pairs = releasedPairs(input.rows, input.given);
  const states = statesOf(pairs);
  if (states.length === 0) return [];
  if (input.filed && states.some(usesEin)) {
    return [
      openingText(input.rows, input.given, states, false),
      ...states.flatMap((state) =>
        filedStateTexts(
          state,
          pairs.some((p) => p.state === state && !p.kept),
        ),
      ),
    ];
  }
  const joined = joinLabels(states.map(stateName));
  const one = states.length === 1 ? joined : null;
  const texts = [openingText(input.rows, input.given, states)];
  if (!input.filed) {
    texts.push(
      releasedSsaText({ dueDate: input.dueDate, late: input.late, held: input.held }),
      numberArrivesText(one),
      input.canMarkFiled
        ? "Already filed with SSA? Select Mark as filed before you do anything else, and don't add the number in the app."
        : "Already filed with SSA? Don't add the number in the app. Contact support.",
    );
  } else if (pairs.some((p) => !p.kept)) {
    texts.push(
      one
        ? `When you get the number, ${w2cWhenNumberArrivesText(one)}`
        : `When you get a number, ${w2cWhenNumberArrivesText("that state")}`,
    );
  }
  texts.push(
    one
      ? reportingText(one)
      : `Reporting to ${joined} is separate, and each has its own due dates. They may not accept your reports without the number, so keep trying to get it. Leaving a number blank doesn't change what you owe. Any tax you withheld still has to be reported and paid on time.`,
  );
  return texts;
}

/** "Mark as filed" dialog paragraphs while a state's number is left blank; [] when none is. */
export function releasedMarkFiledTexts(
  rows: readonly ReleaseRow[],
  given: readonly StateNumberGiven[],
): string[] {
  const pairs = releasedPairs(rows, given);
  const states = statesOf(pairs);
  if (states.length === 0) return [];
  const affected = new Map(
    pairs.filter((p) => !p.kept).map((p) => [p.employeeId, p.legalName] as const),
  );
  const texts = [openingText(rows, given, states), "You can still record this filing."];
  if (affected.size > 0) {
    const s = stateName(states[0] ?? "");
    const who = affected.size === 1 ? [...affected.values()][0] : `${affected.size} employees`;
    texts.push(
      states.length === 1
        ? `If you get the number later, you'll need to give ${who} a Form W-2c (a corrected W-2) and ask ${s} whether it wants one too. ${W2C_NOT_TO_SSA_OR_HERE}`
        : `If you get a number later, you'll need to give each employee affected a Form W-2c (a corrected W-2) and ask that state whether it wants one too. ${W2C_NOT_TO_SSA_OR_HERE}`,
    );
  }
  texts.push(
    "If you have the number now and haven't filed with SSA yet, select Cancel and add it first.",
  );
  return texts;
}
