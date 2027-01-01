import { Loader2, Users } from 'lucide-react';
import { Fragment, useCallback, useEffect, useRef, useState, type TouchEvent } from 'react';
import { Link } from 'react-router-dom';
import { PostCard } from '../components/PostCard.tsx';
import { SuggestedPeopleCarousel } from '../components/SuggestedPeopleCarousel.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { AppLayout } from '../layouts/AppLayout.tsx';
import { dataService } from '../services/data/index.ts';
import type { PostItem } from '../types/index.ts';

function FeedSkeleton() {
  return (
    <div className="space-y-4" aria-label="Loading posts">
      {[0, 1].map((idx) => (
        <div key={idx} className="liquid-surface animate-pulse rounded-3xl p-5">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-full bg-[var(--hover-bg)]" />
            <div className="space-y-2">
              <div className="h-3.5 w-32 rounded-full bg-[var(--hover-bg)]" />
              <div className="h-2.5 w-20 rounded-full bg-[var(--hover-bg)]" />
            </div>
          </div>
          <div className="mt-4 space-y-2.5">
            <div className="h-3 w-full rounded-full bg-[var(--hover-bg)]" />
            <div className="h-3 w-4/5 rounded-full bg-[var(--hover-bg)]" />
          </div>
          <div className="mt-5 flex justify-between border-t border-[var(--divider)] pt-3">
            {[0, 1, 2, 3].map((dot) => (
              <div key={dot} className="h-6 w-12 rounded-full bg-[var(--hover-bg)]" />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function dedupePosts(items: PostItem[]): PostItem[] {
  const seen = new Set<string>();
  const out: PostItem[] = [];
  for (const item of items) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      out.push(item);
    }
  }
  return out;
}

export function HomePage() {
  const { user } = useAuth();
  const [posts, setPosts] = useState<PostItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(() => new Set());
  const [mutedIds, setMutedIds] = useState<Set<string>>(() => new Set());

  const sentinelRef = useRef<HTMLDivElement>(null);
  const pullStartY = useRef<number | null>(null);
  const pullingRef = useRef(false);
  const [pullDist, setPullDist] = useState(0);

  const loadFeed = useCallback(
    async (opts?: { append?: boolean; isRefresh?: boolean }) => {
      const append = Boolean(opts?.append);
      const isRefresh = Boolean(opts?.isRefresh);
      const savedScrollY = isRefresh ? window.scrollY : 0;

      if (append) {
        setLoadingMore(true);
      } else if (isRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError('');

      try {
        let currentHidden = hiddenIds;
        let currentMuted = mutedIds;

        if (!append && user?.id) {
          const [hList, mList] = await Promise.all([
            dataService.getHiddenPostIds ? dataService.getHiddenPostIds(user.id) : Promise.resolve([]),
            dataService.getMutedUsers ? dataService.getMutedUsers(user.id) : Promise.resolve([]),
          ]);
          currentHidden = new Set(hList);
          currentMuted = new Set(mList.map((m) => m.id));
          setHiddenIds(currentHidden);
          setMutedIds(currentMuted);
        }

        if (dataService.getFeedPage) {
          const res = await dataService.getFeedPage({
            mode: 'global',
            viewerId: user?.id,
            limit: 12,
            cursor: append ? cursor : null,
            hiddenPostIds: currentHidden,
            mutedUserIds: currentMuted,
          });
          setPosts((prev) => (append ? dedupePosts([...prev, ...res.posts]) : dedupePosts(res.posts)));
          setCursor(res.nextCursor);
          setHasMore(res.hasMore);
        } else {
          const list = await dataService.getFeed({
            mode: 'global',
            viewerId: user?.id,
            limit: 25,
          });
          const filtered = list.filter(
            (p) => !currentHidden.has(p.id) && (!p.author || !currentMuted.has(p.author.id))
          );
          setPosts(dedupePosts(filtered));
          setCursor(null);
          setHasMore(false);
        }

        if (isRefresh && savedScrollY > 0) {
          window.requestAnimationFrame(() => window.scrollTo({ top: savedScrollY }));
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load posts.');
      } finally {
        setLoading(false);
        setLoadingMore(false);
        setRefreshing(false);
      }
    },
    [user, cursor, hiddenIds, mutedIds]
  );

  // Initial load
  useEffect(() => {
    setCursor(null);
    setHasMore(false);
    void loadFeed({ append: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  // Infinite scroll trigger when bottom sentinel enters viewport
  useEffect(() => {
    if (!hasMore || loading || loadingMore || !sentinelRef.current) return;
    const node = sentinelRef.current;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && hasMore && !loadingMore && !loading) {
          void loadFeed({ append: true });
        }
      },
      { rootMargin: '280px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, loading, loadingMore, loadFeed]);

  // Real-time viewer follow-state sync for Home PostCards
  useEffect(() => {
    if (!user?.id || !dataService.subscribeToMyFollowState) return;
    return dataService.subscribeToMyFollowState(user.id, ({ followingIds, pendingRequestIds }) => {
      setPosts((prev) =>
        prev.map((p) => {
          if (!p.author || p.author.id === user.id) return p;
          const isFollowing = followingIds.has(p.author.id);
          const followRequestStatus: 'none' | 'pending' =
            !isFollowing && pendingRequestIds.has(p.author.id) ? 'pending' : 'none';
          if (p.author.isFollowing === isFollowing && p.author.followRequestStatus === followRequestStatus) {
            return p;
          }
          return {
            ...p,
            author: {
              ...p.author,
              isFollowing,
              followRequestStatus,
            },
          };
        })
      );
    });
  }, [user?.id]);

  // Subtle mobile pull-to-refresh handlers
  const handleTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    if (window.scrollY <= 0 && e.touches.length === 1 && !refreshing && !loading) {
      pullStartY.current = e.touches[0].clientY;
      pullingRef.current = true;
    } else {
      pullStartY.current = null;
      pullingRef.current = false;
    }
  };

  const handleTouchMove = (e: TouchEvent<HTMLDivElement>) => {
    if (!pullingRef.current || pullStartY.current === null || refreshing) return;
    const dy = e.touches[0].clientY - pullStartY.current;
    if (dy > 6 && window.scrollY <= 0) {
      setPullDist(Math.min(72, dy * 0.45));
    } else if (dy <= 0) {
      setPullDist(0);
    }
  };

  const handleTouchEnd = () => {
    if (pullingRef.current && pullDist >= 50 && !refreshing && !loading) {
      void loadFeed({ isRefresh: true });
    }
    pullStartY.current = null;
    pullingRef.current = false;
    setPullDist(0);
  };

  const handlePostUpdated = (updated: PostItem) => {
    setPosts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
  };

  const handlePostDeleted = (postId: string) => {
    setPosts((prev) => prev.filter((p) => p.id !== postId));
  };

  const handlePostHidden = (postId: string) => {
    setHiddenIds((prev) => {
      const next = new Set(prev);
      next.add(postId);
      return next;
    });
    setPosts((prev) => prev.filter((p) => p.id !== postId));
  };

  const handleAuthorMuted = (authorId: string) => {
    setMutedIds((prev) => {
      const next = new Set(prev);
      next.add(authorId);
      return next;
    });
    setPosts((prev) => prev.filter((p) => !p.author || p.author.id !== authorId));
  };

  return (
    <AppLayout>
      <div
        className="space-y-4"
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
      >
        {/* Subtle pull-to-refresh indicator */}
        {(pullDist > 8 || refreshing) && (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center justify-center transition-all duration-150"
            style={{ height: refreshing ? 36 : Math.max(20, Math.round(pullDist * 0.65)) }}
          >
            <span className="liquid-inset inline-flex items-center gap-2 rounded-full px-3 py-1 text-[11px] font-medium text-[var(--text-secondary)]">
              <Loader2 className={`h-3.5 w-3.5 text-[var(--accent)] ${refreshing ? 'animate-spin' : ''}`} />
              {refreshing ? 'Refreshing...' : pullDist >= 50 ? 'Release to refresh' : 'Pull to refresh'}
            </span>
          </div>
        )}

        {/* Home content: Posts + Suggested People only */}
        {loading ? (
          <FeedSkeleton />
        ) : error ? (
          <div className="liquid-surface rounded-3xl p-8 text-center">
            <p className="text-sm text-[var(--danger)]">{error}</p>
            <button
              type="button"
              onClick={() => void loadFeed({ isRefresh: true })}
              className="liquid-btn-secondary mt-4 inline-flex h-9 items-center rounded-full px-4 text-xs font-medium"
            >
              Try again
            </button>
          </div>
        ) : posts.length === 0 ? (
          <div className="space-y-4">
            <div className="liquid-surface rounded-3xl px-6 py-14 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
                <Users className="h-6 w-6" />
              </div>
              <h2 className="mt-4 font-display text-lg font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
                No posts yet
              </h2>
              <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-[var(--text-secondary)]">
                Follow people on Discover or create your first post to get started.
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-3">
                <Link
                  to="/create"
                  className="liquid-btn-primary inline-flex h-10 items-center rounded-full px-5 text-xs font-semibold"
                >
                  Create post
                </Link>
                <Link
                  to="/explore"
                  className="liquid-btn-secondary inline-flex h-10 items-center rounded-full px-5 text-xs font-medium"
                >
                  Discover people
                </Link>
              </div>
            </div>
            {user && <SuggestedPeopleCarousel />}
          </div>
        ) : (
          <div className="space-y-4">
            {posts.map((post, idx) => (
              <Fragment key={post.id}>
                <PostCard
                  post={post}
                  showFollowButton
                  onPostUpdated={handlePostUpdated}
                  onPostDeleted={handlePostDeleted}
                  onPostHidden={handlePostHidden}
                  onAuthorMuted={handleAuthorMuted}
                />
                {user && ((posts.length >= 2 && idx === 1) || (posts.length === 1 && idx === 0)) && (
                  <SuggestedPeopleCarousel />
                )}
              </Fragment>
            ))}

            {hasMore && (
              <div ref={sentinelRef} className="flex justify-center py-3">
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={() => void loadFeed({ append: true })}
                  className="liquid-btn-secondary inline-flex h-10 items-center gap-2 rounded-full px-5 text-xs font-semibold disabled:opacity-60"
                >
                  {loadingMore && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {loadingMore ? 'Loading more...' : 'Load more'}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </AppLayout>
  );
}
