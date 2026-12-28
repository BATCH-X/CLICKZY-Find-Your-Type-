import type { NextFunction, Response } from 'express';
import mongoose from 'mongoose';
import type { AuthRequest } from '../middleware/auth.ts';
import { Notification } from '../models/index.ts';
import { serializeUser } from '../utils/serialize.ts';

export async function getNotifications(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.userId) {
      res.status(401).json({ error: 'Please sign in.' });
      return;
    }

    const [items, unreadCount] = await Promise.all([
      Notification.find({ recipient: req.userId })
        .sort({ createdAt: -1 })
        .limit(60)
        .populate('actor')
        .populate('post', 'shareSlug caption mediaType')
        .lean(),
      Notification.countDocuments({ recipient: req.userId, isRead: false }),
    ]);

    res.json({
      unreadCount,
      notifications: items.map((n) => {
        const post = n.post as unknown as Record<string, unknown> | undefined;
        return {
          id: String(n._id),
          type: n.type,
          actor: n.actor ? serializeUser(n.actor as unknown as Record<string, unknown>) : null,
          postId: post?._id ? String(post._id) : undefined,
          postSlug: typeof post?.shareSlug === 'string' ? post.shareSlug : undefined,
          conversationId: n.conversation ? String(n.conversation) : undefined,
          messagePreview: n.messagePreview || '',
          isRead: Boolean(n.isRead),
          createdAt: new Date(n.createdAt).toISOString(),
        };
      }),
    });
  } catch (err) {
    next(err);
  }
}

export async function getUnreadCount(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.userId) {
      res.status(401).json({ error: 'Please sign in.' });
      return;
    }
    const unreadCount = await Notification.countDocuments({ recipient: req.userId, isRead: false });
    res.json({ unreadCount });
  } catch (err) {
    next(err);
  }
}

export async function markNotificationRead(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.userId) {
      res.status(401).json({ error: 'Please sign in.' });
      return;
    }

    const notificationId = String(req.params.id || '');
    if (!mongoose.isValidObjectId(notificationId)) {
      res.status(400).json({ error: 'Invalid notification ID.' });
      return;
    }

    await Notification.findOneAndUpdate(
      { _id: notificationId, recipient: req.userId },
      { $set: { isRead: true } }
    );

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

export async function markAllNotificationsRead(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.userId) {
      res.status(401).json({ error: 'Please sign in.' });
      return;
    }

    await Notification.updateMany({ recipient: req.userId, isRead: false }, { $set: { isRead: true } });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}
