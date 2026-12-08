-- MiniLikha_SuperAdmin: End-to-end Settings enforcement (invoice sequence, low-stock toggle, sessions, email outbox)

-- 1. Non-repeating invoice sequence & server-side generator
CREATE SEQUENCE IF NOT EXISTS public.invoice_number_seq START WITH 1 INCREMENT BY 1;

DO $$
DECLARE
  max_num BIGINT := 0;
  tx_count BIGINT := 0;
  start_val BIGINT := 1;
BEGIN
  SELECT COALESCE(MAX(NULLIF(regexp_replace(invoice_no, '^.*?(\d+)$', '\1'), '')::bigint), 0),
         COUNT(*)::bigint
    INTO max_num, tx_count
    FROM public.transactions
   WHERE invoice_no ~ '\d+$';

  start_val := GREATEST(1, max_num, tx_count);
  IF tx_count = 0 AND max_num = 0 THEN
    PERFORM setval('public.invoice_number_seq', 1, false);
  ELSE
    PERFORM setval('public.invoice_number_seq', start_val, true);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.next_invoice_number(org_name_param TEXT DEFAULT NULL, custom_prefix TEXT DEFAULT NULL)
RETURNS TEXT AS $$
DECLARE
  resolved_prefix TEXT;
  seq_val BIGINT;
  candidate TEXT;
BEGIN
  resolved_prefix := NULLIF(BTRIM(COALESCE(custom_prefix, '')), '');

  IF resolved_prefix IS NULL AND org_name_param IS NOT NULL AND BTRIM(org_name_param) <> '' THEN
    SELECT NULLIF(BTRIM(COALESCE(business->>'invoicePrefix', '')), '')
      INTO resolved_prefix
      FROM public.app_settings
     WHERE setting_key = 'org:' || org_name_param
     LIMIT 1;
  END IF;

  IF resolved_prefix IS NULL THEN
    SELECT NULLIF(BTRIM(COALESCE(business->>'invoicePrefix', '')), '')
      INTO resolved_prefix
      FROM public.app_settings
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
$$ LANGUAGE plpgsql;

-- 2. Low-stock alert trigger respects Settings "Low stock alerts" toggle & org threshold
CREATE OR REPLACE FUNCTION public.trg_notify_low_stock_fn()
RETURNS TRIGGER AS $$
DECLARE
  alerts_enabled BOOLEAN := TRUE;
  org_threshold INTEGER := NULL;
  eff_threshold INTEGER := 10;
  nav_target TEXT := CASE WHEN TG_TABLE_NAME = 'products' THEN 'products' ELSE 'inventory' END;
  ref_tab_val TEXT := CASE
    WHEN TG_TABLE_NAME = 'materials' THEN 'materials'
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

-- 3. Server-side admin sessions table for enforcing configured idle session timeout
CREATE TABLE IF NOT EXISTS public.admin_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.admin_users(id) ON DELETE CASCADE,
  last_active_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_admin_sessions_user ON public.admin_sessions(user_id, expires_at DESC);

ALTER TABLE public.admin_sessions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "deny_anon_admin_sessions" ON public.admin_sessions;
CREATE POLICY "deny_anon_admin_sessions" ON public.admin_sessions FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

-- 4. Email notifications & daily summary outbox + optional pg_cron schedule
CREATE TABLE IF NOT EXISTS public.email_outbox (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind TEXT NOT NULL CHECK (kind IN ('notification', 'daily_digest')),
  sender TEXT NOT NULL,
  recipient TEXT NOT NULL,
  subject TEXT NOT NULL,
  body_text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  provider_message_id TEXT,
  error_message TEXT,
  notification_id UUID,
  digest_date DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_email_outbox_created ON public.email_outbox(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_email_outbox_digest ON public.email_outbox(kind, digest_date);

ALTER TABLE public.email_outbox ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "deny_anon_email_outbox" ON public.email_outbox;
CREATE POLICY "deny_anon_email_outbox" ON public.email_outbox FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

CREATE OR REPLACE FUNCTION public.queue_daily_summary_digest()
RETURNS VOID AS $$
DECLARE
  daily_enabled BOOLEAN := FALSE;
  biz_email TEXT := 'hello@minilikha.com';
  recipient_email TEXT;
  tz_label TEXT := 'GMT+8 Manila';
  tz_iana TEXT := 'Asia/Manila';
  today_local DATE;
  tx_count INTEGER := 0;
  sales_sum NUMERIC := 0;
  low_count INTEGER := 0;
BEGIN
  SELECT COALESCE((preferences->>'daily')::boolean, FALSE),
         COALESCE(NULLIF(BTRIM(business->>'bizEmail'), ''), 'hello@minilikha.com'),
         COALESCE(NULLIF(BTRIM(preferences->>'timezone'), ''), 'GMT+8 Manila')
    INTO daily_enabled, biz_email, tz_label
    FROM public.app_settings
   WHERE setting_key = 'global'
   LIMIT 1;

  IF NOT COALESCE(daily_enabled, FALSE) THEN
    RETURN;
  END IF;

  tz_iana := CASE tz_label
    WHEN 'GMT+9 Tokyo' THEN 'Asia/Tokyo'
    WHEN 'GMT+0 UTC' THEN 'UTC'
    WHEN 'GMT-8 Los Angeles' THEN 'America/Los_Angeles'
    ELSE 'Asia/Manila'
  END;

  today_local := (NOW() AT TIME ZONE tz_iana)::date;

  IF EXISTS (SELECT 1 FROM public.email_outbox WHERE kind = 'daily_digest' AND digest_date = today_local) THEN
    RETURN;
  END IF;

  SELECT email INTO recipient_email FROM public.admin_users ORDER BY created_at ASC LIMIT 1;
  recipient_email := COALESCE(recipient_email, biz_email);

  SELECT COUNT(*)::int, COALESCE(SUM(amount), 0)
    INTO tx_count, sales_sum
    FROM public.transactions
   WHERE status = 'Success';

  SELECT COUNT(*)::int
    INTO low_count
    FROM public.products
   WHERE status IN ('Low Stock', 'Out of Stock');

  INSERT INTO public.email_outbox (kind, sender, recipient, subject, body_text, status, digest_date)
  VALUES (
    'daily_digest',
    biz_email,
    recipient_email,
    'MiniLikha Daily Summary (' || today_local::text || ')',
    'Orders: ' || tx_count || ', Total Sales: PHP ' || ROUND(sales_sum, 2) || ', Low Stock Products: ' || low_count,
    'queued',
    today_local
  );
END;
$$ LANGUAGE plpgsql;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    BEGIN
      PERFORM cron.unschedule('minilikha-daily-summary');
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
    PERFORM cron.schedule('minilikha-daily-summary', '0 0 * * *', 'SELECT public.queue_daily_summary_digest();');
  END IF;
END $$;
