import crypto from 'crypto';
import { env, getAllowedOrigins, isRecaptchaChallengeConfigured, isRecaptchaServerConfigured, isRecaptchaSiteConfigured } from '../config/env.ts';

export const CAPTCHA_ACTIONS = [
  'login',
  'signup',
  'google_signin',
  'password_reset',
  'password_change',
  'email_verification',
] as const;

export type CaptchaAction = (typeof CAPTCHA_ACTIONS)[number];

export type CaptchaErrorCode =
  | 'CAPTCHA_NOT_CONFIGURED'
  | 'CAPTCHA_TOKEN_MISSING'
  | 'CAPTCHA_TOKEN_INVALID'
  | 'CAPTCHA_TOKEN_EXPIRED'
  | 'CAPTCHA_TOKEN_REUSED'
  | 'CAPTCHA_ACTION_MISMATCH'
  | 'CAPTCHA_HOSTNAME_MISMATCH'
  | 'CAPTCHA_CHALLENGE_REQUIRED'
  | 'CAPTCHA_RISK_TOO_HIGH'
  | 'CAPTCHA_PROVIDER_ERROR';

export interface CaptchaVerificationResult {
  verified: boolean;
  httpStatus: number;
  code?: CaptchaErrorCode;
  error?: string;
  score?: number;
  action?: CaptchaAction;
  reasons?: string[];
  requiresChallenge?: boolean;
  challengeSiteKey?: string;
  tokenType?: 'invisible' | 'challenge';
}

export interface CaptchaPublicStatus {
  configured: boolean;
  siteKey: string;
  challengeConfigured: boolean;
  challengeSiteKey: string;
  serverVerificationConfigured: boolean;
  projectId: string;
  scoreThreshold: number;
  mode: 'active' | 'partial' | 'unconfigured';
  missing: string[];
}

export interface VerifyCaptchaOptions {
  token: unknown;
  action: unknown;
  tokenType?: 'invisible' | 'challenge';
  requestHost?: string;
  userIpAddress?: string;
  userAgent?: string;
  fetchImpl?: typeof fetch;
  /** Optional overrides strictly for internal tests; never populated from HTTP requests. */
  configOverride?: Partial<{
    projectId: string;
    apiKey: string;
    siteKey: string;
    challengeSiteKey: string;
    scoreThreshold: number;
  }>;
}

const REPLAY_TTL_MS = 10 * 60 * 1000;
const MAX_REPLAY_ENTRIES = 5_000;
const usedTokenHashes = new Map<string, number>();

function pruneReplayCache(now: number): void {
  for (const [hash, expiresAt] of usedTokenHashes) {
    if (expiresAt <= now) {
      usedTokenHashes.delete(hash);
    }
  }
  if (usedTokenHashes.size > MAX_REPLAY_ENTRIES) {
    const excess = usedTokenHashes.size - MAX_REPLAY_ENTRIES;
    let removed = 0;
    for (const key of usedTokenHashes.keys()) {
      usedTokenHashes.delete(key);
      removed += 1;
      if (removed >= excess) break;
    }
  }
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function markTokenUsed(tokenHash: string): boolean {
  const now = Date.now();
  pruneReplayCache(now);
  const existingExpiry = usedTokenHashes.get(tokenHash);
  if (existingExpiry && existingExpiry > now) {
    return false;
  }
  usedTokenHashes.set(tokenHash, now + REPLAY_TTL_MS);
  return true;
}

export function isValidCaptchaAction(value: unknown): value is CaptchaAction {
  return typeof value === 'string' && (CAPTCHA_ACTIONS as readonly string[]).includes(value);
}

export function getCaptchaPublicStatus(): CaptchaPublicStatus {
  const missing: string[] = [];
  if (!isRecaptchaSiteConfigured) {
    missing.push('VITE_RECAPTCHA_ENTERPRISE_SITE_KEY');
  }
  if (!env.recaptcha.apiKey) {
    missing.push('RECAPTCHA_ENTERPRISE_API_KEY');
  }

  let mode: CaptchaPublicStatus['mode'] = 'unconfigured';
  if (isRecaptchaServerConfigured) {
    mode = 'active';
  } else if (isRecaptchaSiteConfigured || Boolean(env.recaptcha.apiKey)) {
    mode = 'partial';
  }

  return {
    configured: isRecaptchaSiteConfigured,
    siteKey: env.recaptcha.siteKey,
    challengeConfigured: isRecaptchaChallengeConfigured,
    challengeSiteKey: env.recaptcha.challengeSiteKey,
    serverVerificationConfigured: isRecaptchaServerConfigured,
    projectId: env.recaptcha.projectId,
    scoreThreshold: env.recaptcha.scoreThreshold,
    mode,
    missing,
  };
}

function extractHostname(rawHost: string | undefined): string {
  if (!rawHost) return '';
  const primary = rawHost.split(',')[0].trim();
  if (!primary) return '';
  try {
    return new URL(`https://${primary}`).hostname.toLowerCase();
  } catch {
    return primary.split(':')[0].toLowerCase();
  }
}

function isAllowedAssessmentHostname(assessedHost: string, requestHost?: string): boolean {
  const normalized = assessedHost.trim().toLowerCase();
  if (!normalized) return true;

  const allowed = new Set<string>();
  const reqHostname = extractHostname(requestHost);
  if (reqHostname) allowed.add(reqHostname);

  for (const origin of getAllowedOrigins()) {
    try {
      allowed.add(new URL(origin).hostname.toLowerCase());
    } catch {
      // ignore invalid origin
    }
  }

  if (!env.isProduction) {
    allowed.add('localhost');
    allowed.add('127.0.0.1');
  }

  // If no allowlist context exists at all, defer to Google's domain verification on the site key.
  if (allowed.size === 0) return true;
  return allowed.has(normalized);
}

function mapInvalidReason(reason: string | undefined): { code: CaptchaErrorCode; error: string } {
  switch (reason) {
    case 'EXPIRED':
      return {
        code: 'CAPTCHA_TOKEN_EXPIRED',
        error: 'Security verification expired. Please try again.',
      };
    case 'DUPE':
      return {
        code: 'CAPTCHA_TOKEN_REUSED',
        error: 'This security verification token has already been used. Please try again.',
      };
    case 'MISSING':
      return {
        code: 'CAPTCHA_TOKEN_MISSING',
        error: 'Security verification token is missing. Please complete verification and try again.',
      };
    case 'BROWSER_ERROR':
    case 'SITE_MISMATCH':
    case 'MALFORMED':
    case 'UNEXPECTED_ACTION':
    default:
      return {
        code: 'CAPTCHA_TOKEN_INVALID',
        error: 'Security verification failed. Refresh the page and try again.',
      };
  }
}

interface GoogleAssessmentResponse {
  tokenProperties?: {
    valid?: boolean;
    invalidReason?: string;
    hostname?: string;
    action?: string;
    createTime?: string;
  };
  riskAnalysis?: {
    score?: number;
    reasons?: string[];
  };
  error?: {
    code?: number;
    message?: string;
    status?: string;
  };
}

/**
 * Verifies a Google reCAPTCHA Enterprise token server-side via the official
 * Google Cloud reCAPTCHA Enterprise assessments REST API.
 * Strictly fail-closed: never approves missing, invalid, expired, reused,
 * wrong-action, wrong-host, or low-score tokens, and never fakes verification
 * when server credentials are missing.
 */
export async function verifyRecaptchaEnterprise(
  options: VerifyCaptchaOptions
): Promise<CaptchaVerificationResult> {
  const projectId = options.configOverride?.projectId ?? env.recaptcha.projectId;
  const apiKey = options.configOverride?.apiKey ?? env.recaptcha.apiKey;
  const primarySiteKey = options.configOverride?.siteKey ?? env.recaptcha.siteKey;
  const challengeSiteKey = options.configOverride?.challengeSiteKey ?? env.recaptcha.challengeSiteKey;
  const scoreThreshold = options.configOverride?.scoreThreshold ?? env.recaptcha.scoreThreshold;

  const isChallengeAttempt = options.tokenType === 'challenge';
  const expectedSiteKey = isChallengeAttempt && challengeSiteKey ? challengeSiteKey : primarySiteKey;

  if (!projectId || !apiKey || !expectedSiteKey) {
    return {
      verified: false,
      httpStatus: 503,
      code: 'CAPTCHA_NOT_CONFIGURED',
      error:
        'reCAPTCHA Enterprise server verification is not fully configured yet. Set VITE_RECAPTCHA_ENTERPRISE_SITE_KEY and RECAPTCHA_ENTERPRISE_API_KEY.',
    };
  }

  if (!isValidCaptchaAction(options.action)) {
    return {
      verified: false,
      httpStatus: 400,
      code: 'CAPTCHA_ACTION_MISMATCH',
      error: 'Unsupported authentication verification action.',
    };
  }

  const rawToken = typeof options.token === 'string' ? options.token.trim() : '';
  if (!rawToken || rawToken.length < 20 || rawToken.length > 4096) {
    return {
      verified: false,
      httpStatus: 403,
      code: 'CAPTCHA_TOKEN_MISSING',
      error: 'Security verification is required before continuing.',
    };
  }

  const tokenHash = hashToken(rawToken);
  if (usedTokenHashes.has(tokenHash) && (usedTokenHashes.get(tokenHash) || 0) > Date.now()) {
    return {
      verified: false,
      httpStatus: 403,
      code: 'CAPTCHA_TOKEN_REUSED',
      error: 'This security verification token has already been used. Please try again.',
    };
  }

  const fetchFn = options.fetchImpl || fetch;
  const endpoint = `https://recaptchaenterprise.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/assessments?key=${encodeURIComponent(apiKey)}`;

  const eventPayload: Record<string, string> = {
    token: rawToken,
    expectedAction: options.action,
    siteKey: expectedSiteKey,
  };
  if (options.userIpAddress) {
    eventPayload.userIpAddress = options.userIpAddress;
  }
  if (options.userAgent) {
    eventPayload.userAgent = options.userAgent.slice(0, 512);
  }

  const abortController = new AbortController();
  const timeout = setTimeout(() => abortController.abort(), 8000);

  let response: Response;
  try {
    response = await fetchFn(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event: eventPayload }),
      signal: abortController.signal,
    });
  } catch {
    return {
      verified: false,
      httpStatus: 503,
      code: 'CAPTCHA_PROVIDER_ERROR',
      error: 'Unable to reach Google reCAPTCHA Enterprise right now. Please try again.',
    };
  } finally {
    clearTimeout(timeout);
  }

  let data: GoogleAssessmentResponse = {};
  try {
    data = (await response.json()) as GoogleAssessmentResponse;
  } catch {
    return {
      verified: false,
      httpStatus: 503,
      code: 'CAPTCHA_PROVIDER_ERROR',
      error: 'Received an unexpected response from Google reCAPTCHA Enterprise.',
    };
  }

  if (!response.ok || data.error) {
    const code = response.status === 401 || response.status === 403 ? 'CAPTCHA_NOT_CONFIGURED' : 'CAPTCHA_PROVIDER_ERROR';
    return {
      verified: false,
      httpStatus: code === 'CAPTCHA_NOT_CONFIGURED' ? 503 : 502,
      code,
      error:
        code === 'CAPTCHA_NOT_CONFIGURED'
          ? 'Google Cloud rejected the reCAPTCHA Enterprise API key or permissions. Verify RECAPTCHA_ENTERPRISE_API_KEY has the reCAPTCHA Enterprise API enabled.'
          : 'Security verification service is temporarily unavailable. Please try again.',
    };
  }

  const tokenProps = data.tokenProperties;
  if (!tokenProps || tokenProps.valid !== true) {
    const mapped = mapInvalidReason(tokenProps?.invalidReason);
    return {
      verified: false,
      httpStatus: 403,
      code: mapped.code,
      error: mapped.error,
    };
  }

  if (tokenProps.action !== options.action) {
    return {
      verified: false,
      httpStatus: 403,
      code: 'CAPTCHA_ACTION_MISMATCH',
      error: 'Security verification action did not match this request. Please try again.',
    };
  }

  if (tokenProps.hostname && !isAllowedAssessmentHostname(tokenProps.hostname, options.requestHost)) {
    return {
      verified: false,
      httpStatus: 403,
      code: 'CAPTCHA_HOSTNAME_MISMATCH',
      error: 'Security verification originated from an unrecognized domain.',
    };
  }

  // Record token hash after Google validates it so replayed tokens are always rejected.
  const firstUse = markTokenUsed(tokenHash);
  if (!firstUse) {
    return {
      verified: false,
      httpStatus: 403,
      code: 'CAPTCHA_TOKEN_REUSED',
      error: 'This security verification token has already been used. Please try again.',
    };
  }

  const score = typeof data.riskAnalysis?.score === 'number' ? data.riskAnalysis.score : undefined;
  const reasons = Array.isArray(data.riskAnalysis?.reasons) ? data.riskAnalysis.reasons : [];

  // Interactive checkbox challenge tokens already passed Google's user challenge.
  if (isChallengeAttempt) {
    return {
      verified: true,
      httpStatus: 200,
      action: options.action,
      score,
      reasons,
      tokenType: 'challenge',
    };
  }

  if (typeof score === 'number' && score < scoreThreshold) {
    if (challengeSiteKey) {
      return {
        verified: false,
        httpStatus: 403,
        code: 'CAPTCHA_CHALLENGE_REQUIRED',
        error: 'Additional verification is required to protect your account.',
        requiresChallenge: true,
        challengeSiteKey,
        score,
        reasons,
        action: options.action,
      };
    }
    return {
      verified: false,
      httpStatus: 403,
      code: 'CAPTCHA_RISK_TOO_HIGH',
      error:
        'Automated or suspicious activity was detected. Please wait a moment and try again from a standard browser.',
      score,
      reasons,
      action: options.action,
    };
  }

  return {
    verified: true,
    httpStatus: 200,
    action: options.action,
    score,
    reasons,
    requiresChallenge: false,
    tokenType: 'invisible',
  };
}
