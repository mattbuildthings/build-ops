import React, { useState } from 'react';
import {
  Mic,
  BookOpen,
  Receipt,
  PieChart,
  Building2,
  Wifi,
  WifiOff,
  LogOut,
  Sun,
  Moon,
  ChevronDown,
  MapPin
} from 'lucide-react';
import { Project, roleLabel, UserProfile } from '../lib/types';
import { initials } from '../lib/session';
import { OfflineQueueItem } from '../lib/offlineDb';
import { Badge } from './ui/Badge';
import { OfflineQueuePanel } from './OfflineQueuePanel';
import { t, useLanguage } from '../lib/i18n';

export type RouteId = 'capture' | 'diary' | 'expenses' | 'reports' | 'projects';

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
}

// Five primary destinations, grouped by what someone came to do rather than
// by which predecessor app a screen came from. Stacking both apps' navs would
// have given ten, which is unusable one-handed on a site.
//
//   Ghi Nhận   capture -- one + for a voice memo OR an invoice photo
//   Nhật Ký    the site diary, digest and to-dos
//   Chi Phí    the money: ledger and cash flow
//   Báo Cáo    BVA budget, vendors, weekly report, export
//   Công Trình projects, team, settings
//
// Tổng Hợp (digest) folded into Nhật Ký: it is a reading of the diary, not a
// separate destination. Google Drive sync was retired in favour of in-app
// export, which lives under Báo Cáo.
const TABS: Array<{ id: RouteId; label: string; icon: React.ElementType }> = [
  { id: 'capture', label: t('Ghi Nhận'), icon: Mic },
  { id: 'diary', label: t('Nhật Ký'), icon: BookOpen },
  { id: 'expenses', label: t('Chi Phí'), icon: Receipt },
  { id: 'reports', label: t('Báo Cáo'), icon: PieChart },
  { id: 'projects', label: t('Công Trình'), icon: Building2 }
];

export const Navbar: React.FC<NavbarProps> = ({
  currentRoute,
  onNavigate,
  isOnline,
  offlineQueue,
  onRetryQueueItem,
  profile,
  onSignOut,
  theme,
  onToggleTheme,
  projects,
  activeProject,
  onSelectProject
}) => {
  const [showQueue, setShowQueue] = useState(false);
  const { language, setLanguage } = useLanguage();
  const offlineCount = offlineQueue.length;

  return (
    <>
      {/* Top Header Bar */}
      <header className="sticky top-0 z-40 w-full bg-paper/95 backdrop-blur-md border-b border-border">
        <div className="mx-auto w-full max-w-[1400px] px-4 py-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="text-lg font-bold tracking-tight text-ink flex items-center shrink-0">
              <span>buildops</span>
              <span className="text-cta text-2xl leading-none">.</span>
            </div>

            {profile && (
              <Badge tone="neutral" className="gap-1" title={`${t('Vai trò')}: ${roleLabel(profile.role)}`}>
                {roleLabel(profile.role)}
              </Badge>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0 relative">
            {offlineCount > 0 ? (
              // Clickable once there's something queued: a count alone can't
              // say whether it's waiting for signal or actually stuck.
              <button
                onClick={() => setShowQueue((v) => !v)}
                className="pill gap-1.5 h-auto px-2.5 py-1 bg-warning-soft text-warning border border-warning/40 font-semibold text-xs cursor-pointer"
                aria-expanded={showQueue}
                aria-label={t('Xem hàng chờ đồng bộ')}
                title={t('Xem hàng chờ đồng bộ')}
              >
                {isOnline ? <Wifi className="w-4 h-4" /> : <WifiOff className="w-4 h-4" />}
                <span className="hidden xs:inline">{isOnline ? 'Online' : 'Offline'}</span>
                <span className="bg-warning text-paper font-bold px-1.5 rounded-full text-xs leading-5">
                  {offlineCount}
                </span>
              </button>
            ) : (
              <Badge
                tone={isOnline ? 'primary' : 'warning'}
                className="gap-1.5 h-auto px-2.5 py-1 normal-case tracking-normal text-xs"
                title={isOnline ? t('Đã kết nối') : t('Mất kết nối — nhật ký lưu trên máy')}
              >
                {isOnline ? <Wifi className="w-4 h-4" /> : <WifiOff className="w-4 h-4" />}
                <span className="hidden xs:inline">{isOnline ? 'Online' : 'Offline'}</span>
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

            <button
              onClick={() => setLanguage(language === 'vi' ? 'en' : 'vi')}
              className="icon-btn icon-btn-sm border border-border px-2 text-xs font-bold uppercase tracking-wide"
              title={language === 'vi' ? 'Switch to English' : 'Chuyển sang tiếng Việt'}
              aria-label={language === 'vi' ? 'Switch to English' : 'Chuyển sang tiếng Việt'}
            >
              {language === 'vi' ? 'VI' : 'EN'}
            </button>

            <button
              onClick={onToggleTheme}
              className="icon-btn icon-btn-sm border border-border"
              title={theme === 'dark' ? t('Chuyển sang nền sáng (dùng ngoài trời)') : t('Chuyển sang nền tối')}
              aria-label={t('Đổi giao diện sáng/tối')}
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            {profile && (
              <button
                onClick={onSignOut}
                className="icon-btn icon-btn-sm border border-border gap-1.5 px-2"
                title={`${profile.display_name || ''} — ${t('Đăng xuất')}`}
                aria-label={t('Đăng xuất')}
              >
                <span className="w-6 h-6 rounded-full bg-accent text-accent-ink text-xs font-bold flex items-center justify-center shrink-0">
                  {initials(profile)}
                </span>
                <LogOut className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Active site. Every log belongs to a site, so the choice is always on
            screen rather than buried in the capture form. */}
        <div className="mx-auto w-full max-w-[1400px] px-4 pb-2.5 lg:max-w-xs lg:mx-0 lg:absolute lg:top-2.5 lg:left-[50%] lg:-translate-x-1/2 lg:pb-0">
          <div className="relative">
            <MapPin
              className={`w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none ${
                activeProject ? 'text-accent' : 'text-warning'
              }`}
            />
            <select
              value={activeProject?.id || ''}
              onChange={(e) => onSelectProject(e.target.value || null)}
              aria-label={t('Chọn công trình')}
              className="field w-full appearance-none pl-9 pr-9 py-2 text-sm font-bold cursor-pointer"
            >
              <option value="">
                {projects.length === 0 ? t('— Chưa có công trình nào —') : t('— Chọn công trình —')}
              </option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code ? `${p.code} · ` : ''}
                  {p.name}
                  {p.is_active ? '' : ' (đã đóng)'}
                </option>
              ))}
            </select>
            <ChevronDown className="w-4 h-4 absolute right-3 top-1/2 -translate-y-1/2 text-ink-soft pointer-events-none" />
          </div>
        </div>
      </header>

      {/* Desktop navigation: a row of tabs in the header.
          The floating pill below is right for a thumb and wrong for a mouse --
          at desk width it wastes the bottom of the screen and puts navigation
          as far from the content as it can get. Same five routes, same state,
          different affordance. */}
      <nav
        className="hidden lg:block sticky top-[57px] z-30 w-full bg-paper/95 backdrop-blur-md border-b border-border"
        aria-label={t('Điều hướng chính')}
      >
        <div className="mx-auto w-full max-w-[1400px] px-4 flex gap-1">
          {TABS.map(({ id, label, icon: Icon }) => {
            const isActive = currentRoute === id;
            return (
              <button
                key={id}
                onClick={() => onNavigate(id)}
                aria-current={isActive ? 'page' : undefined}
                className={`flex items-center gap-2 px-3 py-2.5 text-sm font-semibold border-b-2 transition cursor-pointer ${
                  isActive
                    ? 'text-accent border-cta'
                    : 'text-ink-soft border-transparent hover:text-ink'
                }`}
              >
                <Icon className="w-4 h-4" />
                {label}
              </button>
            );
          })}
        </div>
      </nav>

      {/* Mobile navigation */}
      <nav
        className="lg:hidden fixed bottom-3 left-1/2 -translate-x-1/2 z-40 w-[94%] max-w-md bg-card border border-border rounded-[20px] p-1.5 shadow-lg"
        aria-label={t('Điều hướng chính')}
      >
        <div className="grid grid-cols-5 gap-1">
          {TABS.map(({ id, label, icon: Icon }) => {
            const isActive = currentRoute === id;
            return (
              <button
                key={id}
                onClick={() => onNavigate(id)}
                aria-current={isActive ? 'page' : undefined}
                className={`flex flex-col items-center justify-center gap-1 py-2 min-h-[52px] rounded-[14px] transition-all cursor-pointer ${
                  isActive
                    ? 'text-accent-ink font-bold bg-accent'
                    : 'text-ink-soft hover:text-ink hover:bg-card-alt'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span className="text-xs tracking-tight font-semibold">{label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
};
