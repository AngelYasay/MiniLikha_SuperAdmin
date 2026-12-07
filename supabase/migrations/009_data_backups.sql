-- MiniLikha_SuperAdmin: Scheduled Data Backups metadata & retention tracking

CREATE TABLE IF NOT EXISTS public.data_backups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  schedule TEXT NOT NULL DEFAULT 'Daily',
  trigger_type TEXT NOT NULL DEFAULT 'scheduled',
  storage_bucket TEXT NOT NULL DEFAULT 'minilikha-backups',
  storage_path TEXT NOT NULL DEFAULT '',
  size_bytes INTEGER NOT NULL DEFAULT 0,
  row_counts JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'failed')),
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_data_backups_created ON public.data_backups(created_at DESC);

ALTER TABLE public.data_backups ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "deny_anon_data_backups" ON public.data_backups;
CREATE POLICY "deny_anon_data_backups" ON public.data_backups FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
