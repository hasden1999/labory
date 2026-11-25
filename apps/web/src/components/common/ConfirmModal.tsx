'use client';

import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';

export type ConfirmModalVariant = 'danger' | 'warning' | 'info' | 'success';

export interface ConfirmModalProps {
  isOpen: boolean;
  title?: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  variant?: ConfirmModalVariant;
  /** Alias for `variant` for drop-in compatibility with legacy ConfirmModal callers */
  type?: ConfirmModalVariant;
  mode?: 'confirm' | 'alert';
  isLoading?: boolean;
  zIndex?: number;
  onConfirm: () => void;
  onCancel: () => void;
}

export interface ConfirmDialogOptions {
  title?: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  variant?: ConfirmModalVariant;
  type?: ConfirmModalVariant;
  mode?: 'confirm' | 'alert';
  zIndex?: number;
}

const VARIANT_META: Record<
  ConfirmModalVariant,
  {
    defaultTitle: string;
    iconColor: string;
    iconBg: string;
    iconBorder: string;
    confirmBg: string;
    confirmShadow: string;
  }
> = {
  danger: {
    defaultTitle: 'تأكيد الحذف أو الإجراء الحساس',
    iconColor: '#f43f5e',
    iconBg: 'rgba(244, 63, 94, 0.14)',
    iconBorder: 'rgba(244, 63, 94, 0.3)',
    confirmBg: 'linear-gradient(135deg, #e11d48 0%, #be123c 100%)',
    confirmShadow: '0 4px 12px rgba(225, 29, 72, 0.3)',
  },
  warning: {
    defaultTitle: 'تأكيد المتابعة',
    iconColor: '#f59e0b',
    iconBg: 'rgba(245, 158, 11, 0.14)',
    iconBorder: 'rgba(245, 158, 11, 0.3)',
    confirmBg: 'linear-gradient(135deg, #d97706 0%, #b45309 100%)',
    confirmShadow: '0 4px 12px rgba(217, 119, 6, 0.28)',
  },
  success: {
    defaultTitle: 'تأكيد العملية',
    iconColor: '#10b981',
    iconBg: 'rgba(16, 185, 129, 0.14)',
    iconBorder: 'rgba(16, 185, 129, 0.3)',
    confirmBg: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
    confirmShadow: '0 4px 12px rgba(16, 185, 129, 0.28)',
  },
  info: {
    defaultTitle: 'تنبيه وتأكيد',
    iconColor: '#06b6d4',
    iconBg: 'rgba(6, 182, 212, 0.14)',
    iconBorder: 'rgba(6, 182, 212, 0.3)',
    confirmBg: 'linear-gradient(135deg, #0284c7 0%, #0369a1 100%)',
    confirmShadow: '0 4px 12px rgba(2, 132, 199, 0.28)',
  },
};

export default function ConfirmModal({
  isOpen,
  title,
  message,
  confirmText,
  cancelText = 'إلغاء',
  variant,
  type,
  mode = 'confirm',
  isLoading = false,
  zIndex = 10050,
  onConfirm,
  onCancel,
}: ConfirmModalProps) {
  const resolvedVariant: ConfirmModalVariant = variant || type || (mode === 'alert' ? 'info' : 'warning');
  const meta = VARIANT_META[resolvedVariant];
  const resolvedTitle = title || (mode === 'alert' ? 'تنبيه' : meta.defaultTitle);
  const resolvedConfirmText = confirmText || (mode === 'alert' ? 'حسناً' : 'تأكيد');

  const titleId = useId();
  const descId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelBtnRef = useRef<HTMLButtonElement>(null);
  const confirmBtnRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);

  // Capture previous focus on open & restore focus cleanly on close without Electron focus corruption
  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      wasOpenRef.current = true;
      previousFocusRef.current =
        typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;

      const raf = requestAnimationFrame(() => {
        if (mode === 'alert') {
          confirmBtnRef.current?.focus();
        } else if (resolvedVariant === 'danger') {
          cancelBtnRef.current?.focus();
        } else {
          confirmBtnRef.current?.focus();
        }
      });

      return () => cancelAnimationFrame(raf);
    }

    if (!isOpen && wasOpenRef.current) {
      wasOpenRef.current = false;
      const prevEl = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prevEl && prevEl.isConnected && typeof prevEl.focus === 'function') {
        requestAnimationFrame(() => {
          try {
            prevEl.focus();
          } catch {}
        });
      }
    }
  }, [isOpen, mode, resolvedVariant]);

  // Restore focus if unmounted while open
  useEffect(() => {
    return () => {
      if (wasOpenRef.current) {
        const prevEl = previousFocusRef.current;
        previousFocusRef.current = null;
        wasOpenRef.current = false;
        if (prevEl && prevEl.isConnected && typeof prevEl.focus === 'function') {
          requestAnimationFrame(() => {
            try {
              prevEl.focus();
            } catch {}
          });
        }
      }
    };
  }, []);

  // Keyboard handling: Escape to cancel & Tab focus trap inside modal
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (!isLoading) {
          onCancel();
        }
        return;
      }

      if (e.key === 'Tab' && dialogRef.current) {
        const focusables = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;

        if (e.shiftKey) {
          if (!active || active === first || !dialogRef.current.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (!active || active === last || !dialogRef.current.contains(active)) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, isLoading, onCancel]);

  if (!isOpen) return null;

  const renderIcon = () => {
    switch (resolvedVariant) {
      case 'danger':
      case 'warning':
        return <AlertTriangle size={22} color={meta.iconColor} />;
      case 'success':
        return <CheckCircle2 size={22} color={meta.iconColor} />;
      default:
        return <Info size={22} color={meta.iconColor} />;
    }
  };

  return (
    <div
      dir="rtl"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={descId}
      onClick={() => {
        if (!isLoading) onCancel();
      }}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex,
        backgroundColor: 'rgba(15, 23, 42, 0.72)',
        backdropFilter: 'blur(4px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '20px',
      }}
    >
      <div
        ref={dialogRef}
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: '450px',
          background: 'var(--bg-card, #1e293b)',
          border: '1px solid var(--border-color, #334155)',
          borderRadius: '14px',
          padding: '22px',
          boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.5)',
          color: 'var(--text-main, #f8fafc)',
          textAlign: 'right',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
          <div
            style={{
              width: '42px',
              height: '42px',
              borderRadius: '11px',
              background: meta.iconBg,
              border: `1px solid ${meta.iconBorder}`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            {renderIcon()}
          </div>

          <div style={{ flex: 1, minWidth: 0 }}>
            <h3
              id={titleId}
              style={{
                margin: 0,
                fontSize: '15.5px',
                fontWeight: 900,
                color: 'var(--text-main, #f8fafc)',
                lineHeight: 1.4,
              }}
            >
              {resolvedTitle}
            </h3>
            <p
              id={descId}
              style={{
                margin: '8px 0 0 0',
                fontSize: '13px',
                color: 'var(--text-muted, #cbd5e1)',
                lineHeight: 1.65,
                whiteSpace: 'pre-line',
                wordBreak: 'break-word',
              }}
            >
              {message}
            </p>
          </div>

          <button
            type="button"
            onClick={onCancel}
            disabled={isLoading}
            aria-label="إغلاق"
            style={{
              background: 'transparent',
              border: 'none',
              color: 'var(--text-muted, #94a3b8)',
              cursor: isLoading ? 'not-allowed' : 'pointer',
              padding: '4px',
              borderRadius: '6px',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <X size={18} />
          </button>
        </div>

        <div
          style={{
            display: 'flex',
            justifyContent: 'flex-end',
            alignItems: 'center',
            gap: '10px',
            marginTop: '22px',
          }}
        >
          {mode !== 'alert' && (
            <button
              ref={cancelBtnRef}
              type="button"
              onClick={onCancel}
              disabled={isLoading}
              className="btn-secondary"
              style={{
                minHeight: '36px',
                padding: '7px 16px',
                borderRadius: '8px',
                fontSize: '13px',
                fontWeight: 700,
              }}
            >
              {cancelText}
            </button>
          )}

          <button
            ref={confirmBtnRef}
            type="button"
            onClick={onConfirm}
            disabled={isLoading}
            style={{
              minHeight: '36px',
              padding: '7px 18px',
              borderRadius: '8px',
              border: 'none',
              background: meta.confirmBg,
              color: '#ffffff',
              fontSize: '13px',
              fontWeight: 800,
              cursor: isLoading ? 'wait' : 'pointer',
              boxShadow: meta.confirmShadow,
              opacity: isLoading ? 0.75 : 1,
            }}
          >
            {isLoading ? 'جاري التنفيذ...' : resolvedConfirmText}
          </button>
        </div>
      </div>
    </div>
  );
}

interface PendingDialogState extends ConfirmDialogOptions {
  resolve: (result: boolean) => void;
}

/**
 * Promise-based replacement for native `window.confirm` / `window.alert`
 * so Electron Chromium focus is never corrupted on Windows.
 */
export function useConfirmDialog() {
  const [dialogState, setDialogState] = useState<PendingDialogState | null>(null);
  const pendingResolveRef = useRef<((result: boolean) => void) | null>(null);

  useEffect(() => {
    return () => {
      if (pendingResolveRef.current) {
        pendingResolveRef.current(false);
        pendingResolveRef.current = null;
      }
    };
  }, []);

  const closeWith = useCallback((result: boolean) => {
    const resolve = pendingResolveRef.current;
    pendingResolveRef.current = null;
    setDialogState(null);
    if (resolve) resolve(result);
  }, []);

  const confirm = useCallback((optionsOrMessage: string | ConfirmDialogOptions): Promise<boolean> => {
    if (pendingResolveRef.current) {
      pendingResolveRef.current(false);
      pendingResolveRef.current = null;
    }

    const opts: ConfirmDialogOptions =
      typeof optionsOrMessage === 'string' ? { message: optionsOrMessage } : optionsOrMessage;

    return new Promise<boolean>((resolve) => {
      pendingResolveRef.current = resolve;
      setDialogState({
        ...opts,
        mode: opts.mode || 'confirm',
        resolve,
      });
    });
  }, []);

  const alert = useCallback(
    (optionsOrMessage: string | Omit<ConfirmDialogOptions, 'mode' | 'cancelText'>): Promise<void> => {
      const opts: ConfirmDialogOptions =
        typeof optionsOrMessage === 'string'
          ? { message: optionsOrMessage, mode: 'alert' }
          : { ...optionsOrMessage, mode: 'alert' };
      return confirm(opts).then(() => undefined);
    },
    [confirm]
  );

  const confirmModal = (
    <ConfirmModal
      isOpen={Boolean(dialogState)}
      title={dialogState?.title}
      message={dialogState?.message || ''}
      confirmText={dialogState?.confirmText}
      cancelText={dialogState?.cancelText}
      variant={dialogState?.variant}
      type={dialogState?.type}
      mode={dialogState?.mode}
      zIndex={dialogState?.zIndex}
      onConfirm={() => closeWith(true)}
      onCancel={() => closeWith(false)}
    />
  );

  return {
    confirm,
    alert,
    confirmModal,
  };
}
