-- MiniLikha_SuperAdmin: Multi-org external_refs for customers & staff + clean default last_order

ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS external_refs JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.staff
  ADD COLUMN IF NOT EXISTS external_refs JSONB NOT NULL DEFAULT '{}'::jsonb;

UPDATE public.customers
   SET external_refs = jsonb_build_object(external_source, external_id)
 WHERE external_source IS NOT NULL
   AND external_id IS NOT NULL
   AND external_refs = '{}'::jsonb;

UPDATE public.staff
   SET external_refs = jsonb_build_object(external_source, external_id)
 WHERE external_source IS NOT NULL
   AND external_id IS NOT NULL
   AND external_refs = '{}'::jsonb;

CREATE INDEX IF NOT EXISTS idx_customers_external_refs ON public.customers USING GIN (external_refs);
CREATE INDEX IF NOT EXISTS idx_staff_external_refs ON public.staff USING GIN (external_refs);

ALTER TABLE public.customers
  ALTER COLUMN last_order SET DEFAULT '';

UPDATE public.customers
   SET last_order = ''
 WHERE COALESCE(orders, 0) = 0
   AND last_order = 'Today';
