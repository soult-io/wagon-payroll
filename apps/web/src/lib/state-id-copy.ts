/**
 * PAY-222 part 2: copy and conditions of Config → Company → State tax account
 * numbers that depend on W-2s already given out, on numbers left blank and on
 * filed years. Pure: no Vue, no I/O. Counts only, never a number.
 */

import { stateName, usesEin, W2C_NOT_TO_SSA, w2cWhenNumberArrivesText } from "@payroll/shared";
import { askAboutW2c, blankNumberText, GIVE_W2C, ssaNotForNumber } from "./ein-state-copy";
import type { StateIdFurnished, StateIdList, StateIdNeeded, StateIdRow } from "./api";
import {
  affectedEmployees,
  affectedYearsText,
  nextRowYear,
  STATE_ID_CHANGE_HEADER,
  type StateIdTarget,
  stateIdChangeText,
} from "./w2-filing";

type Given = Pick<StateIdList, "stateIds" | "furnished" | "furnishedBlank">;

/** Given W-2s with a number on them: `furnished` minus `furnishedBlank`, per state and year. */
function furnishedWithNumber(list: Given): StateIdFurnished[] {
  return list.furnished.map((f) => {
    const blank = list.furnishedBlank.find(
      (b) => b.stateCode === f.stateCode && b.taxYear === f.taxYear,
    );
    return { ...f, employees: f.employees - (blank?.employees ?? 0) };
  });
}

/** `furnishedBlank` without the filed years it also keeps: their W-2s are never corrected here. */
function blankOfFurnished(list: Given): StateIdFurnished[] {
  return list.furnishedBlank.filter((b) =>
    list.furnished.some((f) => f.stateCode === b.stateCode && f.taxYear === b.taxYear),
  );
}

function covered(entries: readonly StateIdFurnished[], list: Given, target: StateIdTarget) {
  return {
    n: affectedEmployees(entries, list.stateIds, target),
    years: affectedYearsText(entries, list.stateIds, target),
  };
}

/** No readable number is saved there: only a number other than the one on the W-2s corrects them. */
function differentNumberCorrectsText(n: number, years: string, s: string): string {
  const same =
    "If it's the same number and nothing else on the W-2 has changed, they keep the W-2 they have.";
  return n === 1
    ? `1 employee already has their ${years} W-2 with a ${s} number on it. If you save a different number, they get a corrected W-2: if they get their W-2 online, we email them; if they get it on paper, you'll need to print and hand them a corrected copy. ${same}`
    : `${n} employees already have their ${years} W-2 with a ${s} number on it. If you save a different number, each of them gets a corrected W-2: employees who get their W-2 online are emailed, and you'll need to print and hand out corrected copies for the others. ${same}`;
}

/** `readable`: a readable number is saved there, so typing the same one again corrects nothing. */
function blankCorrectsText(n: number, years: string, s: string, readable: boolean): string {
  const save = readable ? "a different number" : "this number";
  return n === 1
    ? `1 employee already has their ${years} W-2 with the ${s} number left blank. If you save ${save}, they get a corrected W-2: if they get their W-2 online, we email them; if they get it on paper, you'll need to print and hand them a corrected copy.`
    : `${n} employees already have their ${years} W-2 with the ${s} number left blank. If you save ${save}, each of them gets a corrected W-2: employees who get their W-2 online are emailed, and you'll need to print and hand out corrected copies for the others.`;
}

const sameTarget = (a: StateIdTarget, b: StateIdTarget) =>
  a.stateCode === b.stateCode && a.fromTaxYear === b.fromTaxYear;

/** The confirm before a save that corrects W-2s already given out; null = save right away. */
export function stateIdSaveConfirm(
  list: Given & Pick<StateIdList, "unreadable">,
  target: StateIdTarget,
): { header: string; paragraphs: string[] } | null {
  const all = covered(list.furnished, list, target);
  if (all.n === 0) return null;
  const s = stateName(target.stateCode);
  const numbered = covered(furnishedWithNumber(list), list, target);
  const blank = covered(blankOfFurnished(list), list, target);
  const readable =
    list.stateIds.some((r) => sameTarget(r, target)) &&
    !list.unreadable.some((r) => sameTarget(r, target));
  const paragraphs = [
    `Have you already filed your ${all.years} W-2s with SSA? If so, select Cancel and mark the filing as filed. If you can't mark it as filed, contact support. Your employees need a Form W-2c, not the corrected W-2s this app makes.`,
  ];
  if (numbered.n > 0) {
    paragraphs.push(
      readable
        ? stateIdChangeText(numbered.n, numbered.years, target.stateCode)
        : differentNumberCorrectsText(numbered.n, numbered.years, s),
    );
  }
  if (blank.n > 0) paragraphs.push(blankCorrectsText(blank.n, blank.years, s, readable));
  paragraphs.push(`If you already sent W-2s to ${s}, ask ${s} how to correct them.`);
  return {
    header: numbered.n > 0 ? STATE_ID_CHANGE_HEADER : "Add the number to W-2s already given out?",
    paragraphs,
  };
}

/** What box 15 falls back to once the row is gone; null = nothing the owner must know. */
function afterRemoveText(
  list: Given & Pick<StateIdList, "hasEin">,
  row: StateIdTarget,
  givenOut: boolean,
): string | null {
  const s = stateName(row.stateCode);
  const earlier = list.stateIds.some(
    (r) => r.stateCode === row.stateCode && r.fromTaxYear < row.fromTaxYear,
  );
  const einDefault = list.hasEin && usesEin(row.stateCode);
  if (!earlier && !einDefault) {
    return `If you remove it, W-2s that show ${s} tax withheld, including ones you already gave out, go on hold until you add a number again or choose to send them without it.`;
  }
  if (!givenOut) return null;
  return earlier
    ? `If you remove it, we use your earlier ${s} number instead. If that's a different number, employees who already have a W-2 with this number get a corrected one.`
    : "If you remove it, we use your EIN instead, and employees who already have a W-2 with this number get a corrected one.";
}

/** Body of the remove confirm, one string per paragraph. */
export function stateIdRemoveParagraphs(
  list: Given & Pick<StateIdList, "hasEin">,
  row: Pick<StateIdRow, "stateCode" | "fromTaxYear" | "idMasked">,
): string[] {
  const { n, years } = covered(furnishedWithNumber(list), list, row);
  const paragraphs = [
    `Remove ${stateName(row.stateCode)} number ${row.idMasked} (used from ${row.fromTaxYear})? You won't be able to see the full number again, so you'd need to type it in again to add it back.`,
  ];
  if (n > 0) {
    const s = stateName(row.stateCode);
    const who =
      n === 1
        ? `1 employee already has their ${years} W-2 with a ${s} number on it.`
        : `${n} employees already have their ${years} W-2 with a ${s} number on it.`;
    paragraphs.push(
      `${who} If the saved number is right, keep it. If it's wrong, replace it with the right one, and we'll make corrected W-2s.`,
    );
  }
  const after = afterRemoveText(list, row, n > 0);
  if (after) paragraphs.push(after);
  return paragraphs;
}

type Released = Extract<StateIdNeeded, { reason: "released" }>;

/** Some employee's W-2 of the filed year lacks the number, so a Form W-2c is due once it arrives. */
function needsW2c(n: Released, furnishedBlank: readonly StateIdFurnished[]): boolean {
  return (
    // null = could not be counted: say what to do rather than leave it out.
    n.releasedNoRecord === null ||
    n.releasedNoRecord > 0 ||
    furnishedBlank.some(
      (f) => f.stateCode === n.stateCode && f.taxYear === n.taxYear && f.employees > 0,
    )
  );
}

interface StillNeeded {
  text: string;
  severity: "warn" | "info";
  /** "Add number" shows. */
  canAdd: boolean;
}

function releasedStillNeeded(
  n: Released,
  furnishedBlank: readonly StateIdFurnished[],
): StillNeeded {
  const s = stateName(n.stateCode);
  const y = n.taxYear;
  if (!n.filed) {
    return {
      text: `Add your ${s} account number when you get it. Your ${y} W-2s show ${s} wages, and the number is left blank for now. If you've already filed them with SSA, mark the filing as filed instead, and don't add the number in the app. If you can't mark it as filed, contact support.`,
      severity: "warn",
      canAdd: true,
    };
  }
  // PAY-304: the app may not know what was sent, so it only says what it shows.
  const ein = usesEin(n.stateCode);
  const lacking = needsW2c(n, furnishedBlank);
  // A W-2 given out with the number keeps it, so only Copy D is sure to be blank.
  const blank = lacking
    ? `the ${s} number is left blank on Copy D.`
    : `the ${s} number on them is left blank.`;
  const filed = ein
    ? `Your ${y} W-2s are marked as filed. In this app, ${blank}`
    : `Your ${y} W-2s are marked as filed with the ${s} number left blank.`;
  const whatToDo = ein
    ? blankNumberText(n.stateCode)
    : `When you get the number, ${w2cWhenNumberArrivesText(s)}`;
  return lacking
    ? {
        text: `${filed} ${whatToDo}`,
        severity: "warn",
        canAdd: false,
      }
    : {
        text: `${filed} W-2s you already gave out with the number on them stay as they are.`,
        severity: "info",
        canAdd: false,
      };
}

/** One "Still needed" entry: its sentence, colour, and whether "Add number" shows. */
export function stillNeeded(
  n: StateIdNeeded,
  furnishedBlank: readonly StateIdFurnished[],
): StillNeeded {
  if (n.reason === "released") return releasedStillNeeded(n, furnishedBlank);
  const s = stateName(n.stateCode);
  const y = n.taxYear;
  return n.reason === "tax_withheld"
    ? {
        text: `Add your ${s} account number. Your ${y} W-2s show ${s} tax withheld, so they stay on hold until you add the number or choose to send them without it.`,
        severity: "warn",
        canAdd: true,
      }
    : {
        text: `Your ${y} W-2s show ${s} wages but no ${s} tax withheld. W-2s you haven't given out yet will print without a ${s} account number unless you add one. If ${s} gave you a number, add it below.`,
        severity: "info",
        canAdd: true,
      };
}

/** The year "Add number" fills in: the state's earliest needed year the server still accepts. */
export function earliestNeededYear(
  needed: readonly StateIdNeeded[],
  stateCode: string,
): number | null {
  const years = needed
    .filter((n) => n.stateCode === stateCode && !(n.reason === "released" && n.filed))
    .map((n) => n.taxYear);
  return years.length === 0 ? null : Math.min(...years);
}

/**
 * A save refused with state_id_year_filed because the number was left blank on
 * the W-2s of a filed year the save covers; null = refused for another year.
 */
export function releasedYearRefusedText(
  list: Pick<StateIdList, "stateIds" | "needed" | "furnishedBlank">,
  target: StateIdTarget,
  firstOpenYear: string,
): string | null {
  const next = nextRowYear(list.stateIds, target) ?? Number.POSITIVE_INFINITY;
  const year = list.needed
    .filter((n): n is Released => n.reason === "released" && n.filed)
    .filter(
      (n) =>
        n.stateCode === target.stateCode && n.taxYear >= target.fromTaxYear && n.taxYear < next,
    )
    .sort((a, b) => a.taxYear - b.taxYear)[0];
  if (!year) return null;
  const s = stateName(target.stateCode);
  const y = year.taxYear;
  const lacking = needsW2c(year, list.furnishedBlank);
  const later = `To use the number on later W-2s, set "Use from tax year" to ${firstOpenYear} and save again.`;
  if (usesEin(target.stateCode)) {
    const fix = lacking
      ? ` If the W-2s you sent had no ${s} number or a wrong one, ${GIVE_W2C} with the right number instead, and ${askAboutW2c(target.stateCode)} If only the employees' copies lack it, ask a tax professional how to fix them. ${ssaNotForNumber(target.stateCode)}`
      : "";
    return `Your ${y} W-2s are marked as filed, so the ${s} number can't be added for ${y}.${fix} ${later}`;
  }
  const w2c = lacking
    ? ` Give each employee affected a Form W-2c (a corrected W-2) instead. ${W2C_NOT_TO_SSA}`
    : "";
  return `Your ${y} W-2s are marked as filed with the ${s} number left blank, so the number can't be added for ${y}.${w2c} ${later}`;
}
