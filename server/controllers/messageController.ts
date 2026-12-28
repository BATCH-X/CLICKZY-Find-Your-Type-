import type { NextFunction, Response } from 'express';
import mongoose from 'mongoose';
import { uploadBufferToCloudinary } from '../config/cloudinary.ts';
import type { AuthRequest } from '../middleware/auth.ts';
import { isVideoMime } from '../middleware/upload.ts';
import { Conversation, Message, Notification, User } from '../models/index.ts';
import { emitNotificationToUser, emitToUser, getIO, isUserOnline } from '../sockets/index.ts';
import { buildParticipantKey, serializeUser } from '../utils/serialize.ts';

function serializeMessage(m: Record<string, unknown>) {
  const shared = m.sharedPost as Record<string, unknown> | undefined | null;
  return {
    id: String(m._id),
    conversationId: String(m.conversation),
    sender: m.sender ? serializeUser(m.sender as Record<string, unknown>) : null,
    text: typeof m.text === 'string' ? m.text : '',
    mediaUrl: typeof m.mediaUrl === 'string' ? m.mediaUrl : '',
    mediaType: m.mediaType || 'none',
    sharedPost:
      shared && typeof shared === 'object' && '_id' in shared
        ? {
            id: String(shared._id),
            shareSlug: typeof shared.shareSlug === 'string' ? shared.shareSlug : String(shared._id),
            caption: typeof shared.caption === 'string' ? shared.caption : '',
            mediaUrl: typeof shared.mediaUrl === 'string' ? shared.mediaUrl : '',
            mediaType: shared.mediaType || 'none',
            author: shared.author ? serializeUser(shared.author as Record<string, unknown>) : null,
          }
        : null,
    readBy: Array.isArray(m.readBy) ? m.readBy.map(String) : [],
    createdAt: m.createdAt ? new Date(m.createdAt as string | Date).toISOString() : new Date().toISOString(),
  };
}

export async function getConversations(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.userId) {
      res.status(401).json({ error: 'Please sign in.' });
      return;
    }

    const conversations = await Conversation.find({ participants: req.userId })
      .sort({ lastMessageAt: -1 })
      .populate('participants')
      .populate({
        path: 'lastMessage',
        populate: { path: 'sender' },
      })
      .lean();

    const list = conversations.map((c) => {
      const participants = (c.participants as unknown as Array<Record<string, unknown>>) || [];
      const peerRaw = participants.find((p) => String(p._id) !== req.userId) || participants[0];
      const unreadMap = c.unreadCounts as unknown as Record<string, number> | undefined;
      const unreadCount = unreadMap ? Number(unreadMap[req.userId!] || 0) : 0;

      return {
        id: String(c._id),
        peer: peerRaw
          ? {
              ...serializeUser(peerRaw),
              isOnline: isUserOnline(String(peerRaw._id)) || Boolean(peerRaw.isOnline),
            }
          : null,
        lastMessage: c.lastMessage
          ? serializeMessage(c.lastMessage as unknown as Record<string, unknown>)
          : null,
        lastMessageAt: c.lastMessageAt ? new Date(c.lastMessageAt).toISOString() : new Date().toISOString(),
        unreadCount,
      };
    });

    res.json({ conversations: list });
  } catch (err) {
    next(err);
  }
}

export async function getOrCreateConversation(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.userId) {
      res.status(401).json({ error: 'Please sign in.' });
      return;
    }

    const peerId = typeof req.body?.peerId === 'string' ? req.body.peerId : '';
    if (!mongoose.isValidObjectId(peerId)) {
      res.status(400).json({ error: 'Invalid user ID.' });
      return;
    }
    if (peerId === req.userId) {
      res.status(400).json({ error: 'You cannot start a conversation with yourself.' });
      return;
    }

    const peer = await User.findById(peerId).lean();
    if (!peer) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    const participantKey = buildParticipantKey(req.userId, peerId);
    let conv = await Conversation.findOne({ participantKey });
    if (!conv) {
      conv = await Conversation.create({
        participants: [req.userId, peerId],
        participantKey,
        unreadCounts: new Map([
          [req.userId, 0],
          [peerId, 0],
        ]),
      });
    }

    res.json({
      conversation: {
        id: String(conv._id),
        peer: {
          ...serializeUser(peer),
          isOnline: isUserOnline(String(peer._id)) || Boolean(peer.isOnline),
        },
        lastMessage: null,
        lastMessageAt: conv.lastMessageAt.toISOString(),
        unreadCount: conv.unreadCounts.get(req.userId) || 0,
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function getMessages(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.userId) {
      res.status(401).json({ error: 'Please sign in.' });
      return;
    }

    const conversationId = String(req.params.conversationId || '');
    if (!mongoose.isValidObjectId(conversationId)) {
      res.status(400).json({ error: 'Invalid conversation ID.' });
      return;
    }

    const conv = await Conversation.findById(conversationId);
    if (!conv || !conv.participants.some((p) => String(p) === req.userId)) {
      res.status(403).json({ error: 'You do not have access to this conversation.' });
      return;
    }

    const messages = await Message.find({ conversation: conv._id })
      .sort({ createdAt: 1 })
      .limit(120)
      .populate('sender')
      .populate({
        path: 'sharedPost',
        populate: { path: 'author' },
      })
      .lean();

    await Message.updateMany(
      { conversation: conv._id, readBy: { $ne: req.userId } },
      { $addToSet: { readBy: req.userId } }
    );
    conv.unreadCounts.set(req.userId, 0);
    await conv.save();

    getIO()?.to(`conversation:${conversationId}`).emit('message:read-receipt', {
      conversationId,
      readerId: req.userId,
      readAt: new Date().toISOString(),
    });

    res.json({
      messages: messages.map((m) => serializeMessage(m as unknown as Record<string, unknown>)),
    });
  } catch (err) {
    next(err);
  }
}

export async function sendMessage(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.userId || !req.user) {
      res.status(401).json({ error: 'Please sign in.' });
      return;
    }

    const conversationId = String(req.params.conversationId || '');
    if (!mongoose.isValidObjectId(conversationId)) {
      res.status(400).json({ error: 'Invalid conversation ID.' });
      return;
    }

    const conv = await Conversation.findById(conversationId);
    if (!conv || !conv.participants.some((p) => String(p) === req.userId)) {
      res.status(403).json({ error: 'You do not have access to this conversation.' });
      return;
    }

    const text = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, 2000) : '';
    if (!text && !req.file) {
      res.status(400).json({ error: 'Write a message or attach media.' });
      return;
    }

    let mediaUrl = '';
    let mediaPublicId = '';
    let mediaType: 'none' | 'image' | 'video' = 'none';

    if (req.file) {
      const resourceType = isVideoMime(req.file.mimetype) ? 'video' : 'image';
      const uploaded = await uploadBufferToCloudinary(req.file.buffer, 'messages', resourceType);
      mediaUrl = uploaded.url;
      mediaPublicId = uploaded.publicId;
      mediaType = uploaded.mediaType;
    }

    const message = await Message.create({
      conversation: conv._id,
      sender: req.userId,
      text,
      mediaUrl,
      mediaType,
      mediaPublicId,
      readBy: [req.userId],
    });

    conv.lastMessage = message._id;
    conv.lastMessageAt = message.createdAt;
    const recipients = conv.participants.map(String).filter((id) => id !== req.userId);
    for (const recipientId of recipients) {
      conv.unreadCounts.set(recipientId, (conv.unreadCounts.get(recipientId) || 0) + 1);
    }
    await conv.save();

    const populated = await Message.findById(message._id).populate('sender').lean();
    const serialized = serializeMessage(populated as unknown as Record<string, unknown>);

    getIO()?.to(`conversation:${conversationId}`).emit('message:new', serialized);

    for (const recipientId of recipients) {
      emitToUser(recipientId, 'conversation:updated', {
        conversationId,
        lastMessage: serialized,
        lastMessageAt: conv.lastMessageAt.toISOString(),
        unreadIncrement: 1,
      });

      const preview = text || (mediaType === 'video' ? 'Sent a video' : 'Sent an image');
      const notif = await Notification.create({
        recipient: recipientId,
        actor: req.userId,
        type: 'message',
        conversation: conv._id,
        messagePreview: preview.slice(0, 120),
      });

      emitNotificationToUser(recipientId, {
        id: String(notif._id),
        type: notif.type,
        actor: serializeUser(req.user),
        conversationId,
        messagePreview: notif.messagePreview,
        isRead: false,
        createdAt: notif.createdAt.toISOString(),
      });
    }

    res.status(201).json({ message: serialized });
  } catch (err) {
    next(err);
  }
}

export async function markConversationRead(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.userId) {
      res.status(401).json({ error: 'Please sign in.' });
      return;
    }

    const conversationId = String(req.params.conversationId || '');
    if (!mongoose.isValidObjectId(conversationId)) {
      res.status(400).json({ error: 'Invalid conversation ID.' });
      return;
    }

    const conv = await Conversation.findById(conversationId);
    if (!conv || !conv.participants.some((p) => String(p) === req.userId)) {
      res.status(403).json({ error: 'Unauthorized conversation.' });
      return;
    }

    await Message.updateMany(
      { conversation: conv._id, readBy: { $ne: req.userId } },
      { $addToSet: { readBy: req.userId } }
    );
    conv.unreadCounts.set(req.userId, 0);
    await conv.save();

    getIO()?.to(`conversation:${conversationId}`).emit('message:read-receipt', {
      conversationId,
      readerId: req.userId,
      readAt: new Date().toISOString(),
    });

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}
