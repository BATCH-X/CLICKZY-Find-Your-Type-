import type { NextFunction, Request, Response } from 'express';
import { verifyRecaptchaEnterprise, type CaptchaAction } from '../services/recaptchaService.ts';

/**
 * Blocks direct API authentication requests that lack a valid server-verified
 * Google reCAPTCHA Enterprise token matching the expected action.
 */
export function requireCaptcha(action: CaptchaAction) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const headerToken = req.headers['x-captcha-token'];
    const bodyToken =
      req.body && typeof req.body === 'object' ? (req.body as { captchaToken?: unknown }).captchaToken : undefined;
    const token =
      typeof bodyToken === 'string' && bodyToken.trim()
        ? bodyToken
        : typeof headerToken === 'string'
          ? headerToken
          : '';

    const rawType =
      req.body && typeof req.body === 'object'
        ? (req.body as { captchaTokenType?: unknown }).captchaTokenType
        : undefined;
    const tokenType: 'invisible' | 'challenge' = rawType === 'challenge' ? 'challenge' : 'invisible';

    const hostHeader = (req.headers['x-forwarded-host'] as string) || req.headers.host;
    const result = await verifyRecaptchaEnterprise({
      token,
      action,
      tokenType,
      requestHost: hostHeader,
      userIpAddress: req.ip || req.socket.remoteAddress || undefined,
      userAgent: req.headers['user-agent'] || undefined,
    });

    if (!result.verified) {
      res.status(result.httpStatus).json({
        error: result.error || 'Security verification failed. Please try again.',
        code: result.code,
        requiresChallenge: Boolean(result.requiresChallenge),
        ...(result.challengeSiteKey ? { challengeSiteKey: result.challengeSiteKey } : {}),
      });
      return;
    }

    next();
  };
}
