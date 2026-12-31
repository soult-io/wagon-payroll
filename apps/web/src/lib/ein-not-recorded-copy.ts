import { W2_CONSENT_GATE_FROM_TAX_YEAR } from "@payroll/shared";

/**
 * PAY-304: the W-2 list of a filed year whose EIN is not known. The app's own
 * W-2s can show another EIN than the one that was sent, so it doesn't offer a
 * corrected copy. Pure.
 */

export function changedW2Banner(count: number, year: number): string {
  return count === 1
    ? `1 employee's ${year} W-2 changed after they got it. Don't give them a new copy from this app. We didn't record which EIN you filed with, so the EIN on it could be wrong. Contact support.`
    : `${count} employees' ${year} W-2s changed after they got them. Don't give them new copies from this app. We didn't record which EIN you filed with, so the EIN on them could be wrong. Contact support.`;
}

export const CHANGED_W2_TAG = "W-2 changed: contact support";
export const DONT_PRINT_TEXT = "Don't print a new copy. Contact support.";
export const CONTACT_SUPPORT_TEXT = "Contact support";
/** PAY-316: from 2026 any other amount matters too, because the W-2 can have changed since the filing. */
export function compareBeforeGivingText(year: number): string {
  const different =
    year >= W2_CONSENT_GATE_FROM_TAX_YEAR
      ? "box b or any amount is different"
      : "box b shows a different EIN";
  return `We didn't record which EIN you filed with. Before you give this W-2 out, compare it with what you sent. If ${different}, don't give it out. Contact support.`;
}
