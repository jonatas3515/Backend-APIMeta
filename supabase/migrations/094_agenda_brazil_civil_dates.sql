-- Migration 094: interpret reminder timestamps as Brazil civil dates in agenda.
-- chat_reminders.scheduled_for is timestamptz; casting it directly to DATE uses
-- the database timezone and can move evening reminders to the wrong operational day.

DROP VIEW IF EXISTS agenda_consolidada CASCADE;
CREATE VIEW agenda_consolidada AS
SELECT
  'case_deadline'::text as item_type,
  c.id as case_id,
  NULL::UUID as reminder_id,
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
  c.conversation_id,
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
WHERE ce.event_date >= CURRENT_DATE;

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

-- The view is dropped and recreated above; explicitly restore the hardened grants.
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

-- Also close the legacy six-argument overload left behind by earlier migrations.
REVOKE EXECUTE ON FUNCTION public.get_agenda(
  DATE, DATE, VARCHAR, VARCHAR, VARCHAR, VARCHAR
) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.get_agenda(
  DATE, DATE, VARCHAR, VARCHAR, VARCHAR, VARCHAR
) FROM anon;
REVOKE EXECUTE ON FUNCTION public.get_agenda(
  DATE, DATE, VARCHAR, VARCHAR, VARCHAR, VARCHAR
) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.get_agenda(
  DATE, DATE, VARCHAR, VARCHAR, VARCHAR, VARCHAR
) TO service_role;
