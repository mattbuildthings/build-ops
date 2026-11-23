import React, { useEffect } from 'react';
import clsx from 'clsx';
import { t } from '../../lib/i18n';

/** Ported from .claude/skills/site-ops-design/components/overlay/Dialog.jsx. */
export interface DialogProps {
  title: string;
  children: React.ReactNode;
  onClose: () => void;
  footer?: React.ReactNode;
  /**
   * The source skill only had one width. `md` and `lg` were added for the
   * expense forms: a receipt review shows the photo beside a dozen fields,
   * and at `sm` on anything wider than a phone it became a narrow column of
   * inputs with the receipt unreadable next to it.
   */
  size?: 'sm' | 'md' | 'lg';
}

const SIZE: Record<NonNullable<DialogProps['size']>, string> = {
  sm: 'max-w-sm',
  md: 'max-w-md',
  lg: 'max-w-lg'
};

export const Dialog: React.FC<DialogProps> = ({
  title,
  children,
  onClose,
  footer,
  size = 'sm'
}) => {
  // Escape closes. The source had no keyboard affordance at all, which on a
  // phone is survivable and on a desktop is not.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 scrim flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {/* Bottom sheet on a phone, centred dialog from sm up: the form is long
          and one-handed reach matters more than symmetry on site. */}
      <div
        className={clsx(
          'bg-surface w-full rounded-t-[16px] sm:rounded-[12px] shadow-lg',
          'max-h-[92vh] sm:max-h-[85vh] flex flex-col',
          SIZE[size]
        )}
      >
        <div className="flex justify-between items-center px-4 sm:px-5 pt-4 sm:pt-5 pb-3 shrink-0 gap-2">
          <div className="text-lg font-bold text-ink min-w-0">{title}</div>
          <button
            onClick={onClose}
            className="text-ink-soft hover:text-ink text-2xl leading-none cursor-pointer px-1 shrink-0"
            aria-label={t('Đóng')}
          >
            ×
          </button>
        </div>
        <div className="text-sm text-ink-soft px-4 sm:px-5 overflow-y-auto grow">{children}</div>
        {footer && (
          <div className="px-4 sm:px-5 py-3.5 sm:py-4 flex flex-wrap items-center gap-2 sm:gap-3 justify-end shrink-0 border-t border-border">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
};
