/**
 * PAY-316 PR 2 — the pages with the real server behind them: who the note and
 * the email name, an employee who left electronic delivery (G5), a saved copy
 * that can't be read (G1), and what an employee can tell. Also names with
 * markup, and what mails and log lines may not show (contract C8; test 6).
 * payroll-calc-auditor, fail-first on cd998872; helpers in pay-316-pr2-*.ts.
 * The implementer may not edit this file. Synthetic data only. "guard:" =
 * green before the change too.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  ADDRESS,
  type Env222,
  hold,
  mailToA,
  readablePii,
  setPii,
  SSN,
  UNREADABLE,
  visible,
} from "./pay-222-harness.js";
import { consoleOf } from "./pay-222-p2-pr1-harness.js";
import {
  caRun,
  copyD,
  pdf,
  release,
  removeNumber,
  typeNumber,
  w3Url,
} from "./pay-222-p2-pr2-harness.js";
import { clearMail, mailFails, mailWorks } from "./pay-295-harness.js";
import { digits, EIN_A, EIN_B } from "./pay-299-harness.js";
import { filingId, postFile } from "./pay-299b-harness.js";
import {
  addRuns,
  electronic,
  fileIt,
  type Give,
  give,
  goTo,
  JUNE,
  MARCH,
  notSent,
  onPaper,
  type Person,
  reset316,
  voidPay,
  withdraw,
} from "./pay-316-harness.js";
import {
  DANA,
  emailParts,
  LEE,
  lost,
  notReady,
  noteText,
  PENDING,
  ROW,
  SAM,
  type Situation,
  who,
} from "./pay-316-pr2-copy.js";
import { cells, FILING_PAGE, noteOf, PAYSLIPS_PAGE, tags } from "./pay-316-pr2-fixtures.js";
import { bodyOfMail, bootAdmins, mailsOfA, make, send } from "./pay-316-pr2-harness.js";
import {
  all,
  byId,
  byTestId,
  type El,
  openPages,
  type Page,
  type Pages,
  pressable,
  text,
} from "./pay-316-pr2-page.js";

import { T121, T123 } from "./pay-317-o-page-copy.js";
import { T1, T5, T6, T88 } from "./pay-317-page-copy.js";
import { showsOnly } from "./pay-317-page-driver.js";

const logs: string[] = [];
let env: Env222;
let pages: Pages;
beforeAll(async () => {
  pages = await openPages();
  env = await bootAdmins(logs);
}, 180_000);
afterAll(async () => {
  await pages.close();
  await env.close();
});
beforeEach(async () => reset316(env));

/** The page asks the real server, as `headers`. */
async function live(file: string, headers: Record<string, string>, params = {}): Promise<Page> {
  return pages.show(file, {
    params,
    fetch: async (path, { method, body }) => {
      const res = await env.t.app.inject({
        method: method as "GET",
        url: path,
        headers: { ...headers, ...(body && { "content-type": "application/json" }) },
        ...(body && { payload: body }),
      });
      return { status: res.statusCode, body: res.json() as unknown };
    },
  });
}
const filingPage = async (): Promise<Page> =>
  live(FILING_PAGE, env.admin, { id: String(await filingId(env)) });
const DAY = "2027-01-25";

describe("the note and the email name the same people, for the same reasons", () => {
  const CASES: [string, Situation][] = [
    ["not in the filing, Recompute is safe", { people: who("not_in_filing", LEE), safe: true }],
    [
      "three people, two reasons, one without a W-2 now",
      {
        people: [
          ...who("ein_not_recorded", DANA),
          ...who("not_in_filing", LEE),
          ...lost("ein_not_recorded", SAM),
        ],
      },
    ],
    ["a name with markup", { people: who("differs", `Zoë <b>O"Neil</b> & <script>x()</script>`) }],
  ];
  it.each(CASES)("%s", async (_n, s) => {
    await make(env, s);
    await clearMail(env);
    await goTo(env, DAY);
    expect(text(noteOf(await filingPage()))).toBe(noteText({ ...s, own: true }, "before"));
    await send(env, DAY);
    const [mail] = await mailsOfA(env);
    expect(bodyOfMail(mail?.bodyHtml ?? "")).toBe(emailParts(s, "before").join(" "));
    expect(mail?.bodyHtml).not.toMatch(/<script|<b>O"/i);
  });
});

describe("R2-1: Lee isn't in the filing, and neither is somebody the note doesn't name", () => {
  const S: Situation = { people: who("not_in_filing", LEE), safe: false };
  /** Both the page and the email name Lee alone, and say not to use Recompute. */
  async function notRecompute(): Promise<void> {
    await clearMail(env);
    await goTo(env, DAY);
    expect(text(noteOf(await filingPage()))).toBe(noteText({ ...S, own: true }, "before"));
    await send(env, DAY);
    const [mail] = await mailsOfA(env);
    const body = bodyOfMail(mail?.bodyHtml ?? "");
    expect(body).toBe(emailParts(S, "before").join(" "));
    expect(body).toContain(PENDING.F5_NOT_SAFE(true));
  }

  it("an employee on paper", async () => {
    const lee = await electronic(env, LEE, []);
    const newt = await onPaper(env, "Newt Paper", []);
    await onPaper(env, "Pat Paper");
    await fileIt(env);
    await goTo(env, 14);
    for (const p of [lee, newt]) await addRuns(env, p, [MARCH]);
    await notRecompute();
  });

  it("an employee who was given a W-2", async () => {
    const lee = await electronic(env, LEE, []);
    const gil = await electronic(env, "Gil Given");
    await onPaper(env, "Pat Paper");
    await give(env, gil, "paper_handed");
    await voidPay(env, gil);
    await fileIt(env);
    await goTo(env, 14);
    for (const p of [lee, gil]) await addRuns(env, p, [MARCH]);
    await notRecompute();
  });
});

describe("G5: Ann's W-2 changed after the filing, then she left electronic delivery", () => {
  const LEAVES: [string, (p: Person) => Promise<unknown>][] = [
    ["withdrew her consent", (p) => withdraw(env, p)],
    [
      "left the company",
      (p) =>
        env.t.pglite.query(
          "UPDATE employees SET status = 'terminated', termination_date = '2027-01-20' WHERE id = $1",
          [p.employeeId],
        ),
    ],
  ];
  describe.each(LEAVES)("she %s", (_n, leave) => {
    it.each([
      ["printed before the change", true],
      ["never given a W-2", false],
    ])("%s: a paper row with the warning first; no note, no email", async (_m, printed) => {
      const ann = await electronic(env, "Ann Online");
      await readablePii(env, ann.employeeId);
      if (printed) await give(env, ann, "admin_print");
      await fileIt(env);
      await goTo(env, 14);
      await addRuns(env, ann, [JUNE]);
      expect(await notSent(env)).toHaveLength(1);
      await goTo(env, 20);
      await leave(ann);
      expect(await notSent(env)).toEqual([]);

      const p = await filingPage();
      expect(noteOf(p)).toBeUndefined();
      const c = cells(p, "Ann Online");
      expect(tags(c.Delivery)[0]).toEqual(["paper", "secondary"]);
      expect(text(c.Delivery)).not.toContain(ROW.tag);
      // PAY-317 (R3): a W-2 that differs from the filing is neither corrected nor owed, printed or not.
      // So it is printed as it was filed, not as it is now, or their own copies are recorded.
      showsOnly(c.Documents, [
        T88,
        PENDING.PAPER_D.slice(T88.length).trim(),
        T5,
        T1,
        T123("Ann Online"),
        T121,
        "Download Copy D",
        T6,
      ]);

      await clearMail(env);
      await send(env, DAY);
      expect(await mailsOfA(env)).toEqual([]);
    });
  });
});

describe("G1: the copy in force that was saved of Ann's W-2 can't be read", () => {
  /** The copy shows California's number, which is blank now, so the copy stays her W-2. */
  async function damaged(how: Give, filed: boolean): Promise<Person> {
    const ann = await electronic(env, "Ann Online", [caRun()]);
    await typeNumber(env);
    await give(env, ann, how);
    await removeNumber(env);
    await mailFails(env, ann.userId, "w2_available");
    await release(env);
    await mailWorks(env);
    if (filed) await fileIt(env);
    await env.t.pglite.exec(`
      ALTER TABLE w2_furnished_figures DISABLE TRIGGER USER;
      UPDATE w2_furnished_figures SET figures = jsonb_set(figures, '{box1Cents}', '1');
      ALTER TABLE w2_furnished_figures ENABLE TRIGGER USER;`);
    await goTo(env, DAY);
    await clearMail(env);
    return ann;
  }
  const YEARS: [string, boolean][] = [
    ["filed", true],
    ["not filed", false],
  ];

  it.each(YEARS)(
    "printed, the year is %s: on hold on the page, with one reason, and Copy D (R2-3)",
    async (_n, filed) => {
      const ann = await damaged("admin_print", filed);
      const p = await filingPage();
      const c = cells(p, "Ann Online");
      expect(tags(c.Checks).map(([label]) => label)).toContain(PENDING.HOLD_TAG);
      expect(text(c.Documents)).toContain("On hold – see above");
      expect(text(c.Documents)).not.toMatch(/Print|Mark given/);
      expect(pressable(c.Documents as El, "Download Copy D")).toHaveLength(2);
      expect((await pdf(env, copyD(ann.employeeId))).statusCode).toBe(200);
      const items = all(p.root, (e) => e.tag === "li").map(text);
      expect(items.filter((t) => t.includes(PENDING.HOLD_TEXT("Ann Online")))).toHaveLength(1);
      expect(noteOf(p)).toBeUndefined();
    },
  );

  it.each(YEARS)("printed, the year is %s: the hold warning names her", async (_n, filed) => {
    await damaged("admin_print", filed);
    await (await hold()).sendW2HoldWarnings(env.deps, { today: DAY });
    const shown = visible((await mailToA(env)).bodyHtml);
    expect(shown).toContain(`Ann Online: ${PENDING.HOLD_TEXT("Ann Online")}`);
  });

  describe("W5: the year is not filed: only her own W-2 is on hold", () => {
    it("the page offers the W-3 and Mark as filed, and says nothing else", async () => {
      await damaged("admin_print", false);
      const p = await filingPage();
      const [mark] = pressable(p.root, "Mark as filed");
      expect(mark?.props.disabled).toBe(false);
      expect(byTestId(p.root, "mark-filed-held")).toBeUndefined();
      expect(pressable(p.root, "Download W-3 (records copy)")).toHaveLength(2);
      expect(text(p.root)).not.toMatch(
        /can't download the W-3|record this filing once|Don't file yet|don't file yet|W-2s on hold/,
      );
      expect(tags(cells(p, "Ann Online").Checks).map(([label]) => label)).toContain(
        PENDING.HOLD_TAG,
      );
    });

    it("guard: the W-3 can be downloaded, and the year marked filed with the figures of now", async () => {
      const ann = await damaged("admin_print", false);
      expect((await pdf(env, w3Url())).statusCode).toBe(200);
      const res = await postFile(env, await filingId(env), "2027-01-12");
      expect(res.statusCode, res.body).toBe(200);
      const { rows } = await env.t.pglite.query(
        "SELECT figures->>'box1Cents' AS box1 FROM w2_filed_figures WHERE employee_id = $1",
        [ann.employeeId],
      );
      expect(rows).toEqual([{ box1: "512347" }]); // the damaged copy says 1
    });
  });

  it("she has the W-2 (posted): on hold on the page, but nobody waits for one", async () => {
    await damaged("portal_notice", true);
    const p = await filingPage();
    expect(tags(cells(p, "Ann Online").Checks)).toContainEqual([PENDING.HOLD_TAG, "danger"]);
    await (await hold()).sendW2HoldWarnings(env.deps, { today: DAY });
    const { rows } = await env.t.pglite.query(
      "SELECT 1 FROM email_outbox WHERE body_html LIKE '%' || $1 || '%'",
      ["We can't read the copy we saved"],
    );
    expect(rows).toEqual([]);
    expect(await notSent(env)).toEqual([]);
  });
});

describe("an employee can't tell why their W-2 isn't ready", () => {
  /** The row of 2026 on Ann's own page. */
  async function herRow(change: (ann: Person) => Promise<unknown>, filed: boolean) {
    await reset316(env);
    const ann = await electronic(env, "Ann Online");
    if (filed) await fileIt(env);
    await goTo(env, 14);
    await change(ann);
    const p = await live(PAYSLIPS_PAGE, ann.session);
    const rows = all(p.root, (e) =>
      String(e.props.class ?? "")
        .split(" ")
        .includes("w2-row"),
    );
    return rows.map(text).join(" | ");
  }
  it("on hold, not sent, and on hold in a filed year: the same words", async () => {
    const onHold = (p: Person) => setPii(env, p.employeeId, { taxId: UNREADABLE });
    const seen = [
      await herRow(onHold, false),
      await herRow((p) => addRuns(env, p, [JUNE]), true),
      await herRow(onHold, true),
    ];
    const want = `2026 W-2 ${notReady(2026)}`;
    expect(seen).toEqual([want, want, want]);
  });
});

describe("privacy", () => {
  const SECRETS: [string, RegExp][] = [
    ["an SSN", new RegExp(`${SSN}|${digits(SSN).replaceAll("-", "")}`)],
    ["an EIN", new RegExp([EIN_A, EIN_B, digits(EIN_A), digits(EIN_B)].join("|"))],
    ["a hash", /\b[0-9a-f]{64}\b/i],
    ["a ciphertext", /enc:v1:/],
    ["an amount", /\$\s?\d|5,?123\.47|6,?123\.47|512347|612347|611\.29/],
    ["an address", new RegExp(`${ADDRESS.line1}|${ADDRESS.city}|${ADDRESS.zip}`)],
    ["an email address", /[\w.-]+@[\w.-]+\.\w+/],
  ];
  const shows = (body: string) => SECRETS.filter(([, re]) => re.test(body)).map(([what]) => what);

  it.each([
    ["two reasons", { people: [...who("differs", DANA), ...who("not_in_filing", LEE)] }],
    ["the EIN isn't recorded", { people: who("ein_not_recorded", DANA, LEE) }],
  ] as [string, Situation][])(
    "%s: the email has names, year, dates and reasons; the log has not even the names",
    async (_n, s) => {
      const people = Object.values(await make(env, s));
      for (const p of people) await readablePii(env, p.employeeId);
      await clearMail(env);
      const from = logs.length;
      const printed = await consoleOf(() => send(env, DAY));
      const mails = await mailsOfA(env);
      expect(mails).toHaveLength(1);
      expect(shows(`${mails[0]?.subject} ${mails[0]?.bodyHtml}`)).toEqual([]);
      const lines = [...logs.slice(from), ...printed].join("\n");
      expect(shows(lines)).toEqual([]);
      expect(lines).not.toMatch(new RegExp(`${DANA}|${LEE}`));
    },
  );
});

it("guard: the note's anchor is not on the page of an open year", async () => {
  await electronic(env, "Ann Online", [MARCH]);
  await goTo(env, DAY);
  expect(byId((await filingPage()).root, "w2-not-sent")).toBeUndefined();
});
