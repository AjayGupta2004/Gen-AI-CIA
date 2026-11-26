import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { env } from '../config';

const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };

/** Service-role client. Bypasses RLS: every query MUST be scoped by user_id in code. */
export const admin: SupabaseClient = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, options);

/** Client acting as the signed-in user. Row Level Security applies. */
export const userClient = (jwt: string): SupabaseClient =>
  createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, {
    ...options,
    global: { headers: { Authorization: `Bearer ${jwt}` } },
  });
