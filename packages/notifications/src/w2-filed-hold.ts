/**
 * PAY-316: the hold warning's advice once the year's W-2/W-3 is marked filed
 * (tax years from 2026). A W-2 is then printed, given or emailed only if it
 * matches what was sent to SSA; otherwise the employee gets the one that was sent.
 */

import {
  duePhase,
  fileByText,
  fileLeftOutW2Text,
  GIVE_COPIES,
  joinLabels,
  longIsoDate,
  W2C_IF_SENT_WRONG,
} from "@payroll/shared";
import type { W2HoldWarningData } from "./index.js";

const COMPARE =
  "compare the W-2 here with your own copy of what you sent to Social Security (SSA). If they match,";
const ELECTRONIC = "if their Delivery shows electronic on the W-2/W-3 page";
/** With the EIN not recorded, no W-2 can be matched, so none is emailed. */
const EIN_ONLINE =
  "We didn't record which EIN you filed with, so for now we won't email W-2s to employees whose Delivery shows electronic. If you sent SSA a W-2 for them, don't print theirs from this app. Give them the employee copies of what you sent, as described below. If you didn't send one, follow the steps for that below.";

/** The year notice went out: what happens once a hold clears. */
export function filedClearsText(d: W2HoldWarningData): string {
  const due = longIsoDate(d.dueDate);
  const phase = duePhase(d.daysLeft);
  if (d.einNotRecorded) {
    const print = {
      before: `print it and give or mail it by ${due}`,
      on: "print it and give it to them today",
      late: "print it and give or mail it right away",
    }[phase];
    const paper = "the employee's Delivery shows paper on the W-2/W-3 page";
    const start =
      phase === "late" ? `Fix the hold today. If ${paper}` : `When a hold clears and ${paper}`;
    return `${start}, ${COMPARE} ${print}. ${EIN_ONLINE}`;
  }
  const mail = `we email that employee within a day ${ELECTRONIC}. We don't send the W-2 to anyone else, so if it matches, print it and give or mail it`;
  return {
    before: `When a hold clears, ${COMPARE} ${mail} by ${due}. If a hold clears only on ${due} and the W-2 matches, print it and give it to them that day, even if their Delivery shows electronic.`,
    on: `When a hold clears, ${COMPARE} print it and give it to them today, even ${ELECTRONIC}.`,
    late: `Fix the hold today. Then ${COMPARE} ${mail} right away.`,
  }[phase];
}

/** The year notice went out: the W-2s that aren't on hold. */
export function filedPrintText(d: W2HoldWarningData): string {
  const which = d.einNotRecorded
    ? "If an employee's Delivery shows paper, and their W-2 isn't on hold and matches what you sent to SSA,"
    : "If a W-2 isn't on hold and matches what you sent to SSA,";
  return `We don't mail paper W-2s. ${which} you can print it now, and give or mail it yourself.`;
}

interface Held {
  withLogin: string[];
  noLogin: string[];
}

/** "Cy has no login" or "Cy and Dee have no login"; "" for nobody. */
function noLoginText(names: readonly string[], rest: (w2: string) => string): string {
  if (names.length === 0) return "";
  return names.length === 1
    ? `${names[0]} has no login${rest("the W-2")}`
    : `${joinLabels(names)} have no login${rest("a W-2")}`;
}

function lateParts(d: W2HoldWarningData, { withLogin, noLogin }: Held): string[] {
  const online = d.einNotRecorded
    ? "If their Delivery shows paper and the W-2 then matches what you sent, print it and give it to them."
    : "If the W-2 then matches what you sent, we email them if their Delivery shows electronic; print the others' copies.";
  return [
    withLogin.length > 0
      ? `${joinLabels(withLogin)} should already have a W-2. Print packet doesn't work for a W-2 on hold, so fix the hold today, or use Print W-2 as filed if the W-2/W-3 page shows it for them. ${online}`
      : "",
    noLoginText(
      noLogin,
      (w2) =>
        ` and should already have a W-2. Fix the hold today. If ${w2} then matches what you sent, print it and give it to them.`,
    ),
    "If it can't be fixed, contact support.",
  ];
}

function inTimeParts(d: W2HoldWarningData, { withLogin, noLogin }: Held): string[] {
  const due = longIsoDate(d.dueDate);
  const them = d.employees.length > 1 ? "each of them" : "them";
  return [
    withLogin.length > 0
      ? `${joinLabels(withLogin)} must get a W-2 by ${due}, even if the hold isn't fixed by then.`
      : "",
    noLoginText(
      noLogin,
      (w2) =>
        `, so we won't email them. Fix the hold. If ${w2} then matches what you sent, print it and give or mail it by ${due}.`,
    ),
    "Print packet doesn't work for a W-2 on hold, so fix the hold first, or use Print W-2 as filed if the W-2/W-3 page shows it for them.",
    d.einNotRecorded
      ? ""
      : `If it's fixed only on ${due} and the W-2 matches what you sent, print it and give it to ${them} that day, even if their Delivery shows electronic.`,
    "If it can't be fixed in time, contact support.",
  ];
}

/** Who gets a notice while the year notice is still to come. */
function noticeText(d: W2HoldWarningData, late: boolean): string {
  const paper =
    "Employees with a login whose Delivery shows paper get a notice that a paper W-2 is coming.";
  if (d.einNotRecorded) return late ? EIN_ONLINE : `${EIN_ONLINE} ${paper}`;
  const start =
    "We email each employee whose W-2 is ready and who has a login. If their Delivery shows electronic, we do that only if the W-2 matches what you filed.";
  return late ? start : `${start} Those employees can download it. ${paper}`;
}

/** The year notice is still to come. */
export function filedHeldText(d: W2HoldWarningData): string {
  const late = d.daysLeft < 0;
  const held: Held = {
    withLogin: d.employees.filter((e) => e.hasLogin).map((e) => e.name),
    noLogin: d.employees.filter((e) => !e.hasLogin).map((e) => e.name),
  };
  const parts = [
    noticeText(d, late),
    `We don't mail paper W-2s. For everyone whose Delivery shows paper on the W-2/W-3 page (this includes anyone with no login), ${COMPARE} print it and give or mail it yourself ${late ? "now" : `by ${longIsoDate(d.dueDate)}`}.`,
    ...(late ? lateParts(d, held) : inTimeParts(d, held)),
  ];
  return parts.filter((p) => p !== "").join(" ");
}

/** One paragraph for a W-2 that doesn't match what was sent, one for an employee who was left out. */
export function filedW2Texts(d: W2HoldWarningData): string[] {
  const phase = duePhase(d.daysLeft);
  const by = `by ${longIsoDate(d.dueDate)}`;
  const give = { before: by, on: "today", late: "now" }[phase];
  const file = fileLeftOutW2Text(fileByText(phase, d.dueDate), "the other employees' W-2s");
  return [
    `If the W-2 here is still on hold or doesn't match what you sent, don't give it out. Look for Print W-2 as filed next to the employee's name on the W-2/W-3 page. If it's there, use it, and give or mail them that W-2 ${give}. If it isn't, follow what the page says for them. If it says nothing, give them ${GIVE_COPIES} to SSA ${give}. ${W2C_IF_SENT_WRONG} Send it to SSA too, with a Form W-3c, unless only the state or local boxes (15 to 20) were wrong. A wrong EIN needs two sets of both forms. What you sent to your state or local tax offices may be wrong too. Check it, and ask each office how to correct it. If you're not sure, ask a tax professional.`,
    `If you didn't send SSA a W-2 for an employee, check the W-2 here once it's off hold. ${file} Then print it and give it to them ${{ before: by, on: "today", late: "right away" }[phase]}. Also check any state or local wage and tax reports you filed for ${d.taxYear}. If this employee is missing there too, ask that agency how to add them.`,
  ];
}
