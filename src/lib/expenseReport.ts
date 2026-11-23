import type { ExpenseCategory } from './expenseTypes';
import type { CategoryBudgets, Expense } from './expenses';
import { t } from './i18n';

/**
 * The weekly site report — "Báo cáo thứ Bảy".
 *
 * Pure, like expenseMath: no Supabase import, no I/O, so the figures can be
 * tested directly. This is the number a site manager reads out in a meeting,
 * so it has to be reproducible.
 *
 * WHY THE WEEK IS FIXED, NOT ROLLING
 * ----------------------------------
 * Expense-Tracking's version filtered on `date >= now - 7 days`. That is a
 * rolling window, which means the same "this week" report returns different
 * numbers depending on the hour you open it, two people comparing notes see
 * different totals, and consecutive reports silently overlap or skip days.
 * None of that is acceptable for a figure someone signs off.
 *
 * Here a week is a fixed calendar week, Monday 00:00 through Sunday 23:59,
 * labelled by its Saturday because that is the day the report is produced.
 * Running it on Monday for last week gives exactly the same answer as running
 * it on Saturday, and consecutive weeks tile without gaps or overlap.
 */

export interface WeekBounds {
  /** YYYY-MM-DD, Monday. */
  start: string;
  /** YYYY-MM-DD, Sunday. */
  end: string;
  /** YYYY-MM-DD, the Saturday the report belongs to. */
  saturday: string;
  label: string;
}

const iso = (d: Date) => d.toISOString().split('T')[0];

const vnDate = (ymd: string) => {
  const [y, m, d] = ymd.split('-');
  return `${d}/${m}/${y}`;
};

/**
 * The calendar week containing `ref`, Monday to Sunday.
 *
 * Built in UTC on purpose. Dates in this app are stored as plain YYYY-MM-DD
 * with no timezone, and using local time would shift the week boundary for a
 * phone set to a different zone -- a Saturday expense could land in the wrong
 * week for one user and the right week for another, on the same data.
 */
export function weekBoundsFor(ref: Date | string = new Date()): WeekBounds {
  const base = typeof ref === 'string' ? new Date(`${ref}T00:00:00Z`) : ref;
  const d = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate()));

  // getUTCDay(): Sunday = 0. Shift so Monday = 0.
  const dayFromMonday = (d.getUTCDay() + 6) % 7;

  const monday = new Date(d);
  monday.setUTCDate(d.getUTCDate() - dayFromMonday);

  const sunday = new Date(monday);
  sunday.setUTCDate(monday.getUTCDate() + 6);

  const saturday = new Date(monday);
  saturday.setUTCDate(monday.getUTCDate() + 5);

  return {
    start: iso(monday),
    end: iso(sunday),
    saturday: iso(saturday),
    label: `${t('Tuần')} ${vnDate(iso(monday))} – ${vnDate(iso(sunday))}`
  };
}

/** Step whole weeks; `offset` of -1 is the previous week. */
export function shiftWeek(bounds: WeekBounds, offset: number): WeekBounds {
  const d = new Date(`${bounds.start}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset * 7);
  return weekBoundsFor(d);
}

export interface ReportCategoryLine {
  category: ExpenseCategory;
  total: number;
  count: number;
  manDays: number;
  /** Share of the week's spend, 0-100. */
  sharePct: number;
  budget: number;
  /** Cumulative project spend in this category, not just this week. */
  spentToDate: number;
  /** budget - spentToDate; negative means over. */
  remaining: number;
}

export interface WeeklyReport {
  week: WeekBounds;
  total: number;
  count: number;
  /** Rows still awaiting a human check — the action list for the meeting. */
  needsCheck: Expense[];
  manDays: number;
  byPaymentMethod: { cash: number; transfer: number };
  categories: ReportCategoryLine[];
  /** Biggest single costs, for "where did the money go". */
  topExpenses: Expense[];
  /** Same week, one week earlier. */
  previousTotal: number;
  /** Change vs the previous week, 0-100+; null when last week was zero. */
  changePct: number | null;
  /** Categories whose CUMULATIVE spend has passed their budget. */
  overBudget: ReportCategoryLine[];
}

const inWeek = (e: Expense, w: WeekBounds) => !e.deletedAt && e.date >= w.start && e.date <= w.end;

export function buildWeeklyReport(
  allExpenses: Expense[],
  budgets: CategoryBudgets,
  week: WeekBounds,
  topN = 5
): WeeklyReport {
  const live = allExpenses.filter((e) => !e.deletedAt);
  const thisWeek = live.filter((e) => inWeek(e, week));

  const prev = shiftWeek(week, -1);
  const previousTotal = live
    .filter((e) => inWeek(e, prev))
    .reduce((s, e) => s + e.amount, 0);

  const total = thisWeek.reduce((s, e) => s + e.amount, 0);

  // Cumulative spend per category across the whole project, so budget
  // headroom is reported against the project rather than against one week --
  // a week can look fine while the category is already overspent.
  const toDate = new Map<ExpenseCategory, number>();
  for (const e of live) {
    toDate.set(e.category, (toDate.get(e.category) ?? 0) + e.amount);
  }

  const weekAgg = new Map<ExpenseCategory, { total: number; count: number; manDays: number }>();
  for (const e of thisWeek) {
    const cur = weekAgg.get(e.category) ?? { total: 0, count: 0, manDays: 0 };
    cur.total += e.amount;
    cur.count += 1;
    cur.manDays += e.manDays ?? 0;
    weekAgg.set(e.category, cur);
  }

  const categories: ReportCategoryLine[] = [...weekAgg.entries()]
    .map(([category, a]) => {
      const budget = budgets[category] ?? 0;
      const spentToDate = toDate.get(category) ?? 0;
      return {
        category,
        total: a.total,
        count: a.count,
        manDays: a.manDays,
        sharePct: total > 0 ? (a.total / total) * 100 : 0,
        budget,
        spentToDate,
        remaining: budget - spentToDate
      };
    })
    .sort((a, b) => b.total - a.total);

  // Over-budget is judged on cumulative spend, and only where a budget is
  // actually set -- a category with no budget cannot be over it.
  const overBudget = Object.keys(budgets)
    .map((k) => {
      const category = k as ExpenseCategory;
      const budget = budgets[category] ?? 0;
      const spentToDate = toDate.get(category) ?? 0;
      const line = categories.find((c) => c.category === category);
      return (
        line ?? {
          category,
          total: 0,
          count: 0,
          manDays: 0,
          sharePct: 0,
          budget,
          spentToDate,
          remaining: budget - spentToDate
        }
      );
    })
    .filter((c) => c.budget > 0 && c.spentToDate > c.budget)
    .sort((a, b) => a.remaining - b.remaining);

  return {
    week,
    total,
    count: thisWeek.length,
    needsCheck: thisWeek.filter((e) => e.status === 'cần_kiểm_tra'),
    manDays: thisWeek.reduce((s, e) => s + (e.manDays ?? 0), 0),
    byPaymentMethod: {
      cash: thisWeek.filter((e) => e.paymentMethod === 'tiền_mặt').reduce((s, e) => s + e.amount, 0),
      transfer: thisWeek
        .filter((e) => e.paymentMethod === 'chuyển_khoản')
        .reduce((s, e) => s + e.amount, 0)
    },
    categories,
    topExpenses: [...thisWeek].sort((a, b) => b.amount - a.amount).slice(0, topN),
    previousTotal,
    changePct: previousTotal > 0 ? ((total - previousTotal) / previousTotal) * 100 : null,
    overBudget
  };
}
