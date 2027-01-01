import {
  onDisconnect,
  onValue,
  ref,
  remove,
  serverTimestamp,
  set,
  type DatabaseReference,
  type Unsubscribe,
} from 'firebase/database';
import { isRealtimeDatabaseConfigured, rtdb } from '../firebase.ts';

export type PresenceVisibilityState = 'online' | 'offline' | 'hidden' | 'unconfigured';

export interface UserPresenceSnapshot {
  state: PresenceVisibilityState;
  lastSeen: number | null;
}

const UNCONFIGURED_SNAPSHOT: UserPresenceSnapshot = {
  state: 'unconfigured',
  lastSeen: null,
};

function makeConnectionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/[^a-zA-Z0-9_-]/g, '');
  }
  return `c_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

// One unique connection ID per browser tab / window for accurate multi-tab presence.
const TAB_CONNECTION_ID = makeConnectionId();

interface ActivePresenceSession {
  uid: string;
  showActivityStatus: boolean;
  isConnected: boolean;
  connRef: DatabaseReference;
  lastSeenRef: DatabaseReference;
  presenceRootRef: DatabaseReference;
  privacyFlagRef: DatabaseReference;
  unsubConnected: Unsubscribe;
  unsubPrivacy: Unsubscribe;
  onOwnConnectionChange?: (connected: boolean) => void;
}

let activeSession: ActivePresenceSession | null = null;

function isPermissionDeniedError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = String((err as { code?: unknown }).code || '').toLowerCase();
  const message = String((err as { message?: unknown }).message || '').toLowerCase();
  return code.includes('permission_denied') || code.includes('permission-denied') || message.includes('permission');
}

async function cancelSessionDisconnectHandlers(session: ActivePresenceSession): Promise<void> {
  await Promise.allSettled([
    onDisconnect(session.connRef).cancel(),
    onDisconnect(session.lastSeenRef).cancel(),
  ]);
}

async function publishTabOnline(session: ActivePresenceSession): Promise<void> {
  if (!session.showActivityStatus || !session.isConnected) return;
  try {
    // Register server-side onDisconnect handlers BEFORE writing the online marker
    // to eliminate the race window if the tab closes mid-handshake.
    await onDisconnect(session.connRef).remove();
    await onDisconnect(session.lastSeenRef).set(serverTimestamp());
    // Re-check flags in case user toggled OFF or signed out while registering onDisconnect.
    if (activeSession !== session || !session.showActivityStatus || !session.isConnected) {
      await cancelSessionDisconnectHandlers(session);
      return;
    }
    await set(session.connRef, true);
  } catch (err) {
    if (!isPermissionDeniedError(err)) {
      console.warn('RTDB presence online publish warning:', err);
    }
  }
}

async function hidePresenceForSession(session: ActivePresenceSession): Promise<void> {
  await cancelSessionDisconnectHandlers(session);
  try {
    await remove(session.presenceRootRef);
  } catch (err) {
    if (!isPermissionDeniedError(err)) {
      console.warn('RTDB presence hide warning:', err);
    }
  }
}

/**
 * Starts real-time Firebase Realtime Database presence tracking for the authenticated user.
 * - Uses `.info/connected` so the user is ONLY marked online after an actual RTDB connection succeeds.
 * - Uses per-tab connection IDs (`presence/{uid}/connections/{connId}`) so closing one tab never
 *   falsely marks a user offline while another tab or device remains connected.
 * - Enforces `showActivityStatus` in both client behavior and `database.rules.json`.
 */
export function startPresenceTracking(
  uid: string,
  initialShowActivityStatus: boolean,
  onOwnConnectionChange?: (connected: boolean) => void
): () => void {
  stopPresenceTrackingLocal();

  if (!isRealtimeDatabaseConfigured || !rtdb || !uid) {
    onOwnConnectionChange?.(false);
    return () => {};
  }

  const connectedRef = ref(rtdb, '.info/connected');
  const presenceRootRef = ref(rtdb, `presence/${uid}`);
  const connRef = ref(rtdb, `presence/${uid}/connections/${TAB_CONNECTION_ID}`);
  const lastSeenRef = ref(rtdb, `presence/${uid}/lastSeen`);
  const privacyFlagRef = ref(rtdb, `presencePrivacy/${uid}/showActivityStatus`);

  const session: ActivePresenceSession = {
    uid,
    showActivityStatus: initialShowActivityStatus !== false,
    isConnected: false,
    connRef,
    lastSeenRef,
    presenceRootRef,
    privacyFlagRef,
    unsubConnected: () => {},
    unsubPrivacy: () => {},
    onOwnConnectionChange,
  };

  activeSession = session;

  // Listen to our own RTDB privacy flag so toggling OFF in another tab immediately
  // cancels this tab's onDisconnect handlers and stops re-publishing presence.
  session.unsubPrivacy = onValue(
    privacyFlagRef,
    (snap) => {
      if (activeSession !== session) return;
      const val = snap.val();
      if (val === false && session.showActivityStatus) {
        session.showActivityStatus = false;
        void cancelSessionDisconnectHandlers(session);
        void remove(session.connRef).catch(() => {});
      } else if (val === true && !session.showActivityStatus) {
        session.showActivityStatus = true;
        if (session.isConnected) {
          void publishTabOnline(session);
        }
      }
    },
    () => {
      // Ignore transient listener errors on privacy node
    }
  );

  session.unsubConnected = onValue(
    connectedRef,
    (snap) => {
      if (activeSession !== session) return;
      const isConnected = snap.val() === true;
      session.isConnected = isConnected;
      session.onOwnConnectionChange?.(isConnected);

      if (isConnected) {
        if (session.showActivityStatus) {
          void publishTabOnline(session);
        } else {
          void hidePresenceForSession(session);
        }
      }
    },
    () => {
      if (activeSession === session) {
        session.isConnected = false;
        session.onOwnConnectionChange?.(false);
      }
    }
  );

  return () => {
    if (activeSession === session) {
      stopPresenceTrackingLocal();
    }
  };
}

/**
 * Updates the user's Activity Status visibility in Realtime Database immediately.
 * Turning OFF writes `presencePrivacy/{uid}/showActivityStatus = false` (enforced by RTDB rules)
 * and removes `presence/{uid}` so neither online status nor last-active timestamps remain visible.
 */
export async function syncActivityStatusVisibility(
  uid: string,
  showActivityStatus: boolean
): Promise<void> {
  if (!isRealtimeDatabaseConfigured || !rtdb || !uid) return;

  const privacyFlagRef = ref(rtdb, `presencePrivacy/${uid}/showActivityStatus`);
  const session = activeSession && activeSession.uid === uid ? activeSession : null;

  if (session) {
    session.showActivityStatus = showActivityStatus;
  }

  try {
    await set(privacyFlagRef, showActivityStatus);
    if (!showActivityStatus) {
      if (session) {
        await hidePresenceForSession(session);
      } else {
        await remove(ref(rtdb, `presence/${uid}`)).catch(() => {});
      }
    } else if (session && session.isConnected) {
      await publishTabOnline(session);
    }
  } catch (err) {
    if (!isPermissionDeniedError(err)) {
      console.warn('RTDB activity status sync warning:', err);
    }
  }
}

/**
 * Removes this tab's connection node cleanly before Firebase sign-out.
 * Other tabs/devices belonging to the same user remain online until they also close or sign out.
 */
export async function goOfflineForLogout(uid: string): Promise<void> {
  const session = activeSession && activeSession.uid === uid ? activeSession : null;
  if (!isRealtimeDatabaseConfigured || !rtdb || !uid) {
    stopPresenceTrackingLocal();
    return;
  }

  try {
    if (session) {
      const wasVisible = session.showActivityStatus;
      session.onOwnConnectionChange?.(false);
      session.unsubConnected();
      session.unsubPrivacy();
      activeSession = null;

      await cancelSessionDisconnectHandlers(session);
      if (wasVisible) {
        await set(session.lastSeenRef, serverTimestamp()).catch(() => {});
      }
      await remove(session.connRef).catch(() => {});
    } else {
      await remove(ref(rtdb, `presence/${uid}/connections/${TAB_CONNECTION_ID}`)).catch(() => {});
    }
  } catch {
    // Non-blocking during sign-out
  }
}

function stopPresenceTrackingLocal(): void {
  if (!activeSession) return;
  const session = activeSession;
  activeSession = null;
  session.unsubConnected();
  session.unsubPrivacy();
  session.onOwnConnectionChange?.(false);
}

/**
 * Subscribes to another user's live presence node in Realtime Database.
 * - Returns `state: 'unconfigured'` when RTDB is not yet provisioned (never fakes online status).
 * - Returns `state: 'hidden'` when RTDB rules deny reading (Activity Status OFF) or node is removed.
 * - Returns `state: 'online'` only when >= 1 active connection node exists.
 * - Returns `state: 'offline'` with `lastSeen` epoch ms when no connections exist and lastSeen is present.
 */
export function subscribeToUserPresence(
  targetUid: string,
  onChange: (snapshot: UserPresenceSnapshot) => void
): () => void {
  if (!isRealtimeDatabaseConfigured || !rtdb || !targetUid) {
    onChange(UNCONFIGURED_SNAPSHOT);
    return () => {};
  }

  const presenceRef = ref(rtdb, `presence/${targetUid}`);
  const unsub = onValue(
    presenceRef,
    (snap) => {
      if (!snap.exists()) {
        onChange({ state: 'hidden', lastSeen: null });
        return;
      }
      const val = snap.val() as {
        connections?: Record<string, unknown> | null;
        lastSeen?: unknown;
      } | null;

      const hasConnection =
        Boolean(val?.connections && typeof val.connections === 'object') &&
        Object.values(val!.connections as Record<string, unknown>).some((v) => v === true);

      const lastSeenMs =
        typeof val?.lastSeen === 'number' && Number.isFinite(val.lastSeen) && val.lastSeen > 0
          ? val.lastSeen
          : null;

      if (hasConnection) {
        onChange({ state: 'online', lastSeen: lastSeenMs });
      } else if (lastSeenMs !== null) {
        onChange({ state: 'offline', lastSeen: lastSeenMs });
      } else {
        onChange({ state: 'hidden', lastSeen: null });
      }
    },
    (err) => {
      if (isPermissionDeniedError(err)) {
        onChange({ state: 'hidden', lastSeen: null });
      } else {
        onChange({ state: 'hidden', lastSeen: null });
      }
    }
  );

  return () => unsub();
}
