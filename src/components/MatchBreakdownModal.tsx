import { Info, ShieldCheck, Sparkles, X } from 'lucide-react';
import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import type { ConnectionRecommendation } from '../types/index.ts';
import { Avatar } from './Avatar.tsx';

interface MatchBreakdownModalProps {
  open: boolean;
  recommendation: ConnectionRecommendation;
  isOnline?: boolean;
  onClose: () => void;
}

export function MatchBreakdownModal({
  open,
  recommendation,
  isOnline = false,
  onClose,
}: MatchBreakdownModalProps) {
  useEffect(() => {
    if (!open) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onEsc);
    return () => document.removeEventListener('keydown', onEsc);
  }, [open, onClose]);

  if (!open || typeof document === 'undefined') return null;

  const { user: person, compatibilityLabel, breakdown } = recommendation;
  const overallPercent = breakdown?.overallPercent ?? recommendation.overlapPercent;
  const categories = breakdown?.categories ?? [];
  const sharedHighlights = breakdown?.sharedHighlights ?? [];
  const differences = breakdown?.differences ?? [];
  const matchedWeight = breakdown?.matchedWeight ?? 0;
  const eligibleWeight = breakdown?.eligibleWeight ?? 0;
  const excludedCount = breakdown?.excludedCount ?? 0;

  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center bg-[var(--scrim)] backdrop-blur-sm sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="match-breakdown-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="liquid-modal animate-sheet-up sm:animate-glass-in flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-t-[28px] sm:max-w-[460px] sm:rounded-[28px]">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--divider)] px-5 py-4">
          <div className="flex min-w-0 items-center gap-3">
            <Avatar
              src={person.avatarUrl}
              name={person.displayName}
              size="md"
              isOnline={isOnline}
              showPresence
            />
            <div className="min-w-0">
              <h2
                id="match-breakdown-title"
                className="truncate font-display text-base font-semibold tracking-[-0.02em] text-[var(--text-primary)]"
              >
                Match Breakdown
              </h2>
              <p className="truncate text-xs text-[var(--text-muted)]">
                {person.displayName} · @{person.username}
                {typeof person.age === 'number' ? ` · ${person.age}` : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close match breakdown"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {/* Overall Score Summary */}
          <div className="liquid-inset space-y-3 rounded-3xl p-4">
            <div className="flex items-end justify-between gap-3">
              <div>
                <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--accent)]">
                  <Sparkles className="h-3.5 w-3.5" />
                  {compatibilityLabel}
                </p>
                <p className="mt-1 font-display text-3xl font-bold tracking-[-0.03em] text-[var(--text-primary)] tabular-nums">
                  {overallPercent !== null ? `${overallPercent}%` : '—'}
                </p>
              </div>
              {eligibleWeight > 0 && (
                <div className="text-right text-[11px] text-[var(--text-secondary)] tabular-nums">
                  <p className="font-semibold text-[var(--text-primary)]">
                    {matchedWeight} / {eligibleWeight} pts
                  </p>
                  <p className="text-[10.5px] text-[var(--text-muted)]">weighted match</p>
                </div>
              )}
            </div>

            {overallPercent !== null && (
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-[var(--surface-solid)]">
                <div
                  className="h-full rounded-full bg-[var(--accent)] transition-all duration-300"
                  style={{ width: `${Math.min(100, Math.max(0, overallPercent))}%` }}
                />
              </div>
            )}

            <p className="text-[11.5px] leading-relaxed text-[var(--text-secondary)]">
              {breakdown?.explanation ||
                'Calculated from mutually permitted profile details using weighted overlap. Not a scientific score.'}
            </p>

            {eligibleWeight > 0 && (
              <p className="rounded-2xl bg-[var(--surface-solid)] px-3 py-2 text-[10.5px] text-[var(--text-muted)] tabular-nums">
                Formula: ({matchedWeight} matched ÷ {eligibleWeight} eligible) × 100 = {overallPercent}%
              </p>
            )}
          </div>

          {/* Category Breakdown */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-primary)]">
                Category Breakdown
              </h3>
              <span className="text-[10.5px] text-[var(--text-muted)]">
                {categories.length} eligible
              </span>
            </div>

            {categories.length === 0 ? (
              <div className="liquid-inset rounded-2xl p-4 text-xs leading-relaxed text-[var(--text-secondary)]">
                No mutually permitted categories have data from both profiles yet. Add interests on your profile to unlock a detailed breakdown.
              </div>
            ) : (
              <div className="space-y-2.5">
                {categories.map((cat) => (
                  <div key={cat.key} className="liquid-inset space-y-1.5 rounded-2xl p-3">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-[var(--text-primary)]">{cat.label}</span>
                      <span className="shrink-0 text-[11px] font-semibold text-[var(--accent)] tabular-nums">
                        {cat.percent}%
                        <span className="ml-1.5 font-normal text-[var(--text-muted)]">
                          ({cat.matchedWeight}/{cat.weight} wt)
                        </span>
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-solid)]">
                      <div
                        className="h-full rounded-full bg-[var(--accent)] transition-all duration-300"
                        style={{ width: `${Math.min(100, Math.max(0, cat.percent))}%` }}
                      />
                    </div>
                    <p className="text-[11px] text-[var(--text-muted)]">{cat.detail}</p>
                  </div>
                ))}
              </div>
            )}

            {excludedCount > 0 && (
              <p className="flex items-start gap-1.5 px-1 text-[10.5px] leading-relaxed text-[var(--text-muted)]">
                <ShieldCheck className="mt-0.5 h-3 w-3 shrink-0" />
                <span>
                  {excludedCount} {excludedCount === 1 ? 'category was' : 'categories were'} excluded because information wasn&apos;t filled in or permitted by both profiles. Private fields are never included.
                </span>
              </p>
            )}
          </section>

          {/* Shared Interests */}
          {sharedHighlights.length > 0 && (
            <section className="space-y-2.5">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-primary)]">
                You Both Enjoy
              </h3>
              <div className="flex flex-wrap gap-1.5">
                {sharedHighlights.map((item) => (
                  <span
                    key={item}
                    className="rounded-full bg-[var(--accent-soft)] px-3 py-1 text-[11.5px] font-medium text-[var(--accent)]"
                  >
                    {item}
                  </span>
                ))}
              </div>
            </section>
          )}

          {/* Friendly Differences */}
          {differences.length > 0 && (
            <section className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-primary)]">
                Friendly Differences
              </h3>
              <ul className="liquid-inset space-y-2 rounded-2xl p-3.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                {differences.map((diff, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                    <span>{diff}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[var(--divider)] px-5 py-3.5 pb-[calc(0.875rem+env(safe-area-inset-bottom,0px))]">
          <Link
            to={`/profile/${person.username}`}
            onClick={onClose}
            className="liquid-btn-secondary inline-flex h-9 items-center rounded-full px-4 text-xs font-semibold"
          >
            View profile
          </Link>
          <button
            type="button"
            onClick={onClose}
            className="liquid-btn-contrast inline-flex h-9 items-center rounded-full px-5 text-xs font-semibold"
          >
            Done
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
