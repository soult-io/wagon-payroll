/**
 * PAY-317 M2, test 14 — the day the owner's copies were handed over or mailed:
 * never in the future, for somebody who works there from December 1 of the tax
 * year, for somebody who left from the first day their employment ended, and
 * not before an older W-2 that the copy corrects. Every day is the company's.
 * Independent test author, fail-first; helpers in pay-317-o-harness.ts. The
 * implementer may not edit this file. Synthetic data only.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { run, TX } from "./pay-222-harness.js";
import { setClock } from "./pay-299b-harness.js";
import {
  addRuns,
  download,
  electronic,
  fileIt,
  goTo,
  JUNE,
  type Person,
} from "./pay-316-harness.js";
import {
  ann,
  annDiffers,
  AUGUST,
  boot317,
  type Env317,
  filedThen,
  leaves,
  offered,
  printed,
  request,
  reset317,
} from "./pay-317-harness.js";
import {
  companyIn,
  DECEMBER,
  downloadsOn,
  kept,
  keptEntry,
  MARKED,
  may,
  mayEntry,
  olderDownload,
  own,
  PLAIN,
  recordOwn,
  refusesOwn,
} from "./pay-317-o-harness.js";

let env: Env317;
beforeAll(async () => {
  env = await boot317();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset317(env));

const SEPTEMBER = run("2026-09", TX, 0, { grossCents: 300_000 });

const invalid = (p: Person, handedOn: string, confirmed = PLAIN) =>
  refusesOwn(env, () => recordOwn(env, p, { handedOn, confirmed }), 400, "invalid_date");
/** `earliest` is on the list; the day before it is refused, and it is recorded. */
async function from(p: Person, before: string, earliest: string, ask = PLAIN): Promise<void> {
  expect(await may(env, p)).toEqual(mayEntry(p, { earliest, ask }));
  await invalid(p, before, ask);
  await own(env, p, earliest, ask);
}

describe("O. 14. any day up to today", () => {
  it.each([
    ["today", "2027-01-15"],
    ["before the filing date", "2027-01-11"],
    ["in December", "2026-12-31"],
  ])("%s: recorded as entered", async (_n, day) => {
    const p = await annDiffers(env);
    const id = await own(env, p, day);
    expect(await kept(env, p)).toEqual(keptEntry(p, id, { on: day }));
  });

  it("after the due date, February 1: recorded, and nothing calls it late", async () => {
    const p = await annDiffers(env);
    await goTo(env, "2027-02-20");
    const id = await own(env, p, "2027-02-19");
    // Every key of the entry: a date, and no judgement about it.
    expect(await kept(env, p)).toEqual(keptEntry(p, id, { on: "2027-02-19" }));
  });

  it.each([
    ["tomorrow", "2027-01-16"],
    ["the wrong year", "2026-01-15"],
    ["a day that doesn't exist", "2027-02-30"],
    ["another way to write it", "01/15/2027"],
    ["a day of one digit", "2027-1-5"],
    ["a time", "2027-01-15T10:00:00Z"],
    ["nothing", ""],
  ])("%s: invalid_date", async (_n, day) => {
    await invalid(await annDiffers(env), day);
  });
});

describe("O. 14. the first day", () => {
  /** The owner's page: she leaves on `date`, or comes back. */
  async function status(p: Person, to: "active" | "terminated", date?: string): Promise<void> {
    const res = await request(env, "POST", `/api/admin/employees/${p.employeeId}/status`, {
      body: { status: to, ...(date ? { terminationDate: date } : {}) },
    });
    expect(res.statusCode, res.body).toBe(200);
  }

  it("she works there: December 1", async () => {
    await from(await annDiffers(env), "2026-11-30", DECEMBER);
  });

  it("she left after the tax year: the same", async () => {
    const p = await annDiffers(env);
    await status(p, "terminated", "2027-01-10");
    await from(p, "2026-11-30", DECEMBER);
  });

  it("she left on August 31: that day", async () => {
    const p = await annDiffers(env);
    await status(p, "terminated", "2026-08-31");
    await from(p, "2026-08-30", "2026-08-31");
  });

  it("she left on December 20: that day", async () => {
    const p = await annDiffers(env);
    await status(p, "terminated", "2026-12-20");
    await from(p, "2026-12-19", "2026-12-20");
  });

  it("she left on December 31, the last day of the tax year: that day", async () => {
    const p = await annDiffers(env);
    await status(p, "terminated", "2026-12-31");
    await from(p, "2026-12-30", "2026-12-31");
  });

  it.each([
    ["works there again", undefined],
    ["came back and left on 2026-11-30", "2026-11-30"],
    ["came back and left on 2027-01-10", "2027-01-10"],
  ])("she left on August 31 and %s: August 31", async (_n, again) => {
    const p = await annDiffers(env);
    await status(p, "terminated", "2026-08-31");
    await status(p, "active");
    if (again) await status(p, "terminated", again);
    await from(p, "2026-08-30", "2026-08-31");
  });

  it("she left on December 20 and works there again: December 1", async () => {
    const p = await annDiffers(env);
    await status(p, "terminated", "2026-12-20");
    await status(p, "active");
    await from(p, "2026-11-30", DECEMBER);
  });

  it("she left in 2025 and works there again: December 1", async () => {
    const p = await annDiffers(env);
    await status(p, "terminated", "2025-08-31");
    await status(p, "active");
    await from(p, "2026-11-30", DECEMBER);
  });

  it("the end of somebody else's employment doesn't count", async () => {
    const bob = await electronic(env, "Bob Matches");
    const p = await annDiffers(env);
    await status(bob, "terminated", "2026-08-31");
    await from(p, "2026-11-30", DECEMBER);
  });

  it("she left in 2025: January 1 of the tax year", async () => {
    const p = await annDiffers(env);
    await status(p, "terminated", "2025-06-30");
    await from(p, "2025-12-31", "2026-01-01");
  });

  it("she left, and no day is on file: January 1 of the tax year", async () => {
    const p = await annDiffers(env);
    await env.t.pglite.query(
      "UPDATE employees SET status = 'terminated', termination_date = NULL WHERE id = $1",
      [p.employeeId],
    );
    await from(p, "2025-12-31", "2026-01-01");
  });

  it("she left, and only the employee's own record says when", async () => {
    const p = await annDiffers(env);
    await leaves(env, p, "2026-08-31");
    await from(p, "2026-08-30", "2026-08-31");
  });
});

describe("O. 14. a copy that corrects an older one", () => {
  it("not before the day of the older one", async () => {
    await from(await olderDownload(env, [AUGUST]), "2027-01-07", "2027-01-08", MARKED);
  });

  it("two older ones: not before the later of them", async () => {
    const p = await ann(env);
    await downloadsOn(env, p, 7);
    await addRuns(env, p, [JUNE]);
    await downloadsOn(env, p, 9);
    await goTo(env, 10);
    await addRuns(env, p, [AUGUST]);
    await filedThen(env, p, [SEPTEMBER]);
    await from(p, "2027-01-08", "2027-01-09", MARKED);
  });
});

describe("O. 14. the company's day", () => {
  /** She differs; the clock is at `at`. */
  async function annAt(at: string): Promise<Person> {
    const p = await annDiffers(env);
    await setClock(env, at);
    return p;
  }

  it("Madrid, 00:30 on the 16th, still the 15th in UTC", async () => {
    const p = await annAt("2027-01-15T23:30:00Z");
    await invalid(p, "2027-01-17");
    await own(env, p, "2027-01-16");
  });

  it("New York, 22:30 on the 15th, already the 16th in Madrid and UTC", async () => {
    const p = await annAt("2027-01-16T03:30:00Z");
    await companyIn(env, "America/New_York", async () => {
      await invalid(p, "2027-01-16");
      await own(env, p, "2027-01-15");
    });
  });

  it("Tokyo, 08:00 on the 16th, still the 15th in Madrid and UTC", async () => {
    const p = await annAt("2027-01-15T23:00:00Z");
    await companyIn(env, "Asia/Tokyo", async () => {
      await invalid(p, "2027-01-17");
      await own(env, p, "2027-01-16");
    });
  });

  it.each([
    ["Europe/Madrid", "2027-01-09", "2027-01-08"],
    ["America/New_York", "2027-01-08", "2027-01-07"],
  ])(
    "downloaded at 03:00 UTC on the 9th, in %s: the day before %s is refused",
    async (zone, earliest, before) => {
      const p = await ann(env);
      await setClock(env, "2027-01-09T03:00:00Z");
      expect((await download(env, p)).statusCode).toBe(200);
      await goTo(env, 10);
      await addRuns(env, p, [JUNE]);
      await filedThen(env, p, [AUGUST]);
      await companyIn(env, zone, () => from(p, before, earliest, MARKED));
    },
  );

  it("on the first hours of 2027 in Madrid it is still 2026 in New York: no W-2 for 2026 yet", async () => {
    const p = await ann(env);
    await setClock(env, "2027-01-01T03:00:00Z");
    const act = () => recordOwn(env, p, { handedOn: "2026-12-31" });
    await refusesOwn(env, act, 409, "w2_year_not_filed");
    await companyIn(env, "America/New_York", async () => {
      const res = await act();
      expect([res.statusCode, res.json()]).toEqual([
        409,
        expect.objectContaining({ error: "invalid_transition" }),
      ]);
    });
  });

  it("guard: the day of a print as filed follows the company's time zone, too", async () => {
    const p = await annAt("2027-01-16T03:30:00Z");
    await companyIn(env, "America/New_York", async () => {
      await printed(env, p);
      expect((await offered(env, p))?.print?.on).toBe("2027-01-15");
    });
  });
});

it("O. 14. filed on a day of its own: neither the filing date nor the record of it is a limit", async () => {
  const p = await ann(env);
  await filedThen(env, p, [JUNE], (e) => fileIt(e, 11));
  await own(env, p, "2027-01-10");
});
