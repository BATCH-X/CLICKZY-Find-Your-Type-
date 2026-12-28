import { Router } from 'express';
import {
  getNotifications,
  getUnreadCount,
  markAllNotificationsRead,
  markNotificationRead,
} from '../controllers/notificationController.ts';
import { requireAuth, requireDb } from '../middleware/auth.ts';

const router = Router();

router.get('/', requireDb, requireAuth, getNotifications);
router.get('/unread-count', requireDb, requireAuth, getUnreadCount);
router.post('/read-all', requireDb, requireAuth, markAllNotificationsRead);
router.post('/:id/read', requireDb, requireAuth, markNotificationRead);

export default router;
