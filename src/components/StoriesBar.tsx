import { formatDistanceToNow } from 'date-fns';
import { Image as ImageIcon, Loader2, Plus, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Avatar } from './Avatar.tsx';
import { useToast } from './Toast.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { isSafeMediaUrl } from '../services/api.ts';
import { dataService } from '../services/data/index.ts';
import type { StoryItem } from '../types/index.ts';

const GRADIENTS = [
  'from-[#0A84FF] to-[#5E5CE6]',
  'from-[#0071E3] to-[#32ADE6]',
  'from-[#BF5AF2] to-[#FF375F]',
  'from-[#30D158] to-[#0A84FF]',
  'from-[#FF9F0A] to-[#FF453A]',
];

export function StoriesBar() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [stories, setStories] = useState<StoryItem[]>([]);
  const [activeStory, setActiveStory] = useState<StoryItem | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [text, setText] = useState('');
  const [gradient, setGradient] = useState(GRADIENTS[0]);
  const [mediaFile, setMediaFile] = useState<File | null>(null);
  const [mediaPreview, setMediaPreview] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!user || !dataService.getStories) return;
    let active = true;
    dataService
      .getStories(user.id)
      .then((list) => {
        if (active) setStories(list);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user]);

  useEffect(() => {
    return () => {
      if (mediaPreview) URL.revokeObjectURL(mediaPreview);
    };
  }, [mediaPreview]);

  const handleFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (mediaPreview) URL.revokeObjectURL(mediaPreview);
    setMediaFile(file);
    setMediaPreview(URL.createObjectURL(file));
    e.target.value = '';
  };

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || !dataService.createStory) return;
    setSubmitting(true);
    try {
      const created = await dataService.createStory(user, {
        text: text.trim(),
        bgGradient: gradient,
        mediaFile,
      });
      setStories((prev) => [created, ...prev]);
      setText('');
      setMediaFile(null);
      if (mediaPreview) URL.revokeObjectURL(mediaPreview);
      setMediaPreview('');
      setCreateOpen(false);
      showToast('Update shared for 24 hours', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to share update.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (story: StoryItem) => {
    if (!dataService.deleteStory) return;
    try {
      await dataService.deleteStory(story.id);
      setStories((prev) => prev.filter((s) => s.id !== story.id));
      setActiveStory(null);
      showToast('Update deleted', 'info');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to delete update.', 'error');
    }
  };

  if (!user) return null;

  return (
    <section className="liquid-surface rounded-3xl p-3.5 sm:p-4">
      <div className="flex items-center gap-3 overflow-x-auto pb-0.5">
        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          className="group flex w-[68px] shrink-0 flex-col items-center gap-1.5"
        >
          <div className="relative flex h-14 w-14 items-center justify-center rounded-full border border-dashed border-[var(--accent-ring)] bg-[var(--accent-soft)] transition-colors group-hover:bg-[var(--hover-bg)]">
            <Avatar src={user.avatarUrl} name={user.displayName} size="md" />
            <span className="absolute -bottom-0.5 -right-0.5 flex h-5 w-5 items-center justify-center rounded-full border-2 border-[var(--canvas)] bg-[var(--accent)] text-[var(--text-on-accent)]">
              <Plus className="h-3 w-3" />
            </span>
          </div>
          <span className="w-full truncate text-center text-[11px] font-medium text-[var(--text-secondary)]">
            Your update
          </span>
        </button>

        {stories.map((story) => (
          <button
            key={story.id}
            type="button"
            onClick={() => setActiveStory(story)}
            className="group flex w-[68px] shrink-0 flex-col items-center gap-1.5"
          >
            <div
              className={`rounded-full bg-gradient-to-tr ${story.bgGradient} dark:from-[#404040] dark:to-[#a8a8a8] p-[2.5px] transition-transform group-hover:scale-105`}
            >
              <div className="rounded-full bg-[var(--canvas)] p-[2px]">
                <Avatar src={story.author?.avatarUrl} name={story.author?.displayName || 'Member'} size="md" />
              </div>
            </div>
            <span className="w-full truncate text-center text-[11px] text-[var(--text-secondary)]">
              {story.author?.displayName?.split(' ')[0] || 'Member'}
            </span>
          </button>
        ))}

        {stories.length === 0 && (
          <p className="min-w-0 px-2 text-xs leading-relaxed text-[var(--text-muted)]">
            Share a 24-hour status update or photo with your circle.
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
            if (e.target === e.currentTarget) setCreateOpen(false);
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
                onClick={() => setCreateOpen(false)}
                aria-label="Close"
                className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div
              className={`relative flex min-h-[170px] flex-col items-center justify-center overflow-hidden rounded-2xl bg-gradient-to-br ${gradient} p-5 text-center`}
            >
              {mediaPreview && (
                <img src={mediaPreview} alt="Preview" className="absolute inset-0 h-full w-full object-cover opacity-85" />
              )}
              <div className="absolute inset-0 bg-black/15" />
              <textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                maxLength={240}
                rows={3}
                placeholder="Write a quick moment, mood, or thought..."
                className="relative z-10 w-full resize-none bg-transparent text-center text-base font-semibold text-white placeholder-white/75 focus:outline-none drop-shadow"
              />
            </div>

            <div className="flex items-center justify-between gap-3">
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
                  ref={fileRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  className="hidden"
                  onChange={handleFile}
                />
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="liquid-btn-secondary inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium"
                >
                  <ImageIcon className="h-3.5 w-3.5" />
                  Photo
                </button>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="liquid-btn-secondary inline-flex h-10 items-center rounded-full px-4 text-xs font-medium"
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

      {/* Story Viewer Modal */}
      {activeStory && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--scrim)] p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Viewing update"
          onClick={(e) => {
            if (e.target === e.currentTarget) setActiveStory(null);
          }}
        >
          <div
            className={`animate-glass-in relative flex min-h-[380px] w-full max-w-sm flex-col justify-between overflow-hidden rounded-[28px] bg-gradient-to-br ${activeStory.bgGradient} p-5 shadow-2xl`}
          >
            {activeStory.mediaUrl && isSafeMediaUrl(activeStory.mediaUrl) && (
              <img
                src={activeStory.mediaUrl}
                alt="Story attachment"
                referrerPolicy="no-referrer"
                className="absolute inset-0 h-full w-full object-cover"
              />
            )}
            <div className="absolute inset-0 bg-black/25" />

            <div className="relative z-10 flex items-center justify-between">
              <Link
                to={activeStory.author ? `/profile/${activeStory.author.username}` : '#'}
                onClick={() => setActiveStory(null)}
                className="flex items-center gap-2.5"
              >
                <Avatar src={activeStory.author?.avatarUrl} name={activeStory.author?.displayName || 'Member'} size="xs" />
                <div>
                  <p className="text-xs font-semibold text-white">{activeStory.author?.displayName || 'Member'}</p>
                  <p className="text-[10px] text-white/80">
                    {formatDistanceToNow(new Date(activeStory.createdAt), { addSuffix: true })}
                  </p>
                </div>
              </Link>
              <div className="flex items-center gap-1">
                {user.id === activeStory.author?.id && (
                  <button
                    type="button"
                    onClick={() => handleDelete(activeStory)}
                    aria-label="Delete update"
                    className="flex h-9 w-9 items-center justify-center rounded-full bg-black/40 text-white backdrop-blur-md hover:bg-rose-500/80"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setActiveStory(null)}
                  aria-label="Close"
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-black/40 text-white backdrop-blur-md hover:bg-black/60"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {activeStory.text && (
              <div className="relative z-10 my-auto py-8 text-center">
                <p className="whitespace-pre-wrap break-words text-xl font-bold leading-snug text-white drop-shadow-md">
                  {activeStory.text}
                </p>
              </div>
            )}

            <p className="relative z-10 text-center text-[10.5px] text-white/80">
              Expires {formatDistanceToNow(new Date(activeStory.expiresAt), { addSuffix: true })}
            </p>
          </div>
        </div>
      )}
    </section>
  );
}
