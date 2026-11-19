import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Receipt,
  Plus,
  Search,
  Wallet,
  Banknote,
  Trash2,
  RotateCcw,
  AlertTriangle,
  Filter,
  X
} from 'lucide-react';
import { Project, UserProfile } from '../lib/types';
import { categoryLabel } from '../lib/expenseLabels';
import { EXPENSE_CATEGORIES, type ExpenseCategory } from '../lib/expenseTypes';
import {
  cashPosition,
  fetchCapitalTransactions,
  fetchExpenses,
  fetchProjectFinance,
  formatVnd,
  restoreExpense,
  softDeleteExpense,
  type CapitalTransaction,
  type Expense,
  type ProjectFinance
} from '../lib/expenses';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { Input } from '../components/ui/Input';
import { Select } from '../components/ui/Select';
import { ExpenseFormModal, type ExpenseDraft, type ExpenseFormMode } from '../components/ExpenseFormModal';
import { ReceiptCaptureModal } from '../components/ReceiptCaptureModal';
import { t } from '../lib/i18n';

/**
 * Chi Phí — the expense ledger and cash position for the active project.
 *
 * Ported from Expense-Tracking's ExpenseLedger + CashFlowView onto the Site
 * Ops design system. Three differences from the predecessor worth knowing:
 *
 * 1. It reads Supabase, not localStorage, and is scoped to one project. RLS
 *    means a non-member simply gets an empty list rather than another site's
 *    numbers.
 * 2. Delete is a soft delete. The row stays, the audit log records it, and an
 *    admin is the only one who can remove it outright.
 * 3. Nothing here auto-verifies. A row is "cần kiểm tra" until a person says
 *    otherwise, regardless of what the OCR confidence said.
 */

interface ExpensesRouteProps {
  activeProject: Project | null;
  profile: UserProfile | null;
  onGoToProjects: () => void;
}

type StatusFilter = 'all' | 'đã_xác_minh' | 'cần_kiểm_tra';

export const ExpensesRoute: React.FC<ExpensesRouteProps> = ({
  activeProject,
  profile,
  onGoToProjects
}) => {
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [capital, setCapital] = useState<CapitalTransaction[]>([]);
  const [finance, setFinance] = useState<ProjectFinance | null>(null);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<ExpenseCategory | 'all'>('all');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [showFilters, setShowFilters] = useState(false);
  const [showBin, setShowBin] = useState(false);

  // Capture -> review -> save. `form` holds whichever shape the form needs;
  // null means no modal is open.
  const [capturing, setCapturing] = useState(false);
  const [form, setForm] = useState<{
    mode: ExpenseFormMode;
    initial?: Partial<ExpenseDraft>;
    ocr?: { confidenceScore?: number; aiReasoning?: string; imageType?: string };
    imagePath?: string | null;
    existing?: Expense;
  } | null>(null);

  const projectId = activeProject?.id ?? null;

  const load = useCallback(async () => {
    if (!projectId) {
      setExpenses([]);
      setCapital([]);
      setFinance(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    const [e, c, f] = await Promise.all([
      fetchExpenses(projectId, { includeDeleted: true }),
      fetchCapitalTransactions(projectId),
      fetchProjectFinance(projectId)
    ]);
    setExpenses(e);
    setCapital(c);
    setFinance(f);
    setLoading(false);
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  const live = useMemo(() => expenses.filter((e) => !e.deletedAt), [expenses]);
  const binned = useMemo(() => expenses.filter((e) => e.deletedAt), [expenses]);

  const position = useMemo(
    () =>
      finance
        ? cashPosition(live, capital, finance)
        : { bank: 0, cash: 0, spentBank: 0, spentCash: 0 },
    [live, capital, finance]
  );

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (showBin ? binned : live).filter((e) => {
      if (category !== 'all' && e.category !== category) return false;
      if (status !== 'all' && e.status !== status) return false;
      if (!q) return true;
      return (
        e.merchant.toLowerCase().includes(q) ||
        e.note.toLowerCase().includes(q) ||
        (e.subCategory ?? '').toLowerCase().includes(q)
      );
    });
  }, [live, binned, showBin, search, category, status]);

  const visibleTotal = useMemo(
    () => visible.reduce((sum, e) => sum + e.amount, 0),
    [visible]
  );
  const needsCheck = useMemo(
    () => live.filter((e) => e.status === 'cần_kiểm_tra').length,
    [live]
  );

  const canWrite = profile?.role === 'admin' || profile?.role === 'user';

  const handleDelete = async (e: Expense) => {
    if (!projectId) return;
    const ok = await softDeleteExpense(e.id, projectId);
    if (ok) void load();
  };

  const handleRestore = async (e: Expense) => {
    if (!projectId) return;
    const ok = await restoreExpense(e.id, projectId);
    if (ok) void load();
  };

  /**
   * One place the ledger opens an expense, because the phone renders rows as
   * cards and the desk renders them as table rows -- two call sites that must
   * not drift in what they prefill.
   */
  const openEdit = (e: Expense) => {
    if (!canWrite || showBin) return;
    setForm({
      mode: 'edit',
      existing: e,
      initial: {
        date: e.date,
        amount: String(e.amount),
        quantity: e.quantity != null ? String(e.quantity) : '',
        unit: e.unit ?? '',
        unitCost: e.unitCost != null ? String(e.unitCost) : '',
        category: e.category,
        subCategory: e.subCategory ?? '',
        merchant: e.merchant,
        note: e.note,
        manDays: e.manDays != null ? String(e.manDays) : '',
        paymentMethod: e.paymentMethod
      }
    });
  };

  const clearFilters = () => {
    setSearch('');
    setCategory('all');
    setStatus('all');
  };
  const filtersActive = search !== '' || category !== 'all' || status !== 'all';

  // --- No project selected -------------------------------------------------
  if (!activeProject) {
    return (
      <div className="px-4 py-10 text-center">
        <Receipt className="w-10 h-10 mx-auto text-ink-faint" />
        <h2 className="font-display text-xl uppercase tracking-wide text-ink mt-3">{t('Chưa chọn công trình')}</h2>
        <p className="text-sm text-ink-soft mt-1 mb-4">{t('Chi phí được ghi theo từng công trình. Hãy chọn một công trình trước.')}</p>
        <Button variant="primary" size="sm" onClick={onGoToProjects}>{t('Chọn công trình')}</Button>
      </div>
    );
  }

  return (
    <div className="w-full max-w-lg lg:max-w-[1400px] mx-auto px-4 pb-24 lg:pb-10">
      {/* Cash position ------------------------------------------------------ */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 mt-3">
        <Card padding="p-3">
          <div className="flex items-center gap-1.5 text-ink-faint">
            <Banknote className="w-4 h-4" />
            <span className="text-xs uppercase tracking-wider font-display">{t('Ngân hàng')}</span>
          </div>
          <p
            className={`font-mono text-base mt-1 tabular-nums ${
              position.bank < 0 ? 'text-danger' : 'text-ink'
            }`}
          >
            {formatVnd(position.bank)}
          </p>
        </Card>
        <Card padding="p-3">
          <div className="flex items-center gap-1.5 text-ink-faint">
            <Wallet className="w-4 h-4" />
            <span className="text-xs uppercase tracking-wider font-display">{t('Tiền mặt')}</span>
          </div>
          <p
            className={`font-mono text-base mt-1 tabular-nums ${
              position.cash < 0 ? 'text-danger' : 'text-ink'
            }`}
          >
            {formatVnd(position.cash)}
          </p>
        </Card>

        {/* Desk-only. On a phone these two would push the ledger below the
            fold for figures the other two cards already imply. */}
        <Card padding="p-3" className="hidden lg:block">
          <div className="flex items-center gap-1.5 text-ink-faint">
            <Wallet className="w-4 h-4" />
            <span className="text-xs uppercase tracking-wider font-display">{t('Tổng khả dụng')}</span>
          </div>
          <p className="font-mono text-base mt-1 tabular-nums text-ink">
            {formatVnd(position.bank + position.cash)}
          </p>
        </Card>
        <Card padding="p-3" className="hidden lg:block">
          <div className="flex items-center gap-1.5 text-ink-faint">
            <AlertTriangle className="w-4 h-4" />
            <span className="text-xs uppercase tracking-wider font-display">{t('Cần kiểm tra')}</span>
          </div>
          <p
            className={`font-mono text-base mt-1 tabular-nums ${
              needsCheck > 0 ? 'text-warning' : 'text-ink'
            }`}
          >
            {needsCheck} {t('khoản')}
          </p>
        </Card>
      </div>

      {needsCheck > 0 && !showBin && (
        <button
          onClick={() => setStatus(status === 'cần_kiểm_tra' ? 'all' : 'cần_kiểm_tra')}
          className="lg:hidden w-full mt-2 flex items-center gap-2 text-left card p-3 hover:border-border-strong transition"
        >
          <AlertTriangle className="w-4 h-4 text-warning shrink-0" />
          <span className="text-sm text-ink-soft">
            <strong className="text-ink">{needsCheck}</strong>{t('khoản cần kiểm tra')}</span>
        </button>
      )}

      {/* Search + filters --------------------------------------------------- */}
      <div className="flex gap-2 mt-3 lg:items-end">
        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-ink-faint pointer-events-none" />
          <Input
            value={search}
            onChange={(ev) => setSearch(ev.target.value)}
            placeholder={t('Tìm nhà cung cấp, ghi chú…')}
            className="pl-9"
            wrapperClassName="w-full"
            aria-label={t('Tìm chi phí')}
          />
        </div>
        <Button
          variant={showFilters || filtersActive ? 'primary' : 'secondary'}
          size="sm"
          onClick={() => setShowFilters((v) => !v)}
          icon={<Filter className="w-4 h-4" />}
          className="shrink-0 lg:hidden"
          aria-label={t('Bộ lọc')}
        >{t('Lọc')}</Button>

        {/* At desk width the filters are always on screen. Hiding two selects
            behind a toggle saves vertical space a phone needs and a monitor
            does not. */}
        <div className="hidden lg:flex gap-2 shrink-0">
          <Select
            value={status}
            onChange={(ev) => setStatus(ev.target.value as StatusFilter)}
            aria-label={t('Trạng thái')}
            options={[
              { value: 'all', label: t('Mọi trạng thái') },
              { value: 'cần_kiểm_tra', label: t('Cần kiểm tra') },
              { value: 'đã_xác_minh', label: t('Đã xác minh') }
            ]}
          />
          {filtersActive && (
            <Button variant="ghost" size="sm" onClick={clearFilters} icon={<X className="w-4 h-4" />}>{t('Xóa lọc')}</Button>
          )}
        </div>

        {/* Desk add button. A floating button parked in the far corner of a
            wide monitor is easy to miss, so at desk width the action lives in
            the toolbar, in the same Signal Orange. The visibility sits on a
            wrapper, not the Button: Button's base classes include
            inline-flex, which Tailwind emits after `hidden`, so `hidden` on
            the Button itself loses and the button leaks onto phones. */}
        {canWrite && !showBin && (
          <div className="hidden lg:flex shrink-0">
            <Button
              variant="accent"
              onClick={() => setCapturing(true)}
              icon={<Plus className="w-4 h-4" />}
            >
              {t('Thêm chi phí')}
            </Button>
          </div>
        )}
      </div>

      {/* Category chips, desk only. The same state the mobile Select writes. */}
      <div className="hidden lg:flex flex-wrap gap-1.5 mt-3">
        {([{ value: 'all' as const, label: `${t('Tất cả')} (${live.length})` }].concat(
          EXPENSE_CATEGORIES.map((c) => ({ value: c as never, label: categoryLabel(c) }))
        )).map(({ value, label }) => (
          <button
            key={value}
            onClick={() => setCategory(value as ExpenseCategory | 'all')}
            className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${
              category === value
                ? 'bg-accent border-accent text-accent-ink'
                : 'bg-card border-border text-ink-soft hover:border-border-strong'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {showFilters && (
        <Card padding="p-3" className="mt-2 grid gap-2">
          <Select
            value={category}
            onChange={(ev) => setCategory(ev.target.value as ExpenseCategory | 'all')}
            aria-label={t('Hạng mục')}
            options={[
              { value: 'all', label: t('Tất cả hạng mục') },
              ...EXPENSE_CATEGORIES.map((c) => ({ value: c, label: categoryLabel(c) }))
            ]}
          />
          <Select
            value={status}
            onChange={(ev) => setStatus(ev.target.value as StatusFilter)}
            aria-label={t('Trạng thái')}
            options={[
              { value: 'all', label: t('Mọi trạng thái') },
              { value: 'cần_kiểm_tra', label: t('Cần kiểm tra') },
              { value: 'đã_xác_minh', label: t('Đã xác minh') }
            ]}
          />
          {filtersActive && (
            <Button variant="ghost" size="sm" onClick={clearFilters} icon={<X className="w-4 h-4" />}>{t('Xóa bộ lọc')}</Button>
          )}
        </Card>
      )}

      {/* Result summary ----------------------------------------------------- */}
      <div className="flex items-baseline justify-between mt-4 mb-2">
        <span className="text-xs uppercase tracking-wider font-display text-ink-faint">
          {showBin ? t('Đã xóa') : t('Sổ chi phí')} · {visible.length}
        </span>
        <span className="font-mono text-sm text-ink tabular-nums">{formatVnd(visibleTotal)}</span>
      </div>

      {/* Ledger ------------------------------------------------------------- */}
      {loading ? (
        <p className="text-sm text-ink-faint py-8 text-center">{t('Đang tải…')}</p>
      ) : visible.length === 0 ? (
        <div className="py-10 text-center">
          <Receipt className="w-8 h-8 mx-auto text-ink-faint" />
          <p className="text-sm text-ink-soft mt-2">
            {showBin
              ? t('Thùng rác trống.')
              : filtersActive
                ? t('Không có khoản nào khớp bộ lọc.')
                : t('Chưa có chi phí nào. Chụp hóa đơn ở tab Ghi Nhận.')}
          </p>
        </div>
      ) : (
        <>
        <ul className="grid gap-2 lg:hidden">
          {visible.map((e) => (
            <li key={e.id}>
              <Card padding="p-3">
                <div className="flex items-start justify-between gap-3">
                  <button
                    type="button"
                    className="min-w-0 flex-1 text-left"
                    onClick={() => openEdit(e)}
                  >
                    <p className="font-semibold text-ink truncate">{e.merchant}</p>
                    <p className="text-xs text-ink-faint font-mono mt-0.5">
                      {e.date}
                      {e.quantity ? ` · ${e.quantity}${e.unit ? ' ' + e.unit : ''}` : ''}
                    </p>
                    {e.note && (
                      <p className="text-sm text-ink-soft mt-1 line-clamp-2">{e.note}</p>
                    )}
                    <div className="flex flex-wrap items-center gap-1.5 mt-2">
                      <Badge tone="neutral">{categoryLabel(e.category)}</Badge>
                      <Badge tone={e.paymentMethod === 'tiền_mặt' ? 'neutral' : 'info'}>
                        {e.paymentMethod === 'tiền_mặt' ? t('Tiền mặt') : t('Chuyển khoản')}
                      </Badge>
                      {e.status === 'cần_kiểm_tra' && <Badge tone="warning">{t('Cần kiểm tra')}</Badge>}
                    </div>
                  </button>

                  <div className="text-right shrink-0">
                    <p className="font-mono text-ink tabular-nums">{formatVnd(e.amount)}</p>
                    {canWrite && (
                      <button
                        onClick={() => (showBin ? handleRestore(e) : handleDelete(e))}
                        className="mt-2 p-1.5 rounded text-ink-faint hover:text-ink hover:bg-paper-soft transition"
                        aria-label={showBin ? t('Khôi phục') : t('Xóa')}
                        title={showBin ? t('Khôi phục') : t('Xóa')}
                      >
                        {showBin ? (
                          <RotateCcw className="w-4 h-4" />
                        ) : (
                          <Trash2 className="w-4 h-4" />
                        )}
                      </button>
                    )}
                  </div>
                </div>
              </Card>
            </li>
          ))}
        </ul>

        {/* Desk ledger. A table, not wider cards: on a monitor the job is
            scanning a column of amounts and spotting the one that is wrong,
            which stacked cards actively prevent. Same rows, same handler. */}
        <div className="hidden lg:block overflow-x-auto">
          <table className="w-full border-collapse bg-surface border border-border rounded-[12px] overflow-hidden">
            <thead>
              <tr className="bg-card-alt">
                {[t('Ngày'), t('Nhà cung cấp'), t('Hạng mục'), t('Số lượng'), t('Số tiền'), t('Thanh toán'), t('Trạng thái'), ''].map(
                  (h, i) => (
                    <th
                      key={h || i}
                      className={`text-xs uppercase tracking-wider font-display text-ink-faint px-3 py-2 border-b border-border ${
                        h === t('Số tiền') || h === t('Số lượng') ? 'text-right' : 'text-left'
                      }`}
                    >
                      {h}
                    </th>
                  )
                )}
              </tr>
            </thead>
            <tbody>
              {visible.map((e) => (
                <tr
                  key={e.id}
                  onClick={() => openEdit(e)}
                  className={`border-b border-border last:border-0 ${
                    canWrite && !showBin ? 'cursor-pointer hover:bg-card-alt' : ''
                  }`}
                >
                  <td className="px-3 py-2 font-mono text-xs text-ink-faint tabular-nums whitespace-nowrap align-top">
                    {e.date}
                  </td>
                  <td className="px-3 py-2 align-top">
                    <p className="font-semibold text-ink text-sm">{e.merchant}</p>
                    {e.note && <p className="text-xs text-ink-soft mt-0.5 line-clamp-1">{e.note}</p>}
                  </td>
                  <td className="px-3 py-2 text-sm text-ink-soft align-top">
                    {categoryLabel(e.category)}
                    {e.subCategory && (
                      <span className="block text-xs text-ink-faint">{e.subCategory}</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-xs text-ink-soft tabular-nums whitespace-nowrap align-top">
                    {e.quantity ? `${e.quantity}${e.unit ? ' ' + e.unit : ''}` : '—'}
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-sm text-ink tabular-nums whitespace-nowrap align-top">
                    {formatVnd(e.amount)}
                  </td>
                  <td className="px-3 py-2 align-top">
                    <Badge tone={e.paymentMethod === 'tiền_mặt' ? 'neutral' : 'info'}>
                      {e.paymentMethod === 'tiền_mặt' ? t('Tiền mặt') : t('Chuyển khoản')}
                    </Badge>
                  </td>
                  <td className="px-3 py-2 align-top">
                    {e.status === 'cần_kiểm_tra' ? (
                      <Badge tone="warning">{t('Cần kiểm tra')}</Badge>
                    ) : (
                      <Badge tone="success">{t('Đã xác minh')}</Badge>
                    )}
                  </td>
                  <td className="px-3 py-2 align-top text-right">
                    {canWrite && (
                      <button
                        onClick={(ev) => {
                          // The row itself opens the editor; without this the
                          // delete would open it on the way past.
                          ev.stopPropagation();
                          void (showBin ? handleRestore(e) : handleDelete(e));
                        }}
                        className="p-1.5 rounded text-ink-faint hover:text-ink hover:bg-paper-soft transition"
                        aria-label={showBin ? t('Khôi phục') : t('Xóa')}
                        title={showBin ? t('Khôi phục') : t('Xóa')}
                      >
                        {showBin ? <RotateCcw className="w-4 h-4" /> : <Trash2 className="w-4 h-4" />}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </>
      )}

      {binned.length > 0 && (
        <Button
          variant="ghost"
          size="sm"
          className="mt-4 w-full"
          onClick={() => setShowBin((v) => !v)}
        >
          {showBin ? t('Quay lại sổ chi phí') : `${t('Thùng rác')} (${binned.length})`}
        </Button>
      )}

      {/* Add. Uses bg-cta (Signal Orange), not bg-accent (teal): the design
          system holds orange back for the single most important action on a
          screen, and on the ledger that is "record a cost". It sits above the
          tab bar so it stays thumb-reachable after scrolling a long ledger. */}
      {canWrite && !showBin && (
        <button
          onClick={() => setCapturing(true)}
          className="lg:hidden fixed right-4 bottom-24 z-30 h-14 w-14 rounded-full bg-cta text-cta-ink shadow-lg flex items-center justify-center hover:bg-cta-hover active:bg-cta-active transition"
          aria-label={t('Thêm chi phí')}
        >
          <Plus className="w-6 h-6" />
        </button>
      )}

      {capturing && projectId && (
        <ReceiptCaptureModal
          projectId={projectId}
          onClose={() => setCapturing(false)}
          onParsed={({ draft, ocr, imagePath }) => {
            setCapturing(false);
            setForm({ mode: 'review', initial: draft, ocr, imagePath });
          }}
          onManualEntry={() => {
            setCapturing(false);
            setForm({ mode: 'create' });
          }}
        />
      )}

      {form && projectId && (
        <ExpenseFormModal
          mode={form.mode}
          projectId={projectId}
          initial={form.initial}
          ocr={form.ocr}
          imagePath={form.imagePath}
          existing={form.existing}
          onClose={() => setForm(null)}
          onSaved={() => void load()}
        />
      )}
    </div>
  );
};
