import { Loader2, Mic, Pause, Play, Send, Square, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useToast } from './Toast.tsx';

interface VoicemailRecorderProps {
  disabled?: boolean;
  onCancel: () => void;
  onSend: (file: File, durationSec: number, onProgress: (pct: number) => void) => Promise<void>;
}

const MAX_RECORD_SEC = 120;

function formatSec(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function pickSupportedMime(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
  return candidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
}

export function VoicemailRecorder({ disabled, onCancel, onSend }: VoicemailRecorderProps) {
  const { showToast } = useToast();
  const [state, setState] = useState<'idle' | 'recording' | 'preview' | 'uploading'>('idle');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [uploadPct, setUploadPct] = useState(0);
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [isPlayingPreview, setIsPlayingPreview] = useState(false);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const audioRef = useRef<HTMLAudioElement>(null);

  const stopTracks = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      stopTracks();
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        try {
          recorderRef.current.stop();
        } catch {
          // Ignore
        }
      }
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const startRecording = async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      showToast('Voice recording is not supported in this browser.', 'error');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const mimeType = pickSupportedMime();
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recorderRef.current = recorder;
      chunksRef.current = [];
      setElapsedSec(0);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = () => {
        const finalType = recorder.mimeType || mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: finalType });
        stopTracks();
        if (blob.size === 0) {
          setState('idle');
          return;
        }
        if (previewUrl) URL.revokeObjectURL(previewUrl);
        setAudioBlob(blob);
        setPreviewUrl(URL.createObjectURL(blob));
        setState('preview');
      };

      recorder.start(250);
      setState('recording');
      timerRef.current = window.setInterval(() => {
        setElapsedSec((prev) => {
          if (prev + 1 >= MAX_RECORD_SEC) {
            if (recorderRef.current && recorderRef.current.state === 'recording') {
              recorderRef.current.stop();
            }
            return MAX_RECORD_SEC;
          }
          return prev + 1;
        });
      }, 1000);
    } catch (err) {
      stopTracks();
      const name = err && typeof err === 'object' && 'name' in err ? String((err as { name?: string }).name) : '';
      showToast(
        name === 'NotAllowedError'
          ? 'Microphone permission denied. Allow microphone access to record a voice message.'
          : 'Could not start voice recording.',
        'error'
      );
    }
  };

  const stopRecording = () => {
    if (recorderRef.current && recorderRef.current.state === 'recording') {
      recorderRef.current.stop();
    }
  };

  const resetDraft = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl('');
    setAudioBlob(null);
    setElapsedSec(0);
    setIsPlayingPreview(false);
    setUploadPct(0);
    setState('idle');
  };

  const handleTogglePreview = () => {
    const el = audioRef.current;
    if (!el) return;
    if (el.paused) {
      el.play().catch(() => {});
      setIsPlayingPreview(true);
    } else {
      el.pause();
      setIsPlayingPreview(false);
    }
  };

  const handleSend = async () => {
    if (!audioBlob || disabled) return;
    setState('uploading');
    setUploadPct(5);
    const mime = (audioBlob.type || 'audio/webm').split(';')[0];
    const ext = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm';
    const file = new File([audioBlob], `voicemail_${Date.now()}.${ext}`, { type: mime });
    try {
      await onSend(file, Math.max(1, elapsedSec), (pct) => setUploadPct(pct));
      resetDraft();
      onCancel();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to send voice message.', 'error');
      setState('preview');
    }
  };

  // Auto-start recording when opened
  useEffect(() => {
    startRecording();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="liquid-inset flex flex-col gap-2 rounded-2xl px-3.5 py-2.5">
      {previewUrl && (
        <audio
          ref={audioRef}
          src={previewUrl}
          onEnded={() => setIsPlayingPreview(false)}
          onPause={() => setIsPlayingPreview(false)}
          onPlay={() => setIsPlayingPreview(true)}
          className="hidden"
        />
      )}

      <div className="flex items-center gap-2.5">
        {state === 'recording' ? (
          <>
            <span className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-rose-500" />
            <span className="text-xs font-medium text-[var(--text-primary)] tabular-nums">
              Recording {formatSec(elapsedSec)}
            </span>
            <span className="ml-auto text-[10.5px] text-[var(--text-muted)]">Max 2:00</span>
            <button
              type="button"
              onClick={stopRecording}
              aria-label="Stop recording"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-rose-500 text-white hover:opacity-90"
            >
              <Square className="h-3.5 w-3.5" fill="currentColor" />
            </button>
            <button
              type="button"
              onClick={() => {
                if (recorderRef.current && recorderRef.current.state === 'recording') {
                  recorderRef.current.ondataavailable = null;
                  recorderRef.current.onstop = null;
                  recorderRef.current.stop();
                }
                stopTracks();
                onCancel();
              }}
              aria-label="Cancel recording"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--hover-bg)]"
            >
              <X className="h-4 w-4" />
            </button>
          </>
        ) : state === 'preview' ? (
          <>
            <button
              type="button"
              onClick={handleTogglePreview}
              aria-label={isPlayingPreview ? 'Pause preview' : 'Play preview'}
              className="liquid-btn-contrast flex h-8 w-8 shrink-0 items-center justify-center rounded-full"
            >
              {isPlayingPreview ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5 pl-0.5" />}
            </button>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium text-[var(--text-primary)]">Voice message ready</p>
              <p className="text-[10.5px] text-[var(--text-muted)] tabular-nums">{formatSec(elapsedSec)}</p>
            </div>
            <button
              type="button"
              onClick={() => {
                resetDraft();
                onCancel();
              }}
              aria-label="Discard voice message"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
            >
              <Trash2 className="h-4 w-4" />
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={handleSend}
              aria-label="Send voice message"
              className="liquid-btn-primary flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
              Send
            </button>
          </>
        ) : state === 'uploading' ? (
          <div className="flex w-full items-center gap-3">
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[var(--accent)]" />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium text-[var(--text-primary)]">
                Uploading voicemail... {uploadPct}%
              </p>
              <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-[var(--hover-bg)]">
                <div
                  className="h-full rounded-full bg-[var(--accent)] transition-all"
                  style={{ width: `${Math.max(5, uploadPct)}%` }}
                />
              </div>
            </div>
          </div>
        ) : (
          <div className="flex w-full items-center justify-between gap-2">
            <button
              type="button"
              onClick={startRecording}
              className="liquid-btn-primary inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold"
            >
              <Mic className="h-3.5 w-3.5" />
              Start recording
            </button>
            <button
              type="button"
              onClick={onCancel}
              className="text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              Cancel
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
