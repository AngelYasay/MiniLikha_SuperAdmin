-- MiniLikha_SuperAdmin: Remove unnecessary log, outbox, and backup tables/triggers

-- 1. Unschedule optional daily digest pg_cron job & drop helper function
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    BEGIN
      PERFORM cron.unschedule('minilikha-daily-summary');
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END IF;
END $$;

DROP FUNCTION IF EXISTS public.queue_daily_summary_digest();

-- 2. Drop audit triggers on business tables and trigger function
DROP TRIGGER IF EXISTS trg_audit_customers ON public.customers;
DROP TRIGGER IF EXISTS trg_audit_inventory ON public.inventory_items;
DROP TRIGGER IF EXISTS trg_audit_materials ON public.materials;
DROP TRIGGER IF EXISTS trg_audit_organizations ON public.organizations;
DROP TRIGGER IF EXISTS trg_audit_categories ON public.product_categories;
DROP TRIGGER IF EXISTS trg_audit_products ON public.products;
DROP TRIGGER IF EXISTS trg_audit_staff ON public.staff;
DROP TRIGGER IF EXISTS trg_audit_transactions ON public.transactions;
DROP FUNCTION IF EXISTS public.trg_org_audit_fn();

-- 3. Drop unnecessary tables
DROP TABLE IF EXISTS public.data_backups CASCADE;
DROP TABLE IF EXISTS public.email_outbox CASCADE;
DROP TABLE IF EXISTS public.sync_log CASCADE;
DROP TABLE IF EXISTS public.audit_log CASCADE;
