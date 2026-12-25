/**
 * PAY-304 item 3, PR 2 — PUT /api/admin/company: when a changed name or
 * address needs a reason, the exact refusals, and that a refusal changes no
 * row in any table. Design section 6, every row; rulings 19, 21, 30 and 32.
 * Contract and helpers: pay-304g-harness.ts. Independent test author,
 * fail-first on 900f324; the implementer may not edit this file. Synthetic
 * data only. "guard:" = green before the change too.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type Env222, run, UNREADABLE } from "./pay-222-harness.js";
import { filingRow, mails, release } from "./pay-222-p2-pr2-harness.js";
import { EIN_B, storeCompanyEin } from "./pay-299-harness.js";
import { givenRow, put } from "./pay-299b-harness.js";
import {
  BOX,
  type BoxC,
  boot304e,
  change,
  daily,
  fileOn,
  goTo,
  hand,
  type Label,
  noAmountMoves,
  NY_RUN,
  NY_RUN_2025,
  onFile,
  onl,
  paper,
  type Person,
  reset304e,
  sqlBox,
  start,
  step,
} from "./pay-304e-harness.js";
import {
  because,
  bodyOf,
  given,
  inYear,
  marks,
  missing,
  readable,
  refuses,
  revision,
  savePage,
  savesNothing,
  X1,
} from "./pay-304g-harness.js";
import { st } from "./w2-state-oracle.js";

let env: Env222;
beforeAll(async () => {
  env = await boot304e();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset304e(env));
noAmountMoves(() => env);

const MOVE = { address: "changed" } as const;
const TYPO = { address: "wrong" } as const;
const YES = { ein: EIN_B, einChangeReason: "typed_wrong" } as const;

/** Someone who has the 2026 W-2 with what is on file. */
async function holder(): Promise<Person> {
  const pat = await paper(env, "Pat Paper");
  await hand(env, pat);
  await step(env);
  return pat;
}
const refused = (body: object) =>
  savesNothing(env, () => put(env, body as Record<string, unknown>));

describe("asked: the whole answer", () => {
  it.each([
    ["the name", "N", { name: readable(inYear()) }],
    ["the address", "B", { address: readable(inYear()) }],
    ["both", "NB", { name: readable(inYear()), address: readable(inYear()) }],
  ] as [string, Label, object][])("%s", async (_n, to, ask) => {
    await holder();
    await refuses(env, await refused(bodyOf(to)), ask);
  });

  it("the address only is sent, or only the name: the part that isn't sent isn't asked", async () => {
    await holder();
    const { address } = bodyOf("B");
    await refuses(env, await refused({ address }), { address: readable(inYear()) });
    const { legalName } = bodyOf("N");
    await refuses(env, await refused({ legalName }), { name: readable(inYear()) });
  });

  it.each([
    ["readable", undefined],
    ["missing", null],
    ["unreadable", UNREADABLE],
  ] as const)(
    "with an EIN that is %s on file: one refusal with every question, also when the EIN has its reason",
    async (status, stored) => {
      await holder();
      if (stored !== undefined) await storeCompanyEin(env, stored);
      const ask = {
        ein: { status },
        name: readable(inYear()),
        address: readable(inYear()),
      };
      const einChangeReason = status === "readable" ? "typed_wrong" : "not_on_file";
      const body = bodyOf("NB", { ein: EIN_B });
      await refuses(env, await refused(body), ask);
      await refuses(env, await refused({ ...body, einChangeReason }), ask);
      // The other way round: the name and address answered, the EIN not.
      const answers = await because(env, { name: "changed", address: "wrong" });
      await refuses(env, await refused({ ...body, ...answers }), ask);
      const res = await put(env, { ...body, einChangeReason, ...answers });
      expect([res.statusCode, res.json()]).toMatchObject([
        200,
        { einChanged: true, employerChanged: { name: true, address: true } },
      ]);
    },
  );

  it("guard: only the EIN is asked: the refusal of before, without `ask`", async () => {
    await holder();
    const body = { error: "ein_reason_required", einStatus: "readable", w2sGiven: [given()] };
    // The way of writing the name changes: no question.
    for (const to of ["A", "a"] as const) {
      const res = await refused(bodyOf(to, { ein: EIN_B }));
      expect([to, res.statusCode, res.json()]).toEqual([to, 409, body]);
    }
  });

  it("two open years, the older first, with their own counts; no state line in 2025; a filed year only in w2sGiven", async () => {
    const pat = await paper(env, "Pat Paper", [NY_RUN_2025, NY_RUN]);
    const ann = await paper(env, "Ann Other");
    await hand(env, pat, 2026);
    await hand(env, pat, 2025);
    await hand(env, ann);
    await filingRow(env, 2024, "filed");
    await step(env);
    const years = [
      inYear({ taxYear: 2025, stateLines: false }),
      inYear({ taxYear: 2026, employees: 2 }),
    ];
    const w2sGiven = [given(2024, 0, true), given(2025), given(2026, 2)];
    const res = await refused(bodyOf("NB"));
    await refuses(env, res, { name: readable(...years), address: readable(...years) }, w2sGiven);
  });

  it("ruling 32: a state line whose number was left blank counts as a state line", async () => {
    const pat = await paper(env, "Pat Paper", [run("2026-05", st("CA"), 1_234)], {
      ids: {},
      printed: { CA: null },
    });
    await release(env);
    await hand(env, pat);
    await step(env);
    await refuses(env, await refused(bodyOf("B")), { address: readable(inYear()) });
  });

  it("ruling 32: no state line on any W-2 given: false", async () => {
    const TX = run("2026-03", st("TX", "none"), 0);
    const pat = await paper(env, "Pat Paper", [TX], { ids: {}, printed: {} });
    await paper(env, "Newt First"); // a line in New York, but no W-2 yet
    await hand(env, pat);
    await step(env);
    await refuses(env, await refused(bodyOf("B")), {
      address: readable(inYear({ stateLines: false })),
    });
  });

  it("the parts can be asked for different people: only the latest W-2 of each counts", async () => {
    const [pat, quinn] = [await paper(env, "Pat Paper"), await paper(env, "Quinn Quiet")];
    for (const p of [pat, quinn]) await hand(env, p);
    await savePage(env, "B", TYPO);
    await hand(env, pat); // corrected: B; Quinn still has A
    await step(env);
    await refuses(
      env,
      await refused(bodyOf({ name: BOX.N.name, address: BOX.C.address })),
      { name: readable(inYear({ employees: 2 })), address: readable(inYear()) },
      [given(2026, 2)],
    );
    await hand(env, quinn);
    await refuses(
      env,
      await refused(bodyOf("C")),
      { address: readable(inYear({ employees: 2 })) },
      [given(2026, 2)],
    );
  });

  it("every way a W-2 is given counts, also one without figures, and each employee once", async () => {
    await onl(env, "Olga Online");
    const pat = await paper(env, "Pat Paper");
    await daily(env); // posted online for Olga
    for (const m of ["admin_print", "paper_handed"]) await givenRow(env, pat.employeeId, 2026, m);
    await step(env);
    await refuses(
      env,
      await refused(bodyOf("B")),
      { address: readable(inYear({ employees: 2 })) },
      [given(2026, 2)],
    );
  });
});

describe("W-2s that are not known", () => {
  it("only such W-2s: asked with employees 0, for either part, also when only the other one had changed", async () => {
    await holder();
    await change(env, "N"); // a rename without a reason, by the previous release
    await step(env);
    const years = readable(inYear({ employees: 0, notKnown: 1 }));
    await refuses(env, await refused(bodyOf("NB")), { address: years });
    await refuses(env, await refused(bodyOf("B")), { name: years, address: years });
    // The question can be answered.
    expect(await savePage(env, "NB", TYPO)).toMatchObject({
      employerChanged: { name: false, address: true },
    });
  });

  it("next to one that is known", async () => {
    const [pat, quinn] = [await paper(env, "Pat Paper"), await paper(env, "Quinn Quiet")];
    await hand(env, pat);
    await change(env, "B");
    await hand(env, quinn);
    await step(env);
    await refuses(env, await refused(bodyOf("C")), { address: readable(inYear({ notKnown: 1 })) }, [
      given(2026, 2),
    ]);
  });
});

describe("no address on the W-2s given out", () => {
  beforeEach(async () => {
    await sqlBox(env, BOX.none);
    await holder();
  });
  it("was: missing; 'changed' is refused, 'wrong' is saved", async () => {
    const ask = { address: missing(inYear()) };
    await refuses(env, await refused(bodyOf("B")), ask);
    await refuses(env, await refused(bodyOf("B", await because(env, MOVE))), ask);
    const res = await put(env, bodyOf("B", await because(env, TYPO)));
    expect(res.statusCode, res.body).toBe(200);
    expect(await marks(env)).toEqual([TYPO]);
  });
  it("the name changes too: 'changed' is fine for the name", async () => {
    const ask = { name: readable(inYear()), address: missing(inYear()) };
    const both = { name: "changed", address: "changed" };
    await refuses(env, await refused(bodyOf("NB", await because(env, both))), ask);
    await savePage(env, "NB", { name: "changed", address: "wrong" });
  });
  it("ruling 52: a save that sends no address is refused as long as none is on file, whatever it changes", async () => {
    for (const address of [null, { ...BOX.A.address, zip: "" }]) {
      await env.t.pglite.query("UPDATE company SET address = $1::jsonb", [JSON.stringify(address)]);
      for (const body of [
        { legalName: BOX.N.name },
        { legalName: BOX.N.name, ...(await because(env, { name: "changed" })) },
        { legalName: BOX.A.name, ...YES },
        { legalName: BOX.A.name },
      ]) {
        const res = await refused(body);
        expect([res.statusCode, res.json()]).toEqual([
          409,
          { error: "company_address_incomplete", message: X1 },
        ]);
      }
    }
  });
  it("on file is an address without a city, which prints as none: missing too", async () => {
    await env.t.pglite.query("UPDATE company SET address = $1::jsonb", [
      JSON.stringify({ ...BOX.A.address, city: undefined }),
    ]);
    await refuses(env, await refused(bodyOf("A")), { address: missing(inYear()) });
  });
});

describe("the answers", () => {
  it("some are missing: refused with every question again", async () => {
    await holder();
    const ask = { name: readable(inYear()), address: readable(inYear()) };
    for (const some of [{}, { name: "wrong" }, { address: "changed" }]) {
      await refuses(env, await refused(bodyOf("NB", await because(env, some))), ask);
    }
  });

  it("all are there: saved, with the profile of after the save", async () => {
    await holder();
    const reasons = { name: "changed", address: "wrong" };
    const res = await put(env, bodyOf("NB", await because(env, reasons)));
    expect([res.statusCode, res.json()]).toEqual([
      200,
      {
        company: {
          id: env.companyId,
          legalName: BOX.NB.name,
          einMasked: "••••0001",
          address: BOX.NB.address,
          einStatus: "readable",
          w2sGiven: [given()],
        },
        einChanged: false,
        employerChanged: { name: true, address: true },
      },
    ]);
    expect(await onFile(env)).toEqual({ legalName: BOX.NB.name, address: BOX.NB.address });
  });

  it("two admins: an answer about the old value isn't used for the one that is on file now", async () => {
    const pat = await holder();
    const mine = bodyOf("B", await because(env, TYPO));
    await savePage(env, "C", TYPO); // the other admin
    await hand(env, pat); // and Pat gets the new value
    await refuses(env, await refused(mine), { address: readable(inYear()) });
    // Read again and answered: saved.
    const res = await put(env, bodyOf("B", await because(env, MOVE)));
    expect(res.statusCode, res.body).toBe(200);
    expect(await marks(env)).toEqual([TYPO, MOVE]);
  });

  it("two admins, and nothing is left to ask: three nulls, nothing saved; saved again without an answer", async () => {
    await holder();
    const mine = bodyOf("B", await because(env, TYPO));
    await savePage(env, "C", TYPO); // the other admin; nobody has C
    await refuses(env, await refused(mine), {});
    const res = await put(env, bodyOf("B"));
    expect(res.statusCode, res.body).toBe(200);
  });

  it("the same answer sent twice, because the first 200 was lost: three nulls, and the save is there once", async () => {
    await holder();
    const body = bodyOf("NB", {
      ...(await because(env, { name: "wrong", address: "changed" })),
      ...YES,
    });
    expect((await put(env, body)).statusCode).toBe(200);
    await step(env);
    await refuses(env, await refused(body), {});
    expect(await onFile(env)).toEqual({ legalName: BOX.NB.name, address: BOX.NB.address });
    expect(await marks(env)).toHaveLength(1);
  });

  it.each([
    ["older", -1],
    ["newer", 1],
  ])("a revision that is %s than the log: refused, also with every answer", async (_n, by) => {
    const pat = await paper(env, "Pat Paper");
    await sqlBox(env, BOX.C);
    await change(env, "A"); // so the newest id is not 0
    await hand(env, pat);
    await step(env);
    const newest = await revision(env);
    const body = bodyOf("B", { employerChange: { revision: newest + by, ...TYPO } });
    await refuses(env, await refused(body), { address: readable(inYear()) });
  });
});

describe("not asked: saved at once, and a reason that isn't needed is not recorded", () => {
  /** Without a reason; then the other way round with reasons nobody asked for. */
  async function goesThrough(to: Label | BoxC, back: Label, mark: unknown): Promise<void> {
    expect(await savePage(env, to)).toMatchObject({ einChanged: false });
    const extra = await because(env, { name: "wrong", address: "wrong" });
    const res = await put(env, bodyOf(back, extra));
    expect(res.statusCode, res.body).toBe(200);
    expect(await marks(env)).toEqual([mark, mark]);
  }

  it("guard: no W-2 was given out", async () => {
    await paper(env, "Pat Paper");
    await goesThrough("NB", "A", "none");
  });
  it("every year with a W-2 given is filed", async () => {
    await goTo(env, "2027-01-06T11:00:00Z");
    await holder();
    await fileOn(env, "2027-01-06");
    await goesThrough("NB", "A", {});
  });
  it("nobody's latest W-2 shows the old value", async () => {
    await holder();
    await savePage(env, "B", MOVE);
    await savePage(env, "C");
    await savePage(env, "B");
    expect(await marks(env)).toEqual([MOVE, {}, {}]);
  });
  it("only the way of writing it changes", async () => {
    await holder();
    await goesThrough("a", "A", {});
  });
  it("guard: the name and address on file are sent again", async () => {
    await holder();
    await goesThrough("A", "A", "none");
  });

  it("only one part needs a reason: the other one isn't recorded", async () => {
    await holder();
    const res = await put(
      env,
      bodyOf("B", await because(env, { name: "wrong", address: "changed" })),
    );
    expect(res.statusCode, res.body).toBe(200);
    expect(await marks(env)).toEqual([MOVE]);
  });

  it.each([
    ["nothing", "A", { name: false, address: false }],
    ["the name", "N", { name: true, address: false }],
    ["the address", "B", { name: false, address: true }],
    ["only the way of writing", "a", { name: false, address: false }],
  ] as [string, Label, object][])("employerChanged: %s", async (_n, to, employerChanged) => {
    expect(await savePage(env, to)).toMatchObject({ employerChanged });
  });
});

describe("ruling 19: an address made empty or incomplete", () => {
  const full = BOX.B.address;
  const { line2: _2, ...noLine2 } = full;
  const INCOMPLETE = [
    ["no line 1", { ...full, line1: "" }],
    ["no city", { ...full, city: "" }],
    ["no state", { ...full, state: "" }],
    ["no ZIP", { ...full, zip: "" }],
    ["no country", { ...full, country: "" }],
    ["only spaces", { ...full, city: "   " }],
    ["a field that isn't there", { ...full, zip: undefined }],
    ["nothing at all", { line1: "", city: "", state: "", zip: "", country: "" }],
  ] as [string, object][];

  it.each(INCOMPLETE)(
    "%s: refused with its own answer, whatever else is sent",
    async (_n, address) => {
      await holder();
      const legalName = BOX.A.name;
      for (const more of [
        {},
        YES,
        { legalName: BOX.N.name },
        await because(env, { address: "wrong" }),
      ]) {
        const res = await refused({ legalName, address, ...more });
        expect([res.statusCode, res.json()]).toEqual([
          409,
          { error: "company_address_incomplete", message: X1 },
        ]);
      }
    },
  );

  it("guard: without line 2 it is complete", async () => {
    await start(env);
    const res = await put(env, { legalName: BOX.A.name, address: { ...noLine2, line2: "" } });
    expect(res.statusCode, res.body).toBe(200);
  });

  it.each(["no W-2 was given out", "the year is filed"])(
    "guard: %s: an empty field is an invalid body, as before",
    async (when) => {
      await goTo(env, "2027-01-06T11:00:00Z");
      if (when === "the year is filed") {
        await holder();
        await fileOn(env, "2027-01-06");
      } else {
        await paper(env, "Pat Paper");
        await start(env);
      }
      const res = await refused({ legalName: BOX.A.name, address: { ...full, city: "" } });
      expect([res.statusCode, (res.json() as { error: string }).error]).toEqual([
        400,
        "invalid_body",
      ]);
    },
  );
});

it.each(["no W-2 was given out", "the year is filed"])(
  "guard: ruling 52, %s: a name can be saved without an address on file",
  async (when) => {
    await goTo(env, "2027-01-06T11:00:00Z");
    await sqlBox(env, BOX.none);
    if (when === "the year is filed") {
      await holder();
      await fileOn(env, "2027-01-06");
    } else {
      await paper(env, "Pat Paper");
      await start(env);
    }
    const res = await put(env, { legalName: BOX.N.name });
    expect(res.statusCode, res.body).toBe(200);
  },
);

describe("employerChange is not what it must be: 400, nothing saved, the value isn't repeated", () => {
  it.each([
    ["a text", "wrong"],
    ["null", null],
    ["a list", ["wrong"]],
    ["'not sure'", { revision: 0, address: "not_sure" }],
    ["another word", { revision: 0, name: "Synthetic Word" }],
    ["null as a reason", { revision: 0, address: null }],
    ["no revision", { address: "wrong" }],
    ["a revision as text", { revision: "0", address: "wrong" }],
    ["a revision with a fraction", { revision: 0.5, address: "wrong" }],
    ["a negative revision", { revision: -1, address: "wrong" }],
    ["one more key", { revision: 0, address: "wrong", ein: "wrong" }],
  ])("%s", async (_n, employerChange) => {
    await holder();
    for (const to of ["B", "A"] as const) {
      const res = await refused(bodyOf(to, { employerChange }));
      const { error, details } = res.json() as { error: string; details: { path: unknown[] }[] };
      expect([to, res.statusCode, error]).toEqual([to, 400, "invalid_body"]);
      expect(details.map((d) => d.path[0])).toEqual(details.map(() => "employerChange"));
      expect(res.body).not.toMatch(/Synthetic Word|Moved Road/);
    }
  });
});

it("guard: a request from another site is refused", async () => {
  await holder();
  const res = await savesNothing(env, () =>
    put(env, bodyOf("B"), { "sec-fetch-site": "cross-site" }),
  );
  expect([res.statusCode, res.json()]).toEqual([403, { error: "cross_site" }]);
});

it("a refusal sends no mail about the new contact address; the save does, once", async () => {
  const olga = await onl(env, "Olga Online");
  await daily(env);
  await env.t.pglite.exec("UPDATE company SET w2_contact_address = NULL");
  const sent = async () => (await mails(env, olga.userId as string, "w2_contact_changed")).length;
  const n = await sent();
  await refuses(env, await refused(bodyOf("B")), { address: readable(inYear()) });
  await savePage(env, "B", TYPO);
  expect(await sent()).toBe(n + 1);
});
