import { Router } from 'express';
import {
  addComment,
  createPost,
  deleteComment,
  deletePost,
  getComments,
  getFeed,
  getPostBySlugOrId,
  getUserPosts,
  sharePostToUser,
  toggleLike,
  toggleRepost,
  updatePost,
} from '../controllers/postController.ts';
import { optionalAuth, requireAuth, requireDb } from '../middleware/auth.ts';
import { uploadPostMedia } from '../middleware/upload.ts';

const router = Router();

router.get('/', requireDb, optionalAuth, getFeed);
router.post('/', requireDb, requireAuth, uploadPostMedia.single('media'), createPost);
router.get('/user/:username', requireDb, optionalAuth, getUserPosts);
router.delete('/comments/:commentId', requireDb, requireAuth, deleteComment);
router.get('/:slugOrId', requireDb, optionalAuth, getPostBySlugOrId);
router.put('/:postId', requireDb, requireAuth, updatePost);
router.delete('/:postId', requireDb, requireAuth, deletePost);
router.post('/:postId/like', requireDb, requireAuth, toggleLike);
router.post('/:postId/repost', requireDb, requireAuth, toggleRepost);
router.get('/:postId/comments', requireDb, optionalAuth, getComments);
router.post('/:postId/comments', requireDb, requireAuth, addComment);
router.post('/:postId/share', requireDb, requireAuth, sharePostToUser);

export default router;
