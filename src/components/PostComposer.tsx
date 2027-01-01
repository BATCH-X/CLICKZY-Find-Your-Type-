import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Image as ImageIcon,
  Loader2,
  Plus,
  Video,
  X,
} from 'lucide-react';
import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
} from 'react';
import { Avatar } from './Avatar.tsx';
import { useToast } from './Toast.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { dataService } from '../services/data/index.ts';
import {
  extractVideoMetadata,
  formatDuration,
  MEDIA_LIMITS,
  validateMediaFile,
} from '../services/media/mediaService.ts';
import type { PostItem } from '../types/index.ts';
import { formatFriendlyError } from '../utils/formatError.ts';

interface ComposerMediaItem {
  id: string;
  file: File;
  kind: 'image' | 'video';
  previewUrl: string;
  thumbnailDataUrl?: string | null;
  durationSec?: number;
  extracting?: boolean;
}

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
  const [items, setItems] = useState<ComposerMediaItem[]>([]);
  const [dragActive, setDragActive] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadStatus, setUploadStatus] = useState('');
  const [error, setError] = useState('');

  const imageInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const submittingRef = useRef(false);
  const previewUrlsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const urls = previewUrlsRef.current;
    return () => {
      abortRef.current?.abort();
      for (const url of urls) {
        URL.revokeObjectURL(url);
      }
      urls.clear();
    };
  }, []);

  const makeItemId = () =>
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;

  const revokeUrl = (url: string) => {
    if (!url) return;
    URL.revokeObjectURL(url);
    previewUrlsRef.current.delete(url);
  };

  const addFiles = async (fileList: File[], forcedKind?: 'image' | 'video') => {
    if (!fileList.length) return;
    setError('');

    // Determine whether we are adding a video or images
    const currentKind = items[0]?.kind || null;
    const firstFile = fileList[0];

    // Try validating the first file to infer mode
    let incomingKind: 'image' | 'video';
    try {
      const checked = validateMediaFile(firstFile, 'posts', forcedKind);
      if (checked.kind === 'audio') {
        setError('Audio files cannot be attached to posts. Choose photos or a video.');
        return;
      }
      incomingKind = checked.kind;
    } catch (err) {
      setError(formatFriendlyError(err, 'Unsupported file selected.'));
      return;
    }

    if (incomingKind === 'video') {
      if (currentKind === 'image' && items.length > 0) {
        setError('Remove selected photos before attaching a video, or post them separately.');
        return;
      }
      const videoFile = firstFile;
      try {
        validateMediaFile(videoFile, 'posts', 'video');
      } catch (err) {
        setError(formatFriendlyError(err, 'Invalid video file.'));
        return;
      }

      // Replace any previous video preview cleanly
      setItems((prev) => {
        prev.forEach((it) => revokeUrl(it.previewUrl));
        return [];
      });

      const id = makeItemId();
      const previewUrl = URL.createObjectURL(videoFile);
      previewUrlsRef.current.add(previewUrl);

      setItems([
        {
          id,
          file: videoFile,
          kind: 'video',
          previewUrl,
          extracting: true,
        },
      ]);

      const meta = await extractVideoMetadata(videoFile);
      setItems((prev) =>
        prev.map((it) =>
          it.id === id
            ? {
                ...it,
                durationSec: meta.durationSec,
                thumbnailDataUrl: meta.thumbnailDataUrl,
                extracting: false,
              }
            : it
        )
      );
      return;
    }

    // Photos flow
    if (currentKind === 'video') {
      setError('Remove the attached video before adding photos.');
      return;
    }

    const remaining = MEDIA_LIMITS.maxPostPhotos - items.length;
    if (remaining <= 0) {
      setError(`You can attach up to ${MEDIA_LIMITS.maxPostPhotos} photos per post.`);
      return;
    }

    const accepted: ComposerMediaItem[] = [];
    let rejectedMsg = '';
    for (const file of fileList) {
      if (accepted.length >= remaining) {
        rejectedMsg = `Maximum ${MEDIA_LIMITS.maxPostPhotos} photos per post. Extra files were skipped.`;
        break;
      }
      try {
        validateMediaFile(file, 'posts', 'image');
        const previewUrl = URL.createObjectURL(file);
        previewUrlsRef.current.add(previewUrl);
        accepted.push({
          id: makeItemId(),
          file,
          kind: 'image',
          previewUrl,
        });
      } catch (err) {
        rejectedMsg = formatFriendlyError(err, 'One or more files were skipped.');
      }
    }

    if (accepted.length > 0) {
      setItems((prev) => [...prev, ...accepted]);
    }
    if (rejectedMsg) {
      setError(rejectedMsg);
    }
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>, expected: 'image' | 'video') => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    void addFiles(files, expected);
    e.target.value = '';
  };

  const handleDrop = (e: DragEvent<HTMLFormElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    if (submitting) return;
    const files = e.dataTransfer?.files ? Array.from(e.dataTransfer.files) : [];
    if (files.length > 0) {
      void addFiles(files);
    }
  };

  const removeItem = (id: string) => {
    if (submitting) return;
    setItems((prev) => {
      const target = prev.find((it) => it.id === id);
      if (target) revokeUrl(target.previewUrl);
      return prev.filter((it) => it.id !== id);
    });
    setError('');
  };

  const moveItem = (index: number, direction: -1 | 1) => {
    if (submitting) return;
    setItems((prev) => {
      const nextIndex = index + direction;
      if (nextIndex < 0 || nextIndex >= prev.length) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(index, 1);
      copy.splice(nextIndex, 0, moved);
      return copy;
    });
  };

  const clearAllMedia = () => {
    setItems((prev) => {
      prev.forEach((it) => revokeUrl(it.previewUrl));
      return [];
    });
  };

  const handleCancelUpload = () => {
    if (abortRef.current) {
      abortRef.current.abort();
      setUploadStatus('Canceling upload...');
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submittingRef.current) return;
    if (!user) {
      setError('Sign in to publish posts.');
      return;
    }
    if (!caption.trim() && items.length === 0) {
      setError('Write a caption or attach a photo or video.');
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    setUploadProgress(items.length > 0 ? 4 : 50);
    setUploadStatus(items.length > 0 ? 'Preparing media...' : 'Publishing...');
    setError('');

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const payloadFiles = items.length === 0 ? null : items.map((it) => it.file);
      const created = await dataService.createPost(user, caption.trim(), payloadFiles, {
        signal: controller.signal,
        onProgress: (pct) => {
          setUploadProgress(Math.max(4, Math.min(100, Math.round(pct))));
        },
        onStatus: (label) => {
          setUploadStatus(label);
        },
      });

      setCaption('');
      clearAllMedia();
      setUploadProgress(0);
      setUploadStatus('');
      showToast('Post published', 'success');
      onPostCreated?.(created);
    } catch (err) {
      if (controller.signal.aborted) {
        setError('Upload canceled. Your draft is still here.');
        showToast('Upload canceled', 'info');
      } else {
        const msg = formatFriendlyError(err, 'Unable to publish post.');
        setError(msg);
      }
      setUploadProgress(0);
      setUploadStatus('');
    } finally {
      abortRef.current = null;
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const currentKind = items[0]?.kind || null;
  const isPhotoMode = currentKind === 'image';
  const isVideoMode = currentKind === 'video';
  const canAddMorePhotos = isPhotoMode && items.length < MEDIA_LIMITS.maxPostPhotos;

  return (
    <form
      onSubmit={handleSubmit}
      onDragOver={(e) => {
        e.preventDefault();
        if (!submitting && !dragActive) setDragActive(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setDragActive(false);
        }
      }}
      onDrop={handleDrop}
      className={`liquid-surface rounded-3xl transition-all ${compact ? 'p-4' : 'p-5 sm:p-6'} ${
        dragActive ? 'ring-2 ring-[var(--accent)] bg-[var(--accent-soft)]/30' : ''
      }`}
    >
      <div className="flex items-start gap-3.5">
        <Avatar src={user?.avatarUrl} name={user?.displayName || 'You'} size="md" />
        <div className="min-w-0 flex-1">
          <textarea
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            disabled={submitting}
            rows={compact ? 2 : 4}
            maxLength={1500}
            placeholder={dragActive ? 'Drop photos or a video here...' : placeholder}
            aria-label="Post caption"
            className="w-full resize-none bg-transparent text-[15px] leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none disabled:opacity-60"
          />

          {/* Photo Grid Preview with Reorder & Remove */}
          {isPhotoMode && items.length > 0 && (
            <div className="mt-3 space-y-2">
              <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                <span>
                  {items.length} / {MEDIA_LIMITS.maxPostPhotos} photos · Drag files to add or reorder with arrows
                </span>
                {!submitting && items.length > 1 && (
                  <button
                    type="button"
                    onClick={clearAllMedia}
                    className="font-medium text-[var(--text-secondary)] hover:text-[var(--danger)]"
                  >
                    Clear all
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                {items.map((item, idx) => (
                  <div
                    key={item.id}
                    className="group relative aspect-square overflow-hidden rounded-2xl border border-[var(--glass-border)] bg-[var(--surface-subtle)]"
                  >
                    <img
                      src={item.previewUrl}
                      alt={`Selected photo ${idx + 1}`}
                      className="h-full w-full object-cover"
                    />
                    <span className="absolute left-2 top-2 rounded-full bg-black/65 px-2 py-0.5 text-[10px] font-semibold text-white backdrop-blur-md tabular-nums">
                      {idx + 1}
                    </span>

                    {!submitting && (
                      <>
                        <button
                          type="button"
                          onClick={() => removeItem(item.id)}
                          aria-label={`Remove photo ${idx + 1}`}
                          className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full bg-black/70 text-white backdrop-blur-md transition-colors hover:bg-rose-500"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>

                        {items.length > 1 && (
                          <div className="absolute bottom-2 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full bg-black/65 p-1 backdrop-blur-md">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => moveItem(idx, -1)}
                              aria-label="Move photo left"
                              className="flex h-6 w-6 items-center justify-center rounded-full text-white transition-colors hover:bg-white/20 disabled:opacity-30"
                            >
                              <ArrowLeft className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === items.length - 1}
                              onClick={() => moveItem(idx, 1)}
                              aria-label="Move photo right"
                              className="flex h-6 w-6 items-center justify-center rounded-full text-white transition-colors hover:bg-white/20 disabled:opacity-30"
                            >
                              <ArrowRight className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                ))}

                {canAddMorePhotos && !submitting && (
                  <button
                    type="button"
                    onClick={() => imageInputRef.current?.click()}
                    className="flex aspect-square flex-col items-center justify-center gap-1.5 rounded-2xl border border-dashed border-[var(--glass-border-strong)] bg-[var(--surface-subtle)] text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]"
                  >
                    <Plus className="h-5 w-5 text-[var(--accent)]" />
                    Add photo
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Video Preview with Thumbnail & Duration */}
          {isVideoMode && items[0] && (
            <div className="relative mt-3 overflow-hidden rounded-2xl border border-[var(--glass-border)] bg-black">
              <video
                src={items[0].previewUrl}
                poster={items[0].thumbnailDataUrl || undefined}
                controls
                playsInline
                preload="metadata"
                className="max-h-[380px] w-full bg-black"
              />
              <div className="pointer-events-none absolute left-2.5 top-2.5 flex items-center gap-1.5">
                {items[0].extracting ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-black/70 px-2.5 py-1 text-[10.5px] font-medium text-white backdrop-blur-md">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    Analyzing...
                  </span>
                ) : items[0].durationSec ? (
                  <span className="rounded-full bg-black/70 px-2.5 py-1 text-[10.5px] font-semibold text-white backdrop-blur-md tabular-nums">
                    {formatDuration(items[0].durationSec)}
                  </span>
                ) : null}
              </div>
              {!submitting && (
                <button
                  type="button"
                  onClick={() => removeItem(items[0].id)}
                  aria-label="Remove video"
                  className="absolute right-2.5 top-2.5 flex h-8 w-8 items-center justify-center rounded-full bg-black/70 text-white backdrop-blur-md transition-colors hover:bg-rose-500"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          )}

          {/* Upload Progress & Cancel */}
          {submitting && (
            <div className="mt-3 space-y-2 rounded-2xl border border-[var(--divider)] bg-[var(--surface-subtle)] p-3">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="flex items-center gap-2 font-medium text-[var(--text-primary)]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" />
                  {uploadStatus || 'Uploading...'}
                </span>
                <div className="flex items-center gap-2.5">
                  <span className="text-[11px] font-semibold text-[var(--text-secondary)] tabular-nums">
                    {uploadProgress}%
                  </span>
                  {items.length > 0 && (
                    <button
                      type="button"
                      onClick={handleCancelUpload}
                      className="rounded-full px-2.5 py-0.5 text-[11px] font-semibold text-[var(--danger)] transition-colors hover:bg-[var(--danger-soft)]"
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </div>
              <div
                className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--hover-bg)]"
                role="progressbar"
                aria-valuenow={uploadProgress}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <div
                  className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-150"
                  style={{ width: `${uploadProgress}%` }}
                />
              </div>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="mt-3 flex items-start gap-2 rounded-2xl border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3.5 py-2.5 text-xs text-[var(--danger)]"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span className="leading-relaxed">{error}</span>
            </div>
          )}

          <div className="mt-3.5 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--divider)] pt-3">
            <div className="flex items-center gap-1">
              <input
                ref={imageInputRef}
                type="file"
                multiple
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
                disabled={submitting || isVideoMode || items.length >= MEDIA_LIMITS.maxPostPhotos}
                onClick={() => imageInputRef.current?.click()}
                className="inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)] whitespace-nowrap disabled:opacity-40"
              >
                <ImageIcon className="h-4 w-4 text-[var(--accent)]" />
                {isPhotoMode ? `Photos (${items.length})` : 'Photos'}
              </button>
              <button
                type="button"
                disabled={submitting || isPhotoMode}
                onClick={() => videoInputRef.current?.click()}
                className="inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)] whitespace-nowrap disabled:opacity-40"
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
                disabled={submitting || (!caption.trim() && items.length === 0)}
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
