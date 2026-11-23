import { describe, expect, it } from 'vitest';
import { budgetRows, cashPosition, committedUnpaid, formatVnd, formatVndCompact, totalsByCategory } from './expenseMath';
import type { CapitalTransaction, Expense, ProjectFinance } from './expenses';

/**
 * These are the numbers the ledger, the BVA view, the weekly report and the
 * export all show. A quietly wrong subtotal in a bookkeeping tool does not
 * look like a bug, it looks like a number -- which is why these are tested
 * directly rather than through a component.
 */

const expense = (o: Partial<Expense> = {}): Expense => ({
  id: 'e1',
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

const capital = (o: Partial<CapitalTransaction>): CapitalTransaction => ({
  id: 'c1',
  projectId: 'p1',
  date: '2026-11-18',
  amount: 0,
  type: 'deposit',
  note: '',
  createdAt: '2026-11-18T00:00:00Z',
  ...o
});

const finance: ProjectFinance = {
  projectId: 'p1',
  initialBankFunds: 100_000_000,
  initialCashFunds: 5_000_000
};

describe('totalsByCategory', () => {
  const rows = [
    expense({ amount: 1_000_000, category: 'phần_thô_vật_tư' }),
    expense({ amount: 2_000_000, category: 'phần_thô_vật_tư' }),
    expense({ amount: 500_000, category: 'chi_phí_khác' }),
    // Soft-deleted. Deletes in this app are never hard, so every aggregate
    // has to filter -- one that forgets inflates the ledger silently.
    expense({ amount: 9_000_000, category: 'phần_thô_vật_tư', deletedAt: '2026-11-01' })
  ];
  const totals = totalsByCategory(rows, {
    phần_thô_vật_tư: 10_000_000,
    pháp_lý: 4_000_000
  });
  const materials = totals.find((t) => t.category === 'phần_thô_vật_tư')!;

  it('excludes soft-deleted rows from the total', () => {
    expect(materials.total).toBe(3_000_000);
  });

  it('excludes soft-deleted rows from the count too', () => {
    expect(materials.count).toBe(2);
  });

  it('reports remaining budget and percent used', () => {
    expect(materials.remaining).toBe(7_000_000);
    expect(materials.usedPct).toBe(30);
  });

  it('shows a category that has a budget but no spend yet', () => {
    const legal = totals.find((t) => t.category === 'pháp_lý');
    expect(legal).toBeDefined();
    expect(legal!.total).toBe(0);
    expect(legal!.count).toBe(0);
  });

  it('leaves usedPct null where no budget is set, rather than reporting 0%', () => {
    expect(totals.find((t) => t.category === 'chi_phí_khác')!.usedPct).toBeNull();
  });

  it('sorts by spend, biggest first', () => {
    expect(totals.map((t) => t.total)).toEqual(totals.map((t) => t.total).sort((a, b) => b - a));
    expect(totals[0].category).toBe('phần_thô_vật_tư');
  });

  it('lets remaining go negative when a category is over budget', () => {
    const over = totalsByCategory([expense({ amount: 5_000_000, category: 'pháp_lý' })], {
      pháp_lý: 4_000_000
    });
    expect(over[0].remaining).toBe(-1_000_000);
    expect(over[0].usedPct).toBe(125);
  });

  it('returns an empty list for no expenses and no budgets', () => {
    expect(totalsByCategory([], {})).toEqual([]);
  });
});

describe('cashPosition', () => {
  const transactions = [
    capital({ type: 'deposit', amount: 50_000_000 }),
    capital({ type: 'withdrawal', amount: 20_000_000 })
  ];
  const spend = [
    expense({ amount: 30_000_000, paymentMethod: 'chuyển_khoản' }),
    expense({ amount: 8_000_000, paymentMethod: 'tiền_mặt' }),
    expense({ amount: 99_000_000, paymentMethod: 'tiền_mặt', deletedAt: '2026-11-01' })
  ];
  const position = cashPosition(spend, transactions, finance);

  it('nets deposits, withdrawals and transfers out of the bank', () => {
    // 100m opening + 50m deposit - 20m withdrawn to cash - 30m transferred out
    expect(position.bank).toBe(100_000_000);
  });

  it('adds a withdrawal to cash and takes cash spend off it', () => {
    // 5m opening + 20m withdrawn - 8m paid in cash
    expect(position.cash).toBe(17_000_000);
  });

  it('excludes soft-deleted rows from spend', () => {
    expect(position.spentCash).toBe(8_000_000);
    expect(position.spentBank).toBe(30_000_000);
  });

  it('conserves the total when a withdrawal moves money bank to cash', () => {
    const moved = cashPosition([], [capital({ type: 'withdrawal', amount: 1_000 })], {
      projectId: 'p1',
      initialBankFunds: 1_000,
      initialCashFunds: 0
    });
    expect(moved.bank + moved.cash).toBe(1_000);
  });

  it('adds a cash_deposit directly to cash without changing the bank balance', () => {
    const funded = cashPosition([], [capital({ type: 'cash_deposit', amount: 15_000_000 })], finance);
    expect(funded.bank).toBe(100_000_000);
    expect(funded.cash).toBe(20_000_000);
  });

  it('does not clamp an overspend at zero', () => {
    // A negative cash position is real information -- someone spent money the
    // project does not have recorded. Hiding it behind a 0 hides the problem.
    expect(cashPosition([expense({ amount: 999_000_000 })], [], finance).cash).toBeLessThan(0);
  });

  it('returns the opening balances for no activity', () => {
    expect(cashPosition([], [], finance)).toEqual({
      bank: 100_000_000,
      cash: 5_000_000,
      spentBank: 0,
      spentCash: 0
    });
  });
});

describe('formatVnd', () => {
  it('groups thousands and shows no decimal places', () => {
    const out = formatVnd(1_610_000);
    expect(out).toMatch(/1[.,]610[.,]000/);
    expect(out).not.toMatch(/[.,]\d{2}\s*₫?$/);
  });

  it('formats zero and negatives without throwing', () => {
    expect(formatVnd(0)).toMatch(/0/);
    expect(formatVnd(-1_000_000)).toMatch(/1[.,]000[.,]000/);
  });
});

describe('formatVndCompact', () => {
  it('shortens billions, millions and thousands per language', () => {
    expect(formatVndCompact(2_840_000_000)).toBe('2,84 tỷ ₫');
    expect(formatVndCompact(2_840_000_000, 'en')).toBe('2.84B ₫');
    expect(formatVndCompact(360_000_000)).toBe('360 tr ₫');
    expect(formatVndCompact(94_500_000, 'en')).toBe('94.5M ₫');
    expect(formatVndCompact(12_000)).toBe('12 k ₫');
    expect(formatVndCompact(500)).toBe('500 ₫');
  });
  it('keeps the sign on an overspend', () => {
    expect(formatVndCompact(-18_000_000, 'en')).toBe('-18M ₫');
  });
});

describe('budgetRows', () => {
  const ex = (category: any, amount: number, merchant = 'A', deletedAt?: string) =>
    ({ id: String(Math.random()), projectId: 'p', date: '2026-11-01', amount, category, merchant, note: '',
       paymentMethod: 'tiền_mặt', status: 'đã_xác_minh', createdAt: '', updatedAt: '', deletedAt }) as any;
  const q = (category: any, amount: number, status: 'signed' | 'draft', vendorName = 'A') =>
    ({ id: String(Math.random()), projectId: 'p', vendorName, title: '', category, amount, status, date: '2026-11-01', createdAt: '' }) as any;

  it('returns all nine categories, separating signed contracts from draft quotes', () => {
    const rows = budgetRows(
      [ex('pháp_lý', 13), ex('pháp_lý', 99, 'A', '2026-11-02')],
      { pháp_lý: 25 },
      [q('pháp_lý', 10, 'signed'), q('pháp_lý', 7, 'draft')]
    );
    expect(rows).toHaveLength(9);
    const r = rows.find((x) => x.category === 'pháp_lý')!;
    expect(r).toMatchObject({ limit: 25, spent: 13, invoiceCount: 1, signed: 10, planned: 7, remaining: 12 });
    expect(r.usedPct).toBeCloseTo(52);
    expect(rows.find((x) => x.category === 'chi_phí_khác')!.usedPct).toBeNull();
  });

  it('counts only unpaid signed contract balances as committed, per vendor', () => {
    const out = committedUnpaid(
      [ex('pháp_lý', 40, 'A'), ex('pháp_lý', 500, 'B')],
      [q('pháp_lý', 100, 'signed', 'A'), q('pháp_lý', 300, 'signed', 'B'), q('pháp_lý', 999, 'draft', 'C')]
    );
    expect(out).toEqual({ amount: 60, contracts: 2 });
  });
});
