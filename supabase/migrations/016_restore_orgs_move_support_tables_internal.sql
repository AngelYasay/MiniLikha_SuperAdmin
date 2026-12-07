-- Restore organizations to public schema, move notifications / app_settings / activity_logs
-- into minilikha_internal, drop leftover support tables from public, and update triggers/functions.

CREATE SCHEMA IF NOT EXISTS minilikha_internal;

-- Remove support/legacy tables from supabase_realtime publication before moving/dropping
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['notifications', 'activity_logs', 'app_settings', 'materials', 'security_questions']
  LOOP
    BEGIN
      IF EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = tbl
      ) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime DROP TABLE public.%I', tbl);
      END IF;
    EXCEPTION WHEN undefined_object OR undefined_table THEN NULL;
    END;
  END LOOP;
END $$;

-- 1. Restore organizations back to public schema
DO $$
BEGIN
  IF to_regclass('minilikha_internal.organizations') IS NOT NULL THEN
    IF to_regclass('public.organizations') IS NOT NULL THEN
      DROP TABLE public.organizations CASCADE;
    END IF;
    ALTER TABLE minilikha_internal.organizations SET SCHEMA public;
  END IF;
END $$;

DO $$
BEGIN
  IF to_regclass('public.organizations') IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'organizations'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.organizations;
  END IF;
EXCEPTION WHEN undefined_object OR duplicate_object THEN NULL;
END $$;

-- 2. Move/merge notifications into minilikha_internal.notifications
DO $$
BEGIN
  IF to_regclass('public.notifications') IS NOT NULL AND to_regclass('minilikha_internal.notifications') IS NOT NULL THEN
    INSERT INTO minilikha_internal.notifications (id, text, type, nav, unread, time_label, ref_type, ref_id, ref_tab, created_at)
    SELECT id, text, type, nav, unread, time_label, ref_type, ref_id, ref_tab, created_at
    FROM public.notifications
    ON CONFLICT (id) DO NOTHING;
    DROP TABLE public.notifications CASCADE;
  ELSIF to_regclass('public.notifications') IS NOT NULL AND to_regclass('minilikha_internal.notifications') IS NULL THEN
    ALTER TABLE public.notifications SET SCHEMA minilikha_internal;
  END IF;
END $$;

-- 3. Move/merge activity_logs into minilikha_internal.activity_logs
DO $$
BEGIN
  IF to_regclass('public.activity_logs') IS NOT NULL AND to_regclass('minilikha_internal.activity_logs') IS NOT NULL THEN
    INSERT INTO minilikha_internal.activity_logs (id, actor, action, detail, color, time_label, created_at)
    SELECT id, actor, action, detail, color, time_label, created_at
    FROM public.activity_logs
    ON CONFLICT (id) DO NOTHING;
    DROP TABLE public.activity_logs CASCADE;
  ELSIF to_regclass('public.activity_logs') IS NOT NULL AND to_regclass('minilikha_internal.activity_logs') IS NULL THEN
    ALTER TABLE public.activity_logs SET SCHEMA minilikha_internal;
  END IF;
END $$;

-- 4. Move/merge app_settings into minilikha_internal.app_settings
DO $$
BEGIN
  IF to_regclass('public.app_settings') IS NOT NULL AND to_regclass('minilikha_internal.app_settings') IS NOT NULL THEN
    INSERT INTO minilikha_internal.app_settings (id, setting_key, theme_id, surface, business, preferences, created_at, updated_at)
    SELECT id, setting_key, theme_id, surface, business, preferences, created_at, updated_at
    FROM public.app_settings
    ON CONFLICT (setting_key) DO NOTHING;
    DROP TABLE public.app_settings CASCADE;
  ELSIF to_regclass('public.app_settings') IS NOT NULL AND to_regclass('minilikha_internal.app_settings') IS NULL THEN
    ALTER TABLE public.app_settings SET SCHEMA minilikha_internal;
  END IF;
END $$;

-- 5. Drop unwanted support/legacy tables from public
DROP TABLE IF EXISTS public.admin_sessions CASCADE;
DROP TABLE IF EXISTS public.recovery_attempts CASCADE;
DROP TABLE IF EXISTS public.security_questions CASCADE;
DROP TABLE IF EXISTS public._schema_migrations CASCADE;
DROP TABLE IF EXISTS public.materials CASCADE;

-- 6. Update functions & triggers to point to public.organizations and minilikha_internal support tables
CREATE OR REPLACE FUNCTION public.recalc_org_stats(target_org text)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  prod_count INTEGER := 0;
  order_count INTEGER := 0;
  prod_stock INTEGER := 0;
  inv_stock INTEGER := 0;
BEGIN
  IF target_org IS NULL OR target_org = '' THEN
    RETURN;
  END IF;

  SELECT COUNT(*)::int, COALESCE(SUM(stock), 0)::int
    INTO prod_count, prod_stock
    FROM public.products
   WHERE org_name = target_org;

  SELECT COUNT(*)::int
    INTO order_count
    FROM public.transactions
   WHERE org_name = target_org;

  SELECT COALESCE(SUM(i.stock), 0)::int
    INTO inv_stock
    FROM public.inventory_items i
   WHERE i.org_name = target_org
     AND NOT EXISTS (
       SELECT 1 FROM public.products p
       WHERE p.org_name = i.org_name AND (p.sku = i.sku OR p.name = i.name)
     );

  UPDATE public.organizations
     SET products = prod_count,
         orders = order_count,
         stock = prod_stock + inv_stock
   WHERE name = target_org;
END;
$function$;

CREATE OR REPLACE FUNCTION public.trg_sync_multi_org_ref_fn()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  resolved_ids UUID[];
  resolved_names TEXT[];
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.org_ids IS DISTINCT FROM OLD.org_ids THEN
    SELECT COALESCE(ARRAY_AGG(o.name ORDER BY o.created_at), '{}'::text[])
      INTO resolved_names
      FROM public.organizations o
     WHERE o.id = ANY(NEW.org_ids);
    NEW.orgs := resolved_names;
    NEW.org_id := CASE WHEN COALESCE(array_length(NEW.org_ids, 1), 0) > 0 THEN NEW.org_ids[1] ELSE NEW.org_id END;
  ELSIF COALESCE(array_length(NEW.orgs, 1), 0) > 0 AND (TG_OP = 'INSERT' OR NEW.orgs IS DISTINCT FROM OLD.orgs OR COALESCE(array_length(NEW.org_ids, 1), 0) = 0) THEN
    SELECT COALESCE(ARRAY_AGG(o.id ORDER BY o.created_at), '{}'::uuid[])
      INTO resolved_ids
      FROM public.organizations o
     WHERE o.name = ANY(NEW.orgs);
    NEW.org_ids := resolved_ids;
    NEW.org_id := CASE WHEN COALESCE(array_length(resolved_ids, 1), 0) > 0 THEN resolved_ids[1] ELSE NEW.org_id END;
  ELSIF NEW.org_id IS NOT NULL AND COALESCE(array_length(NEW.org_ids, 1), 0) = 0 THEN
    NEW.org_ids := ARRAY[NEW.org_id];
    SELECT COALESCE(ARRAY_AGG(o.name ORDER BY o.created_at), '{}'::text[])
      INTO resolved_names
      FROM public.organizations o
     WHERE o.id = ANY(NEW.org_ids);
    NEW.orgs := resolved_names;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.trg_sync_org_ref_fn()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  resolved_name TEXT;
  resolved_id UUID;
BEGIN
  IF NEW.org_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.org_id IS DISTINCT FROM OLD.org_id OR COALESCE(NEW.org_name, '') = '') THEN
    SELECT name INTO resolved_name FROM public.organizations WHERE id = NEW.org_id LIMIT 1;
    IF resolved_name IS NOT NULL THEN
      NEW.org_name := resolved_name;
    END IF;
  ELSIF COALESCE(NEW.org_name, '') <> '' AND (NEW.org_id IS NULL OR (TG_OP = 'UPDATE' AND NEW.org_name IS DISTINCT FROM OLD.org_name)) THEN
    SELECT id INTO resolved_id FROM public.organizations WHERE lower(name) = lower(NEW.org_name) LIMIT 1;
    IF resolved_id IS NOT NULL THEN
      NEW.org_id := resolved_id;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.trg_notify_low_stock_fn()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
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
    FROM minilikha_internal.app_settings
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
      INSERT INTO minilikha_internal.notifications (text, type, nav, unread, time_label, ref_type, ref_id, ref_tab)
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
$function$;

CREATE OR REPLACE FUNCTION public.trg_notify_new_sale_fn()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  time_str TEXT := 'Today, ' || to_char(NOW() AT TIME ZONE 'Asia/Manila', 'FMHH12:MI AM');
BEGIN
  INSERT INTO minilikha_internal.notifications (text, type, nav, unread, time_label, ref_type, ref_id, ref_tab)
  VALUES (
    'New ' || lower(NEW.status) || ' sale ' || NEW.invoice_no || ' for ' || NEW.customer_name || ' (' || NEW.org_name || ').',
    CASE WHEN NEW.status = 'Failed' THEN 'warning' ELSE 'success' END,
    'transactions',
    TRUE,
    time_str,
    'transactions',
    COALESCE(NULLIF(NEW.invoice_no, ''), NEW.id::text),
    NULL
  );
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.trg_notify_new_staff_fn()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  time_str TEXT := 'Today, ' || to_char(NOW() AT TIME ZONE 'Asia/Manila', 'FMHH12:MI AM');
BEGIN
  INSERT INTO minilikha_internal.notifications (text, type, nav, unread, time_label, ref_type, ref_id, ref_tab)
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
$function$;

CREATE OR REPLACE FUNCTION public.next_invoice_number(org_name_param text DEFAULT NULL::text, custom_prefix text DEFAULT NULL::text)
 RETURNS text
 LANGUAGE plpgsql
AS $function$
DECLARE
  resolved_prefix TEXT;
  seq_val BIGINT;
  candidate TEXT;
BEGIN
  resolved_prefix := NULLIF(BTRIM(COALESCE(custom_prefix, '')), '');

  IF resolved_prefix IS NULL AND org_name_param IS NOT NULL AND BTRIM(org_name_param) <> '' THEN
    SELECT NULLIF(BTRIM(COALESCE(business->>'invoicePrefix', '')), '')
      INTO resolved_prefix
      FROM minilikha_internal.app_settings
     WHERE setting_key = 'org:' || org_name_param
     LIMIT 1;
  END IF;

  IF resolved_prefix IS NULL THEN
    SELECT NULLIF(BTRIM(COALESCE(business->>'invoicePrefix', '')), '')
      INTO resolved_prefix
      FROM minilikha_internal.app_settings
     WHERE setting_key = 'global'
     LIMIT 1;
  END IF;

  resolved_prefix := COALESCE(resolved_prefix, 'ML-INV-');

  LOOP
    seq_val := nextval('public.invoice_number_seq');
    candidate := resolved_prefix || LPAD(seq_val::text, GREATEST(4, length(seq_val::text)), '0');
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.transactions WHERE invoice_no = candidate);
  END LOOP;

  RETURN candidate;
END;
$function$;
