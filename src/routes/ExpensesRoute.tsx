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
import { CATEGORY_LABELS } from '../lib/expenseLabels';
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
        <h2 className="font-display text-xl uppercase tracking-wide text-ink mt-3">
          Chưa chọn công trình
        </h2>
        <p className="text-sm text-ink-soft mt-1 mb-4">
          Chi phí được ghi theo từng công trình. Hãy chọn một công trình trước.
        </p>
        <Button variant="primary" size="sm" onClick={onGoToProjects}>
          Chọn công trình
        </Button>
      </div>
    );
  }

  return (
    <div className="w-full max-w-lg lg:max-w-[1400px] mx-auto px-4 pb-24 lg:pb-10">
      {/* Cash position ------------------------------------------------------ */}
      <div className="grid grid-cols-2 gap-2 mt-3">
        <Card padding="p-3">
          <div className="flex items-center gap-1.5 text-ink-faint">
            <Banknote className="w-4 h-4" />
            <span className="text-xs uppercase tracking-wider font-display">Ngân hàng</span>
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
            <span className="text-xs uppercase tracking-wider font-display">Tiền mặt</span>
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
          className="w-full mt-2 flex items-center gap-2 text-left card p-3 hover:border-border-strong transition"
        >
          <AlertTriangle className="w-4 h-4 text-warning shrink-0" />
          <span className="text-sm text-ink-soft">
            <strong className="text-ink">{needsCheck}</strong> khoản cần kiểm tra
          </span>
        </button>
      )}

      {/* Search + filters --------------------------------------------------- */}
      <div className="flex gap-2 mt-3">
        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-ink-faint pointer-events-none" />
          <Input
            value={search}
            onChange={(ev) => setSearch(ev.target.value)}
            placeholder="Tìm nhà cung cấp, ghi chú…"
            className="pl-9"
            wrapperClassName="w-full"
            aria-label="Tìm chi phí"
          />
        </div>
        <Button
          variant={showFilters || filtersActive ? 'primary' : 'secondary'}
          size="sm"
          onClick={() => setShowFilters((v) => !v)}
          icon={<Filter className="w-4 h-4" />}
          className="shrink-0"
          aria-label="Bộ lọc"
        >
          Lọc
        </Button>
      </div>

      {showFilters && (
        <Card padding="p-3" className="mt-2 grid gap-2">
          <Select
            value={category}
            onChange={(ev) => setCategory(ev.target.value as ExpenseCategory | 'all')}
            aria-label="Hạng mục"
            options={[
              { value: 'all', label: 'Tất cả hạng mục' },
              ...EXPENSE_CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABELS[c] }))
            ]}
          />
          <Select
            value={status}
            onChange={(ev) => setStatus(ev.target.value as StatusFilter)}
            aria-label="Trạng thái"
            options={[
              { value: 'all', label: 'Mọi trạng thái' },
              { value: 'cần_kiểm_tra', label: 'Cần kiểm tra' },
              { value: 'đã_xác_minh', label: 'Đã xác minh' }
            ]}
          />
          {filtersActive && (
            <Button variant="ghost" size="sm" onClick={clearFilters} icon={<X className="w-4 h-4" />}>
              Xóa bộ lọc
            </Button>
          )}
        </Card>
      )}

      {/* Result summary ----------------------------------------------------- */}
      <div className="flex items-baseline justify-between mt-4 mb-2">
        <span className="text-xs uppercase tracking-wider font-display text-ink-faint">
          {showBin ? 'Đã xóa' : 'Sổ chi phí'} · {visible.length}
        </span>
        <span className="font-mono text-sm text-ink tabular-nums">{formatVnd(visibleTotal)}</span>
      </div>

      {/* Ledger ------------------------------------------------------------- */}
      {loading ? (
        <p className="text-sm text-ink-faint py-8 text-center">Đang tải…</p>
      ) : visible.length === 0 ? (
        <div className="py-10 text-center">
          <Receipt className="w-8 h-8 mx-auto text-ink-faint" />
          <p className="text-sm text-ink-soft mt-2">
            {showBin
              ? 'Thùng rác trống.'
              : filtersActive
                ? 'Không có khoản nào khớp bộ lọc.'
                : 'Chưa có chi phí nào. Chụp hóa đơn ở tab Ghi Nhận.'}
          </p>
        </div>
      ) : (
        <ul className="grid gap-2">
          {visible.map((e) => (
            <li key={e.id}>
              <Card padding="p-3">
                <div className="flex items-start justify-between gap-3">
                  <button
                    type="button"
                    className="min-w-0 flex-1 text-left"
                    onClick={() =>
                      canWrite && !showBin
                        ? setForm({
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
                          })
                        : undefined
                    }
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
                      <Badge tone="neutral">{CATEGORY_LABELS[e.category]}</Badge>
                      <Badge tone={e.paymentMethod === 'tiền_mặt' ? 'neutral' : 'info'}>
                        {e.paymentMethod === 'tiền_mặt' ? 'Tiền mặt' : 'Chuyển khoản'}
                      </Badge>
                      {e.status === 'cần_kiểm_tra' && <Badge tone="warning">Cần kiểm tra</Badge>}
                    </div>
                  </button>

                  <div className="text-right shrink-0">
                    <p className="font-mono text-ink tabular-nums">{formatVnd(e.amount)}</p>
                    {canWrite && (
                      <button
                        onClick={() => (showBin ? handleRestore(e) : handleDelete(e))}
                        className="mt-2 p-1.5 rounded text-ink-faint hover:text-ink hover:bg-paper-soft transition"
                        aria-label={showBin ? 'Khôi phục' : 'Xóa'}
                        title={showBin ? 'Khôi phục' : 'Xóa'}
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
      )}

      {binned.length > 0 && (
        <Button
          variant="ghost"
          size="sm"
          className="mt-4 w-full"
          onClick={() => setShowBin((v) => !v)}
        >
          {showBin ? 'Quay lại sổ chi phí' : `Thùng rác (${binned.length})`}
        </Button>
      )}

      {/* Add. Uses bg-cta (Signal Orange), not bg-accent (teal): the design
          system holds orange back for the single most important action on a
          screen, and on the ledger that is "record a cost". It sits above the
          tab bar so it stays thumb-reachable after scrolling a long ledger. */}
      {canWrite && !showBin && (
        <button
          onClick={() => setCapturing(true)}
          className="fixed right-4 bottom-24 z-30 h-14 w-14 rounded-full bg-cta text-cta-ink shadow-lg flex items-center justify-center hover:bg-cta-hover active:bg-cta-active transition"
          aria-label="Thêm chi phí"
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
