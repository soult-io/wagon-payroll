/**
 * PAY-206 (R11): UI labels that emails name. One source, so the w2_changed
 * email's "open Payslips, and find …" always matches the employee nav item
 * (apps/web App.vue) and the W-2 card heading (MyPayslipsView.vue).
 */

/** "A", "A and B", "A, B and C" (no serial comma): how pages and emails join names. */
export function joinLabels(labels: readonly string[]): string {
  if (labels.length <= 1) return labels[0] ?? "";
  return `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;
}

/** Employee nav item that holds payslips and W-2s. */
export const PAYSLIPS_NAV_LABEL = "Payslips";

/** Heading of the W-2 card on the employee payslips page. */
export const W2_CARD_HEADING = "W-2 wage and tax statements";
