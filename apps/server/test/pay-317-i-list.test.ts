/**
 * PAY-317 M1, tests 77 to 82 — what the W-2 list says about somebody who has a
 * W-2 while the W-2 of now differs from the filing (contract 10.4, decision
 * P4): which copy they have, whether its notice bounced, and what can still be
 * printed or marked. Ruling F1: never claim that a copy was the filed one when
 * that isn't known.
 * Independent test author, fail-first; helpers in pay-317-i-harness.ts,
 * amounts and days in pay-317-harness.ts. The implementer may not edit this
 * file. Synthetic data only.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ADDRESS, setPii, SSN, UNREADABLE } from "./pay-222-harness.js";
import { EIN_B, givePaper } from "./pay-299-harness.js";
import { typo } from "./pay-299b-harness.js";
import { type Label, type Reasons, save } from "./pay-304e-harness.js";
import {
  addRuns,
  answer,
  download,
  fileIt,
  give,
  goTo,
  JUNE,
  MARCH,
  mark,
  type Person,
  print,
  voidPay,
} from "./pay-316-harness.js";
import {
  ann,
  approved,
  AUGUST,
  boot317,
  type Env317,
  leaves,
  linked,
  NAME_NEW,
  nothing,
  pastGuard,
  reset317,
  SSN_NEW,
  typeSsn,
  VIAS,
} from "./pay-317-harness.js";
import {
  bounce,
  differing,
  entry,
  has,
  insertGiven,
  lists,
  posts,
  thenFiled,
} from "./pay-317-i-harness.js";

let env: Env317;
beforeAll(async () => {
  env = await boot317();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset317(env));

const BOTH = [MARCH, JUNE];
const downloads = async (p: Person, day: number) => {
  await goTo(env, day);
  expect((await download(env, p)).statusCode).toBe(200);
};

describe("I. 77. which copy she has, when no notice bounced", () => {
  it.each(["on paper", "online"] as const)("the filed figures, %s: filed", async (how) => {
    const p = await has(env, how);
    await thenFiled(env, p);
    expect(await differing(env, p)).toEqual(entry(p, "filed"));
  });

  it("other amounts from before the filing: different_before", async () => {
    const p = await has(env, "on paper");
    await goTo(env, 10);
    await addRuns(env, p, [JUNE]);
    await thenFiled(env, p, [AUGUST]);
    expect(await differing(env, p)).toEqual(entry(p, "different_before"));
  });

  it("a download with other figures and then a paper copy with the filed ones: filed", async () => {
    const p = await ann(env);
    await downloads(p, 7);
    await addRuns(env, p, [JUNE]);
    await goTo(env, 8);
    await givePaper(env, p.employeeId);
    await thenFiled(env, p, [AUGUST]);
    expect(await differing(env, p)).toEqual(entry(p, "filed"));
  });

  it.each([
    ["the name", (p: Person) => approved(env, p, "legal_name", NAME_NEW)],
    ["the SSN", (p: Person) => typeSsn(env, p, SSN_NEW)],
  ])("%s changed between the copy and the filing: different_before", async (_n, change) => {
    const p = await has(env, "on paper");
    await goTo(env, 10);
    await change(p);
    await thenFiled(env, p);
    expect(await differing(env, p)).toEqual(entry(p, "different_before"));
  });

  it("its stored figures are damaged: unknown", async () => {
    const p = await has(env, "on paper");
    await goTo(env, 10);
    await addRuns(env, p, [JUNE]);
    await thenFiled(env, p, [AUGUST]);
    await pastGuard(
      env,
      "w2_furnished_figures",
      "UPDATE w2_furnished_figures SET figures = jsonb_set(figures, '{box1Cents}', '1')",
    );
    expect(await differing(env, p)).toEqual(entry(p, "unknown"));
  });

  it.each([
    ["the business has a new name since", "N", { name: "changed" }],
    ["the business name changed and nobody recorded why", "N", undefined],
  ] as [string, Label, Reasons | undefined][])("%s: unknown", async (_n, to, reasons) => {
    const p = await has(env, "on paper");
    await goTo(env, 9);
    await save(env, to, reasons);
    await thenFiled(env, p);
    expect(await differing(env, p)).toEqual(entry(p, "unknown"));
  });
});

describe("I. 78. the notice of the posting bounced", () => {
  const bounced = { bounced: true };

  it("she has nothing else: no copy is known", async () => {
    const p = await has(env, "online");
    await bounce(env, p);
    await thenFiled(env, p);
    expect(await differing(env, p)).toEqual(entry(p, null, bounced));
  });

  it("she downloaded other figures before: different_before", async () => {
    const p = await ann(env);
    await downloads(p, 7);
    await addRuns(env, p, [JUNE]);
    await posts(env, 8);
    await bounce(env, p);
    await thenFiled(env, p, [AUGUST]);
    expect(await differing(env, p)).toEqual(entry(p, "different_before", bounced));
  });

  it("she downloaded the filed figures before: filed", async () => {
    const p = await ann(env);
    await downloads(p, 7);
    await posts(env, 8);
    await bounce(env, p);
    await thenFiled(env, p);
    expect(await differing(env, p)).toEqual(entry(p, "filed", bounced));
  });

  it("an older posting arrived, the corrected one bounced: the older one counts", async () => {
    const p = await has(env, "online");
    await goTo(env, 9);
    await addRuns(env, p, [JUNE]);
    await posts(env, 9);
    await bounce(env, p);
    await thenFiled(env, p, [AUGUST]);
    expect(await differing(env, p)).toEqual(entry(p, "different_before", bounced));
  });

  it("she got it on paper after that: not bounced any more", async () => {
    const p = await has(env, "online");
    await bounce(env, p);
    await goTo(env, 9);
    await givePaper(env, p.employeeId);
    await thenFiled(env, p);
    expect(await differing(env, p)).toEqual(entry(p, "filed"));
  });
});

describe("I. 79. whom a notice didn't reach, and whether the packet can be printed", () => {
  const named = async (p: Person) =>
    (await lists(env)).undeliveredNotices.filter((e) => e.employeeId === p.employeeId);
  async function bouncedAnn(later = [JUNE]): Promise<Person> {
    const p = await has(env, "online");
    await bounce(env, p);
    await thenFiled(env, p, later);
    return p;
  }
  const line = (p: Person, canPrint: boolean) => ({
    employeeId: p.employeeId,
    legalName: p.name,
    failedOn: "2027-01-08",
    canPrint,
  });

  it("another amount since the filing: it can't, and trying changes nothing", async () => {
    const p = await bouncedAnn();
    expect(await named(p)).toEqual([line(p, false)]);
    expect(answer(await nothing(env, () => print(env, p)))).toEqual([409, "w2_not_as_filed"]);
    expect(await named(p)).toEqual([line(p, false)]);
  });

  it("the W-2 matches the filing: it can", async () => {
    const p = await bouncedAnn([]);
    expect(await named(p)).toEqual([line(p, true)]);
  });

  it("the W-2 is on hold: it can't", async () => {
    const p = await bouncedAnn([]);
    await setPii(env, p.employeeId, { taxId: UNREADABLE });
    expect(await named(p)).toEqual([line(p, false)]);
  });

  it("all her pay was voided: it can't", async () => {
    const p = await bouncedAnn([]);
    await voidPay(env, p);
    expect(await named(p)).toEqual([line(p, false)]);
  });
});

describe("I. 80. the packet is exactly the copy she has", () => {
  /** Her paper copy of the 9th has the EIN that was corrected after the filing date. */
  async function newEin(): Promise<Person> {
    const p = await ann(env);
    await goTo(env, 9);
    await typo(env, EIN_B);
    await give(env, p, "paper_handed", 9);
    await thenFiled(env, p, [], (e) => fileIt(e, 8));
    return p;
  }
  const canReprint = async (p: Person) => (await differing(env, p))?.canReprint;

  it("nothing changed: yes", async () => {
    expect(await canReprint(await newEin())).toBe(true);
  });

  it.each([
    ["the name", (p: Person) => approved(env, p, "legal_name", NAME_NEW)],
    ["the SSN", (p: Person) => typeSsn(env, p, SSN_NEW)],
  ])("%s changed since: no", async (_n, change) => {
    const p = await newEin();
    await change(p);
    expect(await canReprint(p)).toBe(false);
  });

  it("an older print with other figures would put CORRECTED on it: no", async () => {
    const p = await ann(env);
    await thenFiled(env, p);
    const on = "2027-01-14";
    await insertGiven(env, p, { runs: [MARCH, AUGUST], method: "admin_print", on });
    await insertGiven(env, p, { runs: BOTH, method: "paper_handed", on });
    expect(await differing(env, p)).toEqual(entry(p, "unknown"));
  });
});

describe("I. 81. a former employee, and whether the mark is possible", () => {
  const says = async (p: Person) =>
    (await lists(env)).formerEmployeeAccess.map((e) => [
      e.employeeId === p.employeeId,
      e.canMarkPaper,
    ]);
  async function formerAnn(later = [JUNE]): Promise<Person> {
    const p = await has(env, "online");
    await thenFiled(env, p, later);
    await leaves(env, p);
    return p;
  }

  it("her W-2 is the one she has: it is", async () => {
    const p = await formerAnn([]);
    expect(await says(p)).toEqual([[true, true]]);
    expect((await mark(env, p)).statusCode).toBe(200);
  });

  it("another amount since the filing: it isn't, and the route refuses", async () => {
    const p = await formerAnn();
    expect(await says(p)).toEqual([[true, false]]);
    expect(answer(await nothing(env, () => mark(env, p)))).toEqual([409, "w2_not_as_filed"]);
  });

  it("her W-2 is on hold: it isn't", async () => {
    const p = await formerAnn([]);
    await setPii(env, p.employeeId, { taxId: UNREADABLE });
    expect(await says(p)).toEqual([[true, false]]);
  });

  it.each(VIAS)("the copy as filed is recorded already: it isn't (%s)", async (via) => {
    const p = await ann(env);
    await give(env, p, "employee_download");
    await thenFiled(env, p);
    await leaves(env, p);
    await linked(env, p, via);
    expect(await says(p)).toEqual([[true, false]]);
  });

  it("the year isn't filed: it is, also with another amount", async () => {
    const p = await has(env, "online");
    await goTo(env, 10);
    await addRuns(env, p, [JUNE]);
    await leaves(env, p, "2027-01-10");
    expect(await says(p)).toEqual([[true, true]]);
  });
});

describe("I. 82. what the new fields hold", () => {
  it("ids, codes and yes or no; sorted by employee; nobody on hold or without a W-2", async () => {
    const people: Person[] = [];
    for (const name of ["Zoe Last", "Amy First", "Hal Held", "Vic Voided"]) {
      people.push(await ann(env, [MARCH], name));
    }
    await goTo(env, 8);
    for (const p of people) await givePaper(env, p.employeeId);
    await fileIt(env);
    await goTo(env, 14);
    for (const p of people) await addRuns(env, p, [JUNE]);
    const [zoe, amy, hal, vic] = people as [Person, Person, Person, Person];
    await setPii(env, hal.employeeId, { taxId: UNREADABLE });
    await voidPay(env, vic);
    const { givenDiffers } = await lists(env);
    expect(givenDiffers).toEqual([entry(zoe, "filed"), entry(amy, "filed")]);
    const text = JSON.stringify(givenDiffers);
    for (const secret of [SSN, "5123", "6123", "Zoe", ADDRESS.line1, "00-000", "enc:v1"]) {
      expect(text).not.toContain(secret);
    }
    expect(text).not.toMatch(/[0-9a-f]{64}/);
  });

  it("empty while nobody differs", async () => {
    const p = await has(env, "on paper");
    await thenFiled(env, p, []);
    expect((await lists(env)).givenDiffers).toEqual([]);
  });
});
