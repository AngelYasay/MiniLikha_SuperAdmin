-- MiniLikha_SuperAdmin: Add reference columns (ref_type, ref_id, ref_tab) to notifications

-- 1. Schema columns
ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS ref_type TEXT,
  ADD COLUMN IF NOT EXISTS ref_id TEXT,
  ADD COLUMN IF NOT EXISTS ref_tab TEXT;

CREATE INDEX IF NOT EXISTS idx_notifications_ref ON public.notifications(ref_type, ref_id);

-- 2. Update notification triggers so future notifications carry target record references
CREATE OR REPLACE FUNCTION public.trg_notify_low_stock_fn()
RETURNS TRIGGER AS $$
DECLARE
  nav_target TEXT := CASE WHEN TG_TABLE_NAME = 'products' THEN 'products' ELSE 'inventory' END;
  ref_tab_val TEXT := CASE
    WHEN TG_TABLE_NAME = 'materials' THEN 'materials'
    WHEN TG_TABLE_NAME = 'inventory_items' THEN 'products'
    ELSE NULL
  END;
  time_str TEXT := 'Today, ' || to_char(NOW() AT TIME ZONE 'Asia/Manila', 'FMHH12:MI AM');
BEGIN
  IF NEW.status IN ('Low Stock', 'Critical Low', 'Out of Stock') THEN
    IF TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM NEW.status) THEN
      INSERT INTO public.notifications (text, type, nav, unread, time_label, ref_type, ref_id, ref_tab)
      VALUES (
        NEW.name || ' (' || NEW.org_name || ') is ' || lower(NEW.status) || ' (' || NEW.stock || ' left).',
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

CREATE OR REPLACE FUNCTION public.trg_notify_new_sale_fn()
RETURNS TRIGGER AS $$
DECLARE
  time_str TEXT := 'Today, ' || to_char(NOW() AT TIME ZONE 'Asia/Manila', 'FMHH12:MI AM');
BEGIN
  INSERT INTO public.notifications (text, type, nav, unread, time_label, ref_type, ref_id, ref_tab)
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
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION public.trg_notify_new_staff_fn()
RETURNS TRIGGER AS $$
DECLARE
  time_str TEXT := 'Today, ' || to_char(NOW() AT TIME ZONE 'Asia/Manila', 'FMHH12:MI AM');
BEGIN
  INSERT INTO public.notifications (text, type, nav, unread, time_label, ref_type, ref_id, ref_tab)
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
$$ LANGUAGE plpgsql;

-- 3. Backfill existing notification rows where ref_id IS NULL
UPDATE public.notifications n
   SET ref_type = 'products',
       ref_id = p.id::text,
       ref_tab = NULL
  FROM public.products p
 WHERE n.ref_id IS NULL
   AND n.nav = 'products'
   AND n.text LIKE p.name || ' (' || p.org_name || ') is %';

UPDATE public.notifications n
   SET ref_type = 'inventory',
       ref_id = i.id::text,
       ref_tab = 'products'
  FROM public.inventory_items i
 WHERE n.ref_id IS NULL
   AND n.nav = 'inventory'
   AND n.text LIKE i.name || ' (' || i.org_name || ') is %';

UPDATE public.notifications n
   SET ref_type = 'inventory',
       ref_id = m.id::text,
       ref_tab = 'materials'
  FROM public.materials m
 WHERE n.ref_id IS NULL
   AND n.nav = 'inventory'
   AND n.text LIKE m.name || ' (' || m.org_name || ') is %';

UPDATE public.notifications n
   SET ref_type = 'transactions',
       ref_id = t.invoice_no,
       ref_tab = NULL
  FROM public.transactions t
 WHERE n.ref_id IS NULL
   AND n.nav = 'transactions'
   AND t.invoice_no IS NOT NULL
   AND t.invoice_no <> ''
   AND n.text LIKE '% sale ' || t.invoice_no || ' for %';

UPDATE public.notifications n
   SET ref_type = 'staff',
       ref_id = s.id::text,
       ref_tab = NULL
  FROM public.staff s
 WHERE n.ref_id IS NULL
   AND n.nav = 'staff'
   AND n.text LIKE 'New staff member ' || s.name || ' (%';

UPDATE public.notifications n
   SET ref_type = 'organizations',
       ref_id = o.id::text,
       ref_tab = NULL
  FROM public.organizations o
 WHERE n.ref_id IS NULL
   AND n.nav = 'organizations'
   AND n.text = 'New organization "' || o.name || '" registered.';

UPDATE public.notifications
   SET ref_type = nav
 WHERE ref_type IS NULL;
