-- The broad historical RLS policies on these legal tables did not check active status.
DO $$
DECLARE v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'case_insights', 'chat_clients', 'document_checklist_templates',
    'document_review_logs', 'document_signatures', 'document_templates',
    'fee_adjustment_rules', 'fee_service_catalog', 'fee_uploaded_tables',
    'knowledge_chunks', 'knowledge_query_logs', 'legal_routines',
    'messages', 'triage_history'
  ]
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS active_user_guard ON public.%I', v_table);
    EXECUTE format(
      'CREATE POLICY active_user_guard ON public.%I AS RESTRICTIVE FOR ALL TO authenticated
       USING (public.current_user_is_active())
       WITH CHECK (public.current_user_is_active())', v_table
    );
  END LOOP;
END;
$$;

-- Auth users without an office profile also operate the public website.
-- Deny storage writes only for explicitly deactivated office members.
CREATE FUNCTION public.current_user_not_disabled()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM public.users
    WHERE auth_user_id = auth.uid() AND is_active IS NOT TRUE
  );
$$;

DROP POLICY IF EXISTS disabled_office_user_guard ON storage.objects;
CREATE POLICY disabled_office_user_guard ON storage.objects
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (public.current_user_not_disabled())
  WITH CHECK (public.current_user_not_disabled());

-- Serialize last-admin checks across concurrent updates in the same office.
CREATE FUNCTION public.fn_guard_last_active_office_admin()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF OLD.role = 'admin' AND OLD.is_active IS TRUE
     AND (NEW.role <> 'admin' OR NEW.is_active IS NOT TRUE) THEN
    PERFORM 1 FROM public.offices WHERE id = OLD.office_id FOR UPDATE;
    IF NOT EXISTS (
      SELECT 1 FROM public.users
      WHERE id <> OLD.id AND office_id = OLD.office_id
        AND role = 'admin' AND is_active IS TRUE
    ) THEN
      RAISE EXCEPTION 'O ultimo administrador ativo deve permanecer no escritorio.'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_users_guard_last_active_admin
BEFORE UPDATE OF role, is_active ON public.users
FOR EACH ROW EXECUTE FUNCTION public.fn_guard_last_active_office_admin();

NOTIFY pgrst, 'reload schema';
