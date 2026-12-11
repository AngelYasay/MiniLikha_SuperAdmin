-- Send complete old rows for central-table DELETE events so direct Supabase
-- dashboard deletes can be written back to the matching organization database.
ALTER TABLE public.product_categories REPLICA IDENTITY FULL;
ALTER TABLE public.products REPLICA IDENTITY FULL;
ALTER TABLE public.inventory_items REPLICA IDENTITY FULL;
ALTER TABLE public.raw_materials REPLICA IDENTITY FULL;
ALTER TABLE public.transactions REPLICA IDENTITY FULL;
ALTER TABLE public.staff REPLICA IDENTITY FULL;
