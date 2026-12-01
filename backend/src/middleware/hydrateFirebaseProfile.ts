import type { NextFunction, Request, Response } from 'express';
import type { Pool } from 'pg';
import {
  authProviderFromHeader,
  verifyAuthToken,
  type AuthenticatedRequest,
} from './requireAuth';

export function hydrateFirebaseProfile(pool: Pool) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) return next();

    const token = authHeader.slice(7).trim();
    if (process.env.NODE_ENV !== 'production' && token.startsWith('dev:')) return next();

    const provider = authProviderFromHeader(req.headers['x-auth-provider']);
    let identity;
    try {
      identity = await verifyAuthToken(token, provider);
    } catch {
      return next();
    }

    if (!identity.emailVerified) return next();

    try {
      const identityColumn = provider === 'supabase' ? 'supabase_uid' : 'firebase_uid';
      const result = await pool.query<{ id: string; is_admin: boolean }>(
        `SELECT id::text AS id, is_admin FROM public.spv_users WHERE ${identityColumn} = $1 LIMIT 1`,
        [identity.uid],
      );
      const profile = result.rows[0];

      if (profile) {
        const request = req as AuthenticatedRequest;
        request.authIdentity = identity;
        request.user = {
          uid: profile.id,
          firebaseUid: identity.provider === 'firebase' ? identity.uid : undefined,
          email: identity.email,
          emailVerified: identity.emailVerified,
          admin: profile.is_admin === true || (identity.provider === 'firebase' && identity.admin),
        };
      }

      return next();
    } catch (error) {
      return next(error);
    }
  };
}
