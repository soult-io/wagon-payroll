/**
 * PAY-303, part B, next to the owner's own copies (PAY-317) — what the owner's
 * list says about the W-2 online. `employerCorrectionToPost`: the next daily run
 * posts the corrected W-2 for the business name or address. `filedCorrection` =
 * "support": the W-2 online can't be read, or was posted after the filing day, so
 * nothing is posted. The list and the daily run agree in every case. Independent
 * test author; rule, amounts and days in pay-303-b-harness.ts. The implementer
 * may not edit this file. Synthetic data only.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { caRun, typeNumber } from "./pay-222-p2-pr2-harness.js";
import type { Frozen } from "./pay-223-harness.js";
import { filedRows } from "./pay-236-harness.js";
import { EIN_B } from "./pay-299-harness.js";
import { file, typo } from "./pay-299b-harness.js";
import { record } from "./pay-303-a-harness.js";
import {
  at,
  boot303b,
  type Change,
  changedMails,
  gap,
  newAddress,
  noon,
  notice,
  posted,
  postsNothing,
  SMALL,
  withdraw,
} from "./pay-303-b-harness.js";
import { hashWith, save } from "./pay-304e-harness.js";
import {
  addRuns,
  dailyRun,
  fileIt,
  give,
  goTo,
  JUNE,
  type Person,
  voidPay,
} from "./pay-316-harness.js";
import {
  ann,
  AUGUST,
  copiesOf,
  type Env317,
  leaves,
  pastGuard,
  reset317,
} from "./pay-317-harness.js";
import { rowOf } from "./pay-317-i-harness.js";
import { kept, may, own, refusesOwn, recordOwn, tookBack } from "./pay-317-o-harness.js";

let env: Env317;
beforeAll(async () => {
  env = await boot303b();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset317(env));

/** The owner's own copies, handed over on the 14th while August makes her W-2 differ; what the list asks is confirmed. */
async function ownCopies(p: Person, isBack = true): Promise<number> {
  await goTo(env, 14);
  await addRuns(env, p, [AUGUST]);
  const id = await own(env, p, "2027-01-14", (await may(env, p))?.ask);
  if (isBack) await voidPay(env, p, AUGUST);
  return id;
}

/** What the list says about a correction, of any kind. */
async function flags(p: Person): Promise<Record<string, unknown>> {
  const row = await rowOf(env, p);
  const names = [
    "employerCorrectionToPost",
    "employerCorrectionOwed",
    "employerCorrectionBlocked",
    "filedCorrection",
  ];
  return {
    correctionToFurnish: row.correctionToFurnish,
    ...Object.fromEntries(names.filter((n) => n in row).map((n) => [n, row[n]])),
  };
}
const SILENT = { correctionToFurnish: false };
const TO_POST = { ...SILENT, employerCorrectionToPost: true };
const postings = async (p: Person): Promise<number> =>
  (await record(env, p)).copies.filter((m) => m === "portal_notice").length;

/** The list says `said`; the daily run posts exactly when it has the field; then the list is silent. */
async function agree(p: Person, said: Record<string, unknown>): Promise<void> {
  const isToPost = said.employerCorrectionToPost === true;
  expect(await flags(p), "the list, before").toEqual(said);
  const [was, mailed] = [await postings(p), (await changedMails(env, p)).length];
  for (const day of [15, 16]) {
    await dailyRun(env, day);
    const now = [(await postings(p)) - was, (await changedMails(env, p)).length - mailed];
    expect([day, ...now]).toEqual([day, ...(isToPost ? [1, 1] : [0, 0])]);
    expect([day, await flags(p)], "the list, after").toEqual([day, SILENT]);
  }
}

const nameWrong: Change = () => save(env, "N", { name: "wrong" });
const withJune =
  (change: Change): Change =>
  async (p) => {
    await change(p);
    await addRuns(env, p, [JUNE]);
  };

describe("PAY-303 B. own copies, and the business name or address was called wrong: we will post it", () => {
  const CASES: [string, Change, (p: Person) => Promise<unknown>][] = [
    ["the name", nameWrong, async () => undefined],
    ["the address", () => save(env, "B", { address: "wrong" }), async () => undefined],
    ["the name, and an amount", withJune(nameWrong), async () => undefined],
    ["the name, and she left without withdrawing", nameWrong, (p) => leaves(env, p, "2027-01-12")],
    [
      "the name; the email failed, and she has another address since",
      nameWrong,
      async (p) => {
        await notice(env, p, "failed", noon(9));
        await newAddress(env, p, noon(13));
      },
    ],
  ];
  it.each(CASES)("%s", async (_n, change, then) => {
    const { p } = await gap(env, { change });
    await then(p);
    await ownCopies(p);
    await agree(p, TO_POST);
  });
});

describe("PAY-303 B. own copies, and the business name was called wrong: nothing to post", () => {
  it("the W-2 was only downloaded", async () => {
    const p = await ann(env, [SMALL]);
    await give(env, p, "employee_download", 8);
    await goTo(env, 10);
    await nameWrong(p);
    await fileIt(env);
    await ownCopies(p);
    await agree(p, SILENT);
  });

  const CASES: [string, (p: Person) => Promise<unknown>][] = [
    ["consent withdrawn", (p) => withdraw(env, p)],
    ["the email failed", (p) => notice(env, p, "failed", noon(9))],
    ["the email was suppressed", (p) => notice(env, p, "suppressed", noon(9))],
  ];
  it.each(CASES)("guard: %s: the own copies settle it", async (_n, then) => {
    const { p } = await gap(env, { change: nameWrong });
    await then(p);
    await ownCopies(p);
    await agree(p, SILENT);
  });

  it("her W-2 here differs from the filing: silent, until it is the filed one again", async () => {
    const { p } = await gap(env, { change: nameWrong });
    await ownCopies(p, false);
    await agree(p, SILENT);
    await goTo(env, 17);
    await voidPay(env, p, AUGUST);
    expect(await flags(p)).toEqual(TO_POST);
    await dailyRun(env, 18);
    expect([await postings(p), await flags(p)]).toEqual([2, SILENT]);
  });

  it("guard: a state number that the filing lacks", async () => {
    await typeNumber(env);
    const { p, id } = await gap(env, { runs: [caRun()], change: nameWrong });
    const filed = (await filedRows(env as never, id)).find((r) => r.employee_id === p.employeeId);
    const figures = {
      ...(filed?.figures as Frozen),
      stateLines: (filed?.figures.stateLines ?? []).map((l) => ({
        ...l,
        stateIdSource: null,
        stateIdDigest: null,
      })),
    };
    expect(figures.stateLines).toHaveLength(1);
    await pastGuard(
      env,
      "w2_filed_figures",
      `UPDATE w2_filed_figures SET figures = '${JSON.stringify(figures)}'::jsonb,
              boxes_hash = '${hashWith(p.employeeId, 2026, figures)}', box15_ciphertexts = NULL
        WHERE filing_id = ${id} AND employee_id = ${p.employeeId}`,
    );
    await ownCopies(p);
    await agree(p, SILENT);
  });
});

describe("PAY-303 B. employerCorrectionToPost is for own copies and the name or address alone", () => {
  const FIELD = "employerCorrectionToPost";

  it("guard: without an own copy: the present flags", async () => {
    const { p } = await gap(env, { change: nameWrong });
    expect(await flags(p)).toEqual({ correctionToFurnish: true, employerCorrectionOwed: true });
  });

  it("the own copies are taken back: the present flags again", async () => {
    const { p } = await gap(env, { change: nameWrong });
    const id = await ownCopies(p);
    expect(await flags(p)).toEqual(TO_POST);
    await tookBack(env, p, id);
    expect(await flags(p)).toEqual({ correctionToFurnish: true, employerCorrectionOwed: true });
  });

  it("guard: an amount alone: filedCorrection says it", async () => {
    const { p } = await gap(env);
    await ownCopies(p);
    expect(await flags(p)).toEqual({ ...SILENT, filedCorrection: "to_post" });
  });

  it("guard: the year isn't filed: no own copies can be recorded, and no field", async () => {
    const p = await posted(env);
    await goTo(env, 10);
    await nameWrong(p);
    await refusesOwn(
      env,
      () => recordOwn(env, p, { handedOn: "2027-01-10" }),
      409,
      "w2_year_not_filed",
    );
    expect(await rowOf(env, p)).not.toHaveProperty(FIELD);
  });
});

describe("PAY-303 B. own copies, and only support can correct the W-2 online", () => {
  /** 4,123.47 posted on the 10th; `change`; recorded on the 12th as filed on the 9th. */
  async function postedLater(change: Change): Promise<Person> {
    const p = await posted(env, [SMALL], { day: 10 });
    await change(p);
    await at(env, "2027-01-12T15:00:00Z");
    await file(env, "2027-01-09");
    return p;
  }
  const june: Change = (p) => addRuns(env, p, [JUNE]);
  const support = { ...SILENT, filedCorrection: "support" };

  it("it can't be read", async () => {
    const { p } = await gap(env);
    await ownCopies(p);
    await pastGuard(
      env,
      "w2_furnished_figures",
      `UPDATE w2_furnished_figures SET figures = jsonb_set(figures, '{box1Cents}', '1')
        WHERE employee_id = ${p.employeeId}`,
    );
    expect(await kept(env, p)).not.toHaveProperty("support");
    expect(await flags(p)).toEqual(support);
    await postsNothing(env, p, "support", [15, 16]);
  });

  it("posted after the filing day, and its email failed", async () => {
    const p = await postedLater(june);
    await notice(env, p, "failed");
    await ownCopies(p);
    const entry = await kept(env, p);
    expect(entry).toMatchObject({ now: "matches" });
    expect(entry).not.toHaveProperty("support");
    expect(await flags(p)).toEqual(support);
    await postsNothing(env, p, "support", [15, 16]);
  });

  /** The W-2 online is the filed one: the same figures, state lines and EIN. */
  async function isOnlineAsFiled(p: Person): Promise<boolean> {
    const filed = (await filedRows(env as never)).find((r) => r.employee_id === p.employeeId);
    const online = (await copiesOf(env, p)).at(-1);
    expect(online?.method).toBe("portal_notice");
    expect(online?.hash_version).toBe(filed?.hash_version);
    return online?.boxes_hash === filed?.boxes_hash;
  }
  it.each([
    ["before the posting: the W-2 online stands, with the new EIN", 11, false],
    ["after the posting: the W-2 online is the filed one", 10, true],
  ] as const)(
    "guard: the EIN alone, corrected after the filing day and %s: nothing",
    async (_n, postedOn, isSame) => {
      const p = await ann(env, [SMALL]);
      if (isSame) await give(env, p, "portal_notice", postedOn);
      await goTo(env, 10);
      await typo(env, EIN_B);
      if (!isSame) await give(env, p, "portal_notice", postedOn);
      await at(env, "2027-01-12T15:00:00Z");
      await file(env, "2027-01-09");
      await notice(env, p, "failed");
      expect(await isOnlineAsFiled(p)).toBe(isSame);
      await ownCopies(p);
      expect(await kept(env, p)).not.toHaveProperty("support");
      await agree(p, SILENT);
    },
  );
});
