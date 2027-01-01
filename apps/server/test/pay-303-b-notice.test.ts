/**
 * PAY-303, part B — when the W-2 online was posted, what became of its notice,
 * and who can still get a corrected one online: consent withdrawn or given
 * again, a failed email and a new address, paper in between, somebody who left.
 * An electronic W-2 is furnished with its notice; where that can't reach them,
 * paper settles it (26 CFR 31.6051-1(j)(5)(iii)). Independent test author; rule,
 * amounts and days in pay-303-b-harness.ts. The implementer may not edit this
 * file. Synthetic data only. "guard:" = holds without the posting too.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { notifiedYear } from "./pay-295-harness.js";
import { givePaper } from "./pay-299-harness.js";
import { file } from "./pay-299b-harness.js";
import { agrees, givesHerNothing, record } from "./pay-303-a-harness.js";
import {
  at,
  boot303b,
  BOTH,
  changedMails,
  companyIn,
  gap,
  newAddress,
  noon,
  notice,
  paperOn,
  posted,
  postsNothing,
  postsOnce,
  says,
  SMALL,
  withdraw,
} from "./pay-303-b-harness.js";
import { addRuns, dailyRun, fileIt, goTo, JUNE, type Person } from "./pay-316-harness.js";
import { AUGUST, type Env317, leaves, reset317 } from "./pay-317-harness.js";
import { insertGiven, rowOf } from "./pay-317-i-harness.js";

let env: Env317;
beforeAll(async () => {
  env = await boot303b();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset317(env));

const OWED = { corrected: true, correctionToFurnish: true };
const userOf = async (p: Person) => {
  const { rows } = await env.t.pglite.query<{ email: string; banned: boolean; why: string | null }>(
    'SELECT email, banned, "banReason" AS why FROM "user" WHERE id = $1',
    [p.userId],
  );
  return rows[0];
};

describe("PAY-303 B. the day the W-2 online was posted", () => {
  /** Posted on `day`; 5,123.47 since; recorded as filed on the 12th, with the date `filedOn`. */
  async function postedOn(day: number, filedOn = 12): Promise<Person> {
    const p = await posted(env, [SMALL], { day });
    await addRuns(env, p, [JUNE]);
    await goTo(env, 12);
    await at(env, "2027-01-12T15:00:00Z");
    await file(env, `2027-01-${String(filedOn).padStart(2, "0")}`);
    await goTo(env, 13);
    return p;
  }

  it("on the filing day, before the filing was recorded: once", async () => {
    await postsOnce(env, await postedOn(12));
  });

  it("the day after the filing date, which was set back: nothing, and support", async () => {
    await postsNothing(env, await postedOn(10, 9), "support");
  });

  /** 4,123.47 online since `instant`; the year is recorded as filed on the 14th for the 12th. */
  async function onlineSince(instant: string, before = true): Promise<Person> {
    const p = await posted(env, [SMALL], { day: 8 });
    await addRuns(env, p, [JUNE]);
    const row = () =>
      env.t.pglite.query(
        "UPDATE w2_furnishings SET furnished_at = $2, created_at = $2 WHERE employee_id = $1",
        [p.employeeId, instant],
      );
    await env.t.pglite.exec("ALTER TABLE w2_furnishings DISABLE TRIGGER USER");
    await row();
    await env.t.pglite.exec("ALTER TABLE w2_furnishings ENABLE TRIGGER USER");
    await env.t.pglite.query("UPDATE email_outbox SET created_at = $2 WHERE user_id = $1", [
      p.userId,
      instant,
    ]);
    await at(env, before ? noon(14) : noon(12));
    await file(env, "2027-01-12");
    await goTo(env, 15);
    return p;
  }

  it.each([
    ["Madrid", "Europe/Madrid", "2027-01-12T22:30:00Z", "2027-01-12T23:30:00Z"],
    ["New York", "America/New_York", "2027-01-13T04:30:00Z", "2027-01-13T05:30:00Z"],
  ])(
    "%s: 23:30 on the filing day is that day, and 00:30 is the next one",
    async (_n, zone, late, next) => {
      await companyIn(env, zone, async () => {
        const first = await onlineSince(late);
        expect(await says(env, first)).toBe("to_post");
        await dailyRun(env, 15);
        expect((await record(env, first)).copies).toEqual(["portal_notice", "portal_notice"]);
      });
      await reset317(env);
      await companyIn(env, zone, async () => {
        await postsNothing(env, await onlineSince(next), "support", [15, 16]);
      });
    },
  );

  it("on the filing day, but after the filing was recorded: nothing, and support", async () => {
    await postsNothing(env, await onlineSince("2027-01-12T14:00:00Z", false), "support", [15, 16]);
  });
});

describe("PAY-303 B. the notice of the W-2 online", () => {
  it("still on its way: nothing that day; once it was sent, one posting", async () => {
    const { p } = await gap(env);
    await notice(env, p, "pending");
    expect(await says(env, p)).toBe("to_post");
    await givesHerNothing(env, p, () => dailyRun(env, 13));
    await notice(env, p, "sent");
    await postsOnce(env, p, { day: 14 });
  });

  it.each(["failed", "suppressed"] as const)(
    "%s: nothing is posted, and paper settles it",
    async (status) => {
      const { p } = await gap(env);
      await notice(env, p, status);
      await postsNothing(env, p, "on_paper");
      await paperOn(env, p, 15);
      await postsNothing(env, p, null, [16, 17]);
    },
  );
});

describe("PAY-303 B. the email failed, and she has another address since", () => {
  /** The last attempt was on January 9. */
  async function failed(): Promise<Person> {
    const { p } = await gap(env);
    await notice(env, p, "failed", noon(9));
    expect(await says(env, p)).toBe("on_paper");
    return p;
  }
  const NEW = { canSignIn: false };

  it("one posting, and its email goes to the new address", async () => {
    const p = await failed();
    const email = await newAddress(env, p, noon(14));
    await postsOnce(env, p, { ...NEW, day: 15 });
    const { rows } = await env.t.pglite.query(
      `SELECT recipient_email AS other FROM email_outbox
        WHERE user_id = $1 AND event_type = 'w2_changed'`,
      [p.userId],
    );
    expect([rows, (await userOf(p))?.email]).toEqual([[{ other: null }], email]);
  });

  it("paper first, then the new address: nothing", async () => {
    const p = await failed();
    await paperOn(env, p, 13);
    await newAddress(env, p, noon(14));
    await postsNothing(env, p, null, [15, 16]);
  });

  it("the new address, then paper on a later day before the daily run: one posting", async () => {
    const p = await failed();
    await newAddress(env, p, noon(13));
    await paperOn(env, p, 14);
    await postsOnce(env, p, { ...NEW, day: 15 });
  });

  it("paper on the same day, later than the new address: nothing", async () => {
    const p = await failed();
    await newAddress(env, p, "2027-01-13T09:00:00Z");
    await paperOn(env, p, 13);
    await postsNothing(env, p, null, [14, 15]);
  });

  it.each([
    ["23:30 on the 13th, and paper at 23:45", "2027-01-13T22:45:00Z", false],
    ["23:30 on the 13th, and paper at 00:30", "2027-01-13T23:30:00Z", true],
  ])("a new address at %s, in Madrid", async (_n, paper, isPosted) => {
    const p = await failed();
    await newAddress(env, p, "2027-01-13T22:30:00Z");
    await paperOn(env, p, paper);
    await goTo(env, 15);
    if (isPosted) await postsOnce(env, p, { ...NEW, day: 15 });
    else await postsNothing(env, p, null, [15, 16]);
  });

  it("two new addresses, and paper between them: the first one counts, so one posting", async () => {
    const p = await failed();
    await newAddress(env, p, noon(13));
    await paperOn(env, p, 14);
    await newAddress(env, p, noon(15));
    await postsOnce(env, p, { ...NEW, day: 16 });
  });

  it("the address changed before the last attempt: nothing, and paper", async () => {
    const { p } = await gap(env);
    await newAddress(env, p, noon(9));
    await notice(env, p, "failed", noon(10));
    await goTo(env, 13);
    await postsNothing(env, p, "on_paper");
  });

  it("an address changed for somebody else: nothing, and paper", async () => {
    const bob = await posted(env, BOTH, { name: "Bob Matches" });
    const p = await failed();
    await newAddress(env, bob, noon(14));
    await postsNothing(env, p, "on_paper", [15, 16]);
  });

  it("the email was suppressed: nothing, and paper", async () => {
    const { p } = await gap(env);
    await notice(env, p, "suppressed", noon(9));
    await newAddress(env, p, noon(14));
    await postsNothing(env, p, "on_paper", [15, 16]);
  });

  it("the email of the corrected W-2 fails too, then another address: nothing more", async () => {
    const p = await failed();
    await newAddress(env, p, noon(14));
    await dailyRun(env, 15);
    expect((await record(env, p)).copies).toEqual(["portal_notice", "portal_notice"]);
    await notice(env, p, "failed", noon(16));
    await postsNothing(env, p, null, [17, 18]);
    await newAddress(env, p, noon(19));
    await postsNothing(env, p, null, [20, 21]);
  });
});

describe("PAY-303 B. consent", () => {
  it.each([
    ["before", 11],
    ["after", 13],
  ])("withdrawn %s the filing: nothing is posted, and paper settles it", async (_n, day) => {
    const p = await posted(env);
    await goTo(env, 10);
    await addRuns(env, p, [JUNE]);
    if (day < 12) {
      await goTo(env, day);
      await withdraw(env, p);
    }
    await fileIt(env);
    await goTo(env, 13);
    if (day > 12) await withdraw(env, p);
    expect(await rowOf(env, p)).toMatchObject(OWED);
    await postsNothing(env, p, "on_paper", [14, 15]);
    await paperOn(env, p, 16);
    expect(await rowOf(env, p)).toMatchObject({ correctionToFurnish: false });
    await postsNothing(env, p, null, [17, 18]);
  });

  it("she has no login any more: nothing is posted, and paper", async () => {
    const { p } = await gap(env);
    await env.t.pglite.query("UPDATE employees SET user_id = NULL WHERE id = $1", [p.employeeId]);
    await postsNothing(env, p, "on_paper");
  });

  /** The corrected W-2 with its notice, whichever step sends it. */
  async function oneInAll(p: Person): Promise<void> {
    const { copies, mails } = await record(env, p);
    expect(copies).toEqual(["portal_notice", "portal_notice"]);
    expect(mails).toHaveLength(2);
    expect(await says(env, p)).toBeNull();
  }
  it.each([
    ["the year's notices went out", true],
    ["they didn't", false],
  ])(
    "guard: withdrawn and agreed again without paper, %s: one corrected W-2 in all",
    async (_n, sent) => {
      const { p } = await gap(env);
      if (sent) await notifiedYear(env);
      await withdraw(env, p);
      await goTo(env, 14);
      await agrees(env, p);
      for (const day of [14, 15, 16]) await dailyRun(env, day);
      await oneInAll(p);
    },
  );

  it("guard: agreed again, and paper in between: the daily step posts nothing", async () => {
    const { p } = await gap(env);
    await withdraw(env, p);
    await paperOn(env, p, 14);
    await env.t.pglite.exec("DELETE FROM app_settings WHERE key LIKE '%notified%'");
    await goTo(env, 15);
    await agrees(env, p);
    await postsNothing(env, p, null, [16, 17]);
  });
});

describe("PAY-303 B. she left and didn't withdraw", () => {
  async function left(): Promise<Person> {
    const { p } = await gap(env);
    await leaves(env, p, "2027-01-12");
    return p;
  }

  it("once, with the sentence about paper, which is owed until it is marked", async () => {
    const p = await left();
    expect(await rowOf(env, p)).toMatchObject(OWED);
    await postsOnce(env, p, { paperToo: true });
    expect(await rowOf(env, p)).toMatchObject(OWED);
    await paperOn(env, p, 16);
    expect(await rowOf(env, p)).toMatchObject({ correctionToFurnish: false });
    await postsNothing(env, p, null, [17, 18]);
  });

  it("the paper was marked first: once, without that sentence", async () => {
    const p = await left();
    await givePaper(env, p.employeeId);
    await postsOnce(env, p);
    expect(await rowOf(env, p)).toMatchObject({ correctionToFurnish: false });
  });

  it("she left, and withdrew too: nothing, and paper", async () => {
    const { p } = await gap(env);
    await withdraw(env, p);
    await leaves(env, p, "2027-01-12");
    await postsNothing(env, p, "on_paper");
  });

  /** The access of 2026 ended on October 15, 2027; the year is recorded as filed on the 20th. */
  it.each([
    ["w2_access_ended", false],
    ["lockout", true],
    ["pending_enrollment", true],
    ["employee_terminated", true],
  ])("her sign-in was closed for %s: posted once, and closed after it: %s", async (why, stays) => {
    const p = await left();
    await env.t.pglite.query('UPDATE "user" SET banned = true, "banReason" = $2 WHERE id = $1', [
      p.userId,
      why,
    ]);
    await goTo(env, "2027-10-20");
    await dailyRun(env, "2027-10-20");
    expect((await record(env, p)).copies).toEqual(["portal_notice", "portal_notice"]);
    expect(await changedMails(env, p)).toEqual([[expect.stringContaining("corrected"), true]]);
    expect(await userOf(p)).toMatchObject(
      stays ? { banned: true, why } : { banned: false, why: null },
    );
    await dailyRun(env, "2027-10-21");
    expect((await record(env, p)).copies).toHaveLength(2);
  });
});

it("guard: PAY-303 B. a W-2 with the filed figures went online after the filing: nothing", async () => {
  const { p } = await gap(env);
  await insertGiven(env, p, {
    runs: BOTH,
    method: "portal_notice",
    on: "2027-01-12",
    corrected: true,
  });
  await postsNothing(env, p, null);
});

describe("PAY-303 B. two reasons at once: the one that decides", () => {
  type Spoil = (p: Person) => Promise<unknown>;
  const unreadable: Spoil = async (p) => {
    await env.t.pglite.exec("ALTER TABLE w2_furnished_figures DISABLE TRIGGER USER");
    await env.t.pglite.query(
      `UPDATE w2_furnished_figures SET figures = jsonb_set(figures, '{box1Cents}', '1')
        WHERE employee_id = $1`,
      [p.employeeId],
    );
    await env.t.pglite.exec("ALTER TABLE w2_furnished_figures ENABLE TRIGGER USER");
  };
  const later: Spoil = async (p) => {
    await env.t.pglite.exec("ALTER TABLE w2_furnishings DISABLE TRIGGER USER");
    await env.t.pglite.query(
      "UPDATE w2_furnishings SET furnished_at = $2, created_at = $2 WHERE employee_id = $1",
      [p.employeeId, noon(13)],
    );
    await env.t.pglite.exec("ALTER TABLE w2_furnishings ENABLE TRIGGER USER");
  };
  const CASES: [string, Spoil[], "support" | null][] = [
    [
      "posted after the filing, and consent withdrawn: support",
      [later, (p) => withdraw(env, p)],
      "support",
    ],
    [
      "posted after the filing, and the email failed: support",
      [(p) => notice(env, p, "failed"), later],
      "support",
    ],
    [
      "unreadable, and consent withdrawn: support",
      [unreadable, (p) => withdraw(env, p)],
      "support",
    ],
    [
      "guard: posted after the filing, and another amount now: none",
      [later, (p) => addRuns(env, p, [AUGUST])],
      null,
    ],
    [
      "guard: the email failed, and another amount now: none",
      [(p) => notice(env, p, "failed"), (p) => addRuns(env, p, [AUGUST])],
      null,
    ],
  ];
  it.each(CASES)("%s", async (_n, spoils, state) => {
    const { p } = await gap(env);
    for (const spoil of spoils) await spoil(p);
    await goTo(env, 14);
    expect(await says(env, p)).toBe(state);
    await dailyRun(env, 14);
    await dailyRun(env, 15);
    expect((await record(env, p)).copies).toEqual(["portal_notice"]);
  });
});
