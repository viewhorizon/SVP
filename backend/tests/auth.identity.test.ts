import type { NextFunction, Response } from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppDatabase } from '../src/db/pool';
import { AuthService } from '../src/auth.service';
import {
  requireAdmin,
  requireAuth,
  verifyFirebaseToken,
  verifySupabaseToken,
  type AuthenticatedRequest,
} from '../src/middleware/requireAuth';

const authMocks = vi.hoisted(() => ({
  firebaseVerifyIdToken: vi.fn(),
  supabaseGetUser: vi.fn(),
}));

vi.mock('firebase-admin/app', () => ({
  applicationDefault: vi.fn(),
  cert: vi.fn(),
  getApp: vi.fn(() => ({})),
  getApps: vi.fn(() => [{}]),
  initializeApp: vi.fn(),
}));

vi.mock('firebase-admin/auth', () => ({
  getAuth: vi.fn(() => ({ verifyIdToken: authMocks.firebaseVerifyIdToken })),
}));

vi.mock('@supabase/supabase-js', () => ({
  createClient: vi.fn(() => ({ auth: { getUser: authMocks.supabaseGetUser } })),
}));

const SUPABASE_UID = '8ddf4e30-1735-4a9c-9e8a-974ed7543aa1';
const FIREBASE_PROFILE_ID = '11111111-1111-4111-8111-111111111111';
const VERIFIED_EMAIL = 'member@example.com';

function profileRow(id = FIREBASE_PROFILE_ID) {
  return {
    id,
    username: 'member',
    name: 'Member One',
    email: VERIFIED_EMAIL,
    business_name: 'Member Shop',
    origin_type: 'business',
    origin_value: 'Member Shop',
    work_performed: 'Operations',
    points_balance: 0,
  };
}

function createDatabase(results: Array<{ rows: unknown[] }>) {
  const execute = vi.fn(async () => results.shift() ?? { rows: [] });
  return { database: { execute } as unknown as AppDatabase, execute };
}

function responseMocks() {
  const status = vi.fn().mockReturnThis();
  const json = vi.fn();
  return { response: { status, json } as unknown as Response, status, json };
}

describe('Firebase and Supabase identity providers', () => {
  beforeEach(() => {
    authMocks.firebaseVerifyIdToken.mockReset();
    authMocks.supabaseGetUser.mockReset();
    process.env.SUPABASE_URL = 'https://supabase.example.test';
    process.env.SUPABASE_PUBLISHABLE_KEY = 'test-publishable-key';
  });

  afterEach(() => {
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_PUBLISHABLE_KEY;
  });

  it('verifies Firebase tokens and derives admin only from the verified claim', async () => {
    authMocks.firebaseVerifyIdToken.mockResolvedValue({
      uid: 'firebase-uid',
      email: VERIFIED_EMAIL,
      email_verified: true,
      admin: true,
    });

    await expect(verifyFirebaseToken('firebase-token')).resolves.toEqual({
      provider: 'firebase',
      uid: 'firebase-uid',
      email: VERIFIED_EMAIL,
      emailVerified: true,
      admin: true,
    });
    expect(authMocks.firebaseVerifyIdToken).toHaveBeenCalledWith('firebase-token', true);
  });

  it('verifies Supabase identities and does not grant them provider-admin status', async () => {
    authMocks.supabaseGetUser.mockResolvedValue({
      data: {
        user: {
          id: SUPABASE_UID,
          email: VERIFIED_EMAIL,
          email_confirmed_at: '2026-01-01T00:00:00.000Z',
        },
      },
      error: null,
    });

    await expect(verifySupabaseToken('supabase-token')).resolves.toEqual({
      provider: 'supabase',
      uid: SUPABASE_UID,
      email: VERIFIED_EMAIL,
      emailVerified: true,
      admin: false,
    });
    expect(authMocks.supabaseGetUser).toHaveBeenCalledWith('supabase-token');
  });

  it('blocks an unverified Supabase email from protected routes', async () => {
    authMocks.supabaseGetUser.mockResolvedValue({
      data: { user: { id: SUPABASE_UID, email: VERIFIED_EMAIL, email_confirmed_at: null, confirmed_at: null } },
      error: null,
    });
    const req = {
      headers: {
        authorization: 'Bearer supabase-token',
        'x-auth-provider': 'supabase',
      },
    } as unknown as AuthenticatedRequest;
    const { response, status, json } = responseMocks();
    const next = vi.fn() as unknown as NextFunction;

    await requireAuth(req, response, next);

    expect(status).toHaveBeenCalledWith(403);
    expect(json).toHaveBeenCalledWith({ error: 'Verifica tu correo antes de continuar' });
    expect(next).not.toHaveBeenCalled();
  });

  it('creates a Firebase profile by its own identity without reading or linking Supabase profiles', async () => {
    const { database, execute } = createDatabase([
      { rows: [] },
      { rows: [profileRow()] },
    ]);
    const service = new AuthService(database);

    const profile = await service.createProfile(
      {
        provider: 'firebase',
        uid: 'firebase-uid',
        email: VERIFIED_EMAIL,
        emailVerified: true,
        admin: false,
      },
      {
        email: VERIFIED_EMAIL,
        username: 'member',
        fullName: 'Member One',
        businessName: 'Member Shop',
        originType: 'business',
        originValue: 'Member Shop',
        workPerformed: 'Operations',
        termsAccepted: true,
      },
    );

    expect(profile.id).toBe(FIREBASE_PROFILE_ID);
    expect(execute).toHaveBeenCalledTimes(2);
  });

  it('allows only server-hydrated admin state through the admin guard', () => {
    const next = vi.fn() as unknown as NextFunction;
    const { response, status } = responseMocks();

    requireAdmin({ user: { uid: FIREBASE_PROFILE_ID, admin: false } } as AuthenticatedRequest, response, next);
    expect(status).toHaveBeenCalledWith(403);
    expect(next).not.toHaveBeenCalled();

    requireAdmin({ user: { uid: FIREBASE_PROFILE_ID, admin: true } } as AuthenticatedRequest, response, next);
    expect(next).toHaveBeenCalledOnce();
  });
});
