import { useEffect, useState } from 'react';
import { fetchCategoryBudgets, fetchExpenses } from './expenses';

/**
 * The few project-wide figures the desktop chrome shows on every screen: the
 * sidebar's budget meter, the top bar's quick metrics and the nav counts.
 *
 * Refetched when the project changes and whenever `refreshKey` does -- App
 * passes the current route, so moving between screens (e.g. back from Chi Phí
 * after adding an invoice) picks up the change without the ledger having to
 * report every mutation upward. A failed fetch leaves the figures at null and
 * the chrome hides them; it never shows a zero it did not measure.
 */
export interface ProjectSnapshot {
  spent: number;
  budget: number;
  count: number;
  needsCheck: number;
}

export function useProjectSnapshot(projectId: string | null, refreshKey: unknown): ProjectSnapshot | null {
  const [snapshot, setSnapshot] = useState<ProjectSnapshot | null>(null);

  useEffect(() => {
    if (!projectId) {
      setSnapshot(null);
      return;
    }
    let cancelled = false;
    Promise.all([fetchExpenses(projectId), fetchCategoryBudgets(projectId)])
      .then(([expenses, budgets]) => {
        if (cancelled) return;
        const live = expenses.filter((e) => !e.deletedAt);
        setSnapshot({
          spent: live.reduce((sum, e) => sum + e.amount, 0),
          budget: Object.values(budgets).reduce((sum, v) => sum + (v || 0), 0),
          count: live.length,
          needsCheck: live.filter((e) => e.status === 'cần_kiểm_tra').length
        });
      })
      .catch(() => {
        if (!cancelled) setSnapshot(null);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, refreshKey]);

  return snapshot;
}
