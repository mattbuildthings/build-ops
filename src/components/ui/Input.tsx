import React from 'react';
import clsx from 'clsx';

/** Ported from .claude/skills/site-ops-design/components/forms/Input.jsx. */
export interface InputProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'className'> {
  label?: string;
  error?: string;
  /** Extra classes on the <input> itself — e.g. left padding for a search
   *  icon overlaid by the caller. Button, Badge and Card already allow this;
   *  Input and Select omitting it looked like an oversight rather than a
   *  decision, and the ledger's search field needs it. */
  className?: string;
  /** Extra classes on the wrapping <label>, for width/layout control. */
  wrapperClassName?: string;
}

export const Input: React.FC<InputProps> = ({ label, error, id, className, wrapperClassName, ...rest }) => (
  <label htmlFor={id} className={clsx('flex flex-col gap-1.5', wrapperClassName)}>
    {label && <span className="text-sm font-medium text-ink">{label}</span>}
    <input
      id={id}
      className={clsx(
        'h-11 px-3 text-sm rounded-[8px] bg-surface text-ink outline-none border-2',
        error ? 'border-danger' : 'border-border-strong focus:border-accent',
        className
      )}
      {...rest}
    />
    {error && <span className="text-xs text-danger">{error}</span>}
  </label>
);
