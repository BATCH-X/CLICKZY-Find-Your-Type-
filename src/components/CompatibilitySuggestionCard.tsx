import { Sparkles, X } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { ConnectionRecommendation, UserProfile } from '../types/index.ts';
import { Avatar } from './Avatar.tsx';
import { MatchBreakdownModal } from './MatchBreakdownModal.tsx';

interface CompatibilitySuggestionCardProps {
  recommendation: ConnectionRecommendation;
  isOnline: boolean;
  busy?: boolean;
  dismissBusy?: boolean;
  actionLabel?: 'Follow' | 'Connect';
  compact?: boolean;
  onFollow: (user: UserProfile) => void;
  onDismiss?: (user: UserProfile) => void;
}

export function CompatibilitySuggestionCard({
  recommendation,
  isOnline,
  busy = false,
  dismissBusy = false,
  actionLabel = 'Follow',
  compact = false,
  onFollow,
  onDismiss,
}: CompatibilitySuggestionCardProps) {
  const { user: person, reasons, compatibilityLabel, overlapPercent } = recommendation;
  const [breakdownOpen, setBreakdownOpen] = useState(false);
  const buttonLabel =
    person.followRequestStatus === 'pending'
      ? 'Requested'
      : person.isFollowing
        ? 'Following'
        : actionLabel;

  const displayedReasons = compact ? reasons.slice(0, 1) : reasons.slice(0, 3);
  const metaParts: string[] = [`@${person.username}`];
  if (typeof person.age === 'number') metaParts.push(String(person.age));
  if (person.country) metaParts.push(person.country);

  const sharedTags = compact
    ? []
    : [
        ...recommendation.sharedHobbies,
        ...recommendation.sharedInterests,
        ...recommendation.sharedMusic,
        ...recommendation.sharedActivities,
        ...recommendation.sharedLanguages,
        ...recommendation.sharedTravel,
        ...recommendation.sharedTraits,
      ].filter((tag, idx, arr) => arr.findIndex((t) => t.toLowerCase() === tag.toLowerCase()) === idx).slice(0, 4);

  if (compact) {
    return (
      <div className="liquid-inset rounded-2xl p-3 transition-colors">
        <div className="flex items-start justify-between gap-2">
          <Link to={`/profile/${person.username}`} className="group flex min-w-0 flex-1 items-center gap-2.5">
            <Avatar
              src={person.avatarUrl}
              name={person.displayName}
              size="sm"
              isOnline={isOnline}
              showPresence
            />
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold text-[var(--text-primary)] group-hover:text-[var(--accent)]">
                {person.displayName}
                {typeof person.age === 'number' && (
                  <span className="ml-1 font-normal text-[var(--text-secondary)]">{person.age}</span>
                )}
              </p>
              <p className="truncate text-[10.5px] text-[var(--text-muted)]">
                {metaParts.join(' · ')}
              </p>
            </div>
          </Link>
          {onDismiss && (
            <button
              type="button"
              disabled={dismissBusy}
              onClick={() => onDismiss(person)}
              aria-label={`Dismiss suggestion for @${person.username}`}
              title="Dismiss"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)] disabled:opacity-40"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="mt-2 space-y-1">
          {displayedReasons.length > 0 ? (
            <p className="flex items-start gap-1.5 text-[11px] leading-snug text-[var(--text-secondary)]">
              <Sparkles className="mt-0.5 h-3 w-3 shrink-0 text-[var(--accent)]" />
              <span className="line-clamp-2">{displayedReasons[0]}</span>
            </p>
          ) : (
            <p className="text-[10.5px] text-[var(--text-muted)]">{compatibilityLabel}</p>
          )}
        </div>

        <div className="mt-2.5 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setBreakdownOpen(true)}
            aria-label={`View match breakdown for @${person.username}`}
            className="truncate rounded-full text-left text-[10px] font-medium text-[var(--accent)] transition-opacity hover:underline hover:opacity-90"
          >
            {overlapPercent !== null ? `${overlapPercent}% Match` : compatibilityLabel}
            {recommendation.isNewMember ? ' · New' : ''}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onFollow(person)}
            className={`min-w-[74px] shrink-0 rounded-full px-3 py-1 text-center text-[11px] font-medium whitespace-nowrap transition-colors disabled:opacity-50 ${
              person.isFollowing || person.followRequestStatus === 'pending'
                ? 'liquid-btn-secondary'
                : 'liquid-btn-contrast'
            }`}
          >
            {buttonLabel}
          </button>
        </div>
        <MatchBreakdownModal
          open={breakdownOpen}
          recommendation={recommendation}
          isOnline={isOnline}
          onClose={() => setBreakdownOpen(false)}
        />
      </div>
    );
  }

  return (
    <div className="liquid-surface flex flex-col justify-between gap-3 rounded-3xl p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <Link to={`/profile/${person.username}`} className="group flex min-w-0 flex-1 items-center gap-3">
          <Avatar
            src={person.avatarUrl}
            name={person.displayName}
            size="md"
            isOnline={isOnline}
            showPresence
          />
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-[var(--text-primary)] group-hover:text-[var(--accent)]">
              {person.displayName}
              {typeof person.age === 'number' && (
                <span className="ml-1 font-normal text-[var(--text-secondary)]">{person.age}</span>
              )}
            </p>
            <p className="truncate text-xs text-[var(--text-muted)]">
              @{person.username}
              {person.country ? ` · ${person.country}` : ''}
            </p>
          </div>
        </Link>

        <div className="flex shrink-0 items-center gap-1.5">
          {onDismiss && (
            <button
              type="button"
              disabled={dismissBusy}
              onClick={() => onDismiss(person)}
              aria-label={`Dismiss suggestion for @${person.username}`}
              title="Not interested"
              className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)] disabled:opacity-40"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Compatibility Indicator (tap for detailed Match Breakdown) */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setBreakdownOpen(true)}
          aria-label={`View match breakdown for @${person.username}`}
          className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[10.5px] font-semibold text-[var(--accent)] transition-opacity hover:opacity-85"
        >
          <Sparkles className="h-3 w-3" />
          {overlapPercent !== null ? (
            <span className="tabular-nums">{overlapPercent}% Match</span>
          ) : (
            <span>{compatibilityLabel}</span>
          )}
        </button>
        {recommendation.isNewMember && (
          <span className="rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-[10px] font-semibold text-[var(--text-secondary)]">
            New
          </span>
        )}
        {person.isPrivate && (
          <span className="rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-[10px] font-medium text-[var(--text-muted)]">
            Private account
          </span>
        )}
      </div>

      {/* Real shared-interest explanations */}
      {displayedReasons.length > 0 ? (
        <div className="space-y-1.5">
          <p className="text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
            Suggested because:
          </p>
          {displayedReasons.map((reason, idx) => (
            <p key={idx} className="flex items-start gap-1.5 text-xs leading-snug text-[var(--text-secondary)]">
              <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
              <span>{reason}</span>
            </p>
          ))}
        </div>
      ) : (
        <p className="text-xs text-[var(--text-muted)]">
          Explore their profile to see what you might have in common.
        </p>
      )}

      {sharedTags.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {sharedTags.map((tag) => (
            <span
              key={tag}
              className="rounded-full bg-[var(--surface-subtle)] px-2.5 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)]"
            >
              {tag}
            </span>
          ))}
        </div>
      )}

      <div className="grid grid-cols-2 gap-2 pt-1">
        <Link
          to={`/profile/${person.username}`}
          className="liquid-btn-secondary inline-flex h-9 items-center justify-center rounded-full px-3 text-xs font-semibold whitespace-nowrap"
        >
          View Profile
        </Link>
        <button
          type="button"
          disabled={busy}
          onClick={() => onFollow(person)}
          className={`inline-flex h-9 items-center justify-center rounded-full px-3 text-xs font-semibold whitespace-nowrap transition-colors disabled:opacity-50 ${
            person.isFollowing || person.followRequestStatus === 'pending'
              ? 'liquid-btn-secondary'
              : 'liquid-btn-contrast'
          }`}
        >
          {buttonLabel}
        </button>
      </div>

      <MatchBreakdownModal
        open={breakdownOpen}
        recommendation={recommendation}
        isOnline={isOnline}
        onClose={() => setBreakdownOpen(false)}
      />
    </div>
  );
}
