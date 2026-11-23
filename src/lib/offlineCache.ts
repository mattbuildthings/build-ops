import type { DiaryEntry } from './types';
import type {
  CapitalTransaction,
  CategoryBudgets,
  Expense,
  ProjectFinance,
  VendorQuotation
} from './expenses';

/**
 * Lightweight read-only offline snapshot cache.
 *
 * When a foreman opens Diary or Finance in a basement or dead-zone without
 * signal, Supabase requests fail or return empty. Caching the most recent
 * successful payload per project lets the app show the last-known data with a
 * clear "Offline snapshot" timestamp instead of a blank screen.
 *
 * All reads/writes are wrapped in try/catch so quota limits or private-mode
 * storage restrictions never break normal online usage.
 */

const DIARY_PREFIX = 'siteop_cache_diary_v1_';
const FINANCE_PREFIX = 'siteop_cache_finance_v1_';
const MAX_CACHED_ENTRIES = 60;

export interface CachedDiarySnapshot {
  entries: DiaryEntry[];
  savedAt: string;
}

export interface CachedFinanceSnapshot {
  expenses: Expense[];
  capital: CapitalTransaction[];
  finance: ProjectFinance | null;
  budgets: CategoryBudgets;
  quotes: VendorQuotation[];
  savedAt: string;
}

export function saveDiaryCache(scopeKey: string, entries: DiaryEntry[]): void {
  try {
    const payload: CachedDiarySnapshot = {
      entries: entries.slice(0, MAX_CACHED_ENTRIES),
      savedAt: new Date().toISOString()
    };
    localStorage.setItem(`${DIARY_PREFIX}${scopeKey}`, JSON.stringify(payload));
  } catch {
    /* ignore storage quota / private mode errors */
  }
}

export function readDiaryCache(scopeKey: string): CachedDiarySnapshot | null {
  try {
    const raw = localStorage.getItem(`${DIARY_PREFIX}${scopeKey}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedDiarySnapshot;
    if (!Array.isArray(parsed?.entries)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveFinanceCache(
  projectId: string,
  data: Omit<CachedFinanceSnapshot, 'savedAt'>
): void {
  try {
    const payload: CachedFinanceSnapshot = {
      ...data,
      savedAt: new Date().toISOString()
    };
    localStorage.setItem(`${FINANCE_PREFIX}${projectId}`, JSON.stringify(payload));
  } catch {
    /* ignore storage quota / private mode errors */
  }
}

export function readFinanceCache(projectId: string): CachedFinanceSnapshot | null {
  try {
    const raw = localStorage.getItem(`${FINANCE_PREFIX}${projectId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedFinanceSnapshot;
    if (!Array.isArray(parsed?.expenses)) return null;
    return parsed;
  } catch {
    return null;
  }
}
