import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { connectDatabase, getDatabaseState } from './server/config/db.ts';
import { env, isCloudinaryConfigured, isOriginAllowed } from './server/config/env.ts';
import { verifyMutationOrigin } from './server/middleware/auth.ts';
import { errorHandler } from './server/middleware/errorHandler.ts';
import authRoutes from './server/routes/authRoutes.ts';
import discoveryRoutes from './server/routes/discoveryRoutes.ts';
import messageRoutes from './server/routes/messageRoutes.ts';
import migrationRoutes from './server/routes/migrationRoutes.ts';
import notificationRoutes from './server/routes/notificationRoutes.ts';
import postRoutes from './server/routes/postRoutes.ts';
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
      frameguard: false,
    })
  );

  app.use(
    cors({
      origin: (origin, callback) => {
        if (isOriginAllowed(origin)) {
          callback(null, true);
          return;
        }
        callback(new Error('Origin not allowed by CORS policy.'));
      },
      credentials: true,
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    })
  );

  app.use(cookieParser());
  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    const db = getDatabaseState();
    const isFirebase = activeDataProvider === 'firebase';
    res.json({
      status: 'ok',
      service: 'CLICKSY API',
      dataProvider: activeDataProvider,
      database: isFirebase ? 'firebase-active' : db.status,
      databaseMessage: isFirebase
        ? 'Using Google Cloud Firestore (Firebase) as the active database layer.'
        : db.message,
      cloudinary: isCloudinaryConfigured,
      mongoMigrationReady: true,
      environment: env.nodeEnv,
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api', verifyMutationOrigin);
  app.use('/api/storage', storageRoutes);
  app.use('/api/migration', migrationRoutes);
  app.use('/api/auth', authRoutes);
  app.use('/api/discovery', discoveryRoutes);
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
    console.log('[CLICKSY] Active data provider: Firebase (Firestore). MongoDB Atlas adapter standing by for future migration.');
  }

  const distDir = path.resolve(__dirname, 'dist');
  const isProd = env.isProduction && fs.existsSync(distDir);

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(env.port, '0.0.0.0', () => {
    console.log(`[CLICKSY] Server listening on port ${env.port}`);
  });
}

startServer().catch((err) => {
  console.error('[CLICKSY] Fatal startup error:', err);
  process.exit(1);
});
