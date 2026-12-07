-- MiniLikha_SuperAdmin: Complete columns, audit_log, triggers, and Supabase Realtime publication

-- 1. Add missing count columns on organizations
ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS products INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS orders INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS stock INTEGER NOT NULL DEFAULT 0;

-- 2. Create audit_log table (who, what table, what row, action, old/new values, timestamp)
CREATE TABLE IF NOT EXISTS public.audit_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor TEXT NOT NULL DEFAULT 'system',
  table_name TEXT NOT NULL,
  record_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('INSERT', 'UPDATE', 'DELETE')),
  old_values JSONB,
  new_values JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_log_table_created ON public.audit_log(table_name, created_at DESC);

ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "deny_anon_audit_log" ON public.audit_log;
CREATE POLICY "deny_anon_audit_log" ON public.audit_log FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

-- 3. Recalculate organization counts (products, orders, stock)
CREATE OR REPLACE FUNCTION public.recalc_org_stats(target_org TEXT)
RETURNS VOID AS $$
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
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION public.trg_recalc_org_stats_fn()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM public.recalc_org_stats(OLD.org_name);
    RETURN OLD;
  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD.org_name IS DISTINCT FROM NEW.org_name THEN
      PERFORM public.recalc_org_stats(OLD.org_name);
    END IF;
    PERFORM public.recalc_org_stats(NEW.org_name);
    RETURN NEW;
  ELSE
    PERFORM public.recalc_org_stats(NEW.org_name);
    RETURN NEW;
  END IF;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_products_org_stats ON public.products;
CREATE TRIGGER trg_products_org_stats
  AFTER INSERT OR UPDATE OR DELETE ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.trg_recalc_org_stats_fn();

DROP TRIGGER IF EXISTS trg_transactions_org_stats ON public.transactions;
CREATE TRIGGER trg_transactions_org_stats
  AFTER INSERT OR UPDATE OR DELETE ON public.transactions
  FOR EACH ROW EXECUTE FUNCTION public.trg_recalc_org_stats_fn();

DROP TRIGGER IF EXISTS trg_inventory_org_stats ON public.inventory_items;
CREATE TRIGGER trg_inventory_org_stats
  AFTER INSERT OR UPDATE OR DELETE ON public.inventory_items
  FOR EACH ROW EXECUTE FUNCTION public.trg_recalc_org_stats_fn();

-- 4. Reduce product and inventory stock automatically when a Success sale line item is inserted
CREATE OR REPLACE FUNCTION public.trg_tx_item_deduct_stock_fn()
RETURNS TRIGGER AS $$
DECLARE
  tx_status TEXT;
  tx_org TEXT;
BEGIN
  SELECT status, org_name INTO tx_status, tx_org
    FROM public.transactions
   WHERE id = NEW.transaction_id;

  IF tx_status <> 'Success' THEN
    RETURN NEW;
  END IF;

  -- Deduct from matching product
  IF NEW.product_id IS NOT NULL THEN
    UPDATE public.products
       SET stock = GREATEST(0, stock - NEW.qty),
           status = CASE
             WHEN GREATEST(0, stock - NEW.qty) <= 0 THEN 'Out of Stock'
             WHEN GREATEST(0, stock - NEW.qty) <= min_stock THEN 'Low Stock'
             ELSE 'In Stock'
           END
     WHERE id = NEW.product_id;
  ELSE
    UPDATE public.products
       SET stock = GREATEST(0, stock - NEW.qty),
           status = CASE
             WHEN GREATEST(0, stock - NEW.qty) <= 0 THEN 'Out of Stock'
             WHEN GREATEST(0, stock - NEW.qty) <= min_stock THEN 'Low Stock'
             ELSE 'In Stock'
           END
     WHERE org_name = tx_org AND name = NEW.product_name;
  END IF;

  -- Deduct from matching inventory item
  UPDATE public.inventory_items
     SET stock = GREATEST(0, stock - NEW.qty),
         status = CASE
           WHEN GREATEST(0, stock - NEW.qty) <= 0 THEN 'Out of Stock'
           WHEN GREATEST(0, stock - NEW.qty) <= reorder * 0.3 THEN 'Critical Low'
           WHEN GREATEST(0, stock - NEW.qty) <= reorder THEN 'Low Stock'
           WHEN GREATEST(0, stock - NEW.qty) <= reorder * 1.5 THEN 'Reorder Soon'
           ELSE 'Sufficient'
         END
   WHERE org_name = tx_org AND name = NEW.product_name;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_tx_item_deduct_stock ON public.transaction_items;
CREATE TRIGGER trg_tx_item_deduct_stock
  AFTER INSERT ON public.transaction_items
  FOR EACH ROW EXECUTE FUNCTION public.trg_tx_item_deduct_stock_fn();

-- 5. Notification triggers for low stock, new sale, and new staff
CREATE OR REPLACE FUNCTION public.trg_notify_low_stock_fn()
RETURNS TRIGGER AS $$
DECLARE
  nav_target TEXT := CASE WHEN TG_TABLE_NAME = 'products' THEN 'products' ELSE 'inventory' END;
  time_str TEXT := 'Today, ' || to_char(NOW() AT TIME ZONE 'Asia/Manila', 'FMHH12:MI AM');
BEGIN
  IF NEW.status IN ('Low Stock', 'Critical Low', 'Out of Stock') THEN
    IF TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM NEW.status) THEN
      INSERT INTO public.notifications (text, type, nav, unread, time_label)
      VALUES (
        NEW.name || ' (' || NEW.org_name || ') is ' || lower(NEW.status) || ' (' || NEW.stock || ' left).',
        'warning',
        nav_target,
        TRUE,
        time_str
      );
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_products_low_stock_notify ON public.products;
CREATE TRIGGER trg_products_low_stock_notify
  AFTER INSERT OR UPDATE ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.trg_notify_low_stock_fn();

DROP TRIGGER IF EXISTS trg_inventory_low_stock_notify ON public.inventory_items;
CREATE TRIGGER trg_inventory_low_stock_notify
  AFTER INSERT OR UPDATE ON public.inventory_items
  FOR EACH ROW EXECUTE FUNCTION public.trg_notify_low_stock_fn();

DROP TRIGGER IF EXISTS trg_materials_low_stock_notify ON public.materials;
CREATE TRIGGER trg_materials_low_stock_notify
  AFTER INSERT OR UPDATE ON public.materials
  FOR EACH ROW EXECUTE FUNCTION public.trg_notify_low_stock_fn();

CREATE OR REPLACE FUNCTION public.trg_notify_new_sale_fn()
RETURNS TRIGGER AS $$
DECLARE
  time_str TEXT := 'Today, ' || to_char(NOW() AT TIME ZONE 'Asia/Manila', 'FMHH12:MI AM');
BEGIN
  INSERT INTO public.notifications (text, type, nav, unread, time_label)
  VALUES (
    'New ' || lower(NEW.status) || ' sale ' || NEW.invoice_no || ' for ' || NEW.customer_name || ' (' || NEW.org_name || ').',
    CASE WHEN NEW.status = 'Failed' THEN 'warning' ELSE 'success' END,
    'transactions',
    TRUE,
    time_str
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_transactions_notify ON public.transactions;
CREATE TRIGGER trg_transactions_notify
  AFTER INSERT ON public.transactions
  FOR EACH ROW EXECUTE FUNCTION public.trg_notify_new_sale_fn();

CREATE OR REPLACE FUNCTION public.trg_notify_new_staff_fn()
RETURNS TRIGGER AS $$
DECLARE
  time_str TEXT := 'Today, ' || to_char(NOW() AT TIME ZONE 'Asia/Manila', 'FMHH12:MI AM');
BEGIN
  INSERT INTO public.notifications (text, type, nav, unread, time_label)
  VALUES (
    'New staff member ' || NEW.name || ' (' || NEW.role || ') joined.',
    'info',
    'staff',
    TRUE,
    time_str
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_staff_notify ON public.staff;
CREATE TRIGGER trg_staff_notify
  AFTER INSERT ON public.staff
  FOR EACH ROW EXECUTE FUNCTION public.trg_notify_new_staff_fn();

-- 6. Enable Supabase Realtime on every table
DO $$
DECLARE
  tbl TEXT;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH tbl IN ARRAY ARRAY[
      'admin_users', 'security_questions', 'organizations', 'product_categories',
      'products', 'inventory_items', 'materials', 'customers', 'transactions',
      'transaction_items', 'staff', 'notifications', 'app_settings', 'activity_logs', 'audit_log'
    ]
    LOOP
      IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = tbl
      ) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I;', tbl);
      END IF;
    END LOOP;
  END IF;
END $$;

-- 7. Backfill organization counts for existing organizations
DO $$
DECLARE
  org_rec RECORD;
BEGIN
  FOR org_rec IN SELECT name FROM public.organizations LOOP
    PERFORM public.recalc_org_stats(org_rec.name);
  END LOOP;
END $$;
