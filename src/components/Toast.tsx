import { Check, Info, X } from 'lucide-react';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

const TOAST_DURATION_MS = 3000;
const TOAST_EXIT_MS = 220;

interface ToastItem {
  id: number;
  message: string;
  tone: 'success' | 'error' | 'info';
  leaving?: boolean;
}

interface ToastContextValue {
  showToast: (message: string, tone?: ToastItem['tone']) => void;
}

const ToastContext = createContext<ToastContextValue | undefined>(undefined);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timersRef = useRef<Map<number, { dismiss?: number; remove?: number }>>(new Map());

  const clearTimers = useCallback((id: number) => {
    const entry = timersRef.current.get(id);
    if (!entry) return;
    if (entry.dismiss) window.clearTimeout(entry.dismiss);
    if (entry.remove) window.clearTimeout(entry.remove);
    timersRef.current.delete(id);
  }, []);

  const dismiss = useCallback(
    (id: number) => {
      const existing = timersRef.current.get(id);
      if (existing?.dismiss) {
        window.clearTimeout(existing.dismiss);
        existing.dismiss = undefined;
      }
      setToasts((prev) => prev.map((t) => (t.id === id ? { ...t, leaving: true } : t)));
      if (existing?.remove) window.clearTimeout(existing.remove);
      const removeTimer = window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
        clearTimers(id);
      }, TOAST_EXIT_MS);
      timersRef.current.set(id, { ...existing, remove: removeTimer });
    },
    [clearTimers]
  );

  const scheduleDismiss = useCallback(
    (id: number) => {
      const entry = timersRef.current.get(id) || {};
      if (entry.dismiss) window.clearTimeout(entry.dismiss);
      if (entry.remove) window.clearTimeout(entry.remove);
      const dismissTimer = window.setTimeout(() => dismiss(id), TOAST_DURATION_MS - TOAST_EXIT_MS);
      timersRef.current.set(id, { dismiss: dismissTimer });
    },
    [dismiss]
  );

  const showToast = useCallback(
    (message: string, tone: ToastItem['tone'] = 'info') => {
      const cleanMsg = message.trim();
      if (!cleanMsg) return;

      setToasts((prev) => {
        // Deduplicate matching visible toast and restart its 3s timer instead of stacking.
        const existing = prev.find((t) => t.message === cleanMsg && t.tone === tone && !t.leaving);
        if (existing) {
          scheduleDismiss(existing.id);
          return prev;
        }
        const id = Date.now() + Math.floor(Math.random() * 10000);
        const kept = prev.slice(-2);
        // Clean up any dropped toast timers
        for (const t of prev) {
          if (!kept.includes(t)) clearTimers(t.id);
        }
        scheduleDismiss(id);
        return [...kept, { id, message: cleanMsg, tone }];
      });
    },
    [clearTimers, scheduleDismiss]
  );

  useEffect(() => {
    const map = timersRef.current;
    return () => {
      map.forEach((entry) => {
        if (entry.dismiss) window.clearTimeout(entry.dismiss);
        if (entry.remove) window.clearTimeout(entry.remove);
      });
      map.clear();
    };
  }, []);

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] left-1/2 z-[60] flex w-full max-w-sm -translate-x-1/2 flex-col gap-2 px-4 lg:bottom-6 lg:left-auto lg:right-6 lg:translate-x-0"
      >
        {toasts.map((toast) => (
          <div
            key={toast.id}
            role="status"
            className={`liquid-menu pointer-events-auto flex items-center justify-between gap-3 rounded-2xl px-4 py-3 text-[13px] font-medium ${
              toast.leaving ? 'animate-toast-out' : 'animate-toast-in'
            } ${
              toast.tone === 'error'
                ? 'border-[var(--danger-border)] text-[var(--danger)]'
                : toast.tone === 'success'
                  ? 'border-[var(--success)]/30 text-[var(--text-primary)]'
                  : 'text-[var(--text-primary)]'
            }`}
          >
            <div className="flex min-w-0 items-center gap-2.5">
              {toast.tone === 'success' ? (
                <Check className="h-4 w-4 shrink-0 text-[var(--success)]" />
              ) : (
                <Info
                  className={`h-4 w-4 shrink-0 ${
                    toast.tone === 'error' ? 'text-[var(--danger)]' : 'text-[var(--accent)]'
                  }`}
                />
              )}
              <span className="truncate">{toast.message}</span>
            </div>
            <button
              type="button"
              onClick={() => dismiss(toast.id)}
              aria-label="Dismiss notification"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used inside ToastProvider');
  return ctx;
}
