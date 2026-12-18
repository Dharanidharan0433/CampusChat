import 'express-async-errors';
import fs from 'node:fs';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { allowedOrigins, env } from './config/env.js';
import { prisma } from './lib/prisma.js';
import { csrfProtection } from './middleware/csrf.js';
import { errorHandler } from './middleware/errorHandler.js';
import { announcementsRouter } from './routes/announcements.js';
import { authRouter } from './routes/auth.js';
import { bookmarksRouter } from './routes/bookmarks.js';
import { communitiesRouter } from './routes/communities.js';
import { contactsRouter } from './routes/contacts.js';
import { conversationsRouter } from './routes/conversations.js';
import { dashboardRouter } from './routes/dashboard.js';
import { doubtsRouter } from './routes/doubts.js';
import { eventsRouter } from './routes/events.js';
import { governanceRouter } from './routes/governance.js';
import { knowledgeRouter } from './routes/knowledge.js';
import { notesRouter } from './routes/notes.js';
import { notificationsRouter } from './routes/notifications.js';
import { resourcesRouter } from './routes/resources.js';
import { safetyRouter } from './routes/safety.js';
import { searchRouter } from './routes/search.js';
import { uploadsRouter } from './routes/uploads.js';
import { usersRouter } from './routes/users.js';

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);

  const s3ConnectOrigins: string[] = [];
  if (env.STORAGE_DRIVER === 's3' && env.S3_ENDPOINT) {
    try {
      s3ConnectOrigins.push(new URL(env.S3_ENDPOINT).origin);
    } catch {
      // Malformed S3_ENDPOINT is caught cleanly when storage is invoked
    }
  }

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
          mediaSrc: ["'self'", 'blob:', 'data:', 'https:'],
          connectSrc: ["'self'", 'ws:', 'wss:', 'blob:', ...allowedOrigins, ...s3ConnectOrigins],
          fontSrc: ["'self'", 'data:'],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
        },
      },
    }),
  );

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || allowedOrigins.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(new Error('Origin not allowed by CORS'));
      },
      credentials: true,
    }),
  );

  app.use(
    rateLimit({
      windowMs: 60 * 1000,
      limit: env.NODE_ENV === 'test' ? 2000 : 180,
      standardHeaders: 'draft-7',
      legacyHeaders: false,
    }),
  );

  app.use(cookieParser());
  app.use(express.json({ limit: '1mb' }));
  app.use(csrfProtection);

  app.get('/health', async (_req, res) => {
    await prisma.$queryRaw`SELECT 1`;
    res.json({
      status: 'ok',
      service: 'modern-chat-api',
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/v1/auth', authRouter);
  app.use('/api/v1/governance', governanceRouter);
  app.use('/api/v1/announcements', announcementsRouter);
  app.use('/api/v1/dashboard', dashboardRouter);
  app.use('/api/v1/users', usersRouter);
  app.use('/api/v1/contacts', contactsRouter);
  app.use('/api/v1/conversations', conversationsRouter);
  app.use('/api/v1/communities', communitiesRouter);
  app.use('/api/v1/bookmarks', bookmarksRouter);
  app.use('/api/v1/resources', resourcesRouter);
  app.use('/api/v1/knowledge', knowledgeRouter);
  app.use('/api/v1/doubts', doubtsRouter);
  app.use('/api/v1/events', eventsRouter);
  app.use('/api/v1/uploads', uploadsRouter);
  app.use('/api/v1/search', searchRouter);
  app.use('/api/v1/notifications', notificationsRouter);
  app.use('/api/v1', notesRouter);
  app.use('/api/v1', safetyRouter);

  // Single-origin production SPA serving (compiled React app)
  const webDistDir = path.resolve(process.cwd(), '../web/dist');
  const indexHtmlPath = path.join(webDistDir, 'index.html');
  if (env.SERVE_WEB_DIST && fs.existsSync(indexHtmlPath)) {
    app.use(
      express.static(webDistDir, {
        index: false,
        setHeaders: (res, filePath) => {
          if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      }),
    );
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/socket.io')) {
        next();
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.sendFile(indexHtmlPath);
    });
  }

  app.use((_req, res) => {
    res.status(404).json({
      error: { code: 'NOT_FOUND', message: 'Endpoint not found' },
    });
  });

  app.use(errorHandler);
  return app;
}
