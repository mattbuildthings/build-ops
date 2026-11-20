import type { ExpenseCategory } from './expenseTypes';
import type { Expense, VendorQuotation } from './expenses';

/**
 * Vendors for the Đối Tác tab, derived -- there is no vendor table. A vendor
 * is a name that appears as an invoice merchant or a quotation vendor.
 * Matching is by exact name (see CLAUDE.md "Vendor balances reconcile by
 * exact string"). Pure; tested in vendors.test.ts.
 */

/** The old Expense-Tracking app's four partner groups, derived from category. */
export type VendorGroup = 'crew' | 'materials' | 'ffe' | 'other';

export const VENDOR_GROUPS: Array<{ id: VendorGroup; vi: string; en: string }> = [
  { id: 'crew', vi: 'Thợ & đội thi công', en: 'Work crews' },
  { id: 'materials', vi: 'Vật liệu xây dựng', en: 'Building materials' },
  { id: 'ffe', vi: 'Thiết bị & nội thất', en: 'Fixtures & furniture' },
  { id: 'other', vi: 'Dịch vụ khác', en: 'Other services' }
];

export function groupForCategory(c: ExpenseCategory): VendorGroup {
  if (c === 'phần_thô_nhân_công' || c === 'hoàn_thiện_nhân_công') return 'crew';
  if (c === 'phần_thô_vật_tư' || c === 'hoàn_thiện_vật_tư') return 'materials';
  if (c === 'nội_thất_thiết_bị') return 'ffe';
  return 'other';
}

export interface VendorSummary {
  name: string;
  group: VendorGroup;
  paid: number;
  invoiceCount: number;
  /** Sum of SIGNED contracts. */
  contracted: number;
  /** Sum of draft quotations (planned, not committed). */
  quoted: number;
  /** contracted - paid; only meaningful when contracted > 0. */
  remaining: number;
  overContract: boolean;
  manDays: number;
  lastDate: string;
  expenses: Expense[];
  quotes: VendorQuotation[];
}

export function buildVendors(expenses: Expense[], quotes: VendorQuotation[]): VendorSummary[] {
  const byName = new Map<string, { ex: Expense[]; q: VendorQuotation[] }>();
  const slot = (name: string) => {
    let s = byName.get(name);
    if (!s) byName.set(name, (s = { ex: [], q: [] }));
    return s;
  };
  for (const e of expenses) if (!e.deletedAt && e.merchant.trim()) slot(e.merchant).ex.push(e);
  for (const q of quotes) if (q.vendorName.trim()) slot(q.vendorName).q.push(q);

  return [...byName.entries()]
    .map(([name, { ex, q }]) => {
      // The vendor's group is that of the category it was paid (or quoted)
      // the most in.
      const weight = new Map<ExpenseCategory, number>();
      for (const e of ex) weight.set(e.category, (weight.get(e.category) ?? 0) + e.amount);
      for (const x of q) weight.set(x.category, (weight.get(x.category) ?? 0) + x.amount);
      const top = [...weight.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
      const paid = ex.reduce((s, e) => s + e.amount, 0);
      const contracted = q.filter((x) => x.status === 'signed').reduce((s, x) => s + x.amount, 0);
      const dates = [...ex.map((e) => e.date), ...q.map((x) => x.date)].sort();
      return {
        name,
        group: top ? groupForCategory(top) : 'other',
        paid,
        invoiceCount: ex.length,
        contracted,
        quoted: q.filter((x) => x.status !== 'signed').reduce((s, x) => s + x.amount, 0),
        remaining: contracted - paid,
        overContract: contracted > 0 && paid > contracted,
        manDays: ex.reduce((s, e) => s + (e.manDays ?? 0), 0),
        lastDate: dates[dates.length - 1] ?? '',
        expenses: [...ex].sort((a, b) => (a.date < b.date ? 1 : -1)),
        quotes: [...q].sort((a, b) => (a.date < b.date ? 1 : -1))
      };
    })
    .sort((a, b) => (a.lastDate < b.lastDate ? 1 : a.lastDate > b.lastDate ? -1 : a.name.localeCompare(b.name)));
}

/** The most recent invoices and quotations together, newest first (Báo Cáo). */
export type VendorActivity =
  | { kind: 'invoice'; date: string; vendor: string; amount: number; expense: Expense }
  | { kind: 'quote'; date: string; vendor: string; amount: number; quote: VendorQuotation };

export function recentVendorActivity(expenses: Expense[], quotes: VendorQuotation[], limit = 5): VendorActivity[] {
  const all: Array<VendorActivity & { at: string }> = [
    ...expenses
      .filter((e) => !e.deletedAt)
      .map((e) => ({ kind: 'invoice' as const, date: e.date, vendor: e.merchant || '—', amount: e.amount, expense: e, at: e.createdAt })),
    ...quotes.map((q) => ({ kind: 'quote' as const, date: q.date, vendor: q.vendorName, amount: q.amount, quote: q, at: q.createdAt }))
  ];
  return all
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (a.at < b.at ? 1 : -1)))
    .slice(0, limit)
    .map(({ at: _at, ...rest }) => rest as unknown as VendorActivity);
}
