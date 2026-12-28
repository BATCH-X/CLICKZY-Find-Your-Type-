import { ArrowRight, CheckCircle2, Circle, SlidersHorizontal, Unlock } from 'lucide-react';
import { PROFILE_COMPLETION_FIELDS, type ProfileCompletionFieldKey } from '../constants/profileOptions.ts';
import type { ProfileCompletionStatus } from '../utils/profileCompletion.ts';

interface ProfileCompletionCardProps {
  completion: ProfileCompletionStatus;
  onCompleteField: (field?: ProfileCompletionFieldKey) => void;
}

export function ProfileCompletionCard({ completion, onCompleteField }: ProfileCompletionCardProps) {
  const { percentage, fields, isComplete, missingFields } = completion;

  return (
    <section
      aria-label="Profile completion"
      className="liquid-surface rounded-3xl p-5 sm:p-6"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            {isComplete ? (
              <Unlock className="h-4 w-4 text-emerald-500" />
            ) : (
              <SlidersHorizontal className="h-4 w-4 text-[var(--accent)]" />
            )}
            <h2 className="font-display text-base font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
              {isComplete ? 'Profile complete' : 'Complete your profile'}
            </h2>
          </div>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            {isComplete
              ? 'Clikzy Filters are unlocked. Edit any field anytime — dropping below 100% locks Filters again.'
              : 'Complete your profile to unlock Clikzy Filters.'}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-3">
          <span className="text-sm font-semibold tabular-nums text-[var(--text-primary)]">
            Your Profile: {percentage}% Complete
          </span>
        </div>
      </div>

      {/* Smooth progress bar */}
      <div
        className="mt-4 h-2 w-full overflow-hidden rounded-full bg-[var(--surface-subtle)]"
        role="progressbar"
        aria-valuenow={percentage}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={`Profile completion ${percentage}%`}
      >
        <div
          className={`h-full rounded-full transition-all duration-500 ease-out ${
            isComplete ? 'bg-emerald-500' : 'bg-[var(--accent)]'
          }`}
          style={{ width: `${percentage}%` }}
        />
      </div>

      {/* 5 Optional Fields Checklist */}
      <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {PROFILE_COMPLETION_FIELDS.map((item) => {
          const done = fields[item.key];
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => onCompleteField(item.key)}
              className={`flex items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 text-left text-xs font-medium transition-colors ${
                done
                  ? 'border-[var(--divider)] bg-[var(--surface-subtle)] text-[var(--text-primary)] hover:bg-[var(--hover-bg)]'
                  : 'border-[var(--border)] bg-transparent text-[var(--text-secondary)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]'
              }`}
            >
              <span className="flex min-w-0 items-center gap-2">
                {done ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
                ) : (
                  <Circle className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                )}
                <span className="truncate">{item.label}</span>
              </span>
              <span className="shrink-0 text-[11px] tabular-nums text-[var(--text-muted)]">20%</span>
            </button>
          );
        })}
      </div>

      {!isComplete && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--divider)] pt-4">
          <p className="text-xs text-[var(--text-muted)]">
            {missingFields.length} {missingFields.length === 1 ? 'field' : 'fields'} remaining
          </p>
          <button
            type="button"
            onClick={() => onCompleteField(missingFields[0]?.key)}
            className="liquid-btn-contrast inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-xs font-semibold"
          >
            Complete Profile
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </section>
  );
}
