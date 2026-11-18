import { describe, expect, it } from 'vitest';
import { buildWeeklyReport, shiftWeek, weekBoundsFor } from './expenseReport';
import type { Expense } from './expenses';

/**
 * The Saturday report is a fixed Monday-Sunday calendar week computed in UTC,
 * not "the last seven days". Running it on Monday for last week must give
 * exactly the same answer as running it on Saturday, and consecutive weeks
 * have to tile with no gap and no overlap -- otherwise a Saturday expense
 * lands in two reports or in none.
 */

const expense = (o: Partial<Expense> = {}): Expense => ({
  id: Math.random().toString(36).slice(2),
  projectId: 'p1',
  date: '2026-11-18',
  amount: 0,
  category: 'chi_phí_khác',
  merchant: 'X',
  note: '',
  paymentMethod: 'tiền_mặt',
  status: 'đã_xác_minh',
  createdAt: '2026-11-18T00:00:00Z',
  updatedAt: '2026-11-18T00:00:00Z',
  ...o
});

describe('weekBoundsFor', () => {
  // 2026-11-18 is a Wednesday.
  const week = weekBoundsFor('2026-11-18');

  it('starts on Monday and ends on Sunday', () => {
    expect(week.start).toBe('2026-11-16');
    expect(week.end).toBe('2026-11-22');
  });

  it('labels the week by its Saturday, the day the report is produced', () => {
    expect(week.saturday).toBe('2026-11-21');
  });

  it.each([
    ['Monday', '2026-11-16'],
    ['Wednesday', '2026-11-18'],
    ['Saturday', '2026-11-21'],
    ['Sunday', '2026-11-22']
  ])('maps %s to the same week', (_day, date) => {
    const b = weekBoundsFor(date);
    expect([b.start, b.end]).toEqual(['2026-11-16', '2026-11-22']);
  });

  it('treats Sunday as the END of a week, not the start', () => {
    expect(weekBoundsFor('2026-11-22').start).toBe('2026-11-16');
  });

  it('starts a new week on the following Monday', () => {
    expect(weekBoundsFor('2026-11-23').start).toBe('2026-11-23');
  });

  it('is computed in UTC, so a late-evening timestamp does not shift the week', () => {
    // A phone in Asia/Ho_Chi_Minh is UTC+7. Were this local-time arithmetic,
    // a Sunday 23:00 UTC instant would read as Monday and jump a week.
    expect(weekBoundsFor(new Date('2026-11-22T23:30:00Z')).start).toBe('2026-11-16');
  });

  it('accepts a Date as well as a YYYY-MM-DD string', () => {
    expect(weekBoundsFor(new Date('2026-11-18T00:00:00Z')).start).toBe(week.start);
  });
});

describe('shiftWeek', () => {
  const week = weekBoundsFor('2026-11-18');

  it('steps back and forward a whole week', () => {
    expect(shiftWeek(week, -1).start).toBe('2026-11-09');
    expect(shiftWeek(week, 1).start).toBe('2026-11-23');
  });

  it('tiles with no gap: the previous week ends the day before this one starts', () => {
    expect(shiftWeek(week, -1).end).toBe('2026-11-15');
    expect(week.start).toBe('2026-11-16');
  });

  it('round-trips', () => {
    expect(shiftWeek(shiftWeek(week, -3), 3).start).toBe(week.start);
  });

  it('crosses a month boundary', () => {
    expect(shiftWeek(weekBoundsFor('2026-12-02'), -1).start).toBe('2026-11-23');
  });

  it('crosses a year boundary', () => {
    expect(shiftWeek(weekBoundsFor('2027-01-06'), -1).start).toBe('2026-12-28');
  });
});

describe('buildWeeklyReport', () => {
  const week = weekBoundsFor('2026-11-18'); // 16th - 22nd
  const rows = [
    expense({ date: '2026-11-16', amount: 1_000_000, category: 'phần_thô_vật_tư', manDays: 2 }),
    expense({
      date: '2026-11-21',
      amount: 3_000_000,
      category: 'phần_thô_vật_tư',
      paymentMethod: 'chuyển_khoản'
    }),
    expense({ date: '2026-11-18', amount: 500_000, status: 'cần_kiểm_tra' }),
    expense({ date: '2026-11-15', amount: 9_000_000, category: 'phần_thô_vật_tư' }), // previous week
    expense({ date: '2026-11-23', amount: 7_000_000, category: 'phần_thô_vật_tư' }), // next week
    expense({ date: '2026-11-17', amount: 4_000_000, deletedAt: '2026-11-19' }) // soft-deleted
  ];
  const report = buildWeeklyReport(rows, { phần_thô_vật_tư: 5_000_000 }, week);

  it('counts only this week, and only live rows', () => {
    expect(report.total).toBe(4_500_000);
    expect(report.count).toBe(3);
  });

  it('includes the boundary days', () => {
    // Monday the 16th and Saturday the 21st are both in; the 15th and 23rd are not.
    expect(report.categories.find((c) => c.category === 'phần_thô_vật_tư')!.total).toBe(4_000_000);
  });

  it('splits cash from transfer', () => {
    expect(report.byPaymentMethod).toEqual({ cash: 1_500_000, transfer: 3_000_000 });
  });

  it('sums man-days', () => {
    expect(report.manDays).toBe(2);
  });

  it('lists the rows still awaiting a human check', () => {
    expect(report.needsCheck).toHaveLength(1);
    expect(report.needsCheck[0].amount).toBe(500_000);
  });

  it('compares against the previous week', () => {
    expect(report.previousTotal).toBe(9_000_000);
    expect(report.changePct).toBeCloseTo(-50, 5);
  });

  it('leaves changePct null when the previous week was zero, rather than dividing by it', () => {
    const quiet = buildWeeklyReport(
      [expense({ date: '2026-11-18', amount: 1_000_000 })],
      {},
      week
    );
    expect(quiet.previousTotal).toBe(0);
    expect(quiet.changePct).toBeNull();
  });

  it('judges over-budget on CUMULATIVE project spend, not the week alone', () => {
    // The week spent 4m of a 5m budget, which on its own looks fine. The
    // project has spent 20m. Reporting the week in isolation would say the
    // category is healthy while it is four times over.
    const line = report.categories.find((c) => c.category === 'phần_thô_vật_tư')!;
    expect(line.total).toBe(4_000_000);
    expect(line.spentToDate).toBe(20_000_000);
    expect(line.remaining).toBe(-15_000_000);
    expect(report.overBudget.map((c) => c.category)).toEqual(['phần_thô_vật_tư']);
  });

  it('does not call a category over budget when it has no budget set', () => {
    const noBudget = buildWeeklyReport(
      [expense({ date: '2026-11-18', amount: 50_000_000, category: 'nội_thất_thiết_bị' })],
      {},
      week
    );
    expect(noBudget.overBudget).toEqual([]);
  });

  it('flags an over-budget category that had no spend this week at all', () => {
    // The overrun happened earlier. It is still the thing to raise on Saturday.
    const earlier = buildWeeklyReport(
      [expense({ date: '2026-10-01', amount: 9_000_000, category: 'pháp_lý' })],
      { pháp_lý: 4_000_000 },
      week
    );
    expect(earlier.total).toBe(0);
    expect(earlier.overBudget.map((c) => c.category)).toEqual(['pháp_lý']);
    expect(earlier.overBudget[0].total).toBe(0);
  });

  it('shares add up to 100% of the week', () => {
    const shares = report.categories.reduce((s, c) => s + c.sharePct, 0);
    expect(shares).toBeCloseTo(100, 5);
  });

  it('ranks the biggest costs first', () => {
    expect(report.topExpenses[0].amount).toBe(3_000_000);
    expect(report.topExpenses).toHaveLength(3);
  });

  it('handles an empty week without throwing', () => {
    const empty = buildWeeklyReport([], {}, week);
    expect(empty.total).toBe(0);
    expect(empty.categories).toEqual([]);
    expect(empty.changePct).toBeNull();
  });
});
