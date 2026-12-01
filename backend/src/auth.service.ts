import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AppDatabase } from './db/pool';
import { DRIZZLE_DATABASE } from './database.module';
import type { FirebaseIdentity } from './middleware/requireAuth';
import { profileRegistrationSchema, type ProfileRegistrationInput } from './auth.schema';

const TERMS_VERSION = 'mvp-v1';

type UserProfile = {
  id: string;
  username: string;
  name: string;
  email: string | null;
  business_name: string | null;
  origin_type: string | null;
  origin_value: string | null;
  work_performed: string | null;
  points_balance: number | null;
};

export type PublicUserProfile = {
  id: string;
  username: string;
  fullName: string;
  email: string | null;
  businessName: string | null;
  originType: string | null;
  originValue: string | null;
  workPerformed: string | null;
  pointsBalance: number;
};

function toPublicProfile(profile: UserProfile): PublicUserProfile {
  return {
    id: profile.id,
    username: profile.username,
    fullName: profile.name,
    email: profile.email,
    businessName: profile.business_name,
    originType: profile.origin_type,
    originValue: profile.origin_value,
    workPerformed: profile.work_performed,
    pointsBalance: Number(profile.points_balance ?? 0),
  };
}

@Injectable()
export class AuthService {
  constructor(@Inject(DRIZZLE_DATABASE) private readonly database: AppDatabase) {}

  async findProfile(firebaseUid: string): Promise<PublicUserProfile | null> {
    const result = await this.database.execute<UserProfile>(sql`
      SELECT id::text AS id, username, name, email, business_name, origin_type,
             origin_value, work_performed, points_balance
      FROM public.spv_users
      WHERE firebase_uid = ${firebaseUid}
      LIMIT 1
    `);

    const profile = result.rows[0];
    return profile ? toPublicProfile(profile) : null;
  }

  async createProfile(identity: FirebaseIdentity, body: unknown): Promise<PublicUserProfile> {
    const parsed = profileRegistrationSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({
        error: 'Datos de perfil inválidos',
        fields: parsed.error.issues.map((issue) => ({
          field: String(issue.path[0] ?? ''),
          message: issue.message,
        })),
      });
    }

    if (!identity.email || identity.email.toLowerCase() !== parsed.data.email) {
      throw new BadRequestException('El correo del perfil debe coincidir con el correo verificado');
    }

    try {
      const profile = await this.insertOrGetProfile(identity, parsed.data);
      return toPublicProfile(profile);
    } catch (error) {
      const databaseError = error as { code?: string };
      if (databaseError.code === '23505') {
        throw new ConflictException('Ese nombre de usuario ya está en uso');
      }
      throw error;
    }
  }

  private async insertOrGetProfile(
    identity: FirebaseIdentity,
    input: ProfileRegistrationInput,
  ): Promise<UserProfile> {
    const matchingLegacyProfile = await this.database.execute<UserProfile>(sql`
      WITH candidates AS MATERIALIZED (
        SELECT id
        FROM public.spv_users
        WHERE lower(email) = lower(${identity.email})
          AND firebase_uid IS NULL
        FOR UPDATE
      ), eligible AS (
        SELECT (array_agg(id))[1] AS id
        FROM candidates
        HAVING COUNT(*) = 1
      )
      UPDATE public.spv_users AS profile
      SET firebase_uid = ${identity.uid},
          username = ${input.username},
          name = ${input.fullName},
          email = ${identity.email},
          business_name = ${input.businessName},
          origin_type = ${input.originType},
          origin_value = ${input.originValue},
          work_performed = ${input.workPerformed},
          terms_version = ${TERMS_VERSION},
          terms_accepted_at = NOW(),
          email_verified_at = NOW(),
          updated_at = NOW()
      FROM eligible
      WHERE profile.id = eligible.id
      RETURNING profile.id::text AS id, profile.username, profile.name, profile.email,
                profile.business_name, profile.origin_type, profile.origin_value,
                profile.work_performed, profile.points_balance
    `);

    if (matchingLegacyProfile.rows[0]) return matchingLegacyProfile.rows[0];

    const createdProfile = await this.database.execute<UserProfile>(sql`
      INSERT INTO public.spv_users (
        firebase_uid, username, name, email, business_name, origin_type,
        origin_value, work_performed, terms_version, terms_accepted_at,
        email_verified_at, points_balance, created_at, updated_at
      ) VALUES (
        ${identity.uid}, ${input.username}, ${input.fullName}, ${identity.email},
        ${input.businessName}, ${input.originType}, ${input.originValue},
        ${input.workPerformed}, ${TERMS_VERSION}, NOW(), NOW(), 0, NOW(), NOW()
      )
      ON CONFLICT (firebase_uid) WHERE firebase_uid IS NOT NULL
      DO UPDATE SET
        email = EXCLUDED.email,
        email_verified_at = COALESCE(public.spv_users.email_verified_at, NOW()),
        updated_at = NOW()
      RETURNING id::text AS id, username, name, email, business_name, origin_type,
                origin_value, work_performed, points_balance
    `);

    const profile = createdProfile.rows[0];
    if (!profile) throw new NotFoundException('No se pudo guardar el perfil');
    return profile;
  }
}
