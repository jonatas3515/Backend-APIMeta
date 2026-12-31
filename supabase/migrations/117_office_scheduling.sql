-- ============================================================================
-- MIGRATION 117: Agendamento de atendimentos por escritorio
-- ============================================================================
-- Tres tabelas novas, todas backend-only (acesso exclusivo via service_role
-- nas APIs Next.js, que aplicam autenticacao e filtro de tenant):
--   1. office_availability  — grade semanal + parametros de agendamento
--   2. availability_blocks  — bloqueios pontuais (feriados locais/estaduais/
--      municipais, contratempos, ferias, horarios bloqueados manualmente)
--   3. appointments         — atendimentos agendados (manual ou assistente)
--
-- Anti-double-booking: constraint de exclusao com tstzrange impede QUALQUER
-- sobreposicao de intervalo para agendamentos 'confirmed' do mesmo escritorio
-- (manual + assistente + duas requisicoes simultaneas).
--
-- agenda_consolidada passa a expor 'appointment' como 4a fonte (e a coluna
-- appointment_id), preservando todas as colunas existentes.

-- ----------------------------------------------------------------------------
-- 1. CONFIGURACAO DE DISPONIBILIDADE POR ESCRITORIO (1 linha por escritorio)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.office_availability (
  office_id uuid PRIMARY KEY REFERENCES public.offices(id) ON DELETE RESTRICT,
  timezone text NOT NULL DEFAULT 'America/Sao_Paulo',
  slot_duration_minutes integer NOT NULL DEFAULT 60,
  min_notice_hours integer NOT NULL DEFAULT 2,
  booking_window_days integer NOT NULL DEFAULT 14,
  assistant_booking_enabled boolean NOT NULL DEFAULT false,
  -- Formato: { "1": [{"start":"08:00","end":"12:00"},{"start":"14:00","end":"18:00"}] }
  -- chave = dia da semana (0=domingo ... 6=sabado); ausente = dia sem atendimento
  weekly_hours jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT office_availability_timezone_supported
    CHECK (timezone = 'America/Sao_Paulo'),
  CONSTRAINT office_availability_slot_duration_range
    CHECK (slot_duration_minutes BETWEEN 15 AND 480),
  CONSTRAINT office_availability_min_notice_range
    CHECK (min_notice_hours BETWEEN 0 AND 168),
  CONSTRAINT office_availability_booking_window_range
    CHECK (booking_window_days BETWEEN 1 AND 90),
  CONSTRAINT office_availability_weekly_hours_object
    CHECK (jsonb_typeof(weekly_hours) = 'object'),
  CONSTRAINT office_availability_weekly_hours_size
    CHECK (octet_length(weekly_hours::text) <= 8192)
);

COMMENT ON TABLE public.office_availability IS 'Grade semanal de atendimento e parametros de agendamento por escritorio (1 linha por office_id).';
COMMENT ON COLUMN public.office_availability.weekly_hours IS 'Intervalos por dia da semana: {"1":[{"start":"08:00","end":"12:00"}]} — chave 0=dom..6=sab.';
COMMENT ON COLUMN public.office_availability.assistant_booking_enabled IS 'So true depois que a grade esta configurada; libera o assistente WhatsApp a oferecer/marcar horarios.';

DROP TRIGGER IF EXISTS trg_office_availability_updated_at ON public.office_availability;
CREATE TRIGGER trg_office_availability_updated_at
  BEFORE UPDATE ON public.office_availability
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.office_availability ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.office_availability FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.office_availability FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.office_availability TO service_role;

-- ----------------------------------------------------------------------------
-- 2. BLOQUEIOS DE AGENDA (feriados locais, contratempos, ferias)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.availability_blocks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  office_id uuid NOT NULL REFERENCES public.offices(id) ON DELETE RESTRICT,
  kind text NOT NULL DEFAULT 'block',
  label text NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  recurs_yearly boolean NOT NULL DEFAULT false,
  created_by_user_id uuid NULL REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT availability_blocks_kind_supported
    CHECK (kind IN ('block', 'holiday_local', 'holiday_state', 'holiday_municipal', 'vacation', 'personal')),
  CONSTRAINT availability_blocks_label_length
    CHECK (length(btrim(label)) BETWEEN 1 AND 160),
  CONSTRAINT availability_blocks_interval_positive
    CHECK (ends_at > starts_at)
);

COMMENT ON TABLE public.availability_blocks IS 'Bloqueios de agenda por escritorio: feriados locais/estaduais/municipais, ferias, contratempos e bloqueios manuais de horario.';
COMMENT ON COLUMN public.availability_blocks.recurs_yearly IS 'Quando true, o motor de disponibilidade reaplica o bloqueio no mesmo mes/dia a cada ano (feriados fixos locais).';

CREATE INDEX IF NOT EXISTS idx_availability_blocks_office_range
  ON public.availability_blocks (office_id, starts_at, ends_at);
CREATE INDEX IF NOT EXISTS idx_availability_blocks_office_recurring
  ON public.availability_blocks (office_id) WHERE recurs_yearly;

DROP TRIGGER IF EXISTS trg_availability_blocks_block_office_change ON public.availability_blocks;
CREATE TRIGGER trg_availability_blocks_block_office_change
  BEFORE UPDATE OF office_id ON public.availability_blocks
  FOR EACH ROW EXECUTE FUNCTION public.fn_block_office_id_change();

DROP TRIGGER IF EXISTS trg_availability_blocks_updated_at ON public.availability_blocks;
CREATE TRIGGER trg_availability_blocks_updated_at
  BEFORE UPDATE ON public.availability_blocks
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.availability_blocks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.availability_blocks FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.availability_blocks FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.availability_blocks TO service_role;

-- ----------------------------------------------------------------------------
-- 3. AGENDAMENTOS DE ATENDIMENTO
-- ----------------------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE IF NOT EXISTS public.appointments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  office_id uuid NOT NULL REFERENCES public.offices(id) ON DELETE RESTRICT,
  conversation_id uuid NULL REFERENCES public.conversations(id) ON DELETE SET NULL,
  client_name text NOT NULL,
  client_phone text NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'confirmed',
  origin text NOT NULL DEFAULT 'manual',
  notes text NULL,
  created_by_user_id uuid NULL REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT appointments_client_name_length
    CHECK (length(btrim(client_name)) BETWEEN 2 AND 160),
  CONSTRAINT appointments_interval_positive
    CHECK (ends_at > starts_at),
  CONSTRAINT appointments_status_supported
    CHECK (status IN ('confirmed', 'cancelled', 'completed', 'no_show')),
  CONSTRAINT appointments_origin_supported
    CHECK (origin IN ('manual', 'assistant')),
  CONSTRAINT appointments_notes_size
    CHECK (notes IS NULL OR octet_length(notes) <= 8192)
);

COMMENT ON TABLE public.appointments IS 'Atendimentos agendados com clientes; origem manual (painel) ou assistant (WhatsApp).';

-- Anti-double-booking real: impede sobreposicao de intervalos confirmados no
-- mesmo escritorio, mesmo com requisicoes simultaneas (exclusion constraint e
-- avaliada atomicamente pelo Postgres no COMMIT da transacao).
ALTER TABLE public.appointments
  ADD CONSTRAINT appointments_no_overlap_confirmed
  EXCLUDE USING gist (
    office_id WITH =,
    tstzrange(starts_at, ends_at) WITH &&
  ) WHERE (status = 'confirmed');

-- Custo baixo de deteccao de duplicata exata de inicio (complemento ao
-- exclusion constraint acima).
CREATE UNIQUE INDEX IF NOT EXISTS appointments_unique_start_confirmed
  ON public.appointments (office_id, starts_at)
  WHERE status = 'confirmed';

CREATE INDEX IF NOT EXISTS idx_appointments_office_range
  ON public.appointments (office_id, starts_at);
CREATE INDEX IF NOT EXISTS idx_appointments_conversation
  ON public.appointments (conversation_id) WHERE conversation_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_appointments_block_office_change ON public.appointments;
CREATE TRIGGER trg_appointments_block_office_change
  BEFORE UPDATE OF office_id ON public.appointments
  FOR EACH ROW EXECUTE FUNCTION public.fn_block_office_id_change();

DROP TRIGGER IF EXISTS trg_appointments_updated_at ON public.appointments;
CREATE TRIGGER trg_appointments_updated_at
  BEFORE UPDATE ON public.appointments
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.appointments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.appointments FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.appointments FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.appointments TO service_role;

-- ----------------------------------------------------------------------------
-- 4. AGENDA CONSOLIDADA: +appointments como 4a fonte (+ coluna appointment_id)
-- ----------------------------------------------------------------------------
DROP VIEW IF EXISTS agenda_consolidada CASCADE;
CREATE VIEW agenda_consolidada AS
SELECT
  'case_deadline'::text as item_type,
  c.id as case_id,
  NULL::UUID as reminder_id,
  NULL::UUID as appointment_id,
  c.conversation_id,
  c.title::text as title,
  c.deadline_date as event_date,
  NULL::TIME as event_time,
  c.deadline_type::text as event_type,
  c.notes::text as description,
  c.priority::text as priority,
  c.legal_area::text as legal_area,
  c.case_type::text as case_type,
  c.municipality::text as municipality,
  c.agency::text as agency,
  c.client_role::text as client_role,
  c.status::text as status,
  c.created_at,
  c.office_id
FROM cases c
WHERE c.deadline_date IS NOT NULL
  AND c.status NOT IN ('encerrado', 'cancelado')

UNION ALL

SELECT
  'reminder'::text as item_type,
  cr.case_id,
  cr.id as reminder_id,
  NULL::UUID as appointment_id,
  cr.conversation_id,
  cr.title::text as title,
  (cr.scheduled_for AT TIME ZONE 'America/Sao_Paulo')::DATE as event_date,
  (cr.scheduled_for AT TIME ZONE 'America/Sao_Paulo')::TIME as event_time,
  cr.reminder_type::text as event_type,
  cr.message::text as description,
  cr.priority::text as priority,
  c.legal_area::text as legal_area,
  c.case_type::text as case_type,
  c.municipality::text as municipality,
  c.agency::text as agency,
  c.client_role::text as client_role,
  c.status::text as status,
  cr.created_at,
  COALESCE(cr.office_id, c.office_id) as office_id
FROM chat_reminders cr
LEFT JOIN conversations c ON cr.conversation_id = c.id
WHERE cr.status = 'pending'
  AND (cr.scheduled_for AT TIME ZONE 'America/Sao_Paulo')::DATE >= (now() AT TIME ZONE 'America/Sao_Paulo')::DATE

UNION ALL

SELECT
  'case_event'::text as item_type,
  ce.case_id,
  NULL::UUID as reminder_id,
  NULL::UUID as appointment_id,
  c.id as conversation_id,
  ce.description::text as title,
  ce.event_date,
  ce.event_time,
  ce.event_type::text as event_type,
  ce.description::text as description,
  ce.priority::text as priority,
  c.legal_area::text as legal_area,
  c.case_type::text as case_type,
  c.municipality::text as municipality,
  c.agency::text as agency,
  c.client_role::text as client_role,
  c.status::text as status,
  ce.created_at,
  COALESCE(ce.office_id, c.office_id) as office_id
FROM case_events ce
JOIN cases c ON ce.case_id = c.id
WHERE ce.event_date >= CURRENT_DATE

UNION ALL

SELECT
  'appointment'::text as item_type,
  NULL::UUID as case_id,
  NULL::UUID as reminder_id,
  ap.id as appointment_id,
  ap.conversation_id,
  ('Atendimento: ' || ap.client_name)::text as title,
  (ap.starts_at AT TIME ZONE 'America/Sao_Paulo')::DATE as event_date,
  (ap.starts_at AT TIME ZONE 'America/Sao_Paulo')::TIME as event_time,
  'atendimento'::text as event_type,
  ap.notes::text as description,
  'media'::text as priority,
  NULL::text as legal_area,
  NULL::text as case_type,
  NULL::text as municipality,
  NULL::text as agency,
  NULL::text as client_role,
  ap.status::text as status,
  ap.created_at,
  ap.office_id
FROM appointments ap
WHERE ap.status IN ('confirmed', 'completed', 'no_show');

COMMENT ON VIEW agenda_consolidada IS 'View que consolida prazos de cases, lembretes, eventos de caso e agendamentos de atendimento em uma unica agenda';

-- O corpo da funcao nao gera dependencia DDL sobre a view: e preciso dropar a
-- assinatura antiga antes de recriar com a nova coluna appointment_id.
DROP FUNCTION IF EXISTS public.get_agenda(DATE, DATE, TEXT, TEXT, TEXT, TEXT, UUID);
CREATE OR REPLACE FUNCTION get_agenda(
  p_start_date DATE,
  p_end_date DATE,
  p_legal_area TEXT DEFAULT NULL,
  p_municipality TEXT DEFAULT NULL,
  p_agency TEXT DEFAULT NULL,
  p_priority TEXT DEFAULT NULL,
  p_office_id UUID DEFAULT NULL
)
RETURNS TABLE (
  item_type TEXT,
  case_id UUID,
  reminder_id UUID,
  appointment_id UUID,
  conversation_id UUID,
  title TEXT,
  event_date DATE,
  event_time TIME,
  event_type TEXT,
  description TEXT,
  priority TEXT,
  legal_area TEXT,
  case_type TEXT,
  municipality TEXT,
  agency TEXT,
  client_role TEXT,
  status TEXT,
  created_at TIMESTAMPTZ,
  office_id UUID
) AS $$
BEGIN
  RETURN QUERY
  SELECT
    ac.item_type,
    ac.case_id,
    ac.reminder_id,
    ac.appointment_id,
    ac.conversation_id,
    ac.title,
    ac.event_date,
    ac.event_time,
    ac.event_type,
    ac.description,
    ac.priority,
    ac.legal_area,
    ac.case_type,
    ac.municipality,
    ac.agency,
    ac.client_role,
    ac.status,
    ac.created_at,
    ac.office_id
  FROM agenda_consolidada ac
  WHERE ac.event_date >= p_start_date
    AND ac.event_date <= p_end_date
    AND (p_legal_area IS NULL OR LOWER(ac.legal_area) = LOWER(p_legal_area))
    AND (p_municipality IS NULL OR LOWER(ac.municipality) = LOWER(p_municipality))
    AND (p_agency IS NULL OR LOWER(ac.agency) = LOWER(p_agency))
    AND (p_priority IS NULL OR LOWER(ac.priority) = LOWER(p_priority))
    AND (p_office_id IS NULL OR ac.office_id = p_office_id)
  ORDER BY ac.event_date ASC, ac.event_time ASC NULLS LAST;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- A view foi dropada e recriada; restaura os grants endurecidos (padrao 094).
REVOKE SELECT ON public.agenda_consolidada FROM PUBLIC;
REVOKE SELECT ON public.agenda_consolidada FROM anon;
REVOKE SELECT ON public.agenda_consolidada FROM authenticated;
GRANT SELECT ON public.agenda_consolidada TO service_role;

REVOKE EXECUTE ON FUNCTION public.get_agenda(
  DATE, DATE, TEXT, TEXT, TEXT, TEXT, UUID
) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.get_agenda(
  DATE, DATE, TEXT, TEXT, TEXT, TEXT, UUID
) FROM anon;
REVOKE EXECUTE ON FUNCTION public.get_agenda(
  DATE, DATE, TEXT, TEXT, TEXT, TEXT, UUID
) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.get_agenda(
  DATE, DATE, TEXT, TEXT, TEXT, TEXT, UUID
) TO service_role;

NOTIFY pgrst, 'reload schema';

-- ============================================================================
-- FIM DA MIGRATION
-- ============================================================================
