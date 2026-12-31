/**
 * PAY-317 M1, tests 46 to 50, 57 and 59 — the day a copy was handed over, who
 * may open what and for how long, and what no answer may be kept by a browser.
 * Independent test author, fail-first; contract, amounts and days in
 * pay-317-harness.ts. The implementer may not edit this file. Synthetic data
 * only.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { authUser } from "@payroll/db";
import { eq } from "drizzle-orm";
import { copyD, packet, pdf } from "./pay-222-p2-pr2-harness.js";
import { insertRawFurnishing } from "./pay-223-harness.js";
import { myW2 } from "./pay-299-harness.js";
import { setClock } from "./pay-299b-harness.js";
import {
  addRuns,
  answer,
  electronic,
  give,
  goTo,
  JUNE,
  MARCH,
  type Person,
  theList,
} from "./pay-316-harness.js";
import {
  ann,
  annDiffers,
  AUGUST,
  boot317,
  confirm,
  type Env317,
  errorOf,
  filedThen,
  GIVEN,
  given,
  events,
  insertAudit,
  leaves,
  linked,
  look,
  markGiven,
  nothing,
  offered,
  openLink,
  packetLook,
  PRINTED,
  printed,
  printPayload,
  refuses,
  request,
  type Res,
  reset317,
  said,
  SSN_NEW,
  typeSsn,
  urls,
  VIAS,
} from "./pay-317-harness.js";

let env: Env317;
beforeAll(async () => {
  env = await boot317();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset317(env));

const INVALID_DATE = { error: "invalid_date" };

describe("G. the day it was handed over", () => {
  it.each([
    ["today", "2027-01-18"],
    ["the day of the print", "2027-01-15"],
  ])("46. %s: recorded", async (_n, day) => {
    const p = await annDiffers(env);
    const printId = await printed(env, p);
    await goTo(env, 18);
    await given(env, p, printId, day);
  });

  it.each(["2027-01-19", "2027-01-14", "2027-02-30", "01/20/2027", "2027-1-16", ""])(
    "46. %j: invalid_date, nothing is written",
    async (day) => {
      const p = await annDiffers(env);
      const printId = await printed(env, p);
      await goTo(env, 18);
      await refuses(env, () => markGiven(env, p, printId, day), 400, INVALID_DATE);
    },
  );

  it("46. at 00:30 in Madrid the new day counts, for the print and for the mark", async () => {
    const p = await annDiffers(env);
    await setClock(env, "2027-01-15T23:30:00Z");
    const printId = await printed(env, p);
    expect((await offered(env, p))?.print).toMatchObject({
      on: "2027-01-16",
      earliest: "2027-01-16",
    });
    await refuses(env, () => markGiven(env, p, printId, "2027-01-15"), 400, INVALID_DATE);
    await setClock(env, "2027-01-17T23:30:00Z");
    await refuses(env, () => markGiven(env, p, printId, "2027-01-19"), 400, INVALID_DATE);
    await given(env, p, printId, "2027-01-18");
  });

  it("47. printed on the 15th and, by another admin, on the 20th: from the 15th on", async () => {
    const p = await annDiffers(env);
    await printed(env, p);
    await goTo(env, 20);
    const second = await printed(env, p, { headers: env.admin2 });
    expect((await offered(env, p))?.print).toEqual({
      id: second,
      on: "2027-01-20",
      earliest: "2027-01-15",
      corrected: false,
    });
    await given(env, p, second, "2027-01-16");
  });

  it("47. the print of the 20th has the mark and the one of the 15th has not: from the 20th on", async () => {
    const p = await annDiffers(env);
    await printed(env, p);
    await goTo(env, 20);
    const id = await insertAudit(env, p.employeeId, PRINTED, printPayload({ corrected: true }));
    expect((await offered(env, p))?.print).toEqual({
      id,
      on: "2027-01-20",
      earliest: "2027-01-20",
      corrected: true,
    });
    await refuses(env, () => markGiven(env, p, id, "2027-01-16"), 400, INVALID_DATE);
    await given(env, p, id, "2027-01-20", true);
  });

  it("48. a paper copy handed over before a notice bounced, but recorded after it, answers it", async () => {
    const p = await electronic(env, "Ann Online");
    await env.t.pglite.query(
      `INSERT INTO email_outbox (user_id, event_type, subject, body_html, status, last_attempt_at)
       VALUES ($1, 'w2_available',
         'IMPORTANT TAX RETURN DOCUMENT AVAILABLE: Your 2026 W-2 from Example Corp',
         'synthetic', 'failed', '2027-01-14T11:00:00Z')`,
      [p.userId],
    );
    await goTo(env, 16);
    const undelivered = async () =>
      ((await theList(env)) as unknown as { undeliveredNotices: { employeeId: number }[] })
        .undeliveredNotices;
    expect((await undelivered()).map((e) => e.employeeId)).toEqual([p.employeeId]);
    // created_at follows the clock: the 16th.
    await insertRawFurnishing(env as never, {
      employeeId: p.employeeId,
      taxYear: 2026,
      hash: "a".repeat(64),
      method: "paper_handed",
      at: "2027-01-13T11:00:00Z",
    });
    expect(await undelivered()).toEqual([]);
  });
});

const T81 =
  "This PDF link has ended. Go back to the W-2/W-3 page and select Print W-2 as filed again.";
/** The one answer of a link that doesn't open, to a program and to a browser tab. */
async function ended(p: Person, print: number | string, o: Parameters<typeof openLink>[3] = {}) {
  await refuses(env, () => openLink(env, p, print, o), 410, { error: "w2_print_ended" });
  const headers = { ...(o.headers ?? env.admin), accept: "text/html,application/xhtml+xml" };
  const tab = await nothing(env, () => openLink(env, p, print, { ...o, headers }));
  expect([tab.statusCode, tab.headers["content-type"], tab.body]).toEqual([
    410,
    "text/plain; charset=utf-8",
    T81,
  ]);
}

describe("G. 49. the PDF link", () => {
  it("opens again the same day, also after the mark, as an inline PDF that writes nothing", async () => {
    const p = await annDiffers(env);
    const printId = await printed(env, p);
    const res = await nothing(env, () => openLink(env, p, printId));
    expect(await look(res)).toEqual(packetLook(p));
    expect(res.headers["content-disposition"]).toBe(
      `inline; filename="w2-2026-employee-${p.employeeId}-print-packet.pdf"`,
    );
    await given(env, p, printId, "2027-01-15");
    expect((await nothing(env, () => openLink(env, p, printId))).statusCode).toBe(200);
  });

  it("ends for another admin, employee or year, an unknown number, and the next day", async () => {
    // First: a login after the 15th would end every session of the later tests.
    const other = await electronic(env, "Bob Matches");
    const p = await annDiffers(env);
    const printId = await printed(env, p);
    await ended(p, printId, { headers: env.admin2 });
    await ended(other, printId);
    const of2025 = { ...printPayload(), taxYear: 2025 };
    await ended(p, await insertAudit(env, p.employeeId, PRINTED, of2025));
    await ended(p, printId + 1000);
    await setClock(env, "2027-01-15T22:59:00Z");
    expect((await openLink(env, p, printId)).statusCode, "23:59 in Madrid").toBe(200);
    await setClock(env, "2027-01-15T23:01:00Z");
    await ended(p, printId);
  });

  it("ends for the number of another kind of event of the same employee", async () => {
    const p = await annDiffers(env);
    await typeSsn(env, p, SSN_NEW);
    const [typed] = await events(env, "employee.set_tax_id", p);
    await ended(p, typed?.id as number);
    const printId = await printed(env, p);
    await given(env, p, printId, "2027-01-15");
    const [mark] = await events(env, GIVEN, p);
    await ended(p, mark?.id as number);
  });

  it.each(["x", "", "0", "01", "-1", "1.5", "1e3", " 1", "1234567890123456", "999999999999999"])(
    "59. ends for print=%j",
    async (print) => {
      const p = await annDiffers(env);
      await printed(env, p);
      await ended(p, encodeURIComponent(print));
    },
  );

  it("59. ends without a print, and for two of them", async () => {
    const p = await annDiffers(env);
    const printId = await printed(env, p);
    for (const query of ["", `&print=${printId}&print=${printId}`]) {
      const url = `/api/admin/annual-forms/w2/${p.employeeId}/as-filed/print-packet?year=2026${query}`;
      await refuses(env, () => request(env, "GET", url), 410, { error: "w2_print_ended" });
    }
  });
});

/** The four routes, called with an otherwise good request. */
const ROUTES = [
  ["the details", (p: Person) => ["GET", urls.details(p), undefined]],
  [
    "the print",
    (p: Person) => [
      "POST",
      urls.prints(p),
      {
        revision: 1,
        confirmed: ["same_figures", "no_other_state", "nothing_in_7_to_14", "nothing_in_18_to_20"],
        textVersion: 1,
      },
    ],
  ],
  ["the PDF link", (p: Person, id: number) => ["GET", urls.link(p, id), undefined]],
  [
    "the mark",
    (p: Person, id: number) => [
      "POST",
      urls.given(p),
      {
        printId: id,
        handedOn: "2027-01-15",
        confirmed: ["copies_as_filed"],
        textVersion: 1,
      },
    ],
  ],
] as [string, (p: Person, id: number) => ["GET" | "POST", string, unknown]][];

describe("G. 49. who may call the four routes", () => {
  it.each(ROUTES)("%s: admins only, and only from the app's own pages", async (_n, route) => {
    const p = await annDiffers(env);
    const printId = await printed(env, p);
    const [method, url, body] = route(p, printId);
    const as = (headers: Record<string, string>): Promise<Res> =>
      nothing(env, () => request(env, method, url, { headers, body }));
    const site = (s: string) => ({ ...env.admin, "sec-fetch-site": s });
    expect(errorOf(await as(site("cross-site")))).toEqual([403, "cross_site"]);
    expect(errorOf(await as(site("same-site")))).toEqual([403, "cross_site"]);
    expect((await as(p.session)).statusCode, "an employee").toBe(403);
    expect((await as({ origin: env.admin.origin ?? "" })).statusCode, "nobody").toBe(401);
    const setRole = (role: string) =>
      env.t.db.update(authUser).set({ role }).where(eq(authUser.id, env.admins.b));
    await setRole("employee");
    try {
      expect((await as(env.admin2)).statusCode, "a former admin").toBe(403);
    } finally {
      await setRole("admin");
    }
  });

  it("a former admin can't open the print they made", async () => {
    const p = await annDiffers(env);
    const printId = await printed(env, p, { headers: env.admin2 });
    const setRole = (role: string) =>
      env.t.db.update(authUser).set({ role }).where(eq(authUser.id, env.admins.b));
    await setRole("employee");
    try {
      expect((await openLink(env, p, printId, { headers: env.admin2 })).statusCode).toBe(403);
    } finally {
      await setRole("admin");
    }
  });

  it("another admin records the mark on the next day", async () => {
    const p = await annDiffers(env);
    const printId = await printed(env, p);
    await goTo(env, 16);
    const res = await markGiven(env, p, printId, "2027-01-15", {}, { headers: env.admin2 });
    expect(said(res)).toEqual([200, { furnished: "paper", corrected: false }]);
    expect((await events(env, GIVEN, p)).map((e) => e.actor_id)).toEqual([env.admins.b]);
  });

  it("the mark of a print of another employee, or of none: not found", async () => {
    // First: a login after the 15th would end every session of the later tests.
    const other = await electronic(env, "Bob Matches");
    const p = await annDiffers(env);
    const printId = await printed(env, p);
    const NOT_FOUND = { error: "not_found" };
    for (const [who, id] of [
      [other, printId],
      [p, printId + 1000],
      [p, Number.MAX_SAFE_INTEGER],
    ] as const) {
      await refuses(env, () => markGiven(env, who, id, "2027-01-15"), 404, NOT_FOUND);
    }
  });

  it.each([0, -1, 1.5, "12", null, 2 ** 53])(
    "59. the mark with printId %j: invalid_body",
    async (id) => {
      const p = await annDiffers(env);
      const res = await nothing(env, () => markGiven(env, p, id, "2027-01-15"));
      expect(errorOf(res)).toEqual([400, "invalid_body"]);
    },
  );

  it.each([
    ["no confirmation", { confirmed: [] }],
    ["another confirmation", { confirmed: ["same_figures"] }],
    ["another text version", { textVersion: 2 }],
    ["one more key", { corrected: true }],
  ])("the mark with %s: invalid_body", async (_n, body) => {
    const p = await annDiffers(env);
    const printId = await printed(env, p);
    const res = await nothing(env, () => markGiven(env, p, printId, "2027-01-15", body));
    expect(errorOf(res)).toEqual([400, "invalid_body"]);
  });

  it.each(["0", "-1", "1.5", "abc", "2147483648", "99999999999999999999"])(
    "59. employee %s: invalid_id on every route",
    async (employeeId) => {
      for (const [name, route] of ROUTES) {
        const [method, url, body] = route({ employeeId } as never, 1);
        const res = await nothing(env, () => request(env, method, url, { body }));
        expect([name, ...errorOf(res)]).toEqual([name, 400, "invalid_id"]);
      }
    },
  );

  it.each(["2025", "abc", "", "20260"])("year=%j: invalid_year on every route", async (year) => {
    const p = await electronic(env, "Ann Online");
    for (const [name, route] of ROUTES) {
      const [method, url, body] = route(p, 1);
      const res = await nothing(env, () =>
        request(env, method, url.replace("year=2026", `year=${year}`), { body }),
      );
      expect([name, ...errorOf(res)]).toEqual([name, 400, "invalid_year"]);
    }
  });
});

describe("G. 57. no answer may be stored", () => {
  const ALL = [
    ...ROUTES,
    ["the ordinary print packet", (p: Person) => ["GET", packet(p.employeeId), undefined]],
    ["Copy D", (p: Person) => ["GET", copyD(p.employeeId), undefined]],
  ] as typeof ROUTES;
  const store = (res: Res) => [res.statusCode, res.headers["cache-control"]];

  it.each(ALL)("%s: 200, 201, 400, 401 and 403", async (_n, route) => {
    const p = await ann(env);
    // Everybody's W-2 matches for the two older routes.
    await filedThen(env, p, _n.startsWith("the ordinary") || _n === "Copy D" ? [] : [JUNE]);
    const printId = _n.startsWith("the ordinary") || _n === "Copy D" ? 1 : await printed(env, p);
    const [method, url, body] = route(p, printId);
    const send = (o: { headers?: Record<string, string>; url?: string } = {}) =>
      request(env, method, o.url ?? url, { ...(o.headers ? { headers: o.headers } : {}), body });
    const good = await send();
    expect(store(good)).toEqual([_n === "the print" ? 201 : 200, "no-store"]);
    expect(store(await send({ url: url.replace("year=2026", "year=1") }))).toEqual([
      400,
      "no-store",
    ]);
    expect(store(await send({ headers: { origin: env.admin.origin ?? "" } }))).toEqual([
      401,
      "no-store",
    ]);
    expect(store(await send({ headers: p.session }))).toEqual([403, "no-store"]);
    expect(
      store(await send({ headers: { ...env.admin, "sec-fetch-site": "cross-site" } })),
    ).toEqual([403, "no-store"]);
  });

  it("409 and 410", async () => {
    const p = await annDiffers(env);
    expect(store(await openLink(env, p, 1))).toEqual([410, "no-store"]);
    expect(store(await confirm(env, p, { revision: 9 }))).toEqual([409, "no-store"]);
    expect(store(await pdf(env, packet(p.employeeId)))).toEqual([409, "no-store"]);
    const printId = await printed(env, p);
    await given(env, p, printId, "2027-01-15");
    expect(store(await request(env, "GET", urls.details(p)))).toEqual([409, "no-store"]);
    expect(store(await markGiven(env, p, printId, "2027-01-14"))).toEqual([409, "no-store"]);
    // Copy D of a year that isn't over.
    expect(store(await pdf(env, copyD(p.employeeId, 2027)))).toEqual([409, "no-store"]);
  });

  it.each(ALL.filter(([n]) => n !== "the mark"))(
    "%s: 429 after 20 calls in a minute",
    async (_n, route) => {
      const p = await electronic(env, "Ann Online");
      const [method, url, body] = route(p, 1);
      const ip = `10.32.0.${ALL.findIndex(([n]) => n === _n) + 1}`;
      const statuses: number[] = [];
      let last: Res | undefined;
      for (let i = 0; i < 21; i += 1) {
        last = await request(env, method, url.replace("year=2026", "year=1"), { body, ip });
        statuses.push(last.statusCode);
      }
      expect(statuses).toEqual([...Array.from({ length: 20 }, () => 400), 429]);
      expect(last?.headers["cache-control"]).toBe("no-store");
    },
  );

  it.each(ALL)("%s: a failure of the server", async (_n, route) => {
    const p = await annDiffers(env);
    const [method, url, body] = route(p, await printed(env, p));
    // A table that the route has to read.
    const table = _n === "the PDF link" ? "w2_filed_figures" : "w2_furnishings";
    await env.t.pglite.exec(`ALTER TABLE ${table} RENAME TO away`);
    let res: Res;
    try {
      res = await request(env, method, url, { body });
    } finally {
      await env.t.pglite.exec(`ALTER TABLE away RENAME TO ${table}`);
    }
    expect(res.statusCode).toBe(500);
    expect(res.headers["cache-control"]).toBe("no-store");
  });
});

describe("G. 49. the database fails behind the PDF link", () => {
  it("500 with one body, whatever failed, and not the answer of an ended link", async () => {
    const p = await annDiffers(env);
    const printId = await printed(env, p);
    const bodies: unknown[] = [];
    for (const table of ["w2_filed_figures", "audit_events"]) {
      await env.t.pglite.exec(`ALTER TABLE ${table} RENAME TO away`);
      try {
        const res = await openLink(env, p, printId);
        expect([table, res.statusCode, res.headers["cache-control"]]).toEqual([
          table,
          500,
          "no-store",
        ]);
        expect(res.body).not.toMatch(/w2_|audit_events|select|relation|query|params/i);
        bodies.push(res.json());
      } finally {
        await env.t.pglite.exec(`ALTER TABLE away RENAME TO ${table}`);
      }
    }
    expect(bodies[0]).toEqual(bodies[1]);
    expect((await openLink(env, p, printId)).statusCode).toBe(200);
  });
});

describe("G. 50. a former employee", () => {
  it.each(VIAS)(
    "who downloaded other figures before: no main download, version 1 as it was, the day on paper (%s)",
    async (via) => {
      const p = await ann(env);
      await give(env, p, "employee_download");
      await goTo(env, 10);
      await addRuns(env, p, [JUNE]);
      await filedThen(env, p, [AUGUST]);
      await leaves(env, p);
      await linked(env, p, via, { corrected: true });
      await goTo(env, 16);
      expect(answer(await pdf(env, myW2(), p.session))).toEqual([409, "w2_not_available"]);
      expect(await look(await pdf(env, myW2(1), p.session))).toEqual(
        packetLook(p, { runs: [MARCH] }),
      );
      const { formerEmployeeAccess } = (await theList(env)) as unknown as {
        formerEmployeeAccess: unknown[];
      };
      expect(formerEmployeeAccess).toEqual([
        expect.objectContaining({ employeeId: p.employeeId, paperHandedOn: "2027-01-15" }),
      ]);
    },
  );
});
