import './types';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { requestId, requestLog, serverTiming } from './middleware/misc';
import { errorHandler, notFoundHandler } from './lib/errors';
import { byIp, rateLimit } from './lib/ratelimit';
import { publicRoutes } from './routes/public';
import { internal } from './routes/internal';
import { v1 } from './routes/index';

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use(requestId);
app.use(serverTiming);
app.use(requestLog);
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
// Auth is header-based (Bearer tokens, no cookies), so any origin may call the API without credentials.
app.use(cors({
  origin: '*',
  methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key', 'X-Request-Id'],
  exposedHeaders: ['X-Request-Id', 'Server-Timing', 'RateLimit-Limit', 'RateLimit-Remaining', 'RateLimit-Reset', 'Retry-After', 'Idempotent-Replay'],
  maxAge: 600,
}));
app.use(express.json({ limit: '256kb' }));

app.use(publicRoutes);
app.use('/api/internal/cron', internal);
app.use('/api/v1', v1);
app.use('/api', rateLimit('api-misc', 60, 60, byIp), notFoundHandler);
app.use(notFoundHandler);
app.use(errorHandler);

export default app;
