/**
 * PAY-316 PR 2 — what the server answers to the filing page, as made-up data.
 * Test-only; the implementer may not edit this file. Synthetic data only.
 * pay-316-pr2-live.test.ts shows the page with the real server.
 */

import { vi } from "vitest";
import { type Phase, type Reason, type Situation, YEAR } from "./pay-316-pr2-copy.js";
import {
  all,
  byTag,
  byTestId,
  type El,
  type Fetch,
  type Page,
  type Pages,
  text,
} from "./pay-316-pr2-page.js";

export const FILING_PAGE = "/src/views/admin/AdminFilingDetailView.vue";
export const PAYSLIPS_PAGE = "/src/views/my/MyPayslipsView.vue";
export const FORMER_PAGE = "/src/views/my/MyW2AccessView.vue";

/** A day of the phase; the W-2s are due February 1, 2027. */
export const DAY: Record<Phase, string> = {
  before: "2027-01-25",
  on: "2027-02-01",
  late: "2027-02-02",
};
/** Noon in Madrid on `date`. */
export function today(date: string): void {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${date}T11:00:00Z`) });
}

export interface Row {
  employeeId: number;
  legalName: string;
  [field: string]: unknown;
}
let id = 100;
/** A W-2 with no problem, on paper, not given yet. */
export const row = (legalName: string, over: Record<string, unknown> = {}): Row => {
  id += 1;
  return {
    employeeId: id,
    legalName,
    box1Wages: "5123.47",
    box2FederalWithheld: "611.29",
    box3SsWages: "5123.47",
    box4SsTax: "317.66",
    box5MedicareWages: "5123.47",
    box6MedicareTax: "74.29",
    stateLines: [],
    localLines: [],
    formCount: 1,
    issues: [],
    blocked: false,
    consented: false,
    consentOutdated: false,
    corrected: false,
    correctionToFurnish: false,
    furnished: "none",
    furnishedOn: null,
    versions: [],
    ...over,
  };
};
export interface List {
  w2s: readonly Row[];
  notSent?: readonly unknown[];
  recomputeSafe?: boolean;
  [field: string]: unknown;
}
const entry = (r: Row, reason: Reason, noW2Now = false) => ({
  employeeId: r.employeeId,
  legalName: r.legalName,
  reason,
  noW2Now,
});
/** The list for a situation: a row for everybody who has a W-2 now. `over`: more on their rows. */
export function listOf(
  { people, safe = false }: Situation,
  { extra = [], over = {} }: { extra?: readonly Row[]; over?: Record<string, unknown> } = {},
): List {
  const rows = people.map((p) => ({
    p,
    r: row(p.name, { consented: true, filedMismatch: p.reason, ...over }),
  }));
  return {
    w2s: [...rows.filter(({ p }) => !p.noW2Now).map(({ r }) => r), ...extra],
    notSent: rows.map(({ p, r }) => entry(r, p.reason, p.noW2Now === true)),
    // PAY-317: whose W-2 can be printed as it was filed, or why not.
    asFiled: rows.flatMap(({ p, r }) =>
      p.asFiled === undefined
        ? []
        : [
            {
              employeeId: r.employeeId,
              legalName: r.legalName,
              now: p.noW2Now ? "no_w2_now" : "differs",
              revision: 1,
              ...(p.asFiled === "print"
                ? { canPrint: true, corrected: false, ask: ["same_figures"] }
                : { canPrint: false, reason: p.asFiled }),
              ...(p.olderCopy ? { olderCopy: true } : {}),
            },
          ],
    ),
    recomputeSafe: safe,
    einNotRecorded: people.some((p) => p.reason === "ein_not_recorded"),
  };
}

export interface FilingOpts {
  /** null: the list fails to load. */
  list: List | null;
  filed?: boolean;
  year?: number;
  /** The answer to "Mark given on paper". */
  markPaper?: { status: number; body: unknown };
}
export function filingServer({ list, filed = true, year = YEAR, markPaper }: FilingOpts): Fetch {
  const ok = (body: unknown) => ({ status: 200, body });
  const filing = {
    id: 7,
    formType: "w2_w3",
    year,
    quarter: 0,
    dueDate: year === YEAR ? "2027-02-01" : "2026-02-02",
    status: filed ? "filed" : "ready",
    worksheet: null,
    worksheetHash: "0123456789abcdef",
    fractionsOfCents: "0.00",
    filedOn: filed ? `${year + 1}-01-12` : null,
    filingMethod: filed ? "efile" : null,
    filingReference: null,
    remindersSent: [],
  };
  const listed = {
    year,
    available: true,
    availableOn: `${year + 1}-01-01`,
    formAvailable: true,
    yearIssues: [],
    notified: true,
    stateChecks: [],
    stateNumberGiven: [],
    einNotRecorded: false,
    reconsentNeeded: 0,
    contactReady: true,
    undeliveredNotices: [],
    formerEmployeeAccess: [],
    ...list,
  };
  return (path, { method }) => {
    if (method === "POST" && path.includes("/furnished-on-paper"))
      return markPaper ?? ok({ furnished: "paper", corrected: false });
    if (path.endsWith("/attachments")) return ok({ attachments: [] });
    if (path.startsWith("/api/admin/tax-filings/"))
      return ok({ filing, adjustments: [], corrections: [] });
    if (path.startsWith("/api/admin/annual-forms/w2?"))
      return list === null ? { status: 500, body: { error: "internal_error" } } : ok(listed);
    throw new Error(`no answer for ${method} ${path}`);
  };
}
export const showFiling = (pages: Pages, opts: FilingOpts): Promise<Page> =>
  pages.show(FILING_PAGE, { fetch: filingServer(opts), params: { id: "7" } });

export const noteOf = (p: Page): El | undefined => byTestId(p.root, "w2-not-sent");

/** The cells of `name`'s row in the W-2 list, by column title. */
export function cells(p: Page, name: string): Record<string, El> {
  const table = byTag(p.root, "table").find((t) => text(t).startsWith("Employee Checks Delivery"));
  if (!table) throw new Error("the page shows no W-2 list");
  const [head, ...rows] = byTag(table, "tr");
  const titles = byTag(head as El, "th").map(text);
  const found = rows.find((r) => text(byTag(r, "td")[0]).startsWith(name));
  if (!found) throw new Error(`no row for ${name}`);
  return Object.fromEntries(byTag(found, "td").map((c, i) => [titles[i] ?? "", c]));
}
/** The style of a column of the W-2 list, as text. */
export function columnStyle(p: Page, title: string): string {
  const found = byTag(p.root, "th").find((e) => text(e) === title);
  return JSON.stringify(found?.props.style ?? null);
}
/** The tags in an element: text and severity. */
export const tags = (el: El | undefined): [string, unknown][] =>
  el ? all(el, (e) => e.props.tag === true).map((t) => [text(t), t.props.severity]) : [];
