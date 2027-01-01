/**
 * PAY-317: the state behind "Print W-2 as filed", "Mark given on paper" and the
 * owner's own copies (useOwnCopies.ts) on the W-2/W-3 page: what each row and
 * message shows, which window is open, and where the focus goes when it closes.
 * Texts: lib/w2-as-filed-rows.ts.
 */

import {
  type AsFiledEntry,
  daysUntil,
  type DuePhase,
  duePhase,
  type GivenAsFiledEntry,
  type GivenDiffersEntry,
  type OwnCopyEntry,
  type OwnCopyGivenEntry,
} from "@payroll/shared";
import { computed, nextTick, type Ref, ref } from "vue";
import type { UndeliveredNotice, W2FiguresRow, W2NotSentRow } from "../lib/api";
import { givenToast } from "../lib/w2-as-filed-given";
import {
  type AsFiledAction,
  type AsFiledActions,
  asFiledActions,
  asFiledButtonId,
  type AsFiledPlace,
  type GivenCopy,
  givenAsFiledCopy,
  givenDiffersCopy,
  isChangedAfterFiling,
  isRecordChanged,
  NOT_IN_LIST_ID,
  recordChangedText,
} from "../lib/w2-as-filed-rows";
import { W2_NOT_SENT_ID } from "../lib/w2-not-sent-rows";
import { OWN_NOT_IN_LIST_ID } from "../lib/w2-own-copy-rows";
import { ownCopyToast, takenBackToast } from "../lib/w2-own-copy-window";
import { useDates } from "./useDates";
import { useNotify } from "./useNotify";
import { type OwnCopyLists, useOwnCopies } from "./useOwnCopies";

/** The window a button opens; "own": the owner's own copies, "back": take that record back. */
export type AsFiledRequest = { place: AsFiledPlace } & (
  | { kind: "print" | "given"; entry: AsFiledEntry }
  | { kind: "own"; entry: OwnCopyEntry }
  | { kind: "back"; entry: OwnCopyGivenEntry }
);
export type AsFiledTask = AsFiledRequest & {
  hasRow: boolean;
  /** The note at the top names them. */
  isNamed: boolean;
};
/** "reload": the list may be out of date. "done": recorded, or taken back. */
export type AsFiledOutcome = "cancelled" | "reload" | "done";

interface PageState {
  filing: Ref<{ year: number; dueDate: string } | null>;
  /** The company's. */
  timeZone: Ref<string>;
  rows: Ref<W2FiguresRow[]>;
  notSent: Ref<W2NotSentRow[]>;
  undelivered: Ref<UndeliveredNotice[]>;
  /** The row says "Contact support" already. */
  isForSupport: (row: W2FiguresRow) => boolean;
  reload: () => Promise<void>;
}

interface Lists extends OwnCopyLists {
  givenAsFiled?: GivenAsFiledEntry[];
}

/** What a window that is done says. */
function toastOf({ kind, entry: { legalName: name } }: AsFiledTask, year: number): string {
  if (kind === "own") return ownCopyToast(name, year);
  return kind === "back" ? takenBackToast(name) : givenToast(name, year);
}

/** The first of these elements that is rendered gets the focus. */
function focusFirst(ids: readonly string[]): void {
  for (const id of ids) {
    const element = document.getElementById(id);
    if (element === null || element.getClientRects().length === 0) continue;
    element.focus();
    return;
  }
}

/** The same button is in Documents and, on a phone, under the name: the one that was used comes first. */
const OTHER_PLACE = { documents: "name", name: "documents", top: "top" } as const;
const PLACES: readonly AsFiledPlace[] = ["documents", "name", "top"];

/** The headings that can take the focus, the best one first. */
function headingsFor({ kind, hasRow, isNamed }: AsFiledTask, outcome: AsFiledOutcome): string[] {
  const messages = isNamed ? [W2_NOT_SENT_ID, NOT_IN_LIST_ID] : [NOT_IN_LIST_ID, W2_NOT_SENT_ID];
  if (kind === "back" && outcome === "done") {
    return [W2_NOT_SENT_ID, NOT_IN_LIST_ID, "w2-employees", "filing-filed"];
  }
  if (hasRow) return ["w2-employees", "filing-filed"];
  const ownCopies = kind === "back" || (kind === "own" && outcome === "done");
  return [...(ownCopies ? [OWN_NOT_IN_LIST_ID] : []), ...messages, "filing-filed"];
}

export function useAsFiledW2s(page: PageState) {
  const { companyToday } = useDates();
  const notify = useNotify();
  const lists = ref<Lists>({});
  const task = ref<AsFiledTask | null>(null);
  /** How many windows were opened so far. */
  let openedCount = 0;

  const year = computed(() => page.filing.value?.year ?? 0);
  /** The company's day when the lists were last applied. */
  const today = ref(companyToday(page.timeZone.value));
  /** What the texts say about the due date. */
  const due = computed(() => {
    const dueDate = page.filing.value?.dueDate ?? "";
    const phase: DuePhase = duePhase(daysUntil(dueDate, today.value));
    return { year: year.value, dueDate, today: today.value, phase };
  });

  const rowsById = computed(() => new Map(page.rows.value.map((r) => [r.employeeId, r])));
  const namedIds = computed(() => new Set(page.notSent.value.map((e) => e.employeeId)));

  const actions = computed(() => {
    const out = new Map<number, AsFiledActions>();
    for (const entry of lists.value.asFiled ?? []) {
      const { employeeId } = entry;
      // "Contact support" stands in the row already.
      const named =
        namedIds.value.has(employeeId) ||
        rowsById.value.get(employeeId)?.employerCorrectionBlocked === true;
      const shown = asFiledActions(entry, { named, year: year.value });
      if (shown) out.set(entry.employeeId, shown);
    }
    return out;
  });

  /** Those with a W-2 other than the filed one, which may not be replaced from here. */
  const differing = computed(() => {
    const { dueDate, today: day } = due.value;
    return (lists.value.givenDiffers ?? []).flatMap((entry): GivenCopy[] => {
      const row = rowsById.value.get(entry.employeeId);
      if (!row || page.isForSupport(row)) return [];
      const notice = page.undelivered.value.find((u) => u.employeeId === entry.employeeId);
      const failedOn = notice?.failedOn;
      return [givenDiffersCopy(entry, row, { year: year.value, dueDate, today: day, failedOn })];
    });
  });
  const givenAsFiled = computed(
    () => new Map((lists.value.givenAsFiled ?? []).map((e) => [e.employeeId, e])),
  );
  const given = computed(
    () =>
      new Map(
        [...[...givenAsFiled.value.values()].map(givenAsFiledCopy), ...differing.value].map(
          (copy) => [copy.employeeId, copy],
        ),
      ),
  );

  const ownCopies = useOwnCopies({
    lists,
    due,
    rows: rowsById,
    notSent: page.notSent,
    undelivered: page.undelivered,
    actions,
    hasGivenText: (employeeId) => differing.value.some((c) => c.employeeId === employeeId),
  });
  /** The note's employees, each with what the server says about their print. */
  const notSentEmployees = computed(() => {
    const entries = new Map((lists.value.asFiled ?? []).map((e) => [e.employeeId, e]));
    return page.notSent.value.map((e) => {
      const asFiled = entries.get(e.employeeId);
      return asFiled ? { ...e, asFiled } : e;
    });
  });

  /** Whoever the page sends to support because the record of the filing changed (isRecordChanged). */
  const recordChanged = computed(() => {
    const entries = [...(lists.value.givenDiffers ?? []), ...(lists.value.asFiled ?? [])];
    return new Map(entries.filter(isRecordChanged).map((e) => [e.employeeId, e]));
  });

  function open(request: AsFiledRequest): void {
    if (task.value !== null) return;
    const { employeeId } = request.entry;
    openedCount += 1;
    task.value = {
      ...request,
      hasRow: rowsById.value.has(employeeId),
      isNamed: namedIds.value.has(employeeId),
    };
  }

  /** Where the focus goes once the list is there again. */
  function targetsAfter(closed: AsFiledTask, outcome: AsFiledOutcome): string[] {
    const { kind, entry, place } = closed;
    const at = (action: AsFiledAction, places: readonly AsFiledPlace[]) =>
      places.map((p) => asFiledButtonId(action, p, entry.employeeId));
    const here = [place, OTHER_PLACE[place]];
    const headings = headingsFor(closed, outcome);
    if (outcome === "cancelled") return [...at(kind, here), ...headings];
    if (kind === "back") return [...at("own", PLACES), ...headings];
    if (outcome === "done") return headings;
    return kind === "own"
      ? [...at("own", here), ...headings]
      : [...at("given", here), ...at("print", here), ...headings];
  }

  async function onClosed(outcome: AsFiledOutcome): Promise<void> {
    const closed = task.value;
    task.value = null;
    if (closed === null) return;
    const targets = targetsAfter(closed, outcome);
    if (outcome === "cancelled") {
      focusFirst(targets);
      return;
    }
    const openedBefore = openedCount;
    if (outcome === "done") notify.success(toastOf(closed, year.value));
    await page.reload();
    await nextTick();
    // Another window was opened meanwhile: it has the focus, or gave it back when it closed.
    if (openedCount !== openedBefore) return;
    focusFirst(targets);
  }

  return {
    /** null: no list, so nothing to offer. */
    apply: (list: Lists | null) => {
      lists.value = list ?? {};
      today.value = companyToday(page.timeZone.value);
    },
    task,
    today,
    due,
    actions,
    given,
    givenAsFiled,
    ownCopies,
    /** Whoever has a W-2 while the one here differs, also with a text of their own. */
    differingIds: computed(
      () => new Set((lists.value.givenDiffers ?? []).map((e) => e.employeeId)),
    ),
    changedIds: computed(() => new Set(recordChanged.value.keys())),
    /** Why; null: the record didn't change for them. */
    recordChangedTextOf: ({
      employeeId,
      legalName,
    }: Pick<W2FiguresRow, "employeeId" | "legalName">): string | null => {
      const entry = recordChanged.value.get(employeeId);
      return entry ? recordChangedText(entry, legalName, year.value) : null;
    },
    /** Whoever got another W-2 after the filing. */
    changedAfterIds: computed(
      () =>
        new Set(
          [
            ...(lists.value.asFiled ?? []).filter(isChangedAfterFiling),
            ...(lists.value.givenDiffers ?? []).filter((e) => e.changedAfter),
          ].map((e) => e.employeeId),
        ),
    ),
    anyDiffering: computed(() => differing.value.some((c) => c.differs)),
    isDiffering: (row: Pick<W2FiguresRow, "employeeId">) =>
      differing.value.some((c) => c.employeeId === row.employeeId),
    /** The server keeps the ordinary print open, on either channel. */
    isOrdinary: (row: Pick<W2FiguresRow, "employeeId">) =>
      (lists.value.asFiled ?? []).some((e) => e.employeeId === row.employeeId && e.ordinary),
    notSentEmployees,
    open,
    onClosed,
  };
}
