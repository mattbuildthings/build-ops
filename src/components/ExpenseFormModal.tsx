import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronUp, ExternalLink, Maximize2, Sparkles, X } from 'lucide-react';
import { EXPENSE_CATEGORIES, type ExpenseCategory } from '../lib/expenseTypes';
import { categoryLabel } from '../lib/expenseLabels';
import { createExpense, formatVnd, updateExpense, type Expense } from '../lib/expenses';
import { signedReceiptUrl } from '../lib/expenseMedia';
import { Badge } from './ui/Badge';
import { Button } from './ui/Button';
import { Dialog } from './ui/Dialog';
import { Input } from './ui/Input';
import { Select } from './ui/Select';
import { t } from '../lib/i18n';
import { fetchContacts } from '../lib/inboxData';

/**
 * One form for every way an expense is created or changed.
 *
 * Expense-Tracking had four overlapping modals -- UploadModal's review step,
 * ManualInvoiceModal, ExpenseDetailModal and part of QuotationModal -- each
 * with its own copy of the same fields and its own slightly different
 * validation. They drifted: the manual form accepted a blank merchant that
 * the review step rejected, and only one of them recalculated unit cost.
 * Porting four near-duplicates would have carried that forward, so this is
 * one component with a `mode`.
 */

export type ExpenseFormMode = 'create' | 'review' | 'edit';

export interface ExpenseDraft {
  date: string;
  amount: string;
  quantity: string;
  unit: string;
  unitCost: string;
  category: ExpenseCategory;
  subCategory: string;
  merchant: string;
  note: string;
  manDays: string;
  paymentMethod: 'tiền_mặt' | 'chuyển_khoản';
}

interface ExpenseFormModalProps {
  mode: ExpenseFormMode;
  projectId: string;
  /** Prefilled by OCR in `review`, by the existing row in `edit`. */
  initial?: Partial<ExpenseDraft>;
  /** Only in `review`: what the model reported, shown so a person can judge it. */
  ocr?: { confidenceScore?: number; aiReasoning?: string; imageType?: string };
  /** Only in `review`: storage path of the already-uploaded receipt. */
  imagePath?: string | null;
  existing?: Expense;
  onClose: () => void;
  onSaved: () => void;
}

const today = () => new Date().toISOString().split('T')[0];

const emptyDraft = (): ExpenseDraft => ({
  date: today(),
  amount: '',
  quantity: '',
  unit: '',
  unitCost: '',
  category: 'phần_thô_vật_tư',
  subCategory: '',
  merchant: '',
  note: '',
  manDays: '',
  paymentMethod: 'tiền_mặt'
});

/** Accepts "1.610.000", "1,610,000" and "1610000" alike — people paste all three. */
function parseVnd(raw: string): number | null {
  const digits = raw.replace(/[^\d]/g, '');
  if (!digits) return null;
  const n = Number(digits);
  return Number.isFinite(n) ? n : null;
}

export const ExpenseFormModal: React.FC<ExpenseFormModalProps> = ({
  mode,
  projectId,
  initial,
  ocr,
  imagePath,
  existing,
  onClose,
  onSaved
}) => {
  const [draft, setDraft] = useState<ExpenseDraft>(() => ({ ...emptyDraft(), ...initial }));
  const [saving, setSaving] = useState(false);
  const [partnerNames, setPartnerNames] = useState<string[]>([]);
  useEffect(() => {
    void fetchContacts(projectId).then((cs) => setPartnerNames(cs.map((c) => c.name)));
  }, [projectId]);
  const [error, setError] = useState<string | null>(null);
  const [receiptUrl, setReceiptUrl] = useState<string | null>(null);
  const [receiptExpanded, setReceiptExpanded] = useState(true);
  const [zoomReceipt, setZoomReceipt] = useState(false);

  const path = imagePath ?? existing?.imagePath ?? null;

  useEffect(() => {
    let cancelled = false;
    if (path) {
      void signedReceiptUrl(path).then((u) => {
        if (!cancelled) setReceiptUrl(u);
      });
    }
    return () => {
      cancelled = true;
    };
  }, [path]);

  const set = <K extends keyof ExpenseDraft>(k: K, v: ExpenseDraft[K]) =>
    setDraft((d) => ({ ...d, [k]: v }));

  const amount = parseVnd(draft.amount);

  /**
   * Quantity × unit cost is offered, never imposed.
   *
   * Expense-Tracking's rule: amount is authoritative and must never be
   * silently overwritten by a recalculation. An invoice total frequently
   * differs from quantity × unit price because of rounding, VAT or a
   * discount, and the printed total is the one that has to reconcile.
   */
  const derived = useMemo(() => {
    const q = Number(draft.quantity.replace(/[^\d.]/g, ''));
    const uc = parseVnd(draft.unitCost);
    if (!q || !uc) return null;
    return Math.round(q * uc);
  }, [draft.quantity, draft.unitCost]);

  const mismatch = derived !== null && amount !== null && derived !== amount;

  const valid = amount !== null && amount >= 0 && draft.merchant.trim() !== '' && !!draft.date;

  const handleSave = async () => {
    if (!valid || amount === null) return;
    setSaving(true);
    setError(null);

    const payload = {
      date: draft.date,
      amount,
      quantity: Number(draft.quantity.replace(/[^\d.]/g, '')) || undefined,
      unit: draft.unit.trim() || undefined,
      unitCost: parseVnd(draft.unitCost) ?? undefined,
      category: draft.category,
      subCategory: draft.subCategory.trim() || undefined,
      merchant: draft.merchant.trim(),
      note: draft.note.trim(),
      manDays: Number(draft.manDays.replace(/[^\d.]/g, '')) || undefined,
      paymentMethod: draft.paymentMethod,
      imagePath: path ?? undefined,
      imageType: (ocr?.imageType as Expense['imageType']) ?? existing?.imageType,
      confidenceScore: ocr?.confidenceScore ?? existing?.confidenceScore,
      aiReasoning: ocr?.aiReasoning ?? existing?.aiReasoning
    };

    const ok =
      mode === 'edit' && existing
        ? await updateExpense(existing.id, projectId, payload)
        : await createExpense(projectId, payload as any);

    setSaving(false);
    if (ok) {
      onSaved();
      onClose();
    } else {
      setError(t('Không lưu được. Kiểm tra kết nối rồi thử lại.'));
    }
  };

  const title =
    mode === 'review' ? t('Kiểm tra hóa đơn') : mode === 'edit' ? t('Sửa chi phí') : t('Nhập chi phí');

  return (
    <Dialog
      title={title}
      onClose={onClose}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>{t('Hủy')}</Button>
          <Button variant="primary" onClick={handleSave} disabled={!valid || saving}>
            {saving ? t('Đang lưu…') : mode === 'edit' ? t('Lưu') : t('Thêm vào sổ')}
          </Button>
        </>
      }
    >
      <div className="grid gap-3 pb-1">
        {/* OCR provenance ------------------------------------------------- */}
        {mode === 'review' && ocr && (
          <div className="rounded-[8px] bg-card-alt p-3">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-accent shrink-0" />
              <span className="text-xs font-semibold text-ink">{t('AI đã đọc hóa đơn')}</span>
              {ocr.confidenceScore != null && (
                <Badge
                  tone={
                    ocr.confidenceScore >= 90
                      ? 'success'
                      : ocr.confidenceScore >= 70
                        ? 'warning'
                        : 'danger'
                  }
                >
                  {Math.round(ocr.confidenceScore)}%
                </Badge>
              )}
            </div>
            {ocr.aiReasoning && <p className="text-xs text-ink-soft mt-1.5">{ocr.aiReasoning}</p>}
            {/* Said plainly, because the predecessor auto-filed high scores as
                verified and that is exactly how invented numbers got in. */}
            <p className="text-xs text-ink-faint mt-1.5">{t('Hãy đối chiếu với hóa đơn trước khi lưu. Mọi khoản đều ở trạng thái “cần kiểm tra” cho đến khi bạn xác minh.')}</p>
          </div>
        )}

        {receiptUrl && (
          <div className="rounded-[10px] border border-border bg-card-alt overflow-hidden">
            <div className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-border/70">
              <button
                type="button"
                onClick={() => setReceiptExpanded((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs font-bold text-ink cursor-pointer"
              >
                {receiptExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                <span>{receiptExpanded ? t('Ẩn ảnh hóa đơn') : t('Xem ảnh hóa đơn')}</span>
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setZoomReceipt(true)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-accent hover:underline cursor-pointer"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                  <span>{t('Phóng to')}</span>
                </button>
                <a
                  href={receiptUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center text-ink-soft hover:text-accent"
                  title={t('Mở ảnh gốc')}
                  aria-label={t('Mở ảnh gốc')}
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            </div>
            {receiptExpanded && (
              <button
                type="button"
                onClick={() => setZoomReceipt(true)}
                className="block w-full p-2 cursor-zoom-in"
                aria-label={t('Phóng to')}
              >
                <img
                  src={receiptUrl}
                  alt={t('Hóa đơn')}
                  className="w-full max-h-52 object-contain rounded-[6px] bg-paper"
                />
              </button>
            )}
          </div>
        )}

        {zoomReceipt && receiptUrl && (
          <div
            className="fixed inset-0 z-[70] bg-black/85 flex flex-col items-center justify-center p-4"
            onClick={() => setZoomReceipt(false)}
          >
            <button
              type="button"
              onClick={() => setZoomReceipt(false)}
              className="absolute top-4 right-4 w-10 h-10 rounded-full bg-paper/90 text-ink flex items-center justify-center shadow-lg cursor-pointer"
              aria-label={t('Đóng')}
            >
              <X className="w-5 h-5" />
            </button>
            <img
              src={receiptUrl}
              alt={t('Hóa đơn')}
              className="max-w-full max-h-[85vh] object-contain rounded-[10px]"
              onClick={(e) => e.stopPropagation()}
            />
          </div>
        )}

        {/* Amount — the field that matters most, so it leads and is biggest */}
        <Input
          label={t('Số tiền (VND) *')}
          inputMode="numeric"
          value={draft.amount}
          onChange={(e) => set('amount', e.target.value)}
          placeholder="1.610.000"
          className="font-mono text-base"
        />
        {amount !== null && (
          <p className="text-xs text-ink-faint -mt-2 font-mono">{formatVnd(amount)}</p>
        )}

        {mismatch && (
          <div className="flex items-start gap-2 rounded-[8px] bg-warning-soft p-2.5">
            <AlertTriangle className="w-4 h-4 text-warning shrink-0 mt-0.5" />
            <div className="text-xs text-ink-soft">{t('Số lượng × đơn giá =')}<strong className="font-mono">{formatVnd(derived!)}</strong>{t(', khác với tổng đã nhập.')}<button
                type="button"
                onClick={() => set('amount', String(derived))}
                className="ml-1 underline text-accent"
              >{t('Dùng số này')}</button>
              <span className="block text-ink-faint mt-0.5">{t('Tổng trên hóa đơn luôn được ưu tiên — chênh lệch thường do VAT hoặc làm tròn.')}</span>
            </div>
          </div>
        )}

        <Input
          label={t('Nhà cung cấp *')}
          value={draft.merchant}
          onChange={(e) => set('merchant', e.target.value)}
          placeholder={t('ĐẠI LÝ XI MĂNG MINH ĐỨC')}
          list="partner-names"
        />
        {/* Partners added on Đối Tác, so a hand-typed merchant matches them exactly. */}
        <datalist id="partner-names">
          {partnerNames.map((n) => <option key={n} value={n} />)}
        </datalist>

        <Select
          label={t('Hạng mục *')}
          value={draft.category}
          onChange={(e) => set('category', e.target.value as ExpenseCategory)}
          options={EXPENSE_CATEGORIES.map((c) => ({ value: c, label: categoryLabel(c) }))}
        />

        <Input
          label={t('Hạng mục phụ')}
          value={draft.subCategory}
          onChange={(e) => set('subCategory', e.target.value)}
          placeholder={t('Xi Măng Holcim & Gạch Ống')}
        />

        <div className="grid grid-cols-3 gap-2">
          <Input
            label={t('Số lượng')}
            inputMode="decimal"
            value={draft.quantity}
            onChange={(e) => set('quantity', e.target.value)}
          />
          <Input label={t('Đơn vị')} value={draft.unit} onChange={(e) => set('unit', e.target.value)} placeholder="bao" />
          <Input
            label={t('Đơn giá')}
            inputMode="numeric"
            value={draft.unitCost}
            onChange={(e) => set('unitCost', e.target.value)}
          />
        </div>

        <div className="grid grid-cols-2 gap-2">
          <Input
            label={t('Ngày *')}
            type="date"
            value={draft.date}
            onChange={(e) => set('date', e.target.value)}
          />
          <Input
            label={t('Công')}
            inputMode="decimal"
            value={draft.manDays}
            onChange={(e) => set('manDays', e.target.value)}
          />
        </div>

        <Select
          label={t('Thanh toán')}
          value={draft.paymentMethod}
          onChange={(e) => set('paymentMethod', e.target.value as ExpenseDraft['paymentMethod'])}
          options={[
            { value: 'tiền_mặt', label: t('Tiền mặt') },
            { value: 'chuyển_khoản', label: t('Chuyển khoản') }
          ]}
        />

        <Input
          label={t('Ghi chú')}
          value={draft.note}
          onChange={(e) => set('note', e.target.value)}
          placeholder={t('Xi Măng Holcim, Gạch Ống, D8 142')}
        />

        {!valid && (
          <p className="text-xs text-ink-faint">{t('Cần có số tiền, nhà cung cấp và ngày.')}</p>
        )}
        {error && <p className="text-xs text-danger">{error}</p>}
      </div>
    </Dialog>
  );
};
