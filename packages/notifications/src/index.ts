/**
 * Email templates (spec notifications): one function per catalog event, each
 * returning {subject, html, text} (text/plain fallback always present).
 * MJML-free, no external assets. The employer's name (company row) leads; the
 * product name (spec 22 D4) appears only as the tool that sent the message.
 *
 * CONTENT RULES (spec — enforced here, asserted in tests):
 * - change_request_* emails never include amounts.
 * - payslip_issued states the period + "log in to view/download" — never net
 *   pay, never attachments.
 * - bank/SSN data never appears in ANY email.
 */

import {
  addressLine,
  electronicW2AccessThrough,
  asFiledException,
  hasFiledTexts,
  joinLabels,
  longIsoDate,
  PAYSLIPS_NAV_LABEL,
  duePhase,
  releasedSsaText,
  W2_CARD_HEADING,
  type W2Contact,
  isAllForSupport,
  type W2NotSent,
  type W2NotSentBlock,
  w2cWhenNumberArrivesText,
  w2NotSentEmail,
} from "@payroll/shared";
import { filedClearsText, filedHeldText, filedPrintText, filedW2Texts } from "./w2-filed-hold.js";

export const EVENT_TYPE = {
  payrollDraftReady: "payroll_draft_ready",
  /**
   * PAY-275 — daily digest to admins of approved payrolls whose pay date has
   * passed and that are not issued yet (toggleable, default on).
   */
  payrollIssuePending: "payroll_issue_pending",
  /**
   * PAY-275 — digest to admins of the payrolls the daily job issued on
   * their pay date (toggleable, default on).
   */
  payrollAutoIssued: "payroll_auto_issued",
  /**
   * PAY-275 — the daily job could not issue a payroll on its pay date; once
   * per run and refusal code (admin, always on: it needs action).
   */
  payrollAutoIssueRefused: "payroll_auto_issue_refused",
  payslipIssued: "payslip_issued",
  changeRequestSubmitted: "change_request_submitted",
  changeRequestApproved: "change_request_approved",
  changeRequestDenied: "change_request_denied",
  securityInvite: "security_invite",
  securityPasswordReset: "security_password_reset",
  securityLoginNewDevice: "security_login_new_device",
  /** PAY-259 — a passkey was added to or removed from the account (always on). */
  securityPasskeyAdded: "security_passkey_added",
  securityPasskeyRemoved: "security_passkey_removed",
  /** Admin observability test email (spec admin settings page). */
  adminTestEmail: "admin_test_email",
  /** Spec 10 — contractor invoice workflow + W-8 form lifecycle. */
  contractorInvoiceSubmitted: "contractor_invoice_submitted",
  contractorInvoiceReviewed: "contractor_invoice_reviewed",
  contractorInvoicePaid: "contractor_invoice_paid",
  contractorFormExpiring: "contractor_form_expiring",
  contractorFormExpired: "contractor_form_expired",
  /** Spec 12 — recurring invoice generation + payment-due reminder. */
  contractorRecurringGenerated: "contractor_recurring_generated",
  contractorRecurringPaymentDue: "contractor_recurring_payment_due",
  /** PAY-9 — monthly federal tax deposit due-date reminder (admin). */
  taxDepositDue: "tax_deposit_due",
  /** PAY-91 — a state deposit period could not be worked out (data error; admin, always on). */
  taxDepositSyncFailed: "tax_deposit_sync_failed",
  /** PAY-193 — an additional (shortfall) deposit row was created for a paid period (admin, always on). */
  taxDepositShortfall: "tax_deposit_shortfall",
  /**
   * PAY-226 — an additional deposit that was mailed (taxDepositShortfall) is
   * no longer needed: the quarter's deposits cover it (admin, always on).
   */
  taxDepositShortfallCancelled: "tax_deposit_shortfall_cancelled",
  /** PAY-10 — quarterly filing (Form 941) due-date reminder (admin). */
  taxFilingDue: "tax_filing_due",
  /**
   * PAY-103 R18 — the tax tables for a payroll year are not installed
   * (admin; toggleable, default on). Once per (year, jurisdiction).
   */
  taxTablesMissing: "tax_tables_missing",
  /**
   * PAY-222 — a W-2 is on hold and someone still has to get theirs: reminders
   * before and after the W-2 due date (admin; toggleable, default on).
   */
  w2HoldWarning: "w2_hold_warning",
  /**
   * PAY-316 — a filed year's W-2s that the app doesn't send because they don't
   * match the filing (admin). Always on: it reports a duty that isn't met.
   */
  w2NotSent: "w2_not_sent",
  /**
   * PAY-11 — the year notice of an employee's W-2. PAY-208 (OD6, 26 CFR
   * 31.6051-1(j)(5)(i)): always on — for a consenter it is the legal notice
   * of the online W-2, so it is not in WORKFLOW_EVENTS.
   */
  w2Available: "w2_available",
  /**
   * PAY-193 L4 — a late-issued payroll changed an employee's already-released
   * W-2. Always on (not in WORKFLOW_EVENTS): a corrected W-2 notice is not
   * opt-out-able.
   */
  w2Changed: "w2_changed",
  /** PAY-208 ((j)(3)(v)(B)) — written confirmation of a withdrawal. Always on. */
  w2ConsentWithdrawn: "w2_consent_withdrawn",
  /** PAY-208 ((j)(3)(vii)) — the employer's W-2 contact details changed. Always on. */
  w2ContactChanged: "w2_contact_changed",
  /** PAY-208 (D-D) — please review and agree to the updated online-W-2 terms. Always on. */
  w2TermsUpdated: "w2_terms_updated",
  /** PAY-208 (D-A) — an admin changed the employee's sign-in email. Always on. */
  signInEmailChanged: "sign_in_email_changed",
} as const;

export type EventType = (typeof EVENT_TYPE)[keyof typeof EVENT_TYPE];

/**
 * Toggleable workflow events (the settings UI surface); security + admin events
 * are always on. PAY-7/D3 (2026-08-21): the contractor-facing invoice lifecycle
 * events (reviewed / paid) are user-toggleable like the rest — admin-facing
 * contractor events (submission notices, form expiry, recurring reminders)
 * stay always-on compliance mail.
 */
export const WORKFLOW_EVENTS: readonly EventType[] = [
  EVENT_TYPE.payrollDraftReady,
  EVENT_TYPE.payrollIssuePending,
  EVENT_TYPE.payrollAutoIssued,
  EVENT_TYPE.payslipIssued,
  EVENT_TYPE.changeRequestSubmitted,
  EVENT_TYPE.changeRequestApproved,
  EVENT_TYPE.changeRequestDenied,
  EVENT_TYPE.contractorInvoiceReviewed,
  EVENT_TYPE.contractorInvoicePaid,
  EVENT_TYPE.taxDepositDue,
  EVENT_TYPE.taxFilingDue,
  EVENT_TYPE.taxTablesMissing,
  EVENT_TYPE.w2HoldWarning,
];

/**
 * PAY-8: per-event audience — who a workflow event can ever fire for.
 * "admin" events notify admins only; "w2"/"contractor" are bound to the
 * recipient's employment type; "all" can fire for any user. The settings
 * surface (GET/PUT /api/my/notification-settings) is scoped by this map so
 * users never see toggles for events that cannot apply to them.
 */
export type EventAudience = "admin" | "w2" | "contractor" | "all";

export const EVENT_AUDIENCE: Partial<Record<EventType, EventAudience>> = {
  [EVENT_TYPE.payrollDraftReady]: "admin",
  [EVENT_TYPE.payrollIssuePending]: "admin",
  [EVENT_TYPE.payrollAutoIssued]: "admin",
  [EVENT_TYPE.payrollAutoIssueRefused]: "admin",
  [EVENT_TYPE.changeRequestSubmitted]: "admin",
  [EVENT_TYPE.taxDepositDue]: "admin",
  [EVENT_TYPE.taxFilingDue]: "admin",
  [EVENT_TYPE.taxTablesMissing]: "admin",
  [EVENT_TYPE.w2HoldWarning]: "admin",
  [EVENT_TYPE.w2NotSent]: "admin",
  [EVENT_TYPE.payslipIssued]: "w2",
  [EVENT_TYPE.contractorInvoiceReviewed]: "contractor",
  [EVENT_TYPE.contractorInvoicePaid]: "contractor",
  [EVENT_TYPE.changeRequestApproved]: "all",
  [EVENT_TYPE.changeRequestDenied]: "all",
};

/**
 * The workflow events relevant to a viewer. Admins keep the full list
 * (admin views are unaffected by PAY-8). A user with no linked employee
 * record yet (employmentType null) sees every non-admin event — the
 * worker-type-bound events become relevant the moment the record exists.
 */
export function workflowEventsFor(viewer: {
  isAdmin: boolean;
  employmentType?: string | null;
}): readonly EventType[] {
  if (viewer.isAdmin) return WORKFLOW_EVENTS;
  return WORKFLOW_EVENTS.filter((eventType) => {
    const audience = EVENT_AUDIENCE[eventType] ?? "all";
    if (audience === "all") return true;
    if (audience === "admin") return false;
    if (viewer.employmentType == null) return true;
    if (audience === "w2") return viewer.employmentType === "w2";
    return viewer.employmentType === "1099";
  });
}

/**
 * Spec 10 contractor events — compliance notices to admins (form expiry,
 * payment gate, recurring scheduler) and contractor-facing invoice lifecycle
 * mail. The admin-facing ones are always on; the contractor-facing ones
 * (invoice reviewed / paid) are user-toggleable via WORKFLOW_EVENTS
 * (PAY-7/D3, 2026-08-21).
 */
export const CONTRACTOR_EVENTS: readonly EventType[] = [
  EVENT_TYPE.contractorInvoiceSubmitted,
  EVENT_TYPE.contractorInvoiceReviewed,
  EVENT_TYPE.contractorInvoicePaid,
  EVENT_TYPE.contractorFormExpiring,
  EVENT_TYPE.contractorFormExpired,
  EVENT_TYPE.contractorRecurringGenerated,
  EVENT_TYPE.contractorRecurringPaymentDue,
];

export const SECURITY_EVENTS: readonly EventType[] = [
  EVENT_TYPE.securityInvite,
  EVENT_TYPE.securityPasswordReset,
  EVENT_TYPE.securityLoginNewDevice,
  EVENT_TYPE.securityPasskeyAdded,
  EVENT_TYPE.securityPasskeyRemoved,
  EVENT_TYPE.adminTestEmail,
];

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

export interface TemplateContext {
  companyName: string;
  /** Product name (spec 22), from AppConfig.brandName. */
  brandName: string;
  /** Public app URL for "log in" links (no deep links to sensitive data). */
  appUrl: string;
}

export function escapeHtml(s: string): string {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** Footer sentence (spec 22 D4), shared by the HTML and plain-text bodies. */
function footer(companyName: string, brandName: string): string {
  return `Sent by ${brandName} on behalf of ${companyName}. This is an automated message — please don't reply. Questions? Contact ${companyName} directly.`;
}

function page(ctx: TemplateContext, bodyHtml: string): string {
  const company = escapeHtml(ctx.companyName);
  return `<!doctype html>
<html><body style="font-family:system-ui,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#111">
<h2 style="margin:0 0 16px">${company}</h2>
${bodyHtml}
<p style="color:#777;font-size:12px;margin-top:32px">${footer(company, escapeHtml(ctx.brandName))}</p>
</body></html>`;
}

function email(
  ctx: TemplateContext,
  subject: string,
  bodyHtml: string,
  text: string,
): RenderedEmail {
  return {
    subject: `${ctx.companyName} — ${subject}`,
    html: page(ctx, bodyHtml),
    text: `${text}\n\n${footer(ctx.companyName, ctx.brandName)}`,
  };
}

const CHANGE_REQUEST_LABELS: Record<string, string> = {
  address: "address",
  mailing_address: "mailing address",
  w4: "withholding (W-4) election",
  state_election: "state withholding election",
  bank_details: "bank details",
  legal_name: "legal name",
  tax_id: "tax ID",
};

export function crLabel(requestType: string): string {
  return CHANGE_REQUEST_LABELS[requestType] ?? requestType;
}

// ---------------------------------------------------------------------------
// Workflow events
// ---------------------------------------------------------------------------

export function payrollDraftReady(
  ctx: TemplateContext,
  data: { employeeName: string; periodStart: string; periodEnd: string; payDate: string },
): RenderedEmail {
  const body = `<p>A payroll draft for <strong>${escapeHtml(data.employeeName)}</strong> (period ${data.periodStart} → ${data.periodEnd}, pay date ${data.payDate}) awaits your review.</p><p><a href="${ctx.appUrl}">Log in to review and approve</a>.</p>`;
  return email(
    ctx,
    "payroll draft ready",
    body,
    `A payroll draft for ${data.employeeName} (period ${data.periodStart} to ${data.periodEnd}, pay date ${data.payDate}) awaits your review. Log in to approve: ${ctx.appUrl}`,
  );
}

/** One approved-but-not-issued payroll in the PAY-275 daily digest. */
export interface IssuePendingRun {
  employeeName: string;
  periodStart: string;
  periodEnd: string;
  payDate: string;
  /** The tax period has ended: only an admin can confirm the payment (PAY-193 L4). */
  needsLateConfirmation: boolean;
}

/**
 * PAY-275: daily digest of approved payrolls whose pay date has passed and
 * that are not issued yet. Names and dates only — never amounts.
 */
export function payrollIssuePending(
  ctx: TemplateContext,
  data: { runs: readonly IssuePendingRun[] },
): RenderedEmail {
  const n = data.runs.length;
  const subject = n === 1 ? "payroll not issued yet" : `${n} payrolls not issued yet`;
  const intro =
    "These payrolls are approved, but their pay date has come or passed and they haven't been issued yet:";
  const counted = (brand: string) =>
    `Until a payroll is issued, the employee has no payslip for it, and it isn't counted in your tax deposits or filings in ${brand}.`;
  // Fixed text (no user data), shared by both bodies.
  const lateNote = data.runs.some((r) => r.needsLateConfirmation)
    ? `Payrolls marked "confirm the payment" can't be issued automatically, because their tax period has ended and only you can confirm the payment was made.`
    : null;
  const htmlRows = data.runs
    .map(
      (r) =>
        `<li><strong>${escapeHtml(r.employeeName)}</strong> — period ${r.periodStart} → ${r.periodEnd}, pay date ${r.payDate}${r.needsLateConfirmation ? " — <em>confirm the payment to issue it</em>" : ""}</li>`,
    )
    .join("");
  const textRows = data.runs
    .map(
      (r) =>
        `- ${r.employeeName} — period ${r.periodStart} to ${r.periodEnd}, pay date ${r.payDate}${r.needsLateConfirmation ? " (confirm the payment to issue it)" : ""}`,
    )
    .join("\n");
  const body = [
    `<p>${intro}</p>`,
    `<ul>${htmlRows}</ul>`,
    `<p>${counted(escapeHtml(ctx.brandName))}</p>`,
    lateNote ? `<p>${lateNote}</p>` : "",
    `<p><a href="${ctx.appUrl}">Log in to issue them</a>.</p>`,
  ].join("");
  const text = [
    intro,
    textRows,
    counted(ctx.brandName),
    ...(lateNote ? [lateNote] : []),
    `Log in to issue them: ${ctx.appUrl}`,
  ].join("\n\n");
  return email(ctx, subject, body, text);
}

/** One payroll the PAY-275 job issued on its pay date. */
export interface AutoIssuedRun {
  employeeName: string;
  periodStart: string;
  periodEnd: string;
  payDate: string;
}

/**
 * PAY-275 (PL-1): one digest per admin per tick listing every payroll the
 * job issued. Names and dates only — never amounts. The app sends no money
 * (D12), so the admin is told to check each payment went out.
 */
export function payrollAutoIssued(
  ctx: TemplateContext,
  data: { runs: readonly AutoIssuedRun[] },
): RenderedEmail {
  const n = data.runs.length;
  const subject =
    n === 1
      ? "payroll issued — make sure the payment went out"
      : `${n} payrolls issued — make sure the payments went out`;
  const intro =
    "These payrolls have been issued automatically. Each payslip is now final and the employee can see it:";
  const money = (brand: string) => `${brand} doesn't send money.`;
  const moneyRest =
    "These wages now count in your tax deposits and Form 941 as paid on the pay date shown. Make sure each employee had the money on that date. If a payment didn't go out, or went out on a different date, contact support so the payroll can be corrected.";
  const htmlRows = data.runs
    .map(
      (r) =>
        `<li><strong>${escapeHtml(r.employeeName)}</strong> — period ${r.periodStart} → ${r.periodEnd}, pay date ${r.payDate}</li>`,
    )
    .join("");
  const textRows = data.runs
    .map(
      (r) =>
        `- ${r.employeeName} — period ${r.periodStart} to ${r.periodEnd}, pay date ${r.payDate}`,
    )
    .join("\n");
  const body = [
    `<p>${intro}</p>`,
    `<ul>${htmlRows}</ul>`,
    `<p><strong>${money(escapeHtml(ctx.brandName))}</strong> ${moneyRest}</p>`,
    `<p><a href="${ctx.appUrl}">Log in to view your payrolls</a>.</p>`,
  ].join("");
  const text = [
    intro,
    textRows,
    `${money(ctx.brandName)} ${moneyRest}`,
    `Log in to view your payrolls: ${ctx.appUrl}`,
  ].join("\n\n");
  return email(ctx, subject, body, text);
}

/**
 * The refusal codes payrollAutoIssueRefused explains: the one list the
 * server's auto-issue job also reads. Any other error is internal_error.
 */
export const AUTO_ISSUE_REFUSAL_CODES = [
  "stale_draft",
  "ytd_order_conflict",
  "pay_period_filed",
  "futa_cap_exceeded",
  "earlier_run_open",
  "no_tax_config",
  "no_state_tax_config",
  "internal_error",
] as const;

export type AutoIssueRefusalCode = (typeof AUTO_ISSUE_REFUSAL_CODES)[number];

/**
 * The filed returns behind a pay_period_filed refusal, already worded
 * ("Form 941 for Q4 2026"; "Form 941-X"), joined by the caller. Fixed
 * server text, never user input.
 */
export interface FiledReturnsText {
  forms: string;
  corrections: string;
  /** More than one return is filed ("they cover", "the filed returns"). */
  plural: boolean;
}

/**
 * PAY-275: the fixed reason text per refusal code (product-ux-designer copy
 * with the federal SME's amendments, 2026-12-03). Never the error's own
 * message (futa_cap_exceeded's carries amounts). `name` and `brand` arrive
 * escaped for HTML or raw for text.
 */
export const AUTO_ISSUE_REFUSAL_TEXT: Record<
  AutoIssueRefusalCode,
  (v: { name: string; brand: string; filed: FiledReturnsText | null }) => string
> = {
  stale_draft: () =>
    "Something this payroll depends on changed after it was approved, such as a W-4, a tax table or another payroll for this employee, so void it and generate it again to recalculate.",
  ytd_order_conflict: () =>
    "This employee already has a payroll issued with a later pay date, and payrolls must be issued in the order they're paid, so void this one and generate it again with the date you actually pay it. If you already paid on this date, don't change the date; contact support.",
  pay_period_filed: ({ name, brand, filed }) => {
    const marked = filed
      ? `You've marked ${filed.forms} as filed in ${brand}, and ${filed.plural ? "they cover" : "it covers"} this pay date`
      : `You've marked a tax return as filed in ${brand}, and it covers this pay date`;
    const correct = filed
      ? `Correct the filed ${filed.plural ? "returns" : "return"} with ${filed.corrections}, and keep your own record of the payment.`
      : "Correct the filed return, and keep your own record of the payment.";
    return `${marked}, so this payroll can't be issued here. If you paid ${name} on this date, keep the date (don't change it to get around this): the wages still have to be reported and their taxes deposited, but ${brand} won't show them in Tax deposits. ${correct} If you marked the return filed by mistake, contact support.`;
  },
  futa_cap_exceeded: ({ name }) =>
    `The federal unemployment tax (FUTA) on this payroll would be more than the most that can be owed for one employee in a year, which means something in the tax setup needs checking. Don't change the payroll yourself; contact support. If you've already paid ${name}, the taxes on that payment are still due.`,
  earlier_run_open: () =>
    "This employee has an earlier payroll that isn't issued yet, and payrolls are issued in pay-date order, so issue or void the earlier one first, then open this one, and if it says it's out of date, void it and generate it again.",
  no_tax_config: () =>
    "The federal tax tables for this pay date's year aren't installed, so this payroll can't be issued yet, and you'll see a notice about this on your dashboard.",
  no_state_tax_config: () =>
    "The state tax tables this employee needs for this pay date's year aren't installed, so this payroll can't be issued yet, and you'll see a notice about this on your dashboard.",
  internal_error: () =>
    "Something went wrong on our side, so open the payroll and try issuing it yourself, and if that fails too, contact support.",
};

/**
 * PAY-275: the daily job could not issue a payroll on its pay date. One per
 * run and refusal code; always on. Name, pay date and fixed text only —
 * never amounts, never the error's message.
 */
export function payrollAutoIssueRefused(
  ctx: TemplateContext,
  data: {
    employeeName: string;
    payDate: string;
    reasonCode: AutoIssueRefusalCode;
    filed?: FiledReturnsText;
  },
): RenderedEmail {
  const reason = AUTO_ISSUE_REFUSAL_TEXT[data.reasonCode];
  const filed = data.filed ?? null;
  const name = escapeHtml(data.employeeName);
  const brand = escapeHtml(ctx.brandName);
  const htmlFiled = filed
    ? {
        forms: escapeHtml(filed.forms),
        corrections: escapeHtml(filed.corrections),
        plural: filed.plural,
      }
    : null;
  const lead = (b: string, who: string, n: string) =>
    `${b} tried to issue the payroll for ${who} (pay date ${data.payDate}) automatically, but couldn't. Nothing was issued, and ${n} has no payslip for it yet.`;
  const body = [
    `<p>${lead(brand, `<strong>${name}</strong>`, name)}</p>`,
    `<p>${reason({ name, brand, filed: htmlFiled })}</p>`,
    `<p>It will stay on your dashboard until it's issued or voided. <a href="${ctx.appUrl}">Log in to open the payroll</a>.</p>`,
  ].join("");
  const text = [
    lead(ctx.brandName, data.employeeName, data.employeeName),
    reason({ name: data.employeeName, brand: ctx.brandName, filed }),
    `It will stay on your dashboard until it's issued or voided. Log in to open the payroll: ${ctx.appUrl}`,
  ].join("\n\n");
  return email(ctx, "payroll not issued — action needed", body, text);
}

export function payslipIssued(
  ctx: TemplateContext,
  data: { periodLabel: string; payDate: string },
): RenderedEmail {
  // Spec: period + "log in to view/download" — NEVER net pay, NEVER attachments.
  const body = `<p>Your payslip for <strong>${escapeHtml(data.periodLabel)}</strong> (pay date ${data.payDate}) has been issued.</p><p><a href="${ctx.appUrl}">Log in to view and download it</a>.</p>`;
  return email(
    ctx,
    "payslip issued",
    body,
    `Your payslip for ${data.periodLabel} (pay date ${data.payDate}) has been issued. Log in to view and download it: ${ctx.appUrl}`,
  );
}

export function changeRequestSubmitted(
  ctx: TemplateContext,
  data: { employeeName: string; requestType: string },
): RenderedEmail {
  // Spec: never amounts — type + employee only.
  const label = crLabel(data.requestType);
  const body = `<p><strong>${escapeHtml(data.employeeName)}</strong> submitted a change request for their <strong>${label}</strong>.</p><p><a href="${ctx.appUrl}">Log in to review the request</a>.</p>`;
  return email(
    ctx,
    "change request submitted",
    body,
    `${data.employeeName} submitted a change request for their ${label}. Log in to review: ${ctx.appUrl}`,
  );
}

export function changeRequestApproved(
  ctx: TemplateContext,
  data: { requestType: string; effectiveFrom: string },
): RenderedEmail {
  const label = crLabel(data.requestType);
  const body = `<p>Your change request for your <strong>${label}</strong> was approved, effective ${data.effectiveFrom}.</p><p><a href="${ctx.appUrl}">Log in to view details</a>.</p>`;
  return email(
    ctx,
    "change request approved",
    body,
    `Your change request for your ${label} was approved, effective ${data.effectiveFrom}. Log in to view details: ${ctx.appUrl}`,
  );
}

export function changeRequestDenied(
  ctx: TemplateContext,
  data: { requestType: string },
): RenderedEmail {
  const label = crLabel(data.requestType);
  const body = `<p>Your change request for your <strong>${label}</strong> was denied.</p><p><a href="${ctx.appUrl}">Log in to view the reason and thread</a>.</p>`;
  return email(
    ctx,
    "change request denied",
    body,
    `Your change request for your ${label} was denied. Log in to view the reason: ${ctx.appUrl}`,
  );
}

// ---------------------------------------------------------------------------
// Security events (always on)
// ---------------------------------------------------------------------------

function inviteLead(company: string, brand: string): string {
  return `${company} has invited you to view your pay and tax documents in ${brand}, the payroll system ${company} uses.`;
}

export function securityInvite(ctx: TemplateContext, data: { setupLink: string }): RenderedEmail {
  const lead = inviteLead(escapeHtml(ctx.companyName), escapeHtml(ctx.brandName));
  const body = `<p>${lead}</p><p><a href="${data.setupLink}">Set up your account</a> (single-use link, valid 24 hours). You will choose a password and enroll an authenticator app.</p>`;
  return email(
    ctx,
    "you're invited",
    body,
    `${inviteLead(ctx.companyName, ctx.brandName)} Set up your account with this single-use link (valid 24 hours): ${data.setupLink}`,
  );
}

export function securityPasswordReset(
  ctx: TemplateContext,
  data: { setupLink: string },
): RenderedEmail {
  const company = escapeHtml(ctx.companyName);
  const body = `<p>Someone asked to reset the password for your ${company} account in ${escapeHtml(ctx.brandName)}. You will need to set a new password and re-enroll your authenticator app.</p><p><a href="${data.setupLink}">Reset your password</a> (single-use link, valid 24 hours). If you did not request this, contact ${company}.</p>`;
  return email(
    ctx,
    "password reset",
    body,
    `Someone asked to reset the password for your ${ctx.companyName} account in ${ctx.brandName}. Reset with this single-use link (valid 24 hours): ${data.setupLink} If you did not request this, contact ${ctx.companyName}.`,
  );
}

export function securityLoginNewDevice(
  ctx: TemplateContext,
  data: { userAgent: string | null; ip: string | null; at: string },
): RenderedEmail {
  const ua = data.userAgent ?? "unknown device";
  const ip = data.ip ?? "unknown IP";
  const company = escapeHtml(ctx.companyName);
  const body = `<p>Your ${company} account in ${escapeHtml(ctx.brandName)} was just signed in to from a device we haven't seen before:</p><ul><li>Device: ${escapeHtml(ua)}</li><li>IP: ${escapeHtml(ip)}</li><li>Time: ${escapeHtml(data.at)}</li></ul><p>If this wasn't you, contact ${company} right away.</p>`;
  return email(
    ctx,
    "new device sign-in",
    body,
    `Your ${ctx.companyName} account in ${ctx.brandName} was just signed in to from a device we haven't seen before: Device: ${ua}; IP: ${ip}; Time: ${data.at}. If this wasn't you, contact ${ctx.companyName} right away.`,
  );
}

interface PasskeyChangeData {
  userAgent: string | null;
  ip: string | null;
  at: string;
}

/**
 * PAY-259: the two passkey security emails share everything but the opening
 * line, the "it was you" line and the steps. The steps stay numbered
 * paragraphs because the outbox flattens the HTML to make the plain-text part.
 */
function passkeyChangeEmail(
  ctx: TemplateContext,
  data: PasskeyChangeData,
  copy: { subject: string; opening: string; ifYou: string; ifNot: string; steps: string[] },
): RenderedEmail {
  const ua = data.userAgent ?? "unknown device";
  const ip = data.ip ?? "unknown IP";
  const company = escapeHtml(ctx.companyName);
  const url = escapeHtml(ctx.appUrl);
  const signIn = "with your password and authenticator code.";
  const details = "Details we recorded, which can look technical and aren't always exact:";
  const help = (name: string) =>
    `If you can't sign in or can't finish these steps, contact ${name} right away. An administrator there can reset your account.`;
  const html = [
    `<p>${escapeHtml(copy.opening)}</p>`,
    `<p>${escapeHtml(details)}</p>`,
    `<ul><li>Device: ${escapeHtml(ua)}</li><li>IP: ${escapeHtml(ip)}</li><li>Time: ${escapeHtml(data.at)}</li></ul>`,
    `<p>${escapeHtml(copy.ifYou)}</p>`,
    `<p>${escapeHtml(copy.ifNot)}</p>`,
    `<p>1. Sign in at <a href="${url}">${url}</a> ${signIn}</p>`,
    ...copy.steps.map((step, i) => `<p>${i + 2}. ${escapeHtml(step)}</p>`),
    `<p>${help(company)}</p>`,
  ].join("");
  const text = [
    copy.opening,
    "",
    details,
    `Device: ${ua}`,
    `IP: ${ip}`,
    `Time: ${data.at}`,
    "",
    copy.ifYou,
    "",
    copy.ifNot,
    `1. Sign in at ${ctx.appUrl} ${signIn}`,
    ...copy.steps.map((step, i) => `${i + 2}. ${step}`),
    "",
    help(ctx.companyName),
  ].join("\n");
  return email(ctx, copy.subject, html, text);
}

/**
 * Needed in both emails: a passkey signs in with no password, so changing the
 * password alone would leave an intruder's passkey working. Curly quotes
 * because the plain-text part is flattened from the HTML without decoding.
 * The address, not a menu path: admins with no employee record have no menu
 * item for this page.
 */
function reviewPasskeysStep(ctx: TemplateContext): string {
  let base = ctx.appUrl;
  while (base.endsWith("/")) base = base.slice(0, -1);
  return `Go to ${base}/my/settings, then Sign-in and security → Passkeys. Remove any passkey you don't recognize, and tick “Also sign me out on all other devices” when you do.`;
}

export function securityPasskeyAdded(ctx: TemplateContext, data: PasskeyChangeData): RenderedEmail {
  return passkeyChangeEmail(ctx, data, {
    subject: "passkey added",
    opening: `A passkey was added to your ${ctx.companyName} account in ${ctx.brandName}. A passkey is a way to sign in with a fingerprint, face, or device PIN, with no password or code.`,
    ifYou: "If you added it, there's nothing else you need to do.",
    ifNot:
      "If you didn't add it, someone else may have access to your account. Please do this right away:",
    steps: [
      reviewPasskeysStep(ctx),
      "On the same page, under Change password, choose a new password.",
    ],
  });
}

export function securityPasskeyRemoved(
  ctx: TemplateContext,
  data: PasskeyChangeData,
): RenderedEmail {
  return passkeyChangeEmail(ctx, data, {
    subject: "passkey removed",
    opening: `A passkey was removed from your ${ctx.companyName} account in ${ctx.brandName}. It can no longer be used to sign in to this account.`,
    ifYou: "If you removed it, there's nothing else you need to do.",
    ifNot:
      "If you didn't remove it, someone else may have access to your account. Please do this right away:",
    steps: [
      reviewPasskeysStep(ctx),
      "On the same page, under Change password, choose a new password. This also signs you out on all your other devices.",
    ],
  });
}

export function adminTestEmail(ctx: TemplateContext, data: { by: string }): RenderedEmail {
  const body = `<p>This is a test email from ${escapeHtml(ctx.brandName)} settings for ${escapeHtml(ctx.companyName)}, requested by ${escapeHtml(data.by)}. Email delivery is working.</p>`;
  return email(
    ctx,
    "test email",
    body,
    `This is a test email from ${ctx.brandName} settings for ${ctx.companyName}, requested by ${data.by}. Email delivery is working.`,
  );
}

// ---------------------------------------------------------------------------
// Spec 10 — contractor invoice workflow + W-8 form lifecycle
// ---------------------------------------------------------------------------

const TAX_FORM_LABELS: Record<string, string> = {
  w9: "W-9",
  w8ben: "W-8BEN",
  w8ben_e: "W-8BEN-E",
  w8eci: "W-8ECI",
};

export function taxFormLabel(taxForm: string): string {
  return TAX_FORM_LABELS[taxForm] ?? taxForm.toUpperCase();
}

/** Admin: a contractor self-submitted an invoice (D16 portal; V1 invoices are admin-entered). */
export function contractorInvoiceSubmitted(
  ctx: TemplateContext,
  data: { contractorName: string; description: string },
): RenderedEmail {
  const body = `<p><strong>${escapeHtml(data.contractorName)}</strong> submitted an invoice: ${escapeHtml(data.description)}.</p><p><a href="${ctx.appUrl}">Log in to review it</a>.</p>`;
  return email(
    ctx,
    "contractor invoice submitted",
    body,
    `${data.contractorName} submitted an invoice (${data.description}). Log in to review it: ${ctx.appUrl}`,
  );
}

/** Contractor: their invoice was approved or rejected (no amounts). */
export function contractorInvoiceReviewed(
  ctx: TemplateContext,
  data: { description: string; approved: boolean; note: string | null },
): RenderedEmail {
  const decision = data.approved ? "approved" : "rejected";
  const notePart = data.note ? ` Note: ${escapeHtml(data.note)}` : "";
  const body = `<p>Your invoice (${escapeHtml(data.description)}) was <strong>${decision}</strong>.${notePart}</p><p><a href="${ctx.appUrl}">Log in to view details</a>.</p>`;
  const textNote = data.note ? ` Note: ${data.note}` : "";
  return email(
    ctx,
    `invoice ${decision}`,
    body,
    `Your invoice (${data.description}) was ${decision}.${textNote} Log in to view details: ${ctx.appUrl}`,
  );
}

/** Contractor: payment recorded against their invoice. */
export function contractorInvoicePaid(
  ctx: TemplateContext,
  data: { description: string; payDate: string },
): RenderedEmail {
  const body = `<p>Payment for your invoice (${escapeHtml(data.description)}) was recorded, pay date ${data.payDate}.</p><p><a href="${ctx.appUrl}">Log in to view details</a>.</p>`;
  return email(
    ctx,
    "invoice paid",
    body,
    `Payment for your invoice (${data.description}) was recorded, pay date ${data.payDate}. Log in to view details: ${ctx.appUrl}`,
  );
}

/** Admin: a contractor's W-8 expires within 30 days — collect a renewal before the payment gate re-arms. */
export function contractorFormExpiring(
  ctx: TemplateContext,
  data: { contractorName: string; taxForm: string; expiresAt: string; daysLeft: number },
): RenderedEmail {
  const form = taxFormLabel(data.taxForm);
  const body = `<p>The <strong>${form}</strong> on file for <strong>${escapeHtml(data.contractorName)}</strong> expires on ${data.expiresAt} (${data.daysLeft} days). Collect a renewal — payments are blocked once the form expires.</p><p><a href="${ctx.appUrl}">Log in to update the record</a>.</p>`;
  return email(
    ctx,
    `contractor ${form} expiring`,
    body,
    `The ${form} on file for ${data.contractorName} expires on ${data.expiresAt} (${data.daysLeft} days). Collect a renewal — payments are blocked once the form expires: ${ctx.appUrl}`,
  );
}

/** Admin: a contractor's form expired — the payment gate has re-armed. */
export function contractorFormExpired(
  ctx: TemplateContext,
  data: { contractorName: string; taxForm: string; expiresAt: string },
): RenderedEmail {
  const form = taxFormLabel(data.taxForm);
  const body = `<p>The <strong>${form}</strong> on file for <strong>${escapeHtml(data.contractorName)}</strong> expired on ${data.expiresAt}. Payments are blocked until a new form is collected.</p><p><a href="${ctx.appUrl}">Log in to update the record</a>.</p>`;
  return email(
    ctx,
    `contractor ${form} expired`,
    body,
    `The ${form} on file for ${data.contractorName} expired on ${data.expiresAt}. Payments are blocked until a new form is collected: ${ctx.appUrl}`,
  );
}

// ---------------------------------------------------------------------------
// Spec 12 — recurring contractor invoices
// ---------------------------------------------------------------------------

/** Admin: the recurring scheduler generated an invoice — it awaits approval (spec 12 §2). */
export function contractorRecurringGenerated(
  ctx: TemplateContext,
  data: { contractorName: string; amountLabel: string; periodLabel: string; description: string },
): RenderedEmail {
  const body = `<p>Recurring invoice for <strong>${escapeHtml(data.contractorName)}</strong> — ${escapeHtml(data.amountLabel)}, ${data.periodLabel} — was generated and is awaiting your approval (${escapeHtml(data.description)}).</p><p><a href="${ctx.appUrl}">Log in to review it</a>.</p>`;
  return email(
    ctx,
    "recurring invoice awaiting approval",
    body,
    `Recurring invoice for ${data.contractorName} — ${data.amountLabel}, ${data.periodLabel} — was generated and is awaiting your approval (${data.description}). Log in to review it: ${ctx.appUrl}`,
  );
}

/** Admin: pay day arrived and the generated invoice is approved but unpaid (spec 12 §3). */
export function contractorRecurringPaymentDue(
  ctx: TemplateContext,
  data: { contractorName: string; amountLabel: string; description: string },
): RenderedEmail {
  const body = `<p>Payment due today: <strong>${escapeHtml(data.contractorName)}</strong> — ${escapeHtml(data.amountLabel)} (${escapeHtml(data.description)}). The invoice is approved but no payment is recorded.</p><p><a href="${ctx.appUrl}">Log in to record the payment</a>.</p>`;
  return email(
    ctx,
    "contractor payment due today",
    body,
    `Payment due today: ${data.contractorName} — ${data.amountLabel} (${data.description}). The invoice is approved but no payment is recorded. Log in to record the payment: ${ctx.appUrl}`,
  );
}

// ---------------------------------------------------------------------------
// PAY-9 — monthly federal tax deposits (admin reminder)
// ---------------------------------------------------------------------------

/**
 * Admin: a monthly deposit's configured reminder offset landed today.
 * Informational/record-only (D3): EFTPS has no API — the email points the
 * admin at eftps.gov and the app's deposit list; the actual payment always
 * happens on eftps.gov.
 */
export function taxDepositDue(
  ctx: TemplateContext,
  data: {
    jurisdiction: string;
    periodLabel: string;
    amountLabel: string;
    dueDate: string;
    /** PAY-193: an additional (seq > 0) deposit for an already-paid period. */
    additional?: boolean;
  },
): RenderedEmail {
  const jurisdiction = data.jurisdiction === "federal" ? "Federal" : data.jurisdiction;
  const body = `<p>The <strong>${escapeHtml(jurisdiction)}</strong> payroll tax deposit for <strong>${escapeHtml(data.periodLabel)}</strong> — ${escapeHtml(data.amountLabel)} — is due on <strong>${data.dueDate}</strong>.</p><p>Make the payment on eftps.gov, then <a href="${ctx.appUrl}">log in to record the deposit and EFTPS confirmation number</a>.</p>`;
  return email(
    ctx,
    `${data.additional ? "Additional tax" : "tax"} deposit due ${data.dueDate}`,
    body,
    `The ${jurisdiction} payroll tax deposit for ${data.periodLabel} (${data.amountLabel}) is due on ${data.dueDate}. Make the payment on eftps.gov, then log in to record it: ${ctx.appUrl}`,
  );
}

/**
 * Admin (PAY-91): the daily deposit sync could not work out one state's
 * deposits for a period (bad payroll data, e.g. a negative withholding
 * total). That period was skipped; everything else was updated. No amounts.
 */
export function taxDepositSyncFailed(
  ctx: TemplateContext,
  data: { jurisdictionLabel: string; periodLabel: string },
): RenderedEmail {
  const state = escapeHtml(data.jurisdictionLabel);
  const period = escapeHtml(data.periodLabel);
  const depositsUrl = `${ctx.appUrl}/admin/deposits`;
  const body = `<p>We couldn't work out the <strong>${state}</strong> tax deposits for <strong>${period}</strong>. Until this is fixed, the ${state} amount for ${period} may not be right. Check it before you pay.</p><p>The payroll data for that period needs checking; every other deposit was updated as usual. <a href="${depositsUrl}">Open your tax deposits</a>, and contact support about this period.</p>`;
  return email(
    ctx,
    `${data.jurisdictionLabel} tax deposits for ${data.periodLabel} need checking`,
    body,
    `We couldn't work out the ${data.jurisdictionLabel} tax deposits for ${data.periodLabel}. Until this is fixed, the ${data.jurisdictionLabel} amount for ${data.periodLabel} may not be right. Check it before you pay. The payroll data for that period needs checking; every other deposit was updated as usual. Open your tax deposits, and contact support about this period: ${depositsUrl}`,
  );
}

/**
 * Admin (PAY-193): a payroll was issued for a period whose deposit was
 * already made (or already due), so an additional deposit row was created
 * for the difference. One mail per new row. No amounts — the app shows them.
 * `earlierDeposited`: some earlier row of the period is deposited ("was
 * made"); otherwise the earlier row is unpaid ("was already due").
 */
export function taxDepositShortfall(
  ctx: TemplateContext,
  data: {
    jurisdictionLabel: string;
    periodLabel: string;
    overdue: boolean;
    earlierDeposited: boolean;
  },
): RenderedEmail {
  const j = data.jurisdictionLabel;
  const period = data.periodLabel;
  const depositsUrl = `${ctx.appUrl}/admin/deposits`;
  const sentences = [
    data.earlierDeposited
      ? `A payroll for ${period} was issued after the ${j} deposit for that period was made.`
      : `A payroll for ${period} was issued after the ${j} deposit for that period was already due, so its taxes weren't included in it.`,
    `${ctx.brandName} added an additional deposit for the difference.`,
    "Open Tax deposits to see the amount and due date.",
    ...(data.overdue ? ["It is already past its due date."] : []),
  ].join(" ");
  const body = `<p>${escapeHtml(sentences)}</p><p><a href="${depositsUrl}">${escapeHtml(depositsUrl)}</a></p>`;
  return email(
    ctx,
    `Additional ${j} tax deposit for ${period}`,
    body,
    `${sentences} ${depositsUrl}`,
  );
}

/**
 * Admin (PAY-226): an additional deposit the owner was mailed about
 * (taxDepositShortfall) was cancelled, because deposits made for other months
 * of the same quarter already cover it (IRC 6656(e); Pub 15 §11). One mail
 * per sync, naming every cancelled month. No amounts — the app shows them.
 */
export function taxDepositShortfallCancelled(
  ctx: TemplateContext,
  data: { jurisdictionLabel: string; periodLabels: readonly string[] },
): RenderedEmail {
  const periods = joinLabels(data.periodLabels);
  const depositsUrl = `${ctx.appUrl}/admin/deposits`;
  const sentence =
    data.periodLabels.length > 1
      ? `No payment needed — the earlier deposit notices for ${periods} were cancelled; your deposits for the quarter already cover them.`
      : `No payment needed — the earlier deposit notice for ${periods} was cancelled; your deposits for the quarter already cover it.`;
  const body = `<p>${escapeHtml(sentence)}</p><p><a href="${depositsUrl}">${escapeHtml(depositsUrl)}</a></p>`;
  return email(
    ctx,
    `No additional ${data.jurisdictionLabel} tax deposit needed for ${periods}`,
    body,
    `${sentence} ${depositsUrl}`,
  );
}

// ---------------------------------------------------------------------------
// PAY-103 R18 — tax tables for a payroll year not installed (admin)
// ---------------------------------------------------------------------------

/**
 * Admin: the tax tables for `year` are not installed. Fact and consequence
 * only (Product Lead 2026-10-06): no instruction to install or enter tables,
 * the only link is the admin dashboard. `federal` = federal `year` is missing
 * right now (all payroll held); `stateLabels` = state names already sorted by
 * the caller. `upcoming` = the year has not started; `current` = pay dates in
 * it are held now. No amounts, names or ids.
 */
export function taxTablesMissing(
  ctx: TemplateContext,
  data: {
    year: number;
    federal: boolean;
    stateLabels: readonly string[];
    when: "upcoming" | "current";
  },
): RenderedEmail {
  const { year, federal, when } = data;
  if (!federal && data.stateLabels.length === 0) {
    throw new TypeError("taxTablesMissing needs at least one jurisdiction");
  }
  const prior = year - 1;
  const dashboardUrl = `${ctx.appUrl}/admin`;
  const jurisdictions = joinLabels([...(federal ? ["federal"] : []), ...data.stateLabels]);
  const states = joinLabels(data.stateLabels);
  const tables = `The ${year} ${jurisdictions} tax tables`;
  const definition =
    "Tax tables are the yearly rates and limits used to work out the taxes on each paycheck.";

  // Each paragraph as [plain text, html] so both bodies say the same thing.
  let lead: [string, string];
  let consequence: [string, string];
  let subject: string;
  if (when === "upcoming") {
    lead = [
      `${tables} aren't installed yet. ${definition}`,
      `The <strong>${escapeHtml(`${year} ${jurisdictions} tax tables`)}</strong> aren't installed yet. ${definition}`,
    ];
    const text = federal
      ? `Payroll with a pay date in ${year} can't be prepared until they're installed. Nothing changes for your ${prior} payrolls.`
      : `Payroll with a pay date in ${year} can't be prepared for employees who work in ${states} until they're installed. Everyone else's payroll isn't affected, and nothing changes for your ${prior} payrolls.`;
    consequence = [text, escapeHtml(text)];
    subject = `${year} tax tables aren't installed yet`;
  } else {
    lead = [
      `${tables} aren't installed. ${definition}`,
      `The <strong>${escapeHtml(`${year} ${jurisdictions} tax tables`)}</strong> aren't installed. ${definition}`,
    ];
    if (federal) {
      const held = `payroll with a pay date in ${year} can't be prepared`;
      consequence = [
        `Until they're installed, ${held}, so no new payroll drafts will appear for you to review. Payrolls you've already issued aren't affected.`,
        `Until they're installed, <strong>${held}</strong>, so no new payroll drafts will appear for you to review. Payrolls you've already issued aren't affected.`,
      ];
      subject = `${year} payroll is on hold: tax tables not installed`;
    } else {
      const held = `payroll with a pay date in ${year} can't be prepared for employees who work in ${states}`;
      consequence = [
        `Until they're installed, ${held}, so no new payroll drafts will appear for them. Everyone else's payroll goes ahead as usual, and payrolls you've already issued aren't affected.`,
        `Until they're installed, <strong>${escapeHtml(held)}</strong>, so no new payroll drafts will appear for them. Everyone else's payroll goes ahead as usual, and payrolls you've already issued aren't affected.`,
      ];
      subject = `${year} payroll is on hold for employees in ${states}`;
    }
  }

  const notice = "Until then, you'll see a notice about this on your dashboard";
  const body = `<p>${lead[1]}</p><p>${consequence[1]}</p><p>${notice}.</p><p><a href="${dashboardUrl}">Open your dashboard</a></p>`;
  return email(ctx, subject, body, `${lead[0]}\n\n${consequence[0]}\n\n${notice}: ${dashboardUrl}`);
}

// ---------------------------------------------------------------------------
// PAY-10 — quarterly filing (Form 941) due-date reminder (admin)
// ---------------------------------------------------------------------------

/**
 * Admin: a quarterly filing's configured reminder offset landed today.
 * Record-only (D2): the app computes the worksheet and tracks the filing;
 * the admin files by mail (Letterstream) or e-file and marks it filed here.
 */
export function taxFilingDue(
  ctx: TemplateContext,
  data: { formLabel: string; periodLabel: string; dueDate: string },
): RenderedEmail {
  const body = `<p><strong>${escapeHtml(data.formLabel)}</strong> for <strong>${escapeHtml(data.periodLabel)}</strong> is due on <strong>${data.dueDate}</strong> and has not been marked as filed.</p><p>File the return, then <a href="${ctx.appUrl}">log in to record the filing date and reference</a>.</p>`;
  return email(
    ctx,
    `${data.formLabel} for ${data.periodLabel} due ${data.dueDate}`,
    body,
    `${data.formLabel} for ${data.periodLabel} is due on ${data.dueDate} and has not been marked as filed. File the return, then log in to record it: ${ctx.appUrl}`,
  );
}

// ---------------------------------------------------------------------------
// PAY-11 / PAY-208 — W-2 year notice (employee)
// ---------------------------------------------------------------------------

/** HTML paragraphs from plain sentences (escaped). URLs stay plain text. */
function paragraphs(parts: readonly string[]): string {
  return parts.map((p) => `<p>${escapeHtml(p)}</p>`).join("");
}

/** {subject-less} body as both HTML and text from the same paragraphs. */
function bodyOf(ctx: TemplateContext, parts: readonly string[]): { html: string; text: string } {
  return {
    html: page(ctx, paragraphs(parts)),
    text: `${parts.join("\n\n")}\n\n${footer(ctx.companyName, ctx.brandName)}`,
  };
}

/** Like email(), for a body written as paragraphs. */
function paragraphEmail(
  ctx: TemplateContext,
  subject: string,
  parts: readonly string[],
): RenderedEmail {
  return { subject: `${ctx.companyName} — ${subject}`, ...bodyOf(ctx, parts) };
}

/** "W-2 Desk: +1 555 0100, w2@example.com, 100 Example Street, …" */
function contactLine(c: W2Contact): string {
  const address = addressLine(c.mailingAddress);
  return [c.phone, c.email, ...(address ? [address] : [])].join(", ");
}

/**
 * Employee: their W-2 for a tax year (January of the following year). Two
 * variants by the electronic channel of that year (PAY-208, 26 CFR
 * 31.6051-1(j)(5)(i)):
 * - consented: the subject starts with the required IMPORTANT phrase (no
 *   company prefix in front of it); the body says how to access AND print
 *   it and until when it stays online (electronicW2AccessThrough);
 * - paper: a courtesy notice only — no IMPORTANT phrase, never "available";
 *   the employer gives a paper W-2. The switch-online line only when the
 *   employee can switch (active, a sign-in, a W-2 contact on file).
 * Never amounts, never the SSN, no attachment, no link with identifiers.
 */
export function w2Available(
  ctx: TemplateContext,
  data: {
    taxYear: number;
    consented: boolean;
    contact: W2Contact | null;
    canSwitchOnline: boolean;
  },
): RenderedEmail {
  const year = data.taxYear;
  const co = ctx.companyName;
  if (data.consented) {
    const through = longIsoDate(electronicW2AccessThrough(year));
    const parts = [
      `Your ${year} Form W-2 from ${co} is ready.`,
      `To view and print it, sign in at ${ctx.appUrl}, open ${PAYSLIPS_NAV_LABEL}, and find "${W2_CARD_HEADING}". Select Download PDF, then print or save it from your PDF reader. It stays available there through ${through}.`,
      "Keep a copy with your tax records. You may need to print it and attach it to your tax return.",
      ...(data.contact
        ? [`Want a paper copy too? Ask ${data.contact.name} at ${data.contact.email}.`]
        : []),
    ];
    return {
      subject: `IMPORTANT TAX RETURN DOCUMENT AVAILABLE: Your ${year} W-2 from ${co}`,
      ...bodyOf(ctx, parts),
    };
  }
  const parts = [
    `${co} will give you your ${year} Form W-2 on paper. This email is a notice only and is not your W-2.`,
    ...(data.canSwitchOnline
      ? [
          `Prefer to get it online? Sign in at ${ctx.appUrl}, open ${PAYSLIPS_NAV_LABEL}, and agree to the terms under "${W2_CARD_HEADING}". You can then download it there.`,
        ]
      : []),
  ];
  return paragraphEmail(ctx, `Your ${year} W-2 will be given to you on paper`, parts);
}

// ---------------------------------------------------------------------------
// PAY-222 — W-2s on hold near the due date (admin)
// ---------------------------------------------------------------------------

export interface W2HoldWarningData {
  taxYear: number;
  /** ISO date the W-2s are due to employees. */
  dueDate: string;
  /** Earlier ISO date to aim for; null once it has passed. */
  targetDate: string | null;
  /** Calendar days until dueDate; negative when late. */
  daysLeft: number;
  /** Employees who still have to get their W-2. */
  owed: number;
  /** The "your W-2 is ready" email of the year already went out. */
  notified: boolean;
  /** No W-2 of the year can be trusted yet: nothing may be handed out. */
  waitAll: boolean;
  /** Sentences for what holds every W-2. */
  yearReasons: readonly string[];
  /** `hasLogin`: the employee can get our email (the year notice needs a login). */
  employees: readonly { name: string; reasons: readonly string[]; hasLogin: boolean }[];
  /** PAY-222 part 2: held W-2s that can go out with this state's number left blank (state names). */
  offers?: readonly { state: string; ready: readonly string[]; waiting: readonly string[] }[];
  /** W-2s with this state's number left blank; `owed`: those with no W-2 on record that can be printed. */
  missing?: readonly { state: string; names: readonly string[]; owed: readonly string[] }[];
  /** The year's W-2/W-3 is marked filed. */
  filed?: boolean;
  /** PAY-316: filed, and nobody can say with which EIN. */
  einNotRecorded?: boolean;
  /** Any W-2 of the year is on hold, owed or not. */
  anyHeld?: boolean;
}

/** The subject's ending: "due in 6 days", "due today", "3 days late". */
function dueIn(daysLeft: number): string {
  if (daysLeft > 1) return `due in ${daysLeft} days`;
  if (daysLeft === 1) return "due tomorrow";
  if (daysLeft === 0) return "due today";
  return daysLeft === -1 ? "1 day late" : `${-daysLeft} days late`;
}

/** First paragraph: what is held, by when the W-2s are due, the earlier target. */
function w2HoldLead(d: W2HoldWarningData): string {
  const year = d.taxYear;
  const due = longIsoDate(d.dueDate);
  const [only] = d.employees;
  let held = `${d.employees.length} of your ${year} W-2s are on hold, so they can't go out yet.`;
  if (d.yearReasons.length > 0) held = `Your ${year} W-2s can't go out yet.`;
  else if (only && d.employees.length === 1) {
    held = `${only.name}'s ${year} W-2 is on hold, so it can't go out yet.`;
  }
  if (d.daysLeft < 0) {
    const ago = d.daysLeft === -1 ? "1 day ago" : `${-d.daysLeft} days ago`;
    return `${held} ${year} W-2s were due to employees by ${due}, ${ago}. Anyone who hasn't been given theirs still needs it, so please fix this as soon as you can.`;
  }
  const must = `You must give or mail employees their ${year} W-2 by`;
  let when = `${must} ${due}. That's ${d.daysLeft} days away.`;
  if (d.daysLeft === 1) when = `${must} ${due}. That's tomorrow.`;
  if (d.daysLeft === 0) when = `${must} today, ${due}.`;
  const aim = d.targetDate
    ? ` Aim for ${weekday(d.targetDate)}, ${longIsoDate(d.targetDate)}: a few states word their deadline a little earlier.`
    : "";
  return `${held} ${when}${aim}`;
}

/** "2027-01-29" → "Friday". */
function weekday(iso: string): string {
  return new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "UTC" }).format(
    new Date(`${iso}T00:00:00Z`),
  );
}

/**
 * PAY-222 part 2: before the year notice, only the held employees wait for
 * it. The year notice goes to employees with a login only, and we never mail
 * paper, so the owner prints for everyone whose Delivery is paper (anyone
 * without a login included). A held employee without a login never gets our email.
 */
function w2HeldText(d: W2HoldWarningData): string {
  const due = longIsoDate(d.dueDate);
  const withLogin = d.employees.filter((e) => e.hasLogin).map((e) => e.name);
  const noLogin = d.employees.filter((e) => !e.hasLogin).map((e) => e.name);
  const many = d.employees.length > 1;
  const parts = ["We email each employee whose W-2 is ready and who has a login."];
  if (d.daysLeft < 0) {
    parts.push(
      "We don't mail paper W-2s, so print the W-2 of everyone whose Delivery shows paper on the W-2/W-3 page (this includes anyone with no login), and give or mail it yourself now.",
    );
    if (withLogin.length > 0) {
      parts.push(
        `${joinLabels(withLogin)} should already have a W-2. A W-2 on hold can't be printed, so fix the hold today: we then email them if their Delivery shows electronic; print the others' copies.`,
      );
    }
    if (noLogin.length > 0) {
      parts.push(
        noLogin.length === 1
          ? `${joinLabels(noLogin)} has no login and should already have a W-2. Fix the hold today, then print it and give it to them.`
          : `${joinLabels(noLogin)} have no login and should already have a W-2. Fix the hold today, then print each W-2 and give it to them.`,
      );
    }
    parts.push("If it can't be fixed, contact support.");
    return parts.join(" ");
  }
  parts.push(
    "Employees whose Delivery shows electronic can download it; the others get a notice that a paper W-2 is coming.",
    `We don't mail paper W-2s, so print the W-2 of everyone whose Delivery shows paper on the W-2/W-3 page (this includes anyone with no login), and give or mail it yourself by ${due}.`,
  );
  if (withLogin.length > 0) {
    const get = withLogin.length === 1 ? "gets" : "get";
    parts.push(
      `${joinLabels(withLogin)} ${get} the email once the hold is fixed, but must still get a W-2 by ${due}.`,
    );
  }
  if (noLogin.length > 0) {
    parts.push(
      noLogin.length === 1
        ? `${joinLabels(noLogin)} has no login, so we won't email them. Fix the hold, then print the W-2 and give or mail it by ${due}.`
        : `${joinLabels(noLogin)} have no login, so we won't email them. Fix the hold, then print the W-2s and give or mail them by ${due}.`,
    );
  }
  parts.push(
    "A W-2 on hold can't be printed, so fix the hold first.",
    `If it's fixed only on ${due}, print it and give it to ${many ? "each of them" : "them"} that day, even if their Delivery shows electronic.`,
    "If it can't be fixed in time, contact support.",
  );
  return parts.join(" ");
}

/** PAY-295: after the year notice, who we email once a hold clears and whose W-2 the owner prints. */
function w2HoldClearsText(d: W2HoldWarningData): string {
  const online = "if their Delivery shows electronic on the W-2/W-3 page";
  const print = "We don't send the W-2 to anyone else, so print it and give or mail it";
  if (d.daysLeft < 0) {
    return `Fix the hold today. We then email that employee within a day ${online}. ${print} right away.`;
  }
  if (d.daysLeft === 0) {
    return "When a hold clears, print the W-2 and give it to them today, even if their Delivery shows electronic on the W-2/W-3 page.";
  }
  const due = longIsoDate(d.dueDate);
  return `When a hold clears, we email that employee within a day ${online}. ${print} by ${due}. If a hold clears only on ${due}, print the W-2 and give it to them that day, even if their Delivery shows electronic.`;
}

/**
 * PAY-316: from 2026, once the year is filed, a W-2 goes out only if it matches
 * the filing (w2-filed-hold.ts). While every W-2 waits, none may go out at all.
 */
function mustMatchFiling(d: W2HoldWarningData): boolean {
  return !d.waitAll && hasFiledTexts(d.taxYear, d.filed ?? false);
}

/** Who to hand a paper W-2 now, and the IRS extension while it can still be asked for. */
function w2HoldSteps(d: W2HoldWarningData): string[] {
  const year = d.taxYear;
  const due = longIsoDate(d.dueDate);
  const late = d.daysLeft < 0;
  const asFiled = mustMatchFiling(d);
  const steps: string[] = [];
  if (d.notified && d.yearReasons.length === 0) {
    steps.push(
      `The "your W-2 is ready" email for ${year} already went out, so this affects only the employees named above. ${asFiled ? filedClearsText(d) : w2HoldClearsText(d)}`,
    );
  }
  if (asFiled) {
    steps.push(d.notified ? filedPrintText(d) : filedHeldText(d), ...filedW2Texts(d));
  } else if (d.waitAll) {
    const exception = hasFiledTexts(year, d.filed ?? false)
      ? ` ${asFiledException("the W-2/W-3 page shows Print W-2 as filed for someone")}`
      : "";
    steps.push(
      `We don't mail paper W-2s. Contact support before you hand out any ${year} W-2s.${exception}`,
    );
  } else {
    const print =
      "We don't mail paper W-2s. You can print any W-2 that isn't on hold now, and give or mail it yourself.";
    steps.push(d.notified ? print : w2HeldText(d));
  }
  if (!late) {
    steps.push(
      `If you can't get every W-2 out by ${due}, you can ask the IRS for more time with Form 15397. Send it by that date. Approval isn't automatic.`,
    );
  }
  return steps;
}

/** Can't get the number in time? One paragraph per state that a W-2 can go out without. */
function w2OfferTexts(d: W2HoldWarningData): string[] {
  if (d.filed || d.yearReasons.length > 0) return [];
  const when = d.daysLeft < 0 ? "right away" : "in time";
  return (d.offers ?? []).flatMap(({ state, ready, waiting }) => {
    const ask = `Can't get your ${state} account number ${when}?`;
    const steps = `select the W-2/W-3 row for ${d.taxYear}, and choose "Send without the ${state} number".`;
    const [only] = ready;
    if (only !== undefined) {
      const w2s = ready.length === 1 ? `${only}'s W-2` : `the W-2s for ${joinLabels(ready)}`;
      return [`${ask} You can send ${w2s} with the number left blank. Open Tax filings, ${steps}`];
    }
    const [first] = waiting;
    if (first === undefined) return [];
    const need =
      waiting.length === 1
        ? `${first}'s W-2 also needs at least one other state's number. To send it`
        : `The W-2s for ${joinLabels(waiting)} also need at least one other state's number. To send them`;
    return [
      `${ask} ${need} without these numbers, open Tax filings, ${steps} Then do the same for each other state whose number is missing.`,
    ];
  });
}

/** No W-2 on record for these employees, though theirs can be printed. */
function w2NoRecordText(d: W2HoldWarningData, owed: readonly string[]): string {
  const by = d.daysLeft < 0 ? "now" : `by ${longIsoDate(d.dueDate)}`;
  return owed.length === 1
    ? `We have no record that ${owed[0]} has their W-2 yet. If their Delivery shows paper, print it and give or mail it ${by}.`
    : `We have no record that ${joinLabels(owed)} have their W-2s yet. Where Delivery shows paper, print each one and give or mail it ${by}.`;
}

/** W-2s that show a state with its number left blank: what to do now and when the number arrives. */
function w2MissingNumberTexts(d: W2HoldWarningData): string[] {
  const missing = d.missing ?? [];
  if (missing.length === 0) return [];
  const out = missing.flatMap(({ state, names, owed }) => {
    const on =
      names.length === 1
        ? `${names[0]}'s ${d.taxYear} W-2`
        : `the ${d.taxYear} W-2s for ${joinLabels(names)}`;
    const still = `Your ${state} account number is still missing from ${on}.`;
    if (d.filed) {
      return [still, `As soon as you have it, ${w2cWhenNumberArrivesText(state)}`];
    }
    return [
      still,
      `If you haven't filed with SSA yet, add it under Config → Company → State tax account numbers as soon as you have it. If you've already filed, mark the filing as filed instead, and don't add the number in the app. If you can't mark it as filed, contact support. Ask ${state} whether it wants a corrected W-2.`,
      ...(owed.length > 0 ? [w2NoRecordText(d, owed)] : []),
    ];
  });
  if (!d.filed) {
    out.push(
      releasedSsaText({ dueDate: d.dueDate, late: d.daysLeft < 0, held: d.anyHeld ?? false }),
    );
  }
  return out;
}

/** Nothing is on hold for anyone: the email is only about numbers left blank. */
function w2MissingNumberEmail(ctx: TemplateContext, d: W2HoldWarningData): RenderedEmail {
  const year = d.taxYear;
  const states = d.missing ?? [];
  const [only] = states;
  const subject =
    only !== undefined && states.length === 1
      ? `Your ${only.state} account number is still missing from ${year} W-2s`
      : `State account numbers are still missing from ${year} W-2s`;
  const parts = w2MissingNumberTexts(d);
  const url = w2FilingUrl(ctx, year);
  const open = `and select the W-2/W-3 row for ${year}.`;
  return email(
    ctx,
    subject,
    `${paragraphs(parts)}<p><a href="${escapeHtml(url)}">Open Tax filings</a> ${open}</p>`,
    [...parts, `Open Tax filings ${open} ${url}`].join("\n\n"),
  );
}

/** The year's W-2/W-3 row on Tax filings: the year and the form, nothing else. */
function w2FilingUrl(ctx: TemplateContext, year: number): string {
  return `${ctx.appUrl}/admin/filings?year=${year}&form=w2_w3`;
}

/**
 * Admin: W-2s are on hold and someone still has to get theirs. Names and the
 * filing page's own sentences only — never an amount, SSN, EIN, address or
 * state account number. The link carries the year and the form, nothing else.
 * PAY-222 part 2: also what can go out without a state's number, and which
 * numbers are still blank (alone, when nothing is on hold).
 */
export function w2HoldWarning(ctx: TemplateContext, d: W2HoldWarningData): RenderedEmail {
  const year = d.taxYear;
  const n = d.employees.length;
  if (n === 0 && d.yearReasons.length === 0 && (d.missing ?? []).length > 0) {
    return w2MissingNumberEmail(ctx, d);
  }
  let what = n === 1 ? `1 W-2 for ${year} is on hold` : `${n} W-2s for ${year} are on hold`;
  if (d.yearReasons.length > 0) what = `your ${year} W-2s can't go out yet`;
  const before = [
    w2HoldLead(d),
    `${ctx.brandName} shows ${d.owed === 1 ? "1 employee" : `${d.owed} employees`} still waiting for a W-2.`,
    "What to fix:",
  ];
  const after = [
    ...w2OfferTexts(d),
    "If a step above says to contact support, do it today.",
    ...w2HoldSteps(d),
    ...w2MissingNumberTexts(d),
  ];
  const url = w2FilingUrl(ctx, year);
  const open = `and select the W-2/W-3 row for ${year} to see what's on hold`;
  const items = [
    ...d.yearReasons.map((r) => escapeHtml(r)),
    ...d.employees.map(
      (e) => `<strong>${escapeHtml(e.name)}</strong>: ${e.reasons.map(escapeHtml).join("<br>")}`,
    ),
  ];
  const html = [
    paragraphs(before),
    `<ul>${items.map((i) => `<li>${i}</li>`).join("")}</ul>`,
    paragraphs(after),
    `<p><a href="${escapeHtml(url)}">Open Tax filings</a> ${open}.</p>`,
  ].join("");
  const text = [
    ...before,
    [
      ...d.yearReasons.map((r) => `- ${r}`),
      ...d.employees.map((e) => `- ${e.name}: ${e.reasons.join("\n  ")}`),
    ].join("\n"),
    ...after,
    `Open Tax filings ${open}: ${url}`,
  ].join("\n\n");
  return email(ctx, `${what}, ${dueIn(d.daysLeft)}`, html, text);
}

// ---------------------------------------------------------------------------
// PAY-316 — a filed year's W-2s that are not sent (admin)
// ---------------------------------------------------------------------------

function notSentBlockHtml({ heading, why, steps }: W2NotSentBlock): string {
  const names = heading === null ? "" : `<p><strong>${escapeHtml(heading)}</strong></p>`;
  const items = steps.map((s) => `<li>${escapeHtml(s)}</li>`).join("");
  return `${names}${paragraphs(why)}${items === "" ? "" : `<ol>${items}</ol>`}`;
}

function notSentBlockText({ heading, why, steps }: W2NotSentBlock): string {
  const list = steps.map((s, i) => `${i + 1}. ${s}`).join("\n");
  return [...(heading === null ? [] : [heading]), ...why, ...(list === "" ? [] : [list])].join(
    "\n\n",
  );
}

/** The subject up to the due date. */
function notSentSubject({
  employees,
  year,
  reminder,
}: Pick<W2NotSent, "employees" | "year"> & { reminder: boolean }): string {
  const n = employees.length;
  if (isAllForSupport(employees)) {
    const about = n === 1 ? `1 employee's ${year} W-2` : `${n} employees' ${year} W-2s`;
    return `${reminder ? "Reminder: contact" : "Contact"} support about ${about}`;
  }
  const whose = n === 1 ? `1 employee their ${year} W-2` : `${n} employees their ${year} W-2s`;
  return `${reminder ? "Reminder: give" : "Give"} ${whose}`;
}

/**
 * Admin: who didn't get their W-2 because it doesn't match the filing, and what
 * to do by the due date. The sentences are those of the W-2/W-3 page. Names,
 * year, dates and reasons only — never an amount, SSN, EIN, address or hash.
 */
export function w2NotSent(
  ctx: TemplateContext,
  data: Omit<W2NotSent, "phase"> & {
    /** Calendar days until dueDate; negative when late. */
    daysLeft: number;
    /** Everybody in it was mailed about before, for the same reason. */
    reminder: boolean;
  },
): RenderedEmail {
  const { year, daysLeft } = data;
  const { before, blocks, after } = w2NotSentEmail({ ...data, phase: duePhase(daysLeft) });
  const url = w2FilingUrl(ctx, year);
  const open = `and select the W-2/W-3 row for ${year}.`;
  const html = [
    paragraphs(before),
    ...blocks.map(notSentBlockHtml),
    paragraphs(after),
    `<p><a href="${escapeHtml(url)}">Open Tax filings</a> ${open}</p>`,
  ].join("");
  const text = [
    ...before,
    ...blocks.map(notSentBlockText),
    ...after,
    `Open Tax filings ${open} ${url}`,
  ].join("\n\n");
  return email(ctx, `${notSentSubject(data)}, ${dueIn(daysLeft)}`, html, text);
}

// ---------------------------------------------------------------------------
// PAY-208 — online W-2 agreement: withdrawal, contact change, updated terms
// ---------------------------------------------------------------------------

/**
 * Employee ((j)(3)(v)(B)): written confirmation of a withdrawal and the date
 * it takes effect (`effectiveOn`, company-local ISO date; shown long). Says
 * what changes ((j)(7)), what does not ((v)(C), (j)(6)), how to agree again,
 * and the W-2 contact. No amounts, no SSN, no links.
 */
export function w2ConsentWithdrawn(
  ctx: TemplateContext,
  data: {
    effectiveOn: string;
    contact: W2Contact | null;
    /** PAY-208 (N1): W-2s already given online and still available, with their last day (ISO). */
    stillOnline?: readonly { taxYear: number; accessThrough: string }[];
  },
): RenderedEmail {
  const still = (data.stillOnline ?? [])
    .map((w) => `Your ${w.taxYear} W-2 stays available through ${longIsoDate(w.accessThrough)}.`)
    .join(" ");
  const parts = [
    `This confirms that you withdrew your agreement to get your W-2s online. It takes effect on ${longIsoDate(data.effectiveOn)}.`,
    `From that date, ${ctx.companyName} will give you your W-2s on paper.`,
    `W-2s given to you online before that date don't change. Each one stays available through at least October 15 of the year after its tax year: sign in at ${ctx.appUrl}, open ${PAYSLIPS_NAV_LABEL}, and find "${W2_CARD_HEADING}".${still ? ` ${still}` : ""}`,
    `To get your W-2s online again, sign in, open ${PAYSLIPS_NAV_LABEL}, and agree to the terms.`,
    data.contact
      ? `Questions, or didn't ask for this? Contact ${data.contact.name}: ${contactLine(data.contact)}.`
      : `Questions, or didn't ask for this? Contact ${ctx.companyName}.`,
  ];
  return paragraphEmail(ctx, "Your online W-2 withdrawal is confirmed", parts);
}

/** Employee ((j)(3)(vii), 2nd sentence): the new W-2 contact details. Nothing else. */
export function w2ContactChanged(
  ctx: TemplateContext,
  data: { contact: W2Contact },
): RenderedEmail {
  const c = data.contact;
  const lead = `${ctx.companyName} has new contact details for W-2 questions, paper copy requests and withdrawing from online W-2s:`;
  const lines = [c.name, addressLine(c.mailingAddress), c.phone, c.email].filter((l) => l !== "");
  const html = `<p>${escapeHtml(lead)}</p><p>${lines.map(escapeHtml).join("<br>")}</p>`;
  return email(ctx, "New contact for your W-2 questions", html, `${lead}\n${lines.join("\n")}`);
}

/**
 * Employee (PAY-208 D-D): the online-W-2 terms changed; their agreement to
 * the earlier terms does not cover W-2s from `gateYear` on. Asks them to
 * review and agree again. Once per employee per terms version.
 */
export function w2TermsUpdated(ctx: TemplateContext, data: { gateYear: number }): RenderedEmail {
  const co = ctx.companyName;
  const parts = [
    `${co} has updated the terms for getting your W-2 online.`,
    `To keep getting your W-2s online, sign in at ${ctx.appUrl}, open ${PAYSLIPS_NAV_LABEL}, read the updated terms under "${W2_CARD_HEADING}", and agree to them again.`,
    `Until you do, ${co} will give you your W-2s for ${data.gateYear} and later on paper. W-2s you already have online stay available.`,
  ];
  return paragraphEmail(ctx, "Please review the updated terms for your online W-2s", parts);
}

/**
 * Employee (PAY-208 D-A): an administrator changed the email address they
 * sign in with. Sent to the old AND the new address. No address in the body.
 */
export function signInEmailChanged(ctx: TemplateContext): RenderedEmail {
  const co = ctx.companyName;
  const parts = [
    `An administrator at ${co} changed the email address you use to sign in to ${ctx.brandName}.`,
    "From now on, sign in with the new address. Your W-2 emails and other notices go to the new address.",
    `If you didn't ask for this, contact ${co} right away.`,
  ];
  return paragraphEmail(ctx, "Your sign-in email was changed", parts);
}

// ---------------------------------------------------------------------------
// PAY-193 L4 — W-2 changed notice (employee)
// ---------------------------------------------------------------------------

/**
 * Employee: a payroll issued late changed their W-2 for a tax year after the
 * w2_available notice went out. Two variants by electronic W-2 consent
 * (federal-payroll-tax-sme ruling: 26 CFR 31.6051-1(j)(1),(j)(5); iw2w3 2026
 * "Correcting Forms W-2 and W-3"):
 * - consented: the subject starts with the required IMPORTANT phrase (no
 *   company prefix in front of it) and the body says where to get the copy;
 * - not consented (paper): a courtesy notice only — no IMPORTANT phrase, no
 *   link, never "available"; the employer hands over a corrected paper W-2.
 * Never amounts, never the SSN.
 */
/** PAY-217 round 2 (F1): the print step, as in the w2Available notice. */
const PRINT_STEP = "Select Download PDF, then print or save it from your PDF reader.";

export function w2Changed(
  ctx: TemplateContext,
  data: {
    taxYear: number;
    consented: boolean;
    /**
     * PAY-208 (N2, (j)(6)): ISO date the corrected W-2 stays online through
     * (electronicW2AccessThrough(year, posted on)); consented variant only.
     */
    accessThrough?: string;
    /**
     * PAY-217: the employee's job has ended — the W-2 page is the only page
     * after sign-in. Consented variant only.
     */
    former?: boolean;
    /**
     * PAY-217 (SME R2, round 2 N3): the employee left the electronic channel
     * (withdrawal or termination) — the company also gives a paper copy.
     * Consented variant only.
     */
    paperToo?: boolean;
  },
): RenderedEmail {
  const year = data.taxYear;
  if (data.consented) {
    const through = data.accessThrough
      ? ` It stays available there through ${longIsoDate(data.accessThrough)}.`
      : "";
    const lead = (co: string) =>
      `${co} has corrected your ${year} Form W-2. The corrected W-2 is marked CORRECTED and replaces the earlier one. Use the corrected W-2 for your tax return.`;
    const paper = (co: string) => (data.paperToo ? ` ${co} will also give you a paper copy.` : "");
    const tail =
      "If you already filed your return using the earlier W-2, you may need to amend it.";
    const where = (signIn: string) =>
      data.former
        ? `To view and print it, sign in at ${signIn}. Your W-2s open right after you sign in. ${PRINT_STEP}`
        : `To view and print it, sign in at ${signIn}, open ${PAYSLIPS_NAV_LABEL}, and find "${W2_CARD_HEADING}". ${PRINT_STEP}`;
    const appUrl = escapeHtml(ctx.appUrl);
    const co = escapeHtml(ctx.companyName);
    const body = `<p>${lead(co)}${paper(co)}</p><p>${where(`<a href="${appUrl}">${appUrl}</a>`)}</p><p>${tail}${through}</p>`;
    return {
      subject: `IMPORTANT TAX RETURN DOCUMENT AVAILABLE: Your corrected ${year} W-2 from ${ctx.companyName}`,
      html: page(ctx, body),
      text: `${lead(ctx.companyName)}${paper(ctx.companyName)} ${where(ctx.appUrl)} ${tail}${through}\n\n${footer(ctx.companyName, ctx.brandName)}`,
    };
  }
  const notice = (co: string) =>
    `${co} has corrected your ${year} Form W-2. ${co} will give you a corrected paper W-2, marked CORRECTED. Use the corrected paper copy for your tax return, not the earlier one. This email is a notice only and is not your W-2.`;
  return email(
    ctx,
    `Your ${year} W-2 is being corrected`,
    `<p>${notice(escapeHtml(ctx.companyName))}</p>`,
    notice(ctx.companyName),
  );
}
