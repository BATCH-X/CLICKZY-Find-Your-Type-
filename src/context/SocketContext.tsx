import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { io, type Socket } from 'socket.io-client';
import { getAuthToken, SOCKET_BASE_URL } from '../services/api.ts';
import { ACTIVE_DATA_PROVIDER, dataService } from '../services/data/index.ts';
import { isRealtimeDatabaseConfigured } from '../services/firebase.ts';
import {
  startPresenceTracking,
  subscribeToUserPresence,
  syncActivityStatusVisibility,
  type UserPresenceSnapshot,
} from '../services/presence/presenceService.ts';
import type { NotificationItem } from '../types/index.ts';
import { useAuth } from './AuthContext.tsx';

interface SocketContextValue {
  socket: Socket | null;
  connected: boolean;
  isRtdbConfigured: boolean;
  ownPresenceConnected: boolean;
  showActivityStatus: boolean;
  setShowActivityStatus: (enabled: boolean) => void;
  onlineUsers: Set<string>;
  presenceMap: Record<string, UserPresenceSnapshot>;
  getUserPresence: (uid: string | null | undefined) => UserPresenceSnapshot;
  watchPresence: (uid: string | null | undefined) => () => void;
  unreadNotifications: number;
  unreadMessages: number;
  setUnreadNotifications: (count: number) => void;
  decrementUnreadNotifications: () => void;
  refreshCounts: () => Promise<void>;
  latestNotification: NotificationItem | null;
}

const UNCONFIGURED_PRESENCE: UserPresenceSnapshot = {
  state: 'unconfigured',
  lastSeen: null,
};

const HIDDEN_PRESENCE: UserPresenceSnapshot = {
  state: 'hidden',
  lastSeen: null,
};

const SocketContext = createContext<SocketContextValue | undefined>(undefined);

export function SocketProvider({ children }: { children: ReactNode }) {
  const { user, authReady, health } = useAuth();
  const socketRef = useRef<Socket | null>(null);
  const [connected, setConnected] = useState(false);
  const [ownPresenceConnected, setOwnPresenceConnected] = useState(false);
  const [showActivityStatus, setShowActivityStatusState] = useState<boolean>(true);
  const [activityStatusLoaded, setActivityStatusLoaded] = useState<boolean>(false);
  const [rtdbOnlineUsers, setRtdbOnlineUsers] = useState<Set<string>>(new Set());
  const [mongoOnlineUsers, setMongoOnlineUsers] = useState<Set<string>>(new Set());
  const [presenceMap, setPresenceMap] = useState<Record<string, UserPresenceSnapshot>>({});
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [unreadMessages, setUnreadMessages] = useState(0);
  const [latestNotification, setLatestNotification] = useState<NotificationItem | null>(null);

  // Reference-counted RTDB presence subscriptions to avoid duplicate listeners.
  const presenceWatchersRef = useRef<Map<string, { count: number; unsub: () => void }>>(new Map());
  const convPeerIdsRef = useRef<Set<string>>(new Set());

  const updateUserPresenceSnapshot = useCallback((uid: string, snapshot: UserPresenceSnapshot) => {
    setPresenceMap((prev) => {
      const existing = prev[uid];
      if (existing && existing.state === snapshot.state && existing.lastSeen === snapshot.lastSeen) {
        return prev;
      }
      return { ...prev, [uid]: snapshot };
    });
    setRtdbOnlineUsers((prev) => {
      const has = prev.has(uid);
      const shouldHave = snapshot.state === 'online';
      if (has === shouldHave) return prev;
      const next = new Set(prev);
      if (shouldHave) next.add(uid);
      else next.delete(uid);
      return next;
    });
  }, []);

  const watchPresence = useCallback(
    (uid: string | null | undefined): (() => void) => {
      if (ACTIVE_DATA_PROVIDER !== 'firebase' || !uid || !isRealtimeDatabaseConfigured) {
        return () => {};
      }
      const existing = presenceWatchersRef.current.get(uid);
      if (existing) {
        existing.count += 1;
      } else {
        const unsub = subscribeToUserPresence(uid, (snapshot) => {
          updateUserPresenceSnapshot(uid, snapshot);
        });
        presenceWatchersRef.current.set(uid, { count: 1, unsub });
      }
      let released = false;
      return () => {
        if (released) return;
        released = true;
        const entry = presenceWatchersRef.current.get(uid);
        if (!entry) return;
        entry.count -= 1;
        if (entry.count <= 0) {
          entry.unsub();
          presenceWatchersRef.current.delete(uid);
        }
      };
    },
    [updateUserPresenceSnapshot]
  );

  const releaseAllPresenceWatchers = useCallback(() => {
    presenceWatchersRef.current.forEach((entry) => entry.unsub());
    presenceWatchersRef.current.clear();
    convPeerIdsRef.current.clear();
    setPresenceMap({});
    setRtdbOnlineUsers(new Set());
  }, []);

  const refreshCounts = useCallback(async () => {
    if (!user || !authReady) {
      setUnreadNotifications(0);
      setUnreadMessages(0);
      return;
    }
    try {
      const [notifCount, convs] = await Promise.all([
        dataService.getUnreadNotificationCount(user.id),
        dataService.getConversations(user.id),
      ]);
      setUnreadNotifications(notifCount);
      setUnreadMessages(convs.reduce((acc, c) => acc + (c.unreadCount || 0), 0));
    } catch {
      // Ignore transient count errors
    }
  }, [user, authReady]);

  // Firebase mode: live real-time Firestore listeners (notifications, conversations, settings)
  useEffect(() => {
    if (ACTIVE_DATA_PROVIDER !== 'firebase') return;
    if (!authReady || !user) {
      setConnected(false);
      setOwnPresenceConnected(false);
      setActivityStatusLoaded(false);
      setShowActivityStatusState(true);
      setUnreadNotifications(0);
      setUnreadMessages(0);
      releaseAllPresenceWatchers();
      return;
    }

    setConnected(true);
    setActivityStatusLoaded(false);

    // Subscribe to userSettings so Activity Status loads on sign-in and syncs immediately across tabs/devices.
    let unsubSettings: (() => void) | undefined;
    if (dataService.subscribeToUserSettings) {
      unsubSettings = dataService.subscribeToUserSettings(user.id, (settings) => {
        setShowActivityStatusState(settings.showActivityStatus !== false);
        setActivityStatusLoaded(true);
      });
    } else {
      dataService
        .getUserSettings(user.id)
        .then((settings) => {
          setShowActivityStatusState(settings.showActivityStatus !== false);
        })
        .catch(() => {
          setShowActivityStatusState(true);
        })
        .finally(() => {
          setActivityStatusLoaded(true);
        });
    }

    const unsubNotifs = dataService.subscribeToNotifications?.(user.id, (items, unread) => {
      setUnreadNotifications(unread);
      if (items[0] && !items[0].isRead) {
        setLatestNotification(items[0]);
      }
    });

    const convUnsubByPeer = new Map<string, () => void>();
    const unsubConvs = dataService.subscribeToConversations?.(user.id, (convs) => {
      setUnreadMessages(convs.reduce((acc, c) => acc + (c.unreadCount || 0), 0));
      const nextPeerIds = new Set<string>();
      convs.forEach((c) => {
        if (c.peer?.id) nextPeerIds.add(c.peer.id);
      });
      // Unsubscribe peers removed from conversation list
      convUnsubByPeer.forEach((unsub, peerId) => {
        if (!nextPeerIds.has(peerId)) {
          unsub();
          convUnsubByPeer.delete(peerId);
        }
      });
      // Subscribe new conversation peers strictly via RTDB (never stale Firestore `c.peer?.isOnline`)
      nextPeerIds.forEach((peerId) => {
        if (!convUnsubByPeer.has(peerId)) {
          convUnsubByPeer.set(peerId, watchPresence(peerId));
        }
      });
      convPeerIdsRef.current = nextPeerIds;
    });

    return () => {
      unsubSettings?.();
      unsubNotifs?.();
      unsubConvs?.();
      convUnsubByPeer.forEach((unsub) => unsub());
      convUnsubByPeer.clear();
      releaseAllPresenceWatchers();
    };
  }, [authReady, user, watchPresence, releaseAllPresenceWatchers]);

  // Firebase mode: start real-time RTDB presence tracking ONLY after saved privacy preference loads
  // so users with Activity Status OFF never flash online on sign-in or refresh.
  useEffect(() => {
    if (ACTIVE_DATA_PROVIDER !== 'firebase') return;
    if (!authReady || !user || !activityStatusLoaded) return;

    const stop = startPresenceTracking(user.id, showActivityStatus, (isConnected) => {
      setOwnPresenceConnected(isConnected);
    });
    return () => stop();
    // Intentionally omit `showActivityStatus` so toggling calls `syncActivityStatusVisibility`
    // without tearing down the `.info/connected` socket listener.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady, user, activityStatusLoaded]);

  // Keep RTDB privacy flag in sync when `showActivityStatus` changes (including cross-tab Firestore updates).
  useEffect(() => {
    if (ACTIVE_DATA_PROVIDER !== 'firebase') return;
    if (!authReady || !user || !activityStatusLoaded) return;
    void syncActivityStatusVisibility(user.id, showActivityStatus);
  }, [authReady, user, activityStatusLoaded, showActivityStatus]);

  const setShowActivityStatus = useCallback(
    (enabled: boolean) => {
      setShowActivityStatusState(enabled);
      if (ACTIVE_DATA_PROVIDER === 'firebase' && user?.id) {
        void syncActivityStatusVisibility(user.id, enabled);
      }
    },
    [user?.id]
  );

  // MongoDB Atlas / REST mode: real-time Socket.IO connection
  useEffect(() => {
    if (ACTIVE_DATA_PROVIDER !== 'mongodb') return;
    if (!user || health?.database !== 'connected') {
      if (socketRef.current) {
        socketRef.current.disconnect();
        socketRef.current = null;
      }
      setConnected(false);
      setOwnPresenceConnected(false);
      setMongoOnlineUsers(new Set());
      return;
    }

    const token = getAuthToken();
    const socket = io(SOCKET_BASE_URL || window.location.origin, {
      withCredentials: true,
      auth: token ? { token } : undefined,
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: 10,
      reconnectionDelay: 1200,
    });

    socketRef.current = socket;

    socket.on('connect', () => {
      setConnected(true);
      setOwnPresenceConnected(true);
      socket.emit('presence:list');
      refreshCounts();
    });

    socket.on('disconnect', () => {
      setConnected(false);
      setOwnPresenceConnected(false);
    });

    socket.on('presence:snapshot', (ids: string[]) => {
      setMongoOnlineUsers(new Set(Array.isArray(ids) ? ids : []));
    });

    socket.on('presence:update', (payload: { userId: string; isOnline: boolean }) => {
      setMongoOnlineUsers((prev) => {
        const next = new Set(prev);
        if (payload.isOnline) next.add(payload.userId);
        else next.delete(payload.userId);
        return next;
      });
    });

    socket.on('notification:new', (notif: NotificationItem) => {
      setLatestNotification(notif);
      if (notif.type === 'message') {
        setUnreadMessages((prev) => prev + 1);
      } else {
        setUnreadNotifications((prev) => prev + 1);
        if (notif.type === 'share') {
          setUnreadMessages((prev) => prev + 1);
        }
      }
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
      setConnected(false);
      setOwnPresenceConnected(false);
    };
  }, [user, health?.database, refreshCounts]);

  const onlineUsers = ACTIVE_DATA_PROVIDER === 'firebase' ? rtdbOnlineUsers : mongoOnlineUsers;

  const getUserPresence = useCallback(
    (uid: string | null | undefined): UserPresenceSnapshot => {
      if (!uid) return HIDDEN_PRESENCE;
      if (ACTIVE_DATA_PROVIDER === 'firebase') {
        if (!isRealtimeDatabaseConfigured) return UNCONFIGURED_PRESENCE;
        return presenceMap[uid] || HIDDEN_PRESENCE;
      }
      return {
        state: mongoOnlineUsers.has(uid) ? 'online' : 'offline',
        lastSeen: null,
      };
    },
    [presenceMap, mongoOnlineUsers]
  );

  const decrementUnreadNotifications = useCallback(() => {
    setUnreadNotifications((prev) => Math.max(0, prev - 1));
  }, []);

  const contextValue = useMemo<SocketContextValue>(
    () => ({
      socket: socketRef.current,
      connected,
      isRtdbConfigured: ACTIVE_DATA_PROVIDER === 'firebase' ? isRealtimeDatabaseConfigured : true,
      ownPresenceConnected,
      showActivityStatus,
      setShowActivityStatus,
      onlineUsers,
      presenceMap,
      getUserPresence,
      watchPresence,
      unreadNotifications,
      unreadMessages,
      setUnreadNotifications,
      decrementUnreadNotifications,
      refreshCounts,
      latestNotification,
    }),
    [
      connected,
      ownPresenceConnected,
      showActivityStatus,
      setShowActivityStatus,
      onlineUsers,
      presenceMap,
      getUserPresence,
      watchPresence,
      unreadNotifications,
      unreadMessages,
      decrementUnreadNotifications,
      refreshCounts,
      latestNotification,
    ]
  );

  return <SocketContext.Provider value={contextValue}>{children}</SocketContext.Provider>;
}

export function useSocket(): SocketContextValue {
  const ctx = useContext(SocketContext);
  if (!ctx) throw new Error('useSocket must be used inside SocketProvider');
  return ctx;
}
