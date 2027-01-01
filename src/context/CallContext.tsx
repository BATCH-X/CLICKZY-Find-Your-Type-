import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useToast } from '../components/Toast.tsx';
import { apiRequest } from '../services/api.ts';
import { ACTIVE_DATA_PROVIDER, dataService } from '../services/data/index.ts';
import type { CallSession, CallType, IceCandidateData, UserProfile } from '../types/index.ts';
import { useAuth } from './AuthContext.tsx';

export type CallPhase = 'idle' | 'calling' | 'ringing' | 'incoming' | 'connecting' | 'connected';

interface CallPeerInfo {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string;
}

interface CallContextValue {
  phase: CallPhase;
  activeCall: CallSession | null;
  incomingCall: CallSession | null;
  peer: CallPeerInfo | null;
  callType: CallType;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  isMuted: boolean;
  isCameraOff: boolean;
  canSwitchCamera: boolean;
  durationSec: number;
  turnConfigured: boolean | null;
  statusMessage: string;
  startCall: (peer: UserProfile, conversationId: string, type: CallType) => Promise<void>;
  acceptCall: () => Promise<void>;
  declineCall: () => Promise<void>;
  endCall: () => Promise<void>;
  toggleMute: () => void;
  toggleCamera: () => void;
  switchCamera: () => Promise<void>;
}

const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
];

const RING_TIMEOUT_MS = 45_000;

const CallContext = createContext<CallContextValue | undefined>(undefined);

function getMediaErrorMessage(err: unknown, type: CallType): string {
  const name = err && typeof err === 'object' && 'name' in err ? String((err as { name?: string }).name) : '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return type === 'video'
      ? 'Camera and microphone access was denied. Enable permissions in your browser settings to place a video call.'
      : 'Microphone access was denied. Enable microphone permission in your browser settings to place a voice call.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return type === 'video'
      ? 'No camera or microphone was detected on this device.'
      : 'No microphone was detected on this device.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Your microphone or camera is already in use by another app.';
  }
  return err instanceof Error ? err.message : 'Unable to start media capture.';
}

export function CallProvider({ children }: { children: ReactNode }) {
  const { user, authReady } = useAuth();
  const { showToast } = useToast();

  const [phase, setPhase] = useState<CallPhase>('idle');
  const [activeCall, setActiveCall] = useState<CallSession | null>(null);
  const [incomingCall, setIncomingCall] = useState<CallSession | null>(null);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [isMuted, setIsMuted] = useState(false);
  const [isCameraOff, setIsCameraOff] = useState(false);
  const [canSwitchCamera, setCanSwitchCamera] = useState(false);
  const [durationSec, setDurationSec] = useState(0);
  const [turnConfigured, setTurnConfigured] = useState<boolean | null>(null);
  const [statusMessage, setStatusMessage] = useState('');
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const activeCallRef = useRef<CallSession | null>(null);
  const phaseRef = useRef<CallPhase>('idle');
  const unsubCallRef = useRef<(() => void) | null>(null);
  const unsubIceRef = useRef<(() => void) | null>(null);
  const ringTimerRef = useRef<number | null>(null);
  const durationTimerRef = useRef<number | null>(null);
  const pendingIceRef = useRef<IceCandidateData[]>([]);
  const remoteDescSetRef = useRef(false);
  const endedHandledRef = useRef(false);
  const callAlertsEnabledRef = useRef(true);

  useEffect(() => {
    activeCallRef.current = activeCall;
  }, [activeCall]);

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  // Keep callNotifications preference in sync
  useEffect(() => {
    if (!user?.id) {
      callAlertsEnabledRef.current = true;
      return;
    }
    let active = true;
    dataService
      .getUserSettings(user.id)
      .then((s) => {
        if (active) callAlertsEnabledRef.current = s.callNotifications !== false;
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user?.id]);

  // Detect multiple video cameras when supported
  const refreshVideoDevices = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
      setCanSwitchCamera(false);
      return;
    }
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = devices.filter((d) => d.kind === 'videoinput');
      setCanSwitchCamera(videoInputs.length > 1);
    } catch {
      setCanSwitchCamera(false);
    }
  }, []);

  const clearTimers = useCallback(() => {
    if (ringTimerRef.current) {
      window.clearTimeout(ringTimerRef.current);
      ringTimerRef.current = null;
    }
    if (durationTimerRef.current) {
      window.clearInterval(durationTimerRef.current);
      durationTimerRef.current = null;
    }
  }, []);

  const cleanupMediaAndSignaling = useCallback(
    (resetIncoming = false) => {
      clearTimers();
      unsubCallRef.current?.();
      unsubCallRef.current = null;
      unsubIceRef.current?.();
      unsubIceRef.current = null;

      if (pcRef.current) {
        try {
          pcRef.current.ontrack = null;
          pcRef.current.onicecandidate = null;
          pcRef.current.onconnectionstatechange = null;
          pcRef.current.close();
        } catch {
          // Ignore close errors
        }
        pcRef.current = null;
      }

      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((t) => {
          try {
            t.stop();
          } catch {
            // Ignore stop errors
          }
        });
        localStreamRef.current = null;
      }
      if (remoteStreamRef.current) {
        remoteStreamRef.current.getTracks().forEach((t) => {
          try {
            t.stop();
          } catch {
            // Ignore stop errors
          }
        });
        remoteStreamRef.current = null;
      }

      pendingIceRef.current = [];
      remoteDescSetRef.current = false;
      setLocalStream(null);
      setRemoteStream(null);
      setIsMuted(false);
      setIsCameraOff(false);
      setDurationSec(0);
      setStatusMessage('');
      setActiveCall(null);
      activeCallRef.current = null;
      if (resetIncoming) setIncomingCall(null);
      setPhase('idle');
      phaseRef.current = 'idle';
    },
    [clearTimers]
  );

  // Clean up on unmount
  useEffect(() => {
    return () => {
      cleanupMediaAndSignaling(true);
    };
  }, [cleanupMediaAndSignaling]);

  const fetchIceServers = useCallback(async (): Promise<RTCIceServer[]> => {
    try {
      const res = await apiRequest<{ iceServers: RTCIceServer[]; turnConfigured?: boolean }>('/api/calls/ice-servers');
      setTurnConfigured(Boolean(res.turnConfigured));
      if (Array.isArray(res.iceServers) && res.iceServers.length > 0) {
        return res.iceServers;
      }
    } catch {
      setTurnConfigured(false);
    }
    return DEFAULT_ICE_SERVERS;
  }, []);

  const flushPendingIce = useCallback(async (pc: RTCPeerConnection) => {
    const queue = [...pendingIceRef.current];
    pendingIceRef.current = [];
    for (const c of queue) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(c));
      } catch {
        // Ignore stale ICE candidates
      }
    }
  }, []);

  const startDurationTimer = useCallback(() => {
    if (durationTimerRef.current) return;
    setDurationSec(0);
    durationTimerRef.current = window.setInterval(() => {
      setDurationSec((prev) => prev + 1);
    }, 1000);
  }, []);

  const createPeerConnection = useCallback(
    async (stream: MediaStream, callIdForIce: string | null, localRole: 'caller' | 'callee') => {
      const iceServers = await fetchIceServers();
      const pc = new RTCPeerConnection({ iceServers });
      pcRef.current = pc;

      const remote = new MediaStream();
      remoteStreamRef.current = remote;
      setRemoteStream(remote);

      stream.getTracks().forEach((track) => {
        pc.addTrack(track, stream);
      });

      pc.ontrack = (event) => {
        event.streams[0]?.getTracks().forEach((track) => {
          remote.addTrack(track);
        });
        // Trigger re-render with updated MediaStream reference
        setRemoteStream(new MediaStream(remote.getTracks()));
      };

      const callIdHolder = { id: callIdForIce };
      const bufferedLocalCandidates: IceCandidateData[] = [];

      pc.onicecandidate = (event) => {
        if (!event.candidate) return;
        const cand: IceCandidateData = {
          candidate: event.candidate.candidate,
          sdpMid: event.candidate.sdpMid,
          sdpMLineIndex: event.candidate.sdpMLineIndex,
        };
        if (callIdHolder.id && dataService.addCallIceCandidate) {
          dataService.addCallIceCandidate(callIdHolder.id, localRole, cand).catch(() => {});
        } else {
          bufferedLocalCandidates.push(cand);
        }
      };

      pc.onconnectionstatechange = () => {
        const st = pc.connectionState;
        if (st === 'connected') {
          setPhase('connected');
          phaseRef.current = 'connected';
          setStatusMessage('');
          startDurationTimer();
        } else if (st === 'connecting') {
          setPhase('connecting');
          phaseRef.current = 'connecting';
          setStatusMessage('Connecting...');
        } else if (st === 'failed') {
          showToast(
            'Call connection failed. Across restricted mobile/NAT networks, a TURN relay server may be required.',
            'error'
          );
          if (activeCallRef.current && dataService.updateCall && user?.id) {
            dataService
              .updateCall(activeCallRef.current.id, { status: 'ended', endedBy: user.id })
              .catch(() => {});
          }
          cleanupMediaAndSignaling(false);
        } else if (st === 'disconnected') {
          setStatusMessage('Reconnecting...');
        }
      };

      const bindCallId = (id: string) => {
        callIdHolder.id = id;
        if (dataService.addCallIceCandidate && bufferedLocalCandidates.length > 0) {
          const toFlush = [...bufferedLocalCandidates];
          bufferedLocalCandidates.length = 0;
          toFlush.forEach((c) => {
            dataService.addCallIceCandidate?.(id, localRole, c).catch(() => {});
          });
        }
      };

      return { pc, bindCallId };
    },
    [fetchIceServers, startDurationTimer, showToast, cleanupMediaAndSignaling, user?.id]
  );

  // Global listener for incoming calls (works on any TWIBE page)
  useEffect(() => {
    if (ACTIVE_DATA_PROVIDER !== 'firebase' || !authReady || !user?.id || !dataService.subscribeToIncomingCalls) {
      return;
    }
    const unsub = dataService.subscribeToIncomingCalls(user.id, (calls) => {
      if (calls.length === 0) {
        if (phaseRef.current === 'incoming') {
          setIncomingCall(null);
          setPhase('idle');
          phaseRef.current = 'idle';
        }
        return;
      }
      if (!callAlertsEnabledRef.current) return;
      const latest = calls[0];
      // Ignore stale ringing docs older than 60s
      const ageMs = Date.now() - Date.parse(latest.startedAt);
      if (Number.isFinite(ageMs) && ageMs > 60_000) return;
      if (phaseRef.current === 'idle') {
        setIncomingCall(latest);
        setPhase('incoming');
        phaseRef.current = 'incoming';
      } else if (phaseRef.current === 'incoming' && incomingCall?.id === latest.id) {
        setIncomingCall(latest);
      }
    });
    return unsub;
  }, [authReady, user?.id, incomingCall?.id]);

  const startCall = useCallback(
    async (peerUser: UserProfile, conversationId: string, type: CallType) => {
      if (!user) return;
      if (ACTIVE_DATA_PROVIDER !== 'firebase' || !dataService.createCall) {
        showToast('Calling is available with Firebase real-time signaling.', 'info');
        return;
      }
      if (phaseRef.current !== 'idle') {
        showToast('You are already in a call.', 'info');
        return;
      }
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection === 'undefined') {
        showToast('Calling is not supported in this browser.', 'error');
        return;
      }

      try {
        if (dataService.isBlockedBetween) {
          const blk = await dataService.isBlockedBetween(user.id, peerUser.id);
          if (blk.isBlockedByMe) {
            showToast('Unblock this user before calling.', 'error');
            return;
          }
          if (blk.hasBlockedMe) {
            showToast('You cannot call this user.', 'error');
            return;
          }
        }
      } catch {
        // Proceed — Firestore rules also enforce !isBlockedPair
      }

      endedHandledRef.current = false;
      setStatusMessage('Requesting permissions...');

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: true,
          video: type === 'video' ? { facingMode: 'user' } : false,
        });
      } catch (err) {
        showToast(getMediaErrorMessage(err, type), 'error');
        setStatusMessage('');
        return;
      }

      localStreamRef.current = stream;
      setLocalStream(stream);
      setIsMuted(false);
      setIsCameraOff(false);
      setFacingMode('user');
      if (type === 'video') refreshVideoDevices();

      try {
        const { pc, bindCallId } = await createPeerConnection(stream, null, 'caller');
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);

        const created = await dataService.createCall({
          caller: user,
          callee: peerUser,
          conversationId,
          type,
          offer: { type: 'offer', sdp: offer.sdp || '' },
        });
        bindCallId(created.id);
        setActiveCall(created);
        activeCallRef.current = created;
        setPhase('calling');
        phaseRef.current = 'calling';
        setStatusMessage('Calling...');

        // Watch remote ICE candidates from callee
        if (dataService.subscribeToIceCandidates) {
          unsubIceRef.current = dataService.subscribeToIceCandidates(created.id, 'callee', (cand) => {
            if (remoteDescSetRef.current && pcRef.current) {
              pcRef.current.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
            } else {
              pendingIceRef.current.push(cand);
            }
          });
        }

        // Watch call document for answer / decline / end
        if (dataService.subscribeToCall) {
          unsubCallRef.current = dataService.subscribeToCall(created.id, async (updated) => {
            if (!updated) {
              cleanupMediaAndSignaling(false);
              return;
            }
            setActiveCall(updated);
            activeCallRef.current = updated;

            if (updated.status === 'accepted' && updated.answer && pcRef.current && !remoteDescSetRef.current) {
              if (ringTimerRef.current) {
                window.clearTimeout(ringTimerRef.current);
                ringTimerRef.current = null;
              }
              try {
                await pcRef.current.setRemoteDescription(new RTCSessionDescription(updated.answer));
                remoteDescSetRef.current = true;
                await flushPendingIce(pcRef.current);
                setPhase('connecting');
                phaseRef.current = 'connecting';
                setStatusMessage('Connecting...');
              } catch {
                showToast('Could not establish audio/video connection.', 'error');
                cleanupMediaAndSignaling(false);
              }
            } else if (
              (updated.status === 'declined' || updated.status === 'ended' || updated.status === 'missed') &&
              !endedHandledRef.current
            ) {
              endedHandledRef.current = true;
              if (updated.status === 'declined') {
                showToast(`${peerUser.displayName} declined the call.`, 'info');
              } else if (updated.status === 'missed') {
                showToast('No answer.', 'info');
              }
              cleanupMediaAndSignaling(false);
            }
          });
        }

        // Auto-timeout after 45s if unanswered
        ringTimerRef.current = window.setTimeout(async () => {
          if (activeCallRef.current?.id === created.id && phaseRef.current === 'calling') {
            endedHandledRef.current = true;
            try {
              await dataService.updateCall?.(created.id, { status: 'missed', endedBy: user.id });
              await dataService.createMissedCallNotification?.(user, peerUser.id, conversationId, type);
            } catch {
              // Non-fatal timeout update
            }
            showToast('No answer.', 'info');
            cleanupMediaAndSignaling(false);
          }
        }, RING_TIMEOUT_MS);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Unable to start call.', 'error');
        cleanupMediaAndSignaling(false);
      }
    },
    [user, showToast, createPeerConnection, flushPendingIce, cleanupMediaAndSignaling, refreshVideoDevices]
  );

  const acceptCall = useCallback(async () => {
    const call = incomingCall;
    if (!user || !call || !dataService.updateCall) return;

    endedHandledRef.current = false;
    setStatusMessage('Requesting permissions...');

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: call.type === 'video' ? { facingMode: 'user' } : false,
      });
    } catch (err) {
      showToast(getMediaErrorMessage(err, call.type), 'error');
      await dataService.updateCall(call.id, { status: 'declined', endedBy: user.id }).catch(() => {});
      cleanupMediaAndSignaling(true);
      return;
    }

    localStreamRef.current = stream;
    setLocalStream(stream);
    setIsMuted(false);
    setIsCameraOff(false);
    setFacingMode('user');
    setActiveCall(call);
    activeCallRef.current = call;
    setIncomingCall(null);
    setPhase('connecting');
    phaseRef.current = 'connecting';
    setStatusMessage('Connecting...');
    if (call.type === 'video') refreshVideoDevices();

    try {
      const { pc } = await createPeerConnection(stream, call.id, 'callee');

      if (!call.offer) {
        throw new Error('Call offer is missing.');
      }

      await pc.setRemoteDescription(new RTCSessionDescription(call.offer));
      remoteDescSetRef.current = true;

      if (dataService.subscribeToIceCandidates) {
        unsubIceRef.current = dataService.subscribeToIceCandidates(call.id, 'caller', (cand) => {
          if (remoteDescSetRef.current && pcRef.current) {
            pcRef.current.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
          } else {
            pendingIceRef.current.push(cand);
          }
        });
      }

      await flushPendingIce(pc);

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);

      await dataService.updateCall(call.id, {
        status: 'accepted',
        answer: { type: 'answer', sdp: answer.sdp || '' },
      });

      if (dataService.subscribeToCall) {
        unsubCallRef.current = dataService.subscribeToCall(call.id, (updated) => {
          if (!updated) {
            cleanupMediaAndSignaling(false);
            return;
          }
          setActiveCall(updated);
          activeCallRef.current = updated;
          if (
            (updated.status === 'ended' || updated.status === 'missed' || updated.status === 'declined') &&
            !endedHandledRef.current
          ) {
            endedHandledRef.current = true;
            cleanupMediaAndSignaling(false);
          }
        });
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to answer call.', 'error');
      await dataService.updateCall(call.id, { status: 'ended', endedBy: user.id }).catch(() => {});
      cleanupMediaAndSignaling(true);
    }
  }, [incomingCall, user, showToast, createPeerConnection, flushPendingIce, cleanupMediaAndSignaling, refreshVideoDevices]);

  const declineCall = useCallback(async () => {
    const call = incomingCall;
    setIncomingCall(null);
    setPhase('idle');
    phaseRef.current = 'idle';
    if (call && user && dataService.updateCall) {
      await dataService.updateCall(call.id, { status: 'declined', endedBy: user.id }).catch(() => {});
    }
  }, [incomingCall, user]);

  const endCall = useCallback(async () => {
    const call = activeCallRef.current || incomingCall;
    endedHandledRef.current = true;
    const wasUnansweredCaller = call && user && call.callerId === user.id && phaseRef.current === 'calling';
    if (call && user && dataService.updateCall) {
      await dataService
        .updateCall(call.id, { status: wasUnansweredCaller ? 'missed' : 'ended', endedBy: user.id })
        .catch(() => {});
      if (wasUnansweredCaller && dataService.createMissedCallNotification) {
        await dataService
          .createMissedCallNotification(user, call.calleeId, call.conversationId, call.type)
          .catch(() => {});
      }
    }
    cleanupMediaAndSignaling(true);
  }, [incomingCall, user, cleanupMediaAndSignaling]);

  const toggleMute = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const nextMuted = !isMuted;
    stream.getAudioTracks().forEach((track) => {
      track.enabled = !nextMuted;
    });
    setIsMuted(nextMuted);
  }, [isMuted]);

  const toggleCamera = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const nextOff = !isCameraOff;
    stream.getVideoTracks().forEach((track) => {
      track.enabled = !nextOff;
    });
    setIsCameraOff(nextOff);
  }, [isCameraOff]);

  const switchCamera = useCallback(async () => {
    const stream = localStreamRef.current;
    const pc = pcRef.current;
    if (!stream || !pc || !navigator.mediaDevices?.getUserMedia) return;
    const nextFacing = facingMode === 'user' ? 'environment' : 'user';
    try {
      const nextStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: nextFacing } },
        audio: false,
      });
      const newVideoTrack = nextStream.getVideoTracks()[0];
      if (!newVideoTrack) return;

      const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
      if (sender) {
        await sender.replaceTrack(newVideoTrack);
      }

      const oldVideoTrack = stream.getVideoTracks()[0];
      if (oldVideoTrack) {
        stream.removeTrack(oldVideoTrack);
        oldVideoTrack.stop();
      }
      stream.addTrack(newVideoTrack);
      setLocalStream(new MediaStream(stream.getTracks()));
      setFacingMode(nextFacing);
      setIsCameraOff(false);
    } catch {
      showToast('Could not switch camera on this device.', 'error');
    }
  }, [facingMode, showToast]);

  const currentCallObj = activeCall || incomingCall;
  const peer: CallPeerInfo | null =
    currentCallObj && user
      ? currentCallObj.callerId === user.id
        ? {
            id: currentCallObj.calleeId,
            username: currentCallObj.calleeUsername,
            displayName: currentCallObj.calleeDisplayName,
            avatarUrl: currentCallObj.calleeAvatarUrl,
          }
        : {
            id: currentCallObj.callerId,
            username: currentCallObj.callerUsername,
            displayName: currentCallObj.callerDisplayName,
            avatarUrl: currentCallObj.callerAvatarUrl,
          }
      : null;

  return (
    <CallContext.Provider
      value={{
        phase,
        activeCall,
        incomingCall,
        peer,
        callType: currentCallObj?.type || 'voice',
        localStream,
        remoteStream,
        isMuted,
        isCameraOff,
        canSwitchCamera,
        durationSec,
        turnConfigured,
        statusMessage,
        startCall,
        acceptCall,
        declineCall,
        endCall,
        toggleMute,
        toggleCamera,
        switchCamera,
      }}
    >
      {children}
    </CallContext.Provider>
  );
}

export function useCall(): CallContextValue {
  const ctx = useContext(CallContext);
  if (!ctx) throw new Error('useCall must be used inside CallProvider');
  return ctx;
}
