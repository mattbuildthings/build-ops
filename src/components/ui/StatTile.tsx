import React from 'react';
import clsx from 'clsx';

/**
 * Desk KPI tile: a clean uniform card shared by Tài Chính, Nhật Ký, Đối Tác,
 * and Báo Cáo so every summary screen reads as one calm system.
 *
 * `valueTone` defaults to the semantic tone for good/warn/crit and to plain
 * ink otherwise.
 */
export type StatTone = 'neutral' | 'good' | 'warn' | 'crit' | 'info';

const TEXT: Record<StatTone, string> = {
  neutral: 'text-ink',
  good: 'text-positive',
  warn: 'text-warning',
  crit: 'text-danger',
  info: 'text-info'
};

export interface StatTileProps {
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  tone?: StatTone;
  valueTone?: StatTone;
  /** Smaller figure, for secondary rows. */
  small?: boolean;
  className?: string;
}

export const StatTile: React.FC<StatTileProps> = ({
  label,
  value,
  sub,
  tone = 'neutral',
  valueTone,
  small,
  className
}) => {
  const vt = valueTone ?? (tone === 'neutral' || tone === 'info' ? 'neutral' : tone);
  return (
    <div
      className={clsx(
        'h-full bg-card border border-border rounded-[16px] px-3 py-2.5 sm:px-3.5 sm:py-3 min-w-0',
        className
      )}
    >
      <p className="text-[11px] uppercase tracking-[0.06em] text-ink-faint font-semibold mb-1.5 truncate">{label}</p>
      <p
        className={clsx(
          'font-mono font-bold tabular-nums leading-tight truncate',
          small ? 'text-sm sm:text-base' : 'text-base sm:text-lg',
          TEXT[vt]
        )}
      >
        {value}
      </p>
      {sub && <p className="text-xs text-ink-faint mt-1.5 truncate">{sub}</p>}
    </div>
  );
};
