import bcrypt from 'bcryptjs';
import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { deleteFromCloudinary } from '../config/cloudinary.ts';
import { Comment, Conversation, Follow, Like, Message, Notification, Post, Repost, User } from '../models/index.ts';
import type { AuthRequest } from '../middleware/auth.ts';
import { clearAuthCookie, setAuthCookie, signAuthToken } from '../utils/auth.ts';
import { calculateAge, serializeUser } from '../utils/serialize.ts';

const signupSchema = z
  .object({
    username: z
      .string()
      .trim()
      .min(3, 'Username must be at least 3 characters.')
      .max(24, 'Username must be 24 characters or fewer.')
      .regex(/^[a-zA-Z0-9._-]+$/, 'Username can only contain letters, numbers, dots, underscores, and hyphens.'),
    email: z.string().trim().email('Enter a valid email address.'),
    password: z.string().min(8, 'Password must be at least 8 characters.').max(128),
    confirmPassword: z.string(),
    dateOfBirth: z.string().refine((val) => !Number.isNaN(Date.parse(val)), 'Enter a valid date of birth.'),
    displayName: z.string().trim().max(48).optional(),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Passwords do not match.',
    path: ['confirmPassword'],
  });

const loginSchema = z.object({
  identifier: z.string().trim().min(1, 'Enter your email or username.'),
  password: z.string().min(1, 'Enter your password.'),
});

const passwordChangeSchema = z
  .object({
    currentPassword: z.string().min(1, 'Enter your current password.'),
    newPassword: z.string().min(8, 'New password must be at least 8 characters.').max(128),
    confirmNewPassword: z.string(),
  })
  .refine((data) => data.newPassword === data.confirmNewPassword, {
    message: 'New passwords do not match.',
    path: ['confirmNewPassword'],
  });

export async function signup(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const parsed = signupSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid signup details.' });
      return;
    }

    const username = parsed.data.username.toLowerCase();
    const email = parsed.data.email.toLowerCase();
    const dob = new Date(parsed.data.dateOfBirth);

    if (calculateAge(dob) < 13) {
      res.status(400).json({ error: 'You must be at least 13 years old to join CLICKSY.' });
      return;
    }
    if (dob.getFullYear() < 1900) {
      res.status(400).json({ error: 'Enter a valid date of birth.' });
      return;
    }

    const existing = await User.findOne({ $or: [{ email }, { username }] }).select('_id email username').lean();
    if (existing) {
      if (existing.email === email) {
        res.status(409).json({ error: 'An account with that email already exists.' });
        return;
      }
      res.status(409).json({ error: 'That username is already taken.' });
      return;
    }

    const passwordHash = await bcrypt.hash(parsed.data.password, 12);
    const displayName = parsed.data.displayName?.trim() || parsed.data.username;

    const user = await User.create({
      username,
      email,
      passwordHash,
      displayName,
      dateOfBirth: dob,
    });

    const token = signAuthToken(String(user._id), user.username);
    setAuthCookie(res, token);

    res.status(201).json({
      user: serializeUser(user, true),
      token,
    });
  } catch (err) {
    next(err);
  }
}

export async function login(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid login details.' });
      return;
    }

    const identifier = parsed.data.identifier.toLowerCase();
    const query = identifier.includes('@') ? { email: identifier } : { username: identifier };
    const user = await User.findOne(query).select('+passwordHash');

    if (!user) {
      res.status(401).json({ error: 'Invalid email/username or password.' });
      return;
    }

    const isMatch = await bcrypt.compare(parsed.data.password, user.passwordHash);
    if (!isMatch) {
      res.status(401).json({ error: 'Invalid email/username or password.' });
      return;
    }

    const token = signAuthToken(String(user._id), user.username);
    setAuthCookie(res, token);

    res.json({
      user: serializeUser(user, true),
      token,
    });
  } catch (err) {
    next(err);
  }
}

export function logout(_req: Request, res: Response): void {
  clearAuthCookie(res);
  res.json({ ok: true });
}

export async function getMe(req: AuthRequest, res: Response): Promise<void> {
  if (!req.user) {
    res.status(401).json({ error: 'Not signed in.' });
    return;
  }
  res.json({ user: serializeUser(req.user, true) });
}

export async function changePassword(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.userId) {
      res.status(401).json({ error: 'Not signed in.' });
      return;
    }
    const parsed = passwordChangeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid password update.' });
      return;
    }

    const user = await User.findById(req.userId).select('+passwordHash');
    if (!user) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    const ok = await bcrypt.compare(parsed.data.currentPassword, user.passwordHash);
    if (!ok) {
      res.status(400).json({ error: 'Current password is incorrect.' });
      return;
    }

    user.passwordHash = await bcrypt.hash(parsed.data.newPassword, 12);
    await user.save();

    res.json({ ok: true, message: 'Password updated successfully.' });
  } catch (err) {
    next(err);
  }
}

const deleteAccountSchema = z.object({
  password: z.string().min(1, 'Enter your password to confirm account deletion.'),
});

export async function deleteAccount(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.userId) {
      res.status(401).json({ error: 'Not signed in.' });
      return;
    }

    const parsed = deleteAccountSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Password confirmation is required.' });
      return;
    }

    const user = await User.findById(req.userId).select('+passwordHash');
    if (!user) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    const ok = await bcrypt.compare(parsed.data.password, user.passwordHash);
    if (!ok) {
      res.status(401).json({ error: 'Incorrect password. Please try again.' });
      return;
    }

    const userId = user._id;

    // Collect Cloudinary assets belonging strictly to this user
    const userPosts = await Post.find({ author: userId }).select('_id mediaPublicId mediaType').lean();
    const userPostIds = userPosts.map((p) => p._id);
    const userConversations = await Conversation.find({ participants: userId }).select('_id').lean();
    const userConversationIds = userConversations.map((c) => c._id);
    const userMessages = userConversationIds.length
      ? await Message.find({ conversation: { $in: userConversationIds } }).select('mediaPublicId mediaType').lean()
      : [];

    // Adjust follow counters on counterparts before removing edges
    const outgoingFollows = await Follow.find({ follower: userId }).select('following').lean();
    const incomingFollows = await Follow.find({ following: userId }).select('follower').lean();

    if (outgoingFollows.length > 0) {
      await User.updateMany(
        { _id: { $in: outgoingFollows.map((f) => f.following) }, followersCount: { $gt: 0 } },
        { $inc: { followersCount: -1 } }
      );
    }
    if (incomingFollows.length > 0) {
      await User.updateMany(
        { _id: { $in: incomingFollows.map((f) => f.follower) }, followingCount: { $gt: 0 } },
        { $inc: { followingCount: -1 } }
      );
    }

    // Adjust counters on other users' posts for likes/reposts/comments authored by this user
    const otherLikes = await Like.find({ user: userId, post: { $nin: userPostIds } }).select('post').lean();
    if (otherLikes.length > 0) {
      await Post.updateMany(
        { _id: { $in: otherLikes.map((l) => l.post) }, likesCount: { $gt: 0 } },
        { $inc: { likesCount: -1 } }
      );
    }
    const otherReposts = await Repost.find({ user: userId, post: { $nin: userPostIds } }).select('post').lean();
    if (otherReposts.length > 0) {
      await Post.updateMany(
        { _id: { $in: otherReposts.map((r) => r.post) }, repostsCount: { $gt: 0 } },
        { $inc: { repostsCount: -1 } }
      );
    }
    const otherComments = await Comment.aggregate<{ _id: typeof userId; count: number }>([
      { $match: { author: userId, post: { $nin: userPostIds } } },
      { $group: { _id: '$post', count: { $sum: 1 } } },
    ]);
    for (const entry of otherComments) {
      await Post.updateOne(
        { _id: entry._id },
        [{ $set: { commentsCount: { $max: [0, { $subtract: ['$commentsCount', entry.count] }] } } }]
      );
    }

    // Cascade delete user-owned and related records
    await Promise.all([
      userPostIds.length ? Comment.deleteMany({ post: { $in: userPostIds } }) : Promise.resolve(),
      userPostIds.length ? Like.deleteMany({ post: { $in: userPostIds } }) : Promise.resolve(),
      userPostIds.length ? Repost.deleteMany({ post: { $in: userPostIds } }) : Promise.resolve(),
      Comment.deleteMany({ author: userId }),
      Like.deleteMany({ user: userId }),
      Repost.deleteMany({ user: userId }),
      Post.deleteMany({ author: userId }),
      Follow.deleteMany({ $or: [{ follower: userId }, { following: userId }] }),
      userConversationIds.length ? Message.deleteMany({ conversation: { $in: userConversationIds } }) : Promise.resolve(),
      userConversationIds.length ? Conversation.deleteMany({ _id: { $in: userConversationIds } }) : Promise.resolve(),
      Notification.deleteMany({ $or: [{ recipient: userId }, { actor: userId }] }),
    ]);

    await User.deleteOne({ _id: userId });

    // Best-effort Cloudinary cleanup after DB deletion succeeds
    const assetDeletes: Promise<void>[] = [];
    if (user.avatarPublicId) {
      assetDeletes.push(deleteFromCloudinary(user.avatarPublicId, 'image'));
    }
    for (const p of userPosts) {
      if (p.mediaPublicId) {
        assetDeletes.push(deleteFromCloudinary(p.mediaPublicId, p.mediaType === 'video' ? 'video' : 'image'));
      }
    }
    for (const m of userMessages) {
      if (m.mediaPublicId) {
        assetDeletes.push(deleteFromCloudinary(m.mediaPublicId, m.mediaType === 'video' ? 'video' : 'image'));
      }
    }
    await Promise.allSettled(assetDeletes);

    clearAuthCookie(res);
    res.json({ ok: true, message: 'Your Clikzy account has been successfully deleted.' });
  } catch (err) {
    next(err);
  }
}
