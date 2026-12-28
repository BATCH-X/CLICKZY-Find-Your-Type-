import type { NextFunction, Request, Response } from 'express';
import mongoose from 'mongoose';
import { getDatabaseState } from '../config/db.ts';
import { isOriginAllowed } from '../config/env.ts';
import { User, type IUser } from '../models/index.ts';
import { extractTokenFromRequest, verifyAuthToken } from '../utils/auth.ts';

export interface AuthRequest extends Request {
  user?: IUser;
  userId?: string;
}

export function requireDb(_req: Request, res: Response, next: NextFunction): void {
  const db = getDatabaseState();
  if (!db.ready) {
    res.status(503).json({
      error: db.message,
      code: db.status === 'unconfigured' ? 'DB_NOT_CONFIGURED' : 'DB_UNAVAILABLE',
    });
    return;
  }
  next();
}

export function verifyMutationOrigin(req: Request, res: Response, next: NextFunction): void {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    next();
    return;
  }

  const hasBearer = typeof req.headers.authorization === 'string' && req.headers.authorization.startsWith('Bearer ');
  if (hasBearer) {
    next();
    return;
  }

  const customHeader = req.headers['x-requested-with'];
  if (typeof customHeader === 'string' && customHeader.toLowerCase() === 'clicksy') {
    next();
    return;
  }

  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] as string) || req.headers.host;
  if (origin && isOriginAllowed(origin, host)) {
    next();
    return;
  }

  res.status(403).json({ error: 'Request origin could not be verified.' });
}

export async function requireAuth(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    const token = extractTokenFromRequest(req);
    if (!token) {
      res.status(401).json({ error: 'Please sign in to continue.' });
      return;
    }

    const payload = verifyAuthToken(token);
    if (!payload || !mongoose.isValidObjectId(payload.sub)) {
      res.status(401).json({ error: 'Your session has expired. Please sign in again.' });
      return;
    }

    const user = await User.findById(payload.sub);
    if (!user) {
      res.status(401).json({ error: 'Account not found. Please sign in again.' });
      return;
    }

    req.user = user;
    req.userId = String(user._id);
    next();
  } catch (err) {
    next(err);
  }
}

export async function optionalAuth(req: AuthRequest, _res: Response, next: NextFunction): Promise<void> {
  try {
    const token = extractTokenFromRequest(req);
    if (!token) {
      next();
      return;
    }
    const payload = verifyAuthToken(token);
    if (!payload || !mongoose.isValidObjectId(payload.sub)) {
      next();
      return;
    }
    const db = getDatabaseState();
    if (!db.ready) {
      next();
      return;
    }
    const user = await User.findById(payload.sub);
    if (user) {
      req.user = user;
      req.userId = String(user._id);
    }
    next();
  } catch {
    next();
  }
}
