-- Add source identity and soft-delete tracking for one-way organization person sync.
ALTER TABLE public.staff
  ADD COLUMN IF NOT EXISTS organization_id UUID REFERENCES public.organizations(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS source_id TEXT,
  ADD COLUMN IF NOT EXISTS synced_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS is_deleted BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS organization_id UUID REFERENCES public.organizations(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS source_id TEXT,
  ADD COLUMN IF NOT EXISTS synced_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS is_deleted BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE public.staff SET organization_id = org_id WHERE organization_id IS NULL AND org_id IS NOT NULL;
UPDATE public.customers SET organization_id = org_id WHERE organization_id IS NULL AND org_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_staff_organization_source
  ON public.staff(organization_id, source_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_customers_organization_source
  ON public.customers(organization_id, source_id);

CREATE INDEX IF NOT EXISTS idx_staff_visible_by_org
  ON public.staff(organization_id, is_deleted);
CREATE INDEX IF NOT EXISTS idx_customers_visible_by_org
  ON public.customers(organization_id, is_deleted);

CREATE SCHEMA IF NOT EXISTS minilikha_internal;

CREATE TABLE IF NOT EXISTS minilikha_internal.sync_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID REFERENCES public.organizations(id) ON DELETE SET NULL,
  organization_name TEXT NOT NULL DEFAULT 'Unknown',
  entity TEXT NOT NULL DEFAULT 'people',
  source_table TEXT NOT NULL DEFAULT '',
  source_id TEXT,
  action TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'success',
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  error_message TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_person_sync_logs_created
  ON minilikha_internal.sync_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_person_sync_logs_org
  ON minilikha_internal.sync_logs(organization_id, created_at DESC);

ALTER TABLE minilikha_internal.sync_logs ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.trg_notify_new_staff_fn()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, minilikha_internal, pg_temp
AS $$
DECLARE
  time_str TEXT := 'Today, ' || to_char(NOW() AT TIME ZONE 'Asia/Manila', 'FMHH12:MI AM');
BEGIN
  IF NEW.external_source IS NOT NULL THEN
    RETURN NEW;
  END IF;

  INSERT INTO minilikha_internal.notifications
    (text, type, nav, unread, time_label, ref_type, ref_id, ref_tab)
  VALUES (
    'New staff member ' || NEW.name || ' (' || NEW.role || ') joined.',
    'info',
    'staff',
    TRUE,
    time_str,
    'staff',
    NEW.id::text,
    NULL
  );
  RETURN NEW;
END;
$$;
