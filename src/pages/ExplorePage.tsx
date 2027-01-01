import { Lock, MapPin, RotateCcw, Ruler, Search, Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Avatar } from '../components/Avatar.tsx';
import { CompatibilitySuggestionCard } from '../components/CompatibilitySuggestionCard.tsx';
import { useToast } from '../components/Toast.tsx';
import { cmToFeetInches } from '../constants/profileOptions.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { useFilters } from '../context/FilterContext.tsx';
import { useSocket } from '../context/SocketContext.tsx';
import { AppLayout } from '../layouts/AppLayout.tsx';
import { dataService } from '../services/data/index.ts';
import type { DiscoverUsersResponse } from '../services/data/types.ts';
import type { ConnectionRecommendation, UserProfile } from '../types/index.ts';
import { formatFriendlyError } from '../utils/formatError.ts';
import { emitRecommendationsChanged, subscribeRecommendationsChanged } from '../utils/recommendationEvents.ts';

function formatHeightRangeChip(minCm: number | null, maxCm: number | null, unit: 'cm' | 'ft_in' = 'cm'): string {
  const fmt = (cm: number) => {
    if (unit === 'ft_in') {
      const { feet, inches } = cmToFeetInches(cm);
      return `${feet}'${inches}"`;
    }
    return `${cm} cm`;
  };
  if (minCm !== null && maxCm !== null) return `Height ${fmt(minCm)}–${fmt(maxCm)}`;
  if (minCm !== null) return `Height ${fmt(minCm)}+`;
  if (maxCm !== null) return `Height up to ${fmt(maxCm)}`;
  return '';
}

function PeopleSkeleton() {
  return (
    <div className="grid gap-3 sm:grid-cols-2" aria-label="Loading people">
      {[0, 1, 2, 3].map((idx) => (
        <div key={idx} className="liquid-surface animate-pulse space-y-3 rounded-3xl p-4">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-full bg-[var(--hover-bg)]" />
            <div className="space-y-1.5">
              <div className="h-3.5 w-24 rounded-full bg-[var(--hover-bg)]" />
              <div className="h-2.5 w-16 rounded-full bg-[var(--hover-bg)]" />
            </div>
          </div>
          <div className="h-3 w-full rounded-full bg-[var(--hover-bg)]" />
        </div>
      ))}
    </div>
  );
}

interface FilteredPersonRow {
  user: UserProfile;
  matchScore?: number;
  matchedHobbies?: string[];
  matchedMusicTaste?: string[];
  matchedCountry?: boolean;
}

export function ExplorePage() {
  const { user, health } = useAuth();
  const {
    isFilterUnlocked,
    activeFilters,
    hasActiveFilters,
    resetFilters,
  } = useFilters();
  const { onlineUsers, watchPresence } = useSocket();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const [query, setQuery] = useState(searchParams.get('q') || '');
  const [suggestions, setSuggestions] = useState<ConnectionRecommendation[]>([]);
  const [filteredRows, setFilteredRows] = useState<FilteredPersonRow[]>([]);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(false);
  const [followBusy, setFollowBusy] = useState<Record<string, boolean>>({});
  const [dismissBusy, setDismissBusy] = useState<Record<string, boolean>>({});
  const [lifestyleServerFiltered, setLifestyleServerFiltered] = useState(true);
  const [heightServerFiltered, setHeightServerFiltered] = useState(true);
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    const q = searchParams.get('q');
    if (q !== null) setQuery(q);
  }, [searchParams]);

  useEffect(() => {
    const ids = new Set<string>();
    suggestions.forEach((rec) => ids.add(rec.user.id));
    filteredRows.forEach((row) => ids.add(row.user.id));
    if (ids.size === 0) return;
    const unsubs = Array.from(ids).map((id) => watchPresence(id));
    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [suggestions, filteredRows, watchPresence]);

  // Refresh suggestions whenever interests, visibility, or dismissals change
  useEffect(() => {
    return subscribeRecommendationsChanged(() => {
      setRevision((r) => r + 1);
    });
  }, []);

  // Automatically refresh Discover when a genuine new member joins the same age cohort
  useEffect(() => {
    if (!user?.id || typeof user.isMinor !== 'boolean' || !dataService.subscribeToNewCohortMembers) {
      return;
    }
    return dataService.subscribeToNewCohortMembers(user.id, user.isMinor, () => {
      setRevision((r) => r + 1);
    });
  }, [user?.id, user?.isMinor]);

  const usingActiveFilters = Boolean(hasActiveFilters && isFilterUnlocked && user && dataService.discoverUsers);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setLoadError('');
      try {
        const trimmed = query.trim();

        if (usingActiveFilters && user && dataService.discoverUsers) {
          const response: DiscoverUsersResponse = await dataService.discoverUsers(user, {
            ...activeFilters,
            searchQuery: trimmed,
          });
          if (active) {
            setLifestyleServerFiltered(response.lifestyleServerFiltered);
            setHeightServerFiltered(response.heightServerFiltered);
            setFilteredRows(
              response.results.map((r) => ({
                user: r.user,
                matchScore: r.matchScore,
                matchedHobbies: r.matchedHobbies,
                matchedMusicTaste: r.matchedMusicTaste,
                matchedCountry: r.matchedCountry,
              }))
            );
            setSuggestions([]);
          }
          return;
        }

        setLifestyleServerFiltered(true);
        setHeightServerFiltered(true);
        setFilteredRows([]);

        if (user && dataService.discoverConnections) {
          const recs = await dataService.discoverConnections(user, {
            searchQuery: trimmed,
            limit: 24,
            shuffleSeed: 0,
          });
          if (active) setSuggestions(recs);
        } else {
          const list = await dataService.searchUsers(trimmed, user?.id);
          if (active) {
            setSuggestions(
              list.map((u) => ({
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
                compatibilityLabel: 'Suggested',
                overlapPercent: null,
                comparedDimensions: 0,
              }))
            );
          }
        }
      } catch (err) {
        if (active) {
          setSuggestions([]);
          setFilteredRows([]);
          const msg = formatFriendlyError(err, 'Unable to load suggestions right now.');
          setLoadError(msg);
          if (usingActiveFilters && err instanceof Error) {
            showToast(msg, 'error');
          }
        }
      } finally {
        if (active) setLoading(false);
      }
    }, 200);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [query, user, activeFilters, usingActiveFilters, revision, showToast]);

  // Real-time follow-state sync
  useEffect(() => {
    if (!user?.id || !dataService.subscribeToMyFollowState) return;
    return dataService.subscribeToMyFollowState(user.id, ({ followingIds, pendingRequestIds }) => {
      setSuggestions((prev) =>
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
      setFilteredRows((prev) =>
        prev.map((row) => {
          if (row.user.isSelf || row.user.id === user.id) return row;
          const isFollowing = followingIds.has(row.user.id);
          const followRequestStatus: 'none' | 'pending' =
            !isFollowing && pendingRequestIds.has(row.user.id) ? 'pending' : 'none';
          if (row.user.isFollowing === isFollowing && row.user.followRequestStatus === followRequestStatus) {
            return row;
          }
          return { ...row, user: { ...row.user, isFollowing, followRequestStatus } };
        })
      );
    });
  }, [user?.id]);

  const handleFollow = async (target: UserProfile) => {
    if (!user) {
      navigate('/welcome');
      return;
    }
    if (followBusy[target.id]) return;
    setFollowBusy((prev) => ({ ...prev, [target.id]: true }));
    try {
      const res = await dataService.toggleFollow(user, target.id, target.isPrivate);
      setSuggestions((prev) =>
        prev.map((rec) =>
          rec.user.id === target.id
            ? {
                ...rec,
                user: {
                  ...rec.user,
                  isFollowing: res.isFollowing,
                  followersCount: res.followersCount,
                  followRequestStatus: res.requestStatus || 'none',
                },
              }
            : rec
        )
      );
      setFilteredRows((prev) =>
        prev.map((row) =>
          row.user.id === target.id
            ? {
                ...row,
                user: {
                  ...row.user,
                  isFollowing: res.isFollowing,
                  followersCount: res.followersCount,
                  followRequestStatus: res.requestStatus || 'none',
                },
              }
            : row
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
      showToast(formatFriendlyError(err, 'Unable to update follow state.'), 'error');
    } finally {
      setFollowBusy((prev) => ({ ...prev, [target.id]: false }));
    }
  };

  const handleDismiss = async (target: UserProfile) => {
    if (!user || dismissBusy[target.id]) return;
    setDismissBusy((prev) => ({ ...prev, [target.id]: true }));
    setSuggestions((prev) => prev.filter((r) => r.user.id !== target.id));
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

  const dbOffline = health?.database !== 'connected' && health?.database !== 'firebase-active';

  return (
    <AppLayout>
      <div className="space-y-5">
        {/* 1. Search */}
        <div className="liquid-input flex h-11 items-center gap-2.5 rounded-full px-4">
          <Search className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by username or display name"
            aria-label="Search people"
            className="w-full bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
          />
        </div>

        {/* Active filter summary (shown only when Manual or AI filters are applied) */}
        {usingActiveFilters && (
          <div className="liquid-surface flex flex-col gap-2.5 rounded-2xl p-3.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="font-semibold text-[var(--text-primary)]">
                Filters ({filteredRows.length} {filteredRows.length === 1 ? 'match' : 'matches'}):
              </span>
              {activeFilters.countries.map((c) => (
                <span
                  key={`c-${c}`}
                  className="rounded-full bg-[var(--surface-subtle)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]"
                >
                  {c}
                </span>
              ))}
              {(activeFilters.ageMin !== null || activeFilters.ageMax !== null) && (
                <span className="rounded-full bg-[var(--surface-subtle)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)] tabular-nums">
                  Age {activeFilters.ageMin ?? (user?.isMinor ? 13 : 18)}–
                  {activeFilters.ageMax ?? (user?.isMinor ? 17 : 100)}
                </span>
              )}
              {!user?.isMinor && (activeFilters.heightMinCm !== null || activeFilters.heightMaxCm !== null) && (
                <span className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-subtle)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)] tabular-nums">
                  <Ruler className="h-2.5 w-2.5" />
                  {formatHeightRangeChip(activeFilters.heightMinCm, activeFilters.heightMaxCm, activeFilters.heightUnit)}
                  {!heightServerFiltered && ' (private)'}
                </span>
              )}
              {activeFilters.hobbies.map((h) => (
                <span
                  key={`h-${h}`}
                  className="rounded-full bg-[var(--surface-subtle)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]"
                >
                  {h}
                </span>
              ))}
              {activeFilters.musicTaste.map((m) => (
                <span
                  key={`m-${m}`}
                  className="rounded-full bg-[var(--surface-subtle)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]"
                >
                  {m}
                </span>
              ))}
              {activeFilters.lifestylePreferences.length > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-subtle)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
                  <Lock className="h-2.5 w-2.5" />
                  {activeFilters.lifestylePreferences.length} lifestyle{' '}
                  {activeFilters.lifestylePreferences.length === 1 ? 'pref' : 'prefs'}
                  {!lifestyleServerFiltered && ' (private)'}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex shrink-0 items-center gap-1.5 self-start rounded-full px-2.5 py-1 text-xs font-medium text-[var(--text-muted)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)] sm:self-center"
            >
              <RotateCcw className="h-3 w-3" />
              Reset
            </button>
          </div>
        )}

        {/* 2. Suggested People / Filtered Results */}
        {loading ? (
          <PeopleSkeleton />
        ) : usingActiveFilters ? (
          filteredRows.length === 0 ? (
            <div className="liquid-surface rounded-3xl px-6 py-12 text-center">
              <Sparkles className="mx-auto h-7 w-7 text-[var(--accent)]" />
              <p className="mt-3 text-sm font-medium text-[var(--text-primary)]">
                {dbOffline ? 'Database is currently unavailable.' : 'No people match your filters right now.'}
              </p>
              {!dbOffline && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="liquid-btn-secondary mt-4 inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-xs font-semibold"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reset Filters
                </button>
              )}
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {filteredRows.map((row) => {
                const person = row.user;
                const isOnline = onlineUsers.has(person.id);
                const reasonParts: string[] = [];
                if (row.matchedHobbies && row.matchedHobbies.length > 0) {
                  reasonParts.push(`Shares ${row.matchedHobbies.slice(0, 2).join(', ')}`);
                }
                if (row.matchedMusicTaste && row.matchedMusicTaste.length > 0) {
                  reasonParts.push(`Music: ${row.matchedMusicTaste.slice(0, 2).join(', ')}`);
                }
                if (row.matchedCountry && person.country) {
                  reasonParts.push(`In ${person.country}`);
                }

                return (
                  <div key={person.id} className="liquid-surface flex flex-col justify-between gap-3 rounded-3xl p-4">
                    <div className="flex items-start justify-between gap-3">
                      <Link to={`/profile/${person.username}`} className="group flex min-w-0 items-center gap-3">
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
                          <p className="truncate text-xs text-[var(--text-muted)]">@{person.username}</p>
                        </div>
                      </Link>
                      {!person.isSelf && (
                        <button
                          type="button"
                          disabled={Boolean(followBusy[person.id])}
                          onClick={() => void handleFollow(person)}
                          className={`min-w-[82px] shrink-0 rounded-full px-3.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors disabled:opacity-50 ${
                            person.isFollowing || person.followRequestStatus === 'pending'
                              ? 'liquid-btn-secondary'
                              : 'liquid-btn-contrast'
                          }`}
                        >
                          {person.followRequestStatus === 'pending'
                            ? 'Requested'
                            : person.isFollowing
                              ? 'Following'
                              : 'Follow'}
                        </button>
                      )}
                    </div>

                    {person.country && (
                      <p className="inline-flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                        <MapPin className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                        {person.country}
                      </p>
                    )}

                    {reasonParts.length > 0 && (
                      <p className="flex items-start gap-1.5 text-xs text-[var(--text-secondary)]">
                        <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                        <span>{reasonParts.join(' · ')}</span>
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )
        ) : loadError ? (
          <div className="liquid-surface rounded-3xl px-6 py-12 text-center">
            <Sparkles className="mx-auto h-7 w-7 text-[var(--accent)]" />
            <p className="mt-3 text-sm font-medium text-[var(--text-primary)]">{loadError}</p>
            <button
              type="button"
              onClick={() => setRevision((r) => r + 1)}
              className="liquid-btn-secondary mt-4 inline-flex h-9 items-center rounded-full px-4 text-xs font-semibold"
            >
              Try again
            </button>
          </div>
        ) : suggestions.length === 0 ? (
          <div className="liquid-surface rounded-3xl px-6 py-12 text-center">
            <Sparkles className="mx-auto h-7 w-7 text-[var(--accent)]" />
            <p className="mt-3 text-sm font-medium text-[var(--text-primary)]">
              {dbOffline
                ? 'Database is currently unavailable.'
                : query.trim()
                  ? 'No matching people found.'
                  : 'No new suggestions right now.'}
            </p>
            {!dbOffline && !query.trim() && user && (
              <p className="mx-auto mt-1.5 max-w-sm text-xs text-[var(--text-secondary)]">
                Add hobbies or music tastes on your profile to see stronger compatibility matches as more members join.
              </p>
            )}
          </div>
        ) : (
          (() => {
            const isSearching = Boolean(query.trim());
            const newlyJoined = isSearching ? [] : suggestions.filter((rec) => rec.isNewMember);
            const newlyJoinedIds = new Set(newlyJoined.map((rec) => rec.user.id));
            const restSuggestions = isSearching
              ? suggestions
              : suggestions.filter((rec) => !newlyJoinedIds.has(rec.user.id));

            return (
              <div className="space-y-5">
                {newlyJoined.length > 0 && (
                  <section aria-label="Newly joined members" className="space-y-2.5">
                    <div className="flex items-center justify-between px-1">
                      <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                        Newly joined
                      </h2>
                      <span className="text-[11px] text-[var(--text-muted)]">
                        {newlyJoined.length} {newlyJoined.length === 1 ? 'member' : 'members'}
                      </span>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      {newlyJoined.map((rec) => (
                        <CompatibilitySuggestionCard
                          key={rec.user.id}
                          recommendation={rec}
                          isOnline={onlineUsers.has(rec.user.id)}
                          busy={Boolean(followBusy[rec.user.id])}
                          dismissBusy={Boolean(dismissBusy[rec.user.id])}
                          actionLabel="Connect"
                          onFollow={(person) => void handleFollow(person)}
                          onDismiss={(person) => void handleDismiss(person)}
                        />
                      ))}
                    </div>
                  </section>
                )}

                {restSuggestions.length > 0 && (
                  <section aria-label="Suggested people" className="space-y-2.5">
                    {!isSearching && newlyJoined.length > 0 && (
                      <h2 className="px-1 font-display text-sm font-semibold text-[var(--text-primary)]">
                        Suggested people
                      </h2>
                    )}
                    <div className="grid gap-3 sm:grid-cols-2">
                      {restSuggestions.map((rec) => (
                        <CompatibilitySuggestionCard
                          key={rec.user.id}
                          recommendation={rec}
                          isOnline={onlineUsers.has(rec.user.id)}
                          busy={Boolean(followBusy[rec.user.id])}
                          dismissBusy={Boolean(dismissBusy[rec.user.id])}
                          actionLabel="Connect"
                          onFollow={(person) => void handleFollow(person)}
                          onDismiss={(person) => void handleDismiss(person)}
                        />
                      ))}
                    </div>
                  </section>
                )}

                <p className="px-1 text-center text-[10.5px] text-[var(--text-muted)]">
                  Match percentages are estimated compatibility indicators based on shared profile details, not a scientific guarantee.
                </p>
              </div>
            );
          })()
        )}
      </div>
    </AppLayout>
  );
}
