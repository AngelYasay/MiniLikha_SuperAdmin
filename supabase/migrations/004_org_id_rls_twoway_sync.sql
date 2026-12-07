-- MiniLikha_SuperAdmin: org_id UUID foreign keys, updated_by, triggers, two-way sync audit_log, and RLS

-- 1. Add org_id FK, org_ids (multi-org), updated_by, and updated_at columns
ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS updated_by TEXT NOT NULL DEFAULT 'system';

ALTER TABLE public.product_categories
  ADD COLUMN IF NOT EXISTS org_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS updated_by TEXT NOT NULL DEFAULT 'system',
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS org_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS updated_by TEXT NOT NULL DEFAULT 'system';

ALTER TABLE public.inventory_items
  ADD COLUMN IF NOT EXISTS org_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS updated_by TEXT NOT NULL DEFAULT 'system';

ALTER TABLE public.materials
  ADD COLUMN IF NOT EXISTS org_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS updated_by TEXT NOT NULL DEFAULT 'system';

ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS org_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS updated_by TEXT NOT NULL DEFAULT 'system';

ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS org_id UUID REFERENCES public.organizations(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS org_ids UUID[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS updated_by TEXT NOT NULL DEFAULT 'system';

ALTER TABLE public.staff
  ADD COLUMN IF NOT EXISTS org_id UUID REFERENCES public.organizations(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS org_ids UUID[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS updated_by TEXT NOT NULL DEFAULT 'system';

-- 2. Indexes for fast org_id filtering & RLS checks
CREATE INDEX IF NOT EXISTS idx_categories_org_id ON public.product_categories(org_id);
CREATE INDEX IF NOT EXISTS idx_products_org_id ON public.products(org_id);
CREATE INDEX IF NOT EXISTS idx_inventory_org_id ON public.inventory_items(org_id);
CREATE INDEX IF NOT EXISTS idx_materials_org_id ON public.materials(org_id);
CREATE INDEX IF NOT EXISTS idx_transactions_org_id ON public.transactions(org_id);
CREATE INDEX IF NOT EXISTS idx_customers_org_id ON public.customers(org_id);
CREATE INDEX IF NOT EXISTS idx_customers_org_ids ON public.customers USING GIN(org_ids);
CREATE INDEX IF NOT EXISTS idx_staff_org_id ON public.staff(org_id);
CREATE INDEX IF NOT EXISTS idx_staff_org_ids ON public.staff USING GIN(org_ids);

-- 3. Backfill org_id and org_ids on all existing rows
UPDATE public.product_categories c
   SET org_id = o.id
  FROM public.organizations o
 WHERE lower(o.name) = lower(c.org_name)
   AND (c.org_id IS DISTINCT FROM o.id);

UPDATE public.products p
   SET org_id = o.id
  FROM public.organizations o
 WHERE lower(o.name) = lower(p.org_name)
   AND (p.org_id IS DISTINCT FROM o.id);

UPDATE public.inventory_items i
   SET org_id = o.id
  FROM public.organizations o
 WHERE lower(o.name) = lower(i.org_name)
   AND (i.org_id IS DISTINCT FROM o.id);

UPDATE public.materials m
   SET org_id = o.id
  FROM public.organizations o
 WHERE lower(o.name) = lower(m.org_name)
   AND (m.org_id IS DISTINCT FROM o.id);

UPDATE public.transactions t
   SET org_id = o.id
  FROM public.organizations o
 WHERE lower(o.name) = lower(t.org_name)
   AND (t.org_id IS DISTINCT FROM o.id);

UPDATE public.customers c
   SET org_ids = COALESCE(
         (SELECT ARRAY_AGG(o.id ORDER BY o.created_at)
            FROM public.organizations o
           WHERE o.name = ANY(c.orgs)),
         '{}'::uuid[]
       ),
       org_id = COALESCE(
         (SELECT o.id FROM public.organizations o WHERE o.name = c.orgs[1] LIMIT 1),
         c.org_id
       )
 WHERE COALESCE(array_length(c.org_ids, 1), 0) = 0 AND COALESCE(array_length(c.orgs, 1), 0) > 0;

UPDATE public.staff s
   SET org_ids = COALESCE(
         (SELECT ARRAY_AGG(o.id ORDER BY o.created_at)
            FROM public.organizations o
           WHERE o.name = ANY(s.orgs)),
         '{}'::uuid[]
       ),
       org_id = COALESCE(
         (SELECT o.id FROM public.organizations o WHERE o.name = s.orgs[1] LIMIT 1),
         s.org_id
       )
 WHERE COALESCE(array_length(s.org_ids, 1), 0) = 0 AND COALESCE(array_length(s.orgs, 1), 0) > 0;

-- 4. Keep org_id <-> org_name (and org_ids <-> orgs) synchronized automatically
CREATE OR REPLACE FUNCTION public.trg_sync_org_ref_fn()
RETURNS TRIGGER AS $$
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
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION public.trg_sync_multi_org_ref_fn()
RETURNS TRIGGER AS $$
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
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_categories_sync_org ON public.product_categories;
CREATE TRIGGER trg_categories_sync_org BEFORE INSERT OR UPDATE ON public.product_categories
  FOR EACH ROW EXECUTE FUNCTION public.trg_sync_org_ref_fn();

DROP TRIGGER IF EXISTS trg_products_sync_org ON public.products;
CREATE TRIGGER trg_products_sync_org BEFORE INSERT OR UPDATE ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.trg_sync_org_ref_fn();

DROP TRIGGER IF EXISTS trg_inventory_sync_org ON public.inventory_items;
CREATE TRIGGER trg_inventory_sync_org BEFORE INSERT OR UPDATE ON public.inventory_items
  FOR EACH ROW EXECUTE FUNCTION public.trg_sync_org_ref_fn();

DROP TRIGGER IF EXISTS trg_materials_sync_org ON public.materials;
CREATE TRIGGER trg_materials_sync_org BEFORE INSERT OR UPDATE ON public.materials
  FOR EACH ROW EXECUTE FUNCTION public.trg_sync_org_ref_fn();

DROP TRIGGER IF EXISTS trg_transactions_sync_org ON public.transactions;
CREATE TRIGGER trg_transactions_sync_org BEFORE INSERT OR UPDATE ON public.transactions
  FOR EACH ROW EXECUTE FUNCTION public.trg_sync_org_ref_fn();

DROP TRIGGER IF EXISTS trg_customers_sync_org ON public.customers;
CREATE TRIGGER trg_customers_sync_org BEFORE INSERT OR UPDATE ON public.customers
  FOR EACH ROW EXECUTE FUNCTION public.trg_sync_multi_org_ref_fn();

DROP TRIGGER IF EXISTS trg_staff_sync_org ON public.staff;
CREATE TRIGGER trg_staff_sync_org BEFORE INSERT OR UPDATE ON public.staff
  FOR EACH ROW EXECUTE FUNCTION public.trg_sync_multi_org_ref_fn();

DROP TRIGGER IF EXISTS trg_categories_updated_at ON public.product_categories;
CREATE TRIGGER trg_categories_updated_at BEFORE UPDATE ON public.product_categories
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 5. Automatic updated_at + audit_log trigger on all org-owned tables (works for both Express API and direct Supabase writes)
CREATE OR REPLACE FUNCTION public.trg_org_audit_fn()
RETURNS TRIGGER AS $$
DECLARE
  actor_name TEXT;
  rec_id TEXT;
BEGIN
  -- Avoid recursive audit spam when recalc_org_stats updates organizations counts from child triggers
  IF TG_TABLE_NAME = 'organizations' AND pg_trigger_depth() > 1 THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN
    actor_name := COALESCE(NULLIF(to_jsonb(OLD)->>'updated_by', ''), NULLIF(auth.jwt() ->> 'email', ''), 'system');
    rec_id := COALESCE(to_jsonb(OLD)->>'id', '');
    INSERT INTO public.audit_log (actor, table_name, record_id, action, old_values, new_values)
    VALUES (actor_name, TG_TABLE_NAME, rec_id, 'DELETE', to_jsonb(OLD), NULL);
    RETURN OLD;
  ELSIF TG_OP = 'UPDATE' THEN
    actor_name := COALESCE(NULLIF(to_jsonb(NEW)->>'updated_by', ''), NULLIF(auth.jwt() ->> 'email', ''), 'system');
    rec_id := COALESCE(to_jsonb(NEW)->>'id', '');
    INSERT INTO public.audit_log (actor, table_name, record_id, action, old_values, new_values)
    VALUES (actor_name, TG_TABLE_NAME, rec_id, 'UPDATE', to_jsonb(OLD), to_jsonb(NEW));
    RETURN NEW;
  ELSE
    actor_name := COALESCE(NULLIF(to_jsonb(NEW)->>'updated_by', ''), NULLIF(auth.jwt() ->> 'email', ''), 'system');
    rec_id := COALESCE(to_jsonb(NEW)->>'id', '');
    INSERT INTO public.audit_log (actor, table_name, record_id, action, old_values, new_values)
    VALUES (actor_name, TG_TABLE_NAME, rec_id, 'INSERT', NULL, to_jsonb(NEW));
    RETURN NEW;
  END IF;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS trg_audit_organizations ON public.organizations;
CREATE TRIGGER trg_audit_organizations AFTER INSERT OR UPDATE OR DELETE ON public.organizations
  FOR EACH ROW EXECUTE FUNCTION public.trg_org_audit_fn();

DROP TRIGGER IF EXISTS trg_audit_categories ON public.product_categories;
CREATE TRIGGER trg_audit_categories AFTER INSERT OR UPDATE OR DELETE ON public.product_categories
  FOR EACH ROW EXECUTE FUNCTION public.trg_org_audit_fn();

DROP TRIGGER IF EXISTS trg_audit_products ON public.products;
CREATE TRIGGER trg_audit_products AFTER INSERT OR UPDATE OR DELETE ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.trg_org_audit_fn();

DROP TRIGGER IF EXISTS trg_audit_inventory ON public.inventory_items;
CREATE TRIGGER trg_audit_inventory AFTER INSERT OR UPDATE OR DELETE ON public.inventory_items
  FOR EACH ROW EXECUTE FUNCTION public.trg_org_audit_fn();

DROP TRIGGER IF EXISTS trg_audit_materials ON public.materials;
CREATE TRIGGER trg_audit_materials AFTER INSERT OR UPDATE OR DELETE ON public.materials
  FOR EACH ROW EXECUTE FUNCTION public.trg_org_audit_fn();

DROP TRIGGER IF EXISTS trg_audit_customers ON public.customers;
CREATE TRIGGER trg_audit_customers AFTER INSERT OR UPDATE OR DELETE ON public.customers
  FOR EACH ROW EXECUTE FUNCTION public.trg_org_audit_fn();

DROP TRIGGER IF EXISTS trg_audit_transactions ON public.transactions;
CREATE TRIGGER trg_audit_transactions AFTER INSERT OR UPDATE OR DELETE ON public.transactions
  FOR EACH ROW EXECUTE FUNCTION public.trg_org_audit_fn();

DROP TRIGGER IF EXISTS trg_audit_staff ON public.staff;
CREATE TRIGGER trg_audit_staff AFTER INSERT OR UPDATE OR DELETE ON public.staff
  FOR EACH ROW EXECUTE FUNCTION public.trg_org_audit_fn();

-- 6. RLS Helpers & Policies: Super Admin reads/writes all orgs; org users only read/write their own org_id
CREATE OR REPLACE FUNCTION public.is_super_admin()
RETURNS BOOLEAN AS $$
DECLARE
  jwt_role TEXT;
  jwt_email TEXT;
BEGIN
  IF auth.role() = 'service_role' THEN
    RETURN TRUE;
  END IF;
  jwt_role := LOWER(COALESCE(
    auth.jwt() -> 'app_metadata' ->> 'role',
    auth.jwt() ->> 'user_role',
    auth.jwt() -> 'user_metadata' ->> 'role',
    ''
  ));
  IF jwt_role = 'super admin' THEN
    RETURN TRUE;
  END IF;

  jwt_email := LOWER(COALESCE(auth.jwt() ->> 'email', ''));
  IF jwt_email = '' THEN
    RETURN FALSE;
  END IF;

  RETURN EXISTS (SELECT 1 FROM public.admin_users WHERE lower(email) = jwt_email)
      OR EXISTS (SELECT 1 FROM public.staff WHERE lower(email) = jwt_email AND role = 'Super Admin' AND status = 'Active');
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE;

CREATE OR REPLACE FUNCTION public.user_has_org(target_org_id UUID, target_org_ids UUID[] DEFAULT NULL)
RETURNS BOOLEAN AS $$
DECLARE
  claim_org_id UUID;
  jwt_email TEXT;
BEGIN
  IF public.is_super_admin() THEN
    RETURN TRUE;
  END IF;

  BEGIN
    claim_org_id := NULLIF(COALESCE(auth.jwt() -> 'app_metadata' ->> 'org_id', auth.jwt() ->> 'org_id', ''), '')::uuid;
  EXCEPTION WHEN OTHERS THEN
    claim_org_id := NULL;
  END;

  IF claim_org_id IS NOT NULL THEN
    IF claim_org_id = target_org_id THEN RETURN TRUE; END IF;
    IF target_org_ids IS NOT NULL AND claim_org_id = ANY(target_org_ids) THEN RETURN TRUE; END IF;
  END IF;

  jwt_email := LOWER(COALESCE(auth.jwt() ->> 'email', ''));
  IF jwt_email = '' THEN
    RETURN FALSE;
  END IF;

  RETURN EXISTS (
    SELECT 1
      FROM public.staff s
     WHERE lower(s.email) = jwt_email
       AND s.status = 'Active'
       AND (
         (target_org_id IS NOT NULL AND (s.org_id = target_org_id OR target_org_id = ANY(s.org_ids)))
         OR (target_org_ids IS NOT NULL AND (s.org_ids && target_org_ids OR s.org_id = ANY(target_org_ids)))
       )
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE;

-- Organizations policies
DROP POLICY IF EXISTS "deny_all_organizations" ON public.organizations;
DROP POLICY IF EXISTS "deny_anon_organizations" ON public.organizations;
DROP POLICY IF EXISTS "org_access_organizations" ON public.organizations;
CREATE POLICY "deny_anon_organizations" ON public.organizations FOR ALL TO anon USING (false) WITH CHECK (false);
CREATE POLICY "org_access_organizations" ON public.organizations FOR ALL TO authenticated
  USING (public.user_has_org(id, NULL))
  WITH CHECK (public.is_super_admin() OR public.user_has_org(id, NULL));

-- Single-org table policies
DROP POLICY IF EXISTS "deny_all_product_categories" ON public.product_categories;
DROP POLICY IF EXISTS "deny_anon_product_categories" ON public.product_categories;
DROP POLICY IF EXISTS "org_access_product_categories" ON public.product_categories;
CREATE POLICY "deny_anon_product_categories" ON public.product_categories FOR ALL TO anon USING (false) WITH CHECK (false);
CREATE POLICY "org_access_product_categories" ON public.product_categories FOR ALL TO authenticated
  USING (public.user_has_org(org_id, NULL))
  WITH CHECK (public.user_has_org(org_id, NULL));

DROP POLICY IF EXISTS "deny_all_products" ON public.products;
DROP POLICY IF EXISTS "deny_anon_products" ON public.products;
DROP POLICY IF EXISTS "org_access_products" ON public.products;
CREATE POLICY "deny_anon_products" ON public.products FOR ALL TO anon USING (false) WITH CHECK (false);
CREATE POLICY "org_access_products" ON public.products FOR ALL TO authenticated
  USING (public.user_has_org(org_id, NULL))
  WITH CHECK (public.user_has_org(org_id, NULL));

DROP POLICY IF EXISTS "deny_all_inventory_items" ON public.inventory_items;
DROP POLICY IF EXISTS "deny_anon_inventory_items" ON public.inventory_items;
DROP POLICY IF EXISTS "org_access_inventory_items" ON public.inventory_items;
CREATE POLICY "deny_anon_inventory_items" ON public.inventory_items FOR ALL TO anon USING (false) WITH CHECK (false);
CREATE POLICY "org_access_inventory_items" ON public.inventory_items FOR ALL TO authenticated
  USING (public.user_has_org(org_id, NULL))
  WITH CHECK (public.user_has_org(org_id, NULL));

DROP POLICY IF EXISTS "deny_all_materials" ON public.materials;
DROP POLICY IF EXISTS "deny_anon_materials" ON public.materials;
DROP POLICY IF EXISTS "org_access_materials" ON public.materials;
CREATE POLICY "deny_anon_materials" ON public.materials FOR ALL TO anon USING (false) WITH CHECK (false);
CREATE POLICY "org_access_materials" ON public.materials FOR ALL TO authenticated
  USING (public.user_has_org(org_id, NULL))
  WITH CHECK (public.user_has_org(org_id, NULL));

DROP POLICY IF EXISTS "deny_all_transactions" ON public.transactions;
DROP POLICY IF EXISTS "deny_anon_transactions" ON public.transactions;
DROP POLICY IF EXISTS "org_access_transactions" ON public.transactions;
CREATE POLICY "deny_anon_transactions" ON public.transactions FOR ALL TO anon USING (false) WITH CHECK (false);
CREATE POLICY "org_access_transactions" ON public.transactions FOR ALL TO authenticated
  USING (public.user_has_org(org_id, NULL))
  WITH CHECK (public.user_has_org(org_id, NULL));

DROP POLICY IF EXISTS "deny_all_transaction_items" ON public.transaction_items;
DROP POLICY IF EXISTS "deny_anon_transaction_items" ON public.transaction_items;
DROP POLICY IF EXISTS "org_access_transaction_items" ON public.transaction_items;
CREATE POLICY "deny_anon_transaction_items" ON public.transaction_items FOR ALL TO anon USING (false) WITH CHECK (false);
CREATE POLICY "org_access_transaction_items" ON public.transaction_items FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.transactions t WHERE t.id = transaction_items.transaction_id AND public.user_has_org(t.org_id, NULL)))
  WITH CHECK (EXISTS (SELECT 1 FROM public.transactions t WHERE t.id = transaction_items.transaction_id AND public.user_has_org(t.org_id, NULL)));

-- Multi-org tables (customers, staff)
DROP POLICY IF EXISTS "deny_all_customers" ON public.customers;
DROP POLICY IF EXISTS "deny_anon_customers" ON public.customers;
DROP POLICY IF EXISTS "org_access_customers" ON public.customers;
CREATE POLICY "deny_anon_customers" ON public.customers FOR ALL TO anon USING (false) WITH CHECK (false);
CREATE POLICY "org_access_customers" ON public.customers FOR ALL TO authenticated
  USING (public.user_has_org(org_id, org_ids))
  WITH CHECK (public.user_has_org(org_id, org_ids));

DROP POLICY IF EXISTS "deny_all_staff" ON public.staff;
DROP POLICY IF EXISTS "deny_anon_staff" ON public.staff;
DROP POLICY IF EXISTS "org_access_staff" ON public.staff;
CREATE POLICY "deny_anon_staff" ON public.staff FOR ALL TO anon USING (false) WITH CHECK (false);
CREATE POLICY "org_access_staff" ON public.staff FOR ALL TO authenticated
  USING (public.user_has_org(org_id, org_ids))
  WITH CHECK (public.user_has_org(org_id, org_ids));

-- Audit log readable by authenticated Super Admin, denied to anon
DROP POLICY IF EXISTS "deny_anon_audit_log" ON public.audit_log;
DROP POLICY IF EXISTS "super_admin_read_audit_log" ON public.audit_log;
CREATE POLICY "deny_anon_audit_log" ON public.audit_log FOR ALL TO anon USING (false) WITH CHECK (false);
CREATE POLICY "super_admin_read_audit_log" ON public.audit_log FOR SELECT TO authenticated
  USING (public.is_super_admin());
