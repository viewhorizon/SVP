import type { NextFunction, Request, Response } from 'express';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { applicationDefault, cert, getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';

export type AuthProvider = 'firebase' | 'supabase';

export type AuthUser = {
  uid: string;
  firebaseUid?: string;
  email?: string;
  emailVerified?: boolean;
  admin?: boolean;
};

export type FirebaseIdentity = {
  provider: 'firebase';
  uid: string;
  email?: string;
  emailVerified: boolean;
  admin: boolean;
};

export type SupabaseIdentity = {
  provider: 'supabase';
  uid: string;
  email?: string;
  emailVerified: boolean;
  admin: false;
};

export type AuthIdentity = FirebaseIdentity | SupabaseIdentity;

export type AuthenticatedRequest = Request & {
  user?: AuthUser;
  authIdentity?: AuthIdentity;
  firebaseUser?: FirebaseIdentity;
};

const DEMO_UID_FALLBACK = '11111111-1111-1111-1111-111111111111';
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const AUTH_MODE = String(process.env.AUTH_MODE ?? (IS_PRODUCTION ? 'firebase' : 'auto')).toLowerCase();
const ALLOW_INSECURE_FALLBACK =
  !IS_PRODUCTION && String(process.env.AUTH_INSECURE_FALLBACK ?? 'false').toLowerCase() === 'true';

function extractUidFromBearer(token: string): string {
  const cleaned = token.trim();
  if (!cleaned) return DEMO_UID_FALLBACK;
  if (cleaned.startsWith('dev:')) {
    const candidate = cleaned.slice(4).trim();
    return candidate || DEMO_UID_FALLBACK;
  }
  return cleaned;
}

type FirebaseServiceAccount = {
  projectId?: string;
  project_id?: string;
  clientEmail?: string;
  client_email?: string;
  privateKey?: string;
  private_key?: string;
};

function getFirebaseServiceAccount() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw) as FirebaseServiceAccount;
    const projectId = parsed.projectId ?? parsed.project_id ?? process.env.FIREBASE_PROJECT_ID;
    const clientEmail = parsed.clientEmail ?? parsed.client_email;
    const privateKey = parsed.privateKey ?? parsed.private_key;
    if (!projectId || !clientEmail || !privateKey) return null;

    return {
      projectId,
      clientEmail,
      privateKey: privateKey.replace(/\\n/g, '\n'),
    };
  } catch {
    return null;
  }
}

function getOrInitFirebaseApp() {
  if (getApps().length > 0) return getApp();

  const serviceAccount = getFirebaseServiceAccount();
  if (serviceAccount) {
    return initializeApp({
      credential: cert(serviceAccount),
      projectId: serviceAccount.projectId,
    });
  }

  return initializeApp({
    credential: applicationDefault(),
    projectId: process.env.FIREBASE_PROJECT_ID,
  });
}

export function getFirebaseAdminAuth() {
  return getAuth(getOrInitFirebaseApp());
}

export async function verifyFirebaseToken(token: string): Promise<FirebaseIdentity> {
  const decoded: DecodedIdToken = await getFirebaseAdminAuth().verifyIdToken(token, true);
  return {
    provider: 'firebase',
    uid: decoded.uid,
    email: decoded.email,
    emailVerified: decoded.email_verified === true,
    admin: (decoded as DecodedIdToken & { admin?: unknown }).admin === true,
  };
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
    admin: false,
  };
}

export function authProviderFromHeader(value: string | string[] | undefined): AuthProvider {
  const header = Array.isArray(value) ? value[0] : value;
  return header?.trim().toLowerCase() === 'supabase' ? 'supabase' : 'firebase';
}

export function verifyAuthToken(token: string, provider: AuthProvider): Promise<AuthIdentity> {
  return provider === 'supabase' ? verifySupabaseToken(token) : verifyFirebaseToken(token);
}

export async function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Token no proporcionado' });
  }

  const token = authHeader.slice(7).trim();
  if (!IS_PRODUCTION && AUTH_MODE !== 'firebase' && token.startsWith('dev:')) {
    req.user = { uid: extractUidFromBearer(token) };
    return next();
  }

  if (req.user?.uid) {
    if (req.user.emailVerified === false) {
      return res.status(403).json({ error: 'Verifica tu correo antes de continuar' });
    }
    return next();
  }

  try {
    const provider = authProviderFromHeader(req.headers['x-auth-provider']);
    const verified = await verifyAuthToken(token, provider);
    if (!verified.emailVerified) {
      return res.status(403).json({ error: 'Verifica tu correo antes de continuar' });
    }
    return res.status(403).json({ error: 'Completa el registro de perfil antes de continuar' });
  } catch {
    if (ALLOW_INSECURE_FALLBACK) {
      req.user = { uid: extractUidFromBearer(token) };
      return next();
    }
    return res.status(401).json({ error: 'Token inválido o no verificado' });
  }
}

export function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  if (req.user?.admin !== true) {
    return res.status(403).json({ error: 'Se requiere rol de administrador' });
  }
  return next();
}
