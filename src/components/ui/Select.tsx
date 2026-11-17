import React from 'react';
import clsx from 'clsx';

/** Ported from .claude/skills/site-ops-design/components/forms/Select.jsx. */

/**
 * A plain string is both the value and the label, as in the source skill.
 * The object form was added here because real data needs them to differ --
 * the expense category filter shows "Phần Thô — Vật Tư" but must submit
 * `phần_thô_vật_tư`, and a string-only API cannot express that.
 */
export type SelectOption = string | { value: string; label: string };

export interface SelectProps extends Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'className'> {
  label?: string;
  options: SelectOption[];
  /** Extra classes on the <select>; see the note in Input.tsx. */
  className?: string;
  wrapperClassName?: string;
}

const normalize = (o: SelectOption) => (typeof o === 'string' ? { value: o, label: o } : o);

export const Select: React.FC<SelectProps> = ({
  label,
  options,
  id,
  className,
  wrapperClassName,
  ...rest
}) => (
  <label htmlFor={id} className={clsx('flex flex-col gap-1.5', wrapperClassName)}>
    {label && <span className="text-sm font-medium text-ink">{label}</span>}
    <select
      id={id}
      className={clsx(
        'h-11 px-3 text-sm rounded-[8px] bg-surface text-ink border-2 border-border-strong',
        className
      )}
      {...rest}
    >
      {options.map(normalize).map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  </label>
);
