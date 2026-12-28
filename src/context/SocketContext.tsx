import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { io, type Socket } from 'socket.io-client';
import { getAuthToken, SOCKET_BASE_URL } from '../services/api.ts';
import { ACTIVE_DATA_PROVIDER, dataService } from '../services/data/index.ts';
import type { NotificationItem } from '../types/index.ts';
import { useAuth } from './AuthContext.tsx';

interface SocketContextValue {
  socket: Socket | null;
  connected: boolean;
  onlineUsers: Set<string>;
  unreadNotifications: number;
  unreadMessages: number;
  setUnreadNotifications: (count: number) => void;
  decrementUnreadNotifications: () => void;
  refreshCounts: () => Promise<void>;
  latestNotification: NotificationItem | null;
}

const SocketContext = createContext<SocketContextValue | undefined>(undefined);

export function SocketProvider({ children }: { children: ReactNode }) {
  const { user, authReady, health } = useAuth();
  const socketRef = useRef<Socket | null>(null);
  const [connected, setConnected] = useState(false);
  const [onlineUsers, setOnlineUsers] = useState<Set<string>>(new Set());
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [unreadMessages, setUnreadMessages] = useState(0);
  const [latestNotification, setLatestNotification] = useState<NotificationItem | null>(null);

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

  // Firebase mode: live real-time Firestore onSnapshot listeners (no Socket.IO server required)
  useEffect(() => {
    if (ACTIVE_DATA_PROVIDER !== 'firebase') return;
    if (!authReady || !user) {
      setConnected(false);
      setUnreadNotifications(0);
      setUnreadMessages(0);
      setOnlineUsers(new Set());
      return;
    }

    setConnected(true);
    setOnlineUsers(new Set([user.id]));

    const unsubNotifs = dataService.subscribeToNotifications?.(user.id, (items, unread) => {
      setUnreadNotifications(unread);
      if (items[0] && !items[0].isRead) {
        setLatestNotification(items[0]);
      }
    });

    const unsubConvs = dataService.subscribeToConversations?.(user.id, (convs) => {
      setUnreadMessages(convs.reduce((acc, c) => acc + (c.unreadCount || 0), 0));
      const online = new Set<string>([user.id]);
      convs.forEach((c) => {
        if (c.peer?.isOnline) online.add(c.peer.id);
      });
      setOnlineUsers(online);
    });

    return () => {
      unsubNotifs?.();
      unsubConvs?.();
    };
  }, [authReady, user]);

  // MongoDB Atlas / REST mode: real-time Socket.IO connection
  useEffect(() => {
    if (ACTIVE_DATA_PROVIDER !== 'mongodb') return;
    if (!user || health?.database !== 'connected') {
      if (socketRef.current) {
        socketRef.current.disconnect();
        socketRef.current = null;
      }
      setConnected(false);
      setOnlineUsers(new Set());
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
      socket.emit('presence:list');
      refreshCounts();
    });

    socket.on('disconnect', () => setConnected(false));

    socket.on('presence:snapshot', (ids: string[]) => {
      setOnlineUsers(new Set(Array.isArray(ids) ? ids : []));
    });

    socket.on('presence:update', (payload: { userId: string; isOnline: boolean }) => {
      setOnlineUsers((prev) => {
        const next = new Set(prev);
        if (payload.isOnline) next.add(payload.userId);
        else next.delete(payload.userId);
        return next;
      });
    });

    socket.on('notification:new', (notif: NotificationItem) => {
      setLatestNotification(notif);
      setUnreadNotifications((prev) => prev + 1);
      if (notif.type === 'message' || notif.type === 'share') {
        setUnreadMessages((prev) => prev + 1);
      }
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
      setConnected(false);
    };
  }, [user, health?.database, refreshCounts]);

  const decrementUnreadNotifications = useCallback(() => {
    setUnreadNotifications((prev) => Math.max(0, prev - 1));
  }, []);

  return (
    <SocketContext.Provider
      value={{
        socket: socketRef.current,
        connected,
        onlineUsers,
        unreadNotifications,
        unreadMessages,
        setUnreadNotifications,
        decrementUnreadNotifications,
        refreshCounts,
        latestNotification,
      }}
    >
      {children}
    </SocketContext.Provider>
  );
}

export function useSocket(): SocketContextValue {
  const ctx = useContext(SocketContext);
  if (!ctx) throw new Error('useSocket must be used inside SocketProvider');
  return ctx;
}
