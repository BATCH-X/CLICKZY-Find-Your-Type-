import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import jwt, { type JwtHeader, type JwtPayload } from 'jsonwebtoken';
import { verifyAuthToken } from '../utils/auth.ts';

const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const SAFE_UID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

interface CachedCerts {
  certs: Record<string, string>;
  expiresAt: number;
}

let cachedCerts: CachedCerts | null = null;
let cachedProjectId: string | null = null;

export interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  provider: 'firebase' | 'mongodb';
}

export interface FirebaseAuthRequest extends Request {
  firebaseUser?: VerifiedFirebaseUser;
}

function getFirebaseProjectId(): string {
  if (cachedProjectId !== null) return cachedProjectId;
  try {
    const raw = readFileSync(resolve(process.cwd(), 'firebase-applet-config.json'), 'utf8');
    const parsed = JSON.parse(raw) as { projectId?: string };
    cachedProjectId = typeof parsed.projectId === 'string' ? parsed.projectId.trim() : '';
  } catch {
    cachedProjectId = '';
  }
  return cachedProjectId;
}

async function fetchGooglePublicCerts(force = false): Promise<Record<string, string>> {
  if (!force && cachedCerts && Date.now() < cachedCerts.expiresAt) {
    return cachedCerts.certs;
  }
  const response = await fetch(GOOGLE_CERTS_URL, {
    method: 'GET',
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) {
    throw new Error(`Unable to fetch Firebase public certificates (${response.status}).`);
  }
  const certs = (await response.json()) as Record<string, string>;
  const cacheControl = response.headers.get('cache-control') || '';
  const maxAgeMatch = /max-age=(\d+)/i.exec(cacheControl);
  const maxAgeSec = maxAgeMatch ? Math.max(300, Math.min(86400, Number(maxAgeMatch[1]))) : 3600;
  cachedCerts = {
    certs,
    expiresAt: Date.now() + maxAgeSec * 1000,
  };
  return certs;
}

/**
 * Cryptographically verifies a Firebase ID token against Google's published X.509 certificates.
 * Requires no IAM roles or service-account keys, so it works on both Starter Tier and user-owned projects.
 */
export async function verifyFirebaseIdToken(token: string): Promise<VerifiedFirebaseUser> {
  const projectId = getFirebaseProjectId();
  if (!projectId) {
    throw new Error('Firebase projectId is not configured on the server.');
  }

  const decoded = jwt.decode(token, { complete: true });
  if (!decoded || typeof decoded !== 'object' || !decoded.header) {
    throw new Error('Invalid Firebase ID token.');
  }

  const header = decoded.header as JwtHeader;
  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    throw new Error('Invalid Firebase ID token header.');
  }

  let certs = await fetchGooglePublicCerts(false);
  let cert = certs[header.kid];
  if (!cert) {
    certs = await fetchGooglePublicCerts(true);
    cert = certs[header.kid];
  }
  if (!cert) {
    throw new Error('Unable to verify Firebase ID token signature key.');
  }

  const issuer = `https://securetoken.google.com/${projectId}`;
  const payload = jwt.verify(token, cert, {
    algorithms: ['RS256'],
    audience: projectId,
    issuer,
    clockTolerance: 300,
  }) as JwtPayload;

  const uid = typeof payload.sub === 'string' ? payload.sub.trim() : '';
  if (!uid || !SAFE_UID_RE.test(uid)) {
    throw new Error('Firebase ID token is missing a valid user ID.');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const authTime = typeof payload.auth_time === 'number' ? payload.auth_time : 0;
  if (!authTime || authTime > nowSec + 300) {
    throw new Error('Invalid Firebase ID token auth_time.');
  }

  return {
    uid,
    email: typeof payload.email === 'string' ? payload.email : '',
    emailVerified: Boolean(payload.email_verified),
    provider: 'firebase',
  };
}

function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    return token || null;
  }
  return null;
}

/**
 * Middleware enforcing verified Firebase Authentication on protected API endpoints.
 * When DATA_PROVIDER=mongodb, also accepts a valid backend-issued JWT as fallback.
 */
export async function requireFirebaseAuth(
  req: FirebaseAuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const token = extractBearerToken(req);
    const activeProvider = (process.env.DATA_PROVIDER || 'firebase').toLowerCase();

    if (token) {
      try {
        req.firebaseUser = await verifyFirebaseIdToken(token);
        next();
        return;
      } catch (err) {
        if (activeProvider === 'mongodb') {
          const mongoPayload = verifyAuthToken(token);
          if (mongoPayload?.sub && SAFE_UID_RE.test(mongoPayload.sub)) {
            req.firebaseUser = {
              uid: mongoPayload.sub,
              email: '',
              emailVerified: true,
              provider: 'mongodb',
            };
            next();
            return;
          }
        }
        res.status(401).json({
          error: 'Your session could not be verified. Please sign in again.',
          code: 'AUTH_INVALID',
        });
        void err;
        return;
      }
    }

    if (activeProvider === 'mongodb') {
      const cookieToken = req.cookies?.clicksy_token;
      if (typeof cookieToken === 'string' && cookieToken) {
        const mongoPayload = verifyAuthToken(cookieToken);
        if (mongoPayload?.sub && SAFE_UID_RE.test(mongoPayload.sub)) {
          req.firebaseUser = {
            uid: mongoPayload.sub,
            email: '',
            emailVerified: true,
            provider: 'mongodb',
          };
          next();
          return;
        }
      }
    }

    res.status(401).json({
      error: 'Authentication required. Please sign in to upload or manage media.',
      code: 'AUTH_REQUIRED',
    });
  } catch {
    res.status(401).json({
      error: 'Unable to verify authentication right now.',
      code: 'AUTH_ERROR',
    });
  }
}
