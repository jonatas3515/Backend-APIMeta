ALTER TABLE public.calendar_synced_events
  DROP COLUMN IF EXISTS meet_enabled,
  DROP COLUMN IF EXISTS meet_link;
