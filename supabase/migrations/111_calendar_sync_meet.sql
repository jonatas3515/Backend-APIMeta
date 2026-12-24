-- 111: Google Meet nos eventos sincronizados
-- Permite marcar uma vinculação de sync para gerar sala Meet (conferenceData)
-- no evento do Google Calendar e guarda o link retornado.

ALTER TABLE public.calendar_synced_events
  ADD COLUMN IF NOT EXISTS meet_enabled BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS meet_link TEXT;

COMMENT ON COLUMN public.calendar_synced_events.meet_enabled IS 'Evento sincronizado deve ter sala Google Meet (conferenceData) vinculada';
COMMENT ON COLUMN public.calendar_synced_events.meet_link IS 'URL da sala Google Meet gerada (https://meet.google.com/...)';
