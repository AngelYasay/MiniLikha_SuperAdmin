-- Persist "Remember me" preference per admin session so remembered sessions stay signed in across browser restarts
ALTER TABLE public.admin_sessions
  ADD COLUMN IF NOT EXISTS remember_me BOOLEAN NOT NULL DEFAULT FALSE;
