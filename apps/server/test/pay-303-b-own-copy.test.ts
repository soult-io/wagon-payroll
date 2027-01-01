/**
 * PAY-303, part B, next to the owner's own copies (PAY-317) — the W-2 posted
 * online differs from the filed one, and the owner recorded that they gave the
 * employee their own copies: that is the paper, so the corrected W-2 still goes
 * online, once, and its email promises no other paper copy. Where online can't
 * reach them (consent withdrawn, the email failed), the own copy settles it, and
 * also where the W-2 from before the filing was downloaded and never posted.
 * Independent test author; helpers in pay-303-b-harness.ts and
 * pay-317-o-harness.ts. The implementer may not edit this file. Synthetic data
 * only. "guard:" = holds without the posting too.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { caRun, typeNumber } from "./pay-222-p2-pr2-harness.js";
import type { Frozen } from "./pay-223-harness.js";
import { filedRows } from "./pay-236-harness.js";
import { EIN_B } from "./pay-299-harness.js";
import { typo } from "./pay-299b-harness.js";
import { agrees, record } from "./pay-303-a-harness.js";
import { NEEDED, NOTE, T192, T194 } from "./pay-303-b-copy.js";
import {
  boot303b,
  changedMails,
  gap,
  newAddress,
  noon,
  notice,
  postsNothing,
  postsOnce,
  says,
  SMALL,
  withdraw,
} from "./pay-303-b-harness.js";
import { BOX, hashWith, save } from "./pay-304e-harness.js";
import {
  addRuns,
  dailyRun,
  download,
  fileIt,
  give,
  goTo,
  JUNE,
  type Person,
  voidPay,
} from "./pay-316-harness.js";
import { cells, row, tags, today } from "./pay-316-pr2-fixtures.js";
import { all, byTag, openPages, type Pages } from "./pay-316-pr2-page.js";
import {
  ann,
  AUGUST,
  copyDLook,
  type Env317,
  leaves,
  look,
  pastGuard,
  reset317,
  versionCopyD,
} from "./pay-317-harness.js";
import { rowOf } from "./pay-317-i-harness.js";
import { kept, MARKED, own, PLAIN, tookBack } from "./pay-317-o-harness.js";
import { buttons, docs, listWith, seen, show, times, world } from "./pay-317-page-driver.js";

let env: Env317;
beforeAll(async () => {
  env = await boot303b();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset317(env));

const iso = (day: number) => `2027-01-${String(day).padStart(2, "0")}`;
/**
 * The owner's own copies, recorded on `day` and handed over on `given`. They can
 * be recorded while her W-2 differs from the filing: August is added and, once
 * they are on record, voided again.
 */
async function ownOn(p: Person, day: number, given = day, ask = MARKED): Promise<number> {
  await goTo(env, day);
  await addRuns(env, p, [AUGUST]);
  const id = await own(env, p, iso(given), ask);
  await voidPay(env, p, AUGUST);
  return id;
}
const NO_SESSION = { canSignIn: false };

describe("PAY-303 B. with an own copy on record: posted once, and no other paper is promised", () => {
  it("an amount", async () => {
    const { p } = await gap(env);
    await ownOn(p, 14);
    await postsOnce(env, p, { ...NO_SESSION, day: 15 });
  });

  it("the EIN alone", async () => {
    const { p } = await gap(env, { change: () => typo(env, EIN_B) });
    await ownOn(p, 14);
    await postsOnce(env, p, { ...NO_SESSION, day: 15, shows: { runs: [SMALL], ein: EIN_B } });
  });

  it("a state number alone", async () => {
    await typeNumber(env);
    const { p } = await gap(env, {
      runs: [caRun()],
      change: () => typeNumber(env, "77665545"),
    });
    await ownOn(p, 14);
    const shows = { runs: [caRun()], numbers: { CA: "77665545" } };
    await postsOnce(env, p, { ...NO_SESSION, day: 15, shows });
  });

  it("she left: the own copy is the paper", async () => {
    const { p } = await gap(env);
    await leaves(env, p, "2027-01-12");
    await ownOn(p, 14);
    await postsOnce(env, p, { ...NO_SESSION, day: 15 });
    expect(await rowOf(env, p)).toMatchObject({ correctionToFurnish: false });
  });
});

describe("PAY-303 B. the own copy settles it where online can't", () => {
  it.each(["failed", "suppressed"] as const)("the email %s: nothing, and no tag", async (how) => {
    const { p } = await gap(env);
    await notice(env, p, how, noon(9));
    expect(await says(env, p)).toBe("on_paper");
    // A W-2 whose email failed never reached her, so no CORRECTED is asked for.
    await ownOn(p, 14, 14, how === "failed" ? PLAIN : MARKED);
    await postsNothing(env, p, null, [15, 16]);
  });

  it("consent withdrawn: nothing, and no tag", async () => {
    const { p } = await gap(env);
    await withdraw(env, p);
    expect(await says(env, p)).toBe("on_paper");
    await ownOn(p, 14);
    await postsNothing(env, p, null, [15, 16]);
  });

  it("guard: agreed again after it: nothing", async () => {
    const { p } = await gap(env);
    await withdraw(env, p);
    await ownOn(p, 14);
    await goTo(env, 15);
    await agrees(env, p);
    const { copies } = await record(env, p);
    expect(copies).toEqual(["portal_notice"]);
    await postsNothing(env, p, null, [16, 17]);
  });
});

describe("PAY-303 B. the email failed, and she has another address since", () => {
  async function failed(): Promise<Person> {
    const { p } = await gap(env);
    await notice(env, p, "failed", noon(9));
    return p;
  }

  it("the own copy came on a later day: one posting", async () => {
    const p = await failed();
    await newAddress(env, p, noon(13));
    await ownOn(p, 14, 14, PLAIN);
    await postsOnce(env, p, { ...NO_SESSION, day: 15 });
  });

  it.each([
    ["the day before", 13, 14],
    ["the same day", 13, 13],
  ])("the own copy came on %s: nothing", async (_n, given, changed) => {
    const p = await failed();
    expect(await says(env, p)).toBe("on_paper");
    await ownOn(p, given, given, PLAIN);
    await newAddress(env, p, `${iso(changed)}T15:00:00Z`);
    await postsNothing(env, p, null, [15, 16]);
  });

  it("recorded later than it was handed over: the day it was handed over counts", async () => {
    const p = await failed();
    expect(await says(env, p)).toBe("on_paper");
    await newAddress(env, p, noon(13));
    await ownOn(p, 15, 13, PLAIN);
    await postsNothing(env, p, null, [16, 17]);
  });
});

describe("PAY-303 B. the own copy is taken back", () => {
  it("before the posting: once, with the present rule", async () => {
    const { p } = await gap(env);
    const id = await ownOn(p, 14);
    await tookBack(env, p, id);
    await postsOnce(env, p, { ...NO_SESSION, day: 15 });
  });

  it("after the posting: nothing more", async () => {
    const { p } = await gap(env);
    const id = await ownOn(p, 14);
    await postsOnce(env, p, { ...NO_SESSION, day: 15 });
    await goTo(env, 18);
    await tookBack(env, p, id);
    await postsNothing(env, p, null, [19, 20]);
  });
});

describe("PAY-303 B. the business name was called wrong, with an own copy", () => {
  it("the name alone: posted once", async () => {
    const { p } = await gap(env, { change: () => save(env, "N", { name: "wrong" }) });
    await ownOn(p, 14);
    for (const day of [15, 16, 17]) await dailyRun(env, day);
    expect((await record(env, p)).copies).toEqual(["portal_notice", "portal_notice"]);
    expect((await changedMails(env, p)).map(([, paper]) => paper)).toEqual([false]);
    expect(await look(await versionCopyD(env, p, 2))).toEqual(
      copyDLook(p, { runs: [SMALL], box: BOX.N }),
    );
  });

  it("guard: the name, an amount, and a state number that the filing lacks: nothing", async () => {
    await typeNumber(env);
    const { p, id } = await gap(env, {
      runs: [caRun()],
      change: async (q) => {
        await save(env, "N", { name: "wrong" });
        await addRuns(env, q, [JUNE]);
      },
    });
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
    await ownOn(p, 14);
    await postsNothing(env, p, null, [15, 16]);
  });
});

describe("PAY-303 B. the W-2 from before the filing was only downloaded: the own copy settles it", () => {
  const amount = (p: Person) => addRuns(env, p, [JUNE]);
  const name = () => save(env, "N", { name: "wrong" });
  it.each([
    ["another amount", amount],
    ["the business name alone called wrong", name],
    [
      "another amount, and the business name called wrong",
      async (p) => {
        await amount(p);
        await name();
      },
    ],
  ] as [string, (p: Person) => Promise<unknown>][])("%s: nothing", async (_n, change) => {
    const p = await ann(env, [SMALL]);
    await give(env, p, "employee_download", 8);
    await goTo(env, 10);
    await change(p);
    await fileIt(env);
    // The filed W-2 is another one than hers.
    expect(await rowOf(env, p)).toMatchObject({ corrected: true });
    await ownOn(p, 14);
    // Her consent is in force, she can sign in, and her W-2 here is the filed one.
    expect(await rowOf(env, p)).toMatchObject({ consented: true });
    expect((await download(env, p)).statusCode).toBe(200);
    expect(await kept(env, p)).toMatchObject({ now: "matches" });
    expect(await record(env, p)).toMatchObject({ copies: ["employee_download"], mails: [] });
    await postsNothing(env, p, null, [15, 16]);
  });
});

describe("PAY-303 B. the page, with an own copy on record", () => {
  let pages: Pages;
  beforeAll(async () => {
    pages = await openPages();
  });
  afterAll(async () => pages.close());
  afterEach(() => {
    vi.useRealTimers();
  });

  it("we will post it: the text in the row, no tag and no button; the note counts her", async () => {
    today("2027-01-15");
    const name = "Ann Online";
    const her = row(name, {
      consented: true,
      corrected: true,
      furnished: "online",
      furnishedOn: "2027-01-08",
      filedCorrection: "to_post",
    });
    const given = {
      id: 1,
      employeeId: her.employeeId,
      legalName: name,
      on: "2027-01-14",
      corrected: true,
      now: "matches",
      recordChanged: false,
      canRecordAgain: true,
    };
    const p = await show(pages, world(listWith([her], { ownCopy: [], ownCopyGiven: [given] })));
    const T190 = `${name} also got a different W-2 online, so the corrected one has to go online too. We'll post it and email them, usually by the next morning. You don't need to do anything for that.`;
    expect(times(docs(p, name), T190)).toBe(1);
    const said = all(docs(p, name), (e) => e.props.role === "note").map(seen);
    expect(said.some((t) => t.includes(T190))).toBe(true);
    const labels = tags(cells(p, name).Delivery).map(([label]) => label);
    expect(labels).not.toContain(T194);
    expect(labels).not.toContain(NEEDED);
    expect(buttons(docs(p, name), "Mark given on paper")).toEqual([]);
    const [note] = all(p.root, (e) => e.props.role === "note" && seen(e).includes(T192));
    expect(note && byTag(note, "p").map(seen)).toEqual(NOTE);
  });
});
