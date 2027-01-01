import rateLimit from 'express-rate-limit';
import { Router, type Response } from 'express';
import { pingCloudinaryApi, resolveUsableUploadPreset } from '../config/cloudinary.ts';
import {
  env,
  getTurnConfigSummary,
  isCloudinaryConfigured,
  isGeminiConfigured,
  isGiphyConfigured,
  isTenorConfigured,
} from '../config/env.ts';
import { requireFirebaseAuth, type FirebaseAuthRequest } from '../middleware/firebaseAuth.ts';

const router = Router();

const verifyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 12,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many API verification checks. Please wait a few minutes and try again.' },
});

export interface ServiceVerifyResult {
  configured: boolean;
  status: 'ok' | 'unconfigured' | 'invalid_credentials' | 'rate_limited' | 'misconfigured' | 'network_error' | 'error';
  httpCode: number | null;
  message: string;
}

async function verifyGiphyLive(): Promise<ServiceVerifyResult> {
  if (!isGiphyConfigured) {
    return { configured: false, status: 'unconfigured', httpCode: null, message: 'GIPHY_API_KEY is not set.' };
  }
  try {
    const res = await fetch(
      `https://api.giphy.com/v1/gifs/trending?api_key=${encodeURIComponent(env.giphyApiKey)}&limit=1&rating=pg-13`,
      { signal: AbortSignal.timeout(6000) }
    );
    if (res.ok) {
      return { configured: true, status: 'ok', httpCode: res.status, message: 'GIPHY API key verified.' };
    }
    if (res.status === 401 || res.status === 403) {
      return {
        configured: true,
        status: 'invalid_credentials',
        httpCode: res.status,
        message: 'GIPHY rejected the API key. Re-copy GIPHY_API_KEY in AI Studio Secrets.',
      };
    }
    if (res.status === 429) {
      return { configured: true, status: 'rate_limited', httpCode: res.status, message: 'GIPHY rate limit reached.' };
    }
    return { configured: true, status: 'error', httpCode: res.status, message: `GIPHY returned HTTP ${res.status}.` };
  } catch {
    return { configured: true, status: 'network_error', httpCode: 0, message: 'Network timeout contacting GIPHY.' };
  }
}

async function verifyTenorLive(): Promise<ServiceVerifyResult> {
  if (!isTenorConfigured) {
    return { configured: false, status: 'unconfigured', httpCode: null, message: 'TENOR_API_KEY is not set.' };
  }
  try {
    const res = await fetch(
      `https://tenor.googleapis.com/v2/featured?key=${encodeURIComponent(env.tenorApiKey)}&limit=1&media_filter=tinygif`,
      { signal: AbortSignal.timeout(6000) }
    );
    if (res.ok) {
      return { configured: true, status: 'ok', httpCode: res.status, message: 'Tenor API key verified.' };
    }
    if (res.status === 400 || res.status === 401 || res.status === 403) {
      return {
        configured: true,
        status: 'invalid_credentials',
        httpCode: res.status,
        message: 'Tenor rejected the API key. Verify TENOR_API_KEY and that Tenor API v2 is enabled.',
      };
    }
    if (res.status === 429) {
      return { configured: true, status: 'rate_limited', httpCode: res.status, message: 'Tenor rate limit reached.' };
    }
    return { configured: true, status: 'error', httpCode: res.status, message: `Tenor returned HTTP ${res.status}.` };
  } catch {
    return { configured: true, status: 'network_error', httpCode: 0, message: 'Network timeout contacting Tenor.' };
  }
}

async function verifyGeminiLive(): Promise<ServiceVerifyResult> {
  if (!isGeminiConfigured) {
    return { configured: false, status: 'unconfigured', httpCode: null, message: 'GEMINI_API_KEY is not set.' };
  }
  try {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', {
      method: 'GET',
      headers: { 'x-goog-api-key': env.geminiApiKey },
      signal: AbortSignal.timeout(6000),
    });
    if (res.ok) {
      return { configured: true, status: 'ok', httpCode: res.status, message: 'Gemini API key verified.' };
    }
    if (res.status === 400 || res.status === 401 || res.status === 403) {
      return {
        configured: true,
        status: 'invalid_credentials',
        httpCode: res.status,
        message: 'Gemini rejected the API key. Check GEMINI_API_KEY in AI Studio Secrets.',
      };
    }
    if (res.status === 429) {
      return { configured: true, status: 'rate_limited', httpCode: res.status, message: 'Gemini rate limit reached.' };
    }
    return { configured: true, status: 'error', httpCode: res.status, message: `Gemini returned HTTP ${res.status}.` };
  } catch {
    return { configured: true, status: 'network_error', httpCode: 0, message: 'Network timeout contacting Gemini.' };
  }
}

function verifyTurnConfig(): ServiceVerifyResult {
  const summary = getTurnConfigSummary();
  if (summary.status === 'stun_only') {
    return {
      configured: false,
      status: 'unconfigured',
      httpCode: null,
      message: 'TURN relay is not configured (using free Google STUN servers).',
    };
  }
  if (summary.status === 'invalid_urls') {
    return {
      configured: true,
      status: 'misconfigured',
      httpCode: null,
      message: 'TURN_URLS contains no valid turn: or turns: server addresses.',
    };
  }
  if (summary.status === 'missing_credentials') {
    return {
      configured: true,
      status: 'misconfigured',
      httpCode: null,
      message: 'TURN_URLS is set, but TURN_SHARED_SECRET (or TURN_USERNAME + TURN_CREDENTIAL) is missing.',
    };
  }
  const warning =
    summary.invalidUrls.length > 0 ? ` (${summary.invalidUrls.length} invalid URL entry ignored.)` : '';
  return {
    configured: true,
    status: 'ok',
    httpCode: null,
    message:
      summary.status === 'ok_temporary'
        ? `TURN configured with temporary HMAC credentials (${summary.urls.length} valid URL(s)).${warning}`
        : `TURN configured with static credentials (${summary.urls.length} valid URL(s)).${warning}`,
  };
}

/**
 * GET /api/services/verify
 * Strictly authenticated & rate-limited live verification for all configured server-side APIs.
 * Never exposes keys, secrets, cloud names, or credential-bearing URLs.
 */
router.get('/verify', verifyLimiter, requireFirebaseAuth, async (_req: FirebaseAuthRequest, res: Response) => {
  const [cloudinaryPing, presetInfo, giphy, tenor, gemini] = await Promise.all([
    pingCloudinaryApi(true),
    isCloudinaryConfigured ? resolveUsableUploadPreset(true) : Promise.resolve({ preset: null, status: 'unset' as const }),
    verifyGiphyLive(),
    verifyTenorLive(),
    verifyGeminiLive(),
  ]);

  const turn = verifyTurnConfig();

  const cloudinaryResult: ServiceVerifyResult = !isCloudinaryConfigured
    ? {
        configured: false,
        status: 'unconfigured',
        httpCode: null,
        message: 'CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, or CLOUDINARY_API_SECRET is missing.',
      }
    : cloudinaryPing.status === 'ok'
      ? {
          configured: true,
          status: 'ok',
          httpCode: 200,
          message:
            presetInfo.status === 'valid'
              ? 'Cloudinary credentials and signed upload preset verified.'
              : presetInfo.status === 'missing'
                ? 'Cloudinary credentials verified (configured upload preset not found; signed uploads will omit it automatically).'
                : presetInfo.status === 'unsigned'
                  ? 'Cloudinary credentials verified (configured upload preset is unsigned; signed uploads will omit it automatically).'
                  : 'Cloudinary credentials verified for direct signed uploads.',
        }
      : {
          configured: true,
          status:
            cloudinaryPing.status === 'invalid_credentials'
              ? 'invalid_credentials'
              : cloudinaryPing.status === 'network_error'
                ? 'network_error'
                : 'error',
          httpCode: cloudinaryPing.httpCode ?? null,
          message:
            cloudinaryPing.status === 'invalid_credentials'
              ? `Cloudinary rejected the server credentials (${cloudinaryPing.reason || 'api_secret mismatch'}). Verify CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET match the same account.`
              : cloudinaryPing.reason || 'Cloudinary verification failed.',
        };

  res.setHeader('Cache-Control', 'no-store');
  res.json({
    checkedAt: new Date().toISOString(),
    services: {
      cloudinary: cloudinaryResult,
      giphy,
      tenor,
      turn,
      gemini,
    },
  });
});

export default router;
