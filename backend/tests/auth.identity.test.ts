import type { NextFunction, Response } from 'express';
import type { Pool } from 'pg';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppDatabase } from '../src/db/pool';
import { AuthService } from '../src/auth.service';
import { hydrateSupabaseProfile } from '../src/middleware/hydrateSupabaseProfile';
import {
  requireAdmin,
  requireAuth,
  verifySupabaseToken,
  type AuthenticatedRequest,
} from '../src/middleware/requireAuth';

const authMocks = vi.hoisted(() => ({
  supabaseGetUser: vi.fn(),
}));

vi.mock('@supabase/supabase-js', () => ({
  createClient: vi.fn(() => ({ auth: { getUser: authMocks.supabaseGetUser } })),
}));

const SUPABASE_UID = '8ddf4e30-1735-4a9c-9e8a-974ed7543aa1';
const PROFILE_ID = '11111111-1111-4111-8111-111111111111';
const VERIFIED_EMAIL = 'member@example.com';

const profileBody = {
  email: VERIFIED_EMAIL,
  username: 'member',
  fullName: 'Member One',
  businessName: 'Member Shop',
  originType: 'business',
  originValue: 'Member Shop',
  workPerformed: 'Operations',
  termsAccepted: true,
};

function verifiedUser() {
  return {
    data: {
      user: {
        id: SUPABASE_UID,
        email: VERIFIED_EMAIL,
        email_confirmed_at: '2026-01-01T00:00:00.000Z',
      },
    },
    error: null,
  };
}

function profileRow() {
  return {
    id: PROFILE_ID,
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

function bearerRequest() {
  return {
    headers: { authorization: 'Bearer supabase-token' },
  } as unknown as AuthenticatedRequest;
}

describe('Supabase identity and SVP profile validation', () => {
  beforeEach(() => {
    authMocks.supabaseGetUser.mockReset();
    process.env.SUPABASE_URL = 'https://supabase.example.test';
    process.env.SUPABASE_PUBLISHABLE_KEY = 'test-publishable-key';
  });

  afterEach(() => {
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_PUBLISHABLE_KEY;
  });

  it('verifies Supabase identities without granting admin from the token', async () => {
    authMocks.supabaseGetUser.mockResolvedValue(verifiedUser());

    await expect(verifySupabaseToken('supabase-token')).resolves.toEqual({
      provider: 'supabase',
      uid: SUPABASE_UID,
      email: VERIFIED_EMAIL,
      emailVerified: true,
    });
    expect(authMocks.supabaseGetUser).toHaveBeenCalledWith('supabase-token');
  });

  it('blocks an unverified Supabase email from protected routes', async () => {
    authMocks.supabaseGetUser.mockResolvedValue({
      data: { user: { id: SUPABASE_UID, email: VERIFIED_EMAIL, email_confirmed_at: null, confirmed_at: null } },
      error: null,
    });
    const { response, status, json } = responseMocks();
    const next = vi.fn() as unknown as NextFunction;

    await requireAuth(bearerRequest(), response, next);

    expect(status).toHaveBeenCalledWith(403);
    expect(json).toHaveBeenCalledWith({ error: 'Verifica tu correo antes de continuar' });
    expect(next).not.toHaveBeenCalled();
  });

  it('rejects a verified Supabase user that has no SVP profile', async () => {
    authMocks.supabaseGetUser.mockResolvedValue(verifiedUser());
    const { response, status, json } = responseMocks();
    const next = vi.fn() as unknown as NextFunction;

    await requireAuth(bearerRequest(), response, next);

    expect(status).toHaveBeenCalledWith(403);
    expect(json).toHaveBeenCalledWith({ error: 'Completa el registro de perfil antes de continuar' });
    expect(next).not.toHaveBeenCalled();
  });

  it('hydrates the SVP profile id and admin flag by matching supabase_uid', async () => {
    authMocks.supabaseGetUser.mockResolvedValue(verifiedUser());
    const query = vi.fn(async () => ({ rows: [{ id: PROFILE_ID, is_admin: true }] }));
    const pool = { query } as unknown as Pool;
    const req = bearerRequest();
    const next = vi.fn();

    await hydrateSupabaseProfile(pool)(req, {} as Response, next);

    expect(query).toHaveBeenCalledWith(expect.stringContaining('supabase_uid = $1::uuid'), [SUPABASE_UID]);
    expect(req.user).toEqual({
      uid: PROFILE_ID,
      email: VERIFIED_EMAIL,
      emailVerified: true,
      admin: true,
    });
    expect(next).toHaveBeenCalledWith();
  });

  it('leaves a verified Supabase user without an SVP row unauthenticated for SVP routes', async () => {
    authMocks.supabaseGetUser.mockResolvedValue(verifiedUser());
    const pool = { query: vi.fn(async () => ({ rows: [] })) } as unknown as Pool;
    const req = bearerRequest();
    const next = vi.fn();

    await hydrateSupabaseProfile(pool)(req, {} as Response, next);

    expect(req.user).toBeUndefined();
    expect(next).toHaveBeenCalledWith();
  });

  it('creates the SVP profile only for the verified Supabase identity', async () => {
    const { database, execute } = createDatabase([
      { rows: [] },
      { rows: [profileRow()] },
    ]);
    const service = new AuthService(database);

    const profile = await service.createProfile(
      { provider: 'supabase', uid: SUPABASE_UID, email: VERIFIED_EMAIL, emailVerified: true },
      profileBody,
    );

    expect(profile.id).toBe(PROFILE_ID);
    expect(execute).toHaveBeenCalledTimes(2);
  });

  it('refuses profile creation for an unverified email', async () => {
    const { database } = createDatabase([]);
    const service = new AuthService(database);

    await expect(
      service.createProfile(
        { provider: 'supabase', uid: SUPABASE_UID, email: VERIFIED_EMAIL, emailVerified: false },
        profileBody,
      ),
    ).rejects.toThrow('Verifica tu correo antes de guardar el perfil');
  });

  it('allows only server-hydrated admin state through the admin guard', () => {
    const next = vi.fn() as unknown as NextFunction;
    const { response, status } = responseMocks();

    requireAdmin({ user: { uid: PROFILE_ID, admin: false } } as AuthenticatedRequest, response, next);
    expect(status).toHaveBeenCalledWith(403);
    expect(next).not.toHaveBeenCalled();

    requireAdmin({ user: { uid: PROFILE_ID, admin: true } } as AuthenticatedRequest, response, next);
    expect(next).toHaveBeenCalledOnce();
  });
});
