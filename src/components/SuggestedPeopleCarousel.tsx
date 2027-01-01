import { ChevronLeft, ChevronRight, RefreshCw, Sparkles, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.tsx';
import { useSocket } from '../context/SocketContext.tsx';
import { dataService } from '../services/data/index.ts';
import type { ConnectionRecommendation, UserProfile } from '../types/index.ts';
import { formatFriendlyError } from '../utils/formatError.ts';
import { isDiscoveryAgeCompatible } from '../utils/profileCompletion.ts';
import { emitRecommendationsChanged, subscribeRecommendationsChanged } from '../utils/recommendationEvents.ts';
import { Avatar } from './Avatar.tsx';
import { MatchBreakdownModal } from './MatchBreakdownModal.tsx';
import { useToast } from './Toast.tsx';

export function SuggestedPeopleCarousel() {
  const { user } = useAuth();
  const { onlineUsers, watchPresence } = useSocket();
  const { showToast } = useToast();

  const [recommendations, setRecommendations] = useState<ConnectionRecommendation[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [shuffleSeed, setShuffleSeed] = useState(0);
  const [followBusy, setFollowBusy] = useState<Record<string, boolean>>({});
  const [dismissBusy, setDismissBusy] = useState<Record<string, boolean>>({});
  const [breakdownRec, setBreakdownRec] = useState<ConnectionRecommendation | null>(null);

  const trackRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (recommendations.length === 0) return;
    const unsubs = recommendations.map((rec) => watchPresence(rec.user.id));
    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [recommendations, watchPresence]);

  const loadRecommendations = useCallback(
    async (seed: number, excludeIds: string[] = [], isRefresh = false) => {
      if (!user?.id) {
        setRecommendations([]);
        setLoadError('');
        setLoading(false);
        return;
      }
      if (isRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setLoadError('');
      try {
        let recs: ConnectionRecommendation[] = [];
        if (dataService.getSuggestedConnections) {
          recs = await dataService.getSuggestedConnections(user, {
            limit: 10,
            excludeIds,
            shuffleSeed: seed,
          });
        } else {
          const list = await dataService.getSuggestions(user.id);
          recs = list.slice(0, 8).map((u) => ({
            user: u,
            score: 0,
            reasons: [],
            sharedInterests: [],
            sharedHobbies: [],
            sharedMusic: [],
            sharedLanguages: [],
            sharedTraits: [],
            sharedActivities: [],
            sharedTravel: [],
            sharedGoals: [],
            sameConversationStyle: false,
            sameCountry: false,
            compatibilityLabel: 'In your age group',
            overlapPercent: null,
            comparedDimensions: 0,
          }));
        }
        setRecommendations(
          recs.filter((rec) => isDiscoveryAgeCompatible(user.isMinor, rec.user.age, rec.user.isMinor))
        );
      } catch (err) {
        if (!isRefresh) setRecommendations([]);
        setLoadError(formatFriendlyError(err, 'Unable to load suggested people right now.'));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [user]
  );

  useEffect(() => {
    void loadRecommendations(0);
  }, [loadRecommendations]);

  // Refresh when profile interests, Passport visibility, or dismissals change elsewhere
  useEffect(() => {
    if (!user?.id) return;
    return subscribeRecommendationsChanged(() => {
      void loadRecommendations(shuffleSeed, [], true);
    });
  }, [user?.id, shuffleSeed, loadRecommendations]);

  // Real-time watcher for genuine newly joined members in the same age cohort
  useEffect(() => {
    if (!user?.id || typeof user.isMinor !== 'boolean' || !dataService.subscribeToNewCohortMembers) {
      return;
    }
    return dataService.subscribeToNewCohortMembers(user.id, user.isMinor, () => {
      void loadRecommendations(shuffleSeed, [], true);
    });
  }, [user?.id, user?.isMinor, shuffleSeed, loadRecommendations]);

  // Real-time viewer follow-state sync
  useEffect(() => {
    if (!user?.id || !dataService.subscribeToMyFollowState) return;
    return dataService.subscribeToMyFollowState(user.id, ({ followingIds, pendingRequestIds }) => {
      setRecommendations((prev) =>
        prev.map((rec) => {
          const isFollowing = followingIds.has(rec.user.id);
          const followRequestStatus: 'none' | 'pending' =
            !isFollowing && pendingRequestIds.has(rec.user.id) ? 'pending' : 'none';
          if (rec.user.isFollowing === isFollowing && rec.user.followRequestStatus === followRequestStatus) {
            return rec;
          }
          return { ...rec, user: { ...rec.user, isFollowing, followRequestStatus } };
        })
      );
    });
  }, [user?.id]);

  const handleRefresh = () => {
    if (refreshing || loading) return;
    const nextSeed = shuffleSeed + 1;
    setShuffleSeed(nextSeed);
    void loadRecommendations(
      nextSeed,
      recommendations.map((r) => r.user.id),
      true
    );
    if (trackRef.current) {
      trackRef.current.scrollTo({ left: 0, behavior: 'smooth' });
    }
  };

  const handleScroll = (direction: 'left' | 'right') => {
    const el = trackRef.current;
    if (!el) return;
    const delta = Math.max(240, el.clientWidth * 0.72);
    el.scrollBy({ left: direction === 'left' ? -delta : delta, behavior: 'smooth' });
  };

  const handleFollow = async (target: UserProfile) => {
    if (!user || followBusy[target.id]) return;
    setFollowBusy((prev) => ({ ...prev, [target.id]: true }));
    try {
      const res = await dataService.toggleFollow(user, target.id, target.isPrivate);
      setRecommendations((prev) =>
        prev.map((rec) =>
          rec.user.id === target.id
            ? {
                ...rec,
                user: {
                  ...rec.user,
                  isFollowing: res.isFollowing,
                  followRequestStatus: res.requestStatus || 'none',
                },
              }
            : rec
        )
      );
      showToast(
        res.requestStatus === 'pending'
          ? `Request sent to @${target.username}`
          : res.isFollowing
            ? `Following @${target.username}`
            : `Unfollowed @${target.username}`,
        'success'
      );
    } catch (err) {
      showToast(formatFriendlyError(err, 'Unable to update connection.'), 'error');
    } finally {
      setFollowBusy((prev) => ({ ...prev, [target.id]: false }));
    }
  };

  const handleDismiss = async (target: UserProfile) => {
    if (!user || dismissBusy[target.id]) return;
    setDismissBusy((prev) => ({ ...prev, [target.id]: true }));
    setRecommendations((prev) => prev.filter((r) => r.user.id !== target.id));
    try {
      await dataService.dismissSuggestion?.(user.id, target.id);
      emitRecommendationsChanged('suggestion_dismissed');
      showToast(`Hidden @${target.username} from suggestions`, 'info');
    } catch (err) {
      showToast(formatFriendlyError(err, 'Unable to dismiss suggestion.'), 'error');
    } finally {
      setDismissBusy((prev) => ({ ...prev, [target.id]: false }));
    }
  };

  if (!user) return null;

  if (loading) {
    return (
      <section aria-label="Suggested people" className="liquid-surface rounded-3xl p-4 sm:p-5">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="h-4 w-36 animate-pulse rounded-full bg-[var(--hover-bg)]" />
          <div className="h-4 w-16 animate-pulse rounded-full bg-[var(--hover-bg)]" />
        </div>
        <div className="flex gap-3 overflow-hidden">
          {[0, 1, 2].map((idx) => (
            <div
              key={idx}
              className="liquid-inset h-[248px] w-[238px] shrink-0 animate-pulse rounded-3xl p-4 sm:w-[252px]"
            />
          ))}
        </div>
      </section>
    );
  }

  if (loadError) {
    return (
      <section aria-label="Suggested people" className="liquid-surface rounded-3xl p-5 text-center">
        <Sparkles className="mx-auto h-6 w-6 text-[var(--accent)]" />
        <h2 className="mt-2 font-display text-sm font-semibold text-[var(--text-primary)]">
          Suggested people
        </h2>
        <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-[var(--text-secondary)]">
          {loadError}
        </p>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          <button
            type="button"
            onClick={() => void loadRecommendations(shuffleSeed, [], false)}
            className="liquid-btn-secondary inline-flex h-8.5 items-center gap-1.5 rounded-full px-4 text-xs font-semibold"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Try again
          </button>
          <Link
            to="/explore"
            className="liquid-btn-contrast inline-flex h-8.5 items-center rounded-full px-4 text-xs font-semibold"
          >
            Open Discover
          </Link>
        </div>
      </section>
    );
  }

  if (recommendations.length === 0) {
    return (
      <section aria-label="Suggested people" className="liquid-surface rounded-3xl p-5 text-center">
        <span className="mx-auto flex h-9 w-9 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
          <Sparkles className="h-4 w-4" />
        </span>
        <h2 className="mt-2.5 font-display text-sm font-semibold text-[var(--text-primary)]">
          No new suggestions right now
        </h2>
        <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-[var(--text-secondary)]">
          Add hobbies or music tastes on your profile to get stronger Vibe Matches, or explore more people on Discover.
        </p>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          <button
            type="button"
            onClick={() => void loadRecommendations(shuffleSeed + 1, [], true)}
            disabled={refreshing}
            className="liquid-btn-secondary inline-flex h-8.5 items-center gap-1.5 rounded-full px-4 text-xs font-semibold disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <Link
            to={`/profile/${user.username}`}
            className="liquid-btn-secondary inline-flex h-8.5 items-center rounded-full px-4 text-xs font-semibold"
          >
            Edit profile
          </Link>
          <Link
            to="/explore"
            className="liquid-btn-contrast inline-flex h-8.5 items-center rounded-full px-4 text-xs font-semibold"
          >
            See All
          </Link>
        </div>
      </section>
    );
  }

  return (
    <section
      aria-label="Suggested people"
      className="liquid-surface relative rounded-3xl p-4 sm:p-5"
    >
      {/* Header */}
      <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
            <Sparkles className="h-3.5 w-3.5" />
          </span>
          <div>
            <h2 className="font-display text-sm font-semibold tracking-[-0.02em] text-[var(--text-primary)] sm:text-[15px]">
              Suggested people
            </h2>
            <p className="text-[10.5px] text-[var(--text-muted)]">
              {user.isMinor
                ? 'Friendship matches for ages 13–17 based on shared interests'
                : 'Estimated compatibility based on mutually shared profile details'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleRefresh}
            disabled={refreshing}
            aria-label="Refresh suggested people"
            className="inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)] disabled:opacity-50"
          >
            <RefreshCw className={`h-3 w-3 ${refreshing ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Refresh</span>
          </button>

          <div className="hidden items-center gap-1 sm:flex">
            <button
              type="button"
              onClick={() => handleScroll('left')}
              aria-label="Scroll suggestions left"
              className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => handleScroll('right')}
              aria-label="Scroll suggestions right"
              className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <Link
            to="/explore"
            className="inline-flex h-8 items-center rounded-full px-2.5 text-[11.5px] font-semibold text-[var(--accent)] transition-opacity hover:opacity-80 whitespace-nowrap"
          >
            See All
          </Link>
        </div>
      </div>

      {/* Horizontal Carousel */}
      <div
        ref={trackRef}
        className="flex snap-x snap-mandatory gap-3 overflow-x-auto pb-1 scroll-smooth [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {recommendations.map((rec) => {
          const { user: person, reasons, overlapPercent, compatibilityLabel } = rec;
          const isOnline = onlineUsers.has(person.id);
          const busy = Boolean(followBusy[person.id]);
          const dismissing = Boolean(dismissBusy[person.id]);
          const isConnected = Boolean(person.isFollowing || person.followRequestStatus === 'pending');
          const actionLabel =
            person.followRequestStatus === 'pending'
              ? 'Requested'
              : person.isFollowing
                ? 'Following'
                : 'Connect';
          const shortReasons = reasons.slice(0, 3);

          return (
            <article
              key={person.id}
              className="liquid-inset relative flex w-[244px] shrink-0 snap-start flex-col justify-between gap-3 rounded-3xl p-4 sm:w-[258px]"
            >
              {/* Dismiss button */}
              <button
                type="button"
                disabled={dismissing}
                onClick={() => void handleDismiss(person)}
                aria-label={`Dismiss suggestion for @${person.username}`}
                title="Dismiss"
                className="absolute right-2.5 top-2.5 flex h-7 w-7 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)] disabled:opacity-40"
              >
                <X className="h-3.5 w-3.5" />
              </button>

              {/* Top: Tappable Match % + Avatar + Identity */}
              <div className="flex flex-col items-center pt-1 text-center">
                <div className="mb-2.5 flex flex-wrap items-center justify-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setBreakdownRec(rec)}
                    aria-label={`View match breakdown for @${person.username}`}
                    className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2.5 py-1 text-[10px] font-bold tracking-wider text-[var(--accent)] uppercase transition-opacity hover:opacity-85"
                  >
                    <Sparkles className="h-2.5 w-2.5" />
                    {overlapPercent !== null ? (
                      <span className="tabular-nums">{overlapPercent}% Match</span>
                    ) : (
                      <span>{compatibilityLabel}</span>
                    )}
                  </button>
                  {rec.isNewMember && (
                    <span className="rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-[10px] font-semibold text-[var(--text-secondary)]">
                      New
                    </span>
                  )}
                </div>

                <Link
                  to={`/profile/${person.username}`}
                  className="group flex flex-col items-center focus-visible:outline-none"
                >
                  <Avatar
                    src={person.avatarUrl}
                    name={person.displayName}
                    size="lg"
                    isOnline={isOnline}
                    showPresence
                  />
                  <h3 className="mt-2.5 max-w-[190px] truncate text-sm font-semibold text-[var(--text-primary)] group-hover:text-[var(--accent)]">
                    {person.displayName}
                  </h3>
                  <p className="max-w-[190px] truncate text-[11.5px] text-[var(--text-muted)]">
                    @{person.username}
                  </p>
                </Link>
              </div>

              {/* Middle: Up to 3 genuine recommendation reasons */}
              <div className="min-h-[56px] space-y-1 text-center">
                {shortReasons.length > 0 ? (
                  <>
                    <p className="text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                      Suggested because:
                    </p>
                    {shortReasons.map((reason, idx) => (
                      <p
                        key={idx}
                        className="line-clamp-2 text-[11px] leading-snug text-[var(--text-secondary)]"
                      >
                        {reason}
                      </p>
                    ))}
                  </>
                ) : (
                  <p className="text-[11px] leading-snug text-[var(--text-muted)]">
                    In your age group — explore their profile to see what you share.
                  </p>
                )}
              </div>

              {/* Bottom: View Profile + Connect */}
              <div className="grid grid-cols-2 gap-2 pt-1">
                <Link
                  to={`/profile/${person.username}`}
                  className="liquid-btn-secondary inline-flex h-8.5 items-center justify-center rounded-full px-2 text-[11px] font-semibold whitespace-nowrap"
                >
                  View Profile
                </Link>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleFollow(person)}
                  className={`inline-flex h-8.5 items-center justify-center rounded-full px-2 text-[11px] font-semibold whitespace-nowrap transition-colors disabled:opacity-50 ${
                    isConnected ? 'liquid-btn-secondary' : 'liquid-btn-contrast'
                  }`}
                >
                  {actionLabel}
                </button>
              </div>
            </article>
          );
        })}
      </div>

      <p className="mt-3 text-center text-[10.5px] leading-relaxed text-[var(--text-muted)]">
        Match percentages are estimated compatibility indicators based on shared profile details, not a scientific guarantee.
      </p>

      {breakdownRec && (
        <MatchBreakdownModal
          open={Boolean(breakdownRec)}
          recommendation={breakdownRec}
          isOnline={onlineUsers.has(breakdownRec.user.id)}
          onClose={() => setBreakdownRec(null)}
        />
      )}
    </section>
  );
}
