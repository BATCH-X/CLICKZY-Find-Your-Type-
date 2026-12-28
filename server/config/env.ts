import crypto from 'crypto';
import dotenv from 'dotenv';

dotenv.config();

const fallbackJwtSecret = crypto.randomBytes(32).toString('hex');

export const env = {
  port: Number(process.env.PORT || 3000),
  nodeEnv: process.env.NODE_ENV || 'development',
  isProduction: process.env.NODE_ENV === 'production',
  mongodbUri: (process.env.MONGODB_URI || '').trim(),
  jwtSecret: (process.env.JWT_SECRET || '').trim() || fallbackJwtSecret,
  usingEphemeralJwtSecret: !(process.env.JWT_SECRET || '').trim(),
  clientUrl: (process.env.CLIENT_URL || '').trim(),
  appUrl: (process.env.APP_URL || '').trim(),
  cloudinary: {
    cloudName: (process.env.CLOUDINARY_CLOUD_NAME || '').trim(),
    apiKey: (process.env.CLOUDINARY_API_KEY || '').trim(),
    apiSecret: (process.env.CLOUDINARY_API_SECRET || '').trim(),
  },
};

export const isCloudinaryConfigured = Boolean(
  env.cloudinary.cloudName && env.cloudinary.apiKey && env.cloudinary.apiSecret
);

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
    if (hostHeader && originUrl.host === hostHeader) {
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
