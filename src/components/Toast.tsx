import React, { useEffect, useRef } from 'react';
import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react';
import { Toast as DSToast } from './ui/Toast';

interface ToastProps {
  message: string;
  type?: 'success' | 'error' | 'info';
  isOpen: boolean;
  onClose: () => void;
  duration?: number;
}

const TONE_BY_TYPE = { success: 'success', error: 'danger', info: 'info' } as const;
const ICON_BY_TYPE = { success: CheckCircle2, error: AlertCircle, info: Info } as const;

/** Now built on the design-system Toast (src/components/ui/Toast.tsx) —
 * this wrapper adds the auto-dismiss timer, dismiss button, and fixed-position
 * placement, keeping the message/type/isOpen/onClose API call sites already
 * depend on. Error toasts stay up longer (10s vs 3.5s) so diagnostic codes
 * do not disappear before a person can read them. */
export const Toast: React.FC<ToastProps> = ({
  message,
  type = 'success',
  isOpen,
  onClose,
  duration
}) => {
  const effectiveDuration = duration ?? (type === 'error' ? 10000 : 3500);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;
    const timer = setTimeout(() => onCloseRef.current(), effectiveDuration);
    return () => clearTimeout(timer);
  }, [isOpen, effectiveDuration, message]);

  if (!isOpen) return null;

  const Icon = ICON_BY_TYPE[type];

  return (
    <div
      className="fixed top-16 left-1/2 -translate-x-1/2 z-50 animate-bounce-in w-[92%] max-w-md"
      role={type === 'error' ? 'alert' : 'status'}
    >
      <DSToast tone={TONE_BY_TYPE[type]}>
        <Icon className="w-5 h-5 shrink-0" />
        <span className="flex-1 min-w-0 break-words leading-snug">{message}</span>
        <button
          type="button"
          onClick={onClose}
          className="shrink-0 opacity-80 hover:opacity-100 p-0.5 cursor-pointer"
          aria-label="Close"
        >
          <X className="w-4 h-4" />
        </button>
      </DSToast>
    </div>
  );
};
