import { formatDistanceToNow } from 'date-fns';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Eye,
  Heart,
  Image as ImageIcon,
  Loader2,
  Plus,
  Send,
  Star,
  Trash2,
  Users,
  Video,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { Avatar } from './Avatar.tsx';
import { CloseFriendsModal } from './CloseFriendsModal.tsx';
import { useToast } from './Toast.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { isSafeMediaUrl } from '../services/api.ts';
import { dataService } from '../services/data/index.ts';
import {
  extractVideoMetadata,
  formatDuration,
  validateMediaFile,
} from '../services/media/mediaService.ts';
import type { StoryItem, StoryReactionItem, StoryViewerItem } from '../types/index.ts';
import { formatFriendlyError } from '../utils/formatError.ts';

const QUICK_REACTIONS = ['❤️', '😂', '😮', '😢', '🔥', '👏'];

const GRADIENTS = [
  'from-[#0A84FF] to-[#5E5CE6]',
  'from-[#0071E3] to-[#32ADE6]',
  'from-[#BF5AF2] to-[#FF375F]',
  'from-[#30D158] to-[#0A84FF]',
  'from-[#FF9F0A] to-[#FF453A]',
];

const DEFAULT_STORY_DURATION_MS = 6000;
const SEEN_STORIES_KEY = 'clicksy_seen_stories_v1';

function readSeenStories(): Set<string> {
  try {
    const raw = localStorage.getItem(SEEN_STORIES_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

export function StoriesBar() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [stories, setStories] = useState<StoryItem[]>([]);
  const [seenIds, setSeenIds] = useState<Set<string>>(() => readSeenStories());
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [progressPct, setProgressPct] = useState(0);
  const [muted, setMuted] = useState(true);
  const [viewersOpen, setViewersOpen] = useState(false);
  const [sheetTab, setSheetTab] = useState<'viewers' | 'reactions'>('viewers');
  const [viewers, setViewers] = useState<StoryViewerItem[]>([]);
  const [reactions, setReactions] = useState<StoryReactionItem[]>([]);
  const [loadingViewers, setLoadingViewers] = useState(false);
  const [loadingReactions, setLoadingReactions] = useState(false);

  const [replyText, setReplyText] = useState('');
  const [replyFocused, setReplyFocused] = useState(false);
  const [sendingReply, setSendingReply] = useState(false);
  const [reactingEmoji, setReactingEmoji] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [text, setText] = useState('');
  const [gradient, setGradient] = useState(GRADIENTS[0]);
  const [audience, setAudience] = useState<'everyone' | 'close_friends'>('everyone');
  const [closeFriendsOpen, setCloseFriendsOpen] = useState(false);
  const [mediaFile, setMediaFile] = useState<File | null>(null);
  const [mediaKind, setMediaKind] = useState<'image' | 'video' | null>(null);
  const [mediaPreview, setMediaPreview] = useState('');
  const [videoThumbUrl, setVideoThumbUrl] = useState<string | null>(null);
  const [videoDurationSec, setVideoDurationSec] = useState<number>(0);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [createError, setCreateError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const imageFileRef = useRef<HTMLInputElement>(null);
  const videoFileRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const videoElRef = useRef<HTMLVideoElement>(null);
  const recordedViewsRef = useRef<Set<string>>(new Set());

  const activeStory = activeIndex !== null ? stories[activeIndex] || null : null;

  const markSeenLocally = useCallback((storyId: string) => {
    setSeenIds((prev) => {
      if (prev.has(storyId)) return prev;
      const next = new Set(prev);
      next.add(storyId);
      try {
        localStorage.setItem(SEEN_STORIES_KEY, JSON.stringify(Array.from(next).slice(-100)));
      } catch {
        // Ignore quota errors
      }
      return next;
    });
  }, []);

  const openStoryAt = useCallback(
    (index: number) => {
      const story = stories[index];
      if (!story) return;
      setViewersOpen(false);
      setSheetTab('viewers');
      setViewers([]);
      setReactions([]);
      setReplyText('');
      setReplyFocused(false);
      setProgressPct(0);
      setActiveIndex(index);
      markSeenLocally(story.id);
    },
    [stories, markSeenLocally]
  );

  const closeViewer = useCallback(() => {
    setActiveIndex(null);
    setViewersOpen(false);
    setReplyText('');
    setReplyFocused(false);
    setProgressPct(0);
  }, []);

  const goNext = useCallback(() => {
    setActiveIndex((prev) => {
      if (prev === null) return null;
      if (prev + 1 >= stories.length) {
        setViewersOpen(false);
        return null;
      }
      const nextStory = stories[prev + 1];
      if (nextStory) markSeenLocally(nextStory.id);
      setProgressPct(0);
      setViewersOpen(false);
      setReplyText('');
      setReplyFocused(false);
      return prev + 1;
    });
  }, [stories, markSeenLocally]);

  const goPrev = useCallback(() => {
    setActiveIndex((prev) => {
      if (prev === null) return null;
      const nextIdx = Math.max(0, prev - 1);
      setProgressPct(0);
      setViewersOpen(false);
      setReplyText('');
      setReplyFocused(false);
      return nextIdx;
    });
  }, []);

  useEffect(() => {
    if (!user || !dataService.getStories) return;
    let active = true;
    dataService
      .getStories(user.id)
      .then((list) => {
        if (!active) return;
        setStories(list);
        const alreadyViewed = list.filter((s) => s.hasViewed).map((s) => s.id);
        if (alreadyViewed.length > 0) {
          setSeenIds((prev) => {
            const next = new Set(prev);
            alreadyViewed.forEach((id) => next.add(id));
            return next;
          });
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (mediaPreview) URL.revokeObjectURL(mediaPreview);
    };
  }, [mediaPreview]);

  // Real Firestore view tracking for non-author viewers
  useEffect(() => {
    if (!activeStory || !user || !dataService.recordStoryView) return;
    if (activeStory.author?.id === user.id) return;
    if (recordedViewsRef.current.has(activeStory.id)) return;
    recordedViewsRef.current.add(activeStory.id);

    dataService
      .recordStoryView(activeStory.id, user)
      .then(() => {
        setStories((prev) =>
          prev.map((s) => (s.id === activeStory.id ? { ...s, hasViewed: true } : s))
        );
      })
      .catch(() => {
        recordedViewsRef.current.delete(activeStory.id);
      });
  }, [activeStory, user]);

  // Auto-advance progress bar for image/text stories (paused when viewers sheet open or typing a reply)
  useEffect(() => {
    if (!activeStory || viewersOpen || replyFocused || replyText.trim().length > 0) return;
    const isVideoStory = activeStory.mediaType === 'video' && Boolean(activeStory.mediaUrl);
    if (isVideoStory) return; // Video element drives progress via onTimeUpdate/onEnded

    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      const elapsed = Date.now() - startedAt;
      const pct = Math.min(100, (elapsed / DEFAULT_STORY_DURATION_MS) * 100);
      setProgressPct(pct);
      if (elapsed >= DEFAULT_STORY_DURATION_MS) {
        window.clearInterval(timer);
        goNext();
      }
    }, 60);

    return () => window.clearInterval(timer);
  }, [activeStory, viewersOpen, replyFocused, replyText, goNext]);

  // Keyboard navigation while viewing stories
  useEffect(() => {
    if (activeIndex === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (viewersOpen) setViewersOpen(false);
        else closeViewer();
      } else if (e.key === 'ArrowRight' && !viewersOpen) {
        e.preventDefault();
        goNext();
      } else if (e.key === 'ArrowLeft' && !viewersOpen) {
        e.preventDefault();
        goPrev();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeIndex, viewersOpen, closeViewer, goNext, goPrev]);

  const clearDraftMedia = () => {
    if (mediaPreview) URL.revokeObjectURL(mediaPreview);
    setMediaPreview('');
    setMediaFile(null);
    setMediaKind(null);
    setVideoThumbUrl(null);
    setVideoDurationSec(0);
  };

  const handleFile = async (e: ChangeEvent<HTMLInputElement>, expected: 'image' | 'video') => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setCreateError('');
    try {
      validateMediaFile(file, 'stories', expected);
    } catch (err) {
      setCreateError(formatFriendlyError(err, 'Unsupported media file.'));
      return;
    }

    clearDraftMedia();
    const url = URL.createObjectURL(file);
    setMediaFile(file);
    setMediaKind(expected);
    setMediaPreview(url);

    if (expected === 'video') {
      const meta = await extractVideoMetadata(file);
      setVideoThumbUrl(meta.thumbnailDataUrl);
      setVideoDurationSec(meta.durationSec);
    }
  };

  const handleCancelUpload = () => {
    abortRef.current?.abort();
  };

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || !dataService.createStory || submitting) return;
    setCreateError('');
    setSubmitting(true);
    setUploadProgress(mediaFile ? 4 : 50);
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const created = await dataService.createStory(user, {
        text: text.trim(),
        bgGradient: gradient,
        audience,
        mediaFile,
        signal: controller.signal,
        onProgress: (pct) => setUploadProgress(Math.max(4, Math.min(100, Math.round(pct)))),
      });
      setStories((prev) => [created, ...prev]);
      setText('');
      setAudience('everyone');
      clearDraftMedia();
      setUploadProgress(0);
      setCreateOpen(false);
      showToast(
        audience === 'close_friends' ? 'Shared with close friends for 24h' : 'Update shared for 24 hours',
        'success'
      );
    } catch (err) {
      if (controller.signal.aborted) {
        setCreateError('Upload canceled.');
        showToast('Upload canceled', 'info');
      } else {
        setCreateError(formatFriendlyError(err, 'Unable to share update.'));
      }
      setUploadProgress(0);
    } finally {
      abortRef.current = null;
      setSubmitting(false);
    }
  };

  const handleDelete = async (story: StoryItem) => {
    if (!dataService.deleteStory || !user) return;
    try {
      await dataService.deleteStory(story.id, user.id);
      setStories((prev) => prev.filter((s) => s.id !== story.id));
      closeViewer();
      showToast('Update deleted', 'info');
    } catch (err) {
      showToast(formatFriendlyError(err, 'Unable to delete update.'), 'error');
    }
  };

  const openViewersPanel = async (tab: 'viewers' | 'reactions' = 'viewers') => {
    if (!activeStory) return;
    setViewersOpen(true);
    setSheetTab(tab);
    if (tab === 'viewers' && dataService.getStoryViewers) {
      setLoadingViewers(true);
      try {
        const list = await dataService.getStoryViewers(activeStory.id);
        setViewers(list);
        setStories((prev) =>
          prev.map((s) => (s.id === activeStory.id ? { ...s, viewsCount: list.length } : s))
        );
      } catch (err) {
        showToast(formatFriendlyError(err, 'Unable to load viewers.'), 'error');
      } finally {
        setLoadingViewers(false);
      }
    } else if (tab === 'reactions' && dataService.getStoryReactions) {
      setLoadingReactions(true);
      try {
        const list = await dataService.getStoryReactions(activeStory.id);
        setReactions(list);
      } catch (err) {
        showToast(formatFriendlyError(err, 'Unable to load reactions.'), 'error');
      } finally {
        setLoadingReactions(false);
      }
    }
  };

  const handleReact = async (emoji: string) => {
    if (!activeStory || !user || !dataService.reactToStory || reactingEmoji) return;
    setReactingEmoji(emoji);
    try {
      await dataService.reactToStory(activeStory.id, user, emoji);
      setStories((prev) =>
        prev.map((s) => (s.id === activeStory.id ? { ...s, myReaction: emoji } : s))
      );
      showToast(`Reacted ${emoji}`, 'success');
    } catch (err) {
      showToast(formatFriendlyError(err, 'Unable to send reaction.'), 'error');
    } finally {
      setReactingEmoji(null);
    }
  };

  const handleStoryReply = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeStory?.author || !user || sendingReply) return;
    const trimmed = replyText.trim();
    if (!trimmed) return;
    setSendingReply(true);
    try {
      const conv = await dataService.getOrCreateConversation(user.id, activeStory.author.id);
      const preview = activeStory.text ? ` "${activeStory.text.slice(0, 40)}"` : '';
      await dataService.sendMessage(
        user,
        conv,
        `Replied to your story${preview}: ${trimmed}`,
        null
      );
      setReplyText('');
      setReplyFocused(false);
      showToast(`Reply sent to @${activeStory.author.username}`, 'success');
    } catch (err) {
      showToast(formatFriendlyError(err, 'Unable to send reply.'), 'error');
    } finally {
      setSendingReply(false);
    }
  };

  if (!user) return null;

  return (
    <section aria-label="Stories" className="liquid-surface rounded-[26px] px-3 py-3 sm:px-4">
      <div className="scrollbar-none flex items-start gap-3 overflow-x-auto scroll-smooth snap-x touch-pan-x sm:gap-3.5">
        <button
          type="button"
          onClick={() => {
            setCreateError('');
            setCreateOpen(true);
          }}
          className="group flex w-[68px] shrink-0 snap-start flex-col items-center gap-1.5 transition-transform active:scale-95"
        >
          <div className="relative flex h-[58px] w-[58px] items-center justify-center rounded-full border border-[var(--glass-border-strong)] bg-[var(--surface-subtle)] p-[2px] transition-colors group-hover:bg-[var(--hover-bg)]">
            <Avatar src={user.avatarUrl} name={user.displayName} size="lg" />
            <span
              aria-hidden="true"
              className="absolute -bottom-0.5 -right-0.5 flex h-5 w-5 items-center justify-center rounded-full border-2 border-[var(--canvas)] bg-[var(--accent)] text-[var(--text-on-accent)] shadow-sm"
            >
              <Plus className="h-3 w-3" strokeWidth={2.5} />
            </span>
          </div>
          <span className="w-full truncate text-center text-[11px] font-medium text-[var(--text-secondary)]">
            Your story
          </span>
        </button>

        {stories.map((story, idx) => {
          const isSeen = seenIds.has(story.id) || Boolean(story.hasViewed);
          const isCF = story.audience === 'close_friends';
          return (
            <button
              key={story.id}
              type="button"
              onClick={() => openStoryAt(idx)}
              className="group flex w-[68px] shrink-0 snap-start flex-col items-center gap-1.5 transition-transform active:scale-95"
            >
              <div className="relative">
                <div
                  className={`flex h-[58px] w-[58px] items-center justify-center rounded-full p-[2px] transition-transform group-hover:scale-[1.04] ${
                    isSeen
                      ? 'bg-[var(--divider)]'
                      : isCF
                        ? 'bg-gradient-to-tr from-emerald-600 via-emerald-400 to-teal-300'
                        : 'bg-gradient-to-tr from-[var(--text-muted)] via-[var(--text-primary)] to-[var(--text-secondary)] dark:from-white/35 dark:via-white dark:to-white/50'
                  }`}
                >
                  <div className="flex h-full w-full items-center justify-center rounded-full bg-[var(--canvas)] p-[2px]">
                    <Avatar
                      src={story.author?.avatarUrl}
                      name={story.author?.displayName || 'Member'}
                      size="lg"
                    />
                  </div>
                </div>
                {isCF && (
                  <span
                    aria-label="Close friends story"
                    className="absolute -bottom-0.5 -right-0.5 flex h-4.5 w-4.5 items-center justify-center rounded-full border-2 border-[var(--canvas)] bg-emerald-500 text-white"
                  >
                    <Star className="h-2.5 w-2.5 fill-current" />
                  </span>
                )}
              </div>
              <span
                className={`w-full truncate text-center text-[11px] ${
                  isSeen ? 'text-[var(--text-muted)]' : 'font-medium text-[var(--text-primary)]'
                }`}
              >
                {story.author?.displayName?.split(' ')[0] || story.author?.username || 'Member'}
              </span>
            </button>
          );
        })}

        {stories.length === 0 && (
          <p className="self-center min-w-0 px-1 text-xs leading-relaxed text-[var(--text-muted)]">
            Share a 24-hour photo, video, or moment with your circle.
          </p>
        )}
      </div>

      {/* Create Story Modal */}
      {createOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-[var(--scrim)] p-0 backdrop-blur-sm sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Share a 24-hour update"
          onClick={(e) => {
            if (e.target === e.currentTarget && !submitting) setCreateOpen(false);
          }}
        >
          <form
            onSubmit={handleCreate}
            className="liquid-modal animate-sheet-up sm:animate-glass-in w-full max-w-md space-y-4 rounded-t-[28px] p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] sm:rounded-[28px] sm:p-6"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
                Share a 24h update
              </h2>
              <button
                type="button"
                disabled={submitting}
                onClick={() => setCreateOpen(false)}
                aria-label="Close"
                className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)] disabled:opacity-40"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div
              className={`relative flex min-h-[210px] flex-col items-center justify-center overflow-hidden rounded-2xl bg-gradient-to-br ${gradient} p-5 text-center`}
            >
              {mediaPreview && mediaKind === 'image' && (
                <img
                  src={mediaPreview}
                  alt="Preview"
                  className="absolute inset-0 h-full w-full object-cover opacity-90"
                />
              )}
              {mediaPreview && mediaKind === 'video' && (
                <video
                  src={mediaPreview}
                  poster={videoThumbUrl || undefined}
                  muted
                  playsInline
                  controls
                  className="absolute inset-0 h-full w-full object-cover bg-black"
                />
              )}
              {mediaPreview && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={clearDraftMedia}
                  aria-label="Remove media"
                  className="absolute right-2.5 top-2.5 z-20 flex h-8 w-8 items-center justify-center rounded-full bg-black/65 text-white backdrop-blur-md hover:bg-rose-500 disabled:opacity-40"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
              {mediaKind === 'video' && videoDurationSec > 0 && (
                <span className="absolute left-2.5 top-2.5 z-20 rounded-full bg-black/65 px-2.5 py-0.5 text-[10.5px] font-semibold text-white backdrop-blur-md tabular-nums">
                  {formatDuration(videoDurationSec)}
                </span>
              )}
              <div className="pointer-events-none absolute inset-0 bg-black/20" />
              {mediaKind !== 'video' && (
                <textarea
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  disabled={submitting}
                  maxLength={240}
                  rows={3}
                  placeholder="Write a quick moment, mood, or thought..."
                  className="relative z-10 w-full resize-none bg-transparent text-center text-base font-semibold text-white placeholder-white/75 focus:outline-none drop-shadow"
                />
              )}
            </div>

            {mediaKind === 'video' && (
              <input
                type="text"
                value={text}
                onChange={(e) => setText(e.target.value)}
                disabled={submitting}
                maxLength={240}
                placeholder="Add an optional caption..."
                className="liquid-input h-10 w-full rounded-2xl px-3.5 text-xs"
              />
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                {GRADIENTS.map((g) => (
                  <button
                    key={g}
                    type="button"
                    aria-label="Select card style"
                    onClick={() => setGradient(g)}
                    className={`h-6 w-6 rounded-full bg-gradient-to-br ${g} ${
                      gradient === g ? 'ring-2 ring-[var(--accent)] ring-offset-2 ring-offset-[var(--canvas-elevated)]' : ''
                    }`}
                  />
                ))}
              </div>
              <div className="flex items-center gap-2">
                <input
                  ref={imageFileRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  className="hidden"
                  onChange={(e) => void handleFile(e, 'image')}
                />
                <input
                  ref={videoFileRef}
                  type="file"
                  accept="video/mp4,video/webm,video/quicktime"
                  className="hidden"
                  onChange={(e) => void handleFile(e, 'video')}
                />
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => imageFileRef.current?.click()}
                  className="liquid-btn-secondary inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium disabled:opacity-40"
                >
                  <ImageIcon className="h-3.5 w-3.5" />
                  Photo
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => videoFileRef.current?.click()}
                  className="liquid-btn-secondary inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium disabled:opacity-40"
                >
                  <Video className="h-3.5 w-3.5" />
                  Video
                </button>
              </div>
            </div>

            {/* Audience Selector */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="grid flex-1 grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => setAudience('everyone')}
                  className={`flex h-9 items-center justify-center gap-1.5 rounded-full border text-xs font-semibold transition-all ${
                    audience === 'everyone'
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'border-[var(--divider)] bg-[var(--surface-subtle)] text-[var(--text-secondary)] hover:bg-[var(--hover-bg)]'
                  }`}
                >
                  <Users className="h-3.5 w-3.5" />
                  Everyone
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => setAudience('close_friends')}
                  className={`flex h-9 items-center justify-center gap-1.5 rounded-full border text-xs font-semibold transition-all ${
                    audience === 'close_friends'
                      ? 'border-emerald-500 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                      : 'border-[var(--divider)] bg-[var(--surface-subtle)] text-[var(--text-secondary)] hover:bg-[var(--hover-bg)]'
                  }`}
                >
                  <Star className={`h-3.5 w-3.5 ${audience === 'close_friends' ? 'fill-current' : ''}`} />
                  Close friends
                </button>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={() => setCloseFriendsOpen(true)}
                className="shrink-0 text-[11px] font-medium text-emerald-600 hover:underline dark:text-emerald-400"
              >
                Edit list
              </button>
            </div>

            {submitting && (
              <div className="space-y-1.5 rounded-2xl border border-[var(--divider)] bg-[var(--surface-subtle)] p-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-[var(--text-primary)]">
                    Uploading story... {uploadProgress}%
                  </span>
                  {mediaFile && (
                    <button
                      type="button"
                      onClick={handleCancelUpload}
                      className="rounded-full px-2 py-0.5 text-[11px] font-semibold text-[var(--danger)] hover:bg-[var(--danger-soft)]"
                    >
                      Cancel
                    </button>
                  )}
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--hover-bg)]">
                  <div
                    className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-150"
                    style={{ width: `${uploadProgress}%` }}
                  />
                </div>
              </div>
            )}

            {createError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-2xl border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3.5 py-2.5 text-xs text-[var(--danger)]"
              >
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{createError}</span>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setCreateOpen(false)}
                className="liquid-btn-secondary inline-flex h-10 items-center rounded-full px-4 text-xs font-medium disabled:opacity-45"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting || (!text.trim() && !mediaFile)}
                className="liquid-btn-primary inline-flex h-10 items-center gap-2 rounded-full px-5 text-xs font-semibold disabled:opacity-45"
              >
                {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Share update
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Smooth Story Viewer Portal */}
      {activeStory &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[85] flex items-center justify-center bg-black/88 p-3 backdrop-blur-xl sm:p-5"
            role="dialog"
            aria-modal="true"
            aria-label="Viewing update"
            onClick={(e) => {
              if (e.target === e.currentTarget) closeViewer();
            }}
          >
            {activeIndex !== null && activeIndex > 0 && (
              <button
                type="button"
                onClick={goPrev}
                aria-label="Previous story"
                className="mr-3 hidden h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-white/10 text-white backdrop-blur-md transition-colors hover:bg-white/25 sm:flex"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
            )}

            <div
              className={`animate-glass-in relative flex h-[min(78dvh,640px)] w-full max-w-sm flex-col justify-between overflow-hidden rounded-[28px] bg-gradient-to-br ${activeStory.bgGradient} p-4 shadow-2xl sm:p-5`}
            >
              {/* Media Background */}
              {activeStory.mediaUrl && isSafeMediaUrl(activeStory.mediaUrl) && (
                activeStory.mediaType === 'video' ? (
                  <video
                    ref={videoElRef}
                    key={activeStory.id}
                    src={activeStory.mediaUrl}
                    poster={
                      activeStory.thumbnailUrl && isSafeMediaUrl(activeStory.thumbnailUrl)
                        ? activeStory.thumbnailUrl
                        : undefined
                    }
                    autoPlay
                    playsInline
                    muted={muted}
                    onTimeUpdate={(e) => {
                      const v = e.currentTarget;
                      if (v.duration > 0 && !viewersOpen) {
                        setProgressPct(Math.min(100, (v.currentTime / v.duration) * 100));
                      }
                    }}
                    onEnded={() => {
                      if (!viewersOpen) goNext();
                    }}
                    className="absolute inset-0 h-full w-full bg-black object-cover"
                  />
                ) : (
                  <img
                    src={activeStory.mediaUrl}
                    alt="Story attachment"
                    referrerPolicy="no-referrer"
                    className="absolute inset-0 h-full w-full object-cover"
                  />
                )
              )}
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/50 via-transparent to-black/55" />

              {/* Left/Right Tap Navigation Zones */}
              {!viewersOpen && (
                <>
                  <button
                    type="button"
                    aria-label="Previous story"
                    onClick={goPrev}
                    className="absolute inset-y-20 left-0 z-10 w-1/3 cursor-pointer"
                  />
                  <button
                    type="button"
                    aria-label="Next story"
                    onClick={goNext}
                    className="absolute inset-y-20 right-0 z-10 w-2/3 cursor-pointer"
                  />
                </>
              )}

              {/* Top Segmented Progress Bars + Header */}
              <div className="relative z-20 space-y-3">
                <div className="flex items-center gap-1">
                  {stories.map((s, idx) => {
                    const width =
                      activeIndex === null
                        ? 0
                        : idx < activeIndex
                          ? 100
                          : idx === activeIndex
                            ? progressPct
                            : 0;
                    return (
                      <div key={s.id} className="h-[2.5px] flex-1 overflow-hidden rounded-full bg-white/30">
                        <div
                          className="h-full rounded-full bg-white transition-[width] duration-75"
                          style={{ width: `${width}%` }}
                        />
                      </div>
                    );
                  })}
                </div>

                <div className="flex items-center justify-between gap-2">
                  <Link
                    to={activeStory.author ? `/profile/${activeStory.author.username}` : '#'}
                    onClick={closeViewer}
                    className="flex min-w-0 items-center gap-2.5"
                  >
                    <Avatar
                      src={activeStory.author?.avatarUrl}
                      name={activeStory.author?.displayName || 'Member'}
                      size="xs"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <p className="truncate text-xs font-semibold text-white">
                          {activeStory.author?.displayName || 'Member'}
                        </p>
                        {activeStory.audience === 'close_friends' && (
                          <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-500 px-1.5 py-0.5 text-[9px] font-bold text-white">
                            <Star className="h-2 w-2 fill-current" />
                            Close
                          </span>
                        )}
                      </div>
                      <p className="text-[10px] text-white/80">
                        {formatDistanceToNow(new Date(activeStory.createdAt), { addSuffix: true })}
                      </p>
                    </div>
                  </Link>
                  <div className="flex shrink-0 items-center gap-1">
                    {activeStory.mediaType === 'video' && (
                      <button
                        type="button"
                        onClick={() => setMuted((m) => !m)}
                        aria-label={muted ? 'Unmute' : 'Mute'}
                        className="flex h-8 w-8 items-center justify-center rounded-full bg-black/40 text-white backdrop-blur-md hover:bg-black/65"
                      >
                        {muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
                      </button>
                    )}
                    {user.id === activeStory.author?.id && (
                      <button
                        type="button"
                        onClick={() => void handleDelete(activeStory)}
                        aria-label="Delete update"
                        className="flex h-8 w-8 items-center justify-center rounded-full bg-black/40 text-white backdrop-blur-md hover:bg-rose-500/85"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={closeViewer}
                      aria-label="Close"
                      className="flex h-8 w-8 items-center justify-center rounded-full bg-black/40 text-white backdrop-blur-md hover:bg-black/65"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>

              {activeStory.text && (
                <div className="relative z-10 my-auto py-8 text-center">
                  <p className="whitespace-pre-wrap break-words text-xl font-bold leading-snug text-white drop-shadow-md">
                    {activeStory.text}
                  </p>
                </div>
              )}

              {/* Footer: Author Viewers/Reactions OR Non-Author Reactions + DM Reply */}
              <div className="relative z-20 space-y-2.5">
                {user.id === activeStory.author?.id ? (
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[10.5px] text-white/80">
                      Expires {formatDistanceToNow(new Date(activeStory.expiresAt), { addSuffix: true })}
                    </p>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void openViewersPanel('reactions')}
                        aria-label="View story reactions"
                        className="inline-flex items-center gap-1 rounded-full border border-white/20 bg-black/45 px-2.5 py-1 text-[11px] font-semibold text-white backdrop-blur-md hover:bg-black/65"
                      >
                        <Heart className="h-3.5 w-3.5" />
                        Reactions
                      </button>
                      <button
                        type="button"
                        onClick={() => void openViewersPanel('viewers')}
                        className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-black/45 px-3 py-1 text-[11px] font-semibold text-white backdrop-blur-md hover:bg-black/65 tabular-nums"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        {activeStory.viewsCount ?? 0} {activeStory.viewsCount === 1 ? 'view' : 'views'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="flex items-center justify-between gap-1 rounded-full bg-black/35 px-2 py-1 backdrop-blur-md">
                      {QUICK_REACTIONS.map((emoji) => {
                        const isMine = activeStory.myReaction === emoji;
                        return (
                          <button
                            key={emoji}
                            type="button"
                            disabled={Boolean(reactingEmoji)}
                            onClick={() => void handleReact(emoji)}
                            aria-label={`React with ${emoji}`}
                            className={`flex h-8 w-8 items-center justify-center rounded-full text-base transition-transform active:scale-90 ${
                              isMine
                                ? 'bg-white/30 ring-1 ring-white scale-110'
                                : 'hover:bg-white/15 hover:scale-110'
                            }`}
                          >
                            {emoji}
                          </button>
                        );
                      })}
                    </div>
                    <form onSubmit={handleStoryReply} className="flex items-center gap-2">
                      <input
                        type="text"
                        value={replyText}
                        onFocus={() => setReplyFocused(true)}
                        onBlur={() => setReplyFocused(false)}
                        onChange={(e) => setReplyText(e.target.value)}
                        maxLength={300}
                        placeholder="Reply in DM..."
                        aria-label="Reply to story"
                        className="h-9 flex-1 rounded-full border border-white/25 bg-black/40 px-4 text-xs text-white placeholder-white/70 backdrop-blur-md focus:border-white/60 focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={sendingReply || !replyText.trim()}
                        aria-label="Send story reply"
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white text-black transition-opacity hover:bg-white/90 disabled:opacity-40"
                      >
                        {sendingReply ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Send className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </form>
                  </>
                )}
              </div>

              {/* Author-only Real Viewers & Reactions Sheet */}
              {viewersOpen && (
                <div className="animate-sheet-up absolute inset-x-0 bottom-0 z-30 flex max-h-[62%] flex-col rounded-t-3xl border-t border-white/15 bg-black/88 p-4 text-white backdrop-blur-xl">
                  <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
                    <div className="flex items-center gap-1 rounded-full bg-white/10 p-0.5">
                      <button
                        type="button"
                        onClick={() => void openViewersPanel('viewers')}
                        className={`rounded-full px-3 py-1 text-[11px] font-semibold transition-colors ${
                          sheetTab === 'viewers' ? 'bg-white text-black' : 'text-white/75 hover:text-white'
                        }`}
                      >
                        Viewers ({viewers.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => void openViewersPanel('reactions')}
                        className={`rounded-full px-3 py-1 text-[11px] font-semibold transition-colors ${
                          sheetTab === 'reactions' ? 'bg-white text-black' : 'text-white/75 hover:text-white'
                        }`}
                      >
                        Reactions ({reactions.length})
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => setViewersOpen(false)}
                      aria-label="Close panel"
                      className="flex h-7 w-7 items-center justify-center rounded-full hover:bg-white/15"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="mt-2.5 flex-1 space-y-2 overflow-y-auto">
                    {sheetTab === 'viewers' ? (
                      loadingViewers ? (
                        <div className="flex justify-center py-6">
                          <Loader2 className="h-4 w-4 animate-spin text-white/80" />
                        </div>
                      ) : viewers.length === 0 ? (
                        <p className="py-6 text-center text-xs text-white/65">No views yet.</p>
                      ) : (
                        viewers.map((v) => (
                          <Link
                            key={v.viewerId}
                            to={`/profile/${v.viewerUsername}`}
                            onClick={closeViewer}
                            className="flex items-center justify-between gap-2.5 rounded-xl p-1.5 hover:bg-white/10"
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              <Avatar src={v.viewerAvatarUrl} name={v.viewerDisplayName} size="xs" />
                              <div className="min-w-0">
                                <p className="truncate text-xs font-semibold text-white">{v.viewerDisplayName}</p>
                                <p className="truncate text-[10.5px] text-white/65">@{v.viewerUsername}</p>
                              </div>
                            </div>
                            <span className="shrink-0 text-[10px] text-white/60">
                              {formatDistanceToNow(new Date(v.viewedAt), { addSuffix: true })}
                            </span>
                          </Link>
                        ))
                      )
                    ) : loadingReactions ? (
                      <div className="flex justify-center py-6">
                        <Loader2 className="h-4 w-4 animate-spin text-white/80" />
                      </div>
                    ) : reactions.length === 0 ? (
                      <p className="py-6 text-center text-xs text-white/65">No reactions yet.</p>
                    ) : (
                      reactions.map((r) => (
                        <Link
                          key={r.userId}
                          to={`/profile/${r.username}`}
                          onClick={closeViewer}
                          className="flex items-center justify-between gap-2.5 rounded-xl p-1.5 hover:bg-white/10"
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <Avatar src={r.avatarUrl} name={r.displayName} size="xs" />
                            <div className="min-w-0">
                              <p className="truncate text-xs font-semibold text-white">{r.displayName}</p>
                              <p className="truncate text-[10.5px] text-white/65">@{r.username}</p>
                            </div>
                          </div>
                          <span className="text-lg">{r.emoji}</span>
                        </Link>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {activeIndex !== null && activeIndex < stories.length - 1 && (
              <button
                type="button"
                onClick={goNext}
                aria-label="Next story"
                className="ml-3 hidden h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-white/10 text-white backdrop-blur-md transition-colors hover:bg-white/25 sm:flex"
              >
                <ChevronRight className="h-5 w-5" />
              </button>
            )}
          </div>,
          document.body
        )}

      <CloseFriendsModal open={closeFriendsOpen} onClose={() => setCloseFriendsOpen(false)} />
    </section>
  );
}
