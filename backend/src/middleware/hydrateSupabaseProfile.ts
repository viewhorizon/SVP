import type { NextFunction, Request, Response } from 'express';
import type { Pool } from 'pg';
import { verifySupabaseToken, type AuthenticatedRequest, type SupabaseIdentity } from './requireAuth';

export function hydrateSupabaseProfile(pool: Pool) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) return next();

    const token = authHeader.slice(7).trim();
    if (process.env.NODE_ENV !== 'production' && token.startsWith('dev:')) return next();

    let identity: SupabaseIdentity;
    try {
      identity = await verifySupabaseToken(token);
    } catch {
      return next();
    }

    if (!identity.emailVerified) return next();

    try {
      const result = await pool.query<{ id: string; is_admin: boolean }>(
        'SELECT id::text AS id, is_admin FROM public.spv_users WHERE supabase_uid = $1::uuid LIMIT 1',
        [identity.uid],
      );
      const profile = result.rows[0];

      if (profile) {
        const request = req as AuthenticatedRequest;
        request.authIdentity = identity;
        request.user = {
          uid: profile.id,
          email: identity.email,
          emailVerified: identity.emailVerified,
          admin: profile.is_admin === true,
        };
      }

      return next();
    } catch (error) {
      return next(error);
    }
  };
}
