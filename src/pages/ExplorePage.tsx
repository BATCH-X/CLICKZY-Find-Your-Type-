import { Compass, Lock, MapPin, RotateCcw, Ruler, Search, SlidersHorizontal } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Avatar } from '../components/Avatar.tsx';
import { PostCard } from '../components/PostCard.tsx';
import { SetupNotice } from '../components/SetupNotice.tsx';
import { useToast } from '../components/Toast.tsx';
import { cmToFeetInches } from '../constants/profileOptions.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { useFilters } from '../context/FilterContext.tsx';
import { useSocket } from '../context/SocketContext.tsx';
import { AppLayout } from '../layouts/AppLayout.tsx';
import { dataService } from '../services/data/index.ts';
import type { DiscoverUsersResponse } from '../services/data/types.ts';
import type { PostItem, UserProfile } from '../types/index.ts';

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

function ExploreSkeleton({ tab }: { tab: 'people' | 'posts' }) {
  if (tab === 'people') {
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
  return (
    <div className="space-y-4" aria-label="Loading posts">
      {[0, 1].map((idx) => (
        <div key={idx} className="liquid-surface animate-pulse space-y-3 rounded-3xl p-5">
          <div className="h-3.5 w-32 rounded-full bg-[var(--hover-bg)]" />
          <div className="h-3 w-4/5 rounded-full bg-[var(--hover-bg)]" />
        </div>
      ))}
    </div>
  );
}

interface DisplayPersonRow {
  user: UserProfile;
  matchScore?: number;
  matchedHobbies?: string[];
  matchedMusicTaste?: string[];
  matchedCountry?: boolean;
  matchedLifestyleCount?: number;
}

export function ExplorePage() {
  const { user, health } = useAuth();
  const {
    completion,
    isFilterUnlocked,
    activeFilters,
    hasActiveFilters,
    activeGroupCount,
    openFilterTrigger,
    resetFilters,
  } = useFilters();
  const { onlineUsers } = useSocket();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const initialQuery = searchParams.get('q') || '';

  const [tab, setTab] = useState<'people' | 'posts'>(initialQuery.startsWith('#') ? 'posts' : 'people');
  const [query, setQuery] = useState(initialQuery);
  const [peopleRows, setPeopleRows] = useState<DisplayPersonRow[]>([]);
  const [lifestyleServerFiltered, setLifestyleServerFiltered] = useState(true);
  const [heightServerFiltered, setHeightServerFiltered] = useState(true);
  const [posts, setPosts] = useState<PostItem[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const q = searchParams.get('q');
    if (q !== null) {
      setQuery(q);
      if (q.startsWith('#')) setTab('posts');
    }
  }, [searchParams]);

  // Automatically switch to People tab when discovery filters are applied
  useEffect(() => {
    if (hasActiveFilters) {
      setTab('people');
    }
  }, [hasActiveFilters]);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        if (tab === 'people') {
          if (hasActiveFilters && isFilterUnlocked && user && dataService.discoverUsers) {
            const response: DiscoverUsersResponse = await dataService.discoverUsers(user, {
              ...activeFilters,
              searchQuery: query.trim(),
            });
            if (active) {
              setLifestyleServerFiltered(response.lifestyleServerFiltered);
              setHeightServerFiltered(response.heightServerFiltered);
              setPeopleRows(
                response.results.map((r) => ({
                  user: r.user,
                  matchScore: r.matchScore,
                  matchedHobbies: r.matchedHobbies,
                  matchedMusicTaste: r.matchedMusicTaste,
                  matchedCountry: r.matchedCountry,
                  matchedLifestyleCount: r.matchedLifestyleCount,
                }))
              );
            }
          } else {
            const list = await dataService.searchUsers(query.trim(), user?.id);
            if (active) {
              setLifestyleServerFiltered(true);
              setHeightServerFiltered(true);
              setPeopleRows(list.map((u) => ({ user: u })));
            }
          }
        } else {
          const list = await dataService.getFeed({
            mode: 'global',
            query: query.trim(),
            viewerId: user?.id,
            limit: 30,
          });
          if (active) setPosts(list);
        }
      } catch (err) {
        if (active) {
          setPeopleRows([]);
          setPosts([]);
          if (hasActiveFilters && err instanceof Error) {
            showToast(err.message, 'error');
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
  }, [tab, query, user, activeFilters, hasActiveFilters, isFilterUnlocked, showToast]);

  const handleFollow = async (target: UserProfile) => {
    if (!user) {
      navigate('/login');
      return;
    }
    try {
      const res = await dataService.toggleFollow(user, target.id, target.isPrivate);
      setPeopleRows((prev) =>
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
      showToast(err instanceof Error ? err.message : 'Unable to update follow state.', 'error');
    }
  };

  return (
    <AppLayout>
      <div className="space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
              Explore
            </h1>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              Discover genuine people and posts across CLICKSY.
            </p>
          </div>
          {user && (
            <button
              type="button"
              onClick={openFilterTrigger}
              className={`inline-flex h-9 items-center gap-2 rounded-full px-3.5 text-xs font-semibold transition-colors ${
                isFilterUnlocked
                  ? hasActiveFilters
                    ? 'liquid-btn-contrast'
                    : 'liquid-btn-secondary'
                  : 'liquid-btn-secondary text-[var(--text-muted)]'
              }`}
            >
              {isFilterUnlocked ? (
                <SlidersHorizontal className="h-3.5 w-3.5" />
              ) : (
                <Lock className="h-3.5 w-3.5" />
              )}
              <span>
                {isFilterUnlocked
                  ? activeGroupCount > 0
                    ? `Filters (${activeGroupCount})`
                    : 'Filters'
                  : `Filters · ${completion.percentage}%`}
              </span>
            </button>
          )}
        </div>

        <SetupNotice />

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="liquid-input flex h-11 flex-1 items-center gap-2.5 rounded-full px-4">
            <Search className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                tab === 'people'
                  ? 'Search members by name, username, country, or hobby'
                  : 'Search posts by caption'
              }
              aria-label="Search CLICKSY"
              className="w-full bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
            />
          </div>

          <div className="liquid-segmented flex w-fit shrink-0 items-center gap-1 rounded-full p-1">
            <button
              type="button"
              onClick={() => setTab('people')}
              className={`rounded-full px-4 py-1.5 text-xs font-semibold transition-all whitespace-nowrap ${
                tab === 'people'
                  ? 'liquid-segmented-active'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              People
            </button>
            <button
              type="button"
              onClick={() => setTab('posts')}
              className={`rounded-full px-4 py-1.5 text-xs font-semibold transition-all whitespace-nowrap ${
                tab === 'posts'
                  ? 'liquid-segmented-active'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Posts
            </button>
          </div>
        </div>

        {/* Active Discovery Filter Summary */}
        {tab === 'people' && hasActiveFilters && isFilterUnlocked && (
          <div className="liquid-surface flex flex-col gap-2.5 rounded-2xl p-3.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="font-semibold text-[var(--text-primary)]">
                Active filters ({peopleRows.length} {peopleRows.length === 1 ? 'match' : 'matches'}):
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

        {tab === 'people' &&
          hasActiveFilters &&
          ((activeFilters.lifestylePreferences.length > 0 && !lifestyleServerFiltered) ||
            ((activeFilters.heightMinCm !== null || activeFilters.heightMaxCm !== null) &&
              !heightServerFiltered)) && (
            <p className="rounded-2xl border border-[var(--divider)] bg-[var(--surface-subtle)] px-3.5 py-2.5 text-[11px] text-[var(--text-secondary)]">
              Height and lifestyle preferences stay strictly private and cannot be read by other browsers in Firestore
              client mode. Exact heights are never shown on discovery cards or used to rank users. Results above match
              using public country, age range, hobbies, and music taste.
            </p>
          )}

        {loading ? (
          <ExploreSkeleton tab={tab} />
        ) : tab === 'people' ? (
          peopleRows.length === 0 ? (
            <div className="liquid-surface rounded-3xl px-6 py-12 text-center">
              <Compass className="mx-auto h-7 w-7 text-[var(--accent)]" />
              <p className="mt-3 text-sm font-medium text-[var(--text-primary)]">
                {health?.database !== 'connected' && health?.database !== 'firebase-active'
                  ? 'Database is currently unavailable.'
                  : hasActiveFilters
                    ? 'No members match your selected filters right now.'
                    : 'No matching members found.'}
              </p>
              {hasActiveFilters && (
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={openFilterTrigger}
                    className="liquid-btn-secondary inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-xs font-medium"
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                    Adjust Filters
                  </button>
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="liquid-btn-contrast inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-xs font-semibold"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Reset Filters
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {peopleRows.map((row) => {
                const person = row.user;
                const isOnline = onlineUsers.has(person.id) || person.isOnline;
                const displayTags = [
                  ...(row.matchedHobbies && row.matchedHobbies.length > 0
                    ? row.matchedHobbies
                    : (person.hobbies || []).slice(0, 2)),
                  ...(row.matchedMusicTaste && row.matchedMusicTaste.length > 0
                    ? row.matchedMusicTaste
                    : (person.musicTaste || []).slice(0, 2)),
                ].slice(0, 4);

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
                              <span className="ml-1 font-normal text-[var(--text-secondary)]">
                                {person.age}
                              </span>
                            )}
                          </p>
                          <p className="truncate text-xs text-[var(--text-muted)]">@{person.username}</p>
                        </div>
                      </Link>
                      {!person.isSelf && (
                        <button
                          type="button"
                          onClick={() => handleFollow(person)}
                          className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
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

                    {person.bio && (
                      <p className="line-clamp-2 text-xs leading-relaxed text-[var(--text-secondary)]">
                        {person.bio}
                      </p>
                    )}

                    {displayTags.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {displayTags.map((tag) => (
                          <span
                            key={tag}
                            className="rounded-full border border-[var(--divider)] bg-[var(--surface-subtle)] px-2.5 py-0.5 text-[11px] text-[var(--text-secondary)]"
                          >
                            {tag}
                          </span>
                        ))}
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-muted)] tabular-nums">
                      <div className="flex items-center gap-2">
                        <span>{person.followersCount} followers</span>
                        <span aria-hidden="true">·</span>
                        <span>{person.postsCount} posts</span>
                      </div>
                      {typeof row.matchScore === 'number' && row.matchScore > 0 && (
                        <span className="font-medium text-[var(--text-secondary)]">
                          {row.matchScore} {row.matchScore === 1 ? 'match' : 'matches'}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : posts.length === 0 ? (
          <div className="liquid-surface rounded-3xl px-6 py-12 text-center">
            <Compass className="mx-auto h-7 w-7 text-[var(--accent)]" />
            <p className="mt-3 text-sm font-medium text-[var(--text-primary)]">
              {health?.database !== 'connected' && health?.database !== 'firebase-active'
                ? 'Database is currently unavailable.'
                : 'No matching posts found.'}
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {posts.map((post) => (
              <PostCard
                key={post.id}
                post={post}
                onPostUpdated={(u) => setPosts((prev) => prev.map((p) => (p.id === u.id ? u : p)))}
                onPostDeleted={(id) => setPosts((prev) => prev.filter((p) => p.id !== id))}
              />
            ))}
          </div>
        )}
      </div>
    </AppLayout>
  );
}
