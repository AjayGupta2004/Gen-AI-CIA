import { waitUntil } from '@vercel/functions';
import { logger } from './logger';

/** Run work after the response is sent. Keeps the function alive on Vercel, plain fire-and-forget elsewhere. */
export function background(work: PromiseLike<unknown>): void {
  const safe = Promise.resolve(work).catch((err) => logger.error({ err }, 'background task failed'));
  try {
    waitUntil(safe);
  } catch {
    /* not running on Vercel */
  }
}
