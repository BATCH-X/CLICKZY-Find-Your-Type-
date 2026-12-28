import { Check, Info, X } from 'lucide-react';
import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';

interface ToastItem {
  id: number;
  message: string;
  tone: 'success' | 'error' | 'info';
}

interface ToastContextValue {
  showToast: (message: string, tone?: ToastItem['tone']) => void;
}

const ToastContext = createContext<ToastContextValue | undefined>(undefined);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const showToast = useCallback((message: string, tone: ToastItem['tone'] = 'info') => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev.slice(-2), { id, message, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  const dismiss = (id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] left-1/2 z-50 flex w-full max-w-sm -translate-x-1/2 flex-col gap-2 px-4 lg:bottom-6 lg:left-auto lg:right-6 lg:translate-x-0"
      >
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={`liquid-menu animate-glass-in pointer-events-auto flex items-center justify-between gap-3 rounded-2xl px-4 py-3 text-[13px] font-medium ${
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
