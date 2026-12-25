/**
 * PAY-304 item 3, PR 1 — design section 8 and test classes (d), (f) and (g):
 * state numbers held, released or left blank together with a change of box c;
 * the notices, a former employee and a late consent; Forms 941 and 940; and
 * the deposits. Contract and helpers: pay-304e-harness.ts. Independent test
 * author, fail-first on bfd303a; the implementer may not edit this file.
 * Synthetic data only. "guard:" = green before the change too.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { dailyTick } from "../src/payroll/scheduler.js";
import { inviteAndOnboard, login, sessionHeader, TEST_PASSWORD } from "./flow-helpers.js";
import { type Env222, hold, holdMail, run, visible } from "./pay-222-harness.js";
import { advanceClock, consoleOf } from "./pay-222-p2-pr1-harness.js";
import {
  CA_ID,
  ciphertext,
  corruptNumber,
  pdf,
  postRelease,
  release,
  removeNumber,
  typeNumber,
} from "./pay-222-p2-pr2-harness.js";
import { digits, EIN_A, myW2 } from "./pay-299-harness.js";
import { saveEin } from "./pay-299b-harness.js";
import { fileAnswered, form, rowsOf } from "./pay-304b-harness.js";
import {
  BOX,
  boot304e,
  change,
  changedMails,
  daily,
  given,
  goTo,
  hand,
  join,
  listed,
  newBaseline,
  noAmountMoves,
  NY_RUN,
  onl,
  paper,
  type Person,
  prints,
  type Reasons,
  reset304e,
  save,
  stands,
  step,
  w3Prints,
} from "./pay-304e-harness.js";
import { consentViaApi } from "./w2-consent-fixture.js";
import { createEmployee, insertRuns, list, setEin } from "./w2-state-harness.js";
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
const CA_RUN = run("2026-05", st("CA"), 1_234);

it.each([
  ["a move: it stands", MOVE, "A", false],
  ["a wrong address: corrected", TYPO, "B CORRECTED", true],
] as const)(
  "New York and Illinois on the EIN, %s; the W-3 has the new address",
  async (_n, why, holds, owed) => {
    const runs = [NY_RUN, run("2026-04", st("IL"), 7_700)];
    const pat = await paper(env, "Pat Paper", runs, {
      ids: { IL: { source: "ein_default" }, NY: { source: "ein_default" } },
      printed: { IL: digits(EIN_A), NY: digits(EIN_A) },
    });
    await hand(env, pat);
    await change(env, "B", why);
    await daily(env);
    expect((await listed(env, pat)).owed).toBe(owed);
    expect(await prints(env, "packet", pat)).toBe(holds);
    expect(await prints(env, "version 1", pat)).toBe("A");
    expect(await w3Prints(env)).toBe("B");
  },
);

describe("a California number", () => {
  /** Someone with a California line who got the W-2 with the number on it. */
  async function holder(): Promise<Person> {
    await typeNumber(env);
    const pat = await paper(env, "Pat Paper", [CA_RUN], {
      ids: { CA: { source: "entered", ct: await ciphertext(env) } },
      printed: { CA: CA_ID },
    });
    await hand(env, pat);
    return pat;
  }
  const shownOn = async () =>
    ((await list(env, 2026)).json as unknown as { stateNumberGiven: unknown }).stateNumberGiven;
  const warned = async (): Promise<string> => {
    await env.t.pglite.exec("DELETE FROM email_outbox WHERE event_type = 'w2_hold_warning'");
    await (await hold()).sendW2HoldWarnings(env.deps, { today: "2027-01-20" });
    return (await holdMail(env)).map((m) => visible(m.bodyHtml)).join("\n");
  };

  it.each([
    ["guard: nothing changed", null],
    ["a move", MOVE],
    ["only another way of writing it", {}],
  ] as [string, Reasons | null][])(
    "%s, then the number is removed and left blank: box c alone is not 'something else changed'; the W-2 with the number stands",
    async (_n, why) => {
      const pat = await holder();
      const newt = await paper(env, "Newt First", [CA_RUN], { printed: { CA: null }, ids: {} });
      await newBaseline(env);
      if (why !== null) await change(env, "address" in why ? "B" : "a", why);
      await removeNumber(env);
      const entry = { state: "CA", employeeId: pat.employeeId, otherChange: false };
      expect(await shownOn()).toEqual([entry]);
      const res = await postRelease(env);
      expect([res.statusCode, res.json()]).toEqual([201, { released: 1, stillHeld: 0 }]);
      await daily(env);
      expect(await shownOn()).toEqual([entry]);
      expect(await listed(env, pat)).toEqual(stands());
      const mail = await warned();
      expect([mail.includes("Newt First"), mail.includes("Pat Paper")]).toEqual([true, false]);
      expect(await prints(env, "packet", pat)).toBe("A"); // with the number
      expect((await given(env, pat)).length).toBe(2);
      const now = why === null ? "A" : "address" in why ? "B" : "a";
      expect(await prints(env, "packet", newt)).toBe(now); // without
      expect(await w3Prints(env, { CA: null })).toBe(now);
    },
  );

  it("a move, then the saved number can't be read any more: box c alone is not 'something else changed' here either", async () => {
    const pat = await holder();
    await change(env, "B", MOVE);
    await corruptNumber(env);
    const entry = { state: "CA", employeeId: pat.employeeId, otherChange: false };
    expect(await shownOn()).toEqual([entry]);
    expect((await listed(env, pat)).blocked).toBe(true);
    await release(env);
    await daily(env);
    expect(await shownOn()).toEqual([entry]);
    expect(await listed(env, pat)).toEqual(stands());
    expect(await prints(env, "packet", pat)).toBe("A");
  });

  it("a wrong address, then the number is removed: something else did change, and the corrected copy has no number", async () => {
    const pat = await holder();
    await change(env, "B", TYPO);
    await removeNumber(env);
    expect(await shownOn()).toEqual([
      { state: "CA", employeeId: pat.employeeId, otherChange: true },
    ]);
    await release(env);
    await daily(env);
    expect((await listed(env, pat)).owed).toBe(true);
    pat.printed = { CA: null };
    expect(await prints(env, "packet", pat)).toBe("B CORRECTED");
    pat.printed = { CA: CA_ID };
    expect(await prints(env, "version 1", pat)).toBe("A");
  });

  it("not known (a change without a reason), then the number is removed: the W-2 stands, and nothing is called changed", async () => {
    const pat = await holder();
    await change(env, "B");
    await removeNumber(env);
    expect(await shownOn()).toEqual([
      { state: "CA", employeeId: pat.employeeId, otherChange: false },
    ]);
    await paper(env, "Newt First", [CA_RUN], { printed: { CA: null }, ids: {} });
    await newBaseline(env);
    await release(env);
    await daily(env);
    expect(await listed(env, pat)).toEqual(stands(true));
    expect(await prints(env, "packet", pat)).toBe("B"); // with the number they have
  });

  it("given with the number left blank, then a move, then the number: the first stands, the number makes a corrected copy", async () => {
    const pat = await paper(env, "Pat Paper", [CA_RUN], { ids: {}, printed: { CA: null } });
    await release(env);
    expect(await hand(env, pat)).toBe("A");
    await change(env, "B", MOVE);
    await daily(env);
    expect(await listed(env, pat)).toEqual(stands());
    expect(await prints(env, "packet", pat)).toBe("A");
    await typeNumber(env);
    await daily(env);
    expect((await listed(env, pat)).owed).toBe(true);
    pat.printed = { CA: CA_ID };
    expect(await prints(env, "packet", pat)).toBe("B CORRECTED");
  });
});

it("filed with New York's number left blank (the owner's answer), then a rename: the filed name, still blank", async () => {
  const day = (d: number) => goTo(env, `2027-01-${String(d).padStart(2, "0")}T11:00:00Z`);
  await setEin(env, null);
  await day(6);
  const pat = await paper(env, "Pat Paper", [NY_RUN], { printed: { NY: null } });
  await day(10);
  await saveEin(env, EIN_A, "not_on_file");
  await day(12);
  await fileAnswered(env, [pat], { ein: "on_file", box15: { NY: "blank" } });
  await change(env, "NB", { name: "changed", address: "wrong" });
  await daily(env);
  for (const place of ["copy D", "packet"] as const) {
    expect([place, await prints(env, place, pat)]).toEqual([place, "A"]);
  }
  expect(await w3Prints(env)).toBe("A");
});

describe("who gets which W-2", () => {
  it("a former employee: after a move the W-2 as given; after a mistake nothing until the corrected one is posted", async () => {
    const olga = await onl(env, "Olga Online");
    await daily(env);
    await env.t.pglite.query(
      "UPDATE employees SET status = 'terminated', termination_date = '2026-12-31' WHERE id = $1",
      [olga.employeeId],
    );
    await change(env, "B", MOVE);
    expect(await prints(env, "download", olga)).toBe("A");
    await change(env, "A", {});
    await change(env, "C", TYPO);
    const early = await pdf(env, myW2(), olga.session);
    expect([early.statusCode, early.json()]).toEqual([409, { error: "w2_not_available" }]);
    await daily(env);
    expect(await prints(env, "download", olga)).toBe("C CORRECTED");
    expect(await prints(env, "my version 1", olga)).toBe("A");
    expect(await changedMails(env, olga)).toBe(1);
  });

  it("someone who agrees to online W-2s after a move gets the W-2 they had on paper", async () => {
    advanceClock();
    const email = "pay304e-late@example.com";
    const { userId } = await inviteAndOnboard(env.t, { email, name: "Lara Late" });
    const employeeId = await createEmployee(env, "Lara Late", { userId });
    await insertRuns(env, employeeId, [NY_RUN]);
    advanceClock();
    const session = sessionHeader((await login(env.t, email, TEST_PASSWORD)).sessionCookie);
    const lara = join({ employeeId, name: "Lara Late", runs: [NY_RUN], userId, session });
    await step(env);
    await daily(env); // the year's notice went out, on paper for her
    await hand(env, lara);
    await change(env, "B", MOVE);
    const res = await consentViaApi(env.t, session);
    expect(res.statusCode, res.body).toBe(200);
    expect((await given(env, lara)).at(-1)).toBe("portal_notice no key");
    expect(await prints(env, "download", lara)).toBe("A");
    await daily(env);
    expect([await listed(env, lara), await changedMails(env, lara)]).toEqual([stands(), 0]);
  });

  it("a first posting after a move: the new address, no CORRECTED, one mail that it is ready", async () => {
    await change(env, "B", MOVE);
    const olga = await onl(env, "Olga Online");
    await newBaseline(env);
    await daily(env);
    await daily(env);
    expect(await given(env, olga)).toEqual(["portal_notice B"]);
    expect(await prints(env, "download", olga)).toBe("B");
    expect(await listed(env, olga)).toEqual(stands());
    expect(await changedMails(env, olga)).toBe(0);
  });
});

it("Forms 941 and 940 print the name on file today, whatever the W-2s show (ruling 7)", async () => {
  const pat = await paper(env, "Pat Paper");
  await hand(env, pat);
  await change(env, "NB", { name: "changed", address: "changed" });
  await daily(env);
  const { rows } = await env.t.pglite.query<{ id: number; f: string }>(
    `SELECT id, form_type AS f FROM tax_filings
      WHERE year = 2026 AND (form_type = '940' OR (form_type = '941' AND quarter = 1)) ORDER BY 2`,
  );
  for (const { id, f } of rows) {
    const { pages } = await form(env, `/api/admin/tax-filings/${id}/${f}-pdf`);
    const text = pages.flat().join("\n");
    expect([f, text.includes(BOX.NB.name), text.includes(BOX.A.name)]).toEqual([f, true, false]);
    expect([f, text.includes("22 Moved Road")]).toEqual([f, true]);
  }
  expect(rows).toHaveLength(2);
  expect(await prints(env, "packet", pat)).toBe("A");
});

it("the whole daily job after every kind of save: pending, overdue and deposited rows stay", async () => {
  const olga = await onl(env, "Olga Online");
  const now = () => new Date();
  const tick = async () => {
    await step(env);
    const lines = await consoleOf(() => dailyTick(env.deps, { now: now() }));
    expect(lines.filter((l) => /fail(ed|ure)?\b(?!"?:\s*0)/i.test(l))).toEqual([]);
  };
  const deposits = async () => rowsOf(env, "tax_deposits", ["updated_at"]);
  await tick(); // the job's own rows for these wages
  await tick();
  await newBaseline(env);
  const before = await deposits();
  const kinds = new Set(before.map((r) => (JSON.parse(r) as { status: string }).status));
  expect([...kinds].sort()).toEqual(expect.arrayContaining(["deposited", "overdue"]));
  const saves: [keyof typeof BOX, Reasons | undefined][] = [
    ["B", MOVE],
    ["NB", { name: "wrong" }],
    ["a", {}],
    ["C", undefined],
  ];
  for (const [to, reasons] of saves) {
    await step(env);
    await save(env, to, reasons);
    await tick();
    expect([to, await deposits()]).toEqual([to, before]);
  }
  // Renamed by mistake: one corrected copy with what was on file that day.
  expect(await given(env, olga)).toEqual(["portal_notice no key", "portal_notice NB CORRECTED"]);
});
