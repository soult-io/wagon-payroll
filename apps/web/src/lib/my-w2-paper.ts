/**
 * PAY-317: a paper W-2 that the employer recorded as given, on the employee's
 * own pages. What is on that paper isn't known here. Pure.
 */

import type { MyOwnCopy, MyW2Year } from "./api";

/** One year of the employee's list: their W-2 here, a paper one, or both. */
export interface MyW2Row {
  year: number;
  /** null: no W-2 of this year is here now. */
  w2: MyW2Year | null;
  /** ISO date they were given a paper one; null: none is on record. */
  paperOn: string | null;
}

/** Newest first. */
export function myW2Rows(
  w2s: readonly MyW2Year[],
  paper: readonly MyOwnCopy[] | undefined,
): MyW2Row[] {
  const given = new Map((paper ?? []).map((p) => [p.year, p.on]));
  const years = new Set([...w2s.map((w) => w.year), ...given.keys()]);
  return [...years]
    .sort((a, b) => b - a)
    .map((year) => ({
      year,
      w2: w2s.find((w) => w.year === year) ?? null,
      paperOn: given.get(year) ?? null,
    }));
}

/**
 * What a year with a paper W-2 says, as paragraphs; []: none is on record.
 * `companyName` empty: no name on file. `longDate` writes an ISO date.
 */
export function paperTexts(
  { year, w2, paperOn }: MyW2Row,
  companyName: string | null | undefined,
  longDate: (iso: string) => string,
): string[] {
  if (paperOn === null) return [];
  const on = longDate(paperOn);
  /** At the start of a sentence, and inside one. */
  const [They, them] = companyName
    ? [companyName, companyName]
    : ["Your employer", "your employer"];
  if (w2?.downloadable) {
    return [
      `This W-2 was put online here. ${They} also recorded that they gave or mailed you a paper ${year} W-2 on ${on}. If you don't have the paper one, contact ${them}. If the amounts or other details on the two are different, ask ${them} which one to use.`,
    ];
  }
  return [
    ...(w2 ? [`You can't download your ${year} W-2 here.`] : []),
    `${They} recorded that they gave or mailed you a paper ${year} W-2 on ${on}. If you don't have it, contact ${them}.`,
  ];
}
