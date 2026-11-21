import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { EXPENSE_CATEGORIES, type ExpenseCategory } from '../lib/expenseTypes';
import { categoryLabel } from '../lib/expenseLabels';
import {
  deleteVendorQuotation,
  formatVnd,
  saveVendorQuotation,
  updateVendorQuotation,
  type Expense,
  type VendorQuotation
} from '../lib/expenses';
import { Button } from './ui/Button';
import { Dialog } from './ui/Dialog';
import { Input } from './ui/Input';
import { Select } from './ui/Select';
import { t } from '../lib/i18n';
import type { ProjectContact } from '../lib/types';
import { fetchContacts } from '../lib/inboxData';

/**
 * Record a vendor contract or quotation.
 *
 * This is the missing half of the vendor view: without it the "Hợp đồng"
 * column is always empty, so contract-vs-paid can never be reconciled and
 * there is no way to see that a vendor has been overpaid against their quote.
 *
 * THE NAME HAS TO MATCH EXACTLY
 * -----------------------------
 * Vendor balances are reconciled by matching `vendor_quotations.vendor_name`
 * against `expenses.merchant` as an exact string. There is no vendor table and
 * no id joining the two, because invoices arrive by OCR with whatever the
 * receipt header says. So a contract entered as "Holcim" against invoices
 * reading "CTY XI MĂNG HOLCIM" silently reconciles to nothing: the contract
 * shows unpaid, the payments show uncontracted, and both numbers are wrong
 * without anything looking broken.
 *
 * Rather than leave that to chance, the field suggests merchant names already
 * in the ledger and warns when a typed name matches none of them. The warning
 * does not block -- a contract signed before the first invoice legitimately
 * has no match yet.
 */

interface QuotationFormModalProps {
  projectId: string;
  /** Existing expenses, used to suggest and validate the vendor name. */
  expenses: Expense[];
  /** Present when correcting a contract rather than entering one. */
  existing?: VendorQuotation;
  /** Pre-fill for a new quote, e.g. from a budget category or a vendor card. */
  initialCategory?: ExpenseCategory;
  initialVendor?: string;
  onClose: () => void;
  onSaved: () => void;
}

const today = () => new Date().toISOString().split('T')[0];

/** Accepts "1.610.000", "1,610,000" and "1610000" alike. */
function parseVnd(raw: string): number | null {
  const digits = raw.replace(/[^\d]/g, '');
  if (!digits) return null;
  const n = Number(digits);
  return Number.isFinite(n) ? n : null;
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

export const QuotationFormModal: React.FC<QuotationFormModalProps> = ({
  projectId,
  expenses,
  existing,
  initialCategory,
  initialVendor,
  onClose,
  onSaved
}) => {
  const [vendorName, setVendorName] = useState(existing?.vendorName ?? initialVendor ?? '');
  const [title, setTitle] = useState(existing?.title ?? '');
  const [category, setCategory] = useState<ExpenseCategory>(existing?.category ?? initialCategory ?? 'phần_thô_vật_tư');
  const [subCategory, setSubCategory] = useState(existing?.subCategory ?? '');
  const [amountStr, setAmountStr] = useState(existing ? String(existing.amount) : '');
  const [status, setStatus] = useState<'signed' | 'draft'>(existing?.status ?? 'signed');
  const [date, setDate] = useState(existing?.date ?? today());
  const [note, setNote] = useState(existing?.note ?? '');
  const [saving, setSaving] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [contacts, setContacts] = useState<ProjectContact[]>([]);
  useEffect(() => {
    void fetchContacts(projectId).then(setContacts);
  }, [projectId]);

  /** Distinct merchants already in the ledger, most-spent first. */
  const knownVendors = useMemo(() => {
    const totals = new Map<string, number>();
    for (const e of expenses) {
      if (e.deletedAt || !e.merchant.trim()) continue;
      totals.set(e.merchant, (totals.get(e.merchant) ?? 0) + e.amount);
    }
    const fromLedger = [...totals.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name);
    // Partners first: a name typed on Đối Tác is the one to match.
    const fromPartners = contacts.map((c) => c.name).filter((n) => n.trim());
    return [...new Set([...fromPartners, ...fromLedger])];
  }, [expenses, contacts]);

  const amount = parseVnd(amountStr);
  const trimmed = vendorName.trim();

  const exactMatch = knownVendors.some((v) => v === trimmed);
  /** Caught a near-miss: same name bar case or spacing. Worth offering. */
  const nearMatch = useMemo(
    () => (exactMatch ? null : knownVendors.find((v) => norm(v) === norm(trimmed)) ?? null),
    [knownVendors, trimmed, exactMatch]
  );

  const alreadyPaid = useMemo(
    () =>
      expenses
        .filter((e) => !e.deletedAt && e.merchant === trimmed)
        .reduce((s, e) => s + e.amount, 0),
    [expenses, trimmed]
  );

  const valid = trimmed !== '' && amount !== null && amount > 0 && !!date;

  const handleSave = async () => {
    if (!valid || amount === null) return;
    setSaving(true);
    setError(null);

    const payload = {
      vendorName: trimmed,
      title: title.trim() || `${t('Hợp đồng')} ${trimmed}`,
      category,
      subCategory: subCategory.trim() || undefined,
      amount,
      status,
      date,
      note: note.trim() || undefined
    };

    const ok = existing
      ? await updateVendorQuotation(existing.id, projectId, payload)
      : await saveVendorQuotation(projectId, payload);

    setSaving(false);
    if (ok) {
      onSaved();
      onClose();
    } else {
      setError(t('Không lưu được. Kiểm tra kết nối và quyền ghi, rồi thử lại.'));
    }
  };

  const handleDelete = async () => {
    if (!existing) return;
    setSaving(true);
    setError(null);
    const ok = await deleteVendorQuotation(existing);
    setSaving(false);
    if (ok) {
      onSaved();
      onClose();
    } else {
      setError(t('Không xóa được. Kiểm tra quyền ghi, rồi thử lại.'));
    }
  };

  return (
    <Dialog
      title={existing ? t('Sửa hợp đồng / báo giá') : t('Nhập hợp đồng / báo giá')}
      onClose={onClose}
      size="lg"
      footer={
        <>
          {existing && (
            <Button
              variant="danger"
              onClick={() => setConfirmingDelete(true)}
              disabled={saving}
              className="mr-auto"
            >{t('Xóa')}</Button>
          )}
          <Button variant="ghost" onClick={onClose} disabled={saving}>{t('Hủy')}</Button>
          <Button variant="primary" onClick={handleSave} disabled={!valid || saving}>
            {saving ? t('Đang lưu…') : t('Lưu hợp đồng')}
          </Button>
        </>
      }
    >
      <div className="grid gap-3 pb-1">
        <div>
          <Input
            label={t('Nhà cung cấp *')}
            value={vendorName}
            onChange={(e) => setVendorName(e.target.value)}
            placeholder={t('CTY CP SẮT THÉP NAM VIỆT')}
            list="known-vendors"
          />
          <datalist id="known-vendors">
            {knownVendors.map((v) => (
              <option key={v} value={v} />
            ))}
          </datalist>
        </div>

        {/* Name reconciliation feedback. The whole vendor view depends on this
            string matching expenses.merchant exactly. */}
        {trimmed !== '' && exactMatch && (
          <p className="text-xs text-positive -mt-1">
            Khớp với nhà cung cấp đã có · đã trả {formatVnd(alreadyPaid)}
          </p>
        )}

        {trimmed !== '' && !exactMatch && nearMatch && (
          <div className="flex items-start gap-2 rounded-[8px] bg-warning-soft p-2.5 -mt-1">
            <AlertTriangle className="w-4 h-4 text-warning shrink-0 mt-0.5" />
            <div className="text-xs text-ink-soft">{t('Gần giống')}<strong>{nearMatch}</strong>{t('đã có trong sổ.')}<button
                type="button"
                onClick={() => setVendorName(nearMatch)}
                className="ml-1 underline text-accent"
              >{t('Dùng tên đó')}</button>
              <span className="block text-ink-faint mt-0.5">{t('Tên phải trùng khớp thì hợp đồng mới đối chiếu được với chi phí đã trả.')}</span>
            </div>
          </div>
        )}

        {trimmed !== '' && !exactMatch && !nearMatch && knownVendors.length > 0 && (
          <p className="text-xs text-ink-faint -mt-1">{t('Nhà cung cấp mới — chưa có chi phí nào mang tên này. Bình thường nếu hợp đồng ký trước hóa đơn đầu tiên.')}</p>
        )}

        <Input
          label={t('Tên hợp đồng')}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={trimmed ? `${t('Hợp đồng')} ${trimmed}` : t('Hợp đồng cung cấp vật tư')}
        />

        <Input
          label={t('Giá trị hợp đồng (VND) *')}
          inputMode="numeric"
          value={amountStr}
          onChange={(e) => setAmountStr(e.target.value)}
          placeholder="150.000.000"
          className="font-mono text-base"
        />
        {amount !== null && (
          <p className="text-xs text-ink-faint -mt-2 font-mono">{formatVnd(amount)}</p>
        )}

        <Select
          label={t('Hạng mục *')}
          value={category}
          onChange={(e) => setCategory(e.target.value as ExpenseCategory)}
          options={EXPENSE_CATEGORIES.map((c) => ({ value: c, label: categoryLabel(c) }))}
        />

        <Input
          label={t('Hạng mục phụ')}
          value={subCategory}
          onChange={(e) => setSubCategory(e.target.value)}
          placeholder={t('Sắt thép D10–D25')}
        />

        <div className="grid grid-cols-2 gap-2">
          <Select
            label={t('Trạng thái')}
            value={status}
            onChange={(e) => setStatus(e.target.value as 'signed' | 'draft')}
            options={[
              { value: 'signed', label: t('Đã ký') },
              { value: 'draft', label: t('Báo giá') }
            ]}
          />
          <Input label={t('Ngày *')} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>

        {/* Only signed contracts count toward the balance, so say so here
            rather than letting someone wonder why a quote changed nothing. */}
        <p className="text-xs text-ink-faint -mt-1">{t('Chỉ hợp đồng')}<strong>{t('đã ký')}</strong>{t('được tính vào số dư đối chiếu. Báo giá chỉ để tham khảo.')}</p>

        <Input
          label={t('Ghi chú')}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={t('Thanh toán 3 đợt, bảo hành 12 tháng')}
        />

        {confirmingDelete && existing && (
          <div className="rounded-[8px] bg-danger-soft p-3 space-y-2">
            <p className="text-xs text-ink-soft">
              Xóa hẳn hợp đồng này? Số dư đối chiếu của {existing.vendorName} sẽ tính lại
              ngay — các chi phí đã trả vẫn giữ nguyên. Không khôi phục được, chỉ còn
              trong Lịch sử.
            </p>
            <div className="flex gap-2">
              <Button variant="danger" size="sm" onClick={handleDelete} disabled={saving}>
                {saving ? t('Đang xóa…') : t('Xóa hẳn')}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setConfirmingDelete(false)}>{t('Giữ lại')}</Button>
            </div>
          </div>
        )}

        {!valid && (
          <p className="text-xs text-ink-faint">{t('Cần có nhà cung cấp, giá trị và ngày.')}</p>
        )}
        {error && <p className="text-xs text-danger">{error}</p>}
      </div>
    </Dialog>
  );
};
