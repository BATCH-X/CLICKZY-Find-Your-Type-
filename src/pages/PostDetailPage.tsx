import { ArrowLeft } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { PostCard } from '../components/PostCard.tsx';
import { SetupNotice } from '../components/SetupNotice.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { AppLayout } from '../layouts/AppLayout.tsx';
import { dataService } from '../services/data/index.ts';
import type { PostItem } from '../types/index.ts';

export function PostDetailPage() {
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [post, setPost] = useState<PostItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!slug) return;
    let active = true;
    setLoading(true);
    setError('');
    dataService
      .getPostBySlugOrId(slug, user?.id)
      .then((item) => {
        if (active) setPost(item);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Post not found.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [slug, user?.id]);

  return (
    <AppLayout>
      <div className="space-y-4">
        <Link
          to="/"
          className="inline-flex items-center gap-2 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to feed
        </Link>

        <SetupNotice />

        {loading ? (
          <div className="liquid-surface animate-pulse space-y-4 rounded-3xl p-5" aria-label="Loading post">
            <div className="flex items-center gap-3">
              <div className="h-10 w-10 rounded-full bg-[var(--hover-bg)]" />
              <div className="space-y-2">
                <div className="h-3.5 w-32 rounded-full bg-[var(--hover-bg)]" />
                <div className="h-2.5 w-20 rounded-full bg-[var(--hover-bg)]" />
              </div>
            </div>
            <div className="space-y-2">
              <div className="h-3 w-full rounded-full bg-[var(--hover-bg)]" />
              <div className="h-3 w-3/4 rounded-full bg-[var(--hover-bg)]" />
            </div>
          </div>
        ) : error || !post ? (
          <div className="liquid-surface rounded-3xl p-10 text-center">
            <h1 className="font-display text-lg font-semibold text-[var(--text-primary)]">Post unavailable</h1>
            <p className="mt-2 text-sm text-[var(--text-secondary)]">
              {error || 'This post may have been deleted.'}
            </p>
          </div>
        ) : (
          <PostCard
            post={post}
            defaultShowComments
            onPostUpdated={setPost}
            onPostDeleted={() => navigate('/')}
          />
        )}
      </div>
    </AppLayout>
  );
}
