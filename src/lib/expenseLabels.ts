import type { ExpenseCategory } from './expenseTypes';
import { getLanguage } from './i18n';

/**
 * Display metadata for the nine construction cost categories.
 *
 * Separate from expenseTypes.ts on purpose: that file is imported by
 * api/ocr.ts, which runs in a Vercel serverless function. Keeping labels,
 * icon names and examples out of it means the server bundle does not carry
 * presentation strings it will never render.
 *
 * Vietnamese is the primary label. `englishLabel` backs the EN toggle; both
 * come from Expense-Tracking's CATEGORY_METADATA.
 */

export const CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  pháp_lý: 'Pháp lý',
  tư_vấn_thiết_kế: 'Tư vấn & Thiết kế',
  phần_thô_nhân_công: 'Phần Thô — Nhân Công',
  phần_thô_vật_tư: 'Phần Thô — Vật Tư',
  hoàn_thiện_nhân_công: 'Hoàn Thiện — Nhân Công',
  hoàn_thiện_vật_tư: 'Hoàn Thiện — Vật Tư',
  nội_thất_thiết_bị: 'Thiết Bị Nội Thất',
  quản_lý_dự_án: 'Quản Lý Dự Án',
  chi_phí_khác: 'Chi Phí Khác'
};

export const CATEGORY_LABELS_EN: Record<ExpenseCategory, string> = {
  pháp_lý: 'Legal & Permitting',
  tư_vấn_thiết_kế: 'Consultancy & Design',
  phần_thô_nhân_công: 'Shell & Structure — Labour',
  phần_thô_vật_tư: 'Shell & Structure — Materials',
  hoàn_thiện_nhân_công: 'Finishes — Labour',
  hoàn_thiện_vật_tư: 'Finishes — Materials',
  nội_thất_thiết_bị: 'FF&E & Equipment',
  quản_lý_dự_án: 'Project Management',
  chi_phí_khác: 'Sundry & Miscellaneous'
};

/** Lucide icon names, resolved by the consuming component. */
export const CATEGORY_ICONS: Record<ExpenseCategory, string> = {
  pháp_lý: 'Scale',
  tư_vấn_thiết_kế: 'Compass',
  phần_thô_nhân_công: 'HardHat',
  phần_thô_vật_tư: 'Boxes',
  hoàn_thiện_nhân_công: 'Users',
  hoàn_thiện_vật_tư: 'Paintbrush',
  nội_thất_thiết_bị: 'Armchair',
  quản_lý_dự_án: 'Briefcase',
  chi_phí_khác: 'HelpCircle'
};

/**
 * The category name in the current language.
 *
 * This used to default to `'vi'` and every call site took the default, so
 * CATEGORY_LABELS_EN sat unused and the nine categories stayed Vietnamese
 * with the app in English -- on every chip, every ledger row and every budget
 * line, which is most of the words on the expense screens.
 *
 * Not routed through `t()`: both maps are keyed by the taxonomy code, which
 * is the stable identifier. Going via the Vietnamese text would make the
 * label depend on a string that is itself a translation.
 */
export function categoryLabel(
  c: ExpenseCategory,
  language: 'vi' | 'en' = getLanguage()
): string {
  return language === 'en' ? CATEGORY_LABELS_EN[c] : CATEGORY_LABELS[c];
}
