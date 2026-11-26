import { Router } from 'express';
import { APP_VERSION, env } from '../config';
import { admin } from '../lib/supabase';
import { buildDocument } from '../openapi';
import { completeConnection, syncUser } from '../lib/calendar';
import { background } from '../lib/background';
import { logger } from '../lib/logger';

/** Unauthenticated routes: health, API docs, and the Google OAuth redirect target. */
export const publicRoutes = Router();

publicRoutes.get('/api/health', async (req, res) => {
  const body: Record<string, unknown> = { status: 'ok', version: APP_VERSION, time: new Date().toISOString() };
  if (req.query.deep === '1') {
    const { error } = await admin.from('profiles').select('id', { head: true, count: 'exact' }).limit(1);
    body.database = error ? 'unreachable' : 'ok';
    if (error) return void res.status(503).json({ ...body, status: 'degraded' });
  }
  res.json(body);
});

publicRoutes.get('/api/openapi.json', (_req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.json(buildDocument());
});

const SWAGGER = 'https://cdn.jsdelivr.net/npm/swagger-ui-dist@5.17.14';
const docsHtml = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Study Planner API</title><link rel="stylesheet" href="${SWAGGER}/swagger-ui.css"></head>
<body><div id="swagger-ui"></div>
<script src="${SWAGGER}/swagger-ui-bundle.js"></script>
<script>window.ui = SwaggerUIBundle({ url: '/api/openapi.json', dom_id: '#swagger-ui', deepLinking: true, persistAuthorization: true, tryItOutEnabled: true });</script>
</body></html>`;

const serveDocs = (_req: unknown, res: import('express').Response) => {
  res.setHeader('Content-Security-Policy',
    `default-src 'none'; script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; img-src 'self' data: https:; font-src https://cdn.jsdelivr.net data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'`);
  res.type('html').send(docsHtml);
};
publicRoutes.get('/docs', serveDocs);
publicRoutes.get('/api/docs', serveDocs);

publicRoutes.get('/api/v1/calendar/callback', async (req, res) => {
  const back = (status: string) => res.redirect(`${env.APP_URL}/settings?calendar=${status}`);
  if (typeof req.query.error === 'string') return back('denied');
  const { code, state } = req.query;
  if (typeof code !== 'string' || typeof state !== 'string') return back('error');
  try {
    const userId = await completeConnection(code, state);
    background(syncUser(userId));
    back('connected');
  } catch (err) {
    logger.warn({ err }, 'calendar callback failed');
    back('error');
  }
});
