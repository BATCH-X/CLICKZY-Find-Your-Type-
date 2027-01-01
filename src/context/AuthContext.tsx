import {
  browserLocalPersistence,
  browserSessionPersistence,
  createUserWithEmailAndPassword,
  deleteUser,
  EmailAuthProvider,
  onAuthStateChanged,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  sendEmailVerification,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updatePassword as updateFirebasePassword,
  updateProfile as updateFirebaseProfile,
  type User as FirebaseUser,
} from 'firebase/auth';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { apiRequest, setAuthToken } from '../services/api.ts';
import { ACTIVE_DATA_PROVIDER, dataService } from '../services/data/index.ts';
import { provisionFirestoreUserRecords } from '../services/data/firestoreAdapter.ts';
import { auth, ensureAppCheckToken, googleProvider, testFirestoreConnection } from '../services/firebase.ts';
import { goOfflineForLogout } from '../services/presence/presenceService.ts';
import { CaptchaError } from '../services/security/recaptchaService.ts';
import { useCaptcha } from './CaptchaContext.tsx';
import type { HealthStatus, UserProfile } from '../types/index.ts';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EMAIL_ACTION_COOLDOWN_MS = 60_000;

export interface SignupInput {
  username: string;
  email: string;
  phone?: string;
  password: string;
  confirmPassword: string;
  dateOfBirth: string;
  isMinor?: boolean;
  displayName?: string;
}

export interface LoginInput {
  identifier: string;
  password: string;
  rememberSession?: boolean;
}

interface PendingSignupMeta {
  username: string;
  displayName: string;
  email: string;
  phone: string;
  dateOfBirth: string;
  isMinor: boolean;
}

interface AuthContextValue {
  user: UserProfile | null;
  pendingVerificationEmail: string | null;
  authReady: boolean;
  loading: boolean;
  health: HealthStatus | null;
  refreshHealth: () => Promise<void>;
  refreshUser: () => Promise<void>;
  signInWithGoogle: () => Promise<UserProfile>;
  startEmailSignup: (input: SignupInput) => Promise<{ needsVerification: boolean; email: string }>;
  resendVerificationEmail: () => Promise<void>;
  completeEmailVerification: () => Promise<UserProfile>;
  cancelPendingVerification: () => Promise<void>;
  signup: (input: SignupInput) => Promise<UserProfile>;
  login: (input: LoginInput) => Promise<UserProfile>;
  sendPasswordReset: (email: string) => Promise<void>;
  changePassword: (newPassword: string) => Promise<void>;
  getAuthProviderIds: () => string[];
  reauthenticateUser: (options?: { password?: string }) => Promise<void>;
  deleteCurrentAccount: (options?: { password?: string; onProgress?: (label: string) => void }) => Promise<void>;
  accountDeletedMessage: string | null;
  clearAccountDeletedMessage: () => void;
  logout: () => Promise<void>;
  updateLocalUser: (user: UserProfile) => void;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);
const PENDING_SIGNUP_KEY = 'clicksy_pending_signup_meta';
const ACCOUNT_DELETED_KEY = 'clicksy_account_deleted_msg';
export const ACCOUNT_DELETED_TEXT = 'Your TWIBE account has been successfully deleted.';

function readPendingMeta(): PendingSignupMeta | null {
  try {
    const raw = sessionStorage.getItem(PENDING_SIGNUP_KEY);
    return raw ? (JSON.parse(raw) as PendingSignupMeta) : null;
  } catch {
    return null;
  }
}

function savePendingMeta(meta: PendingSignupMeta | null): void {
  try {
    if (!meta) {
      sessionStorage.removeItem(PENDING_SIGNUP_KEY);
    } else {
      sessionStorage.setItem(PENDING_SIGNUP_KEY, JSON.stringify(meta));
    }
  } catch {
    // Ignore storage failures
  }
}

function extractAuthCode(err: unknown): string {
  if (err && typeof err === 'object' && 'code' in err && typeof (err as { code: unknown }).code === 'string') {
    return (err as { code: string }).code;
  }
  const msg = err instanceof Error ? err.message : String(err);
  const match = msg.match(/\b(auth\/[a-z0-9-]+|appCheck\/[a-z0-9-]+)\b/i);
  return match ? match[1] : '';
}

function friendlyAuthError(err: unknown): string {
  if (err instanceof CaptchaError) {
    return err.message;
  }
  const code = extractAuthCode(err);
  const msg = err instanceof Error ? err.message : String(err);

  switch (code) {
    case 'auth/operation-not-allowed':
      return 'Email/Password sign-in is disabled in Firebase Console. Enable it under Firebase Console → Authentication → Sign-in method → Email/Password, or use Continue with Google below.';
    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Try signing in instead.';
    case 'auth/invalid-email':
    case 'auth/missing-email':
      return 'Please enter a valid email address.';
    case 'auth/missing-password':
      return 'Please enter your password.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Incorrect email address or password. Please check your details and try again.';
    case 'auth/weak-password':
      return 'Choose a stronger password with at least 8 characters including letters and numbers.';
    case 'auth/too-many-requests':
      return 'Too many attempts from this device. Please wait a few minutes and try again.';
    case 'auth/user-disabled':
      return 'This account has been disabled. Contact support for help.';
    case 'auth/requires-recent-login':
      return 'For security, sign out and sign back in before completing this action.';
    case 'auth/user-token-expired':
    case 'auth/id-token-revoked':
      return 'Your session has expired. Please sign in again.';
    case 'auth/network-request-failed':
      return 'Network error. Check your internet connection and try again.';
    case 'auth/popup-blocked':
      return 'Sign-in popup was blocked by your browser. Allow popups for this site and try again.';
    case 'auth/popup-closed-by-user':
      return 'Sign-in window was closed before finishing. Please try again.';
    case 'auth/cancelled-popup-request':
      return 'A sign-in window is already open. Please finish or close it and try again.';
    case 'auth/unauthorized-domain':
      return 'This domain is not authorized in Firebase Authentication. Add it under Firebase Console → Authentication → Settings → Authorized domains.';
    case 'auth/quota-exceeded':
      return 'Authentication quota was temporarily reached. Please wait a few minutes and try again.';
    case 'auth/captcha-check-failed':
    case 'auth/invalid-app-credential':
    case 'auth/missing-recaptcha-token':
    case 'auth/invalid-recaptcha-token':
    case 'auth/app-check-token-invalid':
      return 'Security verification could not be completed right now. Refresh the page and try again.';
    default:
      break;
  }

  if (code.startsWith('appCheck/')) {
    return 'Security verification is temporarily unavailable. Refresh the page and try again.';
  }
  if (msg.includes('USERNAME_TAKEN:')) {
    return msg.replace(/^USERNAME_TAKEN:\s*/i, '');
  }
  return msg.replace(/^Firebase:\s*/i, '').replace(/\s*\(auth\/[a-z0-9-]+\)\.?$/i, '').trim() || 'Authentication failed. Please try again.';
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const { status: captchaStatus, verifyAuthAction } = useCaptcha();
  const [user, setUser] = useState<UserProfile | null>(null);
  const [pendingVerificationEmail, setPendingVerificationEmail] = useState<string | null>(null);
  const [accountDeletedMessage, setAccountDeletedMessage] = useState<string | null>(() => {
    try {
      return sessionStorage.getItem(ACCOUNT_DELETED_KEY);
    } catch {
      return null;
    }
  });
  const [authReady, setAuthReady] = useState(false);
  const [loading, setLoading] = useState(true);
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const hydratePromiseRef = useRef<Promise<UserProfile> | null>(null);
  const deletingAccountRef = useRef(false);
  const lastVerificationSentRef = useRef(0);
  const lastResetSentRef = useRef(0);

  const refreshHealth = useCallback(async () => {
    try {
      const serverHealth = await apiRequest<HealthStatus>('/api/health');
      if (ACTIVE_DATA_PROVIDER === 'firebase') {
        const fbStatus = await testFirestoreConnection();
        setHealth({
          ...serverHealth,
          dataProvider: 'firebase',
          database: fbStatus === 'connected' ? 'connected' : 'error',
          databaseMessage:
            fbStatus === 'connected'
              ? 'Connected to Google Cloud Firestore (Firebase).'
              : 'Unable to reach Cloud Firestore. Check Firebase configuration.',
        });
      } else {
        setHealth(serverHealth);
      }
    } catch {
      if (ACTIVE_DATA_PROVIDER === 'firebase') {
        const fbStatus = await testFirestoreConnection();
        setHealth({
          status: 'ok',
          service: 'TWIBE Firebase',
          dataProvider: 'firebase',
          database: fbStatus === 'connected' ? 'connected' : 'error',
          databaseMessage:
            fbStatus === 'connected'
              ? 'Connected to Google Cloud Firestore (Firebase).'
              : 'Unable to reach Cloud Firestore.',
          cloudinary: false,
          mongoMigrationReady: true,
          environment: 'production',
        });
      } else {
        setHealth(null);
      }
    }
  }, []);

  const hydrateVerifiedFirebaseUser = useCallback(
    async (
      fbUser: FirebaseUser,
      options?: { overrideMeta?: PendingSignupMeta | null; strictUsername?: boolean; recordLogin?: boolean }
    ) => {
      if (hydratePromiseRef.current) {
        return hydratePromiseRef.current;
      }

      const task = (async () => {
        const meta = options?.overrideMeta || readPendingMeta();
        const profile = await provisionFirestoreUserRecords({
          uid: fbUser.uid,
          email: fbUser.email || meta?.email || '',
          phone: meta?.phone || '',
          displayName: meta?.displayName || fbUser.displayName || fbUser.email?.split('@')[0] || 'Member',
          preferredUsername: meta?.username || undefined,
          strictUsername: Boolean(options?.strictUsername && meta?.username),
          recordLogin: Boolean(options?.recordLogin),
          // Never auto-import Google/Gmail account profile photo into TWIBE.
          avatarUrl: '',
          dateOfBirth: meta?.dateOfBirth || '',
          isMinor: Boolean(meta?.isMinor),
        });
        savePendingMeta(null);
        setPendingVerificationEmail(null);
        setUser(profile);
        return profile;
      })();

      hydratePromiseRef.current = task;
      try {
        return await task;
      } finally {
        hydratePromiseRef.current = null;
      }
    },
    []
  );

  const refreshUser = useCallback(async () => {
    if (ACTIVE_DATA_PROVIDER === 'firebase') {
      const fbUser = auth.currentUser;
      if (!fbUser || !fbUser.emailVerified) {
        setUser(null);
        return;
      }
      const profile = await dataService.getCurrentUserProfile(fbUser.uid);
      setUser(profile);
      return;
    }

    try {
      const data = await apiRequest<{ user: UserProfile }>('/api/auth/me');
      setUser(data.user);
    } catch {
      setUser(null);
    }
  }, []);

  useEffect(() => {
    let active = true;
    refreshHealth();

    if (ACTIVE_DATA_PROVIDER === 'firebase') {
      const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
        if (!active) return;
        if (deletingAccountRef.current) return;
        try {
          if (fbUser) {
            let effectiveUser = fbUser;
            if (!effectiveUser.emailVerified) {
              try {
                await effectiveUser.reload();
                if (auth.currentUser) effectiveUser = auth.currentUser;
              } catch (reloadErr) {
                const reloadMsg = reloadErr instanceof Error ? reloadErr.message : String(reloadErr);
                if (
                  reloadMsg.includes('auth/user-token-expired') ||
                  reloadMsg.includes('auth/id-token-revoked') ||
                  reloadMsg.includes('auth/user-disabled')
                ) {
                  await signOut(auth).catch(() => {});
                  savePendingMeta(null);
                  if (active) {
                    setUser(null);
                    setPendingVerificationEmail(null);
                  }
                  return;
                }
              }
            }

            if (!effectiveUser.emailVerified) {
              if (active) {
                setUser(null);
                setPendingVerificationEmail(effectiveUser.email || '');
              }
            } else {
              await effectiveUser.getIdToken().catch(async () => {
                await signOut(auth).catch(() => {});
                throw new Error('auth/user-token-expired');
              });
              const isPasswordAccount = effectiveUser.providerData.some((p) => p.providerId === 'password');
              const profile = await hydrateVerifiedFirebaseUser(effectiveUser, {
                recordLogin: true,
                strictUsername: isPasswordAccount && Boolean(readPendingMeta()?.username),
              });
              if (active) setUser(profile);
            }
          } else if (active) {
            setUser(null);
            setPendingVerificationEmail(null);
          }
        } catch (err) {
          console.error('Auth bootstrap error:', err);
          if (active) {
            const msg = err instanceof Error ? err.message : String(err);
            if (msg.includes('USERNAME_TAKEN:')) {
              setPendingVerificationEmail(auth.currentUser?.email || '');
            }
            setUser(null);
          }
        } finally {
          if (active) {
            setAuthReady(true);
            setLoading(false);
          }
        }
      });

      return () => {
        active = false;
        unsubscribe();
      };
    }

    (async () => {
      try {
        const me = await apiRequest<{ user: UserProfile }>('/api/auth/me');
        if (active) setUser(me.user);
      } catch {
        if (active) setUser(null);
      } finally {
        if (active) {
          setAuthReady(true);
          setLoading(false);
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [refreshHealth, hydrateVerifiedFirebaseUser]);

  const signInWithGoogle = useCallback(async (): Promise<UserProfile> => {
    if (ACTIVE_DATA_PROVIDER !== 'firebase') {
      throw new Error('Google Sign-In is available when using Firebase Authentication.');
    }
    try {
      // Only await reCAPTCHA Enterprise before popup when configured or partially configured,
      // keeping popup activation direct when unconfigured so browsers never block the window.
      if (captchaStatus && captchaStatus.mode !== 'unconfigured') {
        await verifyAuthAction('google_signin');
      }
      // Clear any abandoned manual-signup metadata synchronously so onAuthStateChanged
      // never applies stale username claims to a Google sign-in.
      savePendingMeta(null);
      const cred = await signInWithPopup(auth, googleProvider);
      return await hydrateVerifiedFirebaseUser(cred.user, {
        recordLogin: true,
        strictUsername: false,
      });
    } catch (err) {
      throw new Error(friendlyAuthError(err));
    }
  }, [captchaStatus, hydrateVerifiedFirebaseUser, verifyAuthAction]);

  const startEmailSignup = useCallback(async (input: SignupInput): Promise<{ needsVerification: boolean; email: string }> => {
    if (input.password !== input.confirmPassword) {
      throw new Error('Passwords do not match.');
    }
    if (input.password.length < 8) {
      throw new Error('Password must be at least 8 characters.');
    }

    const cleanUsername = input.username.trim().toLowerCase();
    if (!/^[a-z0-9_]{3,24}$/.test(cleanUsername)) {
      throw new Error('Username must be 3–24 characters using lowercase letters, numbers, or underscores.');
    }

    // Re-check username availability immediately before creating Firebase Auth account
    if (dataService.isUsernameAvailable) {
      const check = await dataService.isUsernameAvailable(cleanUsername);
      if (check.error) {
        throw new Error(check.error);
      }
      if (!check.available) {
        throw new Error('That username is already taken. Please go back to Step 1 and pick another.');
      }
    }

    const cleanEmail = input.email.trim();
    if (!EMAIL_RE.test(cleanEmail)) {
      throw new Error('Please enter a valid email address.');
    }
    const meta: PendingSignupMeta = {
      username: cleanUsername,
      displayName: (input.displayName || cleanUsername).trim(),
      email: cleanEmail,
      phone: (input.phone || '').trim(),
      dateOfBirth: input.dateOfBirth,
      isMinor: Boolean(input.isMinor),
    };
    savePendingMeta(meta);

    let accountCreated = false;
    try {
      await verifyAuthAction('signup');
      await ensureAppCheckToken();
      await setPersistence(auth, browserLocalPersistence);
      const cred = await createUserWithEmailAndPassword(auth, cleanEmail, input.password);
      accountCreated = true;
      await updateFirebaseProfile(cred.user, {
        displayName: meta.displayName,
      });
      setPendingVerificationEmail(cred.user.email || cleanEmail);
      try {
        await sendEmailVerification(cred.user);
        lastVerificationSentRef.current = Date.now();
      } catch (verifyErr) {
        console.warn('Initial verification email could not be sent:', verifyErr);
      }
      return { needsVerification: true, email: cred.user.email || cleanEmail };
    } catch (err) {
      if (!accountCreated) {
        savePendingMeta(null);
      }
      throw new Error(friendlyAuthError(err));
    }
  }, [verifyAuthAction]);

  const resendVerificationEmail = useCallback(async () => {
    const fbUser = auth.currentUser;
    if (!fbUser) throw new Error('No pending account session found. Please sign in again.');
    const remaining = EMAIL_ACTION_COOLDOWN_MS - (Date.now() - lastVerificationSentRef.current);
    if (remaining > 0) {
      throw new Error(`Please wait ${Math.ceil(remaining / 1000)}s before requesting another verification email.`);
    }
    try {
      await verifyAuthAction('email_verification');
      await ensureAppCheckToken();
      await sendEmailVerification(fbUser);
      lastVerificationSentRef.current = Date.now();
    } catch (err) {
      throw new Error(friendlyAuthError(err));
    }
  }, [verifyAuthAction]);

  const completeEmailVerification = useCallback(async (): Promise<UserProfile> => {
    const fbUser = auth.currentUser;
    if (!fbUser) throw new Error('Session expired. Please sign in again.');
    await fbUser.reload();
    const refreshed = auth.currentUser;
    if (!refreshed || !refreshed.emailVerified) {
      throw new Error('Your email is not verified yet. Open the verification link in your inbox and try again.');
    }
    // Force refresh ID token so Firestore rules immediately see email_verified: true
    await refreshed.getIdToken(true);
    try {
      return await hydrateVerifiedFirebaseUser(refreshed, {
        strictUsername: Boolean(readPendingMeta()?.username),
        recordLogin: true,
      });
    } catch (err) {
      throw new Error(friendlyAuthError(err));
    }
  }, [hydrateVerifiedFirebaseUser]);

  const cancelPendingVerification = useCallback(async () => {
    savePendingMeta(null);
    setPendingVerificationEmail(null);
    await signOut(auth).catch(() => {});
    setUser(null);
  }, []);

  const signup = useCallback(
    async (input: SignupInput): Promise<UserProfile> => {
      if (ACTIVE_DATA_PROVIDER === 'firebase') {
        await startEmailSignup(input);
        throw new Error('Please verify your email address to activate your account.');
      }
      const captcha = await verifyAuthAction('signup');
      const data = await apiRequest<{ user: UserProfile; token: string }>('/api/auth/signup', {
        method: 'POST',
        body: JSON.stringify({
          ...input,
          ...(captcha.token ? { captchaToken: captcha.token, captchaTokenType: captcha.tokenType } : {}),
        }),
      });
      setAuthToken(data.token);
      setUser(data.user);
      return data.user;
    },
    [startEmailSignup, verifyAuthAction]
  );

  const login = useCallback(
    async (input: LoginInput): Promise<UserProfile> => {
      if (ACTIVE_DATA_PROVIDER === 'firebase') {
        const cleanIdentifier = input.identifier.trim();
        if (!cleanIdentifier.includes('@')) {
          throw new Error(
            'For privacy, TWIBE does not expose email addresses for username lookups. Sign in with your registered email address or Continue with Google.'
          );
        }
        if (!EMAIL_RE.test(cleanIdentifier)) {
          throw new Error('Please enter a valid email address.');
        }
        if (!input.password) {
          throw new Error('Please enter your password.');
        }
        try {
          await verifyAuthAction('login');
          await ensureAppCheckToken();
          await setPersistence(
            auth,
            input.rememberSession === false ? browserSessionPersistence : browserLocalPersistence
          );
          const cred = await signInWithEmailAndPassword(auth, cleanIdentifier, input.password);
          if (!cred.user.emailVerified) {
            setPendingVerificationEmail(cred.user.email || cleanIdentifier);
            throw new Error('Please verify your email address before continuing. A verification prompt is ready.');
          }
          return await hydrateVerifiedFirebaseUser(cred.user, { recordLogin: true });
        } catch (err) {
          throw new Error(friendlyAuthError(err));
        }
      }

      const captcha = await verifyAuthAction('login');
      const data = await apiRequest<{ user: UserProfile; token: string }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          ...input,
          ...(captcha.token ? { captchaToken: captcha.token, captchaTokenType: captcha.tokenType } : {}),
        }),
      });
      setAuthToken(data.token);
      setUser(data.user);
      return data.user;
    },
    [hydrateVerifiedFirebaseUser, verifyAuthAction]
  );

  const sendPasswordReset = useCallback(async (email: string) => {
    const clean = email.trim();
    if (!EMAIL_RE.test(clean)) {
      throw new Error('Please enter a valid registered email address to receive a password reset link.');
    }
    const remaining = EMAIL_ACTION_COOLDOWN_MS - (Date.now() - lastResetSentRef.current);
    if (remaining > 0) {
      throw new Error(`Please wait ${Math.ceil(remaining / 1000)}s before requesting another reset email.`);
    }
    try {
      await verifyAuthAction('password_reset');
      await ensureAppCheckToken();
      await sendPasswordResetEmail(auth, clean);
      lastResetSentRef.current = Date.now();
    } catch (err) {
      throw new Error(friendlyAuthError(err));
    }
  }, [verifyAuthAction]);

  const changePassword = useCallback(async (newPassword: string) => {
    if (ACTIVE_DATA_PROVIDER !== 'firebase') {
      throw new Error('Use the password update form.');
    }
    const fbUser = auth.currentUser;
    if (!fbUser) throw new Error('You must be signed in to update your password.');
    try {
      await verifyAuthAction('password_change');
      await ensureAppCheckToken();
      await updateFirebasePassword(fbUser, newPassword);
    } catch (err) {
      throw new Error(friendlyAuthError(err));
    }
  }, [verifyAuthAction]);

  const getAuthProviderIds = useCallback((): string[] => {
    if (ACTIVE_DATA_PROVIDER !== 'firebase') return ['password'];
    return auth.currentUser?.providerData?.map((p) => p.providerId) || [];
  }, []);

  const reauthenticateUser = useCallback(async (options?: { password?: string }) => {
    if (ACTIVE_DATA_PROVIDER !== 'firebase') {
      if (!options?.password) {
        throw new Error('Enter your password to confirm your identity.');
      }
      return;
    }
    const fbUser = auth.currentUser;
    if (!fbUser) {
      throw new Error('Your session has expired. Please sign in again.');
    }

    const providers = fbUser.providerData?.map((p) => p.providerId) || [];
    try {
      if (providers.includes('password') && fbUser.email) {
        const pw = options?.password || '';
        if (!pw) {
          throw new Error('Enter your current password to verify your identity.');
        }
        await ensureAppCheckToken();
        const credential = EmailAuthProvider.credential(fbUser.email, pw);
        await reauthenticateWithCredential(fbUser, credential);
      } else {
        // Call popup directly before any async calls so browsers preserve user activation.
        await reauthenticateWithPopup(fbUser, googleProvider);
      }
      await fbUser.getIdToken(true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('auth/wrong-password') || msg.includes('auth/invalid-credential')) {
        throw new Error('Incorrect password. Please try again.');
      }
      if (msg.includes('auth/popup-closed-by-user')) {
        throw new Error('Google verification window was closed before completing re-authentication.');
      }
      if (msg.includes('auth/user-mismatch')) {
        throw new Error('Please sign in with the same Google account that owns this TWIBE profile.');
      }
      throw new Error(friendlyAuthError(err));
    }
  }, []);

  const clearAccountDeletedMessage = useCallback(() => {
    setAccountDeletedMessage(null);
    try {
      sessionStorage.removeItem(ACCOUNT_DELETED_KEY);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const deleteCurrentAccount = useCallback(
    async (options?: { password?: string; onProgress?: (label: string) => void }) => {
      const currentProfile = user;
      if (!currentProfile) {
        throw new Error('You must be signed in to delete your account.');
      }

      if (ACTIVE_DATA_PROVIDER === 'firebase') {
        const fbUser = auth.currentUser;
        if (!fbUser || fbUser.uid !== currentProfile.id) {
          throw new Error('Your session does not match this account. Please sign in again.');
        }

        deletingAccountRef.current = true;
        try {
          // Ensure ID token is fresh before deleting Firestore records
          await fbUser.getIdToken(true);

          // Step 1: Delete all Firestore data & adjust relationships FIRST.
          // If any required deletion step fails, abort BEFORE deleting Auth user.
          await dataService.deleteAccount(fbUser.uid, {
            username: currentProfile.username,
            onProgress: options?.onProgress,
          });

          // Step 2: Delete Firebase Authentication account
          options?.onProgress?.('Removing your login credentials...');
          await deleteUser(fbUser);

          // Step 3: Clear local session state and record completion banner
          savePendingMeta(null);
          setPendingVerificationEmail(null);
          setAuthToken(null);
          try {
            sessionStorage.setItem(ACCOUNT_DELETED_KEY, ACCOUNT_DELETED_TEXT);
          } catch {
            // Ignore storage errors
          }
          setAccountDeletedMessage(ACCOUNT_DELETED_TEXT);
          await signOut(auth).catch(() => {});
          setUser(null);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (msg.includes('auth/requires-recent-login')) {
            throw new Error(
              'For security, please re-authenticate before deleting your account.'
            );
          }
          throw err instanceof Error ? err : new Error(friendlyAuthError(err));
        } finally {
          deletingAccountRef.current = false;
        }
        return;
      }

      // REST / MongoDB Atlas mode
      await dataService.deleteAccount(currentProfile.id, {
        username: currentProfile.username,
        password: options?.password,
        onProgress: options?.onProgress,
      });
      setAuthToken(null);
      savePendingMeta(null);
      setPendingVerificationEmail(null);
      try {
        sessionStorage.setItem(ACCOUNT_DELETED_KEY, ACCOUNT_DELETED_TEXT);
      } catch {
        // Ignore storage errors
      }
      setAccountDeletedMessage(ACCOUNT_DELETED_TEXT);
      setUser(null);
    },
    [user]
  );

  const logout = useCallback(async () => {
    if (ACTIVE_DATA_PROVIDER === 'firebase') {
      if (auth.currentUser) {
        await goOfflineForLogout(auth.currentUser.uid).catch(() => {});
        await dataService.setPresence(auth.currentUser.uid, false).catch(() => {});
      }
      savePendingMeta(null);
      setPendingVerificationEmail(null);
      await signOut(auth);
      setUser(null);
      return;
    }

    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // Ignore network errors during logout
    }
    setAuthToken(null);
    setUser(null);
  }, []);

  const updateLocalUser = useCallback((nextUser: UserProfile) => {
    setUser(nextUser);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        pendingVerificationEmail,
        authReady,
        loading,
        health,
        refreshHealth,
        refreshUser,
        signInWithGoogle,
        startEmailSignup,
        resendVerificationEmail,
        completeEmailVerification,
        cancelPendingVerification,
        signup,
        login,
        sendPasswordReset,
        changePassword,
        getAuthProviderIds,
        reauthenticateUser,
        deleteCurrentAccount,
        accountDeletedMessage,
        clearAccountDeletedMessage,
        logout,
        updateLocalUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
