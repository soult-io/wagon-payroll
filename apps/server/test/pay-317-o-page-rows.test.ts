/**
 * PAY-317 M2, tests 23, 34 and 39 — where "Mark own copies as given" is, and what
 * stands above it: in the row, in the note, under the message about an email
 * that failed, and among those who aren't in the W-2 list; one place for each
 * employee. Also what the page says about somebody who got another W-2 after the
 * filing. Independent test author, fail-first; strings in
 * pay-317-o-page-copy.ts, the page in pay-317-page-driver.ts. The implementer
 * may not edit this file. Synthetic data only.
 *
 * "guard:" in a title = also true before the change.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PAPER_TAG, ROW } from "./pay-316-pr2-copy.js";
import {
  cells,
  DAY,
  type List,
  noteOf,
  type Row,
  row,
  tags,
  today,
} from "./pay-316-pr2-fixtures.js";
import { byTestId, type El, openPages, type Page, type Pages } from "./pay-316-pr2-page.js";
import { T206, T206_FAILED } from "./pay-303-a-copy.js";
import * as O from "./pay-317-o-page-copy.js";
import { MARKED, PLAIN } from "./pay-317-o-codes.js";
import * as T from "./pay-317-page-copy.js";
import {
  apart,
  button,
  buttons,
  copiesAgree,
  described,
  differs,
  docs,
  inOrder,
  listWith,
  mayOwn,
  nameOf,
  offer,
  print,
  seen,
  show,
  showsOnly,
  times,
  unsent,
  world,
} from "./pay-317-page-driver.js";

let pages: Pages;
beforeAll(async () => {
  pages = await openPages();
});
afterAll(async () => pages.close());
beforeEach(() => today(DAY.before));
afterEach(() => {
  vi.useRealTimers();
});

type Over = Record<string, unknown>;
const [PAT, ANN, SAM, LEE] = ["Pat Paper", "Ann Online", "Sam Ortiz", "Lee Park"] as [
  string,
  string,
  string,
  string,
];
const PHASES = ["before", "on", "late"] as const;
const COPY_D = "Download Copy D";
const DIFFERS = { filedMismatch: "differs" };
const ONLINE = { consented: true, furnished: "online", furnishedOn: "2027-01-08" };
const GIVEN = { furnished: "paper", furnishedOn: "2027-01-08" };
const FAILED = "January 13, 2027";
const BY = T.WHEN.by(T.DUE);
const SUPPORT = { support: "w2_revisions_differ" };
const LATER = { support: "w2_changed_after_filing" };
const OLDER = { ask: MARKED, earliest: "2027-01-08" };

async function open(list: List): Promise<Page> {
  const p = await show(pages, world(list));
  copiesAgree(p);
  return p;
}
const bouncedNote = (p: Page): El | undefined => byTestId(p.root, "w2-undelivered-notices");
const notice = (r: { employeeId: number; legalName: string }, failedOn = "2027-01-13") => ({
  employeeId: r.employeeId,
  legalName: r.legalName,
  failedOn,
  canPrint: false,
});
/** The button is here with its full name, and described by exactly these lines above it. */
function offers(p: Page, place: El | undefined, name: string, lines: readonly string[]): void {
  const found = buttons(place, O.T121);
  expect(found.length, `the button for ${name}`).toBeGreaterThan(0);
  for (const b of found) {
    expect(nameOf(b)).toBe(O.T122(name));
    expect(described(p, b)).toBe(lines.join(" "));
  }
  inOrder(place, [...lines, O.T121]);
}
/** Nowhere else than in `place`. */
function onlyThere(p: Page, place: El | undefined): void {
  const all = [noteOf(p), apart(p), bouncedNote(p)].filter((el) => el !== place);
  for (const el of all) expect(buttons(el, O.T121)).toEqual([]);
}

// ------------------------------------------------------------------ in the row

describe("O. 23. in the row", () => {
  it("on paper, it can be printed: the print first, then the own copies, then Copy D", async () => {
    const r = row(PAT, DIFFERS);
    const p = await open(listWith([r], { asFiled: [offer(r)], ownCopy: [mayOwn(r)] }));
    offers(p, docs(p, PAT), PAT, [O.T123(PAT)]);
    inOrder(docs(p, PAT), [T.T5, T.T1, O.T123(PAT), O.T121, COPY_D, T.T6]);
    onlyThere(p, undefined);
    // Next to another button it isn't the first one.
    const [own] = buttons(docs(p, PAT), O.T121);
    expect(own?.props.outlined ?? false).toBe(false);
  });

  it("printed: after both buttons of the print", async () => {
    const r = row(PAT, DIFFERS);
    const p = await open(listWith([r], { asFiled: [offer(r, print())], ownCopy: [mayOwn(r)] }));
    inOrder(docs(p, PAT), [T.T1, T.T3, O.T123(PAT), O.T121, COPY_D]);
  });

  it("it can't be printed: the reason, then the only button", async () => {
    const reason = "w2_identity_missing";
    const r = row(PAT, DIFFERS);
    const p = await open(listWith([r], { asFiled: [offer(r, { reason })], ownCopy: [mayOwn(r)] }));
    offers(p, docs(p, PAT), PAT, [O.T123(PAT)]);
    inOrder(docs(p, PAT), [T.refusal(reason, PAT), O.T123(PAT), O.T121, COPY_D, ROW.D]);
    expect(buttons(docs(p, PAT), O.T121)[0]?.props.outlined).toBe(true);
  });

  it("named in the note, and has a row: the button is in the row, not in the note", async () => {
    const r = row(ANN, { ...DIFFERS, consented: true });
    const reason = "w2_identity_missing";
    const p = await open(
      listWith([r], {
        asFiled: [offer(r, { reason })],
        notSent: [unsent(r)],
        ownCopy: [mayOwn(r)],
      }),
    );
    offers(p, docs(p, ANN), ANN, [O.T123(ANN)]);
    onlyThere(p, undefined);
    expect(seen(docs(p, ANN))).toContain(ROW.link);
  });

  it("not in the filing: whether one was filed at all", async () => {
    const r = row(PAT, { filedMismatch: "not_in_filing" });
    const p = await open(listWith([r], { ownCopy: [mayOwn(r)] }));
    offers(p, docs(p, PAT), PAT, [O.T124(PAT)]);
    expect(seen(p.root)).not.toContain(O.T123(PAT));
    expect(buttons(docs(p, PAT), "Print packet").length).toBeGreaterThan(0);
  });

  it("on hold: under the text of the hold", async () => {
    const issues = [{ code: "ssn_unreadable", severity: "block" }];
    const r = row(LEE, { blocked: true, issues });
    const over = { now: "on_hold", reason: "w2_identity_missing" };
    const p = await open(listWith([r], { asFiled: [offer(r, over)], ownCopy: [mayOwn(r)] }));
    offers(p, docs(p, LEE), LEE, [O.T123(LEE)]);
  });

  it("an older W-2 that differed: CORRECTED first", async () => {
    const r = row(PAT, DIFFERS);
    const p = await open(
      listWith([r], {
        asFiled: [offer(r, { corrected: true, olderCopy: true })],
        ownCopy: [mayOwn(r, OLDER)],
      }),
    );
    offers(p, docs(p, PAT), PAT, [O.T125(PAT), O.T123(PAT)]);
    expect(seen(docs(p, PAT))).not.toContain(O.T218);
  });

  it("the record of the filing changed: support first, and then the own copies", async () => {
    const reason = "w2_revisions_differ";
    const r = row(PAT, DIFFERS);
    const p = await open(
      listWith([r], { asFiled: [offer(r, { reason })], ownCopy: [mayOwn(r, SUPPORT)] }),
    );
    offers(p, docs(p, PAT), PAT, [O.T126(PAT)]);
    inOrder(docs(p, PAT), [T.refusal(reason, PAT), O.T126(PAT), O.T121]);
    for (const other of [O.T123(PAT), O.T125(PAT), O.T218])
      expect(seen(p.root)).not.toContain(other);
  });

  it("the same, and they have a W-2: what to compare it with, in place of CORRECTED", async () => {
    const r = row(PAT, { ...DIFFERS, ...GIVEN });
    const p = await open(
      listWith([r], {
        givenDiffers: [differs(r, "filed", { recordChanged: true })],
        ownCopy: [mayOwn(r, { ...SUPPORT, markHint: true })],
      }),
    );
    offers(p, docs(p, PAT), PAT, [O.T218, O.T126(PAT)]);
    expect(seen(docs(p, PAT))).not.toContain(O.T125(PAT));
  });

  it("the same, with a third version from before the filing: CORRECTED, then support", async () => {
    const r = row(PAT, { ...DIFFERS, ...GIVEN });
    const p = await open(
      listWith([r], {
        givenDiffers: [differs(r, "different_before", { recordChanged: true })],
        ownCopy: [mayOwn(r, { ...SUPPORT, ...OLDER })],
      }),
    );
    offers(p, docs(p, PAT), PAT, [O.T125(PAT), O.T126(PAT)]);
  });

  describe("they have a W-2", () => {
    it("a different one from before the filing: the text says CORRECTED already", async () => {
      const r = row(PAT, { ...DIFFERS, ...GIVEN });
      const p = await open(
        listWith([r], {
          givenDiffers: [differs(r, "different_before")],
          ownCopy: [mayOwn(r, OLDER)],
        }),
      );
      showsOnly(docs(p, PAT), [T.T108(PAT, "before"), O.T123(PAT), O.T121, COPY_D, ROW.D]);
      inOrder(docs(p, PAT), [T.T108(PAT, "before"), O.T123(PAT), O.T121, COPY_D]);
    });

    it.each([
      ["nothing else reached them", null, PLAIN, []],
      ["and an older W-2 did", "different_before", MARKED, [T.T113]],
    ] as [string, string | null, string[], string[]][])(
      "the email failed, %s",
      async (_n, has, ask, older) => {
        const r = row(ANN, { ...DIFFERS, ...ONLINE });
        const p = await open(
          listWith([r], {
            givenDiffers: [differs(r, has, { bounced: true })],
            undeliveredNotices: [notice(r)],
            ownCopy: [mayOwn(r, { ask })],
          }),
        );
        showsOnly(docs(p, ANN), [T.T112(ANN, BY), ...older, O.T123(ANN), O.T121, COPY_D, ROW.D]);
        inOrder(docs(p, ANN), [T.T112(ANN, BY), ...older, O.T123(ANN), O.T121]);
        const at = "next to their name in the list below";
        expect(times(bouncedNote(p), T.T115([`${ANN} (email failed ${FAILED})`], BY, at))).toBe(1);
        onlyThere(p, undefined);
      },
    );

    it.each(["filed", "unknown"])(
      "guard: %s, and the email arrived: nothing to record",
      async (has) => {
        const r = row(PAT, { ...DIFFERS, ...GIVEN });
        const p = await open(listWith([r], { givenDiffers: [differs(r, has)] }));
        expect(seen(p.root)).not.toContain(O.T121);
      },
    );
  });

  it("guard: nobody can be recorded: nothing of this shows", async () => {
    const r = row(PAT, DIFFERS);
    const p = await open(listWith([r], { asFiled: [offer(r)] }));
    for (const s of [O.T121, O.T123(PAT), O.T166]) expect(seen(docs(p, PAT))).not.toContain(s);
  });

  it("the texts that said it can't be recorded are gone", async () => {
    const people = [row(PAT, { ...DIFFERS, ...GIVEN }), row(ANN, { ...DIFFERS, ...ONLINE })] as [
      Row,
      Row,
    ];
    const [pat, ann] = people;
    const lee = row(LEE, { ...DIFFERS, consented: true });
    const p = await open(
      listWith([...people, lee], {
        asFiled: [offer(lee)],
        notSent: [unsent(lee)],
        givenDiffers: [differs(pat, "different_before"), differs(ann, null, { bounced: true })],
        undeliveredNotices: [notice(ann)],
        ownCopy: [mayOwn(pat, OLDER), mayOwn(ann), mayOwn(lee)],
      }),
    );
    expect(seen(p.root)).not.toMatch(/can.t record|this message stays|this note stays/i);
  });
});

// ------------------------------------------------------------------ without a row

describe("O. 23. without a row", () => {
  /** In the note, without a W-2 now. */
  const lost = (over: Over = {}, own: Over = {}) => {
    const r = row(SAM);
    return listWith([], {
      asFiled: [offer(r, { now: "no_w2_now", ...over })],
      notSent: [unsent(r, true)],
      ownCopy: [mayOwn(r, own)],
    });
  };

  it.each([
    ["can be printed", {}, [T.T5, T.T1]],
    ["can't be printed", { reason: "w2_identity_missing" }, []],
  ] as [string, Over, string[]][])("named in the note, %s", async (_n, over, first) => {
    const p = await open(lost(over));
    offers(p, noteOf(p), SAM, [O.T123(SAM)]);
    inOrder(noteOf(p), [T.T10(SAM), ...first, O.T123(SAM), O.T121]);
    onlyThere(p, noteOf(p));
  });

  it("in the note for support, with a W-2 from before: what to compare", async () => {
    const own = { ...SUPPORT, markHint: true };
    const p = await open(lost({ reason: "w2_revisions_differ" }, own));
    offers(p, noteOf(p), SAM, [O.T218, O.T126(SAM)]);
    expect(times(noteOf(p), O.T218)).toBe(1);
  });

  /** Their email failed, and they have no W-2 now. */
  const failed = (own: Over = {}, differ: Over = {}) => {
    const r = row(SAM);
    return listWith([], {
      givenDiffers: [differs(r, null, { bounced: true, ...differ })],
      undeliveredNotices: [notice(r)],
      ownCopy: [mayOwn(r, own)],
    });
  };
  it("named in the message about the failed email: under its text", async () => {
    const p = await open(failed());
    offers(p, bouncedNote(p), SAM, [O.T123(SAM)]);
    const who = [`${SAM} (email failed ${FAILED})`];
    inOrder(bouncedNote(p), [T.T115(who, BY, "below this text"), T.T10(SAM), O.T123(SAM), O.T121]);
    onlyThere(p, bouncedNote(p));
  });

  it("the same, for support with a W-2 from before", async () => {
    const p = await open(failed({ ...SUPPORT, markHint: true }, { recordChanged: true }));
    offers(p, bouncedNote(p), SAM, [O.T218, O.T126(SAM)]);
  });

  it("two failed emails, both in the list: next to each name", async () => {
    const rs = [ANN, LEE].map((n) => row(n, { ...DIFFERS, ...ONLINE }));
    const p = await open(
      listWith(rs, {
        givenDiffers: rs.map((r) => differs(r, null, { bounced: true })),
        undeliveredNotices: rs.map((r) => notice(r)),
        ownCopy: rs.map((r) => mayOwn(r)),
      }),
    );
    const who = [ANN, LEE].map((n) => `${n} (email failed ${FAILED})`);
    const at = "next to each name in the list below";
    expect(times(bouncedNote(p), T.T115(who, BY, at))).toBe(1);
  });

  it("guard: a failed email, and nobody in it can be recorded: no word about a button", async () => {
    const r = row(ANN, { ...DIFFERS, ...ONLINE });
    const p = await open(
      listWith([r], {
        givenDiffers: [differs(r, null, { bounced: true })],
        undeliveredNotices: [notice(r)],
      }),
    );
    expect(seen(bouncedNote(p))).not.toContain(O.T121);
  });

  describe('in "Not in the W-2 list below"', () => {
    it.each(PHASES)("given nothing, phase %s", async (phase) => {
      today(DAY[phase]);
      const r = row(SAM);
      const p = await open(
        listWith([], { asFiled: [offer(r, { now: "no_w2_now" })], ownCopy: [mayOwn(r)] }),
      );
      offers(p, apart(p), SAM, [O.T123(SAM)]);
      showsOnly(apart(p), [
        T.T102,
        T.T103([SAM]),
        T.T104(phase),
        T.T10(SAM),
        T.T5,
        T.T1,
        O.T123(SAM),
        O.T121,
      ]);
      onlyThere(p, apart(p));
    });

    const FIRST = `${SAM} was in our record of the W-2s you filed, but this app has no 2026 W-2 for them now.`;
    it.each(PHASES)("they got an older W-2, and support isn't needed, phase %s", async (phase) => {
      today(DAY[phase]);
      const p = await open(listWith([], { ownCopy: [mayOwn(row(SAM), OLDER)] }));
      // CORRECTED is said in the steps, so not once more above the button.
      const steps = [T.T10(SAM), O.T127(SAM, phase), O.T123(SAM), O.T121];
      showsOnly(apart(p), [T.T102, FIRST, O.T132([SAM]), ...steps]);
      inOrder(apart(p), [T.T102, FIRST, O.T132([SAM]), ...steps]);
      expect(nameOf(button(apart(p), O.T121))).toBe(O.T122(SAM));
    });

    it.each([
      ["our record was changed", { ...SUPPORT, markHint: true }, { recordChanged: true }, [O.T218]],
      ["they got another W-2 after the filing", LATER, { changedAfter: true }, []],
    ] as [string, Over, Over, string[]][])(
      "they have a W-2, and %s: the reason and support",
      async (_n, own, differ, hint) => {
        const r = row(SAM);
        const p = await open(
          listWith([], { givenDiffers: [differs(r, "filed", differ)], ownCopy: [mayOwn(r, own)] }),
        );
        const reason = differ.recordChanged ? T206(SAM) : O.R5(SAM);
        inOrder(apart(p), [T.T102, FIRST, T.T10(SAM), reason, ...hint, O.T126(SAM), O.T121]);
        expect(seen(apart(p))).not.toContain("We have no record that we sent them");
        expect(seen(apart(p))).not.toContain(O.T127(SAM, "before"));
      },
    );

    describe("they have a W-2, our record was changed, and they have none here now", () => {
      const changed = (r: Row, over: Over = {}) =>
        differs(r, "filed", { recordChanged: true, ...over });
      /** The entry of somebody without a W-2 now has the name, because no row has it. */
      const gone = (r: Row, over: Over = {}) => changed(r, { legalName: r.legalName, ...over });
      /** How often the page says it, in every form. */
      const said = (p: Page) => times(p.root, T.REVISIONS_DIFFER(SAM));

      it("nothing to record: named here once, with the reason and support", async () => {
        const p = await open(listWith([], { givenDiffers: [gone(row(SAM))] }));
        inOrder(apart(p), [T.T102, T.T10(SAM), T206(SAM)]);
        expect([said(p), times(apart(p), T206(SAM))]).toEqual([1, 1]);
        expect(buttons(p.root, O.T121)).toEqual([]);
        expect(noteOf(p)).toBeUndefined();
      });

      it("can be recorded: the button under it, once", async () => {
        const r = row(SAM);
        const own = mayOwn(r, { ...SUPPORT, markHint: true });
        const p = await open(listWith([], { givenDiffers: [gone(r)], ownCopy: [own] }));
        inOrder(apart(p), [T.T10(SAM), T206(SAM), O.T218, O.T126(SAM), O.T121]);
        expect([said(p), buttons(p.root, O.T121).length]).toEqual([1, 1]);
      });

      it.each([
        ["guard: nothing to record", false],
        ["can be recorded", true],
      ])("%s, and the email failed too: only in that message", async (_n, canRecord) => {
        const r = row(SAM);
        const p = await open(
          listWith([], {
            givenDiffers: [gone(r, { bounced: true })],
            undeliveredNotices: [notice(r)],
            ownCopy: canRecord ? [mayOwn(r, SUPPORT)] : [],
          }),
        );
        expect(times(bouncedNote(p), T206_FAILED(SAM, FAILED))).toBe(1);
        expect([said(p), apart(p)]).toEqual([1, undefined]);
        expect(buttons(p.root, O.T121)).toHaveLength(canRecord ? 1 : 0);
        expect(buttons(bouncedNote(p), O.T121)).toHaveLength(canRecord ? 1 : 0);
      });

      it("guard: with a row: in the row, and not here", async () => {
        const r = row(SAM, { ...DIFFERS, ...GIVEN });
        const p = await open(listWith([r], { givenDiffers: [changed(r)] }));
        expect(times(docs(p, SAM), T206(SAM))).toBe(1);
        expect(apart(p)).toBeUndefined();
      });
    });

    it("one of them got an older W-2: who has no record of any, and then the others", async () => {
      const [a, b] = [row(LEE), row(SAM)];
      const p = await open(
        listWith([], {
          asFiled: [a, b].map((r, i) =>
            offer(r, {
              now: "no_w2_now",
              ...(i === 1 ? { olderCopy: true, corrected: true } : {}),
            }),
          ),
          ownCopy: [mayOwn(a), mayOwn(b, OLDER)],
        }),
      );
      const one = `For ${LEE}, we have no record that we sent the W-2 you filed, or that you marked it as given.`;
      inOrder(apart(p), [
        `${LEE} and ${SAM} were in our record of the W-2s you filed, but this app has no 2026 W-2s for them now.`,
        one,
        O.T132([SAM]),
      ]);
    });
  });
});

// ------------------------------------------------------------------ got another W-2 after the filing

describe("O. 39. they got another W-2 after the filing", () => {
  const has = [null, "filed", "unknown", "different_before"];
  it.each(has)("the row says only that and support, whatever they had: %s", async (had) => {
    const r = row(PAT, { ...DIFFERS, ...GIVEN });
    const p = await open(
      listWith([r], { givenDiffers: [differs(r, had, { changedAfter: true, canReprint: true })] }),
    );
    showsOnly(docs(p, PAT), [O.R5(PAT), COPY_D, ROW.D]);
    expect(tags(cells(p, PAT).Checks)).toEqual([[PAPER_TAG, "warn"]]);
    expect(tags(cells(p, PAT).Delivery).map(([label]) => label)).not.toContain(T.T114);
    for (const other of [T.T72, T.T73, T.T118]) expect(seen(p.root)).not.toContain(other);
  });

  const failed = (own: Over | null) => {
    const [ann, lee] = [ANN, LEE].map((n) => row(n, { ...DIFFERS, ...ONLINE })) as [Row, Row];
    return listWith([ann, lee], {
      givenDiffers: [
        differs(ann, "unknown", { bounced: true, changedAfter: true }),
        differs(lee, null, { bounced: true }),
      ],
      undeliveredNotices: [notice(ann), notice(lee)],
      ownCopy: own === null ? [] : [mayOwn(ann, own), mayOwn(lee)],
    });
  };
  it.each([
    ["the 30th day after the email failed", "2027-02-12", false],
    ["the day after that", "2027-02-13", true],
  ])("%s: a paragraph of her own; the colleague keeps his", async (_n, day, isOver) => {
    today(day);
    const p = await open(failed(LATER));
    const at = "next to their name in the list below";
    const when = isOver ? T.WHEN.over : T.WHEN.late;
    const lee = T.T115([`${LEE} (email failed ${FAILED})`], when, at);
    inOrder(bouncedNote(p), [lee, O.T182(ANN, FAILED, isOver)]);
    expect(times(bouncedNote(p), ANN)).toBe(3);
    for (const other of [T.T112(ANN, when), T.T113, T.T110(ANN)])
      expect(seen(p.root)).not.toContain(other);
  });

  it("support first, then her own copies, in the row", async () => {
    const p = await open(failed(LATER));
    offers(p, docs(p, ANN), ANN, [O.R5(ANN), O.T126(ANN)]);
    offers(p, docs(p, LEE), LEE, [O.T123(LEE)]);
  });

  it("with an older W-2 too: CORRECTED before support", async () => {
    const p = await open(failed({ ...LATER, ...OLDER }));
    inOrder(docs(p, ANN), [O.R5(ANN), O.T125(ANN), O.T126(ANN), O.T121]);
  });

  it("guard: our record changed too: only that", async () => {
    const r = row(PAT, { ...DIFFERS, ...GIVEN });
    const over = { changedAfter: true, recordChanged: true };
    const p = await open(listWith([r], { givenDiffers: [differs(r, "unknown", over)] }));
    expect(seen(docs(p, PAT))).toContain(T.REVISIONS_DIFFER(PAT));
    expect(seen(docs(p, PAT))).not.toContain(O.R5(PAT));
  });
});

// ------------------------------------------------------------------ two buttons with one label

describe("O. 40. a row with both marks", () => {
  /** Printed as filed; the ordinary corrected W-2 is open, too. */
  const both = (over: Over = {}) => {
    const r = row(PAT, { ...GIVEN, corrected: true, correctionToFurnish: true });
    const entry = { now: "matches", reason: "w2_matches_filing", ordinary: true, ...print() };
    return listWith([r], { asFiled: [offer(r, { ...entry, ...over })] });
  };
  it("each says which W-2 it is about, and stands under its own text", async () => {
    const p = await open(both());
    const names = buttons(docs(p, PAT), T.T3).map(nameOf);
    expect(new Set(names)).toEqual(new Set([O.T212(PAT), O.T213(PAT)]));
    inOrder(docs(p, PAT), [T.T98, T.T3, COPY_D, "Print corrected W-2", T.T3]);
    const [first] = buttons(docs(p, PAT), T.T3);
    expect(nameOf(first as El)).toBe(O.T212(PAT));
    expect(described(p, first)).toContain(T.T98);
  });

  it("guard: only the print as filed: its name as before", async () => {
    const r = row(PAT, DIFFERS);
    const p = await open(listWith([r], { asFiled: [offer(r, print())] }));
    expect(new Set(buttons(docs(p, PAT), T.T3).map(nameOf))).toEqual(new Set([T.T4(PAT)]));
  });
});
