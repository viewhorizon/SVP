import type { NextFunction, Response } from 'express';
import { BadRequestException, ConflictException } from '@nestjs/common';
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
const PROFILE_ID = '11111111-1111-4111-8111-111111111111';
const VERIFIED_EMAIL = 'member@example.com';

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
    points_balance: 125,
  };
}

function createDatabase(results: Array<{ rows: unknown[] }>) {
  const execute = vi.fn(async () => results.shift() ?? { rows: [] });
  const transaction = vi.fn(async (callback: (transaction: { execute: typeof execute }) => Promise<unknown>) =>
    callback({ execute }),
  );
  return {
    database: { execute, transaction } as unknown as AppDatabase,
    execute,
    transaction,
  };
}

function responseMocks() {
  const status = vi.fn().mockReturnThis();
  const json = vi.fn();
  return { response: { status, json } as unknown as Response, status, json };
}

describe('staged Firebase-to-Supabase auth migration', () => {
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

  it('requires both provider emails to be verified and identical before linking', async () => {
    const { database, transaction } = createDatabase([]);
    const service = new AuthService(database);

    await expect(service.linkAccounts(
      {
        provider: 'firebase',
        uid: 'firebase-uid',
        email: VERIFIED_EMAIL,
        emailVerified: true,
        admin: false,
      },
      {
        provider: 'supabase',
        uid: SUPABASE_UID,
        email: 'different@example.com',
        emailVerified: true,
        admin: false,
      },
    )).rejects.toBeInstanceOf(BadRequestException);

    expect(transaction).not.toHaveBeenCalled();
  });

  it('rejects ambiguous Neon profile matches without updating either profile', async () => {
    const candidate = {
      ...profileRow(),
      firebase_uid: null,
      supabase_uid: null,
    };
    const { database, execute } = createDatabase([{ rows: [candidate, { ...candidate, id: '22222222-2222-4222-8222-222222222222' }] }]);
    const service = new AuthService(database);

    await expect(service.linkAccounts(
      {
        provider: 'firebase',
        uid: 'firebase-uid',
        email: VERIFIED_EMAIL,
        emailVerified: true,
        admin: false,
      },
      {
        provider: 'supabase',
        uid: SUPABASE_UID,
        email: VERIFIED_EMAIL,
        emailVerified: true,
        admin: false,
      },
    )).rejects.toBeInstanceOf(ConflictException);

    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('retries an already-linked identity idempotently and preserves the Neon profile UUID', async () => {
    const existingProfile = profileRow();
    const candidate = {
      ...existingProfile,
      firebase_uid: 'firebase-uid',
      supabase_uid: SUPABASE_UID,
    };
    const { database, execute, transaction } = createDatabase([
      { rows: [candidate] },
      { rows: [existingProfile] },
    ]);
    const service = new AuthService(database);

    const linked = await service.linkAccounts(
      {
        provider: 'firebase',
        uid: 'firebase-uid',
        email: VERIFIED_EMAIL,
        emailVerified: true,
        admin: true,
      },
      {
        provider: 'supabase',
        uid: SUPABASE_UID,
        email: VERIFIED_EMAIL,
        emailVerified: true,
        admin: false,
      },
    );

    expect(linked.id).toBe(PROFILE_ID);
    expect(linked.pointsBalance).toBe(125);
    expect(transaction).toHaveBeenCalledOnce();
    expect(execute).toHaveBeenCalledTimes(2);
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
