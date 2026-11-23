import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, AlertTriangle, TrendingDown, TrendingUp, Copy, Check } from 'lucide-react';
import { categoryLabel } from '../lib/expenseLabels';
import { formatVnd, type CategoryBudgets, type Expense } from '../lib/expenses';
import { buildWeeklyReport, shiftWeek, weekBoundsFor } from '../lib/expenseReport';
import { Badge } from './ui/Badge';
import { Button } from './ui/Button';
import { Card } from './ui/Card';
import { t } from '../lib/i18n';

/**
 * Báo cáo thứ Bảy — the weekly site report.
 *
 * The week is a fixed Monday-to-Sunday calendar week, not a rolling seven
 * days. Expense-Tracking used `date >= now - 7 days`, so the same report gave
 * different numbers depending on when you opened it and consecutive reports
 * overlapped. This is a figure someone reads out in a meeting; it has to be
 * the same number on Monday as it was on Saturday.
 */

interface WeeklyReportPanelProps {
  expenses: Expense[];
  budgets: CategoryBudgets;
  projectName: string;
}

export const WeeklyReportPanel: React.FC<WeeklyReportPanelProps> = ({
  expenses,
  budgets,
  projectName
}) => {
  const [week, setWeek] = useState(() => weekBoundsFor());
  const [copied, setCopied] = useState(false);

  const report = useMemo(
    () => buildWeeklyReport(expenses, budgets, week),
    [expenses, budgets, week]
  );

  const thisWeek = weekBoundsFor();
  const isCurrentWeek = week.start === thisWeek.start;

  /** Plain text, for pasting into Zalo — where these reports actually get sent. */
  const asText = () => {
    const lines = [
      `${t('BÁO CÁO TUẦN')} — ${projectName}`,
      report.week.label,
      '',
      `${t('Tổng chi')}: ${formatVnd(report.total)}  (${report.count} ${t('khoản')})`,
      report.changePct !== null
        ? `${t('So với tuần trước')}: ${report.changePct >= 0 ? '+' : ''}${report.changePct.toFixed(0)}%`
        : t('Tuần trước: chưa có chi phí'),
      `${t('Tiền mặt')}: ${formatVnd(report.byPaymentMethod.cash)} · ${t('Chuyển khoản')}: ${formatVnd(report.byPaymentMethod.transfer)}`,
      report.manDays > 0 ? `${t('Tổng công')}: ${report.manDays}` : '',
      '',
      t('THEO HẠNG MỤC'),
      ...report.categories.map(
        (c) => `· ${categoryLabel(c.category)}: ${formatVnd(c.total)} (${c.count} ${t('khoản')})`
      )
    ];
    if (report.overBudget.length) {
      lines.push('', t('VƯỢT DỰ TOÁN'));
      lines.push(
        ...report.overBudget.map(
          (c) =>
            `· ${categoryLabel(c.category)}: ${t('đã chi')} ${formatVnd(c.spentToDate)} / ${t('dự toán')} ${formatVnd(c.budget)} (${t('vượt')} ${formatVnd(-c.remaining)})`
        )
      );
    }
    if (report.needsCheck.length) {
      lines.push('', `${t('CẦN KIỂM TRA')}: ${report.needsCheck.length} ${t('khoản')}`);
    }
    return lines.filter((l) => l !== '' || true).join('\n');
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(asText());
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard blocked — the figures are all on screen anyway */
    }
  };

  return (
    <div className="grid gap-3 mt-3">
      {/* Week navigation ---------------------------------------------------- */}
      <div className="flex items-center justify-between gap-2">
        <button
          onClick={() => setWeek(shiftWeek(week, -1))}
          className="h-9 w-9 rounded-[8px] border-2 border-border-strong flex items-center justify-center text-ink-soft hover:text-ink transition"
          aria-label={t('Tuần trước')}
        >
          <ChevronLeft className="w-4 h-4" />
        </button>

        <div className="text-center min-w-0">
          <p className="text-sm font-bold text-ink truncate">{report.week.label}</p>
          <p className="text-xs text-ink-faint font-mono">
            {isCurrentWeek ? t('Tuần này') : `${t('Thứ Bảy')} ${report.week.saturday}`}
          </p>
        </div>

        <button
          onClick={() => setWeek(shiftWeek(week, 1))}
          disabled={isCurrentWeek}
          className="h-9 w-9 rounded-[8px] border-2 border-border-strong flex items-center justify-center text-ink-soft hover:text-ink transition disabled:opacity-30 disabled:cursor-not-allowed"
          aria-label={t('Tuần sau')}
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>

      {/* Headline ----------------------------------------------------------- */}
      <Card padding="p-4">
        <span className="text-xs uppercase tracking-wider font-display text-ink-faint">{t('Tổng chi trong tuần')}</span>
        <p className="font-mono text-2xl text-ink tabular-nums mt-1">{formatVnd(report.total)}</p>

        <div className="flex items-center gap-2 mt-2 flex-wrap">
          <span className="text-xs text-ink-faint font-mono">{report.count} {t('khoản')}</span>
          {report.changePct !== null && (
            <Badge tone={report.changePct > 0 ? 'warning' : 'success'}>
              {report.changePct > 0 ? (
                <TrendingUp className="w-3 h-3 mr-1" />
              ) : (
                <TrendingDown className="w-3 h-3 mr-1" />
              )}
              {report.changePct >= 0 ? '+' : ''}
              {report.changePct.toFixed(0)}% {t('vs tuần trước')}
            </Badge>
          )}
          {report.manDays > 0 && (
            <span className="text-xs text-ink-faint font-mono">{report.manDays} {t('công')}</span>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2 mt-3 pt-3 border-t border-border">
          <div>
            <p className="text-xs text-ink-faint">{t('Tiền mặt')}</p>
            <p className="font-mono text-sm text-ink tabular-nums">
              {formatVnd(report.byPaymentMethod.cash)}
            </p>
          </div>
          <div>
            <p className="text-xs text-ink-faint">{t('Chuyển khoản')}</p>
            <p className="font-mono text-sm text-ink tabular-nums">
              {formatVnd(report.byPaymentMethod.transfer)}
            </p>
          </div>
        </div>
      </Card>

      {/* Over budget — judged on cumulative spend, not this week's ----------- */}
      {report.overBudget.length > 0 && (
        <Card padding="p-3" className="border-danger">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-danger shrink-0" />
            <span className="text-sm font-bold text-ink">
              {report.overBudget.length} {t('hạng mục vượt dự toán')}
            </span>
          </div>
          <ul className="grid gap-1.5 mt-2">
            {report.overBudget.map((c) => (
              <li key={c.category} className="text-xs">
                <span className="text-ink-soft">{categoryLabel(c.category)}</span>
                <span className="float-right font-mono text-danger tabular-nums">
                  {t('vượt')} {formatVnd(-c.remaining)}
                </span>
              </li>
            ))}
          </ul>
          <p className="text-xs text-ink-faint mt-2">{t('Tính trên tổng chi toàn công trình, không riêng tuần này.')}</p>
        </Card>
      )}

      {/* Needs checking — the action list ------------------------------------ */}
      {report.needsCheck.length > 0 && (
        <Card padding="p-3">
          <span className="text-sm font-bold text-ink">
            {report.needsCheck.length} {t('khoản')} {t('cần kiểm tra')}
          </span>
          <ul className="grid gap-1.5 mt-2">
            {report.needsCheck.slice(0, 5).map((e) => (
              <li key={e.id} className="text-xs flex justify-between gap-2">
                <span className="text-ink-soft truncate min-w-0">{e.merchant}</span>
                <span className="font-mono text-ink tabular-nums shrink-0">
                  {formatVnd(e.amount)}
                </span>
              </li>
            ))}
          </ul>
          {report.needsCheck.length > 5 && (
            <p className="text-xs text-ink-faint mt-1.5">
              …{t('và')} {report.needsCheck.length - 5} {t('khoản')} {t('nữa trong tab Tài Chính.')}
            </p>
          )}
        </Card>
      )}

      {/* By category ---------------------------------------------------------- */}
      {report.categories.length > 0 ? (
        <Card padding="p-3">
          <span className="text-xs uppercase tracking-wider font-display text-ink-faint">{t('Theo hạng mục')}</span>
          <ul className="grid gap-2.5 mt-2">
            {report.categories.map((c) => (
              <li key={c.category}>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-sm text-ink min-w-0 truncate">
                    {categoryLabel(c.category)}
                  </span>
                  <span className="font-mono text-sm text-ink tabular-nums shrink-0">
                    {formatVnd(c.total)}
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-card-alt overflow-hidden mt-1">
                  <div
                    className="h-full rounded-full bg-accent"
                    style={{ width: `${Math.max(2, c.sharePct)}%` }}
                  />
                </div>
                <p className="text-xs text-ink-faint font-mono mt-1">
                  {c.sharePct.toFixed(0)}% · {c.count} {t('khoản')}
                  {c.manDays > 0 ? ` · ${c.manDays} ${t('công')}` : ''}
                </p>
              </li>
            ))}
          </ul>
        </Card>
      ) : (
        <Card padding="p-6">
          <p className="text-sm text-ink-soft text-center">{t('Không có chi phí nào trong tuần này.')}</p>
        </Card>
      )}

      {/* Biggest costs -------------------------------------------------------- */}
      {report.topExpenses.length > 0 && (
        <Card padding="p-3">
          <span className="text-xs uppercase tracking-wider font-display text-ink-faint">{t('Khoản lớn nhất')}</span>
          <ul className="grid gap-1.5 mt-2">
            {report.topExpenses.map((e) => (
              <li key={e.id} className="text-sm flex justify-between gap-2">
                <span className="text-ink-soft truncate min-w-0">
                  {e.merchant}
                  <span className="text-ink-faint font-mono text-xs"> · {e.date}</span>
                </span>
                <span className="font-mono text-ink tabular-nums shrink-0">
                  {formatVnd(e.amount)}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {/* Zalo is how these actually get sent. */}
      <Button
        variant="secondary"
        onClick={handleCopy}
        icon={copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
      >
        {copied ? t('Đã chép báo cáo') : t('Chép báo cáo dạng văn bản')}
      </Button>
    </div>
  );
};
