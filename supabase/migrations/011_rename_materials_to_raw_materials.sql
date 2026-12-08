-- MiniLikha_SuperAdmin: Rename public.materials -> public.raw_materials safely and idempotently

-- 1. Rename table if needed
DO $$
BEGIN
  IF to_regclass('public.materials') IS NOT NULL AND to_regclass('public.raw_materials') IS NULL THEN
    ALTER TABLE public.materials RENAME TO raw_materials;
  END IF;
END $$;

-- 2. Rename index if still using old name
ALTER INDEX IF EXISTS public.idx_materials_org_status RENAME TO idx_raw_materials_org_status;
ALTER INDEX IF EXISTS public.idx_materials_org_id RENAME TO idx_raw_materials_org_id;
ALTER INDEX IF EXISTS public.idx_materials_external_ref RENAME TO idx_raw_materials_external_ref;

-- 3. Recreate cleanly named triggers on public.raw_materials
DROP TRIGGER IF EXISTS trg_materials_low_stock_notify ON public.raw_materials;
DROP TRIGGER IF EXISTS trg_raw_materials_low_stock_notify ON public.raw_materials;
CREATE TRIGGER trg_raw_materials_low_stock_notify
  AFTER INSERT OR UPDATE ON public.raw_materials
  FOR EACH ROW EXECUTE FUNCTION public.trg_notify_low_stock_fn();

DROP TRIGGER IF EXISTS trg_materials_sync_org ON public.raw_materials;
DROP TRIGGER IF EXISTS trg_raw_materials_sync_org ON public.raw_materials;
CREATE TRIGGER trg_raw_materials_sync_org
  BEFORE INSERT OR UPDATE ON public.raw_materials
  FOR EACH ROW EXECUTE FUNCTION public.trg_sync_org_ref_fn();

DROP TRIGGER IF EXISTS trg_materials_updated_at ON public.raw_materials;
DROP TRIGGER IF EXISTS trg_raw_materials_updated_at ON public.raw_materials;
CREATE TRIGGER trg_raw_materials_updated_at
  BEFORE UPDATE ON public.raw_materials
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 4. Update RLS policies cleanly for raw_materials
ALTER TABLE public.raw_materials ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "deny_anon_materials" ON public.raw_materials;
DROP POLICY IF EXISTS "org_access_materials" ON public.raw_materials;
DROP POLICY IF EXISTS "deny_anon_raw_materials" ON public.raw_materials;
DROP POLICY IF EXISTS "org_access_raw_materials" ON public.raw_materials;
CREATE POLICY "deny_anon_raw_materials" ON public.raw_materials FOR ALL TO anon USING (false) WITH CHECK (false);
CREATE POLICY "org_access_raw_materials" ON public.raw_materials FOR ALL TO authenticated
  USING (public.user_has_org(org_id)) WITH CHECK (public.user_has_org(org_id));

-- 5. Keep low-stock notification trigger pointing raw_materials alerts to Inventory > Materials UI tab
CREATE OR REPLACE FUNCTION public.trg_notify_low_stock_fn()
RETURNS TRIGGER AS $$
DECLARE
  alerts_enabled BOOLEAN := TRUE;
  org_threshold INTEGER := NULL;
  eff_threshold INTEGER := 10;
  nav_target TEXT := CASE WHEN TG_TABLE_NAME = 'products' THEN 'products' ELSE 'inventory' END;
  ref_tab_val TEXT := CASE
    WHEN TG_TABLE_NAME IN ('raw_materials', 'materials') THEN 'materials'
    WHEN TG_TABLE_NAME = 'inventory_items' THEN 'products'
    ELSE NULL
  END;
  new_json JSONB := to_jsonb(NEW);
  status_label TEXT;
  time_str TEXT := 'Today, ' || to_char(NOW() AT TIME ZONE 'Asia/Manila', 'FMHH12:MI AM');
BEGIN
  SELECT COALESCE((preferences->>'lowStock')::boolean, TRUE)
    INTO alerts_enabled
    FROM public.app_settings
   WHERE setting_key = 'global'
   LIMIT 1;

  IF NOT COALESCE(alerts_enabled, TRUE) THEN
    RETURN NEW;
  END IF;

  SELECT NULLIF(regexp_replace(COALESCE(threshold, ''), '[^0-9]', '', 'g'), '')::int
    INTO org_threshold
    FROM public.organizations
   WHERE (NULLIF(new_json->>'org_id', '') IS NOT NULL AND id::text = new_json->>'org_id')
      OR (NULLIF(new_json->>'org_name', '') IS NOT NULL AND name = new_json->>'org_name')
   LIMIT 1;

  eff_threshold := COALESCE(
    org_threshold,
    NULLIF(COALESCE(new_json->>'min_stock', new_json->>'reorder'), '')::int,
    10
  );

  status_label := CASE
    WHEN NEW.status IN ('Low Stock', 'Critical Low', 'Out of Stock') THEN lower(NEW.status)
    ELSE 'low on stock'
  END;

  IF (COALESCE(NEW.stock, 0) <= eff_threshold OR NEW.status IN ('Low Stock', 'Critical Low', 'Out of Stock')) THEN
    IF TG_OP = 'INSERT'
       OR (TG_OP = 'UPDATE' AND (COALESCE(OLD.stock, eff_threshold + 1) > eff_threshold OR OLD.status IS DISTINCT FROM NEW.status)) THEN
      INSERT INTO public.notifications (text, type, nav, unread, time_label, ref_type, ref_id, ref_tab)
      VALUES (
        NEW.name || ' (' || NEW.org_name || ') is ' || status_label || ' (' || NEW.stock || ' left).',
        'warning',
        nav_target,
        TRUE,
        time_str,
        nav_target,
        NEW.id::text,
        ref_tab_val
      );
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 6. Ensure Supabase Realtime publication includes public.raw_materials
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'raw_materials'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.raw_materials;
    END IF;
  END IF;
END $$;
