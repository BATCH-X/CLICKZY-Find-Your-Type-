import crypto from 'node:crypto';
import rateLimit from 'express-rate-limit';
import { Router, type Response } from 'express';
import { env, getTurnConfigSummary } from '../config/env.ts';
import { requireFirebaseAuth, type FirebaseAuthRequest } from '../middleware/firebaseAuth.ts';

const router = Router();

const iceLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many ICE configuration requests. Please try again shortly.' },
});

const DEFAULT_STUN_SERVERS: RTCIceServer[] = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
];

/**
 * Returns WebRTC ICE server configuration (public STUN + optional server-side TURN relay).
 * Protected by verified Firebase Auth so TURN credentials are never exposed publicly.
 * Prefers ephemeral HMAC-SHA1 time-limited credentials (TURN_SHARED_SECRET) when configured.
 */
router.get('/ice-servers', iceLimiter, requireFirebaseAuth, (req: FirebaseAuthRequest, res: Response) => {
  const iceServers: RTCIceServer[] = [...DEFAULT_STUN_SERVERS];
  const turn = getTurnConfigSummary();
  const ttlSeconds = env.turn.ttlSeconds;

  let turnConfigured = false;
  let credentialType: 'temporary' | 'static' | 'none' = 'none';

  if (turn.status === 'ok_temporary') {
    const uid = req.firebaseUser?.uid || 'user';
    const expiryUnix = Math.floor(Date.now() / 1000) + ttlSeconds;
    const ephemeralUsername = `${expiryUnix}:${uid}`;
    const ephemeralCredential = crypto
      .createHmac('sha1', env.turn.sharedSecret)
      .update(ephemeralUsername)
      .digest('base64');

    iceServers.push({
      urls: turn.urls,
      username: ephemeralUsername,
      credential: ephemeralCredential,
    });
    turnConfigured = true;
    credentialType = 'temporary';
  } else if (turn.status === 'ok_static') {
    iceServers.push({
      urls: turn.urls,
      username: env.turn.username,
      credential: env.turn.credential,
    });
    turnConfigured = true;
    credentialType = 'static';
  } else if (turn.status === 'invalid_urls') {
    console.warn('[Calls] TURN_URLS contains no valid turn:/turns: entries; falling back to STUN.');
  } else if (turn.status === 'missing_credentials') {
    console.warn('[Calls] TURN_URLS is set without TURN_SHARED_SECRET or TURN_USERNAME/TURN_CREDENTIAL; falling back to STUN.');
  }

  res.setHeader('Cache-Control', credentialType === 'temporary' ? 'no-store' : 'private, max-age=300');
  res.json({
    iceServers,
    turnConfigured,
    turnStatus: turn.status,
    credentialType,
    ttlSeconds: credentialType === 'temporary' ? ttlSeconds : null,
  });
});

export default router;
