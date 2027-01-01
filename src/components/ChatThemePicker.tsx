import { Check, Loader2, Palette, X } from 'lucide-react';
import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { CHAT_THEMES, type ChatThemeId } from '../constants/chatThemes.ts';

interface ChatThemePickerProps {
  open: boolean;
  value: ChatThemeId;
  saving?: boolean;
  peerName?: string;
  onSelect: (theme: ChatThemeId) => void;
  onClose: () => void;
}

export function ChatThemePicker({
  open,
  value,
  saving = false,
  peerName,
  onSelect,
  onClose,
}: ChatThemePickerProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[130] flex items-end justify-center bg-[var(--scrim)] p-0 backdrop-blur-md sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="chat-theme-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="liquid-modal animate-sheet-up sm:animate-glass-in flex max-h-[88dvh] w-full max-w-md flex-col rounded-t-[28px] p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] sm:rounded-[28px] sm:p-6">
        <div className="flex shrink-0 items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="liquid-inset flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl text-[var(--text-primary)]">
              <Palette className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="chat-theme-title"
                className="font-display text-lg font-semibold tracking-[-0.02em] text-[var(--text-primary)]"
              >
                Chat Theme
              </h2>
              <p className="truncate text-xs text-[var(--text-muted)]">
                {peerName
                  ? `Applies only to your chat with ${peerName}`
                  : 'Applies only to this conversation'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close chat themes"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)] active:scale-95"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 grid min-h-0 flex-1 grid-cols-2 gap-2.5 overflow-y-auto overscroll-contain pr-0.5 sm:gap-3">
          {CHAT_THEMES.map((theme) => {
            const active = theme.id === value;
            const isLightSwatch = theme.id === 'light';
            return (
              <button
                key={theme.id}
                type="button"
                disabled={saving}
                aria-pressed={active}
                onClick={() => onSelect(theme.id)}
                className={`group relative flex flex-col overflow-hidden rounded-2xl border p-2 text-left transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 ${
                  active
                    ? 'chat-option-selected'
                    : 'border-[var(--glass-border)] bg-[var(--surface-subtle)] hover:border-[var(--glass-border-strong)] hover:bg-[var(--hover-bg)]'
                }`}
              >
                {/* Theme live mini preview */}
                <div
                  className="relative flex h-16 w-full flex-col justify-between overflow-hidden rounded-xl border border-white/15 p-2 shadow-inner"
                  style={{ background: theme.swatchBackdrop }}
                >
                  {active && (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-white/70 to-transparent"
                    />
                  )}
                  <div className="flex items-center justify-between">
                    <span
                      className={`h-1.5 w-8 rounded-full ${
                        isLightSwatch ? 'bg-slate-900/20' : 'bg-white/25'
                      }`}
                    />
                    {active && (
                      <span
                        className={`flex h-4 w-4 items-center justify-center rounded-full shadow-sm ${
                          isLightSwatch
                            ? 'bg-slate-900 text-white'
                            : 'bg-white text-black'
                        }`}
                      >
                        {saving ? (
                          <Loader2 className="h-2.5 w-2.5 animate-spin" />
                        ) : (
                          <Check className="h-2.5 w-2.5 stroke-[3]" />
                        )}
                      </span>
                    )}
                  </div>
                  <div className="space-y-1">
                    <div
                      className="h-2.5 w-12 rounded-full rounded-bl-sm"
                      style={{ background: theme.swatchIncoming }}
                    />
                    <div
                      className="ml-auto h-2.5 w-14 rounded-full rounded-br-sm"
                      style={{ background: theme.swatchOutgoing }}
                    />
                  </div>
                </div>

                <div className="mt-2 px-0.5">
                  <p
                    className={`truncate text-xs transition-colors ${
                      active
                        ? 'font-semibold text-[var(--text-primary)] brightness-110'
                        : 'font-medium text-[var(--text-secondary)] group-hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {theme.label}
                  </p>
                  <p
                    className={`truncate text-[10px] transition-colors ${
                      active ? 'text-[var(--text-secondary)]' : 'text-[var(--text-muted)]'
                    }`}
                  >
                    {theme.description}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>,
    document.body
  );
}
