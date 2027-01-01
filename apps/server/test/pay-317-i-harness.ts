/**
 * PAY-317 M1, contract section 10 (ruling F6: once a year is filed, no new
 * copy whose figures differ from the filing is printed or marked as given,
 * also for somebody who has a W-2) — helpers of the independent test author.
 * Amounts, days and sources: pay-317-harness.ts. Test-only; the implementer
 * may not edit this file. Synthetic data only.
 */

import { expect } from "vitest";
import {
  expFrozen,
  expHash,
  insertFrozen,
  insertRawFurnishing,
  type Ids,
} from "./pay-223-harness.js";
import {
  addRuns,
  dailyRun,
  fileIt,
  type Give,
  give,
  goTo,
  JUNE,
  MARCH,
  mark,
  type Person,
  print,
  theList,
} from "./pay-316-harness.js";
import {
  ann,
  type Env317,
  errorOf,
  leaves,
  look,
  type Look,
  nothing,
  packetLook,
} from "./pay-317-harness.js";
import type { FxRun } from "./w2-state-oracle.js";

// ------------------------------------------------------------------ who has a W-2, and how

/** The last posting's notice of `p` came back; its email is marked failed. */
export async function bounce(env: Env317, p: Person): Promise<void> {
  const { rows } = await env.t.pglite.query(
    `UPDATE email_outbox SET status = 'failed', last_attempt_at = created_at
      WHERE id = (SELECT max(id) FROM email_outbox
                   WHERE user_id = $1 AND event_type IN ('w2_available', 'w2_changed'))
      RETURNING id`,
    [p.userId],
  );
  expect(rows, "a notice went out").toHaveLength(1);
}
export type How = "on paper" | "online" | "online, the notice bounced, and she left";
/** The last way is on both lists of the owner's page that say what can be printed (test 82). */
export const HOWS: How[] = ["on paper", "online", "online, the notice bounced, and she left"];
export const METHOD: Record<How, Give> = {
  "on paper": "paper_handed",
  online: "portal_notice",
  "online, the notice bounced, and she left": "portal_notice",
};
/** Ann got the W-2 of `runs` on `day`. */
export async function has(
  env: Env317,
  how: How,
  runs: readonly FxRun[] = [MARCH],
  day = 8,
): Promise<Person> {
  const p = await ann(env, runs);
  await receives(env, p, how, day);
  return p;
}
export async function receives(env: Env317, p: Person, how: How, day = 8): Promise<void> {
  await give(env, p, METHOD[how], day);
  if (how !== "on paper" && how !== "online") {
    await bounce(env, p);
    await leaves(env, p, `2027-01-${String(day).padStart(2, "0")}`);
  }
}
/** Filed on the 12th, `later` added on the 14th; the 15th. The emails stay. */
export async function thenFiled(
  env: Env317,
  p: Person,
  later: readonly FxRun[] = [JUNE],
  filing: (env: Env317) => Promise<number> = fileIt,
): Promise<number> {
  const id = await filing(env);
  await goTo(env, 14);
  await addRuns(env, p, later);
  await goTo(env, 15);
  return id;
}
/** A copy put on record directly: its figures and its row. */
export async function insertGiven(
  env: Env317,
  p: Person,
  o: { runs: readonly FxRun[]; method: Give; on: string; corrected?: boolean; ids?: Ids },
): Promise<void> {
  const key = {
    employeeId: p.employeeId,
    taxYear: 2026,
    hash: expHash(p.employeeId, o.runs, 2026, o.ids),
  };
  const figures = expFrozen(o.runs, 2026, o.ids);
  await insertFrozen(env as never, { ...key, version: 2, figures, box15: null });
  await insertRawFurnishing(env as never, {
    ...key,
    method: o.method,
    corrected: o.corrected ?? false,
    at: `${o.on}T11:00:00Z`,
  });
}
/** The daily run of `day` posts her W-2, also when she has other copies. */
export async function posts(env: Env317, day: number): Promise<void> {
  await dailyRun(env, day);
}

// ------------------------------------------------------------------ the lists

export interface GivenDiffers {
  employeeId: number;
  has: "filed" | "different_before" | "unknown" | null;
  bounced: boolean;
  canReprint: boolean;
  /** Given a W-2, and left out of the latest record of the filing; no key for anybody else. */
  recordChanged?: true;
  /** A W-2 from after the filing reached them, and it is another one than the filed. */
  changedAfter?: true;
  /** Only with recordChanged and without a W-2 now: no row has the name. */
  legalName?: string;
}
interface Lists {
  w2s: (Record<string, unknown> & { employeeId: number })[];
  givenDiffers: GivenDiffers[];
  undeliveredNotices: { employeeId: number; canPrint?: boolean }[];
  formerEmployeeAccess: { employeeId: number; canMarkPaper?: boolean }[];
}
export const lists = async (env: Env317, year = 2026): Promise<Lists> => {
  const body = (await theList(env, year)) as unknown as Lists;
  expect(Array.isArray(body.givenDiffers), "the list has givenDiffers").toBe(true);
  return body;
};
/** Her entry of `givenDiffers`; undefined without one. */
export const differing = async (env: Env317, p: Person): Promise<GivenDiffers | undefined> =>
  (await lists(env)).givenDiffers.find((e) => e.employeeId === p.employeeId);
export const entry = (
  p: Person,
  hasNow: GivenDiffers["has"],
  o: Partial<GivenDiffers> = {},
): GivenDiffers => ({
  employeeId: p.employeeId,
  has: hasNow,
  bounced: false,
  canReprint: false,
  ...o,
});
export const rowOf = async (env: Env317, p: Person): Promise<Record<string, unknown>> => {
  const row = (await theList(env)).w2s.find((r) => r.employeeId === p.employeeId);
  if (row === undefined) throw new Error("she has no row");
  return row;
};
/** What the two lists say about her: "ok" or "refused"; absent when she isn't on one. */
export async function listsSay(
  env: Env317,
  p: Person,
): Promise<{ canPrint?: boolean | undefined; canMarkPaper?: boolean | undefined }> {
  const body = (await theList(env)) as unknown as Lists;
  const notice = body.undeliveredNotices.find((e) => e.employeeId === p.employeeId);
  const former = body.formerEmployeeAccess.find((e) => e.employeeId === p.employeeId);
  return {
    ...(notice ? { canPrint: notice.canPrint } : {}),
    ...(former ? { canMarkPaper: former.canMarkPaper } : {}),
  };
}

// ------------------------------------------------------------------ the ordinary routes

/** Test 82: where she is on a list, it says what the routes will do. */
async function listsAgree(env: Env317, p: Person, ok: boolean): Promise<void> {
  const says = await listsSay(env, p);
  for (const [name, value] of Object.entries(says)) expect(value, `82. ${name}`).toBe(ok);
}
/** Packet and mark refuse with this code, and nothing is written. */
export async function bothRefuse(env: Env317, p: Person, error = "w2_not_as_filed"): Promise<void> {
  await listsAgree(env, p, false);
  for (const [name, act] of [
    ["print", print],
    ["mark", mark],
  ] as const) {
    expect(errorOf(await nothing(env, () => act(env, p))), name).toEqual([409, error]);
  }
}
/** The packet shows `l`, and the mark is recorded. */
export async function bothWork(env: Env317, p: Person, l: Look): Promise<void> {
  await listsAgree(env, p, true);
  expect(await look(await print(env, p))).toEqual(packetLook(p, l));
  const res = await mark(env, p);
  expect([res.statusCode, res.json()]).toEqual([
    200,
    { furnished: "paper", corrected: l.corrected ?? false },
  ]);
}
