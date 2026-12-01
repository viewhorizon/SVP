import type { NextFunction, Request, Response } from 'express';
import type { Pool } from 'pg';
import { verifyFirebaseToken, type AuthenticatedRequest } from './requireAuth';

export function hydrateFirebaseProfile(pool: Pool) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) return next();

    const token = authHeader.slice(7).trim();
    if (process.env.NODE_ENV !== 'production' && token.startsWith('dev:')) return next();

    let identity;
    try {
      identity = await verifyFirebaseToken(token);
    } catch {
      return next();
    }

    if (!identity.emailVerified) return next();

    try {
      const result = await pool.query<{ id: string }>(
        'SELECT id::text AS id FROM public.spv_users WHERE firebase_uid = $1 LIMIT 1',
        [identity.uid],
      );
      const profile = result.rows[0];

      if (profile) {
        (req as AuthenticatedRequest).user = {
          uid: profile.id,
          firebaseUid: identity.uid,
          email: identity.email,
          emailVerified: identity.emailVerified,
          admin: identity.admin,
        };
      }

      return next();
    } catch (error) {
      return next(error);
    }
  };
}
