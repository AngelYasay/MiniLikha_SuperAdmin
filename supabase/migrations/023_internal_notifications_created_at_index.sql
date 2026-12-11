CREATE INDEX IF NOT EXISTS idx_internal_notifications_created_at
  ON minilikha_internal.notifications(created_at DESC);
