import type { SupabaseClient } from '@supabase/supabase-js';

export interface AuthContext {
  userId: string;
  via: 'jwt' | 'api_key';
  scopes: string[] | '*';
  keyId?: string;
  email?: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      id: string;
      auth: AuthContext;
      db: SupabaseClient;
    }
  }
}

export type Row = Record<string, any>;
