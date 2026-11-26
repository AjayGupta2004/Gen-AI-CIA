import pino from 'pino';
import { env, isProd } from '../config';

export const logger = pino({
  level: env.NODE_ENV === 'test' ? 'silent' : isProd ? 'info' : 'debug',
  redact: ['req.headers.authorization', 'headers.authorization', '*.secret', '*.refresh_token'],
});
