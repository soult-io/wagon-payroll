/**
 * PAY-303, part B — helpers of the independent test author. A W-2 that was
 * posted online and differs from the filed one in boxes 1 to 6, a state line or
 * the EIN is corrected online, once, when today's figures are the filed ones:
 * marked CORRECTED, with a notice (2026 General Instructions for Forms W-2 and
 * W-3, p. 28, https://www.irs.gov/pub/irs-pdf/iw2w3.pdf; 26 CFR
 * 31.6051-1(j)(5)(iii), https://www.law.cornell.edu/cfr/text/26/31.6051-1).
 * Test-only; the implementer may not edit this file. Synthetic data only.
 *
 * Amounts, by hand (6.2% and 1.45%, per run, half up):
 *   SMALL         box 1 4,123.47  box 2   611.29  box 4 255.66  box 6 59.79
 *   SMALL + JUNE  box 1 5,123.47  box 2 1,222.58  box 4 317.66  box 6 74.29
 * D = the W-2 posted last, F = the filed one, T = the one of now. The days: D
 * posted on January 8, 2027, the change on the 10th, filed on the 12th, and the
 * first daily run after it on the 13th unless a test says otherwise.
 */

import { expect } from "vitest";
import { registerAppTz } from "../src/payroll/run-dates.js";
import { type Env222, run, TX } from "./pay-222-harness.js";
import { mails } from "./pay-222-p2-pr2-harness.js";
import { recompute } from "./pay-236-harness.js";
import { givePaper } from "./pay-299-harness.js";
import { setClock } from "./pay-299b-harness.js";
import { givesHerNothing, onRecord, record } from "./pay-303-a-harness.js";
import {
  addRuns,
  dailyRun,
  download,
  fileIt,
  give,
  goTo,
  JUNE,
  type Person,
  withdraw,
} from "./pay-316-harness.js";
import {
  ann,
  boot317,
  copiesOf,
  copyDLook,
  type Env317,
  look,
  type Look,
  packetLook,
  versionCopyD,
} from "./pay-317-harness.js";
import { rowOf } from "./pay-317-i-harness.js";
import type { FxRun } from "./w2-state-oracle.js";

export const SMALL = run("2026-03", TX, 0, { grossCents: 412_347 });
export const BOTH = [SMALL, JUNE];

// ------------------------------------------------------------------ boot, time

/** boot317; the time at which the figures as filed are recorded follows the faked clock too. */
export async function boot303b(logs: string[] = []): Promise<Env317> {
  const env = await boot317(logs);
  await env.t.pglite.exec(`CREATE TRIGGER pay303_at BEFORE INSERT ON w2_filed_figures
    FOR EACH ROW EXECUTE FUNCTION pay317_at()`);
  return env;
}
export const at = (env: Env317, instant: string) => setClock(env as never, instant);
/** The company is in `timeZone` while `fn` runs. */
export async function companyIn(
  env: Env317,
  timeZone: string,
  fn: () => Promise<void>,
): Promise<void> {
  const was = env.t.config.appTz;
  const set = (tz: string) => {
    env.t.config.appTz = tz;
    env.deps.config.appTz = tz;
    registerAppTz(tz);
  };
  set(timeZone);
  try {
    await fn();
  } finally {
    set(was);
  }
}

// ------------------------------------------------------------------ her last notice

/** What became of the last email about a W-2 of hers. */
export async function notice(
  env: Env317,
  p: Person,
  status: "sent" | "failed" | "suppressed" | "pending",
  tried: string | null = null,
): Promise<void> {
  const { rows } = await env.t.pglite.query(
    `UPDATE email_outbox SET status = $2, last_attempt_at = coalesce($3::timestamptz, created_at)
      WHERE id = (SELECT max(id) FROM email_outbox
                   WHERE user_id = $1 AND event_type IN ('w2_available', 'w2_changed'))
      RETURNING id`,
    [p.userId, status, tried],
  );
  expect(rows, "a notice was written").toHaveLength(1);
}

// ------------------------------------------------------------------ situations

/** The W-2 of `runs` is posted on `day`, and its notice arrived. */
export async function posted(
  env: Env317,
  runs: readonly FxRun[] = [SMALL],
  { name = "Ann Online", day = 8 }: { name?: string; day?: number } = {},
): Promise<Person> {
  const p = await ann(env, runs, name);
  // Every login moves the faked clock on; the consent stays before the posting.
  await env.t.pglite.query(
    "UPDATE w2_delivery_consents SET consented_at = '2027-01-06T12:00:00Z' WHERE employee_id = $1",
    [p.employeeId],
  );
  await give(env, p, "portal_notice", day);
  await notice(env, p, "sent");
  return p;
}
export type Change = (p: Person) => Promise<unknown>;
/** D with 4,123.47, F with 5,123.47 (or after `change`); it is the 13th, before any daily run. */
export async function gap(
  env: Env317,
  { change = (p) => addRuns(env, p, [JUNE]), runs }: { change?: Change; runs?: FxRun[] } = {},
): Promise<{ p: Person; id: number }> {
  const p = await posted(env, runs);
  await goTo(env, 10);
  await change(p);
  const id = await fileIt(env);
  await goTo(env, 13);
  return { p, id };
}
export async function recomputed(env: Env317, id: number, p: Person, box1: (number | null)[]) {
  await recompute(env as never, id);
  expect(await onRecord(env, id, p)).toEqual(box1);
}
export async function paperOn(env: Env317, p: Person, day: number | string): Promise<void> {
  if (typeof day === "number") await goTo(env, day);
  else await at(env, day);
  await givePaper(env as Env222, p.employeeId);
}
let addresses = 0;
/** The owner types another address for her sign-in, at `instant`; it ends her sessions. */
export async function newAddress(env: Env317, p: Person, instant: string): Promise<string> {
  await at(env, instant);
  await env.t.pglite.query(`UPDATE session SET "createdAt" = $1`, [instant]);
  addresses += 1;
  const email = `pay303-new-${addresses}@example.com`;
  const res = await env.t.app.inject({
    method: "PUT",
    url: `/api/admin/employees/${p.employeeId}/sign-in-email`,
    headers: env.admin,
    payload: { email },
  });
  expect([res.statusCode, res.json()]).toEqual([200, expect.objectContaining({ changed: true })]);
  return email;
}
export const noon = (day: number) => `2027-01-${String(day).padStart(2, "0")}T11:00:00Z`;
export { withdraw };

// ------------------------------------------------------------------ what the list says

export type Says = "to_post" | "on_paper" | "support" | null;
/** `filedCorrection` of her row; null without the field. */
export async function says(env: Env317, p: Person): Promise<unknown> {
  const row = await rowOf(env, p);
  return "filedCorrection" in row ? row.filedCorrection : null;
}

// ------------------------------------------------------------------ posted once, or not at all

/** Her emails about a corrected W-2: [subject, does it promise a paper copy]. */
export async function changedMails(env: Env317, p: Person): Promise<[string, boolean][]> {
  return (await mails(env, p.userId, "w2_changed")).map((m) => [
    m.subject,
    m.bodyHtml.includes("will also give you a paper copy"),
  ]);
}
const CORRECTED_MAIL =
  "IMPORTANT TAX RETURN DOCUMENT AVAILABLE: Your corrected 2026 W-2 from Example Corp";

interface Once {
  /** What F shows; 5,123.47 without one. */
  shows?: Look;
  /** The day of the first daily run. */
  day?: number;
  paperToo?: boolean;
  /** Her session still works. */
  canSignIn?: boolean;
}
/**
 * The daily run of `day` posts F, marked CORRECTED and with one notice; two
 * more runs send nothing. The list said so before, and says nothing afterwards.
 */
export async function postsOnce(env: Env317, p: Person, o: Once = {}): Promise<void> {
  const { shows = { runs: BOTH }, day = 13, paperToo = false, canSignIn = true } = o;
  expect(await says(env, p), "the list, before").toBe("to_post");
  const was = await record(env, p);
  const mailed = await changedMails(env, p);
  await dailyRun(env, day);
  const now = await record(env, p);
  expect([now.copies, now.mails]).toEqual([
    [...was.copies, "portal_notice"],
    [...was.mails, "w2_changed"],
  ]);
  expect(await changedMails(env, p)).toEqual([...mailed, [CORRECTED_MAIL, paperToo]]);
  const rows = await copiesOf(env, p);
  expect(rows.at(-1)).toMatchObject({ method: "portal_notice", corrected: true });
  const versions = new Set(rows.map((r) => r.boxes_hash)).size;
  expect(await look(await versionCopyD(env, p, versions))).toEqual(copyDLook(p, shows));
  if (canSignIn) {
    expect(await look(await download(env, p))).toEqual(
      packetLook(p, { ...shows, corrected: true }),
    );
  }
  expect(await says(env, p), "the list, afterwards").toBeNull();
  await postsNothing(env, p, null, [day + 1, day + 2]);
}
/** No copy, frozen figures, email or event in two daily runs; the list says `state` before and after. */
export async function postsNothing(
  env: Env317,
  p: Person,
  state: Says,
  days: readonly [number, number] = [13, 14],
): Promise<void> {
  expect(await says(env, p), "the list").toBe(state);
  for (const day of days) await givesHerNothing(env, p, () => dailyRun(env, day));
  expect(await says(env, p), "the list, after two runs").toBe(state);
}

/** Every row of these tables, as text, without the time of the last change. */
export async function textOf(
  env: Env317,
  tables: readonly string[],
): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {};
  for (const t of tables) {
    const { rows } = await env.t.pglite.query<{ j: string }>(
      `SELECT (to_jsonb(x) - 'updated_at')::text AS j FROM (SELECT * FROM ${t}) x ORDER BY 1`,
    );
    out[t] = rows.map((r) => r.j);
  }
  return out;
}
