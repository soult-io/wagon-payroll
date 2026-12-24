/**
 * PAY-304 item 1: web copy and conditions of the message after a W-2/W-3 is
 * recorded with another EIN than the one on file. Expected strings are typed
 * out from the final copy file, never imported. The web app has no test
 * runner, so its pure lib is tested here; the dialog itself is tested in
 * e2e/tests/filed-ein-notice.spec.ts.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ROOT } from "./pay-222-harness.js";

type WebFiledEin = typeof import("../../web/src/lib/filed-ein-copy.js");
type Notice = NonNullable<Parameters<WebFiledEin["filedEinContent"]>[0]>;
type Content = NonNullable<ReturnType<WebFiledEin["filedEinContent"]>>;
type Pieces = Content["lead"][number];

const lib = (await import(resolve(ROOT, "apps/web/src/lib/filed-ein-copy.ts"))) as WebFiledEin;

const FILING = { year: 2026, filedOn: "2027-01-20" };
const DIFFERENT: Notice = {
  status: "different",
  filedMasked: "••••1234",
  currentMasked: "••••5678",
};
const SAME_LAST_FOUR: Notice = { ...DIFFERENT, currentMasked: "••••1234" };
const MISSING: Notice = { status: "missing", filedMasked: null, currentMasked: "••••5678" };
const NOT_RECORDED: Notice = { ...MISSING, status: "not_recorded" };

function content(notice: Notice, filing = FILING, uploadFailed = false): Content {
  const got = lib.filedEinContent(notice, filing, uploadFailed);
  if (!got) throw new Error("no message");
  return got;
}
/** What a screen reader gets: the spoken form in place of each mask. */
const plainText = (pieces: Pieces) =>
  pieces.map((p) => (typeof p === "string" ? p : p.mask)).join("");
const spokenText = (pieces: Pieces) =>
  pieces.map((p) => (typeof p === "string" ? p : p.spoken)).join("");
const shown = (c: Content) => ({ ...c, lead: c.lead.map((p) => plainText(p)) });
const everyText = (c: Content) =>
  [
    c.title,
    ...c.lead.map((p) => plainText(p)),
    c.subheading,
    ...c.items.flatMap((i) => [i.bold, i.text]),
  ].join("\n");

const CASES: [string, Notice, ReturnType<typeof shown>][] = [
  [
    "3.1 different",
    DIFFERENT,
    {
      title: "Filing recorded. Check which EIN you sent.",
      lead: [
        "If you sent your 2026 W-2s to Social Security (SSA) with EIN ••••1234, and that was the right EIN for those wages, there's nothing to fix.",
        "We recorded ••••1234 because it was on file here on January 20, 2027, your filing date. The EIN on file now is ••••5678.",
      ],
      subheading: "If that's not what happened",
      items: [
        {
          bold: "You sent ••••1234, but it was wrong.",
          text: "You'll need two sets of Forms W-2c and W-3c, and each employee needs copies of their Forms W-2c. This app doesn't make those forms. See the IRS instructions for Forms W-2 and W-3, or ask a tax professional. If you also sent W-2s, payroll tax returns or unemployment reports to a state with the wrong EIN, ask the state agency you sent them to how to correct them. If your Forms 941 also had the wrong EIN, ask the IRS or a tax professional how to fix them.",
        },
        {
          bold: "You sent ••••5678, another EIN, or none.",
          text: "Our record doesn't match what you sent. Contact support. If the EIN you sent was wrong, you'll also need to correct it with SSA. If you sent none, or \"Applied For\", ask SSA (800-772-6270) whether you need to correct the W-2s.",
        },
        {
          bold: "You're not sure.",
          text: "Look at the copy you saved when you filed. The EIN is in box b of each W-2. Don't use a new download from this app, because it shows the EIN we recorded. No copy? Ask SSA (800-772-6270) if they can tell you which EIN they received.",
        },
      ],
      uploadFailed: null,
    },
  ],
  [
    "3.2 different, same last four digits",
    SAME_LAST_FOUR,
    {
      title: "Filing recorded. Check which EIN you sent.",
      lead: [
        "If you sent your 2026 W-2s to Social Security (SSA) with the EIN that was on file here on January 20, 2027, your filing date, and it was the right EIN for those wages, there's nothing to fix.",
        "That's the EIN we recorded. It isn't the one on file now, but both end in ••••1234. To see the whole number we recorded, close this window and select Download Copy D next to an employee. It's in box b.",
      ],
      subheading: "If that's not what happened",
      items: [
        {
          bold: "You sent the EIN we recorded, but it was wrong.",
          text: "You'll need two sets of Forms W-2c and W-3c, and each employee needs copies of their Forms W-2c. This app doesn't make those forms. See the IRS instructions for Forms W-2 and W-3, or ask a tax professional. If you also sent W-2s, payroll tax returns or unemployment reports to a state with the wrong EIN, ask the state agency you sent them to how to correct them. If your Forms 941 also had the wrong EIN, ask the IRS or a tax professional how to fix them.",
        },
        {
          bold: "You sent the EIN on file now, another one, or none.",
          text: "Our record doesn't match what you sent. Contact support. If the EIN you sent was wrong, you'll also need to correct it with SSA. If you sent none, or \"Applied For\", ask SSA (800-772-6270) whether you need to correct the W-2s.",
        },
        {
          bold: "You're not sure.",
          text: "Look at the copy you saved when you filed. The EIN is in box b of each W-2. Compare every digit with Copy D here. No copy? Ask SSA (800-772-6270) if they can tell you which EIN they received.",
        },
      ],
      uploadFailed: null,
    },
  ],
  [
    "3.3 missing",
    MISSING,
    {
      title: "Filing recorded without an EIN",
      lead: [
        "There's one more thing to do. It depends on what you sent to Social Security (SSA).",
        "We had no EIN on file on January 20, 2027, your filing date, so we recorded your 2026 W-2s as filed without one. The EIN on file now, ••••5678, was added later.",
      ],
      subheading: "What did you send?",
      items: [
        {
          bold: 'No EIN, or "Applied For".',
          text: "Ask SSA (800-772-6270) or a tax professional whether you need to correct the W-2s, and how. This app doesn't make the forms for that. If you also sent W-2s, payroll tax returns or unemployment reports to a state without an EIN, ask that state agency too.",
        },
        {
          bold: "An EIN.",
          text: "Our record doesn't match what you sent. Contact support. If the EIN you sent was wrong, you'll also need to correct it with SSA.",
        },
        {
          bold: "You're not sure.",
          text: "Look at the copy you saved when you filed. The EIN is in box b of each W-2. Don't use a new download from this app, because box b is blank there. No copy? Ask SSA (800-772-6270) if they can tell you which EIN they received.",
        },
      ],
      uploadFailed: null,
    },
  ],
  [
    "3.4 not recorded",
    NOT_RECORDED,
    {
      title: "Filing recorded. Keep a copy of what you sent.",
      lead: [
        "Keep your own copy of the 2026 W-2s and W-3 you sent to Social Security (SSA). If they had the right EIN for those wages, there's nothing to fix.",
        "We don't know which EIN was on file here on January 20, 2027, your filing date, so we didn't record one. The 2026 W-2s in this app show the EIN on file now, ••••5678, which may not be the one you sent.",
      ],
      subheading: "If the EIN wasn't right, or you're not sure",
      items: [
        {
          bold: "You sent a wrong EIN.",
          text: "You'll need two sets of Forms W-2c and W-3c, and each employee needs copies of their Forms W-2c. This app doesn't make those forms. See the IRS instructions for Forms W-2 and W-3, or ask a tax professional. If you also sent W-2s, payroll tax returns or unemployment reports to a state with the wrong EIN, ask the state agency you sent them to how to correct them. If your Forms 941 also had the wrong EIN, ask the IRS or a tax professional how to fix them.",
        },
        {
          bold: 'You sent no EIN, or "Applied For".',
          text: "Ask SSA (800-772-6270) or a tax professional whether you need to correct the W-2s, and how. This app doesn't make the forms for that. If you also sent W-2s, payroll tax returns or unemployment reports to a state without an EIN, ask that state agency too.",
        },
        {
          bold: "You're not sure.",
          text: "Look at the copy you saved when you filed. The EIN is in box b of each W-2. Don't use a new download from this app, because it shows the EIN on file now. No copy? Ask SSA (800-772-6270) if they can tell you which EIN they received.",
        },
      ],
      uploadFailed: null,
    },
  ],
];

describe("sections 2 and 3: which text shows", () => {
  it.each([
    ["null", null],
    ["absent", undefined],
  ])("no message when the field is %s, also after a failed upload", (_name, notice) => {
    expect(lib.filedEinContent(notice, FILING, false)).toBeNull();
    expect(lib.filedEinContent(notice, FILING, true)).toBeNull();
  });

  it.each(CASES)("%s", (_name, notice, expected) => {
    expect(shown(content(notice))).toEqual(expected);
  });

  it.each(CASES)(
    "%s: a failed upload adds its line and changes nothing else",
    (_n, notice, expected) => {
      expect(shown(content(notice, FILING, true))).toEqual({
        ...expected,
        uploadFailed:
          "Your confirmation PDF didn't upload. After you close this window, add it under Attachments on this page.",
      });
    },
  );

  it.each(CASES)("%s: the year and the filing date come from the filing", (_name, notice) => {
    const text = everyText(content(notice, { year: 2025, filedOn: "2028-03-01" }));
    expect(text).toContain("2025 W-2s");
    expect(text).toContain("March 1, 2028, your filing date");
    expect(text).not.toMatch(/2026|2027/);
  });

  it("the filing date does not move a day in a time zone behind UTC", () => {
    const before = process.env["TZ"];
    process.env["TZ"] = "America/Los_Angeles";
    try {
      expect(new Date("2027-01-01T00:00:00Z").getDate()).toBe(31);
      const text = everyText(content(DIFFERENT, { year: 2026, filedOn: "2027-01-01" }));
      expect(text).toContain("on January 1, 2027, your filing date");
    } finally {
      if (before === undefined) delete process.env["TZ"];
      else process.env["TZ"] = before;
    }
  });
});

describe("section 5: masks as a screen reader gets them", () => {
  it.each<[string, Notice, string[]]>([
    [
      "3.1",
      DIFFERENT,
      [
        "If you sent your 2026 W-2s to Social Security (SSA) with EIN ending in 1 2 3 4, and that was the right EIN for those wages, there's nothing to fix.",
        "We recorded ending in 1 2 3 4 because it was on file here on January 20, 2027, your filing date. The EIN on file now is ending in 5 6 7 8.",
      ],
    ],
    [
      "3.2, the digits only",
      SAME_LAST_FOUR,
      [
        "If you sent your 2026 W-2s to Social Security (SSA) with the EIN that was on file here on January 20, 2027, your filing date, and it was the right EIN for those wages, there's nothing to fix.",
        "That's the EIN we recorded. It isn't the one on file now, but both end in 1 2 3 4. To see the whole number we recorded, close this window and select Download Copy D next to an employee. It's in box b.",
      ],
    ],
    [
      "3.3",
      MISSING,
      [
        "There's one more thing to do. It depends on what you sent to Social Security (SSA).",
        "We had no EIN on file on January 20, 2027, your filing date, so we recorded your 2026 W-2s as filed without one. The EIN on file now, ending in 5 6 7 8, was added later.",
      ],
    ],
    [
      "3.4",
      NOT_RECORDED,
      [
        "Keep your own copy of the 2026 W-2s and W-3 you sent to Social Security (SSA). If they had the right EIN for those wages, there's nothing to fix.",
        "We don't know which EIN was on file here on January 20, 2027, your filing date, so we didn't record one. The 2026 W-2s in this app show the EIN on file now, ending in 5 6 7 8, which may not be the one you sent.",
      ],
    ],
  ])("the lead of %s", (_name, notice, expected) => {
    expect(content(notice).lead.map(spokenText)).toEqual(expected);
  });

  it.each([
    [
      "one mask",
      "You sent ••••1234, but it was wrong.",
      "You sent ending in 1 2 3 4, but it was wrong.",
    ],
    ["a mask first", "••••0417 is on file.", "ending in 0 4 1 7 is on file."],
    ["a mask last", "The EIN is ••••0417", "The EIN is ending in 0 4 1 7"],
    ["two masks", "••••1234 or ••••5678.", "ending in 1 2 3 4 or ending in 5 6 7 8."],
    ["no mask", "You're not sure.", "You're not sure."],
  ])("pieces keep the text: %s", (_name, text, spoken) => {
    const split = lib.pieces(text);
    expect(plainText(split)).toBe(text);
    expect(spokenText(split)).toBe(spoken);
  });

  it.each(CASES)("%s: every mask in the lead and the list can be split off", (_name, notice) => {
    const { lead, items } = content(notice);
    const split = [...lead, ...items.flatMap((i) => [lib.pieces(i.bold), lib.pieces(i.text)])];
    for (const piece of split.flat()) {
      if (typeof piece === "string") expect(piece).not.toContain("•");
      else expect(piece.mask).toMatch(/^••••\d{4}$/);
    }
  });
});

// The browser test covers what the page does; it can't see where the answer is kept.
describe("privacy, read from the source", () => {
  it.each(["views/admin/AdminFilingDetailView.vue", "components/FiledEinDialog.vue"])(
    "%s keeps the answer out of storage, stores and logs",
    (path) => {
      const source = readFileSync(resolve(ROOT, "apps/web/src", path), "utf8");
      expect(source).not.toMatch(/(local|session)Storage\b|defineStore\(|\bconsole\./);
    },
  );
});
