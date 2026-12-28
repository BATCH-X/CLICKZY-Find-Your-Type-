import { Router } from 'express';
import {
  getConversations,
  getMessages,
  getOrCreateConversation,
  markConversationRead,
  sendMessage,
} from '../controllers/messageController.ts';
import { requireAuth, requireDb } from '../middleware/auth.ts';
import { uploadPostMedia } from '../middleware/upload.ts';

const router = Router();

router.get('/conversations', requireDb, requireAuth, getConversations);
router.post('/conversations', requireDb, requireAuth, getOrCreateConversation);
router.get('/conversations/:conversationId/messages', requireDb, requireAuth, getMessages);
router.post(
  '/conversations/:conversationId/messages',
  requireDb,
  requireAuth,
  uploadPostMedia.single('media'),
  sendMessage
);
router.post('/conversations/:conversationId/read', requireDb, requireAuth, markConversationRead);

export default router;
