import { formatDistanceToNow } from 'date-fns';
import {
  Archive,
  Check,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { useToast } from './Toast.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { isSafeMediaUrl } from '../services/api.ts';
import { dataService } from '../services/data/index.ts';
import type { StoryArchiveItem, StoryHighlightItem } from '../types/index.ts';
import { formatFriendlyError } from '../utils/formatError.ts';

interface HighlightsSectionProps {
  profileId: string;
  isSelf: boolean;
}

const SLIDE_DURATION_MS = 5500;

export function HighlightsSection({ profileId, isSelf }: HighlightsSectionProps) {
  const { user } = useAuth();
  const { showToast } = useToast();

  const [highlights, setHighlights] = useState<StoryHighlightItem[]>([]);
  const [loading, setLoading] = useState(true);

  const [createOpen, setCreateOpen] = useState(false);
  const [archive, setArchive] = useState<StoryArchiveItem[]>([]);
  const [loadingArchive, setLoadingArchive] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [title, setTitle] = useState('');
  const [creating, setCreating] = useState(false);

  const [activeHighlight, setActiveHighlight] = useState<StoryHighlightItem | null>(null);
  const [slideIndex, setSlideIndex] = useState(0);
  const [progressPct, setProgressPct] = useState(0);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  useEffect(() => {
    if (!profileId || !dataService.getHighlights) {
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    dataService
      .getHighlights(profileId)
      .then((list) => {
        if (active) setHighlights(list);
      })
      .catch(() => {
        if (active) setHighlights([]);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [profileId]);

  const openCreateModal = async () => {
    if (!user?.id || !dataService.getStoryArchive) return;
    setCreateOpen(true);
    setSelectedIds(new Set());
    setTitle('');
    setLoadingArchive(true);
    try {
      const list = await dataService.getStoryArchive(user.id);
      setArchive(list);
    } catch (err) {
      showToast(formatFriendlyError(err, 'Unable to load story archive.'), 'error');
      setArchive([]);
    } finally {
      setLoadingArchive(false);
    }
  };

  const toggleArchiveItem = (storyId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(storyId)) {
        next.delete(storyId);
      } else if (next.size < 12) {
        next.add(storyId);
      } else {
        showToast('Up to 12 stories per highlight.', 'info');
      }
      return next;
    });
  };

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!user?.id || !dataService.createHighlight || creating) return;
    const trimmed = title.trim();
    const chosen = archive.filter((item) => selectedIds.has(item.storyId));
    if (!trimmed) {
      showToast('Give your highlight a title.', 'error');
      return;
    }
    if (chosen.length === 0) {
      showToast('Pick at least one archived story.', 'error');
      return;
    }
    setCreating(true);
    try {
      const first = chosen[0];
      const coverUrl =
        first.mediaType === 'video'
          ? first.thumbnailUrl || first.mediaUrl || ''
          : first.mediaUrl || '';
      const created = await dataService.createHighlight(user.id, {
        title: trimmed,
        coverUrl,
        coverGradient: first.bgGradient || 'from-[#0A84FF] to-[#5E5CE6]',
        items: chosen,
      });
      setHighlights((prev) => [created, ...prev]);
      setCreateOpen(false);
      showToast(`Highlight "${created.title}" added`, 'success');
    } catch (err) {
      showToast(formatFriendlyError(err, 'Unable to create highlight.'), 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleDeleteHighlight = async (hl: StoryHighlightItem) => {
    if (!user?.id || !dataService.deleteHighlight || deletingId) return;
    setDeletingId(hl.id);
    try {
      await dataService.deleteHighlight(user.id, hl.id);
      setHighlights((prev) => prev.filter((item) => item.id !== hl.id));
      setActiveHighlight(null);
      showToast('Highlight deleted', 'info');
    } catch (err) {
      showToast(formatFriendlyError(err, 'Unable to delete highlight.'), 'error');
    } finally {
      setDeletingId(null);
    }
  };

  const goNextSlide = useCallback(() => {
    if (!activeHighlight) return;
    if (slideIndex + 1 >= activeHighlight.items.length) {
      setActiveHighlight(null);
      setSlideIndex(0);
      setProgressPct(0);
    } else {
      setSlideIndex((i) => i + 1);
      setProgressPct(0);
    }
  }, [activeHighlight, slideIndex]);

  const goPrevSlide = useCallback(() => {
    setSlideIndex((i) => Math.max(0, i - 1));
    setProgressPct(0);
  }, []);

  const currentSlide = activeHighlight ? activeHighlight.items[slideIndex] || null : null;

  useEffect(() => {
    if (!activeHighlight || !currentSlide) return;
    if (currentSlide.mediaType === 'video' && currentSlide.mediaUrl) return;
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      const elapsed = Date.now() - startedAt;
      setProgressPct(Math.min(100, (elapsed / SLIDE_DURATION_MS) * 100));
      if (elapsed >= SLIDE_DURATION_MS) {
        window.clearInterval(timer);
        goNextSlide();
      }
    }, 60);
    return () => window.clearInterval(timer);
  }, [activeHighlight, currentSlide, goNextSlide]);

  useEffect(() => {
    if (!activeHighlight) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActiveHighlight(null);
      else if (e.key === 'ArrowRight') goNextSlide();
      else if (e.key === 'ArrowLeft') goPrevSlide();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeHighlight, goNextSlide, goPrevSlide]);

  if (loading) return null;
  if (highlights.length === 0 && !isSelf) return null;

  return (
    <section aria-label="Story highlights" className="liquid-surface rounded-[26px] px-4 py-3.5">
      <div className="scrollbar-none flex items-start gap-3.5 overflow-x-auto snap-x touch-pan-x">
        {isSelf && dataService.createHighlight && (
          <button
            type="button"
            onClick={() => void openCreateModal()}
            className="group flex w-[68px] shrink-0 snap-start flex-col items-center gap-1.5 transition-transform active:scale-95"
          >
            <span className="flex h-[58px] w-[58px] items-center justify-center rounded-full border border-dashed border-[var(--glass-border-strong)] bg-[var(--surface-subtle)] text-[var(--text-secondary)] transition-colors group-hover:bg-[var(--hover-bg)] group-hover:text-[var(--text-primary)]">
              <Plus className="h-5 w-5" strokeWidth={2} />
            </span>
            <span className="w-full truncate text-center text-[11px] font-medium text-[var(--text-secondary)]">
              New
            </span>
          </button>
        )}

        {highlights.map((hl) => (
          <button
            key={hl.id}
            type="button"
            onClick={() => {
              setActiveHighlight(hl);
              setSlideIndex(0);
              setProgressPct(0);
            }}
            className="group flex w-[68px] shrink-0 snap-start flex-col items-center gap-1.5 transition-transform active:scale-95"
          >
            <div className="flex h-[58px] w-[58px] items-center justify-center rounded-full border border-[var(--glass-border-strong)] p-[2px] transition-transform group-hover:scale-[1.04]">
              <div
                className={`flex h-full w-full items-center justify-center overflow-hidden rounded-full bg-gradient-to-br ${hl.coverGradient || 'from-[#0A84FF] to-[#5E5CE6]'}`}
              >
                {hl.coverUrl && isSafeMediaUrl(hl.coverUrl) ? (
                  <img
                    src={hl.coverUrl}
                    alt={hl.title}
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span className="px-1 text-center text-[9px] font-bold leading-tight text-white line-clamp-2">
                    {hl.items[0]?.text || hl.title}
                  </span>
                )}
              </div>
            </div>
            <span className="w-full truncate text-center text-[11px] font-medium text-[var(--text-primary)]">
              {hl.title}
            </span>
          </button>
        ))}

        {isSelf && highlights.length === 0 && (
          <p className="self-center px-1 text-xs text-[var(--text-muted)]">
            Pin favorite past stories as permanent highlights on your profile.
          </p>
        )}
      </div>

      {/* Create Highlight from Real Story Archive */}
      {createOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[95] flex items-end justify-center bg-[var(--scrim)] p-0 backdrop-blur-sm sm:items-center sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Create story highlight"
            onClick={(e) => {
              if (e.target === e.currentTarget && !creating) setCreateOpen(false);
            }}
          >
            <form
              onSubmit={handleCreate}
              className="liquid-modal animate-sheet-up sm:animate-glass-in flex max-h-[85dvh] w-full max-w-md flex-col rounded-t-[28px] p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] sm:rounded-[28px] sm:p-6"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Archive className="h-4 w-4 text-[var(--accent)]" />
                  <h2 className="font-display text-base font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
                    New highlight
                  </h2>
                </div>
                <button
                  type="button"
                  disabled={creating}
                  onClick={() => setCreateOpen(false)}
                  aria-label="Close"
                  className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={30}
                placeholder="Highlight title (e.g. Trips, Favorites)"
                className="liquid-input mt-4 h-10 w-full rounded-2xl px-4 text-xs"
              />

              <p className="mt-3 text-[11px] font-medium text-[var(--text-secondary)]">
                Select stories from your archive ({selectedIds.size}/12)
              </p>

              <div className="mt-2.5 flex-1 overflow-y-auto pr-1">
                {loadingArchive ? (
                  <div className="flex justify-center py-10">
                    <Loader2 className="h-5 w-5 animate-spin text-[var(--accent)]" />
                  </div>
                ) : archive.length === 0 ? (
                  <div className="rounded-2xl border border-[var(--divider)] bg-[var(--surface-subtle)] p-6 text-center">
                    <p className="text-xs font-medium text-[var(--text-primary)]">
                      No archived stories yet
                    </p>
                    <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                      Share a story from the home feed — it will automatically appear here to curate into highlights.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-3 gap-2">
                    {archive.map((item) => {
                      const selected = selectedIds.has(item.storyId);
                      const thumb =
                        item.mediaType === 'video' ? item.thumbnailUrl : item.mediaUrl;
                      return (
                        <button
                          key={item.storyId}
                          type="button"
                          onClick={() => toggleArchiveItem(item.storyId)}
                          className={`relative aspect-[3/4] overflow-hidden rounded-2xl bg-gradient-to-br ${item.bgGradient || 'from-[#0A84FF] to-[#5E5CE6]'} p-2 text-center transition-all ${
                            selected ? 'ring-2 ring-[var(--accent)] ring-offset-2 ring-offset-[var(--canvas-elevated)]' : 'opacity-85 hover:opacity-100'
                          }`}
                        >
                          {thumb && isSafeMediaUrl(thumb) && (
                            <img
                              src={thumb}
                              alt="Archived story"
                              referrerPolicy="no-referrer"
                              className="absolute inset-0 h-full w-full object-cover"
                            />
                          )}
                          <div className="absolute inset-0 bg-black/20" />
                          {item.text && (
                            <span className="relative z-10 line-clamp-3 text-[10px] font-semibold text-white drop-shadow">
                              {item.text}
                            </span>
                          )}
                          <span
                            className={`absolute right-1.5 top-1.5 z-20 flex h-5 w-5 items-center justify-center rounded-full border transition-colors ${
                              selected
                                ? 'border-white bg-[var(--accent)] text-white'
                                : 'border-white/70 bg-black/35 text-transparent'
                            }`}
                          >
                            <Check className="h-3 w-3" strokeWidth={2.5} />
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="mt-4 flex justify-end gap-2 border-t border-[var(--divider)] pt-3">
                <button
                  type="button"
                  disabled={creating}
                  onClick={() => setCreateOpen(false)}
                  className="liquid-btn-secondary inline-flex h-10 items-center rounded-full px-4 text-xs font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating || !title.trim() || selectedIds.size === 0}
                  className="liquid-btn-primary inline-flex h-10 items-center gap-1.5 rounded-full px-5 text-xs font-semibold disabled:opacity-45"
                >
                  {creating && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Save highlight
                </button>
              </div>
            </form>
          </div>,
          document.body
        )}

      {/* Highlight Viewer Portal */}
      {activeHighlight &&
        currentSlide &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[95] flex items-center justify-center bg-black/88 p-3 backdrop-blur-xl sm:p-5"
            role="dialog"
            aria-modal="true"
            aria-label={activeHighlight.title}
            onClick={(e) => {
              if (e.target === e.currentTarget) setActiveHighlight(null);
            }}
          >
            {slideIndex > 0 && (
              <button
                type="button"
                onClick={goPrevSlide}
                aria-label="Previous slide"
                className="mr-3 hidden h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-white/10 text-white backdrop-blur-md hover:bg-white/25 sm:flex"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
            )}

            <div
              className={`animate-glass-in relative flex h-[min(78dvh,640px)] w-full max-w-sm flex-col justify-between overflow-hidden rounded-[28px] bg-gradient-to-br ${currentSlide.bgGradient || activeHighlight.coverGradient} p-4 shadow-2xl sm:p-5`}
            >
              {currentSlide.mediaUrl && isSafeMediaUrl(currentSlide.mediaUrl) && (
                currentSlide.mediaType === 'video' ? (
                  <video
                    key={currentSlide.storyId}
                    src={currentSlide.mediaUrl}
                    poster={
                      currentSlide.thumbnailUrl && isSafeMediaUrl(currentSlide.thumbnailUrl)
                        ? currentSlide.thumbnailUrl
                        : undefined
                    }
                    autoPlay
                    playsInline
                    controls={false}
                    onTimeUpdate={(e) => {
                      const v = e.currentTarget;
                      if (v.duration > 0) setProgressPct(Math.min(100, (v.currentTime / v.duration) * 100));
                    }}
                    onEnded={goNextSlide}
                    className="absolute inset-0 h-full w-full bg-black object-cover"
                  />
                ) : (
                  <img
                    src={currentSlide.mediaUrl}
                    alt={activeHighlight.title}
                    referrerPolicy="no-referrer"
                    className="absolute inset-0 h-full w-full object-cover"
                  />
                )
              )}
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/50 via-transparent to-black/50" />

              <button
                type="button"
                aria-label="Previous slide"
                onClick={goPrevSlide}
                className="absolute inset-y-20 left-0 z-10 w-1/3 cursor-pointer"
              />
              <button
                type="button"
                aria-label="Next slide"
                onClick={goNextSlide}
                className="absolute inset-y-20 right-0 z-10 w-2/3 cursor-pointer"
              />

              <div className="relative z-20 space-y-3">
                <div className="flex items-center gap-1">
                  {activeHighlight.items.map((item, idx) => {
                    const width =
                      idx < slideIndex ? 100 : idx === slideIndex ? progressPct : 0;
                    return (
                      <div key={item.storyId} className="h-[2.5px] flex-1 overflow-hidden rounded-full bg-white/30">
                        <div
                          className="h-full rounded-full bg-white transition-[width] duration-75"
                          style={{ width: `${width}%` }}
                        />
                      </div>
                    );
                  })}
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-white">
                      {activeHighlight.title}
                    </p>
                    <p className="text-[10px] text-white/80">
                      {formatDistanceToNow(new Date(currentSlide.createdAt), { addSuffix: true })}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {isSelf && (
                      <button
                        type="button"
                        disabled={Boolean(deletingId)}
                        onClick={() => void handleDeleteHighlight(activeHighlight)}
                        aria-label="Delete highlight"
                        className="flex h-8 w-8 items-center justify-center rounded-full bg-black/40 text-white backdrop-blur-md hover:bg-rose-500/85"
                      >
                        {deletingId ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="h-3.5 w-3.5" />
                        )}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setActiveHighlight(null)}
                      aria-label="Close"
                      className="flex h-8 w-8 items-center justify-center rounded-full bg-black/40 text-white backdrop-blur-md hover:bg-black/65"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>

              {currentSlide.text && (
                <div className="relative z-10 my-auto py-8 text-center">
                  <p className="whitespace-pre-wrap break-words text-xl font-bold leading-snug text-white drop-shadow-md">
                    {currentSlide.text}
                  </p>
                </div>
              )}

              <div className="relative z-20 flex items-center justify-between text-[10.5px] text-white/80">
                <span>
                  {slideIndex + 1} / {activeHighlight.items.length}
                </span>
              </div>
            </div>

            {slideIndex + 1 < activeHighlight.items.length && (
              <button
                type="button"
                onClick={goNextSlide}
                aria-label="Next slide"
                className="ml-3 hidden h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-white/10 text-white backdrop-blur-md hover:bg-white/25 sm:flex"
              >
                <ChevronRight className="h-5 w-5" />
              </button>
            )}
          </div>,
          document.body
        )}
    </section>
  );
}
