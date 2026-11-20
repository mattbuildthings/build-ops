import React from 'react';
import clsx from 'clsx';

/**
 * Desk KPI tile: a card whose coloured left edge carries the tone. Shared by
 * Chi Phí, Nhật Ký and Báo Cáo so the desk screens read as one system.
 *
 * `valueTone` defaults to the edge tone for good/warn/crit (a red edge with a
 * black number reads as a mistake) and to plain ink otherwise.
 */
export type StatTone = 'neutral' | 'good' | 'warn' | 'crit' | 'info';

const EDGE: Record<StatTone, string> = {
  neutral: 'border-l-accent',
  good: 'border-l-positive',
  warn: 'border-l-warning',
  crit: 'border-l-danger',
  info: 'border-l-info'
};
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
        'h-full bg-card border border-border-subtle border-l-[3px] rounded-[10px] px-3.5 py-3 shadow-sm min-w-0',
        EDGE[tone],
        className
      )}
    >
      <p className="text-[11px] uppercase tracking-[0.06em] text-ink-faint font-semibold mb-2 truncate">{label}</p>
      <p
        className={clsx(
          'font-mono font-bold tabular-nums leading-tight truncate',
          small ? 'text-base' : 'text-lg',
          TEXT[vt]
        )}
      >
        {value}
      </p>
      {sub && <p className="text-xs text-ink-faint mt-1.5 truncate">{sub}</p>}
    </div>
  );
};
