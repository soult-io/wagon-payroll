/**
 * PAY-317 M1, tests 10 to 16 — what "print as filed" and "mark as given"
 * store, and what the copy shows afterwards: the figures, name, SSN, EIN and
 * state numbers of the filing, and the employee's address on the day of the
 * print (rulings L2, B5, S1).
 * Independent test author, fail-first; contract, amounts and days in
 * pay-317-harness.ts. The implementer may not edit this file. Synthetic data
 * only. "inserted" = the copy is put in the database by the contract's
 * payloads, so these run without the new routes.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CA_ID, run } from "./pay-222-harness.js";
import { caRun, typeNumber } from "./pay-222-p2-pr2-harness.js";
import { digits, EIN_A, EIN_B } from "./pay-299-harness.js";
import { typo } from "./pay-299b-harness.js";
import { sealed } from "./pay-291-harness.js";
import { goTo, JUNE, type Person, voidPay } from "./pay-316-harness.js";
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
  GIVEN,
  given,
  HOME,
  linesOf,
  linked,
  look,
  type Look,
  mailingAt,
  NAME_NEW,
  openLink,
  packetLook,
  pat,
  PLACES,
  PRINTED,
  printed,
  reset317,
  said,
  SSN_NEW,
  typeMailing,
  typeSsn,
  versionCopyD,
  VIAS,
} from "./pay-317-harness.js";
import { type FxRun, st } from "./w2-state-oracle.js";

let env: Env317;
beforeAll(async () => {
  env = await boot317();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset317(env));

const CA_ASK = askOf({ lines: true });

interface Stored {
  hash_version: number;
  boxes_hash: string;
  figures: unknown;
  box15_ciphertexts: unknown;
}
const filedRow = async (p: Person): Promise<Stored> => {
  const { rows } = await env.t.pglite.query<Stored>(
    `SELECT hash_version, boxes_hash, figures, box15_ciphertexts FROM w2_filed_figures
      WHERE employee_id = $1 ORDER BY revision LIMIT 1`,
    [p.employeeId],
  );
  return rows[0] as Stored;
};
/** The three places show this copy, and Copy D of its version does too. */
async function showsEverywhere(p: Person, want: Look, online = true): Promise<void> {
  for (const [place, open] of Object.entries(PLACES)) {
    if (!online && place === "the own download") continue;
    expect(await look(await open(env, p)), place).toEqual(packetLook(p, want));
  }
  expect(await look(await versionCopyD(env, p)), "Copy D").toEqual(copyDLook(p, want));
}

describe("B. what is recorded", () => {
  it("10. the copy is the filed row, dated noon of the day it was handed over; one event each", async () => {
    const p = await ann(env, [caRun()]);
    await typeNumber(env);
    await filedThen(env, p);
    const printId = await printed(env, p, { ask: [...CA_ASK].reverse() });
    await goTo(env, 18);
    await given(env, p, printId, "2027-01-16");

    const filed = await filedRow(p);
    expect(filed.box15_ciphertexts, "California's number is in the filing").toMatchObject({
      CA: expect.any(String),
    });
    const copies = await env.t.pglite.query<Record<string, unknown>>(
      `SELECT id, tax_year, hash_version, boxes_hash, corrected, method,
              to_char(furnished_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS') AS furnished,
              to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS') AS created
         FROM w2_furnishings WHERE employee_id = $1`,
      [p.employeeId],
    );
    expect(copies.rows).toEqual([
      {
        id: expect.any(Number),
        tax_year: 2026,
        hash_version: filed.hash_version,
        boxes_hash: filed.boxes_hash,
        corrected: false,
        method: "paper_handed",
        furnished: "2027-01-16 11:00:00",
        created: "2027-01-18 11:00:00",
      },
    ]);
    const frozen = await env.t.pglite.query<Stored & { source: string }>(
      `SELECT hash_version, boxes_hash, figures, box15_ciphertexts, source
         FROM w2_furnished_figures WHERE employee_id = $1`,
      [p.employeeId],
    );
    expect(frozen.rows).toEqual([{ ...filed, source: "furnishing" }]);

    const common = {
      id: expect.any(Number),
      actor_id: env.admins.a,
      entity: "employee",
      entity_id: String(p.employeeId),
      before: null,
    };
    expect(await events(env, PRINTED)).toEqual([
      {
        ...common,
        id: printId,
        after: {
          taxYear: 2026,
          revision: 1,
          corrected: false,
          addressAsOf: "2027-01-15",
          confirmed: CA_ASK,
          textVersion: 1,
        },
      },
    ]);
    expect(await events(env, GIVEN)).toEqual([
      {
        ...common,
        after: {
          taxYear: 2026,
          revision: 1,
          furnishingId: copies.rows[0]?.id,
          printId,
          handedOn: "2027-01-16",
          confirmed: ["copies_as_filed"],
          textVersion: 1,
        },
      },
    ]);
  });

  it("10. the print alone records no copy", async () => {
    const p = await annDiffers(env);
    const printId = await printed(env, p);
    expect((await openLink(env, p, printId)).statusCode).toBe(200);
    const { rows } = await env.t.pglite.query(
      "SELECT 1 FROM w2_furnishings UNION ALL SELECT 1 FROM w2_furnished_figures",
    );
    expect(rows).toEqual([]);
  });
});

describe("B. what the copy shows", () => {
  it("11. name, SSN and EIN changed after the filing: the print shows the ones as filed", async () => {
    const p = await ann(env);
    await filedThen(env, p);
    await approved(env, p, "legal_name", NAME_NEW);
    await approved(env, p, "tax_id", SSN_NEW);
    await typo(env, EIN_B);
    const printId = await printed(env, p);
    expect(await look(await openLink(env, p, printId))).toEqual(packetLook(p));
  });

  it.each(VIAS)(
    "11. the same on the reprint, her own download and Copy D of that version (%s)",
    async (via) => {
      const p = await ann(env);
      await filedThen(env, p);
      await approved(env, p, "legal_name", NAME_NEW);
      await approved(env, p, "tax_id", SSN_NEW);
      await typo(env, EIN_B);
      await linked(env, p, via);
      await showsEverywhere(p, {});
    },
  );

  it.each(VIAS)(
    "12. the pay is the filed one again, but the name and SSN changed after the mark: still as filed (%s)",
    async (via) => {
      const p = await annDiffers(env);
      await linked(env, p, via);
      await goTo(env, 16);
      await voidPay(env, p, JUNE);
      await approved(env, p, "legal_name", NAME_NEW);
      await typeSsn(env, p, SSN_NEW);
      await showsEverywhere(p, {});
    },
  );

  it.each(VIAS)(
    "13. California's number as filed prints and keeps its ciphertext, although another one is on file now (%s)",
    async (via) => {
      const p = await ann(env, [caRun()]);
      await typeNumber(env);
      await filedThen(env, p);
      const ct = sealed(env as never, "11223344");
      await env.t.pglite.query("UPDATE company_state_ids SET state_id = $1", [ct]);
      await linked(env, p, via, { ask: CA_ASK });
      const { rows } = await env.t.pglite.query<{ b: unknown }>(
        "SELECT box15_ciphertexts AS b FROM w2_furnished_figures WHERE employee_id = $1",
        [p.employeeId],
      );
      expect(rows).toEqual([{ b: (await filedRow(p)).box15_ciphertexts }]);
      await showsEverywhere(p, { runs: [caRun()], numbers: { CA: CA_ID } });
    },
  );

  // Box 16 by hand: CA 5,123.47, NC 2,000.00, IL 3,000.00; box 17: 187.31, 45.00, 148.50.
  const NC_RUN = run("2026-04", st("NC"), 4_500, { grossCents: 200_000 });
  const IL_RUN = run("2026-05", st("IL"), 14_850, { grossCents: 300_000 });
  const NUMBERS = { CA: CA_ID, NC: "600123456", IL: digits(EIN_A) };
  it.each([
    ["two states on two rows", [caRun(), NC_RUN]],
    ["three states on two forms", [caRun(), NC_RUN, IL_RUN]],
  ] as [string, FxRun[]][])("14. %s: every line and form as filed", async (_n, runs) => {
    const p = await ann(env, runs);
    await typeNumber(env);
    await typeNumber(env, NUMBERS.NC, "NC");
    await filedThen(env, p);
    const printId = await printed(env, p, { ask: CA_ASK });
    const want = { runs, numbers: NUMBERS };
    expect(await look(await openLink(env, p, printId))).toEqual(packetLook(p, want));
    await given(env, p, printId, "2027-01-15");
    await showsEverywhere(p, want);
  });

  it("15. a mailing address from the 13th is on the print of the 15th, without a mark", async () => {
    const p = await annDiffers(env);
    const box = mailingAt("13 Post Lane");
    await goTo(env, 13);
    await typeMailing(env, p, box);
    await goTo(env, 15);
    const res = await details(env, p);
    expect(said(res)).toEqual([
      200,
      expect.objectContaining({ employeeAddress: box, corrected: false }),
    ]);
    const printId = await printed(env, p);
    expect(await look(await openLink(env, p, printId))).toEqual(
      packetLook(p, { address: linesOf(box) }),
    );
  });

  it.each(VIAS)(
    "15. a move on the 20th: the copy keeps the address of the 15th (%s)",
    async (via) => {
      const p = await annDiffers(env);
      const box = mailingAt("13 Post Lane");
      await goTo(env, 13);
      await typeMailing(env, p, box);
      await goTo(env, 15);
      await linked(env, p, via);
      await goTo(env, 20);
      await typeMailing(env, p, mailingAt("20 Later Lane"));
      await goTo(env, 21);
      await showsEverywhere(p, { address: linesOf(box) });
    },
  );

  it("16. no mailing address: the home address", async () => {
    const p = await pat(env);
    await filedThen(env, p);
    const printId = await printed(env, p);
    expect(await look(await openLink(env, p, printId))).toEqual(packetLook(p, { address: HOME }));
  });

  it("16. no address at all: it prints with box f empty", async () => {
    const p = await pat(env);
    await env.t.pglite.query("UPDATE employees SET address = NULL WHERE id = $1", [p.employeeId]);
    await filedThen(env, p);
    const res = await details(env, p);
    expect(said(res)).toEqual([200, expect.objectContaining({ employeeAddress: null })]);
    const printId = await printed(env, p);
    expect(await look(await openLink(env, p, printId))).toEqual(packetLook(p, { address: [] }));
  });
});
