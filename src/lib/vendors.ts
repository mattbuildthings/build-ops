import type { ExpenseCategory } from './expenseTypes';
import type { Expense, VendorQuotation } from './expenses';
import type { ProjectContact } from './types';
import { removeVietnameseDiacritics } from './vietnamese';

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

/** "Bob Vu (Paint)" -- the name plus its note, wherever a partner is shown. */
export function contactDisplayName(c: Pick<ProjectContact, 'name' | 'role'>): string {
  const note = c.role?.trim();
  return note ? `${c.name} (${note})` : c.name;
}

/**
 * Only http(s) links are ever rendered as clickable (the database enforces
 * the same). Returns the URL to use, or null. A bare "facebook.com/..." gets
 * https:// added, since that is what people paste.
 */
export function safeLink(raw: string | null | undefined): string | null {
  const v = raw?.trim();
  if (!v) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(v) ? v : `https://${v}`;
  try {
    const u = new URL(withScheme);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (!u.hostname.includes('.')) return null;
    return u.toString();
  } catch {
    return null;
  }
}

/** Short label for a link: its host without "www.", e.g. "facebook.com". */
export function linkLabel(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

export interface VendorSummary {
  name: string;
  /** name + note when a partner record exists, else just the name. */
  displayName: string;
  group: VendorGroup;
  /** The hand-entered partner record for this name, when there is one. */
  contact?: ProjectContact;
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

export function buildVendors(
  expenses: Expense[],
  quotes: VendorQuotation[],
  contacts: ProjectContact[] = []
): VendorSummary[] {
  // A partner added by hand is the same vendor as invoices / quotes under the
  // same exact name; one added before any invoice still gets a card.
  const contactByName = new Map(contacts.map((c) => [c.name, c]));
  const byName = new Map<string, { ex: Expense[]; q: VendorQuotation[] }>();
  const slot = (name: string) => {
    let s = byName.get(name);
    if (!s) byName.set(name, (s = { ex: [], q: [] }));
    return s;
  };
  for (const e of expenses) if (!e.deletedAt && e.merchant.trim()) slot(e.merchant).ex.push(e);
  for (const q of quotes) if (q.vendorName.trim()) slot(q.vendorName).q.push(q);
  for (const c of contacts) if (c.name.trim()) slot(c.name);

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
      const contact = contactByName.get(name);
      return {
        name,
        displayName: contact ? contactDisplayName(contact) : name,
        // A type someone chose by hand wins over the one inferred from spend.
        group: contact?.kind ?? (top ? groupForCategory(top) : 'other'),
        contact,
        paid,
        invoiceCount: ex.length,
        contracted,
        quoted: q.filter((x) => x.status !== 'signed').reduce((s, x) => s + x.amount, 0),
        remaining: contracted - paid,
        overContract: contracted > 0 && paid > contracted,
        manDays: ex.reduce((s, e) => s + (e.manDays ?? 0), 0),
        lastDate: dates[dates.length - 1] ?? contact?.created_at?.slice(0, 10) ?? '',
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

/**
 * Đối Tác search: name, note ("what they sell") and phone, ignoring case and
 * Vietnamese accents -- "son" finds "Sơn Hà" -- and spaces in phone numbers.
 */
export function vendorMatches(v: VendorSummary, query: string): boolean {
  const q = removeVietnameseDiacritics(query);
  if (!q) return true;
  const text = removeVietnameseDiacritics(`${v.name} ${v.contact?.role ?? ''}`);
  if (text.includes(q)) return true;
  const digits = query.replace(/\D/g, '');
  return digits.length >= 3 && (v.contact?.phone ?? '').replace(/\D/g, '').includes(digits);
}
