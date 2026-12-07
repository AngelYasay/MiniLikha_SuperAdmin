-- Remove deleted Staff Background columns and deprecated app_settings keys so database schema matches active system features

ALTER TABLE public.staff
  DROP COLUMN IF EXISTS bio,
  DROP COLUMN IF EXISTS education,
  DROP COLUMN IF EXISTS experience,
  DROP COLUMN IF EXISTS skills,
  DROP COLUMN IF EXISTS emergency;

UPDATE public.app_settings
SET
  business = COALESCE(business, '{}'::jsonb) - 'website' - 'threshold' - 'fiscal',
  preferences = COALESCE(preferences, '{}'::jsonb) - 'currency' - 'dateFormat' - 'language' - 'backup' - 'daily' - 'twoFa',
  updated_at = NOW();
