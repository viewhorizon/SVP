import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import type { AppDatabase } from './db/pool';
import { DRIZZLE_DATABASE } from './database.module';
import type { AuthIdentity, FirebaseIdentity, SupabaseIdentity } from './middleware/requireAuth';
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

type LinkedProfile = UserProfile & {
  firebase_uid: string | null;
  supabase_uid: string | null;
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

function identityCondition(identity: AuthIdentity): SQL {
  return identity.provider === 'firebase'
    ? sql`firebase_uid = ${identity.uid}`
    : sql`supabase_uid = ${identity.uid}::uuid`;
}

@Injectable()
export class AuthService {
  constructor(@Inject(DRIZZLE_DATABASE) private readonly database: AppDatabase) {}

  async findProfile(identity: AuthIdentity): Promise<PublicUserProfile | null> {
    const result = await this.database.execute<UserProfile>(sql`
      SELECT id::text AS id, username, name, email, business_name, origin_type,
             origin_value, work_performed, points_balance
      FROM public.spv_users
      WHERE ${identityCondition(identity)}
      LIMIT 1
    `);

    const profile = result.rows[0];
    return profile ? toPublicProfile(profile) : null;
  }

  async createProfile(identity: AuthIdentity, body: unknown): Promise<PublicUserProfile> {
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

    if (!identity.emailVerified) {
      throw new BadRequestException('Verifica tu correo antes de guardar el perfil');
    }

    const existingProfile = await this.findProfileRow(identity);
    if (existingProfile) return toPublicProfile(existingProfile);

    try {
      const profile = await this.insertOrGetProfile(identity, parsed.data);
      return toPublicProfile(profile);
    } catch (error) {
      const databaseError = error as { code?: string; constraint?: string };
      if (databaseError.code === '23505' && databaseError.constraint?.includes('username')) {
        throw new ConflictException('Ese nombre de usuario ya está en uso');
      }
      if (databaseError.code === '23505') {
        throw new ConflictException('Este correo ya está asociado a otro perfil. Inicia sesión con Firebase para vincularlo.');
      }
      throw error;
    }
  }

  async linkAccounts(firebaseIdentity: FirebaseIdentity, supabaseIdentity: SupabaseIdentity): Promise<PublicUserProfile> {
    const firebaseEmail = firebaseIdentity.email?.trim().toLowerCase();
    const supabaseEmail = supabaseIdentity.email?.trim().toLowerCase();
    if (!firebaseIdentity.emailVerified || !supabaseIdentity.emailVerified || !firebaseEmail || firebaseEmail !== supabaseEmail) {
      throw new BadRequestException('Ambas cuentas deben tener el mismo correo verificado');
    }

    try {
      return await this.database.transaction(async (transaction) => {
        const candidates = await transaction.execute<LinkedProfile>(sql`
          SELECT id::text AS id, username, name, email, business_name, origin_type,
                 origin_value, work_performed, points_balance, firebase_uid, supabase_uid::text AS supabase_uid
          FROM public.spv_users
          WHERE lower(email) = lower(${firebaseEmail})
             OR firebase_uid = ${firebaseIdentity.uid}
             OR supabase_uid = ${supabaseIdentity.uid}::uuid
          LIMIT 3
          FOR UPDATE
        `);

        if (candidates.rows.length !== 1) {
          throw new ConflictException('No se encontró un perfil único para vincular. Completa el registro con el correo verificado.');
        }

        const candidate = candidates.rows[0];
        if (candidate.email && candidate.email.trim().toLowerCase() !== firebaseEmail) {
          throw new ConflictException('Una de las identidades ya está vinculada a otro correo.');
        }
        if (candidate.firebase_uid && candidate.firebase_uid !== firebaseIdentity.uid) {
          throw new ConflictException('Este perfil ya está vinculado a otra cuenta de Firebase.');
        }
        if (candidate.supabase_uid && candidate.supabase_uid !== supabaseIdentity.uid) {
          throw new ConflictException('Este perfil ya está vinculado a otra cuenta de Supabase.');
        }

        const linked = await transaction.execute<UserProfile>(sql`
          UPDATE public.spv_users
          SET firebase_uid = ${firebaseIdentity.uid},
              supabase_uid = ${supabaseIdentity.uid}::uuid,
              email = COALESCE(email, ${firebaseEmail}),
              email_verified_at = COALESCE(email_verified_at, NOW()),
              is_admin = is_admin OR ${firebaseIdentity.admin},
              updated_at = NOW()
          WHERE id = ${candidate.id}::uuid
          RETURNING id::text AS id, username, name, email, business_name, origin_type,
                    origin_value, work_performed, points_balance
        `);

        const profile = linked.rows[0];
        if (!profile) throw new NotFoundException('No se pudo completar la vinculación');
        return toPublicProfile(profile);
      });
    } catch (error) {
      if (error instanceof ConflictException || error instanceof BadRequestException) throw error;
      const databaseError = error as { code?: string };
      if (databaseError.code === '23505') {
        throw new ConflictException('Una de estas identidades ya está vinculada a otro perfil.');
      }
      throw error;
    }
  }

  private async findProfileRow(identity: AuthIdentity): Promise<UserProfile | null> {
    const result = await this.database.execute<UserProfile>(sql`
      SELECT id::text AS id, username, name, email, business_name, origin_type,
             origin_value, work_performed, points_balance
      FROM public.spv_users
      WHERE ${identityCondition(identity)}
      LIMIT 1
    `);
    return result.rows[0] ?? null;
  }

  private async insertOrGetProfile(identity: AuthIdentity, input: ProfileRegistrationInput): Promise<UserProfile> {
    if (identity.provider === 'supabase') return this.insertSupabaseProfile(identity, input);
    return this.insertFirebaseProfile(identity, input);
  }

  private async insertSupabaseProfile(identity: SupabaseIdentity, input: ProfileRegistrationInput): Promise<UserProfile> {
    const existingEmail = await this.database.execute<{ id: string }>(sql`
      SELECT id::text AS id
      FROM public.spv_users
      WHERE lower(email) = lower(${identity.email})
        AND supabase_uid IS NULL
      LIMIT 1
    `);
    if (existingEmail.rows[0]) {
      throw new ConflictException('Este correo ya tiene un perfil existente. Inicia sesión con Firebase y vincula ambas cuentas.');
    }

    const created = await this.database.execute<UserProfile>(sql`
      INSERT INTO public.spv_users (
        supabase_uid, username, name, email, business_name, origin_type,
        origin_value, work_performed, terms_version, terms_accepted_at,
        email_verified_at, points_balance, created_at, updated_at
      ) VALUES (
        ${identity.uid}::uuid, ${input.username}, ${input.fullName}, ${identity.email},
        ${input.businessName}, ${input.originType}, ${input.originValue},
        ${input.workPerformed}, ${TERMS_VERSION}, NOW(), NOW(), 0, NOW(), NOW()
      )
      ON CONFLICT (supabase_uid) WHERE supabase_uid IS NOT NULL
      DO UPDATE SET updated_at = NOW()
      RETURNING id::text AS id, username, name, email, business_name, origin_type,
                origin_value, work_performed, points_balance
    `);
    const profile = created.rows[0];
    if (!profile) throw new NotFoundException('No se pudo guardar el perfil');
    return profile;
  }

  private async insertFirebaseProfile(identity: FirebaseIdentity, input: ProfileRegistrationInput): Promise<UserProfile> {
    const supabaseProfile = await this.database.execute<{ id: string }>(sql`
      SELECT id::text AS id
      FROM public.spv_users
      WHERE lower(email) = lower(${identity.email})
        AND supabase_uid IS NOT NULL
        AND firebase_uid IS NULL
      LIMIT 1
    `);
    if (supabaseProfile.rows[0]) {
      throw new ConflictException('Este correo ya está asociado a una cuenta de Supabase. Inicia sesión allí para completar la vinculación.');
    }

    const matchingLegacyProfile = await this.database.execute<UserProfile>(sql`
      WITH candidates AS MATERIALIZED (
        SELECT id
        FROM public.spv_users
        WHERE lower(email) = lower(${identity.email})
          AND firebase_uid IS NULL
          AND supabase_uid IS NULL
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

    const created = await this.database.execute<UserProfile>(sql`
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
    const profile = created.rows[0];
    if (!profile) throw new NotFoundException('No se pudo guardar el perfil');
    return profile;
  }
}
