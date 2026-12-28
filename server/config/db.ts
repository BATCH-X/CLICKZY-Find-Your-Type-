import mongoose from 'mongoose';
import { env } from './env.ts';

export type DatabaseStatus = 'connected' | 'connecting' | 'unconfigured' | 'error';

let status: DatabaseStatus = env.mongodbUri ? 'connecting' : 'unconfigured';
let lastError = '';

mongoose.set('strictQuery', true);

mongoose.connection.on('connected', () => {
  status = 'connected';
  lastError = '';
});

mongoose.connection.on('error', (err) => {
  status = 'error';
  lastError = err instanceof Error ? err.message : 'MongoDB connection error';
});

mongoose.connection.on('disconnected', () => {
  if (env.mongodbUri && status !== 'error') {
    status = 'connecting';
  }
});

export async function connectDatabase(): Promise<void> {
  if (!env.mongodbUri) {
    status = 'unconfigured';
    console.warn('[CLICKSY] MONGODB_URI is not set. Database-backed routes will return HTTP 503 until configured.');
    return;
  }

  if (mongoose.connection.readyState === 1) {
    status = 'connected';
    return;
  }

  try {
    status = 'connecting';
    await mongoose.connect(env.mongodbUri, {
      serverSelectionTimeoutMS: 8000,
    });
    status = 'connected';
    console.log('[CLICKSY] Connected to MongoDB Atlas.');
  } catch (err) {
    status = 'error';
    lastError = err instanceof Error ? err.message : 'Unable to connect to MongoDB Atlas';
    console.error('[CLICKSY] MongoDB connection failed:', lastError);
  }
}

export function getDatabaseState(): { status: DatabaseStatus; ready: boolean; message: string } {
  if (!env.mongodbUri) {
    return {
      status: 'unconfigured',
      ready: false,
      message: 'MongoDB Atlas is not configured. Set MONGODB_URI in your environment variables.',
    };
  }
  if (mongoose.connection.readyState === 1) {
    return { status: 'connected', ready: true, message: 'Connected to MongoDB Atlas' };
  }
  if (status === 'error') {
    return { status: 'error', ready: false, message: lastError || 'MongoDB Atlas connection error' };
  }
  return { status: 'connecting', ready: false, message: 'Connecting to MongoDB Atlas...' };
}
