import { Router } from 'express';
import { z } from 'zod';
import { admin } from '../lib/supabase';
import { requireJwt, requireScope } from '../middleware/auth';
import { Errors } from '../lib/errors';
import { isValidTimeZone } from '../lib/time';
import { disconnect } from '../lib/calendar';
import { doc } from '../openapi';

export const me = Router();

const patch = z.object({
  full_name: z.string().max(80).nullable(),
  timezone: z.string().refine(isValidTimeZone, 'Unknown IANA time zone, for example Asia/Kolkata'),
  daily_goal_minutes: z.number().int().min(15).max(960),
  session_minutes: z.number().int().min(15).max(180),
  break_minutes: z.number().int().min(0).max(60),
}).partial().strict();

me.get('/', requireScope('courses:read'), async (req, res) => {
  const uid = req.auth.userId;
  let { data } = await req.db.from('profiles').select('*').eq('id', uid).maybeSingle();
  if (!data) {
    const created = await admin.from('profiles').upsert({ id: uid, full_name: req.auth.email?.split('@')[0] ?? null }, { onConflict: 'id' }).select('*').single();
    if (created.error) throw Errors.internal();
    data = created.data;
  }
  res.json({ data: { ...data, email: req.auth.email ?? null } });
});
doc({ method: 'get', path: '/me', tag: 'Account', summary: 'Get the current profile', scope: 'courses:read' });

me.patch('/', requireJwt, async (req, res) => {
  const body = patch.parse(req.body);
  if (Object.keys(body).length === 0) throw Errors.unprocessable('Provide at least one field to update');
  const { data, error } = await admin.from('profiles').update(body).eq('id', req.auth.userId).select('*').single();
  if (error) throw Errors.internal();
  res.json({ data });
});
doc({ method: 'patch', path: '/me', tag: 'Account', summary: 'Update profile settings', jwtOnly: true, body: patch });

const del = z.object({ confirm: z.literal('DELETE') });
me.delete('/', requireJwt, async (req, res) => {
  del.parse(req.body);
  await disconnect(req.auth.userId, true).catch(() => undefined);
  const { error } = await admin.auth.admin.deleteUser(req.auth.userId);
  if (error) throw Errors.internal('Could not delete the account');
  res.status(204).end();
});
doc({ method: 'delete', path: '/me', tag: 'Account', summary: 'Permanently delete the account and all data', jwtOnly: true, body: del, status: 204 });

