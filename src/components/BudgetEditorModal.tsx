import React, { useState } from 'react';
import { EXPENSE_CATEGORIES, type ExpenseCategory } from '../lib/expenseTypes';
import { categoryLabel } from '../lib/expenseLabels';
import { formatVnd, setCategoryBudget, type CategoryBudgets } from '../lib/expenses';
import { Button } from './ui/Button';
import { Dialog } from './ui/Dialog';
import { Input } from './ui/Input';
import { t } from '../lib/i18n';

/**
 * Set the nine category budgets.
 *
 * Without this the BVA view compared every category against zero: the bars
 * were always full, "còn lại" was always negative, and nothing was ever under
 * budget. `setCategoryBudget()` existed in the data layer the whole time with
 * no screen behind it.
 *
 * All nine in one form, not one at a time, because a budget is set once at
 * the start of a job and the useful question is how the total splits across
 * the trades. The running total is shown for exactly that reason.
 *
 * Only changed rows are written. Nine upserts where one changed would churn
 * updated_at on eight untouched rows, and the audit trail should say what
 * actually happened.
 */

interface BudgetEditorModalProps {
  projectId: string;
  budgets: CategoryBudgets;
  onClose: () => void;
  onSaved: () => void;
}

function parseVnd(raw: string): number | null {
  const digits = raw.replace(/[^\d]/g, '');
  if (!digits) return null;
  const n = Number(digits);
  return Number.isFinite(n) ? n : null;
}

export const BudgetEditorModal: React.FC<BudgetEditorModalProps> = ({
  projectId,
  budgets,
  onClose,
  onSaved
}) => {
  const [draft, setDraft] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      EXPENSE_CATEGORIES.map((c) => [c, budgets[c] ? String(budgets[c]) : ''])
    )
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const total = EXPENSE_CATEGORIES.reduce((s, c) => s + (parseVnd(draft[c] ?? '') ?? 0), 0);

  const handleSave = async () => {
    setSaving(true);
    setError(null);

    const changed = EXPENSE_CATEGORIES.filter(
      (c) => (parseVnd(draft[c] ?? '') ?? 0) !== (budgets[c] ?? 0)
    );

    const results = await Promise.all(
      changed.map((c) => setCategoryBudget(projectId, c as ExpenseCategory, parseVnd(draft[c] ?? '') ?? 0))
    );

    setSaving(false);
    if (results.every(Boolean)) {
      onSaved();
      onClose();
    } else {
      setError(t('Một số hạng mục không lưu được. Chỉ quản lý mới đặt được dự toán.'));
    }
  };

  return (
    <Dialog
      title={t('Đặt dự toán theo hạng mục')}
      onClose={onClose}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>{t('Hủy')}</Button>
          <Button variant="primary" onClick={handleSave} disabled={saving}>
            {saving ? t('Đang lưu…') : t('Lưu dự toán')}
          </Button>
        </>
      }
    >
      <div className="grid gap-2.5 pb-1">
        <p className="text-xs text-ink-faint">{t('Để trống nghĩa là chưa đặt dự toán — hạng mục đó sẽ không báo vượt.')}</p>

        {EXPENSE_CATEGORIES.map((c) => {
          const v = parseVnd(draft[c] ?? '');
          return (
            <div key={c}>
              <Input
                label={categoryLabel(c as ExpenseCategory)}
                inputMode="numeric"
                value={draft[c] ?? ''}
                onChange={(e) => setDraft((d) => ({ ...d, [c]: e.target.value }))}
                placeholder="0"
                className="font-mono"
              />
              {v !== null && v > 0 && (
                <p className="text-xs text-ink-faint mt-0.5 font-mono">{formatVnd(v)}</p>
              )}
            </div>
          );
        })}

        <div className="flex items-baseline justify-between gap-2 border-t border-border pt-2.5 mt-1">
          <span className="text-sm font-bold text-ink">{t('Tổng dự toán')}</span>
          <span className="font-mono text-base text-ink tabular-nums">{formatVnd(total)}</span>
        </div>

        {error && <p className="text-xs text-danger">{error}</p>}
      </div>
    </Dialog>
  );
};
