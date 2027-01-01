import { ArrowRight, CheckCircle2, Circle, Lock, X } from 'lucide-react';
import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { COMPLETION_FIELD_WEIGHT_LABEL, PROFILE_COMPLETION_FIELDS } from '../constants/profileOptions.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { useFilters } from '../context/FilterContext.tsx';

export function UnlockFiltersModal() {
  const { user } = useAuth();
  const { completion, unlockModalOpen, closeUnlockModal } = useFilters();
  const navigate = useNavigate();

  useEffect(() => {
    if (!unlockModalOpen) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeUnlockModal();
    };
    document.addEventListener('keydown', onEsc);
    return () => document.removeEventListener('keydown', onEsc);
  }, [unlockModalOpen, closeUnlockModal]);

  if (!unlockModalOpen || !user) return null;

  const firstMissing = completion.missingFields[0]?.key || 'country';

  const handleCompleteProfile = () => {
    closeUnlockModal();
    navigate(`/profile/${user.username}?edit=profile&focus=${encodeURIComponent(firstMissing)}`);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-[var(--scrim)] p-0 backdrop-blur-sm sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="unlock-filters-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) closeUnlockModal();
      }}
    >
      <div className="liquid-modal animate-sheet-up sm:animate-glass-in w-full max-w-md rounded-t-[28px] p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] sm:rounded-[28px] sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="liquid-inset flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl text-[var(--text-primary)]">
              <Lock className="h-4 w-4" />
            </div>
            <div>
              <h2
                id="unlock-filters-title"
                className="font-display text-lg font-semibold tracking-[-0.02em] text-[var(--text-primary)]"
              >
                Unlock Filters
              </h2>
              <p className="text-xs font-medium tabular-nums text-[var(--text-muted)]">
                Your Profile: {completion.percentage}% Complete
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeUnlockModal}
            aria-label="Close"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-3 text-sm leading-relaxed text-[var(--text-secondary)]">
          Complete your profile to 100% to discover people based on your preferences.
        </p>

        {/* Progress Bar */}
        <div
          className="mt-4 h-2 w-full overflow-hidden rounded-full bg-[var(--surface-subtle)]"
          role="progressbar"
          aria-valuenow={completion.percentage}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div
            className="h-full rounded-full bg-[var(--accent)] transition-all duration-500 ease-out"
            style={{ width: `${completion.percentage}%` }}
          />
        </div>

        {/* Checklist */}
        <ul className="mt-4 space-y-2">
          {PROFILE_COMPLETION_FIELDS.map((item) => {
            const done = completion.fields[item.key];
            return (
              <li
                key={item.key}
                className={`flex items-center justify-between rounded-2xl px-3.5 py-2.5 text-xs ${
                  done
                    ? 'bg-[var(--surface-subtle)] text-[var(--text-secondary)]'
                    : 'border border-[var(--border)] text-[var(--text-primary)]'
                }`}
              >
                <span className="flex items-center gap-2.5 font-medium">
                  {done ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
                  ) : (
                    <Circle className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                  )}
                  <span>{item.label}</span>
                </span>
                <span className="tabular-nums text-[var(--text-muted)]">
                  {done ? 'Done' : `+${COMPLETION_FIELD_WEIGHT_LABEL}`}
                </span>
              </li>
            );
          })}
        </ul>

        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={closeUnlockModal}
            className="liquid-btn-secondary inline-flex h-10 items-center rounded-full px-4 text-xs font-medium"
          >
            Not now
          </button>
          <button
            type="button"
            onClick={handleCompleteProfile}
            className="liquid-btn-contrast inline-flex h-10 items-center gap-1.5 rounded-full px-5 text-xs font-semibold"
          >
            Complete Profile
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
