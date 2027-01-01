import {
  ChevronLeft,
  ChevronRight,
  Play,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
  ZoomOut,
  AlertCircle,
} from 'lucide-react';
import { useEffect, useRef, useState, type TouchEvent } from 'react';
import { createPortal } from 'react-dom';
import { isSafeMediaUrl } from '../services/api.ts';
import { formatDuration } from '../services/media/mediaService.ts';
import type { MediaItem } from '../types/index.ts';

interface MediaViewerProps {
  items: MediaItem[];
  initialIndex?: number;
  caption?: string;
  onClose: () => void;
}

export function MediaViewer({ items, initialIndex = 0, caption, onClose }: MediaViewerProps) {
  const safeItems = items.filter((item) => item.url && isSafeMediaUrl(item.url));
  const [index, setIndex] = useState(() => Math.min(Math.max(0, initialIndex), Math.max(0, safeItems.length - 1)));
  const [zoomed, setZoomed] = useState(false);
  const [videoStarted, setVideoStarted] = useState(false);
  const [muted, setMuted] = useState(false);
  const [imageError, setImageError] = useState(false);
  const [videoError, setVideoError] = useState(false);
  const touchStartX = useRef<number | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  const current = safeItems[index];
  const hasMultiple = safeItems.length > 1;

  useEffect(() => {
    setZoomed(false);
    setVideoStarted(false);
    setImageError(false);
    setVideoError(false);
  }, [index]);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowLeft' && hasMultiple) {
        e.preventDefault();
        setIndex((prev) => (prev - 1 + safeItems.length) % safeItems.length);
      } else if (e.key === 'ArrowRight' && hasMultiple) {
        e.preventDefault();
        setIndex((prev) => (prev + 1) % safeItems.length);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, hasMultiple, safeItems.length]);

  const goPrev = () => {
    if (!hasMultiple) return;
    setIndex((prev) => (prev - 1 + safeItems.length) % safeItems.length);
  };

  const goNext = () => {
    if (!hasMultiple) return;
    setIndex((prev) => (prev + 1) % safeItems.length);
  };

  const handleTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    if (zoomed || e.touches.length !== 1) return;
    touchStartX.current = e.touches[0].clientX;
  };

  const handleTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
    if (zoomed || touchStartX.current === null || !hasMultiple) return;
    const dx = e.changedTouches[0].clientX - touchStartX.current;
    touchStartX.current = null;
    if (Math.abs(dx) > 48) {
      if (dx < 0) goNext();
      else goPrev();
    }
  };

  const handleStartVideo = () => {
    setVideoStarted(true);
    window.requestAnimationFrame(() => {
      videoRef.current?.play().catch(() => {});
    });
  };

  const toggleMute = () => {
    setMuted((prev) => {
      const next = !prev;
      if (videoRef.current) videoRef.current.muted = next;
      return next;
    });
  };

  if (!current || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[90] flex flex-col bg-black/92 backdrop-blur-xl animate-glass-in"
      role="dialog"
      aria-modal="true"
      aria-label="Media viewer"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {/* Top Bar */}
      <div className="flex shrink-0 items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-2.5">
          {hasMultiple && (
            <span className="rounded-full border border-white/15 bg-white/10 px-3 py-1 text-xs font-semibold text-white backdrop-blur-md tabular-nums">
              {index + 1} / {safeItems.length}
            </span>
          )}
          {current.type === 'video' && current.durationSec ? (
            <span className="rounded-full border border-white/15 bg-white/10 px-2.5 py-1 text-xs font-medium text-white/90 backdrop-blur-md tabular-nums">
              {formatDuration(current.durationSec)}
            </span>
          ) : null}
        </div>

        <div className="flex items-center gap-2">
          {current.type === 'image' && !imageError && (
            <button
              type="button"
              onClick={() => setZoomed((z) => !z)}
              aria-label={zoomed ? 'Zoom out' : 'Zoom in'}
              className="flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-white/10 text-white backdrop-blur-md transition-colors hover:bg-white/20"
            >
              {zoomed ? <ZoomOut className="h-4 w-4" /> : <ZoomIn className="h-4 w-4" />}
            </button>
          )}
          {current.type === 'video' && videoStarted && !videoError && (
            <button
              type="button"
              onClick={toggleMute}
              aria-label={muted ? 'Unmute video' : 'Mute video'}
              className="flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-white/10 text-white backdrop-blur-md transition-colors hover:bg-white/20"
            >
              {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close media viewer"
            className="flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-white/10 text-white backdrop-blur-md transition-colors hover:bg-white/25"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Main Media Stage */}
      <div
        className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden px-3 py-2 sm:px-14"
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        {hasMultiple && (
          <button
            type="button"
            onClick={goPrev}
            aria-label="Previous media"
            className="absolute left-3 top-1/2 z-20 hidden -translate-y-1/2 items-center justify-center rounded-full border border-white/20 bg-black/50 p-2.5 text-white backdrop-blur-md transition-colors hover:bg-white/20 sm:flex"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
        )}

        {current.type === 'image' ? (
          imageError ? (
            <div className="flex flex-col items-center gap-2 rounded-3xl border border-white/15 bg-white/5 p-8 text-center text-white/80">
              <AlertCircle className="h-7 w-7 text-rose-400" />
              <p className="text-sm font-medium">Unable to load this image</p>
              <button
                type="button"
                onClick={() => setImageError(false)}
                className="mt-1 rounded-full bg-white/15 px-4 py-1.5 text-xs font-semibold text-white hover:bg-white/25"
              >
                Retry
              </button>
            </div>
          ) : (
            <div
              className={`flex max-h-full max-w-full items-center justify-center ${
                zoomed ? 'cursor-zoom-out overflow-auto' : 'cursor-zoom-in'
              }`}
              onClick={() => setZoomed((z) => !z)}
            >
              <img
                src={current.url}
                alt={caption ? caption.slice(0, 100) : `Media ${index + 1}`}
                referrerPolicy="no-referrer"
                onError={() => setImageError(true)}
                className={`max-h-[82dvh] max-w-full rounded-2xl object-contain shadow-2xl transition-transform duration-300 ease-out select-none ${
                  zoomed ? 'scale-150 sm:scale-[2]' : 'scale-100'
                }`}
              />
            </div>
          )
        ) : videoError ? (
          <div className="flex flex-col items-center gap-2 rounded-3xl border border-white/15 bg-white/5 p-8 text-center text-white/80">
            <AlertCircle className="h-7 w-7 text-rose-400" />
            <p className="text-sm font-medium">Unable to play this video</p>
            <button
              type="button"
              onClick={() => {
                setVideoError(false);
                setVideoStarted(true);
              }}
              className="mt-1 rounded-full bg-white/15 px-4 py-1.5 text-xs font-semibold text-white hover:bg-white/25"
            >
              Retry
            </button>
          </div>
        ) : !videoStarted && current.thumbnailUrl && isSafeMediaUrl(current.thumbnailUrl) ? (
          <button
            type="button"
            onClick={handleStartVideo}
            aria-label="Play video"
            className="group relative flex max-h-[82dvh] max-w-full items-center justify-center overflow-hidden rounded-2xl bg-black shadow-2xl"
          >
            <img
              src={current.thumbnailUrl}
              alt={caption ? caption.slice(0, 100) : 'Video preview'}
              referrerPolicy="no-referrer"
              className="max-h-[82dvh] max-w-full object-contain opacity-90 transition-opacity group-hover:opacity-100"
            />
            <span className="absolute flex h-16 w-16 items-center justify-center rounded-full border border-white/30 bg-black/55 text-white backdrop-blur-md transition-transform group-hover:scale-105">
              <Play className="ml-0.5 h-7 w-7" fill="currentColor" />
            </span>
            {current.durationSec ? (
              <span className="absolute bottom-3 right-3 rounded-full bg-black/65 px-2.5 py-1 text-xs font-semibold text-white backdrop-blur-md tabular-nums">
                {formatDuration(current.durationSec)}
              </span>
            ) : null}
          </button>
        ) : (
          <video
            ref={videoRef}
            src={current.url}
            poster={current.thumbnailUrl && isSafeMediaUrl(current.thumbnailUrl) ? current.thumbnailUrl : undefined}
            controls
            autoPlay
            playsInline
            muted={muted}
            onPlay={() => setVideoStarted(true)}
            onError={() => setVideoError(true)}
            className="max-h-[82dvh] max-w-full rounded-2xl bg-black shadow-2xl"
          />
        )}

        {hasMultiple && (
          <button
            type="button"
            onClick={goNext}
            aria-label="Next media"
            className="absolute right-3 top-1/2 z-20 hidden -translate-y-1/2 items-center justify-center rounded-full border border-white/20 bg-black/50 p-2.5 text-white backdrop-blur-md transition-colors hover:bg-white/20 sm:flex"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        )}
      </div>

      {/* Bottom Dots & Caption */}
      {(hasMultiple || caption) && (
        <div className="shrink-0 space-y-2 px-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] pt-2 text-center">
          {hasMultiple && (
            <div className="flex items-center justify-center gap-1.5">
              {safeItems.map((_, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => setIndex(i)}
                  aria-label={`View media ${i + 1}`}
                  className={`h-1.5 rounded-full transition-all ${
                    i === index ? 'w-5 bg-white' : 'w-1.5 bg-white/40 hover:bg-white/70'
                  }`}
                />
              ))}
            </div>
          )}
          {caption && (
            <p className="mx-auto line-clamp-2 max-w-2xl text-xs leading-relaxed text-white/80 sm:text-sm">
              {caption}
            </p>
          )}
        </div>
      )}
    </div>,
    document.body
  );
}
