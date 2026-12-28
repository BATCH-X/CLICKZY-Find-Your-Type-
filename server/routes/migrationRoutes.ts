import { Router } from 'express';

const router = Router();

/**
 * Non-secret migration contract documenting the 1:1 mapping from active
 * Cloud Firestore collections to the prepared Mongoose / MongoDB Atlas models.
 */
router.get('/schema', (_req, res) => {
  res.json({
    currentProvider: (process.env.DATA_PROVIDER || 'firebase').toLowerCase(),
    targetProvider: 'mongodb-atlas',
    mappings: [
      { firestore: 'users/{uid} + userPrivate/{uid}', mongodb: 'users', notes: 'Merge public profile and private PII (email, dateOfBirth) with unique username & email indexes.' },
      { firestore: 'usernames/{username}', mongodb: 'users.username (unique index)', notes: 'Handled natively by Mongoose unique index.' },
      { firestore: 'userSettings/{uid}', mongodb: 'userSettings', notes: 'One-to-one document keyed by user ObjectId.' },
      { firestore: 'posts/{postId}', mongodb: 'posts', notes: 'Preserve shareSlug, caption, mediaUrl, mediaType, counters, and timestamps.' },
      { firestore: 'posts/{postId}/comments/{commentId}', mongodb: 'comments', notes: 'Flatten subcollection with post + author ObjectId refs.' },
      { firestore: 'posts/{postId}/likes/{uid}', mongodb: 'likes', notes: 'Unique compound index on { post, user }.' },
      { firestore: 'posts/{postId}/reposts/{uid} & reposts/{id}', mongodb: 'reposts', notes: 'Unique compound index on { post, user }.' },
      { firestore: 'followers/{followerId}_{followingId}', mongodb: 'follows', notes: 'Unique compound index on { follower, following }.' },
      { firestore: 'conversations/{convId} + members/{uid}', mongodb: 'conversations', notes: 'Store participants[] + participantKey + unreadCounts Map.' },
      { firestore: 'conversations/{convId}/messages/{msgId}', mongodb: 'messages', notes: 'Flatten subcollection with conversation + sender refs.' },
      { firestore: 'notifications/{notifId}', mongodb: 'notifications', notes: 'Store recipient + actor refs, type enum, preview, and isRead flag.' },
    ],
  });
});

export default router;
