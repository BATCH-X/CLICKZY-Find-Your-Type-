import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { connectDatabase, getDatabaseState } from './server/config/db.ts';
import {
  env,
  getTurnConfigSummary,
  isCloudinaryConfigured,
  isGeminiConfigured,
  isGiphyConfigured,
  isOriginAllowed,
  isRecaptchaServerConfigured,
  isRecaptchaSiteConfigured,
  isTenorConfigured,
} from './server/config/env.ts';
import { verifyMutationOrigin } from './server/middleware/auth.ts';
import { errorHandler } from './server/middleware/errorHandler.ts';
import authRoutes from './server/routes/authRoutes.ts';
import callRoutes from './server/routes/callRoutes.ts';
import captchaRoutes from './server/routes/captchaRoutes.ts';
import chatAssistRoutes from './server/routes/chatAssistRoutes.ts';
import discoveryRoutes from './server/routes/discoveryRoutes.ts';
import mediaSearchRoutes from './server/routes/mediaSearchRoutes.ts';
import messageRoutes from './server/routes/messageRoutes.ts';
import migrationRoutes from './server/routes/migrationRoutes.ts';
import notificationRoutes from './server/routes/notificationRoutes.ts';
import postRoutes from './server/routes/postRoutes.ts';
import servicesVerifyRoutes from './server/routes/servicesVerifyRoutes.ts';
import storageRoutes from './server/routes/storageRoutes.ts';
import userRoutes from './server/routes/userRoutes.ts';
import { initSocketServer } from './server/sockets/index.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const activeDataProvider = (process.env.DATA_PROVIDER || 'firebase').toLowerCase() === 'mongodb' ? 'mongodb' : 'firebase';

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);

  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
      crossOriginOpenerPolicy: false,
      crossOriginResourcePolicy: false,
      frameguard: false,
    })
  );

  app.use('/api', (req, res, next) => {
    const hostHeader = (req.headers['x-forwarded-host'] as string) || req.headers.host;
    cors({
      origin: (origin, callback) => {
        if (isOriginAllowed(origin, hostHeader)) {
          callback(null, true);
          return;
        }
        callback(new Error('Origin not allowed by CORS policy.'));
      },
      credentials: true,
      allowedHeaders: [
        'Content-Type',
        'Authorization',
        'X-Requested-With',
        'X-Captcha-Token',
        'X-Captcha-Action',
        'X-Firebase-AppCheck',
      ],
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    })(req, res, next);
  });

  app.use(cookieParser());
  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    const db = getDatabaseState();
    const isFirebase = activeDataProvider === 'firebase';
    const turn = getTurnConfigSummary();

    res.json({
      status: 'ok',
      service: 'TWIBE API',
      dataProvider: activeDataProvider,
      database: isFirebase ? 'firebase-active' : db.status,
      databaseMessage: isFirebase
        ? 'Using Google Cloud Firestore (Firebase) as the active database layer.'
        : db.message,
      cloudinary: isCloudinaryConfigured,
      services: {
        cloudinaryConfigured: isCloudinaryConfigured,
        geminiConfigured: isGeminiConfigured,
        giphyConfigured: isGiphyConfigured,
        tenorConfigured: isTenorConfigured,
        recaptchaConfigured: isRecaptchaSiteConfigured,
        recaptchaServerConfigured: isRecaptchaServerConfigured,
        turnConfigured: turn.mode !== 'stun-only',
        turnMode: turn.mode,
        turnStatus: turn.status,
      },
      mongoMigrationReady: true,
      environment: env.nodeEnv,
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api', verifyMutationOrigin);
  app.use('/api/security/captcha', captchaRoutes);
  app.use('/api/storage', storageRoutes);
  app.use('/api/services', servicesVerifyRoutes);
  app.use('/api/migration', migrationRoutes);
  app.use('/api/auth', authRoutes);
  app.use('/api/calls', callRoutes);
  app.use('/api/chat-assist', chatAssistRoutes);
  app.use('/api/discovery', discoveryRoutes);
  app.use('/api/media', mediaSearchRoutes);
  app.use('/api/users', userRoutes);
  app.use('/api/posts', postRoutes);
  app.use('/api/messages', messageRoutes);
  app.use('/api/notifications', notificationRoutes);

  app.use('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  app.use(errorHandler);

  initSocketServer(httpServer);

  // Only attempt MongoDB Atlas connection when explicitly switched to DATA_PROVIDER=mongodb
  if (activeDataProvider === 'mongodb') {
    await connectDatabase();
  } else {
    console.log('[TWIBE] Active data provider: Firebase (Firestore). MongoDB Atlas adapter standing by for future migration.');
  }

  const distDir = path.resolve(__dirname, 'dist');
  const isProd = env.isProduction && fs.existsSync(distDir);

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, ws: false, hmr: false },
      appType: 'spa',
    });

    // Vite 8 still injects /@vite/client with a fallback port 24678 WebSocket auto-connect
    // even when hmr/ws are false. Neutralize only that auto-connect call while preserving
    // all client exports (updateStyle, removeStyle, createHotContext, injectQuery, ErrorOverlay).
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result?.code) {
          next();
          return;
        }
        const patched = result.code.replace(
          'transport.connect(createHMRHandler(handleMessage));',
          '/* Vite HMR WebSocket disabled in preview */'
        );
        res
          .status(200)
          .set({
            'Content-Type': 'application/javascript; charset=utf-8',
            'Cache-Control': 'no-store',
          })
          .send(patched);
      } catch (err) {
        next(err);
      }
    });

    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(env.port, '0.0.0.0', () => {
    console.log(`[TWIBE] Server listening on port ${env.port}`);
  });
}

startServer().catch((err) => {
  console.error('[TWIBE] Fatal startup error:', err);
  process.exit(1);
});
