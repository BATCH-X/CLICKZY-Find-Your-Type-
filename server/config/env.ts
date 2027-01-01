import crypto from 'crypto';
import dotenv from 'dotenv';

dotenv.config();

/**
 * Safely trims surrounding whitespace/newlines and strips accidentally pasted
 * matching outer quotes ("..." or '...') from environment variables.
 * Never invents or alters the underlying credential value.
 */
export function cleanEnvValue(raw: string | undefined): string {
  let val = (raw || '').trim();
  if (
    val.length >= 2 &&
    ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'")))
  ) {
    val = val.slice(1, -1).trim();
  }
  return val;
}

const fallbackJwtSecret = crypto.randomBytes(32).toString('hex');

export const env = {
  port: Number(cleanEnvValue(process.env.PORT) || 3000),
  nodeEnv: cleanEnvValue(process.env.NODE_ENV) || 'development',
  isProduction: cleanEnvValue(process.env.NODE_ENV) === 'production',
  mongodbUri: cleanEnvValue(process.env.MONGODB_URI),
  jwtSecret: cleanEnvValue(process.env.JWT_SECRET) || fallbackJwtSecret,
  usingEphemeralJwtSecret: !cleanEnvValue(process.env.JWT_SECRET),
  clientUrl: cleanEnvValue(process.env.CLIENT_URL),
  appUrl: cleanEnvValue(process.env.APP_URL),
  geminiApiKey: cleanEnvValue(process.env.GEMINI_API_KEY),
  giphyApiKey: cleanEnvValue(process.env.GIPHY_API_KEY),
  tenorApiKey: cleanEnvValue(process.env.TENOR_API_KEY),
  turn: {
    urlsRaw: cleanEnvValue(process.env.TURN_URLS),
    sharedSecret: cleanEnvValue(process.env.TURN_SHARED_SECRET),
    username: cleanEnvValue(process.env.TURN_USERNAME),
    credential: cleanEnvValue(process.env.TURN_CREDENTIAL),
    ttlSeconds: (() => {
      const n = Number(cleanEnvValue(process.env.TURN_TTL_SECONDS) || 3600);
      return Number.isFinite(n) ? Math.min(86400, Math.max(300, Math.floor(n))) : 3600;
    })(),
  },
  cloudinary: {
    cloudName: cleanEnvValue(process.env.CLOUDINARY_CLOUD_NAME),
    apiKey: cleanEnvValue(process.env.CLOUDINARY_API_KEY),
    apiSecret: cleanEnvValue(process.env.CLOUDINARY_API_SECRET),
    uploadPreset: cleanEnvValue(process.env.CLOUDINARY_UPLOAD_PRESET),
  },
  recaptcha: {
    projectId: cleanEnvValue(process.env.RECAPTCHA_ENTERPRISE_PROJECT_ID) || 'seraphic-case-14flp',
    apiKey: cleanEnvValue(process.env.RECAPTCHA_ENTERPRISE_API_KEY),
    siteKey: (() => {
      const v = cleanEnvValue(
        process.env.RECAPTCHA_ENTERPRISE_SITE_KEY || process.env.VITE_RECAPTCHA_ENTERPRISE_SITE_KEY
      );
      return /^[A-Za-z0-9_-]{20,}$/.test(v) ? v : '';
    })(),
    challengeSiteKey: (() => {
      const v = cleanEnvValue(
        process.env.RECAPTCHA_ENTERPRISE_CHALLENGE_SITE_KEY ||
          process.env.VITE_RECAPTCHA_ENTERPRISE_CHALLENGE_SITE_KEY
      );
      return /^[A-Za-z0-9_-]{20,}$/.test(v) ? v : '';
    })(),
    scoreThreshold: (() => {
      const n = Number(cleanEnvValue(process.env.RECAPTCHA_SCORE_THRESHOLD) || '0.5');
      if (!Number.isFinite(n)) return 0.5;
      return Math.min(0.95, Math.max(0.1, n));
    })(),
  },
};

export const isCloudinaryConfigured = Boolean(
  env.cloudinary.cloudName && env.cloudinary.apiKey && env.cloudinary.apiSecret
);

export const isGeminiConfigured = Boolean(
  env.geminiApiKey &&
    env.geminiApiKey !== 'MY_GEMINI_API_KEY' &&
    env.geminiApiKey !== 'your_gemini_api_key'
);

export const isGiphyConfigured = Boolean(env.giphyApiKey);
export const isTenorConfigured = Boolean(env.tenorApiKey);
export const isRecaptchaSiteConfigured = Boolean(env.recaptcha.siteKey);
export const isRecaptchaServerConfigured = Boolean(
  env.recaptcha.apiKey && env.recaptcha.projectId && env.recaptcha.siteKey
);
export const isRecaptchaChallengeConfigured = Boolean(env.recaptcha.challengeSiteKey);

export function getTurnConfigSummary(): {
  urls: string[];
  invalidUrls: string[];
  status: 'ok_temporary' | 'ok_static' | 'invalid_urls' | 'missing_credentials' | 'stun_only';
  mode: 'temporary' | 'static' | 'stun-only';
} {
  if (!env.turn.urlsRaw) {
    return { urls: [], invalidUrls: [], status: 'stun_only', mode: 'stun-only' };
  }
  const all = env.turn.urlsRaw
    .split(',')
    .map((u) => cleanEnvValue(u))
    .filter(Boolean);
  const urls = all.filter((u) => /^turns?:(\[[a-fA-F0-9:]+\]|[a-zA-Z0-9.-]+)(:\d+)?(\?.*)?$/i.test(u));
  const invalidUrls = all.filter((u) => !urls.includes(u));

  if (urls.length === 0) {
    return { urls: [], invalidUrls, status: 'invalid_urls', mode: 'stun-only' };
  }
  if (env.turn.sharedSecret) {
    return { urls, invalidUrls, status: 'ok_temporary', mode: 'temporary' };
  }
  if (env.turn.username && env.turn.credential) {
    return { urls, invalidUrls, status: 'ok_static', mode: 'static' };
  }
  return { urls, invalidUrls, status: 'missing_credentials', mode: 'stun-only' };
}

export const getAllowedOrigins = (): string[] => {
  const raw = [env.clientUrl, env.appUrl]
    .filter(Boolean)
    .flatMap((v) => v.split(','))
    .map((v) => v.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  return Array.from(new Set(raw));
};

export const isOriginAllowed = (origin: string | undefined, hostHeader?: string): boolean => {
  if (!origin) return true;
  const normalizedOrigin = origin.replace(/\/+$/, '');
  const allowed = getAllowedOrigins();
  if (allowed.includes(normalizedOrigin)) return true;

  try {
    const originUrl = new URL(normalizedOrigin);
    const primaryHost = hostHeader ? hostHeader.split(',')[0].trim() : '';
    if (primaryHost && originUrl.host === primaryHost) {
      return true;
    }
    if (!env.isProduction && (originUrl.hostname === 'localhost' || originUrl.hostname === '127.0.0.1')) {
      return true;
    }
  } catch {
    return false;
  }

  return false;
};
