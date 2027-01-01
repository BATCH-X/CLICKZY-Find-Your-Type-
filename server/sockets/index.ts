import type { Server as HttpServer } from 'http';
import mongoose from 'mongoose';
import { Server as SocketIOServer, type Socket } from 'socket.io';
import { getDatabaseState } from '../config/db.ts';
import { isOriginAllowed } from '../config/env.ts';
import { Conversation, Message, Notification, User } from '../models/index.ts';
import { AUTH_COOKIE_NAME, parseCookieHeader, verifyAuthToken } from '../utils/auth.ts';
import { serializeUser } from '../utils/serialize.ts';

interface AuthedSocket extends Socket {
  userId?: string;
}

const activeConnections = new Map<string, Set<string>>();
let ioInstance: SocketIOServer | null = null;

export function getIO(): SocketIOServer | null {
  return ioInstance;
}

export function isUserOnline(userId: string): boolean {
  const sockets = activeConnections.get(userId);
  return Boolean(sockets && sockets.size > 0);
}

export function emitToUser(userId: string, event: string, payload: unknown): void {
  if (!ioInstance) return;
  ioInstance.to(`user:${userId}`).emit(event, payload);
}

export function emitNotificationToUser(userId: string, notification: unknown): void {
  emitToUser(userId, 'notification:new', notification);
}

export function initSocketServer(httpServer: HttpServer): SocketIOServer {
  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: (origin, callback) => {
        if (isOriginAllowed(origin)) {
          callback(null, true);
          return;
        }
        callback(new Error('Origin not allowed by CORS'));
      },
      credentials: true,
    },
    transports: ['websocket', 'polling'],
  });

  ioInstance = io;

  io.use((socket: AuthedSocket, next) => {
    const authToken = typeof socket.handshake.auth?.token === 'string' ? socket.handshake.auth.token.trim() : '';
    const cookies = parseCookieHeader(socket.handshake.headers.cookie);
    const cookieToken = cookies[AUTH_COOKIE_NAME] || '';
    const token = authToken || cookieToken;

    if (!token) {
      next(new Error('Authentication required'));
      return;
    }

    const payload = verifyAuthToken(token);
    if (!payload || !mongoose.isValidObjectId(payload.sub)) {
      next(new Error('Invalid session token'));
      return;
    }

    socket.userId = payload.sub;
    next();
  });

  io.on('connection', async (socket: AuthedSocket) => {
    const userId = socket.userId;
    if (!userId) {
      socket.disconnect(true);
      return;
    }

    socket.join(`user:${userId}`);

    let sockets = activeConnections.get(userId);
    const wasOffline = !sockets || sockets.size === 0;
    if (!sockets) {
      sockets = new Set();
      activeConnections.set(userId, sockets);
    }
    sockets.add(socket.id);

    if (wasOffline && getDatabaseState().ready) {
      try {
        await User.findByIdAndUpdate(userId, { isOnline: true, lastSeen: new Date() });
      } catch {
        // Non-blocking presence update
      }
      io.emit('presence:update', { userId, isOnline: true, lastSeen: new Date().toISOString() });
    }

    socket.on('presence:list', () => {
      socket.emit('presence:snapshot', Array.from(activeConnections.keys()));
    });

    socket.on('conversation:join', async (conversationId: unknown) => {
      if (typeof conversationId !== 'string' || !mongoose.isValidObjectId(conversationId)) return;
      if (!getDatabaseState().ready) return;

      const conv = await Conversation.findById(conversationId).select('participants').lean();
      if (!conv) return;
      const isParticipant = conv.participants.some((p) => String(p) === userId);
      if (!isParticipant) return;

      socket.join(`conversation:${conversationId}`);
    });

    socket.on('conversation:leave', (conversationId: unknown) => {
      if (typeof conversationId !== 'string') return;
      socket.leave(`conversation:${conversationId}`);
    });

    socket.on('typing:start', async (conversationId: unknown) => {
      if (typeof conversationId !== 'string' || !mongoose.isValidObjectId(conversationId)) return;
      if (!getDatabaseState().ready) return;

      const conv = await Conversation.findById(conversationId).select('participants').lean();
      if (!conv || !conv.participants.some((p) => String(p) === userId)) return;

      socket.to(`conversation:${conversationId}`).emit('typing:update', {
        conversationId,
        userId,
        isTyping: true,
      });
    });

    socket.on('typing:stop', async (conversationId: unknown) => {
      if (typeof conversationId !== 'string' || !mongoose.isValidObjectId(conversationId)) return;
      socket.to(`conversation:${conversationId}`).emit('typing:update', {
        conversationId,
        userId,
        isTyping: false,
      });
    });

    socket.on(
      'message:send',
      async (
        payload: { conversationId?: string; text?: string; clientTempId?: string },
        ack?: (res: { ok: boolean; message?: unknown; error?: string; clientTempId?: string }) => void
      ) => {
        try {
          if (!getDatabaseState().ready) {
            ack?.({ ok: false, error: 'Database is not connected.', clientTempId: payload?.clientTempId });
            return;
          }

          const conversationId = typeof payload?.conversationId === 'string' ? payload.conversationId : '';
          const text = typeof payload?.text === 'string' ? payload.text.trim() : '';

          if (!mongoose.isValidObjectId(conversationId) || !text) {
            ack?.({ ok: false, error: 'Message text is required.', clientTempId: payload?.clientTempId });
            return;
          }
          if (text.length > 2000) {
            ack?.({ ok: false, error: 'Message is too long (max 2000 characters).', clientTempId: payload?.clientTempId });
            return;
          }

          const conv = await Conversation.findById(conversationId);
          if (!conv || !conv.participants.some((p) => String(p) === userId)) {
            ack?.({ ok: false, error: 'Unauthorized conversation.', clientTempId: payload?.clientTempId });
            return;
          }

          const message = await Message.create({
            conversation: conv._id,
            sender: userId,
            text,
            mediaType: 'none',
            readBy: [userId],
          });

          conv.lastMessage = message._id;
          conv.lastMessageAt = message.createdAt;
          const recipients = conv.participants.map(String).filter((p) => p !== userId);
          for (const recipientId of recipients) {
            const current = conv.unreadCounts.get(recipientId) || 0;
            conv.unreadCounts.set(recipientId, current + 1);
          }
          await conv.save();

          const senderDoc = await User.findById(userId).lean();
          const serialized = {
            id: String(message._id),
            conversationId: String(conv._id),
            sender: senderDoc ? serializeUser(senderDoc) : { id: userId, username: '', displayName: 'Member' },
            text: message.text,
            mediaUrl: '',
            mediaType: 'none',
            sharedPost: null,
            readBy: message.readBy.map(String),
            createdAt: message.createdAt.toISOString(),
            clientTempId: payload?.clientTempId,
          };

          io.to(`conversation:${conversationId}`).emit('message:new', serialized);

          for (const recipientId of recipients) {
            emitToUser(recipientId, 'conversation:updated', {
              conversationId,
              lastMessage: serialized,
              lastMessageAt: conv.lastMessageAt.toISOString(),
              unreadIncrement: 1,
            });

            const notif = await Notification.create({
              recipient: recipientId,
              actor: userId,
              type: 'message',
              conversation: conv._id,
              messagePreview: 'You received a new message.',
            });

            emitNotificationToUser(recipientId, {
              id: String(notif._id),
              type: notif.type,
              actor: senderDoc ? serializeUser(senderDoc) : null,
              conversationId: String(conv._id),
              messagePreview: notif.messagePreview,
              isRead: false,
              createdAt: notif.createdAt.toISOString(),
            });
          }

          ack?.({ ok: true, message: serialized, clientTempId: payload?.clientTempId });
        } catch (err) {
          ack?.({
            ok: false,
            error: err instanceof Error ? err.message : 'Unable to send message.',
            clientTempId: payload?.clientTempId,
          });
        }
      }
    );

    socket.on('message:read', async (conversationId: unknown) => {
      if (typeof conversationId !== 'string' || !mongoose.isValidObjectId(conversationId)) return;
      if (!getDatabaseState().ready) return;

      const conv = await Conversation.findById(conversationId);
      if (!conv || !conv.participants.some((p) => String(p) === userId)) return;

      await Message.updateMany(
        { conversation: conv._id, readBy: { $ne: userId } },
        { $addToSet: { readBy: userId } }
      );

      conv.unreadCounts.set(userId, 0);
      await conv.save();

      io.to(`conversation:${conversationId}`).emit('message:read-receipt', {
        conversationId,
        readerId: userId,
        readAt: new Date().toISOString(),
      });
    });

    socket.on('disconnect', async () => {
      const userSockets = activeConnections.get(userId);
      if (userSockets) {
        userSockets.delete(socket.id);
        if (userSockets.size === 0) {
          activeConnections.delete(userId);
          const lastSeen = new Date();
          if (getDatabaseState().ready) {
            try {
              await User.findByIdAndUpdate(userId, { isOnline: false, lastSeen });
            } catch {
              // Non-blocking presence update
            }
          }
          io.emit('presence:update', {
            userId,
            isOnline: false,
            lastSeen: lastSeen.toISOString(),
          });
        }
      }
    });
  });

  return io;
}
