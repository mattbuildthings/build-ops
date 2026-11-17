/**
 * Shared construction-cost vocabulary.
 *
 * These nine category codes come from the Expense-Tracking app, where they
 * were the better-developed of the two taxonomies, and they are promoted here
 * to be the single vocabulary for the merged app. Both halves must emit the
 * same codes: /api/ocr classifies an invoice into one, and /api/extract should
 * classify materials and labour mentioned in a voice memo into the same set,
 * so a spoken "nhận 20 bao xi măng" and a photographed cement invoice land in
 * the same bucket.
 *
 * Phase 2 brings only what the AI routes need. The presentation metadata
 * (labels, icons, colours, examples) and the full ExpenseItem / VendorQuotation
 * / CapitalTransaction interfaces arrive with the expense views in phase 4.
 *
 * Do not add, remove or rename a code without a migration: these strings are
 * persisted in the database and appear in exported spreadsheets.
 */

export type ExpenseCategory =
  | 'pháp_lý'                // Legal & permitting: GPXD, PCCC, land survey
  | 'tư_vấn_thiết_kế'        // Consultancy & design: architecture, structure, ME, TVGS
  | 'phần_thô_nhân_công'     // Shell & structure, labour: piling, framing, masonry
  | 'phần_thô_vật_tư'        // Shell & structure, materials: rebar, concrete, brick, cement
  | 'hoàn_thiện_nhân_công'   // Finishes, labour: tiling, painting, ME install
  | 'hoàn_thiện_vật_tư'      // Finishes, materials: tiles, paint, plasterboard, sanitaryware
  | 'nội_thất_thiết_bị'      // FF&E & equipment: cabinetry, HVAC, kitchen
  | 'quản_lý_dự_án'          // Project management & site soft costs: site office, security, PPE
  | 'chi_phí_khác';          // Sundry & miscellaneous

/** Every valid code, for runtime validation of model output. */
export const EXPENSE_CATEGORIES: readonly ExpenseCategory[] = [
  'pháp_lý',
  'tư_vấn_thiết_kế',
  'phần_thô_nhân_công',
  'phần_thô_vật_tư',
  'hoàn_thiện_nhân_công',
  'hoàn_thiện_vật_tư',
  'nội_thất_thiết_bị',
  'quản_lý_dự_án',
  'chi_phí_khác'
] as const;

export type PaymentMethod = 'chuyển_khoản' | 'tiền_mặt';

export type InvoiceImageType = 'receipt' | 'bank_transfer' | 'handwritten';

/**
 * What /api/ocr returns for one invoice photo.
 *
 * `amount` is authoritative. Quantity and unitCost may be recomputed from each
 * other, but neither may silently overwrite a total the user typed -- a rule
 * carried over from Expense-Tracking's CLAUDE.md.
 *
 * `confidenceScore` is the model's own estimate and nothing more. It must
 * never be treated as verification: the predecessor app auto-filed anything
 * scoring >= 90 as "đã_xác_minh", which meant a fabricated fallback result
 * carrying a hardcoded 95 entered the ledger marked verified. A human confirms
 * before an expense is booked.
 */
export interface ParsedInvoice {
  amount: number;
  quantity?: number;
  unit?: string;
  unitCost?: number;
  category: ExpenseCategory;
  subCategory?: string;
  manDays?: number;
  merchant: string;
  note: string;
  paymentMethod: PaymentMethod;
  date: string; // YYYY-MM-DD
  confidenceScore: number; // 0-100, model self-report
  aiReasoning: string;
  imageType: InvoiceImageType;
}

/**
 * Coerce a model-supplied category into a valid code.
 *
 * The model occasionally returns a near-miss ('vật_liệu', 'sơn', 'thợ_xây')
 * rather than one of the nine. Mapping those beats writing an invalid string
 * into the database, and anything unrecognised falls to 'chi_phí_khác' rather
 * than throwing -- a misfiled expense a human can recategorise is better than
 * a failed upload.
 */
export function sanitizeCategory(raw: unknown): ExpenseCategory {
  const cat = typeof raw === 'string' ? raw.trim() : '';
  if ((EXPENSE_CATEGORIES as readonly string[]).includes(cat)) {
    return cat as ExpenseCategory;
  }

  const aliases: Record<string, ExpenseCategory> = {
    vật_liệu: 'phần_thô_vật_tư',
    vật_liệu_thô: 'phần_thô_vật_tư',
    xi_măng: 'phần_thô_vật_tư',
    gạch: 'phần_thô_vật_tư',
    sắt_thép: 'phần_thô_vật_tư',
    bê_tông: 'phần_thô_vật_tư',
    vật_liệu_hoàn_thiện: 'hoàn_thiện_vật_tư',
    sơn: 'hoàn_thiện_vật_tư',
    nhân_công: 'phần_thô_nhân_công',
    thợ_xây: 'phần_thô_nhân_công',
    thiết_bị: 'nội_thất_thiết_bị',
    nội_thất: 'nội_thất_thiết_bị'
  };

  return aliases[cat] ?? 'chi_phí_khác';
}

/** Coerce a model-supplied payment method; cash is the site default. */
export function sanitizePaymentMethod(raw: unknown): PaymentMethod {
  return raw === 'chuyển_khoản' ? 'chuyển_khoản' : 'tiền_mặt';
}
