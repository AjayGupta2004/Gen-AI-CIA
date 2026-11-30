import { Router, type Request } from 'express';
import { z } from 'zod';
import { requireScope } from '../middleware/auth';
import { Errors, fromPg, must } from '../lib/errors';
import { emitEvent, type WebhookEvent } from '../lib/webhooks';
import { Meta, doc } from '../openapi';
import type { Row } from '../types';

type Method = 'list' | 'get' | 'create' | 'update' | 'delete';

export interface ResourceConfig {
  path: string;
  table: string;
  tag: string;
  group: string; // API-key scope group: "<group>:read" / "<group>:write"
  schema: z.ZodObject<any>;
  methods?: Method[];
  filters?: string[];
  range?: { column: string }; // enables ?from= and ?to=
  /** column -> table: referenced rows must belong to the same user */
  fk?: Record<string, string>;
  validate?: (req: Request, body: Row, prev?: Row) => Promise<void> | void;
  prepareCreate?: (body: Row) => Row;
  prepareUpdate?: (patch: Row, prev: Row) => Row;
  /** Side effects that must stay consistent with other features, run after a successful update. */
  afterUpdate?: (req: Request, prev: Row, next: Row) => Promise<void>;
  events?: { created?: WebhookEvent; updated?: (prev: Row, next: Row) => WebhookEvent | null; deleted?: WebhookEvent };
}

const uuid = z.string().uuid();
const idOf = (req: Request) => uuid.parse(req.params.id);
const encodeCursor = (r: Row) => Buffer.from(JSON.stringify([r.created_at, r.id])).toString('base64url');

function decodeCursor(raw: string): [string, string] {
  try {
    const [createdAt, id] = JSON.parse(Buffer.from(raw, 'base64url').toString());
    if (!/^[\w:.+\-TZ ]{10,40}$/.test(createdAt) || !uuid.safeParse(id).success) throw new Error();
    return [createdAt, id];
  } catch {
    throw Errors.badRequest('Invalid cursor');
  }
}

async function ensureRefs(req: Request, fk: Record<string, string> | undefined, body: Row) {
  for (const [col, table] of Object.entries(fk ?? {})) {
    const v = body[col];
    if (!v) continue;
    const { data } = await req.db.from(table).select('id').eq('id', v).eq('user_id', req.auth.userId).maybeSingle();
    if (!data) throw Errors.unprocessable('Referenced record not found', [{ path: col, message: `${col} does not reference one of your records` }], 'invalid_reference');
  }
}

export function resourceRouter(cfg: ResourceConfig): Router {
  const router = Router();
  const methods = cfg.methods ?? ['list', 'get', 'create', 'update', 'delete'];
  const t = cfg.table;
  const read = requireScope(`${cfg.group}:read`);
  const write = requireScope(`${cfg.group}:write`);
  const createSchema = cfg.schema.strict();
  const updateSchema = cfg.schema.partial().strict();
  const row = cfg.schema.extend({ id: uuid, created_at: z.string() });
  const base = `/${cfg.path}`;
  const filterShape = Object.fromEntries([
    ...(cfg.filters ?? []).map((f) => [f, z.string().optional()]),
    ...(cfg.range ? [['from', z.string().optional()], ['to', z.string().optional()]] : []),
    ['limit', z.number().int().min(1).max(100).optional()], ['cursor', z.string().optional()],
  ]);

  const fetchOwn = async (req: Request, id: string) =>
    must(await req.db.from(t).select('*').eq('id', id).eq('user_id', req.auth.userId).maybeSingle());

  if (methods.includes('list')) {
    router.get('/', read, async (req, res) => {
      const limit = Math.min(Math.max(parseInt(String(req.query.limit ?? '50'), 10) || 50, 1), 100);
      let q = req.db.from(t).select('*').eq('user_id', req.auth.userId);
      for (const f of cfg.filters ?? []) {
        const v = req.query[f];
        if (typeof v === 'string' && v && v.length <= 100) q = q.eq(f, v);
      }
      if (cfg.range) {
        for (const [key, op] of [['from', 'gte'], ['to', 'lte']] as const) {
          const v = req.query[key];
          if (typeof v !== 'string' || !v) continue;
          if (!Number.isFinite(Date.parse(v))) throw Errors.badRequest(`"${key}" must be an ISO date or timestamp`);
          q = q[op](cfg.range.column, v);
        }
      }
      if (typeof req.query.cursor === 'string' && req.query.cursor) {
        const [c, id] = decodeCursor(req.query.cursor);
        q = q.or(`created_at.lt.${c},and(created_at.eq.${c},id.lt.${id})`);
      }
      const { data, error } = await q.order('created_at', { ascending: false }).order('id', { ascending: false }).limit(limit + 1);
      if (error) throw fromPg(error);
      const rows = (data ?? []).slice(0, limit);
      const next = (data ?? []).length > limit ? encodeCursor(rows[rows.length - 1]!) : null;
      res.json({ data: rows, meta: { limit, next_cursor: next, has_more: next !== null } });
    });
    doc({ method: 'get', path: base, tag: cfg.tag, summary: `List ${cfg.path}`, scope: `${cfg.group}:read`, query: z.object(filterShape),
      response: z.object({ data: z.array(row), meta: Meta }) });
  }

  if (methods.includes('get')) {
    router.get('/:id', read, async (req, res) => {
      res.json({ data: await fetchOwn(req, idOf(req)) });
    });
    doc({ method: 'get', path: `${base}/:id`, tag: cfg.tag, summary: `Get one of ${cfg.path}`, scope: `${cfg.group}:read`, response: z.object({ data: row }) });
  }

  if (methods.includes('create')) {
    router.post('/', write, async (req, res) => {
      const body = createSchema.parse(req.body) as Row;
      await cfg.validate?.(req, body);
      await ensureRefs(req, cfg.fk, body);
      const payload = { ...(cfg.prepareCreate ? cfg.prepareCreate(body) : body), user_id: req.auth.userId };
      const { data, error } = await req.db.from(t).insert(payload).select('*').single();
      if (error) throw fromPg(error);
      if (cfg.events?.created) await emitEvent(req.auth.userId, cfg.events.created, data);
      res.status(201).json({ data });
    });
    doc({ method: 'post', path: base, tag: cfg.tag, summary: `Create ${cfg.path}`, scope: `${cfg.group}:write`, body: createSchema, response: z.object({ data: row }), status: 201 });
  }

  if (methods.includes('update')) {
    router.patch('/:id', write, async (req, res) => {
      const id = idOf(req);
      const prev = await fetchOwn(req, id);
      const patch = updateSchema.parse(req.body) as Row;
      if (Object.keys(patch).length === 0) throw Errors.unprocessable('Provide at least one field to update');
      await cfg.validate?.(req, patch, prev);
      await ensureRefs(req, cfg.fk, patch);
      const { data, error } = await req.db.from(t).update(cfg.prepareUpdate ? cfg.prepareUpdate(patch, prev) : patch)
        .eq('id', id).eq('user_id', req.auth.userId).select('*').single();
      if (error) throw fromPg(error);
      const evt = cfg.events?.updated?.(prev, data);
      if (evt) await emitEvent(req.auth.userId, evt, data);
      await cfg.afterUpdate?.(req, prev, data);
      res.json({ data });
    });
    doc({ method: 'patch', path: `${base}/:id`, tag: cfg.tag, summary: `Update one of ${cfg.path}`, scope: `${cfg.group}:write`, body: updateSchema, response: z.object({ data: row }) });
  }

  if (methods.includes('delete')) {
    router.delete('/:id', write, async (req, res) => {
      const id = idOf(req);
      const prev = await fetchOwn(req, id);
      const { error } = await req.db.from(t).delete().eq('id', id).eq('user_id', req.auth.userId);
      if (error) throw fromPg(error);
      if (cfg.events?.deleted) await emitEvent(req.auth.userId, cfg.events.deleted, prev);
      res.status(204).end();
    });
    doc({ method: 'delete', path: `${base}/:id`, tag: cfg.tag, summary: `Delete one of ${cfg.path}`, scope: `${cfg.group}:write`, status: 204 });
  }

  return router;
}
