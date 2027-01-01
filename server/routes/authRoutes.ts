import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { changePassword, deleteAccount, getMe, login, logout, signup } from '../controllers/authController.ts';
import { requireAuth, requireDb } from '../middleware/auth.ts';
import { requireCaptcha } from '../middleware/requireCaptcha.ts';

const router = Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts. Please try again in a few minutes.' },
});

router.post('/signup', authLimiter, requireCaptcha('signup'), requireDb, signup);
router.post('/login', authLimiter, requireCaptcha('login'), requireDb, login);
router.post('/logout', logout);
router.get('/me', requireDb, requireAuth, getMe);
router.put('/password', authLimiter, requireAuth, requireCaptcha('password_change'), requireDb, changePassword);
router.delete('/me', authLimiter, requireDb, requireAuth, deleteAccount);

export default router;
