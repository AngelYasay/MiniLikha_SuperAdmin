-- MiniLikha_SuperAdmin: Multi-DB sync tracking (sync_log) + external_id / external_source mapping

CREATE TABLE IF NOT EXISTS public.sync_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID REFERENCES public.organizations(id) ON DELETE SET NULL,
  org_name TEXT NOT NULL DEFAULT 'All',
  trigger_type TEXT NOT NULL DEFAULT 'interval',
  direction TEXT NOT NULL DEFAULT 'pull',
  status TEXT NOT NULL DEFAULT 'success',
  records_synced INTEGER NOT NULL DEFAULT 0,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  error_message TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sync_log_created ON public.sync_log(created_at DESC);

ALTER TABLE public.sync_log ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "deny_anon_sync_log" ON public.sync_log;
DROP POLICY IF EXISTS "super_admin_read_sync_log" ON public.sync_log;
CREATE POLICY "deny_anon_sync_log" ON public.sync_log FOR ALL TO anon USING (false) WITH CHECK (false);
CREATE POLICY "super_admin_read_sync_log" ON public.sync_log FOR SELECT TO authenticated
  USING (public.is_super_admin());

-- Add external_source / external_id mapping columns to track rows from separate org DBs cleanly
ALTER TABLE public.product_categories
  ADD COLUMN IF NOT EXISTS external_source TEXT,
  ADD COLUMN IF NOT EXISTS external_id TEXT;

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS external_source TEXT,
  ADD COLUMN IF NOT EXISTS external_id TEXT;

ALTER TABLE public.inventory_items
  ADD COLUMN IF NOT EXISTS external_source TEXT,
  ADD COLUMN IF NOT EXISTS external_id TEXT;

ALTER TABLE public.materials
  ADD COLUMN IF NOT EXISTS external_source TEXT,
  ADD COLUMN IF NOT EXISTS external_id TEXT;

ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS external_source TEXT,
  ADD COLUMN IF NOT EXISTS external_id TEXT;

ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS external_source TEXT,
  ADD COLUMN IF NOT EXISTS external_id TEXT;

ALTER TABLE public.staff
  ADD COLUMN IF NOT EXISTS external_source TEXT,
  ADD COLUMN IF NOT EXISTS external_id TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_categories_external_ref ON public.product_categories(org_id, external_source, external_id) WHERE external_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_products_external_ref ON public.products(org_id, external_source, external_id) WHERE external_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_inventory_external_ref ON public.inventory_items(org_id, external_source, external_id) WHERE external_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_materials_external_ref ON public.materials(org_id, external_source, external_id) WHERE external_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_customers_external_ref ON public.customers(external_source, external_id) WHERE external_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_external_ref ON public.transactions(org_id, external_source, external_id) WHERE external_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_staff_external_ref ON public.staff(external_source, external_id) WHERE external_id IS NOT NULL;

-- Enable Supabase Realtime on sync_log
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'sync_log'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.sync_log;
    END IF;
  END IF;
END $$;
