import { Mic, Pause, Play } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

interface AudioMessagePlayerProps {
  src: string;
  durationSec?: number;
  mine?: boolean;
}

function formatSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function AudioMessagePlayer({ src, durationSec, mine }: AudioMessagePlayerProps) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [totalDuration, setTotalDuration] = useState(durationSec || 0);

  useEffect(() => {
    if (durationSec && !totalDuration) setTotalDuration(durationSec);
  }, [durationSec, totalDuration]);

  const togglePlay = () => {
    const el = audioRef.current;
    if (!el) return;
    if (el.paused) {
      el.play().catch(() => {});
    } else {
      el.pause();
    }
  };

  const progress = totalDuration > 0 ? Math.min(100, (currentTime / totalDuration) * 100) : 0;

  return (
    <div className="flex min-w-[200px] max-w-[260px] items-center gap-2.5 py-0.5">
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setCurrentTime(0);
        }}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setTotalDuration(d);
        }}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        className="hidden"
      />
      <button
        type="button"
        onClick={togglePlay}
        aria-label={playing ? 'Pause voice message' : 'Play voice message'}
        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-opacity hover:opacity-85 ${
          mine
            ? 'bg-white/20 text-white dark:bg-black/20 dark:text-black'
            : 'bg-[var(--accent-soft)] text-[var(--accent)]'
        }`}
      >
        {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 pl-0.5" />}
      </button>
      <div className="min-w-0 flex-1">
        <div
          className={`h-1.5 w-full cursor-pointer overflow-hidden rounded-full ${
            mine ? 'bg-white/25 dark:bg-black/20' : 'bg-[var(--hover-bg)]'
          }`}
          onClick={(e) => {
            const el = audioRef.current;
            if (!el || totalDuration <= 0) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
            el.currentTime = ratio * totalDuration;
            setCurrentTime(el.currentTime);
          }}
        >
          <div
            className={`h-full rounded-full transition-all ${
              mine ? 'bg-[var(--text-on-accent)]' : 'bg-[var(--accent)]'
            }`}
            style={{ width: `${progress}%` }}
          />
        </div>
        <div
          className={`mt-1 flex items-center justify-between text-[10px] tabular-nums ${
            mine ? 'opacity-80' : 'text-[var(--text-muted)]'
          }`}
        >
          <span className="inline-flex items-center gap-1">
            <Mic className="h-2.5 w-2.5" />
            Voice message
          </span>
          <span>{formatSec(playing ? currentTime : totalDuration)}</span>
        </div>
      </div>
    </div>
  );
}
