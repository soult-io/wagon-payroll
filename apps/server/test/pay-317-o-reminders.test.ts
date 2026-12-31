/**
 * PAY-317 M2, tests 1, 4, 5, 16, 34 and 43 — an own copy ends the reminders to
 * the owner: the note's list, the email about W-2s that weren't sent, the email
 * about W-2s on hold and the list of notices that came back; after it is taken
 * back they go on, each stage once. The days of the stages are in
 * pay-316-pr2-harness.ts. Independent test author, fail-first; helpers in
 * pay-317-o-harness.ts. The implementer may not edit this file. Synthetic data
 * only.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hold, holdMail, setPii, UNREADABLE, visible } from "./pay-222-harness.js";
import { clearMail, got, notifiedYear } from "./pay-295-harness.js";
import {
  addRuns,
  electronic,
  fileIt,
  goTo,
  JUNE,
  MARCH,
  type Person,
  theList,
  twoRuns,
  voidPay,
} from "./pay-316-harness.js";
import { bodyOfMail, EVENT, mailsOfA, markerOf, send } from "./pay-316-pr2-harness.js";
import {
  ann,
  annDiffers,
  AUGUST,
  boot317,
  type Env317,
  filedThen,
  leaves,
  pat,
  reset317,
} from "./pay-317-harness.js";
import { bounce, has, thenFiled } from "./pay-317-i-harness.js";
import {
  bouncedAnn,
  DAY,
  leftOutOf,
  MARKED,
  named,
  NOBODY,
  olderDownload,
  own,
  recordOwn,
  tookBack,
  WAYS,
} from "./pay-317-o-harness.js";

let env: Env317;
beforeAll(async () => {
  env = await boot317();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset317(env));

/** One day in each stage, by hand from the due date, February 1, 2027. */
const STAGES = ["2027-01-16", "2027-01-25", "2027-01-31", "2027-02-01", "2027-02-02", "2027-03-04"];
/** The bodies of the emails that admin A gets on `day`. */
async function on(day: string): Promise<string[]> {
  const before = (await mailsOfA(env)).length;
  await send(env, day);
  return (await mailsOfA(env)).slice(before).map((m) => bodyOfMail(m.bodyHtml));
}

describe("O. 1. the email about W-2s that weren't sent", () => {
  it.each(WAYS)("$name: none in any stage after the own copy", async (way) => {
    const p = await way.make(env);
    if (way.note) expect((await named(env)).notSent).toContain(p.employeeId);
    await own(env, p);
    for (const day of STAGES) {
      for (const body of await on(day)) expect(body, day).not.toContain(p.name);
    }
  });

  it("between two stages: named in the first one, and not in the next", async () => {
    const p = await annDiffers(env);
    expect(await on("2027-01-16")).toHaveLength(1);
    await own(env, p);
    expect(await on("2027-01-25")).toEqual([]);
  });

  it("somebody else still is: the email names him alone", async () => {
    const lee = await electronic(env, "Lee Open");
    const p = await ann(env);
    await filedThen(env, p);
    await addRuns(env, lee, [JUNE]);
    await own(env, p);
    expect((await named(env)).notSent).toEqual([lee.employeeId]);
    const [body] = await on("2027-01-16");
    expect(body).toContain("Lee Open");
    expect(body).not.toContain(p.name);
  });
});

describe("O. 16. taken back: the reminders go on", () => {
  it("not twice in one stage, once in the next", async () => {
    const p = await annDiffers(env);
    expect(await on("2027-01-16")).toHaveLength(1);
    const id = await own(env, p);
    expect(await on("2027-01-17")).toEqual([]);
    await tookBack(env, p, id);
    expect((await named(env)).notSent).toEqual([p.employeeId]);
    expect(await on("2027-01-18"), "the same stage").toEqual([]);
    expect(await on("2027-01-25"), "the next stage").toHaveLength(1);
    expect(await on("2027-01-26")).toEqual([]);
  });

  it("no email had gone out: the one of this stage", async () => {
    const p = await annDiffers(env);
    await tookBack(env, p, await own(env, p));
    expect(await on("2027-01-16")).toHaveLength(1);
    expect(await on("2027-01-17")).toEqual([]);
  });

  it("after the last stage: the note only", async () => {
    const p = await annDiffers(env);
    expect(await on("2027-01-16")).toHaveLength(1);
    const id = await own(env, p);
    await goTo(env, "2027-03-05");
    await tookBack(env, p, id);
    expect((await named(env)).notSent).toEqual([p.employeeId]);
    expect(await on("2027-03-05")).toEqual([]);
  });
});

describe("O. 4. the email about W-2s on hold, and the courtesy email", () => {
  async function holdEmail(): Promise<string> {
    await clearMail(env);
    await (await hold()).sendW2HoldWarnings(env.deps, { today: "2027-01-25" });
    return (await holdMail(env)).map((m) => visible(m.bodyHtml)).join(" ");
  }

  it("it names the others, and nobody with an own copy, on either channel", async () => {
    const [a, b] = [await ann(env), await pat(env)];
    const kim = await electronic(env, "Kim Held");
    await notifiedYear(env);
    await fileIt(env);
    await goTo(env, 15);
    for (const p of [a, b, kim]) await setPii(env, p.employeeId, { taxId: UNREADABLE });
    const before = await holdEmail();
    for (const p of [a, b, kim]) expect(before).toContain(p.name);
    for (const p of [a, b]) await own(env, p);
    const after = await holdEmail();
    expect(after).toContain("Kim Held");
    for (const p of [a, b]) expect(after).not.toContain(p.name);
    expect((await (await hold()).w2HoldStatus(env.t.db, 2026))?.owed).toBe(1);
  });

  it("everybody on hold has one: no email", async () => {
    const p = await annDiffers(env);
    await setPii(env, p.employeeId, { taxId: UNREADABLE });
    await own(env, p);
    expect(await holdEmail()).toBe("");
  });

  it("on paper, the year's notices aren't out yet: no email that a W-2 on paper is coming", async () => {
    const p = await pat(env);
    const bob = await pat(env, [MARCH], "Bob Paper");
    await filedThen(env, p);
    await own(env, p);
    await twoRuns(env);
    expect(await got(env, p)).toEqual({ mails: [], rows: [] });
    expect((await got(env, bob)).mails, "somebody without one").toHaveLength(1);
  });
});

describe("O. 5. the notice came back", () => {
  const WHYS: [string, () => Promise<Person>][] = [
    ["another amount now", () => bouncedAnn(env)],
    [
      "on hold",
      async () => {
        const p = await bouncedAnn(env, []);
        await setPii(env, p.employeeId, { taxId: UNREADABLE });
        return p;
      },
    ],
    [
      "no W-2 now",
      async () => {
        const p = await bouncedAnn(env, []);
        await voidPay(env, p);
        return p;
      },
    ],
    [
      "left out of the record of the filing",
      async () => {
        const p = await has(env, "online");
        await bounce(env, p);
        await electronic(env, "Bob Matches");
        await leftOutOf(env, p, await thenFiled(env, p, []));
        return p;
      },
    ],
  ];

  it.each(WHYS)(
    "%s: on neither list, and a later failure doesn't bring her back",
    async (_n, make) => {
      const p = await make();
      expect((await named(env)).undeliveredNotices).toEqual([p.employeeId]);
      const id = await own(env, p);
      expect(await named(env)).toEqual(NOBODY);
      await env.t.pglite.query(
        "UPDATE email_outbox SET last_attempt_at = '2027-01-20T11:00:00Z' WHERE user_id = $1",
        [p.userId],
      );
      await goTo(env, 21);
      expect(await named(env)).toEqual(NOBODY);
      await tookBack(env, p, id);
      expect((await named(env)).undeliveredNotices).toEqual([p.employeeId]);
    },
  );

  it("given on a day before the notice failed: still answered", async () => {
    const p = await bouncedAnn(env);
    await own(env, p, "2026-12-20");
    expect(await named(env)).toEqual(NOBODY);
  });

  it("she left: the list of former employees keeps her, without a paper date of ours", async () => {
    const p = await bouncedAnn(env);
    await leaves(env, p);
    const former = async () =>
      ((await theList(env)) as unknown as { formerEmployeeAccess: Record<string, unknown>[] })
        .formerEmployeeAccess;
    const before = await former();
    expect(before.map((e) => e.employeeId)).toEqual([p.employeeId]);
    await own(env, p);
    expect((await former()).map((e) => e.paperHandedOn)).toEqual(
      before.map((e) => e.paperHandedOn),
    );
  });
});

describe("O. 34. she has an older W-2 with other figures", () => {
  it("copies without CORRECTED are refused, and the reminder goes on; with it, it stops", async () => {
    const p = await olderDownload(env, [AUGUST]);
    expect((await recordOwn(env, p)).statusCode).toBe(409);
    expect((await named(env)).notSent).toEqual([p.employeeId]);
    expect(await on("2027-01-16")).toHaveLength(1);
    await own(env, p, DAY, MARKED);
    expect((await named(env)).notSent).toEqual([]);
    expect(await on("2027-01-25")).toEqual([]);
  });

  it("guard: the marker of the email gives employee and reason, as for everybody", async () => {
    const p = await olderDownload(env, [AUGUST]);
    await send(env, "2027-01-16");
    const [mail] = await mailsOfA(env);
    expect(mail && markerOf(mail)).toBe(`<!-- w2-not-sent:2026:first:${p.employeeId}-differs -->`);
  });
});

describe("O. 43. the emails of another year", () => {
  const stored = async (html: string): Promise<void> => {
    await env.t.pglite.query(
      `INSERT INTO email_outbox (user_id, event_type, subject, body_html, status)
       VALUES ($1, $2, 'synthetic', $3, 'sent')`,
      [env.admins.a, EVENT, html],
    );
  };
  const marker = (year: number, p: Person) =>
    `<!-- w2-not-sent:${year}:first:${p.employeeId}-differs -->`;

  it("guard: one about 2027 for the same employee and stage doesn't count for 2026", async () => {
    const p = await annDiffers(env);
    await stored(`<p>synthetic</p>${marker(2027, p)}`);
    // The year's marker inside the text of another one is no marker.
    await stored(`<p>${marker(2026, p)}</p>${marker(2027, p)}`);
    expect(await send(env, "2027-01-16")).toEqual({ sent: 2 });
    expect(await send(env, "2027-01-17")).toEqual({ sent: 0 });
  });

  it("they aren't read at all", async () => {
    const p = await annDiffers(env);
    await stored(`<p>of 2027</p>${marker(2027, p)}`);
    await stored(`<p>of 2026</p>${marker(2026, p)}`);
    type Client = { query: (...args: unknown[]) => Promise<{ rows: unknown[] }> };
    const pg = env.t.pglite as unknown as {
      transaction: (cb: (c: Client) => Promise<unknown>) => Promise<unknown>;
    };
    const orig = pg.transaction;
    const read: string[] = [];
    pg.transaction = (cb) =>
      orig.call(pg, (client) =>
        cb(
          new Proxy(client, {
            get(target, prop) {
              const value = Reflect.get(target, prop) as unknown;
              if (typeof value !== "function") return value;
              const bound = (value as Client["query"]).bind(target);
              if (prop !== "query") return bound;
              return async (...args: unknown[]) => {
                const result = await bound(...args);
                read.push(JSON.stringify(result.rows));
                return result;
              };
            },
          }),
        ),
      );
    try {
      await send(env, "2027-01-16");
    } finally {
      pg.transaction = orig;
    }
    expect(read.join("\n")).toContain("of 2026");
    expect(read.join("\n")).not.toContain("of 2027");
  });
});
