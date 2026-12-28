import { Image as ImageIcon, Loader2, Video, X } from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Avatar } from './Avatar.tsx';
import { useToast } from './Toast.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { dataService } from '../services/data/index.ts';
import type { PostItem } from '../types/index.ts';

interface PostComposerProps {
  onPostCreated?: (post: PostItem) => void;
  compact?: boolean;
  placeholder?: string;
}

export function PostComposer({
  onPostCreated,
  compact = false,
  placeholder = "What's happening in your world today?",
}: PostComposerProps) {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [caption, setCaption] = useState('');
  const [mediaFile, setMediaFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [mediaKind, setMediaKind] = useState<'image' | 'video' | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const imageInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>, expected: 'image' | 'video') => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    if (previewUrl) URL.revokeObjectURL(previewUrl);

    const maxBytes = 40 * 1024 * 1024;
    if (file.size > maxBytes) {
      setError('Files must be under 40 MB.');
      e.target.value = '';
      return;
    }

    setMediaFile(file);
    setMediaKind(expected);
    setPreviewUrl(URL.createObjectURL(file));
    e.target.value = '';
  };

  const clearMedia = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl('');
    setMediaFile(null);
    setMediaKind(null);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) {
      setError('Sign in to publish posts on CLICKSY.');
      return;
    }
    if (!caption.trim() && !mediaFile) {
      setError('Write a caption or attach a photo or video.');
      return;
    }

    setSubmitting(true);
    setError('');
    try {
      const created = await dataService.createPost(user, caption.trim(), mediaFile);

      setCaption('');
      clearMedia();
      showToast('Post published', 'success');
      onPostCreated?.(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to publish post.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      className={`liquid-surface rounded-3xl ${compact ? 'p-4' : 'p-5 sm:p-6'}`}
    >
      <div className="flex items-start gap-3.5">
        <Avatar src={user?.avatarUrl} name={user?.displayName || 'You'} size="md" />
        <div className="min-w-0 flex-1">
          <textarea
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            rows={compact ? 2 : 4}
            maxLength={1500}
            placeholder={placeholder}
            aria-label="Post caption"
            className="w-full resize-none bg-transparent text-[15px] leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
          />

          {previewUrl && mediaKind && (
            <div className="relative mt-3 overflow-hidden rounded-2xl border border-[var(--glass-border)] bg-[var(--surface-subtle)]">
              {mediaKind === 'image' ? (
                <img src={previewUrl} alt="Attachment preview" className="max-h-[380px] w-full object-cover" />
              ) : (
                <video src={previewUrl} controls className="max-h-[380px] w-full bg-black" />
              )}
              <button
                type="button"
                onClick={clearMedia}
                aria-label="Remove media"
                className="absolute right-2.5 top-2.5 flex h-8 w-8 items-center justify-center rounded-full bg-black/70 text-white backdrop-blur-md transition-colors hover:bg-black/90"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          {error && <p className="mt-2.5 text-xs text-[var(--danger)]">{error}</p>}

          <div className="mt-3.5 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--divider)] pt-3">
            <div className="flex items-center gap-1">
              <input
                ref={imageInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                className="hidden"
                onChange={(e) => handleFileChange(e, 'image')}
              />
              <input
                ref={videoInputRef}
                type="file"
                accept="video/mp4,video/webm,video/quicktime"
                className="hidden"
                onChange={(e) => handleFileChange(e, 'video')}
              />
              <button
                type="button"
                onClick={() => imageInputRef.current?.click()}
                className="inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)] whitespace-nowrap"
              >
                <ImageIcon className="h-4 w-4 text-[var(--accent)]" />
                Photo
              </button>
              <button
                type="button"
                onClick={() => videoInputRef.current?.click()}
                className="inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)] whitespace-nowrap"
              >
                <Video className="h-4 w-4 text-[var(--accent)]" />
                Video
              </button>
            </div>

            <div className="flex items-center gap-3">
              {caption.length > 1200 && (
                <span className="text-xs text-[var(--text-muted)] tabular-nums">{caption.length}/1500</span>
              )}
              <button
                type="submit"
                disabled={submitting || (!caption.trim() && !mediaFile)}
                className="liquid-btn-primary inline-flex h-9 items-center justify-center gap-2 rounded-full px-5 text-xs font-semibold whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-45"
              >
                {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {submitting ? 'Publishing...' : 'Post'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </form>
  );
}
