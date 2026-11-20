import type { DiaryEntry, TodoItem } from './types';
import type { Expense } from './expenses';

/**
 * The Báo Cáo "Cần xử lý" inbox, as pure functions (tested in inbox.test.ts).
 *
 * The inbox is computed, not stored: it is whatever currently needs a person.
 *   - todo:<id>   an open to-do (today: one per flagged diary entry)
 *   - inv:<id>    an invoice still "cần kiểm tra"
 *   - draft:<id>  a diary entry left unfiled for more than DRAFT_STALE_DAYS
 * Fix the underlying thing and the item disappears on its own.
 *
 * What IS stored is each item's priority flag and manual position, in
 * inbox_item_state keyed by the strings above, shared by the project team.
 */

export const DRAFT_STALE_DAYS = 2;

export type InboxKind = 'todo' | 'inv' | 'draft';

export interface InboxState {
  item_key: string;
  is_priority: boolean;
  sort_order: number;
}

export interface InboxItem {
  key: string;
  kind: InboxKind;
  priority: boolean;
  /** Position within its group; lower first. */
  order: number;
  /** For ties and the default order of never-ordered items: newest first. */
  date: string;
  todo?: TodoItem;
  entry?: DiaryEntry;
  expense?: Expense;
}

/** Default rank for items nobody has dragged yet: after every placed item. */
const UNPLACED = 1e9;
const KIND_RANK: Record<InboxKind, number> = { todo: 0, inv: 1, draft: 2 };

export function entryDate(e: DiaryEntry): string {
  return e.entry_meta?.work_date || e.created_at.slice(0, 10);
}

function daysBetween(fromIso: string, to: Date): number {
  const from = new Date(fromIso.length === 10 ? `${fromIso}T00:00:00` : fromIso);
  return (to.getTime() - from.getTime()) / 86_400_000;
}

export function isFlagged(e: DiaryEntry): boolean {
  return Boolean(e.entry_flags?.some((f) => f.is_flagged) || e.extracted_data?.is_flagged);
}

/** Flagged entries in the project that have no to-do yet (so one should be made). */
export function flaggedWithoutTodo(entries: DiaryEntry[], todos: TodoItem[]): DiaryEntry[] {
  const have = new Set(todos.map((t) => t.entry_id).filter(Boolean));
  return entries.filter((e) => isFlagged(e) && !have.has(e.id));
}

export function buildInbox(input: {
  entries: DiaryEntry[]; // already scoped to the project
  todos: TodoItem[]; // already scoped to the project
  expenses: Expense[]; // live (not deleted) expenses of the project
  states: InboxState[];
  now?: Date;
}): InboxItem[] {
  const now = input.now ?? new Date();
  const state = new Map(input.states.map((s) => [s.item_key, s]));
  const entryById = new Map(input.entries.map((e) => [e.id, e]));
  const items: InboxItem[] = [];

  const place = (key: string, kind: InboxKind, date: string, defaultPriority = false) => {
    const s = state.get(key);
    return {
      key,
      kind,
      date,
      priority: s ? s.is_priority : defaultPriority,
      order: s ? s.sort_order : UNPLACED + KIND_RANK[kind]
    };
  };

  for (const t of input.todos) {
    if (t.is_done || t.dismissed) continue;
    const entry = t.entry_id ? entryById.get(t.entry_id) : undefined;
    const date = entry ? entryDate(entry) : t.created_at.slice(0, 10);
    items.push({ ...place(`todo:${t.id}`, 'todo', date, t.priority === 'high'), todo: t, entry });
  }

  for (const x of input.expenses) {
    if (x.deletedAt || x.status !== 'cần_kiểm_tra') continue;
    items.push({ ...place(`inv:${x.id}`, 'inv', x.date), expense: x });
  }

  for (const e of input.entries) {
    if (e.status !== 'draft' || e.entry_meta?.locked_at) continue;
    if (daysBetween(entryDate(e), now) <= DRAFT_STALE_DAYS) continue;
    items.push({ ...place(`draft:${e.id}`, 'draft', entryDate(e)), entry: e });
  }

  return sortInbox(items);
}

/** Priority group first; then manual order; never-placed items by kind, newest first. */
export function sortInbox(items: InboxItem[]): InboxItem[] {
  return [...items].sort(
    (a, b) =>
      Number(b.priority) - Number(a.priority) ||
      a.order - b.order ||
      (a.date < b.date ? 1 : a.date > b.date ? -1 : 0) ||
      a.key.localeCompare(b.key)
  );
}

/**
 * After a drag or a priority toggle: the full new order as two key lists.
 * Returns the states to save -- every listed item gets its index as
 * sort_order, so the stored order matches what the person sees exactly.
 */
export function statesFromOrder(priorityKeys: string[], restKeys: string[]): InboxState[] {
  return [
    ...priorityKeys.map((k, i) => ({ item_key: k, is_priority: true, sort_order: i })),
    ...restKeys.map((k, i) => ({ item_key: k, is_priority: false, sort_order: i }))
  ];
}

/** Toggle one item's priority. A newly prioritised item goes to the top of
 *  the priority group; an un-prioritised one to the top of the rest. */
export function togglePriority(items: InboxItem[], key: string, on: boolean): InboxState[] {
  const pri = items.filter((i) => i.priority && i.key !== key).map((i) => i.key);
  const rest = items.filter((i) => !i.priority && i.key !== key).map((i) => i.key);
  if (on) pri.unshift(key);
  else rest.unshift(key);
  return statesFromOrder(pri, rest);
}

/** Weekly burn over the last `weeks` weeks, and runway in weeks; null when
 *  there is not enough spending to say (never an infinite runway). */
export function runway(expenses: Expense[], available: number, now = new Date(), weeks = 4) {
  const since = new Date(now.getTime() - weeks * 7 * 86_400_000).toISOString().slice(0, 10);
  const spent = expenses.filter((e) => !e.deletedAt && e.date >= since).reduce((s, e) => s + e.amount, 0);
  const perWeek = spent / weeks;
  if (perWeek <= 0) return { perWeek: 0, weeks: null as number | null };
  return { perWeek, weeks: Math.max(0, Math.floor(available / perWeek)) };
}
