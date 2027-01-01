import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { interpretDiscoveryFilters } from '../controllers/discoveryController.ts';
import { requireFirebaseAuth } from '../middleware/firebaseAuth.ts';

const router = Router();

const interpretLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 25,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many AI filter requests. Please wait a few minutes and try again.' },
});

router.post('/interpret', interpretLimiter, requireFirebaseAuth, interpretDiscoveryFilters);

export default router;
