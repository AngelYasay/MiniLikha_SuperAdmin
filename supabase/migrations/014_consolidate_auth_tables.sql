-- Consolidate auth & internal tracking tables out of public schema:
-- 1. Move _schema_migrations into private minilikha_internal schema
-- 2. Embed security_questions JSONB array into public.admin_users
-- 3. Drop public.admin_sessions, public.recovery_attempts, public.security_questions, public._schema_migrations

CREATE SCHEMA IF NOT EXISTS minilikha_internal;

CREATE TABLE IF NOT EXISTS minilikha_internal._schema_migrations (
  file_name TEXT PRIMARY KEY,
  checksum TEXT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DO $$
BEGIN
  IF to_regclass('public._schema_migrations') IS NOT NULL THEN
    INSERT INTO minilikha_internal._schema_migrations (file_name, checksum, applied_at)
    SELECT file_name, checksum, applied_at
    FROM public._schema_migrations
    ON CONFLICT (file_name) DO NOTHING;
  END IF;
END $$;

ALTER TABLE public.admin_users
  ADD COLUMN IF NOT EXISTS security_questions JSONB NOT NULL DEFAULT '[]'::jsonb;

DO $$
DECLARE
  migrated_questions JSONB;
BEGIN
  IF to_regclass('public.security_questions') IS NOT NULL THEN
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', question_key,
          'question', question,
          'answer_encrypted', COALESCE(answer_encrypted, ''),
          'sort_order', sort_order
        )
        ORDER BY sort_order ASC, id ASC
      ),
      '[]'::jsonb
    )
    INTO migrated_questions
    FROM public.security_questions;

    IF jsonb_array_length(migrated_questions) > 0 THEN
      UPDATE public.admin_users
      SET security_questions = migrated_questions
      WHERE jsonb_array_length(COALESCE(security_questions, '[]'::jsonb)) = 0;
    END IF;
  END IF;
END $$;

DROP TABLE IF EXISTS public.security_questions CASCADE;
DROP TABLE IF EXISTS public.admin_sessions CASCADE;
DROP TABLE IF EXISTS public.recovery_attempts CASCADE;
DROP TABLE IF EXISTS public._schema_migrations CASCADE;
