import { Loader2, ShieldCheck, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTheme } from '../context/ThemeContext.tsx';
import { renderRecaptchaChallengeWidget } from '../services/security/recaptchaService.ts';

interface CaptchaChallengeDialogProps {
  open: boolean;
  siteKey: string;
  actionLabel: string;
  errorMessage?: string | null;
  verifying?: boolean;
  onToken: (token: string) => void;
  onCancel: () => void;
}

/**
 * Liquid Glass step-up dialog displayed ONLY when Google reCAPTCHA Enterprise
 * risk assessment requests an interactive challenge. Never renders a fake checkbox.
 */
export function CaptchaChallengeDialog({
  open,
  siteKey,
  actionLabel,
  errorMessage,
  verifying = false,
  onToken,
  onCancel,
}: CaptchaChallengeDialogProps) {
  const { theme } = useTheme();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const resetRef = useRef<(() => void) | null>(null);
  const [loadingWidget, setLoadingWidget] = useState(true);
  const [widgetError, setWidgetError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !siteKey) return;
    let active = true;
    setLoadingWidget(true);
    setWidgetError(null);

    const mount = async () => {
      if (!containerRef.current) return;
      try {
        const handle = await renderRecaptchaChallengeWidget(containerRef.current, siteKey, {
          theme: theme === 'dark' ? 'dark' : 'light',
          onToken: (token) => {
            if (active) onToken(token);
          },
          onExpired: () => {
            if (active) {
              setWidgetError('Verification expired. Please complete the challenge again.');
              resetRef.current?.();
            }
          },
          onError: () => {
            if (active) {
              setWidgetError('Verification could not complete. Please retry.');
            }
          },
        });
        resetRef.current = handle.reset;
      } catch (err) {
        if (active) {
          setWidgetError(
            err instanceof Error
              ? err.message
              : 'Unable to load the security challenge right now.'
          );
        }
      } finally {
        if (active) setLoadingWidget(false);
      }
    };

    void mount();

    return () => {
      active = false;
      resetRef.current = null;
    };
  }, [open, siteKey, theme, onToken]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onCancel]);

  if (!open) return null;

  const displayError = errorMessage || widgetError;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="captcha-dialog-title"
      className="fixed inset-0 z-[100] flex items-center justify-center bg-[var(--scrim)] p-4 backdrop-blur-md"
    >
      <div className="liquid-modal relative w-full max-w-[400px] rounded-[28px] p-6 text-[var(--text-primary)]">
        <button
          type="button"
          onClick={onCancel}
          aria-label="Cancel security verification"
          className="liquid-inset absolute right-4 top-4 flex h-8 w-8 items-center justify-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="flex items-start gap-3 pr-8">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <h2
              id="captcha-dialog-title"
              className="font-display text-lg font-semibold tracking-[-0.02em] text-[var(--text-primary)]"
            >
              Quick security check
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
              Complete verification to continue with {actionLabel}.
            </p>
          </div>
        </div>

        <div className="mt-5 flex min-h-[82px] flex-col items-center justify-center rounded-2xl bg-[var(--surface-subtle)] p-3">
          {loadingWidget && (
            <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
              <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" />
              Loading Google reCAPTCHA...
            </div>
          )}
          <div ref={containerRef} className={loadingWidget ? 'hidden' : 'flex justify-center'} />
          {verifying && (
            <div className="mt-2 flex items-center gap-2 text-xs text-[var(--text-secondary)]">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" />
              Verifying response...
            </div>
          )}
        </div>

        {displayError && (
          <p className="mt-3 rounded-2xl border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3.5 py-2.5 text-xs text-[var(--danger)]">
            {displayError}
          </p>
        )}

        <div className="mt-4 flex items-center justify-between gap-3">
          <p className="text-[10px] leading-snug text-[var(--text-muted)]">
            Protected by reCAPTCHA Enterprise
          </p>
          <button
            type="button"
            onClick={onCancel}
            className="liquid-btn-secondary h-9 rounded-full px-4 text-xs font-medium"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
