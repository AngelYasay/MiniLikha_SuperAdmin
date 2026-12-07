-- Move admin_users from public schema into minilikha_internal schema
-- Preserves all admin accounts, password hashes, and embedded security_questions JSONB.

CREATE SCHEMA IF NOT EXISTS minilikha_internal;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'admin_users'
  ) THEN
    ALTER PUBLICATION supabase_realtime DROP TABLE public.admin_users;
  END IF;
EXCEPTION WHEN undefined_object OR undefined_table THEN NULL;
END $$;

DO $$
BEGIN
  IF to_regclass('public.admin_users') IS NOT NULL AND to_regclass('minilikha_internal.admin_users') IS NOT NULL THEN
    INSERT INTO minilikha_internal.admin_users
      (id, first_name, last_name, email, phone, password_hash, avatar_url, role, created_at, updated_at, security_questions)
    SELECT
      id, first_name, last_name, email, phone, password_hash, avatar_url, role, created_at, updated_at, security_questions
    FROM public.admin_users
    ON CONFLICT (email) DO NOTHING;
    DROP TABLE public.admin_users CASCADE;
  ELSIF to_regclass('public.admin_users') IS NOT NULL AND to_regclass('minilikha_internal.admin_users') IS NULL THEN
    ALTER TABLE public.admin_users SET SCHEMA minilikha_internal;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.is_super_admin()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
AS $function$
DECLARE
  jwt_role TEXT;
  jwt_email TEXT;
BEGIN
  IF auth.role() = 'service_role' THEN
    RETURN TRUE;
  END IF;
  jwt_role := LOWER(COALESCE(
    auth.jwt() -> 'app_metadata' ->> 'role',
    auth.jwt() ->> 'user_role',
    auth.jwt() -> 'user_metadata' ->> 'role',
    ''
  ));
  IF jwt_role = 'super admin' THEN
    RETURN TRUE;
  END IF;

  jwt_email := LOWER(COALESCE(auth.jwt() ->> 'email', ''));
  IF jwt_email = '' THEN
    RETURN FALSE;
  END IF;

  RETURN EXISTS (SELECT 1 FROM minilikha_internal.admin_users WHERE lower(email) = jwt_email)
      OR EXISTS (SELECT 1 FROM public.staff WHERE lower(email) = jwt_email AND role = 'Super Admin' AND status = 'Active');
END;
$function$;
