import { initializeApp } from 'firebase/app';
import {
  getToken as getFirebaseAppCheckToken,
  initializeAppCheck,
  ReCaptchaEnterpriseProvider,
  type AppCheck,
} from 'firebase/app-check';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { getDatabase, type Database } from 'firebase/database';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import firebaseConfig from '../../firebase-applet-config.json';

export interface AppCheckStatus {
  configured: boolean;
  initialized: boolean;
  debugMode: boolean;
  error: string | null;
}

const app = initializeApp(firebaseConfig);

function isLocalhostHost(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname;
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}

function normalizeClientEnv(raw: string | undefined): string {
  let val = (raw || '').trim();
  if (
    val.length >= 2 &&
    ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'")))
  ) {
    val = val.slice(1, -1).trim();
  }
  return val;
}

// Public reCAPTCHA Enterprise site keys (never place secret keys in client env vars or config).
const RAW_RECAPTCHA_SITE_KEY = normalizeClientEnv(
  import.meta.env.VITE_RECAPTCHA_ENTERPRISE_SITE_KEY || firebaseConfig.recaptchaSiteKey
);
export const RECAPTCHA_ENTERPRISE_SITE_KEY = /^[A-Za-z0-9_-]{20,}$/.test(RAW_RECAPTCHA_SITE_KEY)
  ? RAW_RECAPTCHA_SITE_KEY
  : '';

const RAW_CHALLENGE_SITE_KEY = normalizeClientEnv(
  import.meta.env.VITE_RECAPTCHA_ENTERPRISE_CHALLENGE_SITE_KEY
);
export const RECAPTCHA_ENTERPRISE_CHALLENGE_SITE_KEY = /^[A-Za-z0-9_-]{20,}$/.test(RAW_CHALLENGE_SITE_KEY)
  ? RAW_CHALLENGE_SITE_KEY
  : '';

const RAW_DEBUG_TOKEN_ENV = normalizeClientEnv(import.meta.env.VITE_APPCHECK_DEBUG_TOKEN);
const DEBUG_TOKEN_ENV = /^[0-9a-fA-F-]{16,}$/.test(RAW_DEBUG_TOKEN_ENV) ? RAW_DEBUG_TOKEN_ENV : '';

let appCheckInstance: AppCheck | null = null;
const appCheckStatus: AppCheckStatus = {
  configured: Boolean(RECAPTCHA_ENTERPRISE_SITE_KEY),
  initialized: false,
  debugMode: false,
  error: null,
};

function initAppCheckOnce(): AppCheck | null {
  if (appCheckInstance) return appCheckInstance;
  if (typeof window === 'undefined') return null;

  const allowDebug = isLocalhostHost() && !import.meta.env.PROD;
  if (allowDebug) {
    // Firebase App Check debug mode for localhost development only.
    // When set to `true`, the SDK prints a one-time debug token to the browser console
    // that can be registered under Firebase Console -> App Check -> Apps -> Manage debug tokens.
    (self as typeof globalThis & { FIREBASE_APPCHECK_DEBUG_TOKEN?: boolean | string }).FIREBASE_APPCHECK_DEBUG_TOKEN =
      DEBUG_TOKEN_ENV || true;
    appCheckStatus.debugMode = true;
  }

  if (!RECAPTCHA_ENTERPRISE_SITE_KEY) {
    appCheckStatus.error = RAW_RECAPTCHA_SITE_KEY
      ? 'VITE_RECAPTCHA_ENTERPRISE_SITE_KEY does not look like a valid reCAPTCHA Enterprise site key. App Check is paused until a valid site key is set.'
      : 'reCAPTCHA Enterprise site key is not configured yet. Set VITE_RECAPTCHA_ENTERPRISE_SITE_KEY or recaptchaSiteKey in firebase-applet-config.json.';
    return null;
  }

  try {
    // Initialize App Check strictly once, before Auth / Firestore / Storage operations.
    // Because Auth, Firestore, and Storage share `app`, all supported services receive tokens automatically.
    appCheckInstance = initializeAppCheck(app, {
      provider: new ReCaptchaEnterpriseProvider(RECAPTCHA_ENTERPRISE_SITE_KEY),
      isTokenAutoRefreshEnabled: true,
    });
    appCheckStatus.initialized = true;
    appCheckStatus.error = null;
    return appCheckInstance;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    appCheckStatus.error = message;
    console.warn('Firebase App Check initialization warning:', message);
    return null;
  }
}

export const appCheck = initAppCheckOnce();

export function getAppCheckStatus(): AppCheckStatus {
  return { ...appCheckStatus };
}

/**
 * Softly warms up / fetches an App Check token before sensitive auth actions.
 * Never throws or permanently blocks legitimate users on transient reCAPTCHA/network failures
 * (actual enforcement is controlled in Firebase Console once verified).
 */
export async function ensureAppCheckToken(forceRefresh = false): Promise<string | null> {
  if (!appCheckInstance) return null;
  try {
    const result = await getFirebaseAppCheckToken(appCheckInstance, forceRefresh);
    return result.token || null;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn('App Check token refresh warning:', message);
    return null;
  }
}

// Pass the explicit database ID provisioned by AI Studio — never default silently.
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const storage = getStorage(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;
export const FIRESTORE_DATABASE_ID = firebaseConfig.firestoreDatabaseId;
export const FIREBASE_STORAGE_BUCKET = firebaseConfig.storageBucket || '';

function isValidRealtimeDatabaseUrl(rawUrl: string): boolean {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return host.endsWith('.firebaseio.com') || host.endsWith('.firebasedatabase.app');
  } catch {
    return false;
  }
}

// Realtime Database URL is configured strictly via VITE_FIREBASE_DATABASE_URL or firebaseConfig.databaseURL.
// Never invent a fallback URL, never fake online presence, and never pass an invalid URL to getDatabase()
// (which logs a fatal @firebase/database error before throwing).
const RAW_FIREBASE_DATABASE_URL = normalizeClientEnv(
  import.meta.env.VITE_FIREBASE_DATABASE_URL ||
    (firebaseConfig as { databaseURL?: string }).databaseURL
);
const HAS_VALID_DATABASE_URL = isValidRealtimeDatabaseUrl(RAW_FIREBASE_DATABASE_URL);
export const FIREBASE_DATABASE_URL = HAS_VALID_DATABASE_URL ? RAW_FIREBASE_DATABASE_URL : '';

let rtdbInstance: Database | null = null;
if (HAS_VALID_DATABASE_URL) {
  try {
    rtdbInstance = getDatabase(app, FIREBASE_DATABASE_URL);
  } catch (err) {
    console.warn('Firebase Realtime Database initialization warning:', err);
    rtdbInstance = null;
  }
} else if (RAW_FIREBASE_DATABASE_URL) {
  console.warn(
    'Skipping Firebase Realtime Database initialization: VITE_FIREBASE_DATABASE_URL must be a valid https://<project>.firebaseio.com or https://<project>.firebasedatabase.app URL.'
  );
}

export const rtdb: Database | null = rtdbInstance;
export const isRealtimeDatabaseConfigured = Boolean(rtdbInstance);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testFirestoreConnection(): Promise<'connected' | 'offline' | 'error'> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return 'connected';
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      return 'offline';
    }
    // A permission-denied response on test/connection confirms live server reachability.
    if (message.toLowerCase().includes('permission') || message.toLowerCase().includes('missing or insufficient')) {
      return 'connected';
    }
    return 'error';
  }
}
