/**
 * PAY-317 M2, tests 15 to 17 — recording the owner's own copies and taking that
 * back: the row, the event and the answer; again, at the same time and in the
 * other order; who may call the two routes, and with what. Independent test
 * author, fail-first; helpers in pay-317-o-harness.ts. The implementer may not
 * edit this file. Synthetic data only.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { authUser } from "@payroll/db";
import { eq } from "drizzle-orm";
import { setClock, transactionsOf } from "./pay-299b-harness.js";
import {
  answer,
  electronic,
  goTo,
  loseFiledRows,
  mark,
  type Person,
  print,
  voidPay,
} from "./pay-316-harness.js";
import {
  ann,
  annDiffers,
  arrays,
  AUGUST,
  boot317,
  type Env317,
  errorOf,
  handed,
  given,
  look,
  markGiven,
  methodsOf,
  offered,
  openLink,
  packetLook,
  printed,
  request,
  type Res,
  reset317,
  said,
} from "./pay-317-harness.js";
import {
  backEvents,
  backUrl,
  DAY,
  givenRow,
  kept,
  keptEntry,
  MARKED,
  may,
  mayEntry,
  olderDownload,
  own,
  ownBody,
  ownEvents,
  ownLists,
  ownRows,
  ownUrl,
  PLAIN,
  recordOwn,
  refusesOwn,
  takeBack,
  tookBack,
  unchanged,
} from "./pay-317-o-harness.js";

let env: Env317;
beforeAll(async () => {
  env = await boot317();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset317(env));

const GIVEN_BEFORE = "w2_already_given";
const event = (p: Person, after: Record<string, unknown>, actor = env.admins.a) => ({
  id: expect.any(Number),
  actor_id: actor,
  entity: "employee",
  entity_id: String(p.employeeId),
  before: null,
  after,
});

describe("O. 10. what is stored", () => {
  it("one row and one event, and no copy with figures", async () => {
    const p = await annDiffers(env);
    const id = await own(env, p, "2027-01-14");
    expect(await ownRows(env)).toEqual([givenRow(env, p, id, { handed_on: "2027-01-14" })]);
    expect(await ownEvents(env)).toEqual([
      event(p, {
        taxYear: 2026,
        ownCopyId: id,
        handedOn: "2027-01-14",
        corrected: false,
        confirmed: PLAIN,
        textVersion: 1,
      }),
    ]);
    expect(await methodsOf(env, p)).toEqual([]);
  });

  it("with an older copy: CORRECTED, in the order of the questions", async () => {
    const p = await olderDownload(env, [AUGUST]);
    const id = await own(env, p, DAY, [...MARKED].reverse());
    expect(await ownRows(env)).toEqual([givenRow(env, p, id, { corrected: true })]);
    expect((await ownEvents(env, p)).map((e) => e.after)).toEqual([
      {
        taxYear: 2026,
        ownCopyId: id,
        handedOn: DAY,
        corrected: true,
        confirmed: MARKED,
        textVersion: 1,
      },
    ]);
  });

  it("taken back by another admin: a second row and a second event; the first stay", async () => {
    const p = await annDiffers(env);
    const id = await own(env, p);
    const [first] = await ownEvents(env);
    const res = await takeBack(env, p, id, { headers: env.admin2 });
    expect(said(res)).toEqual([200, { takenBack: true }]);
    const rows = await ownRows(env);
    expect(rows).toEqual([
      givenRow(env, p, id),
      {
        id: rows[1]?.id,
        employee_id: p.employeeId,
        tax_year: 2026,
        filed_revision: null,
        handed_on: null,
        corrected: null,
        takes_back: id,
        actor_id: env.admins.b,
      },
    ]);
    expect(await ownEvents(env)).toEqual([first]);
    expect(await backEvents(env)).toEqual([
      event(p, { taxYear: 2026, ownCopyId: id }, env.admins.b),
    ]);
  });

  it("the filing has no figures of employees: no revision", async () => {
    const p = await annDiffers(env);
    await loseFiledRows(env);
    const id = await own(env, p);
    expect(await ownRows(env)).toEqual([givenRow(env, p, id, { filed_revision: null })]);
  });
});

/** `act` twice, one after the other or at once. */
const HOWS = ["one after the other", "at the same time"] as const;
async function twice(how: (typeof HOWS)[number], act: () => Promise<Res>): Promise<Res[]> {
  if (how === "at the same time") return Promise.all([act(), act()]);
  return [await act(), await act()];
}

describe("O. 15. again", () => {
  it.each(HOWS)("recorded twice with one date, %s: one record, one answer", async (how) => {
    const p = await annDiffers(env);
    const [a, b] = await twice(how, () => recordOwn(env, p));
    expect([a?.statusCode, b?.statusCode]).toEqual([200, 200]);
    expect(a?.json()).toEqual(b?.json());
    expect(await ownRows(env)).toHaveLength(1);
    expect(await ownEvents(env)).toHaveLength(1);
  });

  it("two dates at the same time: one is recorded, the other refused", async () => {
    const p = await annDiffers(env);
    const both = await Promise.all(
      ["2027-01-14", DAY].map((handedOn) => recordOwn(env, p, { handedOn })),
    );
    expect(both.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect(await ownRows(env)).toHaveLength(1);
  });

  it("another date: refused until it is taken back", async () => {
    const p = await annDiffers(env);
    const id = await own(env, p);
    const other = () => recordOwn(env, p, { handedOn: "2027-01-14" });
    await refusesOwn(env, other, 409, GIVEN_BEFORE);
    await tookBack(env, p, id);
    const next = await own(env, p, "2027-01-14");
    expect(next).toBeGreaterThan(id);
    expect(await kept(env, p)).toEqual(keptEntry(p, next, { on: "2027-01-14" }));
  });

  it("the same date after it was taken back: a new record", async () => {
    const p = await annDiffers(env);
    const id = await own(env, p);
    await tookBack(env, p, id);
    expect(await own(env, p)).not.toBe(id);
    expect(await ownEvents(env)).toHaveLength(2);
  });

  it.each(HOWS)("taken back twice, %s: one row, one event", async (how) => {
    const p = await annDiffers(env);
    const id = await own(env, p);
    const both = await twice(how, () => takeBack(env, p, id));
    expect(both.map(said)).toEqual([
      [200, { takenBack: true }],
      [200, { takenBack: true }],
    ]);
    expect(await ownRows(env)).toHaveLength(2);
    expect(await backEvents(env)).toHaveLength(1);
  });

  it("the old one taken back again after a new record: the new one stays", async () => {
    const p = await annDiffers(env);
    const id = await own(env, p);
    await tookBack(env, p, id);
    const next = await own(env, p);
    const res = await unchanged(env, () => takeBack(env, p, id));
    expect(said(res)).toEqual([200, { takenBack: true }]);
    expect((await kept(env, p))?.id).toBe(next);
  });

  it("both are locked for the employee; recording for the filing, too", async () => {
    const p = await annDiffers(env);
    const first = async (act: () => Promise<Res>) => {
      const all = await transactionsOf(env, async () => {
        expect((await act()).statusCode).toBe(200);
      });
      const [tx = [], ...more] = all.filter((t) =>
        t.some((s) => s.startsWith("insert into w2_own_copies_given")),
      );
      expect(more).toEqual([]);
      return tx.map((s) =>
        s.includes("w2_w3_filing_state_ids")
          ? "filing"
          : s.includes("pg_advisory_xact_lock(hashtext($1))")
            ? "employee"
            : "",
      );
    };
    const recording = await first(() => recordOwn(env, p));
    expect(recording.slice(0, 2)).toEqual(["employee", "filing"]);
    const id = (await kept(env, p))?.id;
    const back = await first(() => takeBack(env, p, id));
    expect([back[0], back.includes("filing")]).toEqual(["employee", false]);
  });
});

describe("O. 16. next to a print as filed", () => {
  it("printed, then the own copy: the print can't be marked, and its PDF opens until midnight", async () => {
    const p = await annDiffers(env);
    const printId = await printed(env, p);
    const id = await own(env, p);
    await refusesOwn(env, () => markGiven(env, p, printId, DAY), 409, GIVEN_BEFORE);
    expect(await look(await openLink(env, p, printId))).toEqual(packetLook(p));
    await setClock(env, "2027-01-15T23:01:00Z");
    expect((await openLink(env, p, printId)).statusCode).toBe(410);
    await tookBack(env, p, id);
    await given(env, p, printId, DAY);
  });

  it("the print was marked as given: no own copy", async () => {
    const p = await annDiffers(env);
    await given(env, p, await printed(env, p), DAY);
    await refusesOwn(env, () => recordOwn(env, p), 409, GIVEN_BEFORE);
    expect((await arrays(env)).givenAsFiled).toEqual([handed(p, DAY)]);
    expect(await ownLists(env)).toEqual({ ownCopy: [], ownCopyGiven: [] });
  });

  it("own copy and mark at the same time: one of the two", async () => {
    const p = await annDiffers(env);
    const printId = await printed(env, p);
    const both = await Promise.all([recordOwn(env, p), markGiven(env, p, printId, DAY)]);
    expect(both.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    const copies = (await methodsOf(env, p)).length;
    expect(copies + (await ownRows(env)).length).toBe(1);
  });
});

describe("O. 16. taken back", () => {
  it("she can be recorded and printed for again, as before", async () => {
    const p = await annDiffers(env);
    const before = await offered(env, p);
    const id = await own(env, p);
    expect(await offered(env, p)).toBeUndefined();
    await tookBack(env, p, id);
    expect(await offered(env, p)).toEqual(before);
    expect(await may(env, p)).toEqual(mayEntry(p));
    expect(await kept(env, p)).toBeUndefined();
    expect(answer(await print(env, p)), "print").toEqual([409, "w2_not_as_filed"]);
    expect(answer(await mark(env, p)), "mark").toEqual([409, "w2_not_as_filed"]);
  });

  it("also when her W-2 is gone since, and in another month", async () => {
    const p = await annDiffers(env);
    const id = await own(env, p);
    await voidPay(env, p);
    await goTo(env, "2027-05-03");
    await tookBack(env, p, id);
    expect(await may(env, p)).toEqual(mayEntry(p));
  });
});

// ------------------------------------------------------------------ who, and with what

const ROUTES: [string, (p: { employeeId: number | string }, id: number) => [string, unknown]][] = [
  ["record", (p) => [ownUrl(p), ownBody()]],
  ["take back", (p, id) => [backUrl(p), { id }]],
];
const send = (
  [url, body]: [string, unknown],
  o: { headers?: Record<string, string>; ip?: string } = {},
) => request(env, "POST", url, { ...o, body });

describe("O. 17. who may call the two routes", () => {
  /** Somebody who can be recorded, and an own copy of hers that can be taken back. */
  async function setUp(name: string): Promise<{ p: Person; id: number }> {
    const p = await annDiffers(env);
    return { p, id: name === "record" ? 1 : await own(env, p) };
  }

  it.each(ROUTES)("%s: admins only, and only from the app's own pages", async (name, route) => {
    const { p, id } = await setUp(name);
    const call = route(p, id);
    const as = (headers: Record<string, string>) => unchanged(env, () => send(call, { headers }));
    for (const site of ["cross-site", "same-site"]) {
      const res = await as({ ...env.admin, "sec-fetch-site": site });
      expect(errorOf(res)).toEqual([403, "cross_site"]);
      expect(res.headers["cache-control"]).toBe("no-store");
    }
    const [employee, nobody] = [await as(p.session), await as({ origin: env.admin.origin ?? "" })];
    expect([employee.statusCode, nobody.statusCode]).toEqual([403, 401]);
    expect([employee.headers["cache-control"], nobody.headers["cache-control"]]).toEqual([
      "no-store",
      "no-store",
    ]);
    const role = (to: string) =>
      env.t.db.update(authUser).set({ role: to }).where(eq(authUser.id, env.admins.b));
    await role("employee");
    try {
      expect((await as(env.admin2)).statusCode, "a former admin").toBe(403);
    } finally {
      await role("admin");
    }
    const good = await send(call);
    expect([good.statusCode, good.headers["cache-control"]]).toEqual([200, "no-store"]);
  });

  it.each(ROUTES)("%s: 429 after 20 calls in a minute", async (name, route) => {
    const p = await electronic(env, "Ann Online");
    const [url, body] = route(p, 1);
    const ip = name === "record" ? "10.34.0.1" : "10.34.0.2";
    const statuses: number[] = [];
    let last: Res | undefined;
    for (let i = 0; i < 21; i += 1) {
      last = await send([url.replace("year=2026", "year=1"), body], { ip });
      statuses.push(last.statusCode);
    }
    expect(statuses).toEqual([...Array.from({ length: 20 }, () => 400), 429]);
    expect(last?.headers["cache-control"]).toBe("no-store");
  });

  it.each(ROUTES)("%s: a bad employee or year", async (_n, route) => {
    const p = await annDiffers(env);
    for (const bad of ["0", "-1", "1.5", "abc", "2147483648"]) {
      const res = await unchanged(env, () => send(route({ employeeId: bad }, 1)));
      expect([bad, ...errorOf(res)]).toEqual([bad, 400, "invalid_id"]);
    }
    for (const year of ["2025", "abc", "", "20260"]) {
      const [url, body] = route(p, 1);
      const res = await unchanged(env, () =>
        send([url.replace("year=2026", `year=${year}`), body]),
      );
      expect([year, ...errorOf(res)]).toEqual([year, 400, "invalid_year"]);
      expect(res.headers["cache-control"]).toBe("no-store");
    }
  });

  it("record: an employee that doesn't exist: not found", async () => {
    await annDiffers(env);
    const act = () => recordOwn(env, { employeeId: 999_999 });
    await refusesOwn(env, act, 404, "not_found");
  });

  it("record: a year that isn't over", async () => {
    const p = await annDiffers(env);
    const res = await unchanged(env, () => recordOwn(env, p, {}, { year: 2027 }));
    expect([...errorOf(res), res.headers["cache-control"]]).toEqual([
      409,
      "invalid_transition",
      "no-store",
    ]);
  });

  it("record: a year that is open", async () => {
    const p = await ann(env);
    await refusesOwn(env, () => recordOwn(env, p), 409, "w2_year_not_filed");
  });

  it.each([
    ["an unknown code", { confirmed: ["own_copies_as_filed", "all_good"] }],
    ["a repeated code", { confirmed: ["own_copies_as_filed", "own_copies_as_filed"] }],
    ["a code of the print", { confirmed: ["copies_as_filed"] }],
    ["codes that are no list", { confirmed: "own_copies_as_filed" }],
    ["no codes", { confirmed: undefined }],
    ["another text version", { textVersion: 2 }],
    ["no text version", { textVersion: undefined }],
    ["no date", { handedOn: undefined }],
    ["a number for a date", { handedOn: 20270115 }],
    ["one more key", { corrected: true }],
    ["a revision", { revision: 1 }],
  ] as [string, Record<string, unknown>][])("record with %s: invalid_body", async (_n, body) => {
    const p = await annDiffers(env);
    await refusesOwn(env, () => recordOwn(env, p, body), 400, "invalid_body");
  });

  it.each([0, -1, 1.5, "1", "abc", null, undefined, 2_147_483_648])(
    "take back with id %j: invalid_body",
    async (id) => {
      const p = await annDiffers(env);
      await own(env, p);
      await refusesOwn(env, () => takeBack(env, p, id), 400, "invalid_body");
    },
  );

  it("take back with one more key: invalid_body", async () => {
    const p = await annDiffers(env);
    const id = await own(env, p);
    const act = () => send([backUrl(p), { id, handedOn: DAY }]);
    await refusesOwn(env, act, 400, "invalid_body");
  });

  it("take back what isn't there, or isn't an own copy of this employee and year: not found", async () => {
    const other = await electronic(env, "Bob Matches");
    const p = await annDiffers(env);
    const id = await own(env, p);
    const notFound = (act: () => Promise<Res>) => refusesOwn(env, act, 404, "not_found");
    await notFound(() => takeBack(env, other, id));
    await notFound(() => takeBack(env, p, id, { year: 2027 }));
    await notFound(() => takeBack(env, p, id + 1000));
    await notFound(() => takeBack(env, p, 2_147_483_647));
    await tookBack(env, p, id);
    const [, back] = await ownRows(env);
    await notFound(() => takeBack(env, p, back?.id));
  });
});

describe("O. 17. the owner's list", () => {
  const url = "/api/admin/annual-forms/w2";
  it.each([
    [200, "?year=2026", undefined],
    [400, "?year=x", undefined],
    [401, "?year=2026", { origin: "http://localhost" }],
  ] as const)("%d: no answer may be stored", async (status, query, headers) => {
    await annDiffers(env);
    const res = await request(env, "GET", `${url}${query}`, headers ? { headers } : {});
    expect([res.statusCode, res.headers["cache-control"]]).toEqual([status, "no-store"]);
  });

  it("403: no answer may be stored", async () => {
    const p = await annDiffers(env);
    const res = await request(env, "GET", `${url}?year=2026`, { headers: p.session });
    expect([res.statusCode, res.headers["cache-control"]]).toEqual([403, "no-store"]);
  });
});
