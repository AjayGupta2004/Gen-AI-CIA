import { Router } from 'express';
import { authenticate } from '../middleware/auth';
import { idempotency } from '../middleware/misc';
import { byIp, byPrincipal, rateLimit } from '../lib/ratelimit';
import { mountResources } from './resources';
import { me } from './me';
import { academics } from './academics';
import { plans } from './plans';
import { ai } from './ai';
import { aiSetup } from './aiSetup';
import { aiAssistant } from './aiAssistant';
import { analytics } from './analytics';
import { dashboard } from './dashboard';
import { apiKeys } from './apiKeys';
import { webhooks } from './webhooks';
import { calendar } from './calendar';

export const v1 = Router();

v1.use(rateLimit('v1-ip', 300, 60, byIp)); // also throttles key-guessing before authentication
v1.use(authenticate);
v1.use(rateLimit('v1', 120, 60, byPrincipal));
v1.use(idempotency);

v1.use('/me', me);
v1.use('/analytics', analytics);
v1.use('/dashboard', dashboard);
v1.use('/api-keys', apiKeys);
v1.use('/webhooks', webhooks);
v1.use('/calendar', calendar);
v1.use('/plans', plans); // custom handlers first (generate, get with items)
v1.use(academics);
v1.use(aiSetup);
v1.use(aiAssistant);
v1.use(ai);
mountResources(v1);
