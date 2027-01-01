import {
  Camera,
  CameraOff,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  RefreshCw,
  Video,
} from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useCall } from '../context/CallContext.tsx';
import { Avatar } from './Avatar.tsx';

function formatCallDuration(totalSec: number): string {
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function CallOverlay() {
  const {
    phase,
    peer,
    callType,
    localStream,
    remoteStream,
    isMuted,
    isCameraOff,
    canSwitchCamera,
    durationSec,
    statusMessage,
    acceptCall,
    declineCall,
    endCall,
    toggleMute,
    toggleCamera,
    switchCamera,
  } = useCall();

  const localVideoRef = useRef<HTMLVideoElement>(null);
  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  const remoteAudioRef = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    if (localVideoRef.current && localStream) {
      localVideoRef.current.srcObject = localStream;
    }
  }, [localStream, phase]);

  useEffect(() => {
    if (remoteStream) {
      if (remoteVideoRef.current) remoteVideoRef.current.srcObject = remoteStream;
      if (remoteAudioRef.current) remoteAudioRef.current.srcObject = remoteStream;
    }
  }, [remoteStream, phase]);

  if (phase === 'idle' || !peer) return null;

  const isVideo = callType === 'video';
  const showVideoLayout = isVideo && (phase === 'connected' || phase === 'connecting' || phase === 'calling');

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${isVideo ? 'Video' : 'Voice'} call with ${peer.displayName}`}
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 p-4 backdrop-blur-xl"
    >
      {/* Hidden audio element ensures voice playback on audio-only calls */}
      <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />

      {phase === 'incoming' ? (
        <div className="liquid-surface flex w-full max-w-sm flex-col items-center rounded-[32px] p-8 text-center shadow-2xl">
          <div className="relative">
            <span className="absolute -inset-2 animate-ping rounded-full bg-[var(--accent)] opacity-25" />
            <Avatar src={peer.avatarUrl} name={peer.displayName} size="xl" />
          </div>
          <h2 className="mt-5 font-display text-xl font-semibold text-[var(--text-primary)]">
            {peer.displayName}
          </h2>
          <p className="mt-1 text-xs text-[var(--text-muted)]">@{peer.username}</p>
          <p className="mt-3 inline-flex items-center gap-1.5 text-sm text-[var(--text-secondary)]">
            {isVideo ? <Video className="h-4 w-4 text-[var(--accent)]" /> : <Phone className="h-4 w-4 text-[var(--accent)]" />}
            Incoming {isVideo ? 'video' : 'voice'} call...
          </p>

          <div className="mt-8 flex items-center gap-6">
            <button
              type="button"
              onClick={declineCall}
              aria-label="Decline call"
              className="flex h-14 w-14 items-center justify-center rounded-full bg-rose-500 text-white shadow-lg transition-transform hover:scale-105 active:scale-95"
            >
              <PhoneOff className="h-6 w-6" />
            </button>
            <button
              type="button"
              onClick={acceptCall}
              aria-label="Accept call"
              className="flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500 text-white shadow-lg transition-transform hover:scale-105 active:scale-95"
            >
              {isVideo ? <Video className="h-6 w-6" /> : <Phone className="h-6 w-6" />}
            </button>
          </div>
        </div>
      ) : showVideoLayout ? (
        <div className="relative flex h-[min(680px,calc(100dvh-2rem))] w-full max-w-4xl flex-col overflow-hidden rounded-[32px] border border-white/15 bg-black shadow-2xl">
          {/* Remote Video */}
          <video
            ref={remoteVideoRef}
            autoPlay
            playsInline
            className="h-full w-full object-cover"
          />

          {/* Waiting overlay before remote video arrives */}
          {(phase === 'calling' || phase === 'connecting') && (
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center bg-black/55 text-white">
              <Avatar src={peer.avatarUrl} name={peer.displayName} size="xl" />
              <p className="mt-4 font-display text-xl font-semibold">{peer.displayName}</p>
              <p className="mt-1 text-sm text-white/75">{statusMessage || 'Calling...'}</p>
            </div>
          )}

          {/* Top Bar */}
          <div className="absolute left-4 right-4 top-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 rounded-full bg-black/50 px-3.5 py-2 text-white backdrop-blur-md">
              <Avatar src={peer.avatarUrl} name={peer.displayName} size="xs" />
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold">{peer.displayName}</p>
                <p className="text-[10.5px] text-white/75 tabular-nums">
                  {phase === 'connected' ? formatCallDuration(durationSec) : statusMessage || 'Connecting...'}
                </p>
              </div>
            </div>
          </div>

          {/* Local PiP Preview */}
          <div className="absolute bottom-24 right-4 h-36 w-28 overflow-hidden rounded-2xl border border-white/25 bg-black shadow-xl sm:h-44 sm:w-32">
            <video
              ref={localVideoRef}
              autoPlay
              muted
              playsInline
              className={`h-full w-full object-cover ${isCameraOff ? 'hidden' : 'scale-x-[-1]'}`}
            />
            {isCameraOff && (
              <div className="flex h-full w-full items-center justify-center bg-zinc-900 text-white/70">
                <CameraOff className="h-5 w-5" />
              </div>
            )}
          </div>

          {/* Controls */}
          <div className="absolute bottom-5 left-1/2 flex -translate-x-1/2 items-center gap-3 rounded-full border border-white/15 bg-black/60 px-4 py-2.5 backdrop-blur-lg">
            <button
              type="button"
              onClick={toggleMute}
              aria-label={isMuted ? 'Unmute microphone' : 'Mute microphone'}
              className={`flex h-12 w-12 items-center justify-center rounded-full transition-colors ${
                isMuted ? 'bg-white text-black' : 'bg-white/15 text-white hover:bg-white/25'
              }`}
            >
              {isMuted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
            </button>
            <button
              type="button"
              onClick={toggleCamera}
              aria-label={isCameraOff ? 'Turn camera on' : 'Turn camera off'}
              className={`flex h-12 w-12 items-center justify-center rounded-full transition-colors ${
                isCameraOff ? 'bg-white text-black' : 'bg-white/15 text-white hover:bg-white/25'
              }`}
            >
              {isCameraOff ? <CameraOff className="h-5 w-5" /> : <Camera className="h-5 w-5" />}
            </button>
            {canSwitchCamera && (
              <button
                type="button"
                onClick={switchCamera}
                aria-label="Switch camera"
                className="flex h-12 w-12 items-center justify-center rounded-full bg-white/15 text-white transition-colors hover:bg-white/25"
              >
                <RefreshCw className="h-5 w-5" />
              </button>
            )}
            <button
              type="button"
              onClick={endCall}
              aria-label="End call"
              className="flex h-12 w-12 items-center justify-center rounded-full bg-rose-500 text-white transition-transform hover:scale-105"
            >
              <PhoneOff className="h-5 w-5" />
            </button>
          </div>
        </div>
      ) : (
        <div className="liquid-surface flex w-full max-w-sm flex-col items-center rounded-[32px] p-8 text-center shadow-2xl">
          <Avatar src={peer.avatarUrl} name={peer.displayName} size="xl" />
          <h2 className="mt-5 font-display text-xl font-semibold text-[var(--text-primary)]">
            {peer.displayName}
          </h2>
          <p className="mt-1 text-xs text-[var(--text-muted)]">@{peer.username}</p>
          <p className="mt-3 text-sm font-medium text-[var(--text-secondary)] tabular-nums">
            {phase === 'connected' ? formatCallDuration(durationSec) : statusMessage || 'Calling...'}
          </p>

          <div className="mt-8 flex items-center gap-4">
            <button
              type="button"
              onClick={toggleMute}
              aria-label={isMuted ? 'Unmute microphone' : 'Mute microphone'}
              className={`flex h-13 w-13 items-center justify-center rounded-full transition-colors ${
                isMuted
                  ? 'bg-[var(--text-primary)] text-[var(--canvas)]'
                  : 'liquid-btn-secondary'
              }`}
            >
              {isMuted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
            </button>
            <button
              type="button"
              onClick={endCall}
              aria-label="End call"
              className="flex h-14 w-14 items-center justify-center rounded-full bg-rose-500 text-white shadow-lg transition-transform hover:scale-105 active:scale-95"
            >
              <PhoneOff className="h-6 w-6" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
