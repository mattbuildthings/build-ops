import { describe, expect, it } from 'vitest';
import { buildInbox, flaggedWithoutTodo, runway, statesFromOrder, togglePriority } from './inbox';
import type { DiaryEntry, TodoItem } from './types';
import type { Expense } from './expenses';

const now = new Date('2026-11-20T09:00:00');
const entry = (id: string, date: string, status: 'draft' | 'filed', flagged = false, locked = false): DiaryEntry =>
  ({
    id, created_at: `${date}T01:00:00Z`, status,
    extracted_data: { category: 'Khác', materials: [], labor: [], is_flagged: flagged },
    entry_flags: [],
    entry_meta: { entry_id: id, work_date: date, locked_at: locked ? `${date}T09:00:00Z` : null }
  }) as DiaryEntry;
const todo = (id: string, entryId: string, extra: Partial<TodoItem> = {}): TodoItem =>
  ({ id, entry_id: entryId, week_start: '2026-11-16', text: 't', sort_order: 0, is_done: false, dismissed: false,
     created_at: '2026-11-18T00:00:00Z', ...extra }) as TodoItem;
const exp = (id: string, date: string, status: Expense['status'], amount = 1000, deletedAt?: string): Expense =>
  ({ id, projectId: 'p', date, amount, category: 'chi_phí_khác', merchant: 'M', note: '', paymentMethod: 'tiền_mặt',
     status, createdAt: date, updatedAt: date, deletedAt }) as Expense;

const ID = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;

describe('buildInbox', () => {
  const entries = [
    entry(ID(1), '2026-11-19', 'filed', true),
    entry(ID(2), '2026-11-16', 'draft'), // 4 days old -> stale
    entry(ID(3), '2026-11-19', 'draft'), // 1 day -> not yet
    entry(ID(4), '2026-11-10', 'draft', false, true) // locked -> never
  ];
  const todos = [todo(ID(10), ID(1)), todo(ID(11), ID(1), { is_done: true }), todo(ID(12), ID(1), { dismissed: true })];
  const expenses = [exp(ID(20), '2026-11-18', 'cần_kiểm_tra'), exp(ID(21), '2026-11-18', 'đã_xác_minh'),
    exp(ID(22), '2026-11-17', 'cần_kiểm_tra', 1, '2026-11-18')];

  it('includes open to-dos, invoices to review and stale unlocked drafts only', () => {
    const keys = buildInbox({ entries, todos, expenses, states: [], now }).map((i) => i.key);
    expect(keys).toEqual([`todo:${ID(10)}`, `inv:${ID(20)}`, `draft:${ID(2)}`]);
  });

  it('puts priority items first and respects stored order', () => {
    const states = statesFromOrder([`draft:${ID(2)}`], [`inv:${ID(20)}`, `todo:${ID(10)}`]);
    const items = buildInbox({ entries, todos, expenses, states, now });
    expect(items.map((i) => [i.key, i.priority])).toEqual([
      [`draft:${ID(2)}`, true], [`inv:${ID(20)}`, false], [`todo:${ID(10)}`, false]
    ]);
  });

  it('treats a high-priority to-do as priority until someone reorders it', () => {
    const t = [todo(ID(10), ID(1), { priority: 'high' })];
    expect(buildInbox({ entries, todos: t, expenses: [], states: [], now })[0].priority).toBe(true);
  });
});

describe('togglePriority', () => {
  it('moves a newly prioritised item to the top of the priority group', () => {
    const items = buildInbox({
      entries: [], todos: [todo(ID(1), 'e'), todo(ID(2), 'e')], expenses: [],
      states: statesFromOrder([`todo:${ID(1)}`], [`todo:${ID(2)}`]), now
    });
    const out = togglePriority(items, `todo:${ID(2)}`, true);
    expect(out.filter((s) => s.is_priority).map((s) => s.item_key)).toEqual([`todo:${ID(2)}`, `todo:${ID(1)}`]);
  });
});

describe('flaggedWithoutTodo', () => {
  it('finds flagged entries that still need a to-do', () => {
    const es = [entry('a', '2026-11-19', 'filed', true), entry('b', '2026-11-19', 'filed', true), entry('c', '2026-11-19', 'filed')];
    expect(flaggedWithoutTodo(es, [todo('t', 'a')]).map((e) => e.id)).toEqual(['b']);
  });
});

describe('runway', () => {
  it('divides available money by the average weekly spend of the last 4 weeks', () => {
    const r = runway([exp('a', '2026-11-10', 'đã_xác_minh', 100_000_000)], 1_500_000_000, now);
    expect(r.perWeek).toBe(25_000_000);
    expect(r.weeks).toBe(60);
  });
  it('says nothing rather than "infinite" when there was no spending', () => {
    expect(runway([exp('a', '2026-01-01', 'đã_xác_minh')], 1000, now).weeks).toBeNull();
  });
});
