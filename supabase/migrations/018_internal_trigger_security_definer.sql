-- Allow triggers and helper functions invoked via Supabase PostgREST roles
-- to read/write minilikha_internal tables without exposing the schema publicly.

ALTER FUNCTION public.trg_notify_low_stock_fn()
  SECURITY DEFINER SET search_path = public, minilikha_internal, pg_temp;

ALTER FUNCTION public.trg_notify_new_sale_fn()
  SECURITY DEFINER SET search_path = public, minilikha_internal, pg_temp;

ALTER FUNCTION public.trg_notify_new_staff_fn()
  SECURITY DEFINER SET search_path = public, minilikha_internal, pg_temp;

ALTER FUNCTION public.next_invoice_number(text, text)
  SECURITY DEFINER SET search_path = public, minilikha_internal, pg_temp;

ALTER FUNCTION public.is_super_admin()
  SECURITY DEFINER SET search_path = public, minilikha_internal, pg_temp;
