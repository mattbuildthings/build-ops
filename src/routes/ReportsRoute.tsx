import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  PieChart, Users, Download, Check, Sparkles, Copy, FileSpreadsheet,
  CalendarDays, FilePlus, Wallet, History, Printer, SlidersHorizontal
} from 'lucide-react';
import { Project, UserProfile } from '../lib/types';
import { categoryLabel } from '../lib/expenseLabels';
import {
  fetchCapitalTransactions,
  fetchCategoryBudgets,
  fetchExpenses,
  fetchProjectFinance,
  fetchVendorQuotations,
  formatVnd,
  totalsByCategory,
  type CapitalTransaction,
  type CategoryBudgets,
  type Expense,
  type ProjectFinance,
  type VendorQuotation
} from '../lib/expenses';
import {
  buildBvaSheet,
  buildLedgerSheet,
  buildVendorSheet,
  copyAsTsv,
  exportDelimited,
  exportXlsx,
  printSheets
} from '../lib/expenseExport';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { StatTile } from '../components/ui/StatTile';
import { Card } from '../components/ui/Card';
import { CashFlowPanel } from '../components/CashFlowPanel';
import { AuditLogPanel } from '../components/AuditLogPanel';
import { BudgetEditorModal } from '../components/BudgetEditorModal';
import { WeeklyReportPanel } from '../components/WeeklyReportPanel';
import { QuotationFormModal } from '../components/QuotationFormModal';
import { t } from '../lib/i18n';

/**
 * Báo Cáo — budget vs actual, vendor balances, and export.
 *
 * Ports Expense-Tracking's BudgetView and VendorView, and replaces its
 * Google Drive sync with in-app export. The daily digest keeps its own entry
 * point here rather than a nav tab of its own.
 */

interface ReportsRouteProps {
  activeProject: Project | null;
  profile: UserProfile | null;
  /** Keyed by user id, so the audit log can name who made a change. */
  profiles: Record<string, UserProfile>;
  onGoToProjects: () => void;
  onOpenDigest: () => void;
}

type Tab = 'weekly' | 'bva' | 'vendors' | 'cashflow' | 'history';

export const ReportsRoute: React.FC<ReportsRouteProps> = ({
  activeProject,
  profile,
  profiles,
  onGoToProjects,
  onOpenDigest
}) => {
  const [tab, setTab] = useState<Tab>('weekly');
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [budgets, setBudgets] = useState<CategoryBudgets>({});
  const [quotes, setQuotes] = useState<VendorQuotation[]>([]);
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [addingQuote, setAddingQuote] = useState(false);
  const [editingQuote, setEditingQuote] = useState<VendorQuotation | null>(null);
  const [capital, setCapital] = useState<CapitalTransaction[]>([]);
  const [finance, setFinance] = useState<ProjectFinance | null>(null);
  const [editingBudgets, setEditingBudgets] = useState(false);
  /** Bumped after any write, so the audit log picks it up. */
  const [changeKey, setChangeKey] = useState(0);

  const projectId = activeProject?.id ?? null;
  const projectName = activeProject?.name ?? 'cong_trinh';

  const load = useCallback(async () => {
    if (!projectId) {
      setExpenses([]);
      setBudgets({});
      setQuotes([]);
      setCapital([]);
      setFinance(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    const [e, b, q, c, f] = await Promise.all([
      fetchExpenses(projectId),
      fetchCategoryBudgets(projectId),
      fetchVendorQuotations(projectId),
      fetchCapitalTransactions(projectId),
      fetchProjectFinance(projectId)
    ]);
    setExpenses(e);
    setBudgets(b);
    setQuotes(q);
    setCapital(c);
    setFinance(f);
    setLoading(false);
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  const totals = useMemo(() => totalsByCategory(expenses, budgets), [expenses, budgets]);

  const grand = useMemo(
    () =>
      totals.reduce(
        (acc, row) => ({ budget: acc.budget + row.budget, spent: acc.spent + row.total }),
        { budget: 0, spent: 0 }
      ),
    [totals]
  );

  const vendorRows = useMemo(() => {
    const sheet = buildVendorSheet(expenses, quotes);
    return sheet.rows.map((r) => {
      const name = r[0];
      // Tapping a row edits its contract, but only when there is exactly one
      // to mean. With several, picking for the user would silently edit the
      // wrong one, so the row stays read-only and says how many there are.
      const mine = quotes.filter((q) => q.vendorName === name);
      return {
        name,
        contracted: Number(r[1]),
        paid: Number(r[2]),
        remaining: Number(r[3]),
        count: Number(r[4]),
        quotes: mine,
        editable: mine.length === 1 ? mine[0] : null
      };
    });
  }, [expenses, quotes]);

  // Matches the RLS policy on vendor_quotations, which is
  // siteop_can_write() -- i.e. any non-guest member, the same rule as
  // expenses. Not manager-only: capital_transactions, category_budgets and
  // project_finance are the manager-gated tables. Keeping the UI stricter
  // than the database would just hide a capability people actually have.
  const canWrite = profile?.role === 'admin' || profile?.role === 'user';
  const hasContracts = quotes.some((q) => q.status === 'signed');

  const handleCopy = async () => {
    const sheet = tab === 'bva' ? buildBvaSheet(totals) : buildVendorSheet(expenses, quotes);
    const ok = await copyAsTsv(sheet);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleXlsx = async () => {
    setExporting(true);
    try {
      await exportXlsx(
        [
          buildLedgerSheet(expenses),
          buildBvaSheet(totals),
          buildVendorSheet(expenses, quotes)
        ],
        projectName
      );
    } finally {
      setExporting(false);
    }
  };

  const handleCsv = () => {
    exportDelimited(buildLedgerSheet(expenses), 'csv', projectName);
  };

  if (!activeProject) {
    return (
      <div className="px-4 py-10 text-center">
        <PieChart className="w-10 h-10 mx-auto text-ink-faint" />
        <h2 className="font-display text-xl uppercase tracking-wide text-ink mt-3">{t('Chưa chọn công trình')}</h2>
        <p className="text-sm text-ink-soft mt-1 mb-4">{t('Báo cáo được lập theo từng công trình.')}</p>
        <Button variant="primary" size="sm" onClick={onGoToProjects}>{t('Chọn công trình')}</Button>
      </div>
    );
  }

  const pct = grand.budget > 0 ? (grand.spent / grand.budget) * 100 : null;

  return (
    <div className="w-full max-w-lg mx-auto px-4 pb-24 lg:max-w-[1180px] lg:mx-0 lg:px-5 lg:pt-5 lg:pb-10">
      {/* Desk header + KPI row, same pattern as Chi Phí. Export and the
          digest move up into the header's actions; phones keep them at the
          bottom of the page. */}
      <div className="hidden lg:flex flex-col gap-4 mb-4">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <h1 className="text-xl font-bold text-ink tracking-tight">{t('Báo cáo')}</h1>
            <p className="text-sm text-ink-faint mt-0.5">
              {activeProject.name} · {t('dự toán, nhà cung cấp, dòng tiền và xuất dữ liệu')}
            </p>
          </div>
          <div className="flex gap-2 flex-wrap">
            <Button
              variant="secondary"
              size="sm"
              onClick={handleCopy}
              icon={copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
            >
              {copied ? t('Đã chép') : 'Sheets'}
            </Button>
            <Button variant="secondary" size="sm" onClick={handleCsv} icon={<Download className="w-4 h-4" />}>
              CSV
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={handleXlsx}
              disabled={exporting}
              icon={<FileSpreadsheet className="w-4 h-4" />}
            >
              {exporting ? '…' : 'Excel'}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                printSheets(
                  [buildLedgerSheet(expenses), buildBvaSheet(totals), buildVendorSheet(expenses, quotes)],
                  projectName
                )
              }
              icon={<Printer className="w-4 h-4" />}
            >
              In / PDF
            </Button>
            <Button variant="primary" size="sm" onClick={onOpenDigest} icon={<Sparkles className="w-4 h-4" />}>
              {t('Tổng hợp hằng ngày')}
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-4 gap-2.5">
          <StatTile label={t('Đã chi')} value={formatVnd(grand.spent)} sub={`${expenses.filter((e) => !e.deletedAt).length} ${t('giao dịch')}`} />
          <StatTile
            label={t('Dự toán')}
            value={grand.budget > 0 ? formatVnd(grand.budget) : '—'}
            tone="info"
            sub={grand.budget > 0 ? undefined : t('Chưa đặt ngân sách')}
          />
          <StatTile
            label={grand.budget > 0 && grand.spent > grand.budget ? t('Vượt dự toán') : t('Dự toán còn lại')}
            value={grand.budget > 0 ? formatVnd(Math.abs(grand.budget - grand.spent)) : '—'}
            tone={grand.budget <= 0 ? 'neutral' : grand.spent > grand.budget ? 'crit' : 'good'}
          />
          <StatTile
            label={t('Đã dùng')}
            value={pct !== null ? `${pct.toFixed(1)}%` : '—'}
            tone={pct === null ? 'neutral' : pct > 100 ? 'crit' : pct > 85 ? 'warn' : 'good'}
            sub={
              pct !== null ? (
                <span className="block h-1.5 rounded-full bg-card-alt overflow-hidden mt-1">
                  <span
                    className={`block h-full rounded-full ${
                      pct > 100 ? 'bg-danger' : pct > 85 ? 'bg-warning' : 'bg-positive'
                    }`}
                    style={{ width: `${Math.min(100, pct)}%` }}
                  />
                </span>
              ) : undefined
            }
          />
        </div>
      </div>

      {/* Project total ------------------------------------------------------ */}
      <Card padding="p-4" className="mt-3 lg:hidden">
        <span className="text-xs uppercase tracking-wider font-display text-ink-faint">{t('Toàn công trình')}</span>
        <p className="font-mono text-2xl text-ink tabular-nums mt-1">{formatVnd(grand.spent)}</p>
        {grand.budget > 0 ? (
          <>
            <div className="h-2 rounded-full bg-card-alt overflow-hidden mt-3">
              <div
                className={`h-full rounded-full ${
                  pct! > 100 ? 'bg-danger' : pct! > 85 ? 'bg-warning' : 'bg-positive'
                }`}
                style={{ width: `${Math.min(100, pct!)}%` }}
              />
            </div>
            <p className="text-xs text-ink-soft mt-1.5 font-mono tabular-nums">
              {pct!.toFixed(1)}% của {formatVnd(grand.budget)}
              {grand.spent > grand.budget && (
                <span className="text-danger">
                  {' '}
                  · vượt {formatVnd(grand.spent - grand.budget)}
                </span>
              )}
            </p>
          </>
        ) : (
          <p className="text-xs text-ink-faint mt-2">{t('Chưa đặt dự toán — mọi hạng mục sẽ không báo vượt.')}</p>
        )}
      </Card>

      {/* Tabs --------------------------------------------------------------- */}
      <div className="flex gap-1 mt-4 lg:mt-0 p-1 rounded-[8px] bg-card-alt lg:w-fit">
        {([
          { id: 'weekly' as const, label: t('Tuần'), icon: CalendarDays },
          { id: 'bva' as const, label: t('Dự toán'), icon: PieChart },
          { id: 'vendors' as const, label: t('Nhà cung cấp'), icon: Users },
          { id: 'cashflow' as const, label: t('Dòng tiền'), icon: Wallet },
          { id: 'history' as const, label: t('Lịch sử'), icon: History }
        ]).map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`flex-1 lg:flex-none lg:px-4 flex items-center justify-center gap-1.5 h-9 rounded-[6px] text-sm font-semibold whitespace-nowrap transition ${
              tab === id ? 'bg-surface text-ink shadow-sm' : 'text-ink-soft'
            }`}
          >
            <Icon className="w-4 h-4" />
            {label}
          </button>
        ))}
      </div>

      {tab === 'bva' && canWrite && (
        <Button
          variant="secondary"
          size="sm"
          className="w-full mt-3 lg:w-auto"
          onClick={() => setEditingBudgets(true)}
          icon={<SlidersHorizontal className="w-4 h-4" />}
        >{t('Đặt dự toán theo hạng mục')}</Button>
      )}

      {loading ? (
        <p className="text-sm text-ink-faint py-8 text-center">{t('Đang tải…')}</p>
      ) : tab === 'weekly' ? (
        <WeeklyReportPanel expenses={expenses} budgets={budgets} projectName={projectName} />
      ) : tab === 'bva' ? (
        <ul className="grid gap-2 mt-3 lg:grid-cols-2 lg:gap-2.5">
          {totals.length === 0 && (
            <p className="text-sm text-ink-soft py-8 text-center">{t('Chưa có chi phí nào.')}</p>
          )}
          {totals.map((row) => (
            <li key={row.category}>
              <Card padding="p-3">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-sm font-semibold text-ink min-w-0 truncate">
                    {categoryLabel(row.category)}
                  </span>
                  <span className="font-mono text-sm text-ink tabular-nums shrink-0">
                    {formatVnd(row.total)}
                  </span>
                </div>

                {row.budget > 0 ? (
                  <>
                    <div className="h-1.5 rounded-full bg-card-alt overflow-hidden mt-2">
                      <div
                        className={`h-full rounded-full ${
                          row.usedPct! > 100
                            ? 'bg-danger'
                            : row.usedPct! > 85
                              ? 'bg-warning'
                              : 'bg-positive'
                        }`}
                        style={{ width: `${Math.min(100, row.usedPct!)}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between mt-1.5">
                      <span className="text-xs text-ink-faint font-mono tabular-nums">
                        {row.count} {t('khoản')} · {row.usedPct!.toFixed(0)}% của {formatVnd(row.budget)}
                      </span>
                      <span
                        className={`text-xs font-mono tabular-nums ${
                          row.remaining < 0 ? 'text-danger' : 'text-ink-soft'
                        }`}
                      >
                        {row.remaining < 0 ? t('vượt ') : t('còn ')}
                        {formatVnd(Math.abs(row.remaining))}
                      </span>
                    </div>
                  </>
                ) : (
                  <p className="text-xs text-ink-faint mt-1.5 font-mono">
                    {row.count} {t('khoản · chưa đặt dự toán')}
                  </p>
                )}
              </Card>
            </li>
          ))}
        </ul>
      ) : tab === 'vendors' ? (
        <>
        <div className="mt-3">
          {canWrite && (
            <Button
              variant="secondary"
              size="sm"
              className="w-full lg:w-auto"
              onClick={() => setAddingQuote(true)}
              icon={<FilePlus className="w-4 h-4" />}
            >{t('Nhập hợp đồng / báo giá')}</Button>
          )}
          {!hasContracts && vendorRows.length > 0 && (
            <p className="text-xs text-ink-faint mt-2">{t('Chưa có hợp đồng nào, nên cột đối chiếu còn trống. Nhập hợp đồng để so sánh giá trị đã ký với số tiền đã trả.')}</p>
          )}
        </div>

        <ul className="grid gap-2 mt-3 lg:grid-cols-2 lg:gap-2.5">
          {vendorRows.length === 0 && (
            <p className="text-sm text-ink-soft py-8 text-center">{t('Chưa có nhà cung cấp nào.')}</p>
          )}
          {vendorRows.map((v) => (
            <li key={v.name}>
              <Card
                padding="p-0"
                className={canWrite && v.editable ? 'hover:border-border-strong transition' : undefined}
              >
                <button
                  type="button"
                  disabled={!canWrite || !v.editable}
                  onClick={() => v.editable && setEditingQuote(v.editable)}
                  className="w-full text-left p-3 disabled:cursor-default"
                  aria-label={canWrite && v.editable ? `${t('Sửa hợp đồng')} ${v.name}` : undefined}
                >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-sm font-semibold text-ink min-w-0 truncate">{v.name}</span>
                  <span className="font-mono text-sm text-ink tabular-nums shrink-0">
                    {formatVnd(v.paid)}
                  </span>
                </div>
                <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                  <span className="text-xs text-ink-faint font-mono tabular-nums">
                    {v.count} {t('khoản')}
                  </span>
                  {v.contracted > 0 && (
                    <>
                      <span className="text-xs text-ink-faint font-mono">
                        HĐ {formatVnd(v.contracted)}
                      </span>
                      <Badge tone={v.remaining < 0 ? 'danger' : 'neutral'}>
                        {v.remaining < 0 ? t('Vượt HĐ') : `${t('Còn')} ${formatVnd(v.remaining)}`}
                      </Badge>
                    </>
                  )}
                  {v.quotes.length > 1 && (
                    <span className="text-xs text-ink-faint">
                      {v.quotes.length} hợp đồng — sửa từng cái ở Lịch sử
                    </span>
                  )}
                </div>
                </button>
              </Card>
            </li>
          ))}
        </ul>
        </>
      ) : tab === 'cashflow' ? (
        projectId && (
          <CashFlowPanel
            projectId={projectId}
            expenses={expenses}
            capital={capital}
            finance={finance}
            canEdit={canWrite}
            onChanged={() => {
              void load();
              setChangeKey((k) => k + 1);
            }}
          />
        )
      ) : (
        projectId && (
          <AuditLogPanel projectId={projectId} profiles={profiles} refreshKey={changeKey} />
        )
      )}

      {/* Export ------------------------------------------------------------- */}
      <div className="mt-6 lg:hidden">
        <span className="text-xs uppercase tracking-wider font-display text-ink-faint">{t('Xuất dữ liệu')}</span>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 mt-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={handleCopy}
            icon={copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
          >
            {copied ? t('Đã chép') : 'Sheets'}
          </Button>
          <Button variant="secondary" size="sm" onClick={handleCsv} icon={<Download className="w-4 h-4" />}>
            CSV
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={handleXlsx}
            disabled={exporting}
            icon={<FileSpreadsheet className="w-4 h-4" />}
          >
            {exporting ? '…' : 'Excel'}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() =>
              printSheets(
                [buildLedgerSheet(expenses), buildBvaSheet(totals), buildVendorSheet(expenses, quotes)],
                projectName
              )
            }
            icon={<Printer className="w-4 h-4" />}
          >
            In / PDF
          </Button>
        </div>
        <p className="text-xs text-ink-faint mt-2">{t('Excel gồm 3 trang: Chi Phí, BVA, Nhà Cung Cấp.')}</p>
      </div>

      {/* Digest ------------------------------------------------------------- */}
      <button
        onClick={onOpenDigest}
        className="lg:hidden card p-4 w-full flex items-center justify-between gap-2 mt-4 hover:border-border-strong transition"
      >
        <span className="flex items-center gap-2 text-sm font-bold text-ink">
          <Sparkles className="w-4 h-4 text-accent" />{t('Tổng hợp hằng ngày')}</span>
        <span className="text-xs text-ink-faint">Xem →</span>
      </button>

      {addingQuote && projectId && (
        <QuotationFormModal
          projectId={projectId}
          expenses={expenses}
          onClose={() => setAddingQuote(false)}
          onSaved={() => void load()}
        />
      )}

      {editingQuote && projectId && (
        <QuotationFormModal
          projectId={projectId}
          expenses={expenses}
          existing={editingQuote}
          onClose={() => setEditingQuote(null)}
          onSaved={() => {
            void load();
            setChangeKey((k) => k + 1);
          }}
        />
      )}

      {editingBudgets && projectId && (
        <BudgetEditorModal
          projectId={projectId}
          budgets={budgets}
          onClose={() => setEditingBudgets(false)}
          onSaved={() => {
            void load();
            setChangeKey((k) => k + 1);
          }}
        />
      )}

      {profile?.role === 'guest' && (
        <p className="text-xs text-ink-faint mt-4 text-center">{t('Bạn đang ở chế độ chỉ xem.')}</p>
      )}
    </div>
  );
};
