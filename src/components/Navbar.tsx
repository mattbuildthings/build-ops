import React, { useState } from 'react';
import {
  Mic,
  BookOpen,
  Receipt,
  PieChart,
  Building2,
  Landmark,
  Users,
  Wifi,
  WifiOff,
  LogOut,
  Sun,
  Moon,
  ChevronDown,
  MapPin,
  Plus,
  AlertTriangle
} from 'lucide-react';
import { Project, roleLabel, UserProfile } from '../lib/types';
import { initials } from '../lib/session';
import { OfflineQueueItem } from '../lib/offlineDb';
import { Badge } from './ui/Badge';
import { OfflineQueuePanel } from './OfflineQueuePanel';
import { t, useLanguage } from '../lib/i18n';
import { formatVndCompact } from '../lib/expenseMath';
import type { ProjectSnapshot } from '../lib/projectSnapshot';

export type RouteId = 'capture' | 'diary' | 'expenses' | 'partners' | 'reports' | 'projects';

interface NavbarProps {
  currentRoute: RouteId;
  onNavigate: (route: RouteId) => void;
  isOnline: boolean;
  offlineQueue: OfflineQueueItem[];
  onRetryQueueItem: (id: string) => void;
  profile: UserProfile | null;
  onSignOut: () => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  projects: Project[];
  activeProject: Project | null;
  onSelectProject: (projectId: string | null) => void;
  /** Project-wide figures for the desktop sidebar; null while unknown. */
  snapshot: ProjectSnapshot | null;
  /** Opens receipt capture on Chi Phí. Absent when this user cannot write. */
  onAddExpense?: () => void;
  /** Jumps directly to Tài Chính → Ngân sách from the sidebar budget widget. */
  onOpenBudget?: () => void;
  /** Returns false if the user cancels leaving an unsaved capture draft. */
  confirmLeave?: () => boolean;
}

// Five primary destinations, the same on phone and desk (decided 2026-11-20):
//
//   Ghi Nhận   capture -- voice note, site photos, invoice photo. The landing screen.
//   Nhật Ký    the site diary; the daily digest opens from here
//   Tài Chính  the money: ledger, budget (Ngân sách), cash flow, change history.
//              Route id stays 'expenses' so old #/expenses links keep working.
//   Đối Tác    vendors (from invoices and quotations) and people & crews
//   Báo Cáo    the project dashboard: to-do inbox, money snapshot, recent activity
//
// Công Trình is no longer a tab: projects are few, so they are managed from
// the project picker ("Quản lý công trình"), which stays on every screen.
const TABS: Array<{ id: RouteId; labelKey: string; icon: React.ElementType }> = [
  { id: 'capture', labelKey: 'Ghi Nhận', icon: Mic },
  { id: 'diary', labelKey: 'Nhật Ký', icon: BookOpen },
  { id: 'expenses', labelKey: 'Tài Chính', icon: Landmark },
  { id: 'partners', labelKey: 'Đối Tác', icon: Users },
  { id: 'reports', labelKey: 'Báo Cáo', icon: PieChart }
];

/** Online / offline-queue indicator, language, theme and sign-out. Shared by
 *  the phone header and the desk top bar so the two cannot drift. */
const HeaderControls: React.FC<
  Pick<
    NavbarProps,
    'isOnline' | 'offlineQueue' | 'onRetryQueueItem' | 'profile' | 'onSignOut' | 'theme' | 'onToggleTheme' | 'confirmLeave'
  >
> = ({ isOnline, offlineQueue, onRetryQueueItem, profile, onSignOut, theme, onToggleTheme, confirmLeave }) => {
  const [showQueue, setShowQueue] = useState(false);
  const { language, setLanguage } = useLanguage();
  const offlineCount = offlineQueue.length;

  const switchLanguage = (next: 'vi' | 'en') => {
    if (next === language) return;
    if (confirmLeave && !confirmLeave()) return;
    setLanguage(next);
  };

  return (
    <div className="flex items-center gap-1 sm:gap-1.5 shrink-0 relative">
      {offlineCount > 0 ? (
        // Clickable once there's something queued: a count alone can't
        // say whether it's waiting for signal or actually stuck.
        <button
          onClick={() => setShowQueue((v) => !v)}
          className="pill gap-1 h-auto px-2 py-1 bg-warning-soft text-warning border border-warning/40 font-semibold text-xs cursor-pointer"
          aria-expanded={showQueue}
          aria-label={t('Xem hàng chờ đồng bộ')}
          title={t('Xem hàng chờ đồng bộ')}
        >
          {isOnline ? <Wifi className="w-3.5 h-3.5 sm:w-4 sm:h-4" /> : <WifiOff className="w-3.5 h-3.5 sm:w-4 sm:h-4" />}
          <span className="hidden sm:inline">{isOnline ? 'Online' : 'Offline'}</span>
          <span className="bg-warning text-paper font-bold px-1.5 rounded-full text-[11px] leading-4">
            {offlineCount}
          </span>
        </button>
      ) : (
        <Badge
          tone={isOnline ? 'success' : 'warning'}
          className="gap-1 h-auto px-2 py-1 normal-case tracking-normal text-xs"
          title={isOnline ? t('Đã kết nối') : t('Mất kết nối — nhật ký lưu trên máy')}
        >
          {isOnline ? <Wifi className="w-3.5 h-3.5 sm:w-4 sm:h-4" /> : <WifiOff className="w-3.5 h-3.5 sm:w-4 sm:h-4" />}
          <span className="hidden sm:inline">{isOnline ? 'Online' : 'Offline'}</span>
        </Badge>
      )}

      {showQueue && (
        <OfflineQueuePanel
          items={offlineQueue}
          onRetry={(id) => {
            onRetryQueueItem(id);
          }}
          onClose={() => setShowQueue(false)}
        />
      )}

      <div
        className="inline-flex rounded-full border border-border-strong bg-paper/90 overflow-hidden text-[11px] sm:text-xs font-bold shrink-0"
        role="group"
        aria-label={t('Ngôn ngữ')}
      >
        <button
          type="button"
          onClick={() => switchLanguage('vi')}
          aria-pressed={language === 'vi'}
          title="Tiếng Việt"
          className={`px-2 py-1 sm:px-2.5 sm:py-1.5 transition cursor-pointer ${
            language === 'vi' ? 'bg-accent text-accent-ink' : 'text-ink-soft hover:text-ink'
          }`}
        >
          VI
        </button>
        <button
          type="button"
          onClick={() => switchLanguage('en')}
          aria-pressed={language === 'en'}
          title="English"
          className={`px-2 py-1 sm:px-2.5 sm:py-1.5 transition cursor-pointer ${
            language === 'en' ? 'bg-accent text-accent-ink' : 'text-ink-soft hover:text-ink'
          }`}
        >
          EN
        </button>
      </div>

      <button
        onClick={onToggleTheme}
        className="inline-flex items-center justify-center w-8 h-8 sm:w-9 sm:h-9 rounded-[10px] border border-border-subtle bg-paper/85 text-ink-soft hover:text-ink hover:bg-card-alt transition cursor-pointer shrink-0"
        title={theme === 'dark' ? t('Chuyển sang nền sáng (dùng ngoài trời)') : t('Chuyển sang nền tối')}
        aria-label={t('Đổi giao diện sáng/tối')}
      >
        {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
      </button>

      {profile && (
        <button
          onClick={onSignOut}
          className="inline-flex items-center justify-center h-8 sm:h-9 px-1.5 sm:px-2 gap-1 sm:gap-1.5 rounded-[10px] border border-border-subtle bg-paper/85 text-ink-soft hover:text-ink hover:bg-card-alt transition cursor-pointer shrink-0"
          title={`${profile.display_name || ''} — ${t('Đăng xuất')}`}
          aria-label={t('Đăng xuất')}
        >
          <span className="w-5 h-5 sm:w-6 sm:h-6 rounded-full bg-accent text-accent-ink text-[11px] sm:text-xs font-bold flex items-center justify-center shrink-0">
            {initials(profile)}
          </span>
          <LogOut className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
        </button>
      )}
    </div>
  );
};

/** Active site picker. Every log belongs to a site, so the choice is always on
 *  screen rather than buried in the capture form. */
const ProjectSelect: React.FC<
  Pick<NavbarProps, 'projects' | 'activeProject' | 'onSelectProject'> & { compact?: boolean }
> = ({ projects, activeProject, onSelectProject, compact }) => (
  <div className="relative">
    <MapPin
      className={`w-4 h-4 absolute ${compact ? 'left-2.5' : 'left-3'} top-1/2 -translate-y-1/2 pointer-events-none ${
        activeProject ? 'text-accent' : 'text-warning'
      }`}
    />
    <select
      value={activeProject?.id || ''}
      onChange={(e) => onSelectProject(e.target.value || null)}
      aria-label={t('Chọn công trình')}
      className={`field w-full appearance-none py-2 font-bold cursor-pointer ${
        compact ? 'pl-8 pr-7 text-xs' : 'pl-9 pr-9 text-sm'
      }`}
      title={activeProject ? `${activeProject.code ? activeProject.code + ' · ' : ''}${activeProject.name}` : undefined}
    >
      <option value="">
        {projects.length === 0 ? t('— Chưa có công trình nào —') : t('— Chọn công trình —')}
      </option>
      {projects.map((p) => (
        <option key={p.id} value={p.id}>
          {p.code ? `${p.code} · ` : ''}
          {p.name}
          {p.is_active ? '' : ` (${t('đã đóng')})`}
        </option>
      ))}
    </select>
    <ChevronDown className={`w-4 h-4 absolute ${compact ? 'right-2' : 'right-3'} top-1/2 -translate-y-1/2 text-ink-soft pointer-events-none`} />
  </div>
);

const Brand: React.FC = () => (
  <div className="text-base sm:text-lg font-bold tracking-tight text-ink flex items-center shrink-0">
    <span>buildops</span>
    <span className="text-accent text-xl sm:text-2xl leading-none">.</span>
  </div>
);

export const Navbar: React.FC<NavbarProps> = (props) => {
  const { currentRoute, onNavigate, profile, snapshot, onAddExpense, onOpenBudget, activeProject } = props;
  const { language } = useLanguage();

  const usedPct =
    snapshot && snapshot.budget > 0 ? Math.round((snapshot.spent / snapshot.budget) * 100) : null;

  return (
    <>
      {/* Phone header with the signature sky-blue / midnight gradient wash. */}
      <header className="lg:hidden sticky top-0 z-40 w-full header-wash border-b border-border">
        <div className="w-full px-3 sm:px-4 py-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <Brand />
            {profile && (
              <Badge tone="neutral" className="hidden sm:inline-flex gap-1 bg-paper/80" title={`${t('Vai trò')}: ${roleLabel(profile.role)}`}>
                {roleLabel(profile.role)}
              </Badge>
            )}
          </div>
          <HeaderControls {...props} />
        </div>
        <div className="w-full px-3 sm:px-4 pb-2.5 flex gap-2">
          <div className="flex-1 min-w-0">
            <ProjectSelect {...props} />
          </div>
          <button
            type="button"
            onClick={() => onNavigate('projects')}
            className={`icon-btn border border-border-subtle bg-paper/85 shrink-0 ${currentRoute === 'projects' ? 'bg-accent text-accent-ink border-accent' : ''}`}
            aria-label={t('Quản lý công trình')}
            title={t('Quản lý công trình')}
          >
            <Building2 className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Desk sidebar. A thumb wants navigation at the bottom; a mouse wants
          it down the side, where five destinations plus a few actions sit in
          one column without competing with the content for width. */}
      <aside
        className="hidden lg:flex flex-col sticky top-0 h-screen border-r border-border bg-surface px-3 pt-4 pb-3.5 overflow-y-auto"
        aria-label={t('Điều hướng chính')}
      >
        <div className="flex items-center gap-2 px-1.5 pb-3">
          <Brand />
          {profile && (
            <Badge tone="neutral" title={`${t('Vai trò')}: ${roleLabel(profile.role)}`}>
              {roleLabel(profile.role)}
            </Badge>
          )}
        </div>

        <div className="px-1 mb-4">
          <ProjectSelect {...props} compact />
          <button
            type="button"
            onClick={() => onNavigate('projects')}
            className={`mt-1.5 w-full flex items-center gap-2 px-2 py-1.5 rounded-[8px] text-xs font-semibold transition cursor-pointer ${
              currentRoute === 'projects' ? 'bg-accent-soft text-accent' : 'text-ink-faint hover:text-ink hover:bg-card-alt'
            }`}
          >
            <Building2 className="w-3.5 h-3.5" />
            {t('Quản lý công trình')}
          </button>
        </div>

        <p className="text-[11px] uppercase tracking-[0.1em] text-ink-faint font-semibold px-2 pb-1.5">
          {t('Điều hướng')}
        </p>
        <nav className="grid gap-0.5 mb-4">
          {TABS.map(({ id, labelKey, icon: Icon }) => {
            const isActive = currentRoute === id;
            const count =
              id === 'expenses' && snapshot
                ? snapshot.needsCheck > 0
                  ? { n: snapshot.needsCheck, alert: true }
                  : { n: snapshot.count, alert: false }
                : null;
            return (
              <button
                key={id}
                onClick={() => onNavigate(id)}
                aria-current={isActive ? 'page' : undefined}
                className={`flex items-center gap-2.5 w-full text-left px-2.5 py-2 rounded-[8px] text-sm transition cursor-pointer ${
                  isActive
                    ? 'bg-accent-soft text-accent font-semibold'
                    : 'text-ink-soft hover:text-ink hover:bg-card-alt'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                {t(labelKey)}
                {count && (
                  <span
                    className={`ml-auto text-[11px] font-bold px-1.5 rounded-full leading-5 ${
                      count.alert
                        ? 'bg-warning-soft text-warning'
                        : isActive
                          ? 'bg-accent text-accent-ink'
                          : 'bg-card-alt text-ink-faint'
                    }`}
                    title={count.alert ? t('khoản cần kiểm tra') : undefined}
                  >
                    {count.n}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <p className="text-[11px] uppercase tracking-[0.1em] text-ink-faint font-semibold px-2 pb-1.5">
          {t('Thao tác nhanh')}
        </p>
        <div className="grid gap-0.5">
          {onAddExpense && (
            <button
              onClick={onAddExpense}
              className="flex items-center gap-2.5 w-full text-left px-2.5 py-2 rounded-[8px] text-sm text-ink-soft hover:text-ink hover:bg-card-alt transition cursor-pointer"
            >
              <Receipt className="w-4 h-4 shrink-0" />
              {t('Chụp hóa đơn')}
            </button>
          )}
          <button
            onClick={() => onNavigate('capture')}
            className="flex items-center gap-2.5 w-full text-left px-2.5 py-2 rounded-[8px] text-sm text-ink-soft hover:text-ink hover:bg-card-alt transition cursor-pointer"
          >
            <Mic className="w-4 h-4 shrink-0" />
            {t('Ghi âm nhật ký')}
          </button>
        </div>

        {/* Project budget meter. Hidden rather than shown as 0 when the
            figures are not known. */}
        {activeProject && snapshot && (
          <div className="mt-auto bg-card-alt rounded-[10px] px-3 py-2.5">
            <p className="text-sm font-bold text-ink">{t('Ngân sách công trình')}</p>
            {snapshot.budget > 0 ? (
              <>
                <p className="text-xs text-ink-faint mt-0.5 mb-2">
                  {formatVndCompact(snapshot.spent, language)} / {formatVndCompact(snapshot.budget, language)}
                </p>
                <div className="h-1.5 rounded-full bg-border overflow-hidden mb-1.5">
                  <div
                    className={`h-full rounded-full ${usedPct !== null && usedPct > 100 ? 'bg-danger' : 'bg-positive'}`}
                    style={{ width: `${Math.min(usedPct ?? 0, 100)}%` }}
                  />
                </div>
                <p className={`text-xs ${usedPct !== null && usedPct > 100 ? 'text-danger font-semibold' : 'text-ink-faint'}`}>
                  {usedPct}% · {snapshot.budget - snapshot.spent >= 0 ? t('còn') : t('vượt')}{' '}
                  {formatVndCompact(Math.abs(snapshot.budget - snapshot.spent), language)}
                </p>
              </>
            ) : onOpenBudget ? (
              <button
                type="button"
                onClick={onOpenBudget}
                className="text-left text-xs text-accent font-semibold hover:underline mt-0.5 cursor-pointer"
              >
                {t('Chưa đặt ngân sách. Đặt hạn mức ở Tài Chính → Ngân sách.')}
              </button>
            ) : (
              <p className="text-xs text-ink-faint mt-0.5">
                {t('Chưa đặt ngân sách. Đặt hạn mức ở Tài Chính → Ngân sách.')}
              </p>
            )}
          </div>
        )}
      </aside>

      {/* Mobile navigation */}
      <nav
        className="lg:hidden fixed bottom-3 left-1/2 -translate-x-1/2 z-40 w-[calc(100%-16px)] max-w-md bg-card border border-border rounded-[20px] p-1 shadow-lg"
        aria-label={t('Điều hướng chính')}
      >
        <div className="grid grid-cols-5 gap-0.5">
          {TABS.map(({ id, labelKey, icon: Icon }) => {
            const isActive = currentRoute === id;
            return (
              <button
                key={id}
                onClick={() => onNavigate(id)}
                aria-current={isActive ? 'page' : undefined}
                className={`flex flex-col items-center justify-center gap-0.5 py-1.5 px-0.5 min-h-[50px] min-w-0 rounded-[14px] transition-all cursor-pointer ${
                  isActive
                    ? 'text-accent font-bold bg-accent-soft'
                    : 'text-ink-faint hover:text-ink hover:bg-card-alt'
                }`}
              >
                <Icon className="w-[18px] h-[18px] shrink-0" />
                <span className="text-[11px] leading-tight tracking-tight font-semibold truncate max-w-full">
                  {t(labelKey)}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
};

/**
 * Desk top bar: quick metrics, the controls, and the one primary action.
 * Lives in the content column (App renders it), not the sidebar, so it spans
 * only the content and stays put while the page scrolls.
 */
export const DesktopTopbar: React.FC<NavbarProps> = (props) => {
  const { snapshot, onAddExpense } = props;
  const { language } = useLanguage();

  return (
    <div className="hidden lg:flex sticky top-0 z-30 h-14 items-center gap-2.5 px-5 border-b border-border header-wash">
      <div className="flex-1" />
      {snapshot && (
        <div className="flex items-center gap-4 bg-paper/90 border border-border rounded-[12px] px-3.5 py-1.5 shrink-0">
          <div className="flex flex-col whitespace-nowrap">
            <span className="text-[10px] uppercase tracking-wider text-ink-faint font-bold">{t('Tổng chi')}</span>
            <span className="font-mono text-sm font-bold text-ink tabular-nums">
              {formatVndCompact(snapshot.spent, language)}
            </span>
          </div>
          <div className="w-px h-6 bg-border" />
          <div className="flex flex-col whitespace-nowrap">
            <span className="text-[10px] uppercase tracking-wider text-ink-faint font-bold">{t('Cần kiểm tra')}</span>
            <span
              className={`font-mono text-sm font-bold tabular-nums flex items-center gap-1 ${
                snapshot.needsCheck > 0 ? 'text-warning' : 'text-ink'
              }`}
            >
              {snapshot.needsCheck > 0 && <AlertTriangle className="w-3.5 h-3.5" />}
              {snapshot.needsCheck}
            </span>
          </div>
        </div>
      )}
      <HeaderControls {...props} />
      {onAddExpense && (
        <button
          onClick={onAddExpense}
          className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full bg-cta text-cta-ink text-sm font-semibold hover:bg-cta-hover active:bg-cta-active transition cursor-pointer shrink-0 shadow-sm"
        >
          <Plus className="w-4 h-4" />
          {t('Thêm chi phí')}
        </button>
      )}
    </div>
  );
};
