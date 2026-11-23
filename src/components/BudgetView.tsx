import React, { useMemo, useState } from 'react';
import { AlertTriangle, ChevronDown, FilePlus, FileText, Receipt, SlidersHorizontal } from 'lucide-react';
import { categoryLabel } from '../lib/expenseLabels';
import type { ExpenseCategory } from '../lib/expenseTypes';
import {
  budgetRows,
  committedUnpaid,
  formatVnd,
  formatVndCompact,
  type CategoryBudgets,
  type Expense,
  type VendorQuotation
} from '../lib/expenses';
import { Badge } from './ui/Badge';
import { Button } from './ui/Button';
import { StatTile } from './ui/StatTile';
import { BudgetEditorModal } from './BudgetEditorModal';
import { QuotationFormModal } from './QuotationFormModal';
import { getLanguage, t } from '../lib/i18n';

/**
 * Tài Chính → Ngân sách. The nine categories with Limit · Signed · Spent ·
 * Remaining. Opening a category shows the two halves of planning side by
 * side: quotations and contracts (future spend) and invoices (actual spend),
 * with "add" pre-filled to that category.
 *
 * Draft quotations are shown as a separate "Dự kiến" (planned) figure and
 * never counted as spent or committed.
 */

interface BudgetViewProps {
  projectId: string;
  expenses: Expense[]; // live
  budgets: CategoryBudgets;
  quotes: VendorQuotation[];
  canWrite: boolean;
  onChanged: () => void;
  onOpenExpense: (e: Expense) => void;
}

export const BudgetView: React.FC<BudgetViewProps> = ({
  projectId,
  expenses,
  budgets,
  quotes,
  canWrite,
  onChanged,
  onOpenExpense
}) => {
  const rows = useMemo(() => budgetRows(expenses, budgets, quotes), [expenses, budgets, quotes]);
  const owed = useMemo(() => committedUnpaid(expenses, quotes), [expenses, quotes]);
  const [open, setOpen] = useState<ExpenseCategory | null>(null);
  const [editingBudgets, setEditingBudgets] = useState(false);
  const [quoteForm, setQuoteForm] = useState<{ category?: ExpenseCategory; existing?: VendorQuotation } | null>(null);

  const total = rows.reduce((s, r) => s + r.limit, 0);
  const spent = rows.reduce((s, r) => s + r.spent, 0);
  const planned = rows.reduce((s, r) => s + r.planned, 0);
  const over = rows.filter((r) => r.limit > 0 && r.spent > r.limit);
  const lang = getLanguage();

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold text-ink">{t('Ngân sách theo hạng mục')}</h2>
          <p className="text-sm text-ink-faint">{t('Báo giá & hợp đồng (dự kiến) bên cạnh hóa đơn (thực chi), cho từng hạng mục.')}</p>
        </div>
        <div className="flex gap-2 flex-wrap">
          {canWrite && (
            <Button variant="secondary" size="sm" onClick={() => setQuoteForm({})} icon={<FilePlus className="w-4 h-4" />}>
              {t('Thêm báo giá')}
            </Button>
          )}
          {canWrite && (
            <Button variant="secondary" size="sm" onClick={() => setEditingBudgets(true)} icon={<SlidersHorizontal className="w-4 h-4" />}>
              {t('Đặt ngân sách')}
            </Button>
          )}
        </div>
      </div>

      {over.length > 0 && (
        <div className="flex gap-2.5 items-start p-3 rounded-[12px] bg-danger-soft border border-danger/40 text-sm">
          <AlertTriangle className="w-4 h-4 text-danger shrink-0 mt-0.5" />
          <div>
            <p className="font-bold text-danger">
              {over.length} {t('hạng mục vượt ngân sách')}
            </p>
            <ul className="mt-1 text-ink-soft">
              {over.map((r) => (
                <li key={r.category}>
                  {categoryLabel(r.category)}: {formatVnd(r.spent)} / {formatVnd(r.limit)} ({t('vượt')}{' '}
                  {formatVnd(r.spent - r.limit)})
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        <StatTile label={t('Tổng ngân sách')} value={total > 0 ? formatVndCompact(total, lang) : '—'} tone="info" small sub={total > 0 ? `${rows.filter((r) => r.limit > 0).length} ${t('hạng mục')}` : t('Chưa đặt ngân sách')} />
        <StatTile label={t('Đã chi')} value={formatVndCompact(spent, lang)} small sub={total > 0 ? `${Math.round((spent / total) * 100)}% ${t('ngân sách')}` : undefined} />
        <StatTile
          label={t('Còn lại')}
          value={total > 0 ? formatVndCompact(total - spent, lang) : '—'}
          tone={total <= 0 ? 'neutral' : spent > total ? 'crit' : 'good'}
          small
        />
        <StatTile
          label={t('Đã ký, chưa trả')}
          value={formatVndCompact(owed.amount, lang)}
          small
          sub={planned > 0 ? `${t('Dự kiến (báo giá nháp)')}: ${formatVndCompact(planned, lang)}` : `${owed.contracts} ${t('hợp đồng')}`}
        />
      </div>

      <ul className="grid gap-2.5">
        {rows.map((r) => {
          const isOpen = open === r.category;
          const overRow = r.limit > 0 && r.spent > r.limit;
          const near = !overRow && r.usedPct !== null && r.usedPct >= 90;
          const qs = quotes.filter((q) => q.category === r.category);
          const inv = expenses
            .filter((e) => e.category === r.category)
            .sort((a, b) => (a.date < b.date ? 1 : -1));
          return (
            <li
              key={r.category}
              className={`min-w-0 bg-card border rounded-[12px] shadow-sm overflow-hidden ${
                overRow ? 'border-danger' : isOpen ? 'border-accent' : 'border-border-subtle'
              }`}
            >
              <button
                type="button"
                onClick={() => setOpen(isOpen ? null : r.category)}
                aria-expanded={isOpen}
                className="w-full text-left px-4 pt-3 pb-2.5 flex flex-wrap items-center gap-x-4 gap-y-2 cursor-pointer hover:bg-card-alt/50 transition"
              >
                <div className="flex-1 min-w-[200px]">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-bold text-ink">{categoryLabel(r.category)}</span>
                    {r.signedCount > 0 && <Badge tone="info">{r.signedCount} {t('hợp đồng')}</Badge>}
                    {r.plannedCount > 0 && <Badge tone="neutral">{r.plannedCount} {t('báo giá')}</Badge>}
                    {overRow && <Badge tone="danger">{t('Vượt')} {formatVnd(r.spent - r.limit)}</Badge>}
                  </div>
                  <p className="text-xs text-ink-faint mt-0.5">
                    {r.invoiceCount} {t('hóa đơn')}
                    {r.planned > 0 && ` · ${t('dự kiến')} ${formatVnd(r.planned)}`}
                  </p>
                </div>
                <div className="flex items-center gap-4 lg:gap-6 flex-wrap">
                  {[
                    [t('Ngân sách'), r.limit > 0 ? formatVnd(r.limit) : '—', 'text-ink'],
                    [t('Đã ký'), formatVnd(r.signed), 'text-info'],
                    [t('Đã chi'), formatVnd(r.spent), overRow ? 'text-danger' : 'text-ink'],
                    [t('Còn lại'), r.limit > 0 ? formatVnd(r.remaining) : '—', r.remaining < 0 ? 'text-danger' : 'text-positive']
                  ].map(([label, value, cls]) => (
                    <div key={label} className="text-right">
                      <p className="text-[10px] uppercase tracking-wider text-ink-faint font-bold">{label}</p>
                      <p className={`font-mono text-sm font-bold tabular-nums whitespace-nowrap ${cls}`}>{value}</p>
                    </div>
                  ))}
                  <ChevronDown className={`w-4 h-4 text-accent transition ${isOpen ? 'rotate-180' : ''}`} />
                </div>
                {r.limit > 0 && (
                  <div className="w-full relative h-2 rounded-full bg-card-alt overflow-hidden">
                    <span
                      className="absolute inset-y-0 left-0 bg-accent-soft border-r-2 border-accent"
                      style={{ width: `${Math.min(100, (r.signed / r.limit) * 100)}%` }}
                      title={`${t('Đã ký')} ${formatVnd(r.signed)}`}
                    />
                    <span
                      className={`absolute inset-y-0 left-0 rounded-full ${overRow ? 'bg-danger' : near ? 'bg-warning' : 'bg-positive'}`}
                      style={{ width: `${Math.min(100, r.usedPct ?? 0)}%` }}
                    />
                  </div>
                )}
              </button>

              {isOpen && (
                <div className="border-t border-border bg-paper-soft grid lg:grid-cols-2 gap-4 p-4">
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <h4 className="text-sm font-bold text-ink flex items-center gap-1.5">
                        <FileText className="w-4 h-4" />{t('Báo giá & hợp đồng')} ({qs.length})
                      </h4>
                      {canWrite && (
                        <Button variant="secondary" size="sm" onClick={() => setQuoteForm({ category: r.category })} icon={<FilePlus className="w-4 h-4" />}>
                          {t('Thêm')}
                        </Button>
                      )}
                    </div>
                    {qs.length === 0 ? (
                      <p className="text-sm text-ink-faint">{t('Chưa có báo giá hay hợp đồng nào.')}</p>
                    ) : (
                      <ul className="grid gap-1.5">
                        {qs.map((q) => (
                          <li key={q.id}>
                            <button
                              type="button"
                              disabled={!canWrite}
                              onClick={() => setQuoteForm({ existing: q })}
                              className="w-full text-left flex items-center justify-between gap-2 p-2.5 rounded-[8px] bg-card border border-border hover:border-border-strong transition disabled:cursor-default"
                            >
                              <span className="min-w-0">
                                <span className="block font-semibold text-sm text-ink truncate">{q.vendorName}</span>
                                <span className="block text-xs text-ink-faint truncate">{q.title || '—'}</span>
                              </span>
                              <span className="text-right shrink-0">
                                <Badge tone={q.status === 'signed' ? 'success' : 'neutral'}>
                                  {q.status === 'signed' ? t('Đã ký') : t('Nháp')}
                                </Badge>
                                <span className="block font-mono text-sm font-bold text-ink mt-0.5 tabular-nums">{formatVnd(q.amount)}</span>
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div>
                    <h4 className="text-sm font-bold text-ink flex items-center gap-1.5 mb-2">
                      <Receipt className="w-4 h-4" />{t('Hóa đơn')} ({inv.length})
                    </h4>
                    {inv.length === 0 ? (
                      <p className="text-sm text-ink-faint">{t('Chưa có hóa đơn nào.')}</p>
                    ) : (
                      <ul className="bg-card border border-border rounded-[8px] divide-y divide-border">
                        {inv.slice(0, 50).map((e) => (
                          <li key={e.id}>
                            <button
                              type="button"
                              onClick={() => onOpenExpense(e)}
                              className="w-full text-left flex items-center justify-between gap-2 px-2.5 py-2 hover:bg-card-alt transition"
                            >
                              <span className="min-w-0 text-sm">
                                <span className="font-mono text-xs text-ink-faint mr-2">{e.date}</span>
                                <span className="text-ink">{e.merchant}</span>
                                {e.status === 'cần_kiểm_tra' && <span className="ml-1.5 text-xs text-warning font-semibold">· {t('cần kiểm tra')}</span>}
                              </span>
                              <span className="font-mono text-sm font-bold tabular-nums shrink-0">{formatVnd(e.amount)}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {editingBudgets && (
        <BudgetEditorModal
          projectId={projectId}
          budgets={budgets}
          onClose={() => setEditingBudgets(false)}
          onSaved={onChanged}
        />
      )}
      {quoteForm && (
        <QuotationFormModal
          projectId={projectId}
          expenses={expenses}
          existing={quoteForm.existing}
          initialCategory={quoteForm.category}
          onClose={() => setQuoteForm(null)}
          onSaved={onChanged}
        />
      )}
    </div>
  );
};
