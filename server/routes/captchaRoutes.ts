import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import {
  CAPTCHA_ACTIONS,
  getCaptchaPublicStatus,
  verifyRecaptchaEnterprise,
} from '../services/recaptchaService.ts';

const router = Router();

const captchaVerifyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    verified: false,
    code: 'CAPTCHA_PROVIDER_ERROR',
    error: 'Too many verification attempts. Please wait a few minutes and try again.',
  },
});

const verifyBodySchema = z.object({
  token: z.string().trim().min(1, 'Security verification token is missing.'),
  action: z.enum(CAPTCHA_ACTIONS),
  tokenType: z.enum(['invisible', 'challenge']).optional(),
});

router.get('/status', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(getCaptchaPublicStatus());
});

router.post('/verify', captchaVerifyLimiter, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const parsed = verifyBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      verified: false,
      code: 'CAPTCHA_TOKEN_MISSING',
      error: parsed.error.issues[0]?.message || 'Invalid verification request.',
    });
    return;
  }

  const hostHeader = (req.headers['x-forwarded-host'] as string) || req.headers.host;
  const userIpAddress = req.ip || req.socket.remoteAddress || undefined;
  const userAgent = req.headers['user-agent'] || undefined;

  const result = await verifyRecaptchaEnterprise({
    token: parsed.data.token,
    action: parsed.data.action,
    tokenType: parsed.data.tokenType,
    requestHost: hostHeader,
    userIpAddress,
    userAgent,
  });

  if (!result.verified) {
    res.status(result.httpStatus).json({
      verified: false,
      code: result.code,
      error: result.error,
      requiresChallenge: Boolean(result.requiresChallenge),
      ...(result.challengeSiteKey ? { challengeSiteKey: result.challengeSiteKey } : {}),
    });
    return;
  }

  res.status(200).json({
    verified: true,
    action: result.action,
    tokenType: result.tokenType,
  });
});

export default router;
