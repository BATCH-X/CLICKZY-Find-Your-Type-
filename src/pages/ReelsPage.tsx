import { formatDistanceToNow } from 'date-fns';
import {
  Bookmark,
  Clapperboard,
  Heart,
  Loader2,
  MessageCircle,
  Pause,
  Play,
  Plus,
  Send,
  Share2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';
import { Avatar } from '../components/Avatar.tsx';
import { ShareModal } from '../components/ShareModal.tsx';
import { useToast } from '../components/Toast.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { AppLayout } from '../layouts/AppLayout.tsx';
import { isSafeMediaUrl } from '../services/api.ts';
import { dataService } from '../services/data/index.ts';
import { getStorageStatus, type StorageStatusInfo } from '../services/media/mediaService.ts';
import type { CommentItem, PostItem } from '../types/index.ts';
import { formatFriendlyError } from '../utils/formatError.ts';

function renderCaptionWithLinks(text: string): ReactNode[] {
  const parts = text.split(/(#[a-zA-Z0-9_]{2,28}|@[a-zA-Z0-9_]{3,24})/g);
  return parts.map((part, idx) => {
    if (part.startsWith('#') && part.length > 2) {
      return (
        <Link
          key={idx}
          to={`/explore?q=${encodeURIComponent(part)}`}
          className="font-semibold text-white underline-offset-2 hover:underline"
        >
          {part}
        </Link>
      );
    }
    if (part.startsWith('@') && part.length > 3) {
      return (
        <Link
          key={idx}
          to={`/profile/${part.slice(1).toLowerCase()}`}
          className="font-semibold text-white underline-offset-2 hover:underline"
        >
          {part}
        </Link>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

interface ReelSlideProps {
  post: PostItem;
  isActive: boolean;
  muted: boolean;
  onToggleMute: () => void;
  onUpdatePost: (updated: PostItem) => void;
  onOpenComments: (post: PostItem) => void;
  onOpenShare: (post: PostItem) => void;
}

function ReelSlide({
  post,
  isActive,
  muted,
  onToggleMute,
  onUpdatePost,
  onOpenComments,
  onOpenShare,
}: ReelSlideProps) {
  const { user } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [pausedByUser, setPausedByUser] = useState(false);
  const [likeBusy, setLikeBusy] = useState(false);
  const [saveBusy, setSaveBusy] = useState(false);
  const [followBusy, setFollowBusy] = useState(false);

  const videoUrl =
    post.mediaUrl && isSafeMediaUrl(post.mediaUrl)
      ? post.mediaUrl
      : post.mediaItems?.find((m) => m.type === 'video' && isSafeMediaUrl(m.url))?.url || '';
  const posterUrl =
    post.thumbnailUrl && isSafeMediaUrl(post.thumbnailUrl)
      ? post.thumbnailUrl
      : post.mediaItems?.find((m) => m.thumbnailUrl && isSafeMediaUrl(m.thumbnailUrl))?.thumbnailUrl || undefined;

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (isActive && !pausedByUser) {
      el.play().catch(() => {});
    } else {
      el.pause();
    }
  }, [isActive, pausedByUser]);

  const handleTapVideo = () => {
    const el = videoRef.current;
    if (!el) return;
    if (el.paused) {
      setPausedByUser(false);
      el.play().catch(() => {});
    } else {
      setPausedByUser(true);
      el.pause();
    }
  };

  const handleLike = async () => {
    if (!user) {
      navigate('/welcome');
      return;
    }
    if (likeBusy) return;
    setLikeBusy(true);
    try {
      const res = await dataService.toggleLike(user, post);
      onUpdatePost({ ...post, isLiked: res.isLiked, likesCount: res.likesCount });
    } catch (err) {
      showToast(formatFriendlyError(err, 'Unable to update like.'), 'error');
    } finally {
      setLikeBusy(false);
    }
  };

  const handleSave = async () => {
    if (!user || !dataService.toggleSavePost || saveBusy) return;
    setSaveBusy(true);
    try {
      const res = await dataService.toggleSavePost(user.id, post.id);
      onUpdatePost({ ...post, isSaved: res.isSaved, savedCollectionIds: res.savedCollectionIds });
      showToast(res.isSaved ? 'Saved to bookmarks' : 'Removed from saved', 'info');
    } catch (err) {
      showToast(formatFriendlyError(err, 'Unable to update saved status.'), 'error');
    } finally {
      setSaveBusy(false);
    }
  };

  const handleFollow = async () => {
    if (!user || !post.author || post.author.id === user.id || followBusy) return;
    setFollowBusy(true);
    try {
      const res = await dataService.toggleFollow(user, post.author.id, post.author.isPrivate);
      onUpdatePost({
        ...post,
        author: {
          ...post.author,
          isFollowing: res.isFollowing,
          followRequestStatus: res.requestStatus || 'none',
          followersCount: res.followersCount,
        },
      });
      showToast(
        res.requestStatus === 'pending'
          ? `Requested @${post.author.username}`
          : res.isFollowing
            ? `Following @${post.author.username}`
            : `Unfollowed @${post.author.username}`,
        'success'
      );
    } catch (err) {
      showToast(formatFriendlyError(err, 'Unable to update follow state.'), 'error');
    } finally {
      setFollowBusy(false);
    }
  };

  const isOwn = Boolean(user && post.author?.id === user.id);

  return (
    <article
      data-reel-id={post.id}
      className="relative flex h-full w-full snap-start snap-always items-center justify-center bg-black"
    >
      <div className="relative h-full w-full max-w-[440px] overflow-hidden bg-black sm:h-[calc(100%-1.5rem)] sm:rounded-[28px] sm:border sm:border-white/15 sm:shadow-2xl">
        {videoUrl ? (
          <video
            ref={videoRef}
            src={videoUrl}
            poster={posterUrl}
            loop
            playsInline
            muted={muted}
            preload={isActive ? 'auto' : 'metadata'}
            onClick={handleTapVideo}
            className="h-full w-full cursor-pointer object-cover"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-zinc-950 text-xs text-white/60">
            Video unavailable
          </div>
        )}

        <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/35 via-transparent to-black/75" />

        {pausedByUser && (
          <button
            type="button"
            onClick={handleTapVideo}
            aria-label="Play video"
            className="absolute left-1/2 top-1/2 flex h-16 w-16 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-md transition-transform hover:scale-105"
          >
            <Play className="ml-1 h-7 w-7 fill-current" />
          </button>
        )}

        {/* Top controls */}
        <div className="absolute right-3 top-3 z-20 flex items-center gap-2">
          <button
            type="button"
            onClick={handleTapVideo}
            aria-label={pausedByUser ? 'Play' : 'Pause'}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-md hover:bg-black/65"
          >
            {pausedByUser ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={onToggleMute}
            aria-label={muted ? 'Unmute' : 'Mute'}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-md hover:bg-black/65"
          >
            {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>
        </div>

        {/* Right Action Rail */}
        <div className="absolute bottom-20 right-3 z-20 flex flex-col items-center gap-4 pb-safe">
          <button
            type="button"
            disabled={likeBusy}
            onClick={() => void handleLike()}
            aria-label={post.isLiked ? 'Unlike reel' : 'Like reel'}
            className="flex flex-col items-center gap-1 text-white transition-transform active:scale-90"
          >
            <span
              className={`flex h-11 w-11 items-center justify-center rounded-full backdrop-blur-md transition-colors ${
                post.isLiked ? 'bg-rose-500/90 text-white' : 'bg-black/40 hover:bg-black/60'
              }`}
            >
              <Heart className={`h-5 w-5 ${post.isLiked ? 'fill-current' : ''}`} />
            </span>
            <span className="text-[11px] font-semibold tabular-nums drop-shadow">
              {post.likesCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onOpenComments(post)}
            aria-label="Open comments"
            className="flex flex-col items-center gap-1 text-white transition-transform active:scale-90"
          >
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-black/40 backdrop-blur-md hover:bg-black/60">
              <MessageCircle className="h-5 w-5" />
            </span>
            <span className="text-[11px] font-semibold tabular-nums drop-shadow">
              {post.commentsCount}
            </span>
          </button>

          <button
            type="button"
            disabled={saveBusy}
            onClick={() => void handleSave()}
            aria-label={post.isSaved ? 'Remove bookmark' : 'Save reel'}
            className="flex flex-col items-center gap-1 text-white transition-transform active:scale-90"
          >
            <span
              className={`flex h-11 w-11 items-center justify-center rounded-full backdrop-blur-md ${
                post.isSaved ? 'bg-white text-black' : 'bg-black/40 hover:bg-black/60'
              }`}
            >
              <Bookmark className={`h-5 w-5 ${post.isSaved ? 'fill-current' : ''}`} />
            </span>
            <span className="text-[11px] font-medium drop-shadow">Save</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenShare(post)}
            aria-label="Share reel"
            className="flex flex-col items-center gap-1 text-white transition-transform active:scale-90"
          >
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-black/40 backdrop-blur-md hover:bg-black/60">
              <Share2 className="h-5 w-5" />
            </span>
            <span className="text-[11px] font-medium drop-shadow">Share</span>
          </button>
        </div>

        {/* Bottom Metadata Overlay */}
        <div className="absolute inset-x-0 bottom-0 z-20 p-4 pr-16 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] text-white">
          <div className="flex items-center gap-2.5">
            <Link
              to={post.author ? `/profile/${post.author.username}` : '#'}
              className="flex min-w-0 items-center gap-2.5"
            >
              <Avatar
                src={post.author?.avatarUrl}
                name={post.author?.displayName || 'Member'}
                size="sm"
              />
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold text-white drop-shadow">
                  @{post.author?.username || 'member'}
                </p>
                <p className="text-[10.5px] text-white/75 drop-shadow">
                  {formatDistanceToNow(new Date(post.createdAt), { addSuffix: true })}
                </p>
              </div>
            </Link>
            {!isOwn && post.author && (
              <button
                type="button"
                disabled={followBusy}
                onClick={() => void handleFollow()}
                className={`ml-1 shrink-0 rounded-full px-3 py-1 text-[11px] font-semibold backdrop-blur-md transition-colors disabled:opacity-50 ${
                  post.author.isFollowing || post.author.followRequestStatus === 'pending'
                    ? 'border border-white/35 bg-black/40 text-white'
                    : 'bg-white text-black hover:bg-white/90'
                }`}
              >
                {post.author.followRequestStatus === 'pending'
                  ? 'Requested'
                  : post.author.isFollowing
                    ? 'Following'
                    : 'Follow'}
              </button>
            )}
          </div>
          {post.caption && (
            <p className="mt-2.5 line-clamp-3 whitespace-pre-wrap break-words text-xs leading-relaxed text-white/95 drop-shadow">
              {renderCaptionWithLinks(post.caption)}
            </p>
          )}
        </div>
      </div>
    </article>
  );
}

export function ReelsPage() {
  const { user } = useAuth();
  const { showToast } = useToast();

  const [reels, setReels] = useState<PostItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [muted, setMuted] = useState(true);
  const [storageStatus, setStorageStatus] = useState<StorageStatusInfo | null>(null);

  const [commentPost, setCommentPost] = useState<PostItem | null>(null);
  const [comments, setComments] = useState<CommentItem[]>([]);
  const [loadingComments, setLoadingComments] = useState(false);
  const [commentInput, setCommentInput] = useState('');
  const [sendingComment, setSendingComment] = useState(false);

  const [sharePost, setSharePost] = useState<PostItem | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);

  const loadReels = useCallback(
    async (append = false) => {
      if (!dataService.getReelsFeed) {
        setLoading(false);
        return;
      }
      if (append) setLoadingMore(true);
      else setLoading(true);
      try {
        const res = await dataService.getReelsFeed({
          viewerId: user?.id,
          limit: 8,
          cursor: append ? cursor : null,
        });
        setReels((prev) => {
          if (!append) return res.posts;
          const seen = new Set(prev.map((p) => p.id));
          return [...prev, ...res.posts.filter((p) => !seen.has(p.id))];
        });
        setCursor(res.nextCursor);
        setHasMore(res.hasMore);
      } catch (err) {
        showToast(formatFriendlyError(err, 'Unable to load reels.'), 'error');
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [user?.id, cursor, showToast]
  );

  useEffect(() => {
    void loadReels(false);
    getStorageStatus()
      .then((st) => setStorageStatus(st))
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  // Track which reel is active via IntersectionObserver
  useEffect(() => {
    const root = containerRef.current;
    if (!root || reels.length === 0) return;
    const slides = Array.from(root.querySelectorAll<HTMLElement>('[data-reel-id]'));
    if (slides.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio >= 0.6) {
            const id = entry.target.getAttribute('data-reel-id');
            const idx = reels.findIndex((r) => r.id === id);
            if (idx !== -1) {
              setActiveIndex(idx);
              if (idx >= reels.length - 2 && hasMore && !loadingMore) {
                void loadReels(true);
              }
            }
          }
        }
      },
      { root, threshold: [0.6] }
    );
    slides.forEach((s) => observer.observe(s));
    return () => observer.disconnect();
  }, [reels, hasMore, loadingMore, loadReels]);

  // Keyboard ArrowUp / ArrowDown navigation
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (commentPost || sharePost) return;
      const root = containerRef.current;
      if (!root || reels.length === 0) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        const nextIdx = Math.min(reels.length - 1, activeIndex + 1);
        const target = root.querySelectorAll<HTMLElement>('[data-reel-id]')[nextIdx];
        target?.scrollIntoView({ behavior: 'smooth' });
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        const prevIdx = Math.max(0, activeIndex - 1);
        const target = root.querySelectorAll<HTMLElement>('[data-reel-id]')[prevIdx];
        target?.scrollIntoView({ behavior: 'smooth' });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeIndex, reels.length, commentPost, sharePost]);

  const handleOpenComments = async (post: PostItem) => {
    setCommentPost(post);
    setCommentInput('');
    setLoadingComments(true);
    try {
      const list = await dataService.getComments(post.id, user?.id);
      setComments(list);
    } catch (err) {
      showToast(formatFriendlyError(err, 'Unable to load comments.'), 'error');
      setComments([]);
    } finally {
      setLoadingComments(false);
    }
  };

  const handleAddComment = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || !commentPost || !commentInput.trim() || sendingComment) return;
    setSendingComment(true);
    try {
      const res = await dataService.addComment(user, commentPost, commentInput.trim());
      setComments((prev) => [...prev, res.comment]);
      setCommentInput('');
      setReels((prev) =>
        prev.map((p) => (p.id === commentPost.id ? { ...p, commentsCount: res.commentsCount } : p))
      );
      setCommentPost((prev) => (prev ? { ...prev, commentsCount: res.commentsCount } : prev));
    } catch (err) {
      showToast(formatFriendlyError(err, 'Unable to post comment.'), 'error');
    } finally {
      setSendingComment(false);
    }
  };

  const handleToggleCommentLike = async (comment: CommentItem) => {
    if (!user || !commentPost || !dataService.toggleCommentLike) return;
    try {
      const res = await dataService.toggleCommentLike(
        user,
        commentPost.id,
        comment.id,
        comment.likesCount ?? 0
      );
      setComments((prev) =>
        prev.map((c) =>
          c.id === comment.id ? { ...c, isLiked: res.isLiked, likesCount: res.likesCount } : c
        )
      );
    } catch (err) {
      showToast(formatFriendlyError(err, 'Unable to like comment.'), 'error');
    }
  };

  const handleUpdatePost = (updated: PostItem) => {
    setReels((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
  };

  const storageBlocked =
    storageStatus !== null &&
    !storageStatus.cloudinaryConfigured &&
    storageStatus.firebaseStorageBucketReady === false;

  return (
    <AppLayout hideRightSidebar hideMobileHeader fullViewport>
      <div className="relative flex min-h-0 flex-1 flex-col bg-black">
        {/* Subtle floating header inside Reels viewport */}
        <div className="pointer-events-none absolute inset-x-0 top-0 z-30 flex items-center justify-between px-4 pt-safe pt-3">
          <div className="pointer-events-auto inline-flex items-center gap-2 rounded-full bg-black/45 px-3.5 py-1.5 text-white backdrop-blur-md">
            <Clapperboard className="h-4 w-4" />
            <span className="font-display text-xs font-semibold tracking-tight">Reels</span>
          </div>
          <Link
            to="/create"
            className="pointer-events-auto inline-flex h-9 items-center gap-1.5 rounded-full bg-white px-3.5 text-xs font-semibold text-black shadow-md transition-opacity hover:bg-white/90"
          >
            <Plus className="h-3.5 w-3.5" />
            Upload video
          </Link>
        </div>

        {loading ? (
          <div className="flex flex-1 items-center justify-center bg-black text-white">
            <Loader2 className="h-6 w-6 animate-spin text-white/80" />
          </div>
        ) : reels.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center px-6 text-center text-white">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-white/15 bg-white/10 backdrop-blur-md">
              <Clapperboard className="h-7 w-7 text-white/85" />
            </div>
            <h1 className="mt-4 font-display text-xl font-semibold tracking-[-0.02em]">
              No video reels yet
            </h1>
            <p className="mt-2 max-w-sm text-xs leading-relaxed text-white/70">
              Share a vertical video post to kick off the TWIBE Reels feed. Every reel plays right here with likes, comments, saves, and shares.
            </p>
            {storageBlocked && (
              <p className="mt-3 max-w-sm rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-[11px] leading-relaxed text-amber-200">
                Note: Video uploads require enabling Firebase Storage (or configuring Cloudinary) in the backend before new clips can be uploaded.
              </p>
            )}
            <div className="mt-5 flex flex-wrap justify-center gap-3">
              <Link
                to="/create"
                className="inline-flex h-10 items-center gap-1.5 rounded-full bg-white px-5 text-xs font-semibold text-black hover:bg-white/90"
              >
                <Plus className="h-4 w-4" />
                Create a video post
              </Link>
              <Link
                to="/"
                className="inline-flex h-10 items-center rounded-full border border-white/25 bg-white/10 px-5 text-xs font-medium text-white backdrop-blur-md hover:bg-white/20"
              >
                Back to feed
              </Link>
            </div>
          </div>
        ) : (
          <div
            ref={containerRef}
            className="scrollbar-none flex-1 snap-y snap-mandatory overflow-y-auto scroll-smooth"
          >
            {reels.map((post, idx) => (
              <ReelSlide
                key={post.id}
                post={post}
                isActive={idx === activeIndex}
                muted={muted}
                onToggleMute={() => setMuted((m) => !m)}
                onUpdatePost={handleUpdatePost}
                onOpenComments={(p) => void handleOpenComments(p)}
                onOpenShare={(p) => setSharePost(p)}
              />
            ))}
            {loadingMore && (
              <div className="flex h-20 items-center justify-center bg-black text-white">
                <Loader2 className="h-5 w-5 animate-spin text-white/75" />
              </div>
            )}
          </div>
        )}
      </div>

      {/* Comments Drawer Portal */}
      {commentPost &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[95] flex items-end justify-center bg-black/65 backdrop-blur-sm sm:items-center sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Reel comments"
            onClick={(e) => {
              if (e.target === e.currentTarget) setCommentPost(null);
            }}
          >
            <div className="liquid-modal animate-sheet-up sm:animate-glass-in flex max-h-[75dvh] w-full max-w-md flex-col rounded-t-[28px] p-5 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] sm:rounded-[28px]">
              <div className="flex items-center justify-between border-b border-[var(--divider)] pb-3">
                <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                  Comments ({commentPost.commentsCount})
                </h2>
                <button
                  type="button"
                  onClick={() => setCommentPost(null)}
                  aria-label="Close comments"
                  className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="mt-3 flex-1 space-y-3 overflow-y-auto pr-1">
                {loadingComments ? (
                  <div className="flex justify-center py-8">
                    <Loader2 className="h-5 w-5 animate-spin text-[var(--accent)]" />
                  </div>
                ) : comments.length === 0 ? (
                  <p className="py-8 text-center text-xs text-[var(--text-muted)]">
                    No comments yet. Start the conversation!
                  </p>
                ) : (
                  comments.map((c) => (
                    <div key={c.id} className="flex items-start justify-between gap-2.5">
                      <div className="flex min-w-0 items-start gap-2.5">
                        <Avatar
                          src={c.author?.avatarUrl}
                          name={c.author?.displayName || 'Member'}
                          size="xs"
                        />
                        <div className="min-w-0">
                          <p className="text-xs text-[var(--text-primary)]">
                            <span className="font-semibold">
                              @{c.author?.username || 'member'}
                            </span>{' '}
                            <span className="whitespace-pre-wrap break-words text-[var(--text-secondary)]">
                              {c.content}
                            </span>
                          </p>
                          <p className="mt-0.5 text-[10px] text-[var(--text-muted)]">
                            {formatDistanceToNow(new Date(c.createdAt), { addSuffix: true })}
                          </p>
                        </div>
                      </div>
                      {dataService.toggleCommentLike && (
                        <button
                          type="button"
                          onClick={() => void handleToggleCommentLike(c)}
                          aria-label={c.isLiked ? 'Unlike comment' : 'Like comment'}
                          className={`flex shrink-0 items-center gap-1 rounded-full px-2 py-1 text-[10.5px] ${
                            c.isLiked ? 'text-rose-500' : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          <Heart className={`h-3.5 w-3.5 ${c.isLiked ? 'fill-current' : ''}`} />
                          {(c.likesCount ?? 0) > 0 && (
                            <span className="tabular-nums">{c.likesCount}</span>
                          )}
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>

              {user && (
                <form onSubmit={handleAddComment} className="mt-3 flex items-center gap-2 border-t border-[var(--divider)] pt-3">
                  <input
                    type="text"
                    value={commentInput}
                    onChange={(e) => setCommentInput(e.target.value)}
                    maxLength={400}
                    placeholder="Add a comment..."
                    className="liquid-input h-10 flex-1 rounded-full px-4 text-xs"
                  />
                  <button
                    type="submit"
                    disabled={sendingComment || !commentInput.trim()}
                    aria-label="Send comment"
                    className="liquid-btn-primary flex h-10 w-10 shrink-0 items-center justify-center rounded-full disabled:opacity-45"
                  >
                    {sendingComment ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Send className="h-4 w-4" />
                    )}
                  </button>
                </form>
              )}
            </div>
          </div>,
          document.body
        )}

      {sharePost && <ShareModal post={sharePost} onClose={() => setSharePost(null)} />}
    </AppLayout>
  );
}
