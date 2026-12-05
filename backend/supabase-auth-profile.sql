ALTER TABLE public.spv_users
  ADD COLUMN IF NOT EXISTS supabase_uid UUID,
  ADD COLUMN IF NOT EXISTS is_admin BOOLEAN NOT NULL DEFAULT FALSE;

CREATE UNIQUE INDEX IF NOT EXISTS spv_users_supabase_uid_key
  ON public.spv_users (supabase_uid)
  WHERE supabase_uid IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS spv_users_email_lower_key
  ON public.spv_users (lower(email))
  WHERE email IS NOT NULL;
