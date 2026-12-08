CREATE TABLE IF NOT EXISTS public.suppliers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (BTRIM(name) <> ''),
  contact_person TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  updated_by TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_suppliers_org_name
  ON public.suppliers (org_id, LOWER(name));
CREATE INDEX IF NOT EXISTS idx_suppliers_org_id
  ON public.suppliers (org_id);

DROP TRIGGER IF EXISTS trg_suppliers_updated_at ON public.suppliers;
CREATE TRIGGER trg_suppliers_updated_at
  BEFORE UPDATE ON public.suppliers
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.suppliers ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "deny_anon_suppliers" ON public.suppliers;
DROP POLICY IF EXISTS "org_access_suppliers" ON public.suppliers;
CREATE POLICY "deny_anon_suppliers" ON public.suppliers
  FOR ALL TO anon USING (false) WITH CHECK (false);
CREATE POLICY "org_access_suppliers" ON public.suppliers
  FOR ALL TO authenticated
  USING (public.user_has_org(org_id, NULL))
  WITH CHECK (public.user_has_org(org_id, NULL));

INSERT INTO public.suppliers (org_id, name)
SELECT org_id, BTRIM(supplier)
FROM public.raw_materials
WHERE org_id IS NOT NULL AND COALESCE(BTRIM(supplier), '') <> ''
GROUP BY org_id, BTRIM(supplier)
ON CONFLICT DO NOTHING;
