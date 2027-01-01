import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import {
  generateConversationChemistry,
  translateChatMessage,
} from '../controllers/chatAssistController.ts';
import { requireFirebaseAuth } from '../middleware/firebaseAuth.ts';

const router = Router();

const translateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 80,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many translation requests. Please wait a moment and try again.' },
});

const chemistryLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many conversation suggestion requests. Please wait a moment and try again.' },
});

router.post('/translate', translateLimiter, requireFirebaseAuth, translateChatMessage);
router.post('/chemistry', chemistryLimiter, requireFirebaseAuth, generateConversationChemistry);

export default router;
