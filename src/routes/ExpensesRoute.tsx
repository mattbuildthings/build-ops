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
  X,
  Pencil,
  ChevronLeft,
  ChevronRight,
  WifiOff
} from 'lucide-react';
import { Project, UserProfile } from '../lib/types';
import { readFinanceCache, saveFinanceCache } from '../lib/offlineCache';
import { dateLocale } from '../lib/i18n';
import { categoryLabel } from '../lib/expenseLabels';
import { EXPENSE_CATEGORIES, type ExpenseCategory } from '../lib/expenseTypes';
import {
  cashPosition,
  fetchCapitalTransactions,
  fetchCategoryBudgets,
  fetchExpenses,
  totalsByCategory,
  fetchProjectFinance,
  fetchVendorQuotations,
  formatVnd,
  restoreExpense,
  softDeleteExpense,
  type CapitalTransaction,
  type CategoryBudgets,
  type Expense,
  type ProjectFinance,
  type VendorQuotation
} from '../lib/expenses';
import { BudgetView } from '../components/BudgetView';
import { CashFlowPanel } from '../components/CashFlowPanel';
import { AuditLogPanel } from '../components/AuditLogPanel';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { StatTile as Kpi } from '../components/ui/StatTile';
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
  /** Set by the desk sidebar / top bar "Thêm chi phí": open capture once. */
  captureRequested?: boolean;
  /** Clears the request, so a later visit to this screen does not reopen it. */
  onCaptureRequestHandled?: () => void;
  /** Keyed by user id, so the change history can name who made a change. */
  profiles?: Record<string, UserProfile>;
  /** Which Tài Chính view is showing. Owned by App so Báo Cáo can link in. */
  tab?: FinanceTab;
  onTabChange?: (tab: FinanceTab) => void;
  /** An invoice to open in the editor once the ledger has loaded (one-shot). */
  openExpenseId?: string | null;
  onOpenExpenseHandled?: () => void;
}

/** Tài Chính's four views. 'ledger' is the original Chi Phí screen. */
export type FinanceTab = 'ledger' | 'budget' | 'cashflow' | 'history';

const FINANCE_TABS: Array<{ id: FinanceTab; labelKey: string }> = [
  { id: 'ledger', labelKey: 'Sổ chi phí' },
  { id: 'budget', labelKey: 'Ngân sách' },
  { id: 'cashflow', labelKey: 'Dòng tiền' },
  { id: 'history', labelKey: 'Lịch sử' }
];

/** Desk ledger page size. Phones show the whole list as cards. */
const PAGE_SIZE = 25;

type StatusFilter = 'all' | 'đã_xác_minh' | 'cần_kiểm_tra';

export const ExpensesRoute: React.FC<ExpensesRouteProps> = ({
  activeProject,
  profile,
  onGoToProjects,
  captureRequested = false,
  onCaptureRequestHandled,
  profiles = {},
  tab: tabProp,
  onTabChange,
  openExpenseId,
  onOpenExpenseHandled
}) => {
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [capital, setCapital] = useState<CapitalTransaction[]>([]);
  const [finance, setFinance] = useState<ProjectFinance | null>(null);
  const [budgets, setBudgets] = useState<CategoryBudgets>({});
  const [quotes, setQuotes] = useState<VendorQuotation[]>([]);
  // Falls back to local state when App does not own the tab (e.g. tests).
  const [localTab, setLocalTab] = useState<FinanceTab>('ledger');
  const tab = tabProp ?? localTab;
  const setTab = (next: FinanceTab) => (onTabChange ? onTabChange(next) : setLocalTab(next));
  /** Bumped after writes in the budget / cash views, so the change history refetches. */
  const [changeKey, setChangeKey] = useState(0);
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [offlineCachedAt, setOfflineCachedAt] = useState<string | null>(null);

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
      setBudgets({});
      setQuotes([]);
      setOfflineCachedAt(null);
      setLoading(false);
      return;
    }

    if (!navigator.onLine) {
      const cached = readFinanceCache(projectId);
      if (cached) {
        setExpenses(cached.expenses);
        setCapital(cached.capital);
        setFinance(cached.finance);
        setBudgets(cached.budgets);
        setQuotes(cached.quotes);
        setOfflineCachedAt(cached.savedAt);
      }
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const [e, c, f, b, q] = await Promise.all([
        fetchExpenses(projectId, { includeDeleted: true }),
        fetchCapitalTransactions(projectId),
        fetchProjectFinance(projectId),
        fetchCategoryBudgets(projectId),
        fetchVendorQuotations(projectId)
      ]);
      setQuotes(q);
      setExpenses(e);
      setCapital(c);
      setFinance(f);
      setBudgets(b);
      setOfflineCachedAt(null);
      saveFinanceCache(projectId, { expenses: e, capital: c, finance: f, budgets: b, quotes: q });
    } catch {
      const cached = readFinanceCache(projectId);
      if (cached) {
        setExpenses(cached.expenses);
        setCapital(cached.capital);
        setFinance(cached.finance);
        setBudgets(cached.budgets);
        setQuotes(cached.quotes);
        setOfflineCachedAt(cached.savedAt);
      }
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Báo Cáo → "Kiểm tra" on an invoice: open it once the rows are here.
  useEffect(() => {
    if (!openExpenseId || loading) return;
    const target = expenses.find((x) => x.id === openExpenseId);
    if (target) openEdit(target);
    onOpenExpenseHandled?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openExpenseId, loading, expenses]);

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

  // Desk BVA overview. The same totalsByCategory the Báo Cáo BVA uses, so the
  // two screens cannot disagree about what a category has spent.
  const categoryTotals = useMemo(() => totalsByCategory(live, budgets), [live, budgets]);
  const liveTotal = useMemo(() => live.reduce((sum, e) => sum + e.amount, 0), [live]);
  const budgetTotal = useMemo(
    () => Object.values(budgets).reduce((sum, v) => sum + (v || 0), 0),
    [budgets]
  );
  const topCategories = useMemo(
    () => [...categoryTotals].filter((c) => c.total > 0).sort((a, b) => b.total - a.total).slice(0, 4),
    [categoryTotals]
  );
  const budgetCount = Object.values(budgets).filter((v) => (v || 0) > 0).length;

  // Desk paging. Back to page one whenever the rows being paged change.
  useEffect(() => setPage(0), [search, category, status, showBin, projectId]);
  const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const pageRows = visible.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  // Sidebar / top bar "Thêm chi phí". Acts once, then tells App to clear the
  // request, so navigating here normally never opens the camera.
  useEffect(() => {
    if (!captureRequested) return;
    if (canWrite && projectId) {
      setShowBin(false);
      setCapturing(true);
    }
    onCaptureRequestHandled?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [captureRequested]);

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
    <div className="w-full max-w-lg mx-auto px-5 pt-5 pb-24 lg:max-w-[1180px] lg:mx-0 lg:px-5 lg:pt-5 lg:pb-10">
      {/* Tài Chính views. Blue-outlined capsule switcher matching the approved mobile design. */}
      <div className="flex items-center justify-between gap-3 mb-4">
        <h1 className="hidden lg:block text-xl font-bold text-ink tracking-tight">{t('Tài Chính')}</h1>
        <div role="tablist" aria-label={t('Tài Chính')} className="pill-switcher grid grid-cols-4 lg:flex gap-0.5 lg:gap-1 w-full lg:w-auto">
          {FINANCE_TABS.map((ft) => (
            <button
              key={ft.id}
              role="tab"
              aria-selected={tab === ft.id}
              onClick={() => setTab(ft.id)}
              className={`min-h-9 py-1.5 px-1 lg:px-4 rounded-full text-[12px] sm:text-xs lg:text-sm leading-tight text-center transition cursor-pointer ${
                tab === ft.id ? 'pill-switcher-active font-bold' : 'font-medium text-ink-soft hover:text-ink'
              }`}
            >
              {t(ft.labelKey)}
            </button>
          ))}
        </div>
      </div>

      {offlineCachedAt && (
        <div className="mb-3 rounded-[12px] bg-warning-soft border border-warning/30 px-3 py-2 flex items-center gap-2 text-xs text-ink">
          <WifiOff className="w-4 h-4 text-warning shrink-0" />
          <span>
            {t('Chế độ ngoại tuyến — đang xem bản lưu lúc')}{' '}
            <strong className="font-mono">
              {new Date(offlineCachedAt).toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' })}
            </strong>
          </span>
        </div>
      )}

      {tab === 'budget' && projectId && (
        loading ? (
          <p className="text-sm text-ink-faint py-8 text-center">{t('Đang tải…')}</p>
        ) : (
          <BudgetView
            projectId={projectId}
            expenses={live}
            budgets={budgets}
            quotes={quotes}
            canWrite={canWrite}
            onChanged={() => {
              void load();
              setChangeKey((k) => k + 1);
            }}
            onOpenExpense={openEdit}
          />
        )
      )}

      {tab === 'cashflow' && projectId && !loading && (
        <CashFlowPanel
          projectId={projectId}
          expenses={live}
          capital={capital}
          finance={finance}
          canEdit={canWrite}
          onChanged={() => {
            void load();
            setChangeKey((k) => k + 1);
          }}
        />
      )}

      {tab === 'history' && projectId && (
        <AuditLogPanel projectId={projectId} profiles={profiles} refreshKey={changeKey} />
      )}

      {tab === 'ledger' && (<>
      {/* Desk overview ------------------------------------------------------
          Page heading, then three KPI rows: budget vs actual, money on hand,
          and where it is going. Phones keep the two cash cards below. */}
      <div className="hidden lg:flex flex-col gap-4 mb-4">
        <div>
          <h1 className="text-xl font-bold text-ink tracking-tight">{t('Sổ chi phí')}</h1>
          <p className="text-sm text-ink-faint mt-0.5">
            {activeProject.name} · {t('mọi hóa đơn, biên lai và chuyển khoản')}
          </p>
        </div>

        <div>
          <p className="text-sm font-bold text-ink mb-2">{t('Tổng quan dự toán')}</p>
          <div className="grid grid-cols-3 gap-2.5">
            <Kpi
              label={t('Đã chi')}
              value={formatVnd(liveTotal)}
              sub={`${live.length} ${t('giao dịch')}`}
            />
            <Kpi
              label={t('Ngân sách')}
              value={budgetTotal > 0 ? formatVnd(budgetTotal) : '—'}
              valueTone="info"
              tone="info"
              sub={
                budgetTotal > 0
                  ? `${t('Tổng hạn mức')} ${budgetCount} ${t('hạng mục')}`
                  : t('Chưa đặt ngân sách')
              }
            />
            {budgetTotal > 0 ? (
              <Kpi
                label={t('Ngân sách còn lại')}
                value={formatVnd(budgetTotal - liveTotal)}
                tone={budgetTotal - liveTotal >= 0 ? 'good' : 'crit'}
                valueTone={budgetTotal - liveTotal >= 0 ? 'good' : 'crit'}
                sub={budgetTotal - liveTotal >= 0 ? t('Còn trong hạn mức') : t('Vượt ngân sách')}
              />
            ) : (
              <Kpi label={t('Ngân sách còn lại')} value="—" sub={t('Đặt hạn mức ở Báo Cáo → Dự toán')} />
            )}
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2.5">
          <Kpi
            small
            label={t('Ngân hàng')}
            value={formatVnd(position.bank)}
            tone={position.bank < 0 ? 'crit' : 'neutral'}
            valueTone={position.bank < 0 ? 'crit' : 'neutral'}
          />
          <Kpi
            small
            label={t('Tiền mặt')}
            value={formatVnd(position.cash)}
            tone={position.cash < 0 ? 'crit' : 'good'}
            valueTone={position.cash < 0 ? 'crit' : 'good'}
          />
          <Kpi
            small
            label={t('Tổng khả dụng')}
            value={formatVnd(position.bank + position.cash)}
            tone="info"
            valueTone={position.bank + position.cash < 0 ? 'crit' : 'neutral'}
          />
        </div>

        <div>
          <p className="text-sm font-bold text-ink mb-2">{t('Theo hạng mục')}</p>
          <div className="grid grid-cols-5 gap-2.5">
            {topCategories.length === 0 && (
              <div className="col-span-4 flex items-center justify-center bg-card border border-dashed border-border-subtle rounded-[10px] px-4 py-3 text-sm text-ink-faint">
                {t('Chưa có chi phí nào theo hạng mục.')}
              </div>
            )}
            {topCategories.map((c) => {
              const over = c.usedPct !== null && c.usedPct > 100;
              return (
                <Kpi
                  key={c.category}
                  small
                  label={categoryLabel(c.category)}
                  value={formatVnd(c.total)}
                  tone={over ? 'warn' : 'neutral'}
                  valueTone={over ? 'warn' : 'neutral'}
                  sub={c.usedPct !== null ? `${Math.round(c.usedPct)}% ${t('hạn mức')}` : `${c.count} ${t('khoản')}`}
                />
              );
            })}
            {/* Pads the row so "Cần kiểm tra" always sits at the right end. */}
            {topCategories.length > 0 && Array.from({ length: Math.max(0, 4 - topCategories.length) }).map((_, i) => (
              <div key={`pad-${i}`} />
            ))}
            <button
              type="button"
              onClick={() => setStatus(status === 'cần_kiểm_tra' ? 'all' : 'cần_kiểm_tra')}
              className="text-left h-full"
              title={t('Lọc các khoản cần kiểm tra')}
            >
              <Kpi
                small
                label={t('Cần kiểm tra')}
                value={`${needsCheck} ${t('khoản')}`}
                tone={needsCheck > 0 ? 'warn' : 'neutral'}
                valueTone={needsCheck > 0 ? 'warn' : 'neutral'}
                sub={status === 'cần_kiểm_tra' ? t('Đang lọc — bấm để bỏ') : undefined}
              />
            </button>
          </div>
        </div>
      </div>

      {/* Cash position ------------------------------------------------------ */}
      <div className="grid grid-cols-2 gap-2 mt-3 lg:hidden">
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
      </div>

      {needsCheck > 0 && !showBin && (
        <button
          onClick={() => setStatus(status === 'cần_kiểm_tra' ? 'all' : 'cần_kiểm_tra')}
          className="lg:hidden w-full mt-2 flex items-center gap-2 text-left card p-3 hover:border-border-strong transition"
        >
          <AlertTriangle className="w-4 h-4 text-warning shrink-0" />
          <span className="text-sm text-ink-soft">
            <strong className="text-ink">{needsCheck}</strong> {t('khoản cần kiểm tra')}
          </span>
        </button>
      )}

      {/* Search + filters --------------------------------------------------- 
          At desk width the search, status and category chips sit together in
          one card, as a toolbar over the table. */}
      <div className="mt-3 lg:mt-0 lg:bg-card lg:border lg:border-border-subtle lg:rounded-[12px] lg:p-3.5 lg:shadow-sm">
      <div className="flex gap-2 lg:items-center">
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

      {/* Ledger box. At desk width the summary bar, the table and any empty or
          loading state all sit inside one bordered card, so the ledger reads
          as a single defined block. On a phone these are unboxed, as before. */}
      <div className="lg:mt-4 lg:bg-card lg:border lg:border-border-subtle lg:rounded-[12px] lg:shadow-sm lg:overflow-hidden">
      {/* Result summary ----------------------------------------------------- */}
      <div className="flex items-baseline justify-between mt-4 mb-2 lg:m-0 lg:px-3.5 lg:py-2.5 lg:border-b lg:border-border lg:bg-card-alt">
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
        <div className="hidden lg:block">
          <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] border-collapse text-sm">
            <thead>
              <tr>
                {[
                  { h: t('Ngày') },
                  { h: `${t('Số lượng')} × ${t('Đơn giá')}`, right: true },
                  { h: t('Thành tiền'), right: true },
                  { h: t('Hạng mục') },
                  { h: t('Nhà cung cấp') },
                  { h: t('Trạng thái') },
                  { h: t('Thao tác'), right: true }
                ].map(({ h, right }) => (
                  <th
                    key={h}
                    className={`text-[11px] uppercase tracking-[0.05em] font-semibold text-ink-faint px-3 pt-3 pb-2 border-b border-border whitespace-nowrap ${
                      right ? 'text-right' : 'text-left'
                    }`}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {pageRows.map((e) => (
                <tr
                  key={e.id}
                  onClick={() => openEdit(e)}
                  className={`border-b border-border last:border-0 ${
                    canWrite && !showBin ? 'cursor-pointer hover:bg-card-alt' : ''
                  }`}
                >
                  <td className="px-3 py-2.5 font-mono text-xs text-ink-faint tabular-nums whitespace-nowrap">
                    {e.date}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                    <span className="block text-ink-soft">
                      {e.quantity ? `${e.quantity}${e.unit ? ' ' + e.unit : ''}` : '—'}
                    </span>
                    {e.unitCost ? (
                      <span className="block text-ink-faint mt-0.5">× {formatVnd(e.unitCost)}</span>
                    ) : null}
                  </td>
                  <td className="px-3 py-2.5 text-right whitespace-nowrap">
                    <span className="block font-mono text-sm font-bold text-ink tabular-nums">{formatVnd(e.amount)}</span>
                    <span className="block text-xs text-ink-faint mt-0.5">
                      {e.paymentMethod === 'tiền_mặt' ? t('Tiền mặt') : t('Chuyển khoản')}
                    </span>
                  </td>
                  <td className="px-3 py-2.5">
                    <span className="inline-block rounded-full bg-accent-soft text-accent text-xs font-semibold px-2 py-0.5 whitespace-nowrap">
                      {categoryLabel(e.category)}
                    </span>
                    {e.subCategory && (
                      <span className="block text-xs text-ink-faint mt-0.5">{e.subCategory}</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 max-w-[280px]">
                    <p className="font-semibold text-ink truncate" title={e.merchant}>{e.merchant}</p>
                    {e.note && (
                      <p className="text-xs text-ink-faint truncate mt-0.5" title={e.note}>{e.note}</p>
                    )}
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    {e.status === 'cần_kiểm_tra' ? (
                      <Badge tone="warning">{t('Cần kiểm tra')}</Badge>
                    ) : (
                      <Badge tone="success">{t('Đã xác minh')}</Badge>
                    )}
                  </td>
                  <td className="px-3 py-2.5">
                    {canWrite && (
                      <div className="flex justify-end gap-1.5">
                        {!showBin && (
                          <button
                            onClick={(ev) => {
                              ev.stopPropagation();
                              openEdit(e);
                            }}
                            className="inline-flex items-center gap-1 border border-border rounded-[6px] px-2 py-1 text-xs text-ink-soft hover:text-ink hover:border-border-strong transition"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            {t('Sửa')}
                          </button>
                        )}
                        <button
                          onClick={(ev) => {
                            // The row itself opens the editor; without this the
                            // delete would open it on the way past.
                            ev.stopPropagation();
                            void (showBin ? handleRestore(e) : handleDelete(e));
                          }}
                          className={`inline-flex items-center border border-border rounded-[6px] px-1.5 py-1 transition ${
                            showBin ? 'text-ink-soft hover:text-ink' : 'text-danger hover:border-danger'
                          }`}
                          aria-label={showBin ? t('Khôi phục') : t('Xóa')}
                          title={showBin ? t('Khôi phục') : t('Xóa')}
                        >
                          {showBin ? <RotateCcw className="w-3.5 h-3.5" /> : <Trash2 className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
          <div className="flex items-center justify-between px-3.5 py-2.5 border-t border-border text-xs text-ink-faint">
            <span>
              {t('Trang')} <strong className="text-ink">{safePage + 1}</strong> / {pageCount} · {visible.length}{' '}
              {t('giao dịch')}
            </span>
            <div className="flex gap-1.5">
              <button
                onClick={() => setPage(safePage - 1)}
                disabled={safePage === 0}
                className="inline-flex items-center gap-0.5 border border-border rounded-[6px] px-2 py-1 text-ink-soft hover:text-ink disabled:opacity-40 disabled:cursor-not-allowed transition"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                {t('Trước')}
              </button>
              <button
                onClick={() => setPage(safePage + 1)}
                disabled={safePage >= pageCount - 1}
                className="inline-flex items-center gap-0.5 border border-border rounded-[6px] px-2 py-1 text-ink-soft hover:text-ink disabled:opacity-40 disabled:cursor-not-allowed transition"
              >
                {t('Sau')}
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
        </>
      )}
      </div>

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

      </>)}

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
