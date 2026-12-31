/**
 * PAY-317 M1, contract section 12 (R1, R2, R3, R5) and 10.4 — a copy recorded as
 * filed keeps the address it was printed with (the paper the employee holds);
 * a character the form can't print stops it before anything is written; and a
 * W-2 that nobody may print as today's isn't called corrected or owed.
 * Independent test author, fail-first; contract, amounts and days in
 * pay-317-harness.ts. The implementer may not edit this file. Synthetic data
 * only. "inserted" = the copy is put in the database by the contract's
 * payloads. "guard:" = green before the change too.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { encryptAddress } from "../src/crypto/address-encryption.js";
import { consoleOf } from "./pay-222-p2-pr1-harness.js";
import { EIN_B } from "./pay-299-harness.js";
import { setClock } from "./pay-299b-harness.js";
import { BOX, type BoxC, save, sqlBox } from "./pay-304e-harness.js";
import {
  answer,
  download,
  fileEinNotRecorded,
  fileIt,
  give,
  goTo,
  addRuns,
  JUNE,
  MARCH,
  mark,
  type Person,
  print,
  withdraw,
} from "./pay-316-harness.js";
import {
  ann,
  annDiffers,
  approved,
  askOf,
  boot317,
  copyDLook,
  details,
  type Env317,
  events,
  filedThen,
  given,
  HOME,
  linesOf,
  linked,
  look,
  type Mailing,
  mailingAt,
  NAME_NEW,
  nothing,
  offered,
  openLink,
  packetLook,
  pat,
  PLACES,
  PRINTED,
  printed,
  refusesBoth,
  REPRINTED,
  request,
  type Res,
  reset317,
  said,
  SSN_NEW,
  typeMailing,
  typeSsn,
  versionCopyD,
  VIAS,
} from "./pay-317-harness.js";
import { differing, entry, has, HOWS, posts, rowOf } from "./pay-317-i-harness.js";

const logs: string[] = [];
let env: Env317;
beforeAll(async () => {
  env = await boot317(logs);
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset317(env));

// ------------------------------------------------------------------ R1

/** The employee asks for another address from `from` on, and the owner approves it now. */
async function backdated(
  p: Person,
  to: Mailing,
  from: string,
  requestType: "mailing_address" | "address" = "mailing_address",
): Promise<void> {
  const asked = await request(env, "POST", "/api/change-requests", {
    headers: p.session,
    body: { requestType, payload: to, effectiveFrom: from },
  });
  expect(asked.statusCode, asked.body).toBe(201);
  const { publicId } = (asked.json() as { request: { publicId: string } }).request;
  const res = await request(env, "POST", `/api/change-requests/${publicId}/approve`, {
    body: { effectiveFromOverride: from },
  });
  expect(res.statusCode, res.body).toBe(200);
}
const later = () => setClock(env, "2027-01-15T15:00:00Z");
/** The reprint, her own download and Copy D of the version show these lines in box f. */
async function keeps(p: Person, address: readonly string[], when: string): Promise<void> {
  for (const [place, open] of Object.entries(PLACES)) {
    expect(await look(await open(env, p)), `${when}: ${place}`).toEqual(packetLook(p, { address }));
  }
  expect(await look(await versionCopyD(env, p)), `${when}: Copy D`).toEqual(
    copyDLook(p, { address }),
  );
}

describe("R1. the copy keeps the address it was printed with", () => {
  const BEFORE = mailingAt("13 Post Lane");
  const SAME_DAY = mailingAt("15 Evening Road");
  const BACK = mailingAt("10 Backdated Street");

  /** Her first mailing address of all (none) or the one of the 13th, then the 15th at noon. */
  const START = [
    [
      "she had a mailing address",
      async (p: Person) => {
        await goTo(env, 13);
        await typeMailing(env, p, BEFORE);
        await goTo(env, 15);
      },
      linesOf(BEFORE),
    ],
    ["she had only a home address", async () => undefined, HOME],
  ] as [string, (p: Person) => Promise<void>, string[]][];

  it.each(START)(
    "%s; another one is saved after the print: the PDF link",
    async (_n, start, was) => {
      const p = await annDiffers(env);
      await start(p);
      const printId = await printed(env, p);
      await later();
      await typeMailing(env, p, SAME_DAY);
      expect(await look(await openLink(env, p, printId))).toEqual(packetLook(p, { address: was }));
      await setClock(env, "2027-01-15T16:00:00Z");
      await backdated(p, BACK, "2027-01-10");
      expect(await look(await openLink(env, p, printId))).toEqual(packetLook(p, { address: was }));
    },
  );

  describe.each(START)("%s", (_s, start, was) => {
    it.each(VIAS)("one saved later that day, and a backdated one on the 20th (%s)", async (via) => {
      const p = await annDiffers(env);
      await start(p);
      await linked(env, p, via);
      await later();
      await typeMailing(env, p, SAME_DAY);
      await keeps(p, was, "the same day");
      await goTo(env, 20);
      await backdated(p, BACK, "2027-01-10");
      await keeps(p, was, "after the backdated one");
    });
  });

  it.each(VIAS)(
    "a backdated home address on the 20th, without a mailing address (%s)",
    async (via) => {
      const p = await annDiffers(env);
      await linked(env, p, via);
      await goTo(env, 20);
      await backdated(p, BACK, "2027-01-10", "address");
      await keeps(p, HOME, "after the backdated one");
    },
  );

  it.each(VIAS)(
    "guard: a backdated one that was approved before the print counts (%s)",
    async (via) => {
      const p = await annDiffers(env);
      await setClock(env, "2027-01-15T09:00:00Z");
      await backdated(p, BACK, "2027-01-10");
      await goTo(env, 15);
      await linked(env, p, via);
      await keeps(p, linesOf(BACK), "after the print");
    },
  );

  it.each(VIAS)(
    "guard: one from the 20th on, approved before the print, doesn't (%s)",
    async (via) => {
      const p = await annDiffers(env);
      await backdated(p, SAME_DAY, "2027-01-20");
      await later();
      await linked(env, p, via);
      await goTo(env, 21);
      await keeps(p, HOME, "once it is in effect");
    },
  );
});

// ------------------------------------------------------------------ R5

describe("R5. confirmed again on the same day: the dialog and the PDF agree", () => {
  const NEW = mailingAt("15 Evening Road");

  /** Box f as the dialog shows it. */
  async function dialogAddress(p: Person): Promise<string[]> {
    const res = await details(env, p);
    expect(res.statusCode, res.body).toBe(200);
    return linesOf((res.json() as { employeeAddress: Mailing }).employeeAddress);
  }
  const linkShows = async (p: Person, printId: number, address: readonly string[]) =>
    expect(await look(await openLink(env, p, printId))).toEqual(packetLook(p, { address }));

  /** Printed at noon with the home address, and again after another one was saved at four. */
  async function twoPrints(p: Person): Promise<[number, number]> {
    const first = await printed(env, p);
    await later();
    await typeMailing(env, p, NEW);
    return [first, await printed(env, p)];
  }

  it("a new address in between: a second print with it; the first keeps its own", async () => {
    const p = await annDiffers(env);
    const [first, second] = await twoPrints(p);
    expect(second).not.toBe(first);
    expect(await dialogAddress(p)).toEqual(linesOf(NEW));
    await linkShows(p, second, linesOf(NEW));
    await linkShows(p, first, HOME);
    // Nothing changed since the second one.
    expect(await printed(env, p)).toBe(second);
    expect((await events(env, PRINTED, p)).map((e) => e.id)).toEqual([first, second]);
  });

  it("a new home address in between, without a mailing address: the same", async () => {
    const p = await annDiffers(env);
    const first = await printed(env, p);
    await later();
    await backdated(p, NEW, "2027-01-15", "address");
    const second = await printed(env, p);
    expect(second).not.toBe(first);
    expect(await dialogAddress(p)).toEqual(linesOf(NEW));
    await linkShows(p, second, linesOf(NEW));
    await linkShows(p, first, HOME);
  });

  it.each([
    ["first", 0, HOME],
    ["second", 1, linesOf(NEW)],
  ] as const)(
    "the %s print is recorded: the copy keeps that address",
    async (_n, which, address) => {
      const p = await annDiffers(env);
      const prints = await twoPrints(p);
      await given(env, p, prints[which], "2027-01-15");
      await keeps(p, address, "the same day");
      await goTo(env, 21);
      await keeps(p, address, "later");
    },
  );

  it("the earliest day stays that of the first print", async () => {
    const p = await annDiffers(env);
    await printed(env, p);
    await goTo(env, 20);
    const before = await printed(env, p);
    await setClock(env, "2027-01-20T15:00:00Z");
    await typeMailing(env, p, NEW);
    const after = await printed(env, p);
    expect(after).not.toBe(before);
    expect((await offered(env, p))?.print).toEqual({
      id: after,
      on: "2027-01-20",
      earliest: "2027-01-15",
      corrected: false,
    });
    await given(env, p, after, "2027-01-16");
  });

  it("an address from the 20th on, approved in between: every print shows the one in effect", async () => {
    const p = await annDiffers(env);
    const first = await printed(env, p);
    await later();
    await backdated(p, NEW, "2027-01-20");
    // Whether that makes a new print is left open; the paper is the same.
    const second = await printed(env, p);
    expect(await dialogAddress(p)).toEqual(HOME);
    for (const printId of [first, second]) await linkShows(p, printId, HOME);
  });

  describe("box c is not known, so the owner confirms the one on file", () => {
    const EMPLOYER_ASK = askOf({ employer: true });
    /** NB, spelled in another way: no real change. */
    const RESPELLED = { ...BOX.NB, name: BOX.NB.name.toUpperCase() };

    async function notKnown(): Promise<Person> {
      const p = await ann(env);
      await goTo(env, 7);
      await save(env, "B", { address: "changed" });
      await goTo(env, 8);
      await sqlBox(env, BOX.NB);
      await filedThen(env, p);
      return p;
    }
    const showsBox = async (p: Person, printId: number, box: BoxC) =>
      expect(await look(await openLink(env, p, printId))).toEqual(packetLook(p, { box }));

    it("the name is spelled in another way in between: a second print with it", async () => {
      const p = await notKnown();
      const first = await printed(env, p, { ask: EMPLOYER_ASK });
      await later();
      await save(env, RESPELLED);
      const second = await printed(env, p, { ask: EMPLOYER_ASK });
      expect(second).not.toBe(first);
      expect(said(await details(env, p))).toEqual([
        200,
        expect.objectContaining({ employer: RESPELLED }),
      ]);
      await showsBox(p, second, RESPELLED);
      await showsBox(p, first, BOX.NB);
      expect(await printed(env, p, { ask: EMPLOYER_ASK })).toBe(second);
      await given(env, p, first, "2027-01-15");
      expect(await look(await print(env, p))).toEqual(packetLook(p, { box: BOX.NB }));
    });

    it("the business gets another name in between: no second print; the first keeps its own", async () => {
      const p = await notKnown();
      const first = await printed(env, p, { ask: EMPLOYER_ASK });
      await later();
      await save(env, "C", { name: "changed", address: "changed" });
      await refusesBoth(env, p, { error: "w2_employer_not_known" }, EMPLOYER_ASK);
      await showsBox(p, first, BOX.NB);
    });
  });
});

// ------------------------------------------------------------------ R2

/** The log and the console while `fn` runs. */
async function heard(fn: () => Promise<unknown>): Promise<string[]> {
  const from = logs.length;
  const lines = await consoleOf(fn);
  expect(logs.length, "the log is captured").toBeGreaterThan(from);
  return [...logs.slice(from), ...lines];
}

describe("R2. a linked copy with a character the form can't print", () => {
  /** Neither route prints it or writes anything, and the character is nowhere. */
  async function refusedQuietly(p: Person): Promise<void> {
    const answers: Res[] = [];
    const lines = await heard(async () => {
      answers.push((await nothing(env, () => print(env, p))) as unknown as Res);
      answers.push((await nothing(env, () => download(env, p))) as unknown as Res);
    });
    // An employee's answer never has a list of issues, not even an empty one.
    expect(answers.map(said)).toEqual([
      [409, { error: "w2_not_ready", issues: [] }],
      [409, { error: "w2_not_ready" }],
    ]);
    expect(await events(env, REPRINTED, p)).toEqual([]);
    const all = [...answers.map((a) => a.body), ...lines].join("\n");
    expect(all).not.toMatch(/Ł|ź|\\u0141|0x0?141|WinAnsi/i);
  }

  it.each(VIAS)("in the home address, changed past the app since (%s)", async (via) => {
    const p = await annDiffers(env);
    await linked(env, p, via);
    const address = { ...mailingAt("1 Łódź Street") };
    // No request and no event tell when it changed, so it is the only home address known.
    await env.t.pglite.query("UPDATE employees SET address = $1::jsonb WHERE id = $2", [
      JSON.stringify(encryptAddress(address, env.t.config.encryptionKey)),
      p.employeeId,
    ]);
    await refusedQuietly(p);
  });

  it("in the name as filed (inserted)", async () => {
    const p = await ann(env, [MARCH], "Ann Łukasik");
    await filedThen(env, p);
    await linked(env, p, "inserted");
    await refusedQuietly(p);
  });

  it("in the business name as filed (inserted)", async () => {
    await sqlBox(env, { name: "Łódź Fixture Inc", address: BOX.A.address });
    const p = await ann(env);
    await filedThen(env, p);
    await linked(env, p, "inserted");
    await refusedQuietly(p);
  });
});

// ------------------------------------------------------------------ R3

describe("R3. nobody is owed a copy that can't be printed", () => {
  const SETTLED = { corrected: false, correctionToFurnish: false };
  const OWED = { corrected: true, correctionToFurnish: true };
  const HAD = [
    [
      "on paper, only a print was opened",
      async () => {
        const p = await pat(env);
        await give(env, p, "admin_print");
        return p;
      },
    ],
    [
      "on paper, she only downloaded it before she withdrew",
      async () => {
        const p = await ann(env);
        await give(env, p, "employee_download");
        await withdraw(env, p);
        return p;
      },
    ],
    [
      "electronic, she only downloaded it",
      async () => {
        const p = await ann(env);
        await give(env, p, "employee_download");
        return p;
      },
    ],
  ] as [string, () => Promise<Person>][];

  it.each(HAD)(
    "%s, and the amount changed after the filing: not corrected, not owed",
    async (_n, had) => {
      const p = await had();
      await filedThen(env, p);
      expect(await rowOf(env, p)).toMatchObject({ ...SETTLED, filedMismatch: "differs" });
    },
  );

  describe("and the EIN as filed is not recorded (A3)", () => {
    const NOT_RECORDED = { filedMismatch: "ein_not_recorded" };
    async function refusedOrdinary(p: Person): Promise<void> {
      for (const act of [print, mark]) {
        expect(answer(await nothing(env, () => act(env, p)))).toEqual([409, "w2_not_as_filed"]);
      }
    }

    it.each(HAD)("%s, and the amount changed after the filing: neither", async (_n, had) => {
      const p = await had();
      await filedThen(env, p, [JUNE], fileEinNotRecorded);
      expect(await rowOf(env, p)).toMatchObject({ ...SETTLED, ...NOT_RECORDED });
      await refusedOrdinary(p);
    });

    // The copy shows 5,123.47; after JUNE the packet shows 6,123.47, so it is a corrected one.
    const FILED_AS_NOW = HAD.flatMap(([n, had]) => [
      [n, "the amount changed only before the filing", had, [JUNE], true] as const,
      [n, "no amount changed", had, [], false] as const,
    ]);
    it.each(FILED_AS_NOW)("%s, and %s: as the packet", async (n, _c, had, before, corrected) => {
      const p = await had();
      await addRuns(env, p, before);
      await filedThen(env, p, [], fileEinNotRecorded);
      const row = await rowOf(env, p);
      if (n.startsWith("electronic")) {
        expect(row).toMatchObject({ ...SETTLED, ...NOT_RECORDED });
        await refusedOrdinary(p);
        return;
      }
      expect(row).toMatchObject({ ...(corrected ? OWED : SETTLED), ...NOT_RECORDED });
      const l = { runs: [MARCH, ...before], ein: EIN_B, corrected };
      expect(await look(await print(env, p))).toEqual(packetLook(p, l));
      const res = await mark(env, p);
      expect([res.statusCode, res.json()]).toEqual([200, { furnished: "paper", corrected }]);
    });

    it.each(HOWS)(
      "guard: she was given it %s, and the amount changed after the filing: both stay",
      async (how) => {
        const p = await has(env, how);
        await filedThen(env, p, [JUNE], fileEinNotRecorded);
        expect(await rowOf(env, p)).toMatchObject({ ...OWED, ...NOT_RECORDED });
        await refusedOrdinary(p);
      },
    );
  });
});

// ------------------------------------------------------------------ 10.4, `has`

describe("10.4. a copy that was posted after the filing", () => {
  const CHANGES = [
    ["the name", (p: Person) => approved(env, p, "legal_name", NAME_NEW)],
    ["the SSN", (p: Person) => typeSsn(env, p, SSN_NEW)],
  ] as [string, (p: Person) => Promise<void>][];

  it.each(CHANGES)(
    "%s changed between the filing and the posting: unknown, not the filed one",
    async (_n, change) => {
      const p = await ann(env);
      await fileIt(env);
      await goTo(env, 13);
      await change(p);
      await posts(env, 14);
      await addRuns(env, p, [JUNE]);
      expect(await differing(env, p)).toEqual(entry(p, "unknown", { changedAfter: true }));
    },
  );

  it.each(CHANGES)("%s changed only after the posting: the filed one", async (_n, change) => {
    const p = await ann(env);
    await fileIt(env);
    await posts(env, 13);
    await goTo(env, 14);
    await change(p);
    await addRuns(env, p, [JUNE]);
    expect(await differing(env, p)).toEqual(entry(p, "filed"));
  });
});
