-- MiniLikha_SuperAdmin: Store security answers with AES-256-GCM (answer_encrypted) + recovery rate limiting

-- 1. Migrate security_questions from one-way hashed answers to reversible AES-256-GCM encrypted answers.
-- Existing bcrypt hashes cannot be decrypted, so migrated rows remain NULL until the admin enters new answers once.
ALTER TABLE public.security_questions
  ADD COLUMN IF NOT EXISTS answer_encrypted TEXT DEFAULT NULL;

ALTER TABLE public.security_questions
  DROP COLUMN IF EXISTS answer_hash;

-- 2. Persistent rate limiting and lockout tracking for forgot-password security verification
CREATE TABLE IF NOT EXISTS public.recovery_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_key TEXT NOT NULL UNIQUE,
  request_count INTEGER NOT NULL DEFAULT 0,
  failed_count INTEGER NOT NULL DEFAULT 0,
  window_started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  locked_until TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_recovery_attempts_key ON public.recovery_attempts(attempt_key);

ALTER TABLE public.recovery_attempts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "deny_anon_recovery_attempts" ON public.recovery_attempts;
CREATE POLICY "deny_anon_recovery_attempts" ON public.recovery_attempts FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
