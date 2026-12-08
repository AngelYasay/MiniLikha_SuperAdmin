-- MiniLikha Organization Database Schema
-- Applied identically to each organization's Supabase project (Bead Charms, Crochet Products, Clay Figurines).

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 1. Product Categories
CREATE TABLE IF NOT EXISTS public.product_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_name TEXT NOT NULL,
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (org_name, name)
);

-- 2. Products
CREATE TABLE IF NOT EXISTS public.products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sku TEXT NOT NULL UNIQUE,
  org_name TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'General',
  description TEXT NOT NULL DEFAULT '',
  retail NUMERIC(12, 2) NOT NULL DEFAULT 0,
  cost NUMERIC(12, 2) NOT NULL DEFAULT 0,
  stock INTEGER NOT NULL DEFAULT 0,
  min_stock INTEGER NOT NULL DEFAULT 10,
  status TEXT NOT NULL DEFAULT 'Out of Stock' CHECK (status IN ('In Stock', 'Low Stock', 'Out of Stock')),
  image TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'products'
  ) THEN
    ALTER TABLE public.products ADD COLUMN IF NOT EXISTS sku TEXT;
    ALTER TABLE public.products ADD COLUMN IF NOT EXISTS org_name TEXT NOT NULL DEFAULT 'Bead Charms';
    ALTER TABLE public.products ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'General';
    ALTER TABLE public.products ADD COLUMN IF NOT EXISTS retail NUMERIC(12, 2) NOT NULL DEFAULT 0;
    ALTER TABLE public.products ADD COLUMN IF NOT EXISTS cost NUMERIC(12, 2) NOT NULL DEFAULT 0;
    ALTER TABLE public.products ADD COLUMN IF NOT EXISTS stock INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE public.products ADD COLUMN IF NOT EXISTS min_stock INTEGER NOT NULL DEFAULT 10;
    ALTER TABLE public.products ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'Out of Stock';
    ALTER TABLE public.products ADD COLUMN IF NOT EXISTS image TEXT NOT NULL DEFAULT '';
    ALTER TABLE public.products ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '';
    ALTER TABLE public.products ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

    UPDATE public.products
    SET sku = 'LEGACY-' || id::TEXT
    WHERE sku IS NULL OR BTRIM(sku) = '';

    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'products' AND column_name = 'price'
    ) THEN
      UPDATE public.products SET retail = COALESCE(price, 0) WHERE retail = 0;
    END IF;

    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'products' AND column_name = 'reorder_level'
    ) THEN
      UPDATE public.products SET min_stock = COALESCE(reorder_level, 10);
    END IF;

    CREATE UNIQUE INDEX IF NOT EXISTS products_sku_key ON public.products(sku);
  END IF;
END $$;

-- 3. Inventory Items
CREATE TABLE IF NOT EXISTS public.inventory_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sku TEXT NOT NULL UNIQUE,
  org_name TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'General',
  stock INTEGER NOT NULL DEFAULT 0,
  reorder INTEGER NOT NULL DEFAULT 10,
  unit TEXT NOT NULL DEFAULT 'units',
  status TEXT NOT NULL DEFAULT 'Out of Stock' CHECK (status IN ('Sufficient', 'Reorder Soon', 'Low Stock', 'Critical Low', 'Out of Stock')),
  audited TEXT NOT NULL DEFAULT 'Just now',
  image TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Raw Materials
CREATE TABLE IF NOT EXISTS public.materials (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sku TEXT NOT NULL UNIQUE,
  org_name TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Beads',
  stock INTEGER NOT NULL DEFAULT 0,
  reorder INTEGER NOT NULL DEFAULT 10,
  unit TEXT NOT NULL DEFAULT 'packs',
  supplier TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Out of Stock' CHECK (status IN ('Sufficient', 'Reorder Soon', 'Low Stock', 'Critical Low', 'Out of Stock')),
  audited TEXT NOT NULL DEFAULT 'Just now',
  image TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Transactions
CREATE TABLE IF NOT EXISTS public.transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_no TEXT NOT NULL UNIQUE,
  org_name TEXT NOT NULL,
  customer_id UUID,
  customer_name TEXT NOT NULL,
  product_summary TEXT NOT NULL,
  division TEXT NOT NULL DEFAULT '',
  tx_date TEXT NOT NULL,
  items_count INTEGER NOT NULL DEFAULT 1,
  subtotal NUMERIC(12, 2) NOT NULL DEFAULT 0,
  tax_rate NUMERIC(5, 2) NOT NULL DEFAULT 12,
  tax_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  payment_method TEXT NOT NULL DEFAULT 'Cash',
  status TEXT NOT NULL DEFAULT 'Success' CHECK (status IN ('Success', 'Pending', 'Failed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Transaction Line Items
DO $$
DECLARE
  product_id_type TEXT;
BEGIN
  SELECT c.udt_name
  INTO product_id_type
  FROM information_schema.columns c
  WHERE c.table_schema = 'public'
    AND c.table_name = 'products'
    AND c.column_name = 'id';

  IF product_id_type = 'int8' THEN
    CREATE TABLE IF NOT EXISTS public.transaction_items (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      transaction_id UUID NOT NULL REFERENCES public.transactions(id) ON DELETE CASCADE,
      product_id BIGINT REFERENCES public.products(id) ON DELETE SET NULL,
      product_name TEXT NOT NULL,
      division TEXT NOT NULL DEFAULT '',
      qty INTEGER NOT NULL DEFAULT 1 CHECK (qty > 0),
      unit_price NUMERIC(12, 2) NOT NULL DEFAULT 0,
      line_total NUMERIC(12, 2) NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  ELSE
    CREATE TABLE IF NOT EXISTS public.transaction_items (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      transaction_id UUID NOT NULL REFERENCES public.transactions(id) ON DELETE CASCADE,
      product_id UUID REFERENCES public.products(id) ON DELETE SET NULL,
      product_name TEXT NOT NULL,
      division TEXT NOT NULL DEFAULT '',
      qty INTEGER NOT NULL DEFAULT 1 CHECK (qty > 0),
      unit_price NUMERIC(12, 2) NOT NULL DEFAULT 0,
      line_total NUMERIC(12, 2) NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_products_org_status ON public.products(org_name, status);
CREATE INDEX IF NOT EXISTS idx_inventory_org_status ON public.inventory_items(org_name, status);
CREATE INDEX IF NOT EXISTS idx_materials_org_status ON public.materials(org_name, status);
CREATE INDEX IF NOT EXISTS idx_transactions_org_status ON public.transactions(org_name, status);
CREATE INDEX IF NOT EXISTS idx_transactions_date ON public.transactions(tx_date);
CREATE INDEX IF NOT EXISTS idx_tx_items_tx_id ON public.transaction_items(transaction_id);

DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['products', 'inventory_items', 'materials', 'transactions']
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%I_updated_at ON public.%I;', tbl, tbl);
    EXECUTE format('CREATE TRIGGER trg_%I_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();', tbl, tbl);
  END LOOP;
END $$;

DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'product_categories', 'products', 'inventory_items',
    'materials', 'transactions', 'transaction_items'
  ]
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('DROP POLICY IF EXISTS "deny_anon_%I" ON public.%I;', tbl, tbl);
    EXECUTE format('CREATE POLICY "deny_anon_%I" ON public.%I FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);', tbl, tbl);
  END LOOP;
END $$;
