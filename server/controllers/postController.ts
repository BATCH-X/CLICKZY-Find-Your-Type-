import type { NextFunction, Response } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { deleteFromCloudinary, uploadBufferToCloudinary } from '../config/cloudinary.ts';
import type { AuthRequest } from '../middleware/auth.ts';
import { isVideoMime } from '../middleware/upload.ts';
import {
  Comment,
  Conversation,
  Follow,
  Like,
  Message,
  Notification,
  Post,
  Repost,
  User,
} from '../models/index.ts';
import { emitNotificationToUser, emitToUser } from '../sockets/index.ts';
import { buildParticipantKey, escapeRegex, generateShareSlug, serializeUser } from '../utils/serialize.ts';

const captionSchema = z.string().trim().max(1500, 'Caption must be 1500 characters or fewer.');
const commentSchema = z.object({
  content: z.string().trim().min(1, 'Write a comment first.').max(600, 'Comment is too long.'),
});

async function hydratePosts(
  posts: Array<Record<string, unknown>>,
  viewerId?: string,
  repostMap?: Map<string, { repostedBy: Record<string, unknown>; repostedAt: Date }>
) {
  if (!posts.length) return [];
  const postIds = posts.map((p) => String(p._id));

  let likedIds = new Set<string>();
  let repostedIds = new Set<string>();

  if (viewerId) {
    const [likes, reposts] = await Promise.all([
      Like.find({ user: viewerId, post: { $in: postIds } }).select('post').lean(),
      Repost.find({ user: viewerId, post: { $in: postIds } }).select('post').lean(),
    ]);
    likedIds = new Set(likes.map((l) => String(l.post)));
    repostedIds = new Set(reposts.map((r) => String(r.post)));
  }

  return posts.map((post) => {
    const id = String(post._id);
    const author = post.author as Record<string, unknown> | undefined;
    const repostInfo = repostMap?.get(id);

    return {
      id,
      caption: typeof post.caption === 'string' ? post.caption : '',
      mediaUrl: typeof post.mediaUrl === 'string' ? post.mediaUrl : '',
      mediaType: post.mediaType || 'none',
      shareSlug: typeof post.shareSlug === 'string' ? post.shareSlug : id,
      likesCount: typeof post.likesCount === 'number' ? post.likesCount : 0,
      commentsCount: typeof post.commentsCount === 'number' ? post.commentsCount : 0,
      repostsCount: typeof post.repostsCount === 'number' ? post.repostsCount : 0,
      isEdited: Boolean(post.isEdited),
      createdAt: post.createdAt ? new Date(post.createdAt as string | Date).toISOString() : new Date().toISOString(),
      updatedAt: post.updatedAt ? new Date(post.updatedAt as string | Date).toISOString() : new Date().toISOString(),
      author: author ? serializeUser(author) : null,
      isLiked: likedIds.has(id),
      isReposted: repostedIds.has(id),
      repostedBy: repostInfo ? serializeUser(repostInfo.repostedBy) : null,
      repostedAt: repostInfo ? new Date(repostInfo.repostedAt).toISOString() : null,
    };
  });
}

export async function createPost(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.userId || !req.user) {
      res.status(401).json({ error: 'Please sign in.' });
      return;
    }

    const rawCaption = typeof req.body?.caption === 'string' ? req.body.caption : '';
    const parsedCaption = captionSchema.safeParse(rawCaption);
    if (!parsedCaption.success) {
      res.status(400).json({ error: parsedCaption.error.issues[0]?.message || 'Invalid caption.' });
      return;
    }

    const caption = parsedCaption.data;
    if (!caption && !req.file) {
      res.status(400).json({ error: 'Write a caption or attach a photo/video to post.' });
      return;
    }

    let mediaUrl = '';
    let mediaPublicId = '';
    let mediaType: 'none' | 'image' | 'video' = 'none';

    if (req.file) {
      const resourceType = isVideoMime(req.file.mimetype) ? 'video' : 'image';
      const uploaded = await uploadBufferToCloudinary(req.file.buffer, 'posts', resourceType);
      mediaUrl = uploaded.url;
      mediaPublicId = uploaded.publicId;
      mediaType = uploaded.mediaType;
    }

    let shareSlug = generateShareSlug();
    while (await Post.exists({ shareSlug })) {
      shareSlug = generateShareSlug();
    }

    const post = await Post.create({
      author: req.userId,
      caption,
      mediaUrl,
      mediaType,
      mediaPublicId,
      shareSlug,
    });

    await User.findByIdAndUpdate(req.userId, { $inc: { postsCount: 1 } });

    const populated = await Post.findById(post._id).populate('author').lean();
    const [hydrated] = await hydratePosts(populated ? [populated as unknown as Record<string, unknown>] : [], req.userId);

    res.status(201).json({ post: hydrated });
  } catch (err) {
    next(err);
  }
}

export async function getFeed(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    const mode = typeof req.query.mode === 'string' ? req.query.mode : 'global';
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const limit = Math.min(40, Math.max(1, Number(req.query.limit || 20)));
    const page = Math.max(1, Number(req.query.page || 1));
    const skip = (page - 1) * limit;

    const filter: Record<string, unknown> = {};

    if (mode === 'following' && req.userId) {
      const follows = await Follow.find({ follower: req.userId }).select('following').lean();
      const authorIds = [req.userId, ...follows.map((f) => String(f.following))];
      filter.author = { $in: authorIds };
    }

    if (q) {
      filter.caption = { $regex: escapeRegex(q.slice(0, 80)), $options: 'i' };
    }

    const posts = await Post.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate('author')
      .lean();

    const total = await Post.countDocuments(filter);
    const hydrated = await hydratePosts(posts as unknown as Array<Record<string, unknown>>, req.userId);

    res.json({
      posts: hydrated,
      page,
      total,
      hasMore: skip + posts.length < total,
    });
  } catch (err) {
    next(err);
  }
}

export async function getUserPosts(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    const username = String(req.params.username || '').trim().toLowerCase();
    const tab = req.query.tab === 'reposts' ? 'reposts' : 'posts';

    const user = await User.findOne({ username }).lean();
    if (!user) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    if (tab === 'reposts') {
      const reposts = await Repost.find({ user: user._id })
        .sort({ createdAt: -1 })
        .limit(40)
        .populate({
          path: 'post',
          populate: { path: 'author' },
        })
        .lean();

      const repostMap = new Map<string, { repostedBy: Record<string, unknown>; repostedAt: Date }>();
      const validPosts: Array<Record<string, unknown>> = [];

      for (const r of reposts) {
        if (r.post && typeof r.post === 'object' && '_id' in r.post) {
          const p = r.post as unknown as Record<string, unknown>;
          repostMap.set(String(p._id), {
            repostedBy: user as unknown as Record<string, unknown>,
            repostedAt: r.createdAt,
          });
          validPosts.push(p);
        }
      }

      const hydrated = await hydratePosts(validPosts, req.userId, repostMap);
      res.json({ posts: hydrated });
      return;
    }

    const posts = await Post.find({ author: user._id })
      .sort({ createdAt: -1 })
      .limit(40)
      .populate('author')
      .lean();

    const hydrated = await hydratePosts(posts as unknown as Array<Record<string, unknown>>, req.userId);
    res.json({ posts: hydrated });
  } catch (err) {
    next(err);
  }
}

export async function getPostBySlugOrId(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    const slugOrId = String(req.params.slugOrId || '').trim();
    const query = mongoose.isValidObjectId(slugOrId)
      ? { $or: [{ shareSlug: slugOrId }, { _id: slugOrId }] }
      : { shareSlug: slugOrId };

    const post = await Post.findOne(query).populate('author').lean();
    if (!post) {
      res.status(404).json({ error: 'Post not found.' });
      return;
    }

    const [hydrated] = await hydratePosts([post as unknown as Record<string, unknown>], req.userId);
    res.json({ post: hydrated });
  } catch (err) {
    next(err);
  }
}

export async function updatePost(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.userId) {
      res.status(401).json({ error: 'Please sign in.' });
      return;
    }

    const postId = String(req.params.postId || '');
    if (!mongoose.isValidObjectId(postId)) {
      res.status(400).json({ error: 'Invalid post ID.' });
      return;
    }

    const post = await Post.findById(postId);
    if (!post) {
      res.status(404).json({ error: 'Post not found.' });
      return;
    }
    if (String(post.author) !== req.userId) {
      res.status(403).json({ error: 'You can only edit your own posts.' });
      return;
    }

    const parsedCaption = captionSchema.safeParse(typeof req.body?.caption === 'string' ? req.body.caption : '');
    if (!parsedCaption.success) {
      res.status(400).json({ error: parsedCaption.error.issues[0]?.message || 'Invalid caption.' });
      return;
    }

    if (!parsedCaption.data && !post.mediaUrl) {
      res.status(400).json({ error: 'Post cannot be empty.' });
      return;
    }

    post.caption = parsedCaption.data;
    post.isEdited = true;
    await post.save();

    const populated = await Post.findById(post._id).populate('author').lean();
    const [hydrated] = await hydratePosts(populated ? [populated as unknown as Record<string, unknown>] : [], req.userId);
    res.json({ post: hydrated });
  } catch (err) {
    next(err);
  }
}

export async function deletePost(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.userId) {
      res.status(401).json({ error: 'Please sign in.' });
      return;
    }

    const postId = String(req.params.postId || '');
    if (!mongoose.isValidObjectId(postId)) {
      res.status(400).json({ error: 'Invalid post ID.' });
      return;
    }

    const post = await Post.findById(postId);
    if (!post) {
      res.status(404).json({ error: 'Post not found.' });
      return;
    }
    if (String(post.author) !== req.userId) {
      res.status(403).json({ error: 'You can only delete your own posts.' });
      return;
    }

    if (post.mediaPublicId) {
      await deleteFromCloudinary(post.mediaPublicId, post.mediaType === 'video' ? 'video' : 'image');
    }

    await Promise.all([
      Comment.deleteMany({ post: post._id }),
      Like.deleteMany({ post: post._id }),
      Repost.deleteMany({ post: post._id }),
      Notification.deleteMany({ post: post._id }),
      post.deleteOne(),
    ]);

    await User.findByIdAndUpdate(req.userId, { $inc: { postsCount: -1 } });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

export async function toggleLike(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.userId || !req.user) {
      res.status(401).json({ error: 'Please sign in.' });
      return;
    }

    const postId = String(req.params.postId || '');
    if (!mongoose.isValidObjectId(postId)) {
      res.status(400).json({ error: 'Invalid post ID.' });
      return;
    }

    const post = await Post.findById(postId);
    if (!post) {
      res.status(404).json({ error: 'Post not found.' });
      return;
    }

    const existing = await Like.findOne({ post: post._id, user: req.userId });
    if (existing) {
      await existing.deleteOne();
      const updated = await Post.findByIdAndUpdate(post._id, { $inc: { likesCount: -1 } }, { new: true })
        .select('likesCount')
        .lean();
      res.json({ isLiked: false, likesCount: Math.max(0, updated?.likesCount || 0) });
      return;
    }

    await Like.create({ post: post._id, user: req.userId });
    const updated = await Post.findByIdAndUpdate(post._id, { $inc: { likesCount: 1 } }, { new: true })
      .select('likesCount')
      .lean();

    if (String(post.author) !== req.userId) {
      const notif = await Notification.create({
        recipient: post.author,
        actor: req.userId,
        type: 'like',
        post: post._id,
        messagePreview: (post.caption || 'your post').slice(0, 80),
      });
      emitNotificationToUser(String(post.author), {
        id: String(notif._id),
        type: notif.type,
        actor: serializeUser(req.user),
        postId: String(post._id),
        messagePreview: notif.messagePreview,
        isRead: false,
        createdAt: notif.createdAt.toISOString(),
      });
    }

    res.json({ isLiked: true, likesCount: Math.max(0, updated?.likesCount || 0) });
  } catch (err) {
    next(err);
  }
}

export async function toggleRepost(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.userId || !req.user) {
      res.status(401).json({ error: 'Please sign in.' });
      return;
    }

    const postId = String(req.params.postId || '');
    if (!mongoose.isValidObjectId(postId)) {
      res.status(400).json({ error: 'Invalid post ID.' });
      return;
    }

    const post = await Post.findById(postId);
    if (!post) {
      res.status(404).json({ error: 'Post not found.' });
      return;
    }

    const existing = await Repost.findOne({ post: post._id, user: req.userId });
    if (existing) {
      await existing.deleteOne();
      const updated = await Post.findByIdAndUpdate(post._id, { $inc: { repostsCount: -1 } }, { new: true })
        .select('repostsCount')
        .lean();
      res.json({ isReposted: false, repostsCount: Math.max(0, updated?.repostsCount || 0) });
      return;
    }

    await Repost.create({ post: post._id, user: req.userId });
    const updated = await Post.findByIdAndUpdate(post._id, { $inc: { repostsCount: 1 } }, { new: true })
      .select('repostsCount')
      .lean();

    if (String(post.author) !== req.userId) {
      const notif = await Notification.create({
        recipient: post.author,
        actor: req.userId,
        type: 'repost',
        post: post._id,
        messagePreview: (post.caption || 'reposted your post').slice(0, 80),
      });
      emitNotificationToUser(String(post.author), {
        id: String(notif._id),
        type: notif.type,
        actor: serializeUser(req.user),
        postId: String(post._id),
        messagePreview: notif.messagePreview,
        isRead: false,
        createdAt: notif.createdAt.toISOString(),
      });
    }

    res.json({ isReposted: true, repostsCount: Math.max(0, updated?.repostsCount || 0) });
  } catch (err) {
    next(err);
  }
}

export async function getComments(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    const postId = String(req.params.postId || '');
    if (!mongoose.isValidObjectId(postId)) {
      res.status(400).json({ error: 'Invalid post ID.' });
      return;
    }

    const comments = await Comment.find({ post: postId }).sort({ createdAt: 1 }).populate('author').lean();
    res.json({
      comments: comments.map((c) => ({
        id: String(c._id),
        postId: String(c.post),
        content: c.content,
        author: c.author ? serializeUser(c.author as unknown as Record<string, unknown>) : null,
        createdAt: new Date(c.createdAt).toISOString(),
      })),
    });
  } catch (err) {
    next(err);
  }
}

export async function addComment(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.userId || !req.user) {
      res.status(401).json({ error: 'Please sign in.' });
      return;
    }

    const postId = String(req.params.postId || '');
    if (!mongoose.isValidObjectId(postId)) {
      res.status(400).json({ error: 'Invalid post ID.' });
      return;
    }

    const parsed = commentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid comment.' });
      return;
    }

    const post = await Post.findById(postId);
    if (!post) {
      res.status(404).json({ error: 'Post not found.' });
      return;
    }

    const comment = await Comment.create({
      post: post._id,
      author: req.userId,
      content: parsed.data.content,
    });

    const updatedPost = await Post.findByIdAndUpdate(post._id, { $inc: { commentsCount: 1 } }, { new: true })
      .select('commentsCount')
      .lean();

    if (String(post.author) !== req.userId) {
      const notif = await Notification.create({
        recipient: post.author,
        actor: req.userId,
        type: 'comment',
        post: post._id,
        comment: comment._id,
        messagePreview: parsed.data.content.slice(0, 100),
      });
      emitNotificationToUser(String(post.author), {
        id: String(notif._id),
        type: notif.type,
        actor: serializeUser(req.user),
        postId: String(post._id),
        messagePreview: notif.messagePreview,
        isRead: false,
        createdAt: notif.createdAt.toISOString(),
      });
    }

    res.status(201).json({
      comment: {
        id: String(comment._id),
        postId: String(post._id),
        content: comment.content,
        author: serializeUser(req.user),
        createdAt: comment.createdAt.toISOString(),
      },
      commentsCount: Math.max(0, updatedPost?.commentsCount || 0),
    });
  } catch (err) {
    next(err);
  }
}

export async function deleteComment(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.userId) {
      res.status(401).json({ error: 'Please sign in.' });
      return;
    }

    const commentId = String(req.params.commentId || '');
    if (!mongoose.isValidObjectId(commentId)) {
      res.status(400).json({ error: 'Invalid comment ID.' });
      return;
    }

    const comment = await Comment.findById(commentId);
    if (!comment) {
      res.status(404).json({ error: 'Comment not found.' });
      return;
    }
    if (String(comment.author) !== req.userId) {
      res.status(403).json({ error: 'You can only delete your own comments.' });
      return;
    }

    const postId = comment.post;
    await comment.deleteOne();
    const updatedPost = await Post.findByIdAndUpdate(postId, { $inc: { commentsCount: -1 } }, { new: true })
      .select('commentsCount')
      .lean();

    res.json({ ok: true, commentsCount: Math.max(0, updatedPost?.commentsCount || 0) });
  } catch (err) {
    next(err);
  }
}

export async function sharePostToUser(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.userId || !req.user) {
      res.status(401).json({ error: 'Please sign in.' });
      return;
    }

    const postId = String(req.params.postId || '');
    const recipientId = typeof req.body?.recipientId === 'string' ? req.body.recipientId : '';
    const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 500) : '';

    if (!mongoose.isValidObjectId(postId) || !mongoose.isValidObjectId(recipientId)) {
      res.status(400).json({ error: 'Invalid post or recipient.' });
      return;
    }
    if (recipientId === req.userId) {
      res.status(400).json({ error: 'Choose another member to share this post with.' });
      return;
    }

    const [post, recipient] = await Promise.all([
      Post.findById(postId).populate('author').lean(),
      User.findById(recipientId).select('_id').lean(),
    ]);

    if (!post || !recipient) {
      res.status(404).json({ error: 'Post or user not found.' });
      return;
    }

    const participantKey = buildParticipantKey(req.userId, recipientId);
    let conv = await Conversation.findOne({ participantKey });
    if (!conv) {
      conv = await Conversation.create({
        participants: [req.userId, recipientId],
        participantKey,
        unreadCounts: new Map([[req.userId, 0], [recipientId, 0]]),
      });
    }

    const message = await Message.create({
      conversation: conv._id,
      sender: req.userId,
      text: note || 'Shared a post with you',
      mediaType: 'none',
      sharedPost: post._id,
      readBy: [req.userId],
    });

    conv.lastMessage = message._id;
    conv.lastMessageAt = message.createdAt;
    conv.unreadCounts.set(recipientId, (conv.unreadCounts.get(recipientId) || 0) + 1);
    await conv.save();

    const serializedMessage = {
      id: String(message._id),
      conversationId: String(conv._id),
      sender: serializeUser(req.user),
      text: message.text,
      mediaUrl: '',
      mediaType: 'none',
      sharedPost: {
        id: String(post._id),
        shareSlug: post.shareSlug,
        caption: post.caption,
        mediaUrl: post.mediaUrl,
        mediaType: post.mediaType,
        author: post.author ? serializeUser(post.author as unknown as Record<string, unknown>) : null,
      },
      readBy: [req.userId],
      createdAt: message.createdAt.toISOString(),
    };

    emitToUser(recipientId, 'conversation:updated', {
      conversationId: String(conv._id),
      lastMessage: serializedMessage,
      lastMessageAt: conv.lastMessageAt.toISOString(),
      unreadIncrement: 1,
    });

    const notif = await Notification.create({
      recipient: recipientId,
      actor: req.userId,
      type: 'share',
      post: post._id,
      conversation: conv._id,
      messagePreview: note || (post.caption || 'Shared a post with you').slice(0, 80),
    });

    emitNotificationToUser(recipientId, {
      id: String(notif._id),
      type: notif.type,
      actor: serializeUser(req.user),
      postId: String(post._id),
      conversationId: String(conv._id),
      messagePreview: notif.messagePreview,
      isRead: false,
      createdAt: notif.createdAt.toISOString(),
    });

    res.status(201).json({ ok: true, conversationId: String(conv._id) });
  } catch (err) {
    next(err);
  }
}
