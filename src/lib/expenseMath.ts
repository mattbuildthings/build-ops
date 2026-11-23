import { EXPENSE_CATEGORIES, type ExpenseCategory } from './expenseTypes';
import type { CapitalTransaction, CategoryBudgets, Expense, ProjectFinance, VendorQuotation } from './expenses';

/**
 * Pure derivations over expense data. No I/O, no Supabase import.
 *
 * Split out of expenses.ts deliberately. These are the numbers the ledger,
 * the BVA view, the weekly report and the export all show, and the
 * predecessor computed them in three separate components, where they drifted.
 * One implementation, no side effects, directly testable -- which matters
 * more here than anywhere else in the app, because a quietly wrong subtotal
 * in a bookkeeping tool does not look like a bug, it looks like a number.
 */

export interface CategoryTotal {
  category: ExpenseCategory;
  total: number;
  count: number;
  budget: number;
  remaining: number;
  /** Percent of budget consumed; null when no budget is set. */
  usedPct: number | null;
}

//
// Kept here rather than in components so the ledger, the BVA view and the
// export all agree. The predecessor computed totals in three places and they
// drifted.
// ---------------------------------------------------------------------------

export function totalsByCategory(
  expenses: Expense[],
  budgets: CategoryBudgets
): CategoryTotal[] {
  const acc = new Map<ExpenseCategory, { total: number; count: number }>();

  for (const e of expenses) {
    if (e.deletedAt) continue;
    const cur = acc.get(e.category) ?? { total: 0, count: 0 };
    cur.total += e.amount;
    cur.count += 1;
    acc.set(e.category, cur);
  }

  // Include categories that have a budget but no spend yet -- an untouched
  // budget line is information, not an empty row to hide.
  for (const cat of Object.keys(budgets) as ExpenseCategory[]) {
    if (!acc.has(cat)) acc.set(cat, { total: 0, count: 0 });
  }

  return [...acc.entries()]
    .map(([category, { total, count }]) => {
      const budget = budgets[category] ?? 0;
      return {
        category,
        total,
        count,
        budget,
        remaining: budget - total,
        usedPct: budget > 0 ? (total / budget) * 100 : null
      };
    })
    .sort((a, b) => b.total - a.total);
}

/**
 * Bank and cash position.
 *
 * `deposit` adds to the bank, `cash_deposit` adds directly to cash on hand,
 * and `withdrawal` moves money from the bank to cash on hand. A cash-paid
 * expense reduces cash on hand and a transfer reduces the bank.
 */
export function cashPosition(
  expenses: Expense[],
  capital: CapitalTransaction[],
  finance: ProjectFinance
): { bank: number; cash: number; spentBank: number; spentCash: number } {
  let bank = finance.initialBankFunds;
  let cash = finance.initialCashFunds;

  for (const t of capital) {
    if (t.type === 'deposit') bank += t.amount;
    else if (t.type === 'cash_deposit') cash += t.amount;
    else {
      bank -= t.amount;
      cash += t.amount;
    }
  }

  let spentBank = 0;
  let spentCash = 0;
  for (const e of expenses) {
    if (e.deletedAt) continue;
    if (e.paymentMethod === 'chuyển_khoản') spentBank += e.amount;
    else spentCash += e.amount;
  }

  return { bank: bank - spentBank, cash: cash - spentCash, spentBank, spentCash };
}

/** VND, no decimals, grouped — e.g. 1.610.000 ₫ */
export function formatVnd(amount: number): string {
  return new Intl.NumberFormat('vi-VN', {
    style: 'currency',
    currency: 'VND',
    maximumFractionDigits: 0
  }).format(amount);
}

/**
 * Short VND for tight chrome (sidebar, top bar), where 1.501.190.000 ₫ does
 * not fit -- e.g. `2,84 tỷ ₫` / `2.84B ₫`. Ledger and KPI figures keep the
 * full formatVnd: this is for at-a-glance labels, never for bookkeeping.
 */
export function formatVndCompact(amount: number, lang: 'vi' | 'en' = 'vi'): string {
  const abs = Math.abs(amount);
  const sign = amount < 0 ? '-' : '';
  const units: Array<[number, string, string]> = [
    [1e9, ' tỷ', 'B'],
    [1e6, ' tr', 'M'],
    [1e3, ' k', 'K']
  ];
  for (const [size, vi, en] of units) {
    if (abs >= size) {
      const n = abs / size;
      const digits = n >= 100 ? 0 : n >= 10 ? 1 : 2;
      const text = new Intl.NumberFormat(lang === 'vi' ? 'vi-VN' : 'en-US', {
        maximumFractionDigits: digits
      }).format(n);
      return `${sign}${text}${lang === 'vi' ? vi : en} ₫`;
    }
  }
  return `${sign}${abs} ₫`;
}


/**
 * One row per category for the Ngân sách view -- all nine, in taxonomy order,
 * whether or not anything has been spent or budgeted.
 *
 *   limit     the category budget (0 = not set)
 *   spent     live invoices in the category
 *   signed    signed contracts in the category (committed future spend)
 *   planned   draft quotations: shown on their own, never counted as spent or
 *             committed -- a quote nobody has agreed to is a plan, not a cost
 *   remaining limit - spent
 */
export interface BudgetRow {
  category: ExpenseCategory;
  limit: number;
  spent: number;
  invoiceCount: number;
  signed: number;
  signedCount: number;
  planned: number;
  plannedCount: number;
  remaining: number;
  usedPct: number | null;
}

export function budgetRows(
  expenses: Expense[],
  budgets: CategoryBudgets,
  quotes: VendorQuotation[]
): BudgetRow[] {
  return EXPENSE_CATEGORIES.map((category) => {
    const inv = expenses.filter((e) => !e.deletedAt && e.category === category);
    const q = quotes.filter((x) => x.category === category);
    const signedQ = q.filter((x) => x.status === 'signed');
    const draftQ = q.filter((x) => x.status !== 'signed');
    const limit = budgets[category] ?? 0;
    const spent = inv.reduce((s, e) => s + e.amount, 0);
    return {
      category,
      limit,
      spent,
      invoiceCount: inv.length,
      signed: signedQ.reduce((s, x) => s + x.amount, 0),
      signedCount: signedQ.length,
      planned: draftQ.reduce((s, x) => s + x.amount, 0),
      plannedCount: draftQ.length,
      remaining: limit - spent,
      usedPct: limit > 0 ? (spent / limit) * 100 : null
    };
  });
}

/**
 * Money owed on signed contracts: for each vendor with a signed contract,
 * contract value minus what has been paid to them (never below zero -- an
 * overpaid vendor does not reduce what the others are owed). Vendors are
 * matched by exact name, the same rule as the vendor balances.
 */
export function committedUnpaid(expenses: Expense[], quotes: VendorQuotation[]): { amount: number; contracts: number } {
  const signed = quotes.filter((q) => q.status === 'signed');
  const byVendor = new Map<string, number>();
  for (const q of signed) byVendor.set(q.vendorName, (byVendor.get(q.vendorName) ?? 0) + q.amount);
  let amount = 0;
  for (const [vendor, contracted] of byVendor) {
    const paid = expenses.filter((e) => !e.deletedAt && e.merchant === vendor).reduce((s, e) => s + e.amount, 0);
    amount += Math.max(0, contracted - paid);
  }
  return { amount, contracts: signed.length };
}
