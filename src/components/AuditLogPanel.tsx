import React, { useEffect, useState } from 'react';
import { History } from 'lucide-react';
import { fetchAuditLog, type AuditEntry } from '../lib/expenses';
import type { UserProfile } from '../lib/types';
import { displayName } from '../lib/session';
import { Badge } from './ui/Badge';
import { Card } from './ui/Card';
import { dateLocale, t } from '../lib/i18n';

/**
 * Lịch sử — who changed what, and when.
 *
 * `fetchAuditLog()` has existed since the expense tables landed and nothing
 * called it. In a bookkeeping tool the log is half the point: a figure that
 * changed without explanation is worse than one that was never right, and
 * every delete here is soft, so "where did that row go" has an answer.
 *
 * Read-only by design. The log is evidence; a screen that could edit it
 * would not be.
 */

interface AuditLogPanelProps {
  projectId: string;
  profiles: Record<string, UserProfile>;
  /** Bumped by the parent after a write, so the log reflects it. */
  refreshKey?: number;
}

const actionLabel = (action: AuditEntry['action']): string =>
  ({
    CREATE: t('Tạo mới'),
    UPDATE: t('Sửa'),
    DELETE: t('Xóa'),
    RESTORE: t('Khôi phục')
  })[action];

const ACTION_TONE: Record<AuditEntry['action'], 'success' | 'info' | 'danger' | 'warning'> = {
  CREATE: 'success',
  UPDATE: 'info',
  DELETE: 'danger',
  RESTORE: 'warning'
};

export const AuditLogPanel: React.FC<AuditLogPanelProps> = ({ projectId, profiles, refreshKey }) => {
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void fetchAuditLog(projectId).then((rows) => {
      if (cancelled) return;
      setEntries(rows);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [projectId, refreshKey]);

  if (loading) return <p className="text-sm text-ink-faint py-8 text-center">{t('Đang tải…')}</p>;

  if (entries.length === 0) {
    return (
      <div className="py-10 text-center">
        <History className="w-8 h-8 mx-auto text-ink-faint" />
        <p className="text-sm text-ink-soft mt-2">{t('Chưa có thay đổi nào được ghi lại.')}</p>
      </div>
    );
  }

  return (
    <ul className="grid gap-2 mt-3">
      {entries.map((e) => {
        const who = e.actor ? profiles[e.actor] : null;
        return (
          <li key={e.id}>
            <Card padding="p-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <Badge
                      tone={ACTION_TONE[e.action]}
                      className="!h-auto !px-2 !py-0.5 !normal-case !tracking-normal"
                    >
                      {actionLabel(e.action)}
                    </Badge>
                    <span className="text-sm text-ink min-w-0">{e.description}</span>
                  </div>
                  <p className="font-mono text-xs text-ink-faint mt-1">
                    {new Date(e.createdAt).toLocaleString(dateLocale())}
                    {who ? ` · ${displayName(who)}` : ''}
                  </p>
                </div>
              </div>
            </Card>
          </li>
        );
      })}
    </ul>
  );
};
