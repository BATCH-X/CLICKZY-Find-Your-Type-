import { apiRequest, ApiError } from '../api.ts';
import {
  RECAPTCHA_ENTERPRISE_CHALLENGE_SITE_KEY,
  RECAPTCHA_ENTERPRISE_SITE_KEY,
} from '../firebase.ts';

export type CaptchaAction =
  | 'login'
  | 'signup'
  | 'google_signin'
  | 'password_reset'
  | 'password_change'
  | 'email_verification';

export interface CaptchaStatusInfo {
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

export interface CaptchaVerifyResponse {
  verified: boolean;
  code?: string;
  error?: string;
  action?: CaptchaAction;
  tokenType?: 'invisible' | 'challenge';
  requiresChallenge?: boolean;
  challengeSiteKey?: string;
}

export class CaptchaError extends Error {
  code: string;
  requiresChallenge?: boolean;
  challengeSiteKey?: string;

  constructor(
    message: string,
    code = 'CAPTCHA_FAILED',
    options?: { requiresChallenge?: boolean; challengeSiteKey?: string }
  ) {
    super(message);
    this.name = 'CaptchaError';
    this.code = code;
    this.requiresChallenge = options?.requiresChallenge;
    this.challengeSiteKey = options?.challengeSiteKey;
  }
}

interface GrecaptchaEnterprise {
  ready: (cb: () => void) => void;
  execute: (siteKey: string, options: { action: string }) => Promise<string>;
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      theme?: 'light' | 'dark';
      size?: 'normal' | 'compact';
      callback: (token: string) => void;
      'expired-callback'?: () => void;
      'error-callback'?: () => void;
    }
  ) => number;
  reset: (widgetId?: number) => void;
}

function getGrecaptchaEnterprise(): GrecaptchaEnterprise | null {
  if (typeof window === 'undefined') return null;
  const g = (window as typeof globalThis & { grecaptcha?: { enterprise?: GrecaptchaEnterprise } }).grecaptcha;
  return g?.enterprise ?? null;
}

const STATUS_CACHE_TTL_MS = 60_000;
let cachedStatus: { value: CaptchaStatusInfo; fetchedAt: number } | null = null;
let statusInFlight: Promise<CaptchaStatusInfo> | null = null;
let scriptLoadPromise: Promise<GrecaptchaEnterprise> | null = null;

function buildFallbackStatusFromClient(): CaptchaStatusInfo {
  const hasClientKey = Boolean(RECAPTCHA_ENTERPRISE_SITE_KEY);
  return {
    configured: hasClientKey,
    siteKey: RECAPTCHA_ENTERPRISE_SITE_KEY,
    challengeConfigured: Boolean(RECAPTCHA_ENTERPRISE_CHALLENGE_SITE_KEY),
    challengeSiteKey: RECAPTCHA_ENTERPRISE_CHALLENGE_SITE_KEY,
    serverVerificationConfigured: false,
    projectId: 'seraphic-case-14flp',
    scoreThreshold: 0.5,
    mode: hasClientKey ? 'partial' : 'unconfigured',
    missing: hasClientKey
      ? ['RECAPTCHA_ENTERPRISE_API_KEY']
      : ['VITE_RECAPTCHA_ENTERPRISE_SITE_KEY', 'RECAPTCHA_ENTERPRISE_API_KEY'],
  };
}

export async function getCaptchaStatus(forceRefresh = false): Promise<CaptchaStatusInfo> {
  if (!forceRefresh && cachedStatus && Date.now() - cachedStatus.fetchedAt < STATUS_CACHE_TTL_MS) {
    return cachedStatus.value;
  }
  if (!forceRefresh && statusInFlight) {
    return statusInFlight;
  }

  const task = (async () => {
    try {
      const server = await apiRequest<CaptchaStatusInfo>('/api/security/captcha/status');
      // Prefer server values, falling back to validated client build-time site keys if unset on server.
      const siteKey = server.siteKey || RECAPTCHA_ENTERPRISE_SITE_KEY;
      const challengeSiteKey = server.challengeSiteKey || RECAPTCHA_ENTERPRISE_CHALLENGE_SITE_KEY;
      const configured = Boolean(siteKey);
      const serverVerificationConfigured = Boolean(server.serverVerificationConfigured);
      const mode: CaptchaStatusInfo['mode'] =
        configured && serverVerificationConfigured
          ? 'active'
          : configured || server.missing.length < 2
            ? 'partial'
            : 'unconfigured';

      const merged: CaptchaStatusInfo = {
        ...server,
        siteKey,
        challengeSiteKey,
        configured,
        challengeConfigured: Boolean(challengeSiteKey),
        serverVerificationConfigured,
        mode,
      };
      cachedStatus = { value: merged, fetchedAt: Date.now() };
      return merged;
    } catch {
      const fallback = buildFallbackStatusFromClient();
      cachedStatus = { value: fallback, fetchedAt: Date.now() };
      return fallback;
    }
  })();

  statusInFlight = task;
  try {
    return await task;
  } finally {
    statusInFlight = null;
  }
}

export function loadRecaptchaEnterprise(siteKey: string): Promise<GrecaptchaEnterprise> {
  if (typeof window === 'undefined') {
    return Promise.reject(new CaptchaError('Security verification requires a browser environment.'));
  }

  const existing = getGrecaptchaEnterprise();
  if (existing) {
    return new Promise<GrecaptchaEnterprise>((resolve) => {
      existing.ready(() => resolve(existing));
    });
  }

  if (scriptLoadPromise) {
    return scriptLoadPromise;
  }

  scriptLoadPromise = new Promise<GrecaptchaEnterprise>((resolve, reject) => {
    const existingScript = document.querySelector<HTMLScriptElement>(
      'script[src*="recaptcha/enterprise.js"]'
    );

    let settled = false;
    const timeout = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      scriptLoadPromise = null;
      reject(
        new CaptchaError(
          'Security verification timed out while loading. Check your connection or ad blocker and try again.',
          'CAPTCHA_LOAD_TIMEOUT'
        )
      );
    }, 10_000);

    const finalize = () => {
      if (settled) return;
      const g = getGrecaptchaEnterprise();
      if (!g) {
        settled = true;
        window.clearTimeout(timeout);
        scriptLoadPromise = null;
        reject(
          new CaptchaError(
            'Security verification failed to initialize. Disable content blockers for reCAPTCHA and retry.',
            'CAPTCHA_LOAD_FAILED'
          )
        );
        return;
      }
      g.ready(() => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeout);
        resolve(g);
      });
    };

    if (existingScript) {
      // Wait briefly if Firebase App Check already injected the script.
      let tries = 0;
      const poll = () => {
        if (settled) return;
        if (getGrecaptchaEnterprise()) {
          finalize();
          return;
        }
        tries += 1;
        if (tries < 40) {
          window.setTimeout(poll, 150);
        } else {
          finalize();
        }
      };
      poll();
      return;
    }

    const script = document.createElement('script');
    script.src = `https://www.google.com/recaptcha/enterprise.js?render=${encodeURIComponent(siteKey)}`;
    script.async = true;
    script.defer = true;
    script.onload = finalize;
    script.onerror = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      scriptLoadPromise = null;
      reject(
        new CaptchaError(
          'Unable to load Google reCAPTCHA Enterprise. Check your network connection or browser privacy settings.',
          'CAPTCHA_LOAD_FAILED'
        )
      );
    };
    document.head.appendChild(script);
  });

  return scriptLoadPromise;
}

export async function warmRecaptchaScript(): Promise<void> {
  try {
    const status = await getCaptchaStatus();
    if (status.mode === 'active' && status.siteKey) {
      await loadRecaptchaEnterprise(status.siteKey);
    }
  } catch {
    // Non-blocking warm-up; errors surface cleanly when user submits an auth action.
  }
}

export async function executeInvisibleRecaptcha(action: CaptchaAction, siteKey: string): Promise<string> {
  const g = await loadRecaptchaEnterprise(siteKey);
  try {
    const token = await g.execute(siteKey, { action });
    if (!token || typeof token !== 'string') {
      throw new CaptchaError('Security verification returned an empty token. Please try again.');
    }
    return token;
  } catch (err) {
    if (err instanceof CaptchaError) throw err;
    throw new CaptchaError(
      'Security verification could not run in this browser. Refresh the page and try again.',
      'CAPTCHA_EXECUTE_FAILED'
    );
  }
}

export async function verifyCaptchaTokenOnServer(
  token: string,
  action: CaptchaAction,
  tokenType: 'invisible' | 'challenge' = 'invisible'
): Promise<CaptchaVerifyResponse> {
  try {
    const res = await apiRequest<CaptchaVerifyResponse>('/api/security/captcha/verify', {
      method: 'POST',
      body: JSON.stringify({ token, action, tokenType }),
    });
    if (!res.verified) {
      throw new CaptchaError(res.error || 'Security verification failed. Please try again.', res.code, {
        requiresChallenge: res.requiresChallenge,
        challengeSiteKey: res.challengeSiteKey,
      });
    }
    return res;
  } catch (err) {
    if (err instanceof CaptchaError) throw err;
    if (err instanceof ApiError) {
      // Preserve structured challenge requirement from 403 responses.
      throw new CaptchaError(err.message || 'Security verification failed.', err.code || 'CAPTCHA_FAILED', {
        requiresChallenge: err.code === 'CAPTCHA_CHALLENGE_REQUIRED',
      });
    }
    throw new CaptchaError('Unable to verify security check right now. Please try again.');
  }
}

export async function verifyCaptchaTokenRaw(
  token: string,
  action: CaptchaAction,
  tokenType: 'invisible' | 'challenge' = 'invisible'
): Promise<CaptchaVerifyResponse> {
  const response = await fetch('/api/security/captcha/verify', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'CLICKSY',
    },
    credentials: 'include',
    body: JSON.stringify({ token, action, tokenType }),
  });

  const data = (await response.json().catch(() => ({}))) as CaptchaVerifyResponse;
  if (!response.ok || !data.verified) {
    return {
      verified: false,
      code: data.code || 'CAPTCHA_FAILED',
      error: data.error || 'Security verification failed. Please try again.',
      requiresChallenge: Boolean(data.requiresChallenge),
      challengeSiteKey: data.challengeSiteKey,
    };
  }
  return data;
}

export async function renderRecaptchaChallengeWidget(
  container: HTMLElement,
  siteKey: string,
  options: {
    theme: 'light' | 'dark';
    onToken: (token: string) => void;
    onExpired: () => void;
    onError: () => void;
  }
): Promise<{ reset: () => void }> {
  const g = await loadRecaptchaEnterprise(siteKey);
  container.innerHTML = '';
  const mountNode = document.createElement('div');
  container.appendChild(mountNode);

  const widgetId = g.render(mountNode, {
    sitekey: siteKey,
    theme: options.theme,
    size: window.innerWidth < 380 ? 'compact' : 'normal',
    callback: options.onToken,
    'expired-callback': options.onExpired,
    'error-callback': options.onError,
  });

  return {
    reset: () => {
      try {
        g.reset(widgetId);
      } catch {
        // Ignore reset failure if dialog unmounted.
      }
    },
  };
}
