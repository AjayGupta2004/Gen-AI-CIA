import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import { logger } from './logger';

export class AppError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
    public headers?: Record<string, string>,
  ) {
    super(message);
  }
}

export const Errors = {
  badRequest: (m = 'Bad request', d?: unknown) => new AppError(400, 'bad_request', m, d),
  unauthorized: (m = 'Authentication required', code = 'unauthorized') =>
    new AppError(401, code, m, undefined, { 'WWW-Authenticate': 'Bearer' }),
  forbidden: (m = 'Forbidden', code = 'forbidden') => new AppError(403, code, m),
  notFound: (what = 'Resource') => new AppError(404, 'not_found', `${what} not found`),
  conflict: (m: string, d?: unknown) => new AppError(409, 'conflict', m, d),
  unprocessable: (m: string, d?: unknown, code = 'validation_error') => new AppError(422, code, m, d),
  tooMany: (retryAfter: number, m = 'Rate limit exceeded', code = 'rate_limited') =>
    new AppError(429, code, m, undefined, { 'Retry-After': String(Math.max(1, retryAfter)) }),
  upstream: (m: string, code = 'upstream_error') => new AppError(502, code, m),
  internal: (m = 'Internal server error') => new AppError(500, 'internal_error', m),
};

/** Map a Postgres / PostgREST error to an AppError. */
export function fromPg(err: { code?: string; message: string; details?: string | null }): AppError {
  switch (err.code) {
    case '23505':
      return Errors.conflict('A record with these values already exists');
    case '23503':
      return Errors.unprocessable('Referenced record does not exist', undefined, 'invalid_reference');
    case '23514':
    case '22P02':
    case '22007':
    case '22008':
      return Errors.unprocessable('A value is out of range or has the wrong format');
    case 'PGRST116':
      return Errors.notFound();
    case '42501':
      return Errors.forbidden('Not allowed to access this record');
    default:
      logger.error({ pg: err }, 'database error');
      return Errors.internal('Database error');
  }
}

/** Unwraps a Supabase result: throws the mapped error, or 404 when no row came back. */
export function must<T = any>(res: { data: any; error: any }): T {
  if (res.error) throw fromPg(res.error);
  if (res.data === null || res.data === undefined) throw Errors.notFound();
  return res.data as T;
}

export function check(res: { error: any }): void {
  if (res.error) throw fromPg(res.error);
}

export const notFoundHandler: RequestHandler = (_req, _res, next) => next(Errors.notFound('Route'));

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  const request_id = req.id;
  let status = 500;
  let code = 'internal_error';
  let message = 'Internal server error';
  let details: unknown;

  if (err instanceof ZodError) {
    status = 422;
    code = 'validation_error';
    message = 'Request validation failed';
    details = err.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
  } else if (err instanceof AppError) {
    ({ status, code, message, details } = err);
    if (err.headers) for (const [k, v] of Object.entries(err.headers)) res.setHeader(k, v);
  } else if (err?.type === 'entity.parse.failed') {
    status = 400;
    code = 'invalid_json';
    message = 'Request body is not valid JSON';
  } else if (err?.type === 'entity.too.large') {
    status = 413;
    code = 'payload_too_large';
    message = 'Request body is too large';
  } else {
    logger.error({ err, request_id, path: req.path }, 'unhandled error');
  }

  if (res.headersSent) return;
  res.status(status).json({ error: { code, message, ...(details ? { details } : {}), request_id } });
};
