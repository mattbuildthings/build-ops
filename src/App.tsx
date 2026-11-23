import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Navbar, DesktopTopbar, RouteId } from './components/Navbar';
import { useProjectSnapshot } from './lib/projectSnapshot';
import { AuthScreen } from './components/AuthScreen';
import { CaptureRoute } from './routes/CaptureRoute';
import { DiaryRoute } from './routes/DiaryRoute';
import { DigestRoute } from './routes/DigestRoute';
import { ExpensesRoute } from './routes/ExpensesRoute';
import { DashboardRoute } from './routes/DashboardRoute';
import { PartnersRoute } from './routes/PartnersRoute';
import type { FinanceTab } from './routes/ExpensesRoute';
import { ProjectsRoute } from './routes/ProjectsRoute';
import { DiaryEntry, Project, UserProfile } from './lib/types';
import { supabase } from './lib/supabase';
import { processOfflineQueue, retryOfflineQueueItem } from './lib/offlineStore';
import { OfflineQueueItem, getOfflineQueue, migrateLegacyLocalStorageQueue } from './lib/offlineDb';
import {
  fetchAllProfiles,
  fetchOrCreateProfile,
  fetchProjects,
  getStoredProjectId,
  storeProjectId
} from './lib/session';
import { User } from '@supabase/supabase-js';
import { t } from './lib/i18n';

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

  // Sub-view of Nhật Ký. Not a route of its own: the digest is a reading of
  // the diary, reached from its header, so it must not be bookmarkable past
  // the tab, and it resets when the tab changes -- otherwise leaving and
  // coming back lands on the digest instead of the diary it was opened from.
  const [showDigest, setShowDigest] = useState(false);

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
      setShowDigest(false);
    },
    [currentRoute, confirmLeaveCapture]
  );

  useEffect(() => {
    const handleHashChange = () => {
      const hash = window.location.hash.replace('#/', '').replace('#', '');
      if ((ROUTES as string[]).includes(hash)) {
        setCurrentRouteState(hash as RouteId);
        setShowDigest(false);
      }
    };
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  const [isOnline, setIsOnline] = useState<boolean>(navigator.onLine);
  const [offlineQueue, setOfflineQueue] = useState<OfflineQueueItem[]>([]);
  const [entries, setEntries] = useState<DiaryEntry[]>([]);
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
  const fetchEntries = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from('diary_entries')
        .select(
          `
          *,
          entry_flags (*),
          entry_meta (*),
          entry_photos (*)
        `
        )
        .order('created_at', { ascending: false })
        .limit(500);

      if (error) {
        console.warn('Supabase fetch entries error:', error);
        return;
      }

      if (data) {
        // entry_meta is 1:1 (entry_id is its primary key) but PostgREST may
        // still hand it back as a single-element array depending on how the
        // relationship is detected -- normalise both shapes.
        const normalised = (data as any[]).map((row) => ({
          ...row,
          entry_meta: Array.isArray(row.entry_meta) ? row.entry_meta[0] ?? null : row.entry_meta ?? null,
          entry_photos: (row.entry_photos || []).sort(
            (a: any, b: any) => (a.sort_order ?? 0) - (b.sort_order ?? 0)
          )
        })) as DiaryEntry[];

        setEntries(normalised);
      }
    } catch (err) {
      console.warn('Fetch entries exception:', err);
    }
  }, []);

  const loadProjects = useCallback(async () => {
    const list = await fetchProjects();
    setProjects(list);

    // Keep the stored selection only while it is still visible to this user.
    setActiveProjectId((current) => {
      if (current && list.some((p) => p.id === current)) return current;
      const firstActive = list.find((p) => p.is_active) || list[0];
      const next = firstActive?.id ?? null;
      storeProjectId(next);
      return next;
    });
  }, []);

  const loadWorkspace = useCallback(
    async (currentUser: User) => {
      const [me, all] = await Promise.all([
        fetchOrCreateProfile(currentUser.id, currentUser.email),
        fetchAllProfiles()
      ]);
      setProfile(me);
      setProfiles(all);
      await Promise.all([loadProjects(), fetchEntries()]);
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
  }, []);

  // --- Auth ----------------------------------------------------------------
  useEffect(() => {
    // One-time carry-over from the old localStorage+base64 queue before the
    // first read of it, so nothing captured on a previous version is lost.
    migrateLegacyLocalStorageQueue().then(refreshOfflineQueue);

    supabase.auth.getUser().then(({ data }) => {
      setUser(data.user ?? null);
      setAuthChecked(true);
    });

    const { data: authListener } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
      setAuthChecked(true);
    });

    return () => authListener.subscription.unsubscribe();
  }, [refreshOfflineQueue]);

  useEffect(() => {
    if (!user) {
      setProfile(null);
      setProfiles({});
      setProjects([]);
      setEntries([]);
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
    confirmLeave: currentRoute === 'capture' ? confirmLeaveCapture : undefined
  };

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
      <main className="flex-1 w-full pt-2 lg:pt-0">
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

        {currentRoute === 'diary' && !showDigest && (
          <DiaryRoute
            entries={entries}
            profiles={profiles}
            profile={profile}
            userId={user.id}
            projects={projects}
            activeProject={activeProject}
            onRefresh={fetchEntries}
            openEntryId={pendingEntryId}
            onOpenEntryHandled={() => setPendingEntryId(null)}
            onOpenDigest={() => setShowDigest(true)}
          />
        )}

        {currentRoute === 'diary' && showDigest && (
          <>
            <button
              onClick={() => setShowDigest(false)}
              className="mx-4 lg:mx-5 mt-3 text-sm text-ink-soft hover:text-ink transition"
            >
              ← {t('Nhật ký')}
            </button>
            <DigestRoute
              activeProject={activeProject}
              profiles={profiles}
              onRefresh={fetchEntries}
              onOpenEntry={openEntryInDiary}
            />
          </>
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

      </main>
      </div>
    </div>
  );
}

export default App;
