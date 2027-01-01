import { formatDistanceToNow } from 'date-fns';
import {
  AlertCircle,
  Bookmark,
  Check,
  ChevronLeft,
  ChevronRight,
  CornerDownRight,
  EyeOff,
  Flag,
  FolderPlus,
  Heart,
  Loader2,
  Maximize2,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Pin,
  Play,
  Repeat2,
  Send,
  Share2,
  Trash2,
  VolumeX,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent, type TouchEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Avatar } from './Avatar.tsx';
import { MediaViewer } from './MediaViewer.tsx';
import { ReportModal } from './ReportModal.tsx';
import { ShareModal } from './ShareModal.tsx';
import { useToast } from './Toast.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { isSafeMediaUrl } from '../services/api.ts';
import { dataService } from '../services/data/index.ts';
import { formatDuration } from '../services/media/mediaService.ts';
import type { CommentItem, MediaItem, PostItem, SavedCollectionItem } from '../types/index.ts';
import {
  getCloudinaryVideoPosterUrl,
  optimizeCloudinaryImageUrl,
  optimizeCloudinaryVideoUrl,
} from '../utils/mediaUrl.ts';

function renderRichText(text: string) {
  const parts = text.split(/(#[a-zA-Z0-9_]{1,40}|@[a-zA-Z0-9._-]{2,24})/g);
  return parts.map((part, idx) => {
    if (/^#[a-zA-Z0-9_]{1,40}$/.test(part)) {
      return (
        <Link
          key={idx}
          to={`/explore?q=${encodeURIComponent(part)}`}
          className="font-medium text-[var(--accent)] hover:underline"
        >
          {part}
        </Link>
      );
    }
    if (/^@[a-zA-Z0-9._-]{2,24}$/.test(part)) {
      const uname = part.slice(1).toLowerCase();
      return (
        <Link
          key={idx}
          to={`/profile/${encodeURIComponent(uname)}`}
          className="font-medium text-[var(--accent)] hover:underline"
        >
          {part}
        </Link>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

interface PostCardProps {
  post: PostItem;
  onPostUpdated?: (post: PostItem) => void;
  onPostDeleted?: (postId: string) => void;
  onPostHidden?: (postId: string) => void;
  onAuthorMuted?: (authorId: string) => void;
  defaultShowComments?: boolean;
  showFollowButton?: boolean;
}

export function PostCard({
  post,
  onPostUpdated,
  onPostDeleted,
  onPostHidden,
  onAuthorMuted,
  defaultShowComments = false,
  showFollowButton = false,
}: PostCardProps) {
  const { user } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState(false);
  const [editCaption, setEditCaption] = useState(post.caption);
  const [savingEdit, setSavingEdit] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [followingAuthor, setFollowingAuthor] = useState(Boolean(post.author?.isFollowing));
  const [followReqStatus, setFollowReqStatus] = useState<'none' | 'pending'>(post.author?.followRequestStatus || 'none');
  const [followBusy, setFollowBusy] = useState(false);
  const [likeAnimKey, setLikeAnimKey] = useState(0);
  const [repostAnimKey, setRepostAnimKey] = useState(0);
  const [followAnimKey, setFollowAnimKey] = useState(0);
  const [freshCommentIds, setFreshCommentIds] = useState<Set<string>>(() => new Set());

  const [showComments, setShowComments] = useState(defaultShowComments);
  const [comments, setComments] = useState<CommentItem[]>([]);
  const [loadingComments, setLoadingComments] = useState(false);
  const [commentsLoaded, setCommentsLoaded] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [replyTarget, setReplyTarget] = useState<CommentItem | null>(null);
  const [submittingComment, setSubmittingComment] = useState(false);

  const [slideIndex, setSlideIndex] = useState(0);
  const [viewerOpen, setViewerOpen] = useState(false);
  const [loadedSlides, setLoadedSlides] = useState<Record<number, boolean>>({});
  const [failedSlides, setFailedSlides] = useState<Record<number, boolean>>({});
  const [playingVideos, setPlayingVideos] = useState<Record<number, boolean>>({});
  const touchStartX = useRef<number | null>(null);
  const lastTapRef = useRef<number>(0);
  const clickTimerRef = useRef<number | null>(null);
  const [heartBurst, setHeartBurst] = useState(false);

  const [saveBusy, setSaveBusy] = useState(false);
  const [collectionModalOpen, setCollectionModalOpen] = useState(false);
  const [collections, setCollections] = useState<SavedCollectionItem[]>([]);
  const [selectedCols, setSelectedCols] = useState<string[]>(post.savedCollectionIds || []);
  const [loadingCols, setLoadingCols] = useState(false);
  const [newColName, setNewColName] = useState('');
  const [creatingCol, setCreatingCol] = useState(false);
  const [savingCols, setSavingCols] = useState(false);
  const [pinBusy, setPinBusy] = useState(false);

  const mediaList = useMemo<MediaItem[]>(() => {
    if (Array.isArray(post.mediaItems) && post.mediaItems.length > 0) {
      return post.mediaItems.filter((item) => item?.url && isSafeMediaUrl(item.url));
    }
    if (post.mediaUrl && isSafeMediaUrl(post.mediaUrl) && (post.mediaType === 'image' || post.mediaType === 'video')) {
      return [
        {
          url: post.mediaUrl,
          type: post.mediaType,
          thumbnailUrl: post.thumbnailUrl && isSafeMediaUrl(post.thumbnailUrl) ? post.thumbnailUrl : undefined,
          durationSec: post.durationSec,
        },
      ];
    }
    return [];
  }, [post.mediaItems, post.mediaUrl, post.mediaType, post.thumbnailUrl, post.durationSec]);

  useEffect(() => {
    setSlideIndex(0);
    setLoadedSlides({});
    setFailedSlides({});
    setPlayingVideos({});
  }, [post.id]);

  useEffect(() => {
    setFollowingAuthor(Boolean(post.author?.isFollowing));
    setFollowReqStatus(post.author?.followRequestStatus || 'none');
  }, [post.author?.id, post.author?.isFollowing, post.author?.followRequestStatus]);

  useEffect(() => {
    setSelectedCols(post.savedCollectionIds || []);
  }, [post.savedCollectionIds]);

  useEffect(() => {
    return () => {
      if (clickTimerRef.current) window.clearTimeout(clickTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [menuOpen]);

  const isOwner = Boolean(user && post.author && user.id === post.author.id);
  const timeLabel = formatDistanceToNow(new Date(post.createdAt), { addSuffix: true });

  const requireLogin = () => {
    if (!user) {
      navigate('/welcome');
      return false;
    }
    return true;
  };

  const handleFollowAuthor = async () => {
    if (!requireLogin() || !user || !post.author || followBusy) return;
    setFollowBusy(true);
    try {
      const res = await dataService.toggleFollow(user, post.author.id, post.author.isPrivate);
      setFollowingAuthor(res.isFollowing);
      setFollowReqStatus(res.requestStatus || 'none');
      setFollowAnimKey((k) => k + 1);
      onPostUpdated?.({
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
          ? `Follow request sent to @${post.author.username}`
          : res.isFollowing
            ? `Following @${post.author.username}`
            : `Unfollowed @${post.author.username}`,
        'success'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to update follow state.', 'error');
    } finally {
      setFollowBusy(false);
    }
  };

  const handleLike = async () => {
    if (!requireLogin() || !user) return;
    try {
      const res = await dataService.toggleLike(user, post);
      if (res.isLiked) setLikeAnimKey((k) => k + 1);
      onPostUpdated?.({ ...post, isLiked: res.isLiked, likesCount: res.likesCount });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to update like.', 'error');
    }
  };

  const triggerHeartBurst = () => {
    setHeartBurst(true);
    window.setTimeout(() => setHeartBurst(false), 680);
  };

  const handleMediaClick = () => {
    const now = Date.now();
    if (now - lastTapRef.current < 260) {
      if (clickTimerRef.current) {
        window.clearTimeout(clickTimerRef.current);
        clickTimerRef.current = null;
      }
      lastTapRef.current = 0;
      triggerHeartBurst();
      if (!post.isLiked) {
        void handleLike();
      }
      return;
    }
    lastTapRef.current = now;
    if (clickTimerRef.current) window.clearTimeout(clickTimerRef.current);
    clickTimerRef.current = window.setTimeout(() => {
      clickTimerRef.current = null;
      setViewerOpen(true);
    }, 240);
  };

  const handleToggleSave = async () => {
    if (!requireLogin() || !user || !dataService.toggleSavePost || saveBusy) return;
    setSaveBusy(true);
    try {
      const res = await dataService.toggleSavePost(user.id, post.id);
      onPostUpdated?.({ ...post, isSaved: res.isSaved, savedCollectionIds: res.savedCollectionIds });
      showToast(res.isSaved ? 'Saved to bookmarks' : 'Removed from saved', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to save post.', 'error');
    } finally {
      setSaveBusy(false);
    }
  };

  const openCollectionPicker = async () => {
    if (!requireLogin() || !user || !dataService.getSavedCollections) return;
    setMenuOpen(false);
    setCollectionModalOpen(true);
    setSelectedCols(post.savedCollectionIds || []);
    setLoadingCols(true);
    try {
      const list = await dataService.getSavedCollections(user.id);
      setCollections(list);
    } catch {
      setCollections([]);
    } finally {
      setLoadingCols(false);
    }
  };

  const handleCreateCollectionInModal = async () => {
    if (!user || !dataService.createSavedCollection || !newColName.trim() || creatingCol) return;
    setCreatingCol(true);
    try {
      const created = await dataService.createSavedCollection(user.id, newColName.trim());
      setCollections((prev) => [...prev, created]);
      setSelectedCols((prev) => (prev.includes(created.id) ? prev : [...prev, created.id]));
      setNewColName('');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to create collection.', 'error');
    } finally {
      setCreatingCol(false);
    }
  };

  const handleSaveToCollections = async () => {
    if (!user || !dataService.setPostSavedCollections || savingCols) return;
    setSavingCols(true);
    try {
      const res = await dataService.setPostSavedCollections(user.id, post.id, selectedCols);
      onPostUpdated?.({ ...post, isSaved: res.isSaved, savedCollectionIds: res.savedCollectionIds });
      setCollectionModalOpen(false);
      showToast(
        selectedCols.length > 0 ? 'Saved to selected collections' : 'Saved to All saved',
        'success'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to update collections.', 'error');
    } finally {
      setSavingCols(false);
    }
  };

  const handleTogglePin = async () => {
    if (!user || !dataService.togglePinPost || pinBusy) return;
    setMenuOpen(false);
    setPinBusy(true);
    try {
      const nextPinned = !post.isPinned;
      const res = await dataService.togglePinPost(post.id, user.id, nextPinned);
      onPostUpdated?.({ ...post, isPinned: res.isPinned, pinnedAt: res.pinnedAt });
      showToast(res.isPinned ? 'Pinned to your profile' : 'Unpinned from profile', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to update pin state.', 'error');
    } finally {
      setPinBusy(false);
    }
  };

  const handleHidePost = async () => {
    if (!user || !dataService.hidePost) return;
    setMenuOpen(false);
    try {
      await dataService.hidePost(user.id, post.id);
      onPostHidden?.(post.id);
      showToast('Post hidden from your feed', 'info');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to hide post.', 'error');
    }
  };

  const handleMuteAuthor = async () => {
    if (!user || !post.author || !dataService.muteUser) return;
    setMenuOpen(false);
    try {
      await dataService.muteUser(user.id, {
        id: post.author.id,
        username: post.author.username,
        displayName: post.author.displayName,
        avatarUrl: post.author.avatarUrl,
      });
      onAuthorMuted?.(post.author.id);
      showToast(`Muted @${post.author.username}. Manage muted accounts in Settings.`, 'info');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to mute user.', 'error');
    }
  };

  const handleRepost = async () => {
    if (!requireLogin() || !user) return;
    try {
      const res = await dataService.toggleRepost(user, post);
      setRepostAnimKey((k) => k + 1);
      onPostUpdated?.({ ...post, isReposted: res.isReposted, repostsCount: res.repostsCount });
      showToast(res.isReposted ? 'Reposted to your profile' : 'Repost removed', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to update repost.', 'error');
    }
  };

  const loadComments = async () => {
    setLoadingComments(true);
    try {
      const list = await dataService.getComments(post.id, user?.id);
      setComments(list);
      setCommentsLoaded(true);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to load comments.', 'error');
    } finally {
      setLoadingComments(false);
    }
  };

  const handleToggleCommentLike = async (comment: CommentItem) => {
    if (!requireLogin() || !user || !dataService.toggleCommentLike) return;
    const prevLiked = Boolean(comment.isLiked);
    const prevCount = comment.likesCount || 0;
    // Optimistic feedback
    setComments((prev) =>
      prev.map((c) =>
        c.id === comment.id
          ? { ...c, isLiked: !prevLiked, likesCount: Math.max(0, prevCount + (prevLiked ? -1 : 1)) }
          : c
      )
    );
    try {
      const res = await dataService.toggleCommentLike(user, post.id, comment.id, prevCount);
      setComments((prev) =>
        prev.map((c) =>
          c.id === comment.id ? { ...c, isLiked: res.isLiked, likesCount: res.likesCount } : c
        )
      );
    } catch (err) {
      setComments((prev) =>
        prev.map((c) => (c.id === comment.id ? { ...c, isLiked: prevLiked, likesCount: prevCount } : c))
      );
      showToast(err instanceof Error ? err.message : 'Unable to like comment.', 'error');
    }
  };

  const toggleComments = () => {
    const next = !showComments;
    setShowComments(next);
    if (next && !commentsLoaded) {
      loadComments();
    }
  };

  const handleAddComment = async (e: FormEvent) => {
    e.preventDefault();
    if (!requireLogin() || !user || !commentText.trim()) return;
    setSubmittingComment(true);
    try {
      const replyMeta = replyTarget?.author
        ? {
            parentCommentId: replyTarget.parentCommentId || replyTarget.id,
            replyToUsername: replyTarget.author.username,
            replyToAuthorId: replyTarget.author.id,
          }
        : undefined;
      const res = await dataService.addComment(user, post, commentText.trim(), replyMeta);
      setFreshCommentIds((prev) => {
        const next = new Set(prev);
        next.add(res.comment.id);
        return next;
      });
      setComments((prev) => [...prev, res.comment]);
      setCommentText('');
      setReplyTarget(null);
      onPostUpdated?.({ ...post, commentsCount: res.commentsCount });
      showToast('Comment posted', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to add comment.', 'error');
    } finally {
      setSubmittingComment(false);
    }
  };

  const handleDeleteComment = async (commentId: string) => {
    try {
      const res = await dataService.deleteComment(post.id, commentId);
      setComments((prev) => prev.filter((c) => c.id !== commentId));
      onPostUpdated?.({ ...post, commentsCount: res.commentsCount });
      showToast('Comment deleted', 'info');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to delete comment.', 'error');
    }
  };

  const handleSaveEdit = async (e: FormEvent) => {
    e.preventDefault();
    setSavingEdit(true);
    try {
      const updated = await dataService.updatePost(post.id, editCaption.trim());
      onPostUpdated?.({ ...post, caption: updated.caption, isEdited: true, updatedAt: updated.updatedAt });
      setEditing(false);
      showToast('Post updated', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to save changes.', 'error');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDelete = async () => {
    if (!user) return;
    setMenuOpen(false);
    try {
      await dataService.deletePost(post.id, user.id);
      onPostDeleted?.(post.id);
      showToast('Post deleted', 'info');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to delete post.', 'error');
    }
  };

  const authorPath = post.author ? `/profile/${post.author.username}` : '#';

  const topComments = comments.filter((c) => !c.parentCommentId);
  const repliesByParent = new Map<string, CommentItem[]>();
  for (const c of comments) {
    if (c.parentCommentId) {
      const arr = repliesByParent.get(c.parentCommentId) || [];
      arr.push(c);
      repliesByParent.set(c.parentCommentId, arr);
    }
  }

  return (
    <article className="liquid-surface relative rounded-3xl p-4 transition-colors sm:p-5">
      {post.isPinned && (
        <div className="mb-2.5 flex items-center gap-1.5 text-[11px] font-semibold text-[var(--accent)]">
          <Pin className="h-3 w-3" />
          <span>Pinned post</span>
        </div>
      )}
      {post.repostedBy && (
        <div className="mb-3 flex items-center gap-2 text-xs text-[var(--text-muted)]">
          <Repeat2 className="h-3.5 w-3.5 text-[var(--accent)]" />
          <Link
            to={`/profile/${post.repostedBy.username}`}
            className="font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            {post.repostedBy.displayName}
          </Link>
          <span>reposted</span>
        </div>
      )}

      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <Link to={authorPath} className="shrink-0" aria-label={post.author?.displayName || 'Member'}>
            <Avatar src={post.author?.avatarUrl} name={post.author?.displayName || 'Member'} size="md" />
          </Link>
          <div className="min-w-0">
            <Link to={authorPath} className="group flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="truncate text-[14.5px] font-semibold tracking-[-0.01em] text-[var(--text-primary)] group-hover:text-[var(--accent)]">
                {post.author?.displayName || 'Member'}
              </span>
              <span className="truncate text-xs text-[var(--text-muted)]">@{post.author?.username || 'member'}</span>
            </Link>
            <div className="flex items-center gap-1.5 text-xs text-[var(--text-muted)]">
              <Link to={`/post/${post.shareSlug}`} className="hover:text-[var(--text-secondary)] hover:underline">
                {timeLabel}
              </Link>
              {post.isEdited && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Edited</span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {showFollowButton && user && post.author && !isOwner && !followingAuthor && (
            <button
              key={followAnimKey}
              type="button"
              disabled={followBusy}
              onClick={handleFollowAuthor}
              className={`min-w-[82px] rounded-full px-3.5 py-1.5 text-xs font-semibold transition-all disabled:opacity-50 ${
                followAnimKey > 0 ? 'animate-follow-pop ' : ''
              }${
                followReqStatus === 'pending' ? 'liquid-btn-secondary' : 'liquid-btn-contrast'
              }`}
            >
              {followReqStatus === 'pending' ? 'Requested' : 'Follow'}
            </button>
          )}
          {user && (
            <div className="relative" ref={menuRef}>
              <button
                type="button"
                onClick={() => setMenuOpen((prev) => !prev)}
                aria-label="Post options"
                aria-expanded={menuOpen}
                className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]"
              >
                <MoreHorizontal className="h-4 w-4" />
              </button>
              {menuOpen && (
                <div className="liquid-menu animate-glass-in absolute right-0 top-10 z-30 w-48 rounded-2xl p-1.5">
                  {dataService.getSavedCollections && (
                    <button
                      type="button"
                      onClick={() => void openCollectionPicker()}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--hover-bg)]"
                    >
                      <FolderPlus className="h-3.5 w-3.5 text-[var(--accent)]" />
                      Save to collection
                    </button>
                  )}
                  {isOwner ? (
                    <>
                      {dataService.togglePinPost && (
                        <button
                          type="button"
                          disabled={pinBusy}
                          onClick={() => void handleTogglePin()}
                          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--hover-bg)] disabled:opacity-50"
                        >
                          <Pin className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                          {post.isPinned ? 'Unpin post' : 'Pin to profile'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          setEditCaption(post.caption);
                          setEditing(true);
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--hover-bg)]"
                      >
                        <Pencil className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                        Edit post
                      </button>
                      <button
                        type="button"
                        onClick={handleDelete}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[var(--danger)] transition-colors hover:bg-[var(--danger-soft)]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Delete post
                      </button>
                    </>
                  ) : (
                    <>
                      {dataService.hidePost && (
                        <button
                          type="button"
                          onClick={() => void handleHidePost()}
                          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--hover-bg)]"
                        >
                          <EyeOff className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                          Not interested
                        </button>
                      )}
                      {post.author && dataService.muteUser && (
                        <button
                          type="button"
                          onClick={() => void handleMuteAuthor()}
                          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--hover-bg)]"
                        >
                          <VolumeX className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                          Mute @{post.author.username}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          setReportOpen(true);
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[var(--danger)] transition-colors hover:bg-[var(--danger-soft)]"
                      >
                        <Flag className="h-3.5 w-3.5" />
                        Report post
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Body / Edit Form */}
      {editing ? (
        <form onSubmit={handleSaveEdit} className="mt-4 space-y-3">
          <textarea
            value={editCaption}
            onChange={(e) => setEditCaption(e.target.value)}
            rows={3}
            maxLength={1500}
            className="liquid-input w-full resize-none rounded-2xl p-3.5 text-sm"
          />
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="liquid-btn-secondary inline-flex h-9 items-center rounded-full px-4 text-xs font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingEdit}
              className="liquid-btn-primary inline-flex h-9 items-center rounded-full px-4 text-xs font-semibold disabled:opacity-50"
            >
              {savingEdit ? 'Saving...' : 'Save changes'}
            </button>
          </div>
        </form>
      ) : (
        post.caption && (
          <p className="mt-3.5 whitespace-pre-wrap break-words text-[15px] leading-[1.6] text-[var(--text-primary)]">
            {renderRichText(post.caption)}
          </p>
        )
      )}

      {/* Media Carousel / Poster-First Video */}
      {mediaList.length > 0 && (() => {
        const safeIdx = Math.min(slideIndex, mediaList.length - 1);
        const activeMedia = mediaList[safeIdx];
        const hasMultiple = mediaList.length > 1;
        const isImgLoaded = Boolean(loadedSlides[safeIdx]);
        const isImgFailed = Boolean(failedSlides[safeIdx]);
        const isVideoPlaying = Boolean(playingVideos[safeIdx]);

        const handleMediaTouchStart = (e: TouchEvent<HTMLDivElement>) => {
          if (!hasMultiple || e.touches.length !== 1) return;
          touchStartX.current = e.touches[0].clientX;
        };
        const handleMediaTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
          if (!hasMultiple || touchStartX.current === null) return;
          const dx = e.changedTouches[0].clientX - touchStartX.current;
          touchStartX.current = null;
          if (Math.abs(dx) > 42) {
            setSlideIndex((prev) =>
              dx < 0 ? (prev + 1) % mediaList.length : (prev - 1 + mediaList.length) % mediaList.length
            );
          }
        };

        const posterUrl =
          activeMedia.type === 'video'
            ? optimizeCloudinaryImageUrl(
                activeMedia.thumbnailUrl || getCloudinaryVideoPosterUrl(activeMedia.url, 720),
                { width: 720 }
              )
            : '';

        return (
          <div
            className="group/media relative mt-3.5 overflow-hidden rounded-[22px] bg-[var(--surface-subtle)]"
            onTouchStart={handleMediaTouchStart}
            onTouchEnd={handleMediaTouchEnd}
          >
            {activeMedia.type === 'video' ? (
              !isVideoPlaying && posterUrl ? (
                <button
                  type="button"
                  onClick={() => setPlayingVideos((prev) => ({ ...prev, [safeIdx]: true }))}
                  aria-label="Play video"
                  className="relative flex max-h-[580px] w-full items-center justify-center overflow-hidden bg-black"
                >
                  <img
                    src={posterUrl}
                    alt={post.caption ? post.caption.slice(0, 80) : 'Video preview'}
                    loading="lazy"
                    decoding="async"
                    referrerPolicy="no-referrer"
                    className="h-auto max-h-[580px] w-full object-cover opacity-90 transition-opacity hover:opacity-100"
                  />
                  <span className="absolute flex h-14 w-14 items-center justify-center rounded-full border border-white/25 bg-black/55 text-white backdrop-blur-md transition-transform hover:scale-105">
                    <Play className="ml-0.5 h-6 w-6" fill="currentColor" />
                  </span>
                  {activeMedia.durationSec ? (
                    <span className="absolute bottom-3 right-3 rounded-full bg-black/65 px-2.5 py-0.5 text-[11px] font-semibold text-white backdrop-blur-md tabular-nums">
                      {formatDuration(activeMedia.durationSec)}
                    </span>
                  ) : null}
                </button>
              ) : (
                <div className="relative bg-black">
                  <video
                    src={optimizeCloudinaryVideoUrl(activeMedia.url)}
                    poster={posterUrl || undefined}
                    controls
                    autoPlay={isVideoPlaying}
                    playsInline
                    preload="none"
                    className="max-h-[580px] w-full bg-black"
                  />
                </div>
              )
            ) : isImgFailed ? (
              <div className="flex h-56 flex-col items-center justify-center gap-2 p-6 text-center text-[var(--text-muted)]">
                <AlertCircle className="h-6 w-6 text-[var(--danger)]" />
                <p className="text-xs font-medium">Image failed to load</p>
                <button
                  type="button"
                  onClick={() => {
                    setFailedSlides((prev) => ({ ...prev, [safeIdx]: false }));
                    setLoadedSlides((prev) => ({ ...prev, [safeIdx]: false }));
                  }}
                  className="liquid-btn-secondary rounded-full px-3.5 py-1 text-[11px] font-semibold"
                >
                  Retry
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={handleMediaClick}
                aria-label="Double-tap to like or tap to view fullscreen"
                className="relative block w-full cursor-pointer overflow-hidden bg-[var(--surface-subtle)]"
              >
                {!isImgLoaded && (
                  <div className="min-h-[260px] w-full animate-pulse bg-[var(--hover-bg)]" />
                )}
                <img
                  src={optimizeCloudinaryImageUrl(activeMedia.url, { width: 1080 })}
                  alt={post.caption ? post.caption.slice(0, 80) : `Post image ${safeIdx + 1}`}
                  referrerPolicy="no-referrer"
                  loading="lazy"
                  decoding="async"
                  onLoad={() => setLoadedSlides((prev) => ({ ...prev, [safeIdx]: true }))}
                  onError={() => setFailedSlides((prev) => ({ ...prev, [safeIdx]: true }))}
                  className={`h-auto max-h-[580px] w-full object-cover transition-opacity duration-300 ${
                    isImgLoaded ? 'opacity-100' : 'absolute inset-0 opacity-0'
                  }`}
                />
                {heartBurst && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/15"
                  >
                    <span className="animate-heart-pop flex h-24 w-24 items-center justify-center rounded-full border border-white/30 bg-white/15 text-rose-500 shadow-2xl backdrop-blur-md">
                      <Heart className="h-12 w-12" fill="currentColor" />
                    </span>
                  </span>
                )}
              </button>
            )}

            {/* Fullscreen Expand Button */}
            <button
              type="button"
              onClick={() => setViewerOpen(true)}
              aria-label="View fullscreen"
              className="absolute right-3 top-3 z-10 flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-black/50 text-white opacity-90 backdrop-blur-md transition-all hover:bg-black/75 sm:opacity-0 sm:group-hover/media:opacity-100"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>

            {/* Carousel Controls */}
            {hasMultiple && (
              <>
                <span className="absolute left-3 top-3 z-10 rounded-full border border-white/15 bg-black/55 px-2.5 py-0.5 text-[11px] font-semibold text-white backdrop-blur-md tabular-nums">
                  {safeIdx + 1} / {mediaList.length}
                </span>
                <button
                  type="button"
                  onClick={() => setSlideIndex((prev) => (prev - 1 + mediaList.length) % mediaList.length)}
                  aria-label="Previous image"
                  className="absolute left-2.5 top-1/2 z-10 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full border border-white/15 bg-black/50 text-white backdrop-blur-md transition-colors hover:bg-black/75"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setSlideIndex((prev) => (prev + 1) % mediaList.length)}
                  aria-label="Next image"
                  className="absolute right-2.5 top-1/2 z-10 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full border border-white/15 bg-black/50 text-white backdrop-blur-md transition-colors hover:bg-black/75"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
                <div className="absolute bottom-3 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-black/40 px-2.5 py-1 backdrop-blur-md">
                  {mediaList.map((_, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => setSlideIndex(i)}
                      aria-label={`Go to slide ${i + 1}`}
                      className={`h-1.5 rounded-full transition-all ${
                        i === safeIdx ? 'w-4 bg-white' : 'w-1.5 bg-white/50 hover:bg-white/80'
                      }`}
                    />
                  ))}
                </div>
              </>
            )}
          </div>
        );
      })()}

      {/* Single-Line Action Bar */}
      <div className="mt-3 flex items-center justify-between pt-1">
        <button
          type="button"
          onClick={handleLike}
          aria-label={`Like post (${post.likesCount})`}
          className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-all active:scale-95 tabular-nums ${
            post.isLiked
              ? 'text-rose-500 hover:bg-rose-500/10'
              : 'text-[var(--text-secondary)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]'
          }`}
        >
          <span key={likeAnimKey} className={likeAnimKey > 0 ? 'animate-heart-pop inline-flex' : 'inline-flex'}>
            <Heart className="h-[19px] w-[19px]" fill={post.isLiked ? 'currentColor' : 'none'} />
          </span>
          <span>{post.likesCount}</span>
        </button>

        <button
          type="button"
          onClick={toggleComments}
          aria-label={`Comments (${post.commentsCount})`}
          className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-all active:scale-95 tabular-nums ${
            showComments
              ? 'text-[var(--accent)] hover:bg-[var(--accent-soft)]'
              : 'text-[var(--text-secondary)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]'
          }`}
        >
          <MessageSquare className="h-[18px] w-[18px]" />
          <span>{post.commentsCount}</span>
        </button>

        <button
          type="button"
          onClick={handleRepost}
          aria-label={`Repost (${post.repostsCount})`}
          className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-all active:scale-95 tabular-nums ${
            post.isReposted
              ? 'text-[var(--accent)] hover:bg-[var(--accent-soft)]'
              : 'text-[var(--text-secondary)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]'
          }`}
        >
          <span key={repostAnimKey} className={repostAnimKey > 0 ? 'animate-repost-pop inline-flex' : 'inline-flex'}>
            <Repeat2 className="h-[19px] w-[19px]" />
          </span>
          <span>{post.repostsCount}</span>
        </button>

        <div className="flex items-center gap-0.5">
          {dataService.toggleSavePost && (
            <button
              type="button"
              disabled={saveBusy}
              onClick={() => void handleToggleSave()}
              aria-label={post.isSaved ? 'Remove bookmark' : 'Save post'}
              className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full transition-all active:scale-95 disabled:opacity-50 ${
                post.isSaved
                  ? 'text-[var(--accent)] hover:bg-[var(--accent-soft)]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Bookmark className="h-[18px] w-[18px]" fill={post.isSaved ? 'currentColor' : 'none'} />
            </button>
          )}
          <button
            type="button"
            onClick={() => setShareOpen(true)}
            aria-label="Share post"
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-3 text-xs font-medium text-[var(--text-secondary)] transition-all hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)] active:scale-95"
          >
            <Share2 className="h-[17px] w-[17px]" />
            <span className="hidden sm:inline">Share</span>
          </button>
        </div>
      </div>

      {/* Comments & Replies */}
      {showComments && (
        <div className="mt-3 space-y-3 border-t border-[var(--divider)] pt-4">
          {user && (
            <form onSubmit={handleAddComment} className="space-y-2">
              {replyTarget && (
                <div className="flex items-center justify-between rounded-xl bg-[var(--accent-soft)] px-3 py-1.5 text-[11px] text-[var(--accent)]">
                  <span className="flex items-center gap-1.5">
                    <CornerDownRight className="h-3 w-3" />
                    Replying to <strong>@{replyTarget.author?.username}</strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => setReplyTarget(null)}
                    aria-label="Cancel reply"
                    className="opacity-70 hover:opacity-100"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              )}
              <div className="flex items-center gap-2.5">
                <Avatar src={user.avatarUrl} name={user.displayName} size="xs" />
                <input
                  type="text"
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  maxLength={600}
                  placeholder={
                    replyTarget ? `Reply to @${replyTarget.author?.username}...` : 'Write a thoughtful comment or @mention...'
                  }
                  className="liquid-input min-w-0 flex-1 rounded-full px-4 py-2 text-xs"
                />
                <button
                  type="submit"
                  disabled={submittingComment || !commentText.trim()}
                  aria-label="Send comment"
                  className="liquid-btn-primary flex h-9 w-9 shrink-0 items-center justify-center rounded-full disabled:opacity-40"
                >
                  <Send className="h-3.5 w-3.5" />
                </button>
              </div>
            </form>
          )}

          {loadingComments ? (
            <p className="py-2 text-xs text-[var(--text-muted)]">Loading comments...</p>
          ) : comments.length === 0 ? (
            <p className="py-1 text-xs text-[var(--text-muted)]">No comments yet. Start the conversation.</p>
          ) : (
            <div className="space-y-3">
              {topComments.map((comment) => {
                const canDelete = Boolean(user && comment.author && user.id === comment.author.id);
                const replies = repliesByParent.get(comment.id) || [];
                return (
                  <div
                    key={comment.id}
                    className={`space-y-2 ${freshCommentIds.has(comment.id) ? 'animate-comment-in' : ''}`}
                  >
                    <div className="flex items-start gap-2.5">
                      <Link to={comment.author ? `/profile/${comment.author.username}` : '#'}>
                        <Avatar
                          src={comment.author?.avatarUrl}
                          name={comment.author?.displayName || 'Member'}
                          size="xs"
                        />
                      </Link>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-1.5 text-xs">
                            <Link
                              to={comment.author ? `/profile/${comment.author.username}` : '#'}
                              className="truncate font-semibold text-[var(--text-primary)] hover:text-[var(--accent)]"
                            >
                              {comment.author?.displayName || 'Member'}
                            </Link>
                            <span aria-hidden="true" className="text-[var(--text-muted)]">
                              ·
                            </span>
                            <span className="shrink-0 text-[11px] text-[var(--text-muted)]">
                              {formatDistanceToNow(new Date(comment.createdAt), { addSuffix: true })}
                            </span>
                          </div>
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => handleDeleteComment(comment.id)}
                              aria-label="Delete comment"
                              className="rounded-lg p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                        <p className="mt-0.5 break-words text-xs leading-relaxed text-[var(--text-secondary)]">
                          {renderRichText(comment.content)}
                        </p>
                        <div className="mt-1 flex items-center gap-3">
                          {user && dataService.toggleCommentLike && (
                            <button
                              type="button"
                              onClick={() => void handleToggleCommentLike(comment)}
                              aria-label={`Like comment (${comment.likesCount || 0})`}
                              className={`inline-flex items-center gap-1 text-[11px] font-medium tabular-nums transition-colors ${
                                comment.isLiked ? 'text-rose-500' : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                              }`}
                            >
                              <Heart className="h-3 w-3" fill={comment.isLiked ? 'currentColor' : 'none'} />
                              <span>{comment.likesCount || 0}</span>
                            </button>
                          )}
                          {user && (
                            <button
                              type="button"
                              onClick={() => setReplyTarget(comment)}
                              className="text-[11px] font-medium text-[var(--accent)] hover:underline"
                            >
                              Reply
                            </button>
                          )}
                        </div>
                      </div>
                    </div>

                    {replies.length > 0 && (
                      <div className="ml-8 space-y-2 border-l border-[var(--divider)] pl-3">
                        {replies.map((reply) => {
                          const canDeleteReply = Boolean(user && reply.author && user.id === reply.author.id);
                          return (
                            <div
                              key={reply.id}
                              className={`flex items-start gap-2 ${freshCommentIds.has(reply.id) ? 'animate-comment-in' : ''}`}
                            >
                              <Link to={reply.author ? `/profile/${reply.author.username}` : '#'}>
                                <Avatar
                                  src={reply.author?.avatarUrl}
                                  name={reply.author?.displayName || 'Member'}
                                  size="xs"
                                />
                              </Link>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex min-w-0 items-center gap-1.5 text-[11px]">
                                    <Link
                                      to={reply.author ? `/profile/${reply.author.username}` : '#'}
                                      className="truncate font-semibold text-[var(--text-primary)] hover:text-[var(--accent)]"
                                    >
                                      {reply.author?.displayName || 'Member'}
                                    </Link>
                                    <span className="shrink-0 text-[var(--text-muted)]">
                                      {formatDistanceToNow(new Date(reply.createdAt), { addSuffix: true })}
                                    </span>
                                  </div>
                                  {canDeleteReply && (
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteComment(reply.id)}
                                      aria-label="Delete reply"
                                      className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
                                    >
                                      <Trash2 className="h-3 w-3" />
                                    </button>
                                  )}
                                </div>
                                <p className="mt-0.5 break-words text-xs leading-relaxed text-[var(--text-secondary)]">
                                  {reply.replyToUsername && (
                                    <Link
                                      to={`/profile/${encodeURIComponent(reply.replyToUsername)}`}
                                      className="mr-1 font-medium text-[var(--accent)] hover:underline"
                                    >
                                      @{reply.replyToUsername}
                                    </Link>
                                  )}
                                  {renderRichText(reply.content)}
                                </p>
                                {user && dataService.toggleCommentLike && (
                                  <button
                                    type="button"
                                    onClick={() => void handleToggleCommentLike(reply)}
                                    aria-label={`Like reply (${reply.likesCount || 0})`}
                                    className={`mt-1 inline-flex items-center gap-1 text-[11px] font-medium tabular-nums transition-colors ${
                                      reply.isLiked ? 'text-rose-500' : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                                    }`}
                                  >
                                    <Heart className="h-3 w-3" fill={reply.isLiked ? 'currentColor' : 'none'} />
                                    <span>{reply.likesCount || 0}</span>
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {viewerOpen && mediaList.length > 0 && (
        <MediaViewer
          items={mediaList}
          initialIndex={slideIndex}
          caption={post.caption}
          onClose={() => setViewerOpen(false)}
        />
      )}
      {shareOpen && <ShareModal post={post} onClose={() => setShareOpen(false)} />}
      {reportOpen && (
        <ReportModal
          targetType="post"
          targetId={post.id}
          targetLabel={post.author ? `@${post.author.username}'s post` : 'this post'}
          onClose={() => setReportOpen(false)}
        />
      )}
      {collectionModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-[var(--scrim)] p-0 backdrop-blur-sm sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Save to collection"
          onClick={(e) => {
            if (e.target === e.currentTarget && !savingCols) setCollectionModalOpen(false);
          }}
        >
          <div className="liquid-modal animate-sheet-up sm:animate-glass-in w-full max-w-sm rounded-t-[28px] p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] sm:rounded-[28px]">
            <div className="flex items-center justify-between border-b border-[var(--divider)] pb-3">
              <h3 className="font-display text-base font-semibold text-[var(--text-primary)]">
                Save to collection
              </h3>
              <button
                type="button"
                onClick={() => setCollectionModalOpen(false)}
                aria-label="Close"
                className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3 max-h-56 space-y-1.5 overflow-y-auto">
              {loadingCols ? (
                <div className="flex justify-center py-6">
                  <Loader2 className="h-5 w-5 animate-spin text-[var(--accent)]" />
                </div>
              ) : collections.length === 0 ? (
                <p className="py-4 text-center text-xs text-[var(--text-muted)]">
                  No collections yet. Create one below or save to All saved.
                </p>
              ) : (
                collections.map((col) => {
                  const checked = selectedCols.includes(col.id);
                  return (
                    <button
                      key={col.id}
                      type="button"
                      onClick={() =>
                        setSelectedCols((prev) =>
                          prev.includes(col.id) ? prev.filter((id) => id !== col.id) : [...prev, col.id]
                        )
                      }
                      className={`flex w-full items-center justify-between rounded-2xl px-3.5 py-2.5 text-left text-xs font-medium transition-colors ${
                        checked
                          ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                          : 'text-[var(--text-primary)] hover:bg-[var(--hover-bg)]'
                      }`}
                    >
                      <span className="truncate">{col.name}</span>
                      {checked && <Check className="h-4 w-4 shrink-0" />}
                    </button>
                  );
                })
              )}
            </div>

            <div className="mt-3 flex items-center gap-2 border-t border-[var(--divider)] pt-3">
              <input
                type="text"
                value={newColName}
                onChange={(e) => setNewColName(e.target.value)}
                maxLength={40}
                placeholder="New collection name..."
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleCreateCollectionInModal();
                  }
                }}
                className="liquid-input h-9 min-w-0 flex-1 rounded-full px-3.5 text-xs"
              />
              <button
                type="button"
                disabled={creatingCol || !newColName.trim()}
                onClick={() => void handleCreateCollectionInModal()}
                className="liquid-btn-secondary inline-flex h-9 shrink-0 items-center rounded-full px-3.5 text-xs font-semibold disabled:opacity-40"
              >
                Add
              </button>
            </div>

            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCollectionModalOpen(false)}
                className="liquid-btn-secondary inline-flex h-9 items-center rounded-full px-4 text-xs font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingCols}
                onClick={() => void handleSaveToCollections()}
                className="liquid-btn-primary inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-xs font-semibold disabled:opacity-50"
              >
                {savingCols && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Save
              </button>
            </div>
          </div>
        </div>
      )}
    </article>
  );
}
