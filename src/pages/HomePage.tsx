import { Users } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { PostCard } from '../components/PostCard.tsx';
import { PostComposer } from '../components/PostComposer.tsx';
import { SetupNotice } from '../components/SetupNotice.tsx';
import { StoriesBar } from '../components/StoriesBar.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { AppLayout } from '../layouts/AppLayout.tsx';
import { dataService } from '../services/data/index.ts';
import type { PostItem } from '../types/index.ts';

function FeedSkeleton() {
  return (
    <div className="space-y-4" aria-label="Loading feed">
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

export function HomePage() {
  const { user } = useAuth();
  const [mode, setMode] = useState<'global' | 'following'>('global');
  const [posts, setPosts] = useState<PostItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const fetchPosts = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const targetMode = mode === 'following' && !user ? 'global' : mode;
      const list = await dataService.getFeed({ mode: targetMode, viewerId: user?.id, limit: 25 });
      setPosts(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load posts.');
    } finally {
      setLoading(false);
    }
  }, [mode, user]);

  useEffect(() => {
    fetchPosts();
  }, [fetchPosts]);

  const handlePostCreated = (post: PostItem) => {
    setPosts((prev) => [post, ...prev]);
  };

  const handlePostUpdated = (updated: PostItem) => {
    setPosts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
  };

  const handlePostDeleted = (postId: string) => {
    setPosts((prev) => prev.filter((p) => p.id !== postId));
  };

  return (
    <AppLayout>
      <div className="space-y-5">
        <SetupNotice />

        <StoriesBar />

        {user && <PostComposer compact onPostCreated={handlePostCreated} />}

        {/* Feed Mode Selector */}
        <div className="flex items-center justify-between gap-4 border-b border-[var(--divider)] pb-3">
          <h1 className="font-display text-lg font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
            Feed
          </h1>
          <div className="liquid-segmented flex items-center gap-1 rounded-full p-1">
            <button
              type="button"
              onClick={() => setMode('global')}
              className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-all whitespace-nowrap ${
                mode === 'global'
                  ? 'liquid-segmented-active'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              For everyone
            </button>
            <button
              type="button"
              onClick={() => setMode('following')}
              className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-all whitespace-nowrap ${
                mode === 'following'
                  ? 'liquid-segmented-active'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Following
            </button>
          </div>
        </div>

        {/* Feed Content */}
        {loading ? (
          <FeedSkeleton />
        ) : error ? (
          <div className="liquid-surface rounded-3xl p-8 text-center">
            <p className="text-sm text-[var(--danger)]">{error}</p>
            <button
              type="button"
              onClick={fetchPosts}
              className="liquid-btn-secondary mt-4 inline-flex h-9 items-center rounded-full px-4 text-xs font-medium"
            >
              Try again
            </button>
          </div>
        ) : posts.length === 0 ? (
          <div className="liquid-surface rounded-3xl px-6 py-14 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
              <Users className="h-6 w-6" />
            </div>
            <h2 className="mt-4 font-display text-lg font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
              {mode === 'following' ? 'Your following feed is quiet' : 'No posts yet'}
            </h2>
            <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-[var(--text-secondary)]">
              {mode === 'following'
                ? 'Follow a few people on Explore to see their updates right here.'
                : 'Be the first to share a story, photo, or moment with CLICKSY.'}
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-3">
              <Link
                to="/create"
                className="liquid-btn-primary inline-flex h-10 items-center rounded-full px-5 text-xs font-semibold"
              >
                Create first post
              </Link>
              <Link
                to="/explore"
                className="liquid-btn-secondary inline-flex h-10 items-center rounded-full px-5 text-xs font-medium"
              >
                Explore people
              </Link>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {posts.map((post) => (
              <PostCard
                key={post.id}
                post={post}
                showFollowButton={mode === 'global'}
                onPostUpdated={handlePostUpdated}
                onPostDeleted={handlePostDeleted}
              />
            ))}
          </div>
        )}
      </div>
    </AppLayout>
  );
}
