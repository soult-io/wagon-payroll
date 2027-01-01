/**
 * PAY-317: the owner's own copies of filed W-2s on the W-2/W-3 page: for whom
 * the page offers to record them, and in which one place, and what it shows once
 * they are. Texts: lib/w2-own-copy-rows.ts. Windows and focus: useAsFiledW2s.ts.
 */

import {
  type AsFiledEntry,
  byNameThenId,
  type DuePhase,
  type GivenDiffersEntry,
  type OwnCopyEntry,
  type OwnCopyGivenEntry,
} from "@payroll/shared";
import { computed, type ComputedRef, type Ref } from "vue";
import type { UndeliveredNotice, W2FiguresRow, W2NotSentRow } from "../lib/api";
import type { AsFiledActions } from "../lib/w2-as-filed-rows";
import {
  formerPaperText,
  type NotInListPerson,
  type OwnCopyAction,
  ownCopyAction,
  ownCopyRecord,
  personWithChangedRecord,
  personWithoutRow,
  recordUndeliveredText,
  saysCorrected,
} from "../lib/w2-own-copy-rows";

export interface OwnCopyLists {
  ownCopy?: OwnCopyEntry[];
  ownCopyGiven?: OwnCopyGivenEntry[];
  asFiled?: AsFiledEntry[];
  givenDiffers?: GivenDiffersEntry[];
}

interface PageState {
  lists: Ref<OwnCopyLists>;
  due: ComputedRef<{ year: number; dueDate: string; phase: DuePhase }>;
  rows: ComputedRef<ReadonlyMap<number, W2FiguresRow>>;
  notSent: Ref<W2NotSentRow[]>;
  undelivered: Ref<UndeliveredNotice[]>;
  /** What the page shows about a W-2 as filed, by employee. */
  actions: ComputedRef<ReadonlyMap<number, AsFiledActions>>;
  /** Whose row has a text about another W-2 that they have. */
  hasGivenText: (employeeId: number) => boolean;
}

export function useOwnCopies(page: PageState) {
  const named = computed(() => new Map(page.notSent.value.map((e) => [e.employeeId, e])));
  const undeliveredIds = computed(() => new Set(page.undelivered.value.map((u) => u.employeeId)));
  const asFiled = computed(
    () => new Map((page.lists.value.asFiled ?? []).map((e) => [e.employeeId, e])),
  );

  function isLeftOut(employeeId: number): boolean {
    return (
      page.rows.value.get(employeeId)?.filedMismatch === "not_in_filing" ||
      named.value.get(employeeId)?.reason === "not_in_filing" ||
      asFiled.value.get(employeeId)?.reason === "w2_not_in_filing"
    );
  }

  /** The button for each employee who may be recorded. */
  const own = computed(() => {
    const differing = new Map((page.lists.value.givenDiffers ?? []).map((e) => [e.employeeId, e]));
    return new Map(
      (page.lists.value.ownCopy ?? []).map((entry): [number, OwnCopyAction] => {
        const { employeeId } = entry;
        const shown = page.actions.value.get(employeeId);
        const action = ownCopyAction(entry, {
          notInFiling: isLeftOut(employeeId),
          saysCorrected: page.hasGivenText(employeeId) && saysCorrected(differing.get(employeeId)),
          isOnly: !shown?.canPrint && !shown?.canMark,
        });
        return [employeeId, action];
      }),
    );
  });

  const records = computed(
    () =>
      new Map(
        (page.lists.value.ownCopyGiven ?? []).map((e) => {
          const row = page.rows.value.get(e.employeeId);
          const online = row?.employerCorrectionToPost ? "to_post" : row?.filedCorrection;
          return [e.employeeId, ownCopyRecord(e, { year: page.due.value.year, online })];
        }),
      ),
  );

  const isElsewhere = (employeeId: number): boolean =>
    page.rows.value.has(employeeId) || named.value.has(employeeId);

  /** Without a row, and named in the message about failed emails: their button is there. */
  const underUndelivered = computed(() =>
    [...own.value.values()].filter(
      ({ entry }) => !isElsewhere(entry.employeeId) && undeliveredIds.value.has(entry.employeeId),
    ),
  );

  /** Without a row, and named nowhere else at the top; the first that says something about them counts. */
  const notInList = computed(() => {
    const given = (page.lists.value.givenDiffers ?? []).flatMap((e) =>
      personWithChangedRecord(e, page.due.value.year),
    );
    const everybody: NotInListPerson[] = [
      ...[...page.actions.value.values()].map((actions) => ({
        employeeId: actions.entry.employeeId,
        legalName: actions.entry.legalName,
        actions,
        own: own.value.get(actions.entry.employeeId),
        text: null,
      })),
      ...[...own.value.values()].map((button) => personWithoutRow(button, page.due.value)),
      ...given,
    ];
    const people = new Map<number, NotInListPerson>();
    for (const person of everybody) {
      const id = person.employeeId;
      const isThere = people.has(id) || isElsewhere(id) || undeliveredIds.value.has(id);
      if (!isThere) people.set(id, person);
    }
    return [...people.values()].sort(byNameThenId);
  });

  return {
    own,
    records,
    recordsWithoutRow: computed(() =>
      [...records.value.values()].filter((r) => !page.rows.value.has(r.entry.employeeId)),
    ),
    underUndelivered,
    notInList,
    anyRowMayNotMatch: computed(() =>
      [...records.value.values()].some((r) => r.differs && page.rows.value.has(r.entry.employeeId)),
    ),
    recordUndelivered: (notices: readonly UndeliveredNotice[]): string | null =>
      recordUndeliveredText(
        notices,
        (id) => own.value.has(id),
        (id) => page.rows.value.has(id),
      ),
    /** In place of "Mark handed on paper"; null: the button. `isClosed`: the server doesn't take it. */
    formerText: (
      { employeeId, legalName }: Pick<OwnCopyEntry, "employeeId" | "legalName">,
      isClosed: boolean,
    ): string | null =>
      formerPaperText({
        name: legalName,
        year: page.due.value.year,
        hasRow: page.rows.value.has(employeeId),
        entry: asFiled.value.get(employeeId),
        own: own.value.get(employeeId)?.entry,
        isClosed,
      }),
  };
}
