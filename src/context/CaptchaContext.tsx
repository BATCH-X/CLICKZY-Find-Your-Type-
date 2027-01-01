import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { CaptchaChallengeDialog } from '../components/CaptchaChallengeDialog.tsx';
import {
  CaptchaError,
  executeInvisibleRecaptcha,
  getCaptchaStatus,
  verifyCaptchaTokenRaw,
  type CaptchaAction,
  type CaptchaStatusInfo,
} from '../services/security/recaptchaService.ts';

export interface CaptchaVerificationOutcome {
  token?: string;
  tokenType?: 'invisible' | 'challenge';
  /** True only when neither site key nor server API key is configured yet. */
  setupPending?: boolean;
}

interface CaptchaContextValue {
  status: CaptchaStatusInfo | null;
  refreshStatus: () => Promise<CaptchaStatusInfo>;
  verifyAuthAction: (action: CaptchaAction) => Promise<CaptchaVerificationOutcome>;
}

const ACTION_LABELS: Record<CaptchaAction, string> = {
  login: 'signing in',
  signup: 'creating your account',
  google_signin: 'continuing with Google',
  password_reset: 'resetting your password',
  password_change: 'updating your password',
  email_verification: 'sending a verification email',
};

const CaptchaContext = createContext<CaptchaContextValue | undefined>(undefined);

interface PendingChallengeState {
  open: boolean;
  siteKey: string;
  action: CaptchaAction;
  verifying: boolean;
  errorMessage: string | null;
}

export function CaptchaProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<CaptchaStatusInfo | null>(null);
  const [challenge, setChallenge] = useState<PendingChallengeState>({
    open: false,
    siteKey: '',
    action: 'login',
    verifying: false,
    errorMessage: null,
  });

  const resolverRef = useRef<{
    resolve: (result: CaptchaVerificationOutcome) => void;
    reject: (error: Error) => void;
  } | null>(null);

  const refreshStatus = useCallback(async () => {
    const next = await getCaptchaStatus(true);
    setStatus(next);
    return next;
  }, []);

  useEffect(() => {
    let active = true;
    getCaptchaStatus()
      .then((info) => {
        if (active) setStatus(info);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const closeChallenge = useCallback(() => {
    setChallenge((prev) => ({ ...prev, open: false, verifying: false, errorMessage: null }));
  }, []);

  const handleChallengeCancel = useCallback(() => {
    const pending = resolverRef.current;
    resolverRef.current = null;
    closeChallenge();
    pending?.reject(new CaptchaError('Security verification was cancelled.', 'CAPTCHA_CANCELLED'));
  }, [closeChallenge]);

  const handleChallengeToken = useCallback(
    async (token: string) => {
      const activeAction = challenge.action;
      setChallenge((prev) => ({ ...prev, verifying: true, errorMessage: null }));
      const verify = await verifyCaptchaTokenRaw(token, activeAction, 'challenge');
      if (verify.verified) {
        const pending = resolverRef.current;
        resolverRef.current = null;
        closeChallenge();
        pending?.resolve({ token, tokenType: 'challenge' });
        return;
      }
      setChallenge((prev) => ({
        ...prev,
        verifying: false,
        errorMessage: verify.error || 'Verification failed. Please try again.',
      }));
    },
    [challenge.action, closeChallenge]
  );

  const verifyAuthAction = useCallback(
    async (action: CaptchaAction): Promise<CaptchaVerificationOutcome> => {
      const info = await getCaptchaStatus();
      setStatus(info);

      // Unconfigured state: never fake a pass, never create a fake token,
      // preserve existing Firebase sign-in until Google Cloud keys are configured.
      if (info.mode === 'unconfigured') {
        return { setupPending: true };
      }

      // Partial misconfiguration (e.g., site key set without server API key): fail closed.
      if (info.mode === 'partial') {
        const missingList = info.missing.join(', ');
        throw new CaptchaError(
          `reCAPTCHA Enterprise setup is incomplete (missing: ${missingList}). Add the missing key to enable verification.`,
          'CAPTCHA_NOT_CONFIGURED'
        );
      }

      // Active state: strictly fail-closed invisible verification -> server assessment -> optional step-up challenge.
      const invisibleToken = await executeInvisibleRecaptcha(action, info.siteKey);
      const check = await verifyCaptchaTokenRaw(invisibleToken, action, 'invisible');

      if (check.verified) {
        return { token: invisibleToken, tokenType: 'invisible' };
      }

      if (check.requiresChallenge && (check.challengeSiteKey || info.challengeSiteKey)) {
        const challengeKey = check.challengeSiteKey || info.challengeSiteKey;
        return new Promise<CaptchaVerificationOutcome>((resolve, reject) => {
          // Cancel any stale pending challenge safely.
          if (resolverRef.current) {
            resolverRef.current.reject(new CaptchaError('Verification was superseded by a new attempt.'));
          }
          resolverRef.current = { resolve, reject };
          setChallenge({
            open: true,
            siteKey: challengeKey,
            action,
            verifying: false,
            errorMessage: null,
          });
        });
      }

      throw new CaptchaError(
        check.error || 'Security verification failed. Please refresh and try again.',
        check.code || 'CAPTCHA_FAILED'
      );
    },
    []
  );

  return (
    <CaptchaContext.Provider value={{ status, refreshStatus, verifyAuthAction }}>
      {children}
      <CaptchaChallengeDialog
        open={challenge.open}
        siteKey={challenge.siteKey}
        actionLabel={ACTION_LABELS[challenge.action]}
        errorMessage={challenge.errorMessage}
        verifying={challenge.verifying}
        onToken={(t) => void handleChallengeToken(t)}
        onCancel={handleChallengeCancel}
      />
    </CaptchaContext.Provider>
  );
}

export function useCaptcha(): CaptchaContextValue {
  const ctx = useContext(CaptchaContext);
  if (!ctx) {
    throw new Error('useCaptcha must be used inside CaptchaProvider');
  }
  return ctx;
}
