import { formatDistanceToNow } from 'date-fns';
import {
  CornerDownRight,
  Flag,
  Heart,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Repeat2,
  Send,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Avatar } from './Avatar.tsx';
import { ReportModal } from './ReportModal.tsx';
import { ShareModal } from './ShareModal.tsx';
import { useToast } from './Toast.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { isSafeMediaUrl } from '../services/api.ts';
import { dataService } from '../services/data/index.ts';
import type { CommentItem, PostItem } from '../types/index.ts';

interface PostCardProps {
  post: PostItem;
  onPostUpdated?: (post: PostItem) => void;
  onPostDeleted?: (postId: string) => void;
  defaultShowComments?: boolean;
  showFollowButton?: boolean;
}

export function PostCard({
  post,
  onPostUpdated,
  onPostDeleted,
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
  const [followBusy, setFollowBusy] = useState(false);

  const [showComments, setShowComments] = useState(defaultShowComments);
  const [comments, setComments] = useState<CommentItem[]>([]);
  const [loadingComments, setLoadingComments] = useState(false);
  const [commentsLoaded, setCommentsLoaded] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [replyTarget, setReplyTarget] = useState<CommentItem | null>(null);
  const [submittingComment, setSubmittingComment] = useState(false);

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
    if (!requireLogin() || !user || !post.author) return;
    setFollowBusy(true);
    try {
      const res = await dataService.toggleFollow(user, post.author.id, post.author.isPrivate);
      setFollowingAuthor(res.isFollowing);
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
      onPostUpdated?.({ ...post, isLiked: res.isLiked, likesCount: res.likesCount });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to update like.', 'error');
    }
  };

  const handleRepost = async () => {
    if (!requireLogin() || !user) return;
    try {
      const res = await dataService.toggleRepost(user, post);
      onPostUpdated?.({ ...post, isReposted: res.isReposted, repostsCount: res.repostsCount });
      showToast(res.isReposted ? 'Reposted to your profile' : 'Repost removed', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to update repost.', 'error');
    }
  };

  const loadComments = async () => {
    setLoadingComments(true);
    try {
      const list = await dataService.getComments(post.id);
      setComments(list);
      setCommentsLoaded(true);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to load comments.', 'error');
    } finally {
      setLoadingComments(false);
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
      setComments((prev) => [...prev, res.comment]);
      setCommentText('');
      setReplyTarget(null);
      onPostUpdated?.({ ...post, commentsCount: res.commentsCount });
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
    <article className="liquid-surface rounded-3xl p-4 transition-colors sm:p-5">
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
        <Link to={authorPath} className="group flex min-w-0 items-center gap-3">
          <Avatar src={post.author?.avatarUrl} name={post.author?.displayName || 'Member'} size="md" />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="truncate text-[14.5px] font-semibold tracking-[-0.01em] text-[var(--text-primary)] group-hover:text-[var(--accent)]">
                {post.author?.displayName || 'Member'}
              </span>
              <span className="truncate text-xs text-[var(--text-muted)]">@{post.author?.username || 'member'}</span>
            </div>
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
        </Link>

        <div className="flex shrink-0 items-center gap-1.5">
          {showFollowButton && user && post.author && !isOwner && !followingAuthor && (
            <button
              type="button"
              disabled={followBusy}
              onClick={handleFollowAuthor}
              className="liquid-btn-contrast rounded-full px-3.5 py-1.5 text-xs font-semibold disabled:opacity-50"
            >
              Follow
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
                <div className="liquid-menu animate-glass-in absolute right-0 top-10 z-20 w-40 rounded-2xl p-1.5">
                  {isOwner ? (
                    <>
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
            {post.caption}
          </p>
        )
      )}

      {/* Media */}
      {post.mediaUrl && isSafeMediaUrl(post.mediaUrl) && (
        <div className="mt-3.5 overflow-hidden rounded-2xl border border-[var(--glass-border)] bg-[var(--surface-subtle)]">
          {post.mediaType === 'video' ? (
            <video src={post.mediaUrl} controls preload="metadata" className="max-h-[520px] w-full bg-black" />
          ) : (
            <img
              src={post.mediaUrl}
              alt={post.caption ? post.caption.slice(0, 80) : 'Post image'}
              referrerPolicy="no-referrer"
              loading="lazy"
              className="max-h-[520px] w-full object-cover"
            />
          )}
        </div>
      )}

      {/* Single-Line Action Bar */}
      <div className="mt-3.5 flex items-center justify-between border-t border-[var(--divider)] pt-2.5">
        <button
          type="button"
          onClick={handleLike}
          className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors tabular-nums ${
            post.isLiked
              ? 'text-rose-500 hover:bg-rose-500/10'
              : 'text-[var(--text-secondary)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]'
          }`}
        >
          <Heart className="h-[17px] w-[17px]" fill={post.isLiked ? 'currentColor' : 'none'} />
          <span>{post.likesCount}</span>
        </button>

        <button
          type="button"
          onClick={toggleComments}
          className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors tabular-nums ${
            showComments
              ? 'text-[var(--accent)] hover:bg-[var(--accent-soft)]'
              : 'text-[var(--text-secondary)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]'
          }`}
        >
          <MessageSquare className="h-[17px] w-[17px]" />
          <span>{post.commentsCount}</span>
        </button>

        <button
          type="button"
          onClick={handleRepost}
          className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors tabular-nums ${
            post.isReposted
              ? 'text-[var(--accent)] hover:bg-[var(--accent-soft)]'
              : 'text-[var(--text-secondary)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]'
          }`}
        >
          <Repeat2 className="h-[17px] w-[17px]" />
          <span>{post.repostsCount}</span>
        </button>

        <button
          type="button"
          onClick={() => setShareOpen(true)}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full px-3 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]"
        >
          <Share2 className="h-[16px] w-[16px]" />
          <span className="hidden sm:inline">Share</span>
        </button>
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
                  <div key={comment.id} className="space-y-2">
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
                          {comment.content}
                        </p>
                        {user && (
                          <button
                            type="button"
                            onClick={() => setReplyTarget(comment)}
                            className="mt-1 text-[11px] font-medium text-[var(--accent)] hover:underline"
                          >
                            Reply
                          </button>
                        )}
                      </div>
                    </div>

                    {replies.length > 0 && (
                      <div className="ml-8 space-y-2 border-l border-[var(--divider)] pl-3">
                        {replies.map((reply) => {
                          const canDeleteReply = Boolean(user && reply.author && user.id === reply.author.id);
                          return (
                            <div key={reply.id} className="flex items-start gap-2">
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
                                    <span className="mr-1 font-medium text-[var(--accent)]">@{reply.replyToUsername}</span>
                                  )}
                                  {reply.content}
                                </p>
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

      {shareOpen && <ShareModal post={post} onClose={() => setShareOpen(false)} />}
      {reportOpen && (
        <ReportModal
          targetType="post"
          targetId={post.id}
          targetLabel={post.author ? `@${post.author.username}'s post` : 'this post'}
          onClose={() => setReportOpen(false)}
        />
      )}
    </article>
  );
}
