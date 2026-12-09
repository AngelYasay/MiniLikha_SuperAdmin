-- Ensure public.suppliers is included in supabase_realtime publication for automatic live sync
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'suppliers'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.suppliers;
    END IF;
  END IF;
END $$;
