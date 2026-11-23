import React, { useState, useEffect, useCallback, useRef, lazy, Suspense } from 'react';
import { Navbar, DesktopTopbar, RouteId } from './components/Navbar';
import { useProjectSnapshot } from './lib/projectSnapshot';
import { AuthScreen } from './components/AuthScreen';
import { CaptureRoute } from './routes/CaptureRoute';
import type { FinanceTab } from './routes/ExpensesRoute';
import { DiaryEntry, Project, UserProfile } from './lib/types';
import { supabase } from './lib/supabase';
import { processOfflineQueue, retryOfflineQueueItem } from './lib/offlineStore';
import { OfflineQueueItem, getOfflineQueue, migrateLegacyLocalStorageQueue } from './lib/offlineDb';
import { readDiaryCache, saveDiaryCache } from './lib/offlineCache';
import {
  fetchAllProfiles,
  fetchOrCreateProfile,
  fetchProjects,
  getStoredProjectId,
  storeProjectId
} from './lib/session';
import { User } from '@supabase/supabase-js';
import { t } from './lib/i18n';
import { captureInviteTokenFromUrl, claimInvite, clearPendingInviteToken, getPendingInviteToken } from './lib/invites';

const DiaryRoute = lazy(() => import('./routes/DiaryRoute').then((m) => ({ default: m.DiaryRoute })));
const ExpensesRoute = lazy(() => import('./routes/ExpensesRoute').then((m) => ({ default: m.ExpensesRoute })));
const DashboardRoute = lazy(() => import('./routes/DashboardRoute').then((m) => ({ default: m.DashboardRoute })));
const PartnersRoute = lazy(() => import('./routes/PartnersRoute').then((m) => ({ default: m.PartnersRoute })));
const ProjectsRoute = lazy(() => import('./routes/ProjectsRoute').then((m) => ({ default: m.ProjectsRoute })));
const ProfileSettingsModal = lazy(() =>
  import('./components/ProfileSettingsModal').then((m) => ({ default: m.ProfileSettingsModal }))
);

const DIARY_PAGE_SIZE = 60;

const ROUTES: RouteId[] = ['capture', 'diary', 'expenses', 'partners', 'reports', 'projects'];
// Keeps the siteop_ prefix on purpose: renaming the key would silently
// reset the theme for everyone who already has one stored.
const THEME_KEY = 'siteop_theme_v1';

/**
 * Light is the default. This is used outdoors far more often than at a desk,
 * and the dark palette this app shipped with was unreadable in sunlight.
 */
function readStoredTheme(): 'light' | 'dark' {
  try {
    const stored = localStorage.getItem(THEME_KEY);
    if (stored === 'dark' || stored === 'light') return stored;
  } catch {
    /* blocked storage — fall through to the default */
  }
  return 'light';
}

export function App() {
  const [currentRoute, setCurrentRouteState] = useState<RouteId>(() => {
    const hash = window.location.hash.replace('#/', '').replace('#', '');
    return (ROUTES as string[]).includes(hash) ? (hash as RouteId) : 'capture';
  });

  // Tracks whether CaptureRoute currently holds unsaved audio, photos, or notes.
  const captureDirtyRef = useRef(false);
  const confirmLeaveCapture = useCallback(() => {
    if (!captureDirtyRef.current) return true;
    const ok = window.confirm(
      t('Bạn có ghi âm, ảnh hoặc ghi chú chưa lưu. Rời khỏi màn hình này sẽ mất dữ liệu đang nhập?')
    );
    if (ok) captureDirtyRef.current = false;
    return ok;
  }, []);

  // Cross-screen hand-offs from the Báo Cáo dashboard: which Tài Chính view
  // to show, and an invoice to open there. One-shot; the target clears it.
  const [financeTab, setFinanceTab] = useState<FinanceTab>('ledger');
  const [pendingExpenseId, setPendingExpenseId] = useState<string | null>(null);

  const setCurrentRoute = useCallback(
    (route: RouteId) => {
      if (route !== currentRoute && currentRoute === 'capture' && !confirmLeaveCapture()) {
        return;
      }
      window.location.hash = `#/${route}`;
      setCurrentRouteState(route);
    },
    [currentRoute, confirmLeaveCapture]
  );

  useEffect(() => {
    const handleHashChange = () => {
      const hash = window.location.hash.replace('#/', '').replace('#', '');
      if ((ROUTES as string[]).includes(hash)) {
        setCurrentRouteState(hash as RouteId);
      }
    };
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  const [isOnline, setIsOnline] = useState<boolean>(navigator.onLine);
  const [offlineQueue, setOfflineQueue] = useState<OfflineQueueItem[]>([]);
  const [entries, setEntries] = useState<DiaryEntry[]>([]);
  const [hasMoreEntries, setHasMoreEntries] = useState(false);
  const [loadingMoreEntries, setLoadingMoreEntries] = useState(false);
  const [diaryCachedAt, setDiaryCachedAt] = useState<string | null>(null);
  const [diaryScopeAll, setDiaryScopeAll] = useState(false);
  const [projects, setProjects] = useState<Project[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(() => getStoredProjectId());
  const [profiles, setProfiles] = useState<Record<string, UserProfile>>({});
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [theme, setTheme] = useState<'light' | 'dark'>(readStoredTheme);
  // Set by the to-do list's "view source entry" action; DiaryRoute opens the
  // matching entry's detail sheet once it mounts with this id, then clears it.
  const [pendingEntryId, setPendingEntryId] = useState<string | null>(null);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [passwordRecoveryMode, setPasswordRecoveryMode] = useState(false);

  // --- Theme ---------------------------------------------------------------
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', theme === 'dark' ? '#0d1c36' : '#e6f2ff');
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      /* blocked storage — theme just won't persist */
    }
  }, [theme]);

  // --- Data ----------------------------------------------------------------
  const fetchEntries = useCallback(
    async (opts?: { projectId?: string | null; append?: boolean; offset?: number; allProjects?: boolean }) => {
      const useAll = opts?.allProjects ?? diaryScopeAll;
      const scopeId = useAll ? null : (opts?.projectId !== undefined ? opts.projectId : activeProjectId);
      const offset = opts?.offset ?? 0;
      const append = Boolean(opts?.append);
      const cacheKey = scopeId || 'all';

      if (!navigator.onLine && !append) {
        const cached = readDiaryCache(cacheKey);
        if (cached) {
          setEntries(cached.entries);
          setDiaryCachedAt(cached.savedAt);
          setHasMoreEntries(false);
        }
        return;
      }

      if (append) setLoadingMoreEntries(true);
      try {
        const selectClause = scopeId
          ? `*, entry_flags (*), entry_meta!inner (*), entry_photos (*)`
          : `*, entry_flags (*), entry_meta (*), entry_photos (*)`;

        let query = supabase
          .from('diary_entries')
          .select(selectClause)
          .order('created_at', { ascending: false })
          .range(offset, offset + DIARY_PAGE_SIZE - 1);

        if (scopeId) {
          query = query.eq('entry_meta.project_id', scopeId);
        }

        const { data, error } = await query;

        if (error) {
          console.warn('Supabase fetch entries error:', error);
          if (!append) {
            const cached = readDiaryCache(cacheKey);
            if (cached) {
              setEntries(cached.entries);
              setDiaryCachedAt(cached.savedAt);
              setHasMoreEntries(false);
            }
          }
          return;
        }

        if (data) {
          const normalised = (data as any[]).map((row) => ({
            ...row,
            entry_meta: Array.isArray(row.entry_meta) ? row.entry_meta[0] ?? null : row.entry_meta ?? null,
            entry_photos: (row.entry_photos || []).sort(
              (a: any, b: any) => (a.sort_order ?? 0) - (b.sort_order ?? 0)
            )
          })) as DiaryEntry[];

          setDiaryCachedAt(null);
          setHasMoreEntries(normalised.length === DIARY_PAGE_SIZE);

          if (append) {
            setEntries((prev) => {
              const seen = new Set(prev.map((e) => e.id));
              const merged = [...prev, ...normalised.filter((e) => !seen.has(e.id))];
              return merged;
            });
          } else {
            setEntries(normalised);
            saveDiaryCache(cacheKey, normalised);
          }
        }
      } catch (err) {
        console.warn('Fetch entries exception:', err);
        if (!append) {
          const cached = readDiaryCache(cacheKey);
          if (cached) {
            setEntries(cached.entries);
            setDiaryCachedAt(cached.savedAt);
            setHasMoreEntries(false);
          }
        }
      } finally {
        if (append) setLoadingMoreEntries(false);
      }
    },
    [activeProjectId, diaryScopeAll]
  );

  const handleLoadMoreEntries = useCallback(() => {
    if (loadingMoreEntries || !hasMoreEntries) return;
    void fetchEntries({ append: true, offset: entries.length });
  }, [loadingMoreEntries, hasMoreEntries, fetchEntries, entries.length]);

  const handleRequestAllProjects = useCallback(() => {
    if (!diaryScopeAll) {
      setDiaryScopeAll(true);
      void fetchEntries({ allProjects: true, offset: 0 });
    }
  }, [diaryScopeAll, fetchEntries]);

  const loadProjects = useCallback(async () => {
    const list = await fetchProjects();
    setProjects(list);

    // Keep the stored selection only while it is still visible to this user.
    let resolvedId: string | null = null;
    setActiveProjectId((current) => {
      if (current && list.some((p) => p.id === current)) {
        resolvedId = current;
        return current;
      }
      const firstActive = list.find((p) => p.is_active) || list[0];
      const next = firstActive?.id ?? null;
      storeProjectId(next);
      resolvedId = next;
      return next;
    });
    return resolvedId;
  }, []);

  const loadWorkspace = useCallback(
    async (currentUser: User) => {
      const pendingToken = captureInviteTokenFromUrl() || getPendingInviteToken();
      if (pendingToken) {
        try {
          await claimInvite(pendingToken);
        } catch (err) {
          console.warn('Invite claim skipped/failed:', err);
        } finally {
          clearPendingInviteToken();
        }
      }
      const [me, all] = await Promise.all([
        fetchOrCreateProfile(currentUser.id, currentUser.email),
        fetchAllProfiles()
      ]);
      setProfile(me);
      setProfiles(all);
      const projId = await loadProjects();
      await fetchEntries({ projectId: projId });
    },
    [loadProjects, fetchEntries]
  );

  const refreshOfflineQueue = useCallback(async () => {
    setOfflineQueue(await getOfflineQueue());
  }, []);

  const handleRetryQueueItem = useCallback(
    async (id: string) => {
      const result = await retryOfflineQueueItem(id);
      await refreshOfflineQueue();
      if (result.success) fetchEntries();
    },
    [refreshOfflineQueue, fetchEntries]
  );

  const openEntryInDiary = useCallback((entryId: string) => {
    setPendingEntryId(entryId);
    setCurrentRoute('diary');
  }, [setCurrentRoute]);

  // --- Auth ----------------------------------------------------------------
  useEffect(() => {
    captureInviteTokenFromUrl();
    // One-time carry-over from the old localStorage+base64 queue before the
    // first read of it, so nothing captured on a previous version is lost.
    migrateLegacyLocalStorageQueue().then(refreshOfflineQueue);

    supabase.auth.getUser().then(({ data }) => {
      setUser(data.user ?? null);
      setAuthChecked(true);
    });

    const { data: authListener } = supabase.auth.onAuthStateChange((event, session) => {
      setUser(session?.user ?? null);
      setAuthChecked(true);
      if (event === 'PASSWORD_RECOVERY') {
        setPasswordRecoveryMode(true);
        setShowProfileModal(true);
      }
    });

    return () => authListener.subscription.unsubscribe();
  }, [refreshOfflineQueue]);

  useEffect(() => {
    if (!user) {
      setProfile(null);
      setProfiles({});
      setProjects([]);
      setEntries([]);
      setHasMoreEntries(false);
      setDiaryCachedAt(null);
      return;
    }
    loadWorkspace(user);
  }, [user, loadWorkspace]);

  // --- Connectivity --------------------------------------------------------
  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      processOfflineQueue().then(() => {
        refreshOfflineQueue();
        fetchEntries();
      });
    };
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    refreshOfflineQueue();

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [fetchEntries, refreshOfflineQueue]);

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    setUser(null);
  };

  const handleSelectProject = (projectId: string | null) => {
    if (projectId !== activeProjectId && currentRoute === 'capture' && !confirmLeaveCapture()) {
      return;
    }
    setActiveProjectId(projectId);
    storeProjectId(projectId);
    if (projectId !== activeProjectId) {
      setDiaryScopeAll(false);
      void fetchEntries({ projectId, allProjects: false, offset: 0 });
    }
  };

  const activeProject = projects.find((p) => p.id === activeProjectId) ?? null;

  // Refetched on every route change, so coming back from Chi Phí after adding
  // an invoice updates the sidebar and top bar figures.
  const snapshot = useProjectSnapshot(user ? activeProjectId : null, currentRoute);

  // "Thêm chi phí" from the sidebar or top bar: go to Chi Phí and ask it to
  // open receipt capture. A one-shot flag that Chi Phí clears once it has
  // acted on it. It used to be a counter that was never reset, so every
  // later visit to Chi Phí (which remounts the route) saw a non-zero value
  // and reopened the popup.
  const [captureRequested, setCaptureRequested] = useState(false);
  const canWriteExpenses = profile?.role === 'admin' || profile?.role === 'user';
  const handleAddExpense =
    canWriteExpenses && activeProject
      ? () => {
          setCurrentRoute('expenses');
          setCaptureRequested(true);
        }
      : undefined;

  const handleOpenExpense = useCallback(
    (expenseId: string) => {
      setFinanceTab('ledger');
      setPendingExpenseId(expenseId);
      setCurrentRoute('expenses');
    },
    [setCurrentRoute]
  );

  const handleOpenBudget = useCallback(() => {
    setFinanceTab('budget');
    setCurrentRoute('expenses');
  }, [setCurrentRoute]);

  const handleCaptureDirtyChange = useCallback((dirty: boolean) => {
    captureDirtyRef.current = dirty;
  }, []);

  // --- Render --------------------------------------------------------------
  if (!authChecked) {
    return (
      <div className="min-h-screen bg-paper text-ink flex items-center justify-center">
        <span className="inline-block w-8 h-8 border-2 border-accent border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  // Every record needs an author, and RLS scopes rows by role and project
  // membership -- there is nothing meaningful to show a signed-out visitor.
  if (!user) {
    return <AuthScreen onSuccess={() => setAuthChecked(true)} />;
  }

  // No approval gate. A new signup is a read-only guest on the demo project
  // (20260918 migration) and goes straight into the app, so there is nothing to
  // hold them behind -- an admin promoting them to `user` is an upgrade, not an
  // unlock.

  const navProps = {
    currentRoute,
    onNavigate: setCurrentRoute,
    isOnline,
    offlineQueue,
    onRetryQueueItem: handleRetryQueueItem,
    profile,
    onSignOut: handleSignOut,
    theme,
    onToggleTheme: () => setTheme((t) => (t === 'dark' ? 'light' : 'dark')),
    projects,
    activeProject,
    onSelectProject: handleSelectProject,
    snapshot,
    onAddExpense: handleAddExpense,
    onOpenBudget: handleOpenBudget,
    onOpenProfile: () => {
      setPasswordRecoveryMode(false);
      setShowProfileModal(true);
    },
    confirmLeave: currentRoute === 'capture' ? confirmLeaveCapture : undefined
  };

  const routeFallback = (
    <div className="py-16 flex items-center justify-center">
      <span className="inline-block w-7 h-7 border-2 border-accent border-t-transparent rounded-full animate-spin" />
    </div>
  );

  // Phone: a column -- header, content, floating tab bar (unchanged).
  // Desk: a sidebar beside a column of top bar + content.
  return (
    <div className="min-h-screen bg-paper text-ink flex flex-col lg:grid lg:grid-cols-[248px_minmax(0,1fr)]">
      <Navbar {...navProps} />

      <div className="flex flex-col min-w-0 flex-1">
      <DesktopTopbar {...navProps} />

      {/* No width cap here. It used to be max-w-lg, which pinned every screen
          to a 512px column on a 27" monitor -- the expense and report screens
          are desk work and want the room. Each route sets its own container,
          so Ghi Nhận can stay phone-shaped while Chi Phí goes wide. */}
      <main className="flex-1 w-full">
        {currentRoute === 'capture' && (
          <CaptureRoute
            isOnline={isOnline}
            activeProject={activeProject}
            profile={profile}
            onEntrySaved={() => {
              refreshOfflineQueue();
              fetchEntries();
            }}
            onGoToProjects={() => setCurrentRoute('projects')}
            onDirtyChange={handleCaptureDirtyChange}
          />
        )}

        <Suspense fallback={routeFallback}>
          {currentRoute === 'diary' && (
            <DiaryRoute
              entries={entries}
              profiles={profiles}
              profile={profile}
              userId={user.id}
              projects={projects}
              activeProject={activeProject}
              onRefresh={() => fetchEntries()}
              openEntryId={pendingEntryId}
              onOpenEntryHandled={() => setPendingEntryId(null)}
              hasMore={hasMoreEntries}
              loadingMore={loadingMoreEntries}
              onLoadMore={handleLoadMoreEntries}
              offlineCachedAt={diaryCachedAt}
              onRequestAllProjects={handleRequestAllProjects}
            />
          )}

          {currentRoute === 'expenses' && (
            <ExpensesRoute
              activeProject={activeProject}
              profile={profile}
              profiles={profiles}
              onGoToProjects={() => setCurrentRoute('projects')}
              captureRequested={captureRequested}
              onCaptureRequestHandled={() => setCaptureRequested(false)}
              tab={financeTab}
              onTabChange={setFinanceTab}
              openExpenseId={pendingExpenseId}
              onOpenExpenseHandled={() => setPendingExpenseId(null)}
            />
          )}

          {currentRoute === 'partners' && (
            <PartnersRoute
              activeProject={activeProject}
              profile={profile}
              onGoToProjects={() => setCurrentRoute('projects')}
              onOpenExpense={handleOpenExpense}
            />
          )}

          {currentRoute === 'reports' && (
            <DashboardRoute
              activeProject={activeProject}
              projects={projects}
              onSelectProject={handleSelectProject}
              profile={profile}
              profiles={profiles}
              entries={entries}
              onGoToProjects={() => setCurrentRoute('projects')}
              onNavigate={setCurrentRoute}
              onOpenEntry={openEntryInDiary}
              onOpenExpense={handleOpenExpense}
              onOpenFinance={(tab) => {
                setFinanceTab(tab);
                setCurrentRoute('expenses');
              }}
            />
          )}

          {currentRoute === 'projects' && (
            <ProjectsRoute
              projects={projects}
              profile={profile}
              profiles={profiles}
              activeProject={activeProject}
              onSelectProject={handleSelectProject}
              onProjectsChanged={() => {
                loadProjects();
                if (user) fetchAllProfiles().then(setProfiles);
              }}
            />
          )}

          {showProfileModal && profile && (
            <ProfileSettingsModal
              profile={profile}
              userEmail={user.email}
              recoveryMode={passwordRecoveryMode}
              onClose={() => {
                setShowProfileModal(false);
                setPasswordRecoveryMode(false);
              }}
              onProfileUpdated={() => {
                if (user) {
                  void fetchOrCreateProfile(user.id, user.email).then(setProfile);
                  void fetchAllProfiles().then(setProfiles);
                }
              }}
            />
          )}
        </Suspense>

      </main>
      </div>
    </div>
  );
}

export default App;
