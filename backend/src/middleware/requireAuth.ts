import type { NextFunction, Request, Response } from 'express';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export type AuthUser = {
  uid: string;
  email?: string;
  emailVerified?: boolean;
  admin?: boolean;
};

export type SupabaseIdentity = {
  provider: 'supabase';
  uid: string;
  email?: string;
  emailVerified: boolean;
};

export type AuthIdentity = SupabaseIdentity;

export type AuthenticatedRequest = Request & {
  user?: AuthUser;
  authIdentity?: AuthIdentity;
};

const DEMO_UID_FALLBACK = '11111111-1111-1111-1111-111111111111';
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

function extractUidFromBearer(token: string): string {
  const cleaned = token.trim();
  if (!cleaned) return DEMO_UID_FALLBACK;
  if (cleaned.startsWith('dev:')) {
    const candidate = cleaned.slice(4).trim();
    return candidate || DEMO_UID_FALLBACK;
  }
  return cleaned;
}

let supabaseAuthClient: SupabaseClient | null = null;

function getSupabaseAuthClient() {
  if (supabaseAuthClient) return supabaseAuthClient;

  const url = process.env.SUPABASE_URL;
  const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.SUPABASE_ANON_KEY;
  if (!url || !publishableKey) throw new Error('Supabase Auth server configuration is missing');

  supabaseAuthClient = createClient(url, publishableKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
  return supabaseAuthClient;
}

export async function verifySupabaseToken(token: string): Promise<SupabaseIdentity> {
  const { data, error } = await getSupabaseAuthClient().auth.getUser(token);
  const user = data.user;
  if (error || !user || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(user.id)) {
    throw new Error('Invalid Supabase identity');
  }

  return {
    provider: 'supabase',
    uid: user.id,
    email: user.email,
    emailVerified: Boolean(user.email_confirmed_at || user.confirmed_at),
  };
}

export async function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Token no proporcionado' });
  }

  const token = authHeader.slice(7).trim();
  if (!IS_PRODUCTION && token.startsWith('dev:')) {
    req.user = { uid: extractUidFromBearer(token) };
    return next();
  }

  // hydrateSupabaseProfile sets req.user only after the Supabase identity matches an spv_users row.
  if (req.user?.uid) {
    if (req.user.emailVerified === false) {
      return res.status(403).json({ error: 'Verifica tu correo antes de continuar' });
    }
    return next();
  }

  try {
    const identity = await verifySupabaseToken(token);
    if (!identity.emailVerified) {
      return res.status(403).json({ error: 'Verifica tu correo antes de continuar' });
    }
    return res.status(403).json({ error: 'Completa el registro de perfil antes de continuar' });
  } catch {
    return res.status(401).json({ error: 'Token inválido o no verificado' });
  }
}

export function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  if (req.user?.admin !== true) {
    return res.status(403).json({ error: 'Se requiere rol de administrador' });
  }
  return next();
}

export type { Request as ExpressRequest };
