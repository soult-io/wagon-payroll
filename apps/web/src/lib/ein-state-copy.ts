/**
 * PAY-304: sentences about the Illinois or New York number in W-2 box 15,
 * shared by the filing, Config and W-3 texts. Pure.
 */

import { EIN_DEFAULT_STATES, stateName } from "@payroll/shared";

export const NO_W2C_FORM = "This app doesn't make Form W-2c.";
export const GIVE_W2C = "give each employee affected a Form W-2c (a corrected W-2)";

/** The states that use the company EIN as their number. */
export function usesEin(state: string): boolean {
  return (EIN_DEFAULT_STATES as readonly string[]).includes(state);
}

export function askAboutW2c(state: string): string {
  const s = stateName(state);
  const online = state === "IL" ? " If it does, file it online, not on paper." : "";
  return `ask ${s} whether it wants one too.${online}`;
}

export function ssaNotForNumber(state: string): string {
  return `SSA doesn't need a correction for the ${stateName(state)} number alone.`;
}

/**
 * What to do once a filed year has a blank number. The app can't tell whether
 * the W-2s that were sent had none, a wrong one or the right one, so the text
 * covers all three.
 */
export function blankNumberText(state: string): string {
  const s = stateName(state);
  return `If the W-2s you sent to SSA and your employees' copies all show the right ${s} number, you don't need to correct it. If only the employees' copies don't, ask a tax professional how to fix them. If the W-2s you sent had no ${s} number or a wrong one, find the right one first. For ${s}, it's usually the EIN that was right for those wages, plus any extra digits ${s} gave you. Then ${GIVE_W2C}, and ${askAboutW2c(state)} ${ssaNotForNumber(state)} ${NO_W2C_FORM}`;
}
