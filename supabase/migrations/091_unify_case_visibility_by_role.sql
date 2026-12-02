-- Official case visibility for browser queries:
-- admin/advogado see the whole office; estagiario sees cases assigned directly
-- or through the conversation assigned to them. Tenant isolation remains in force.
CREATE OR REPLACE FUNCTION public.current_user_can_access_case(
  p_assigned_user_id uuid,
  p_conversation_id uuid
)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT COALESCE((
    SELECT
      public.user_is_platform_master(u.is_master, u.email)
      OR u.role IN ('admin', 'advogado')
      OR u.id = p_assigned_user_id
      OR EXISTS (
        SELECT 1 FROM public.conversations c
        WHERE c.id = p_conversation_id
          AND c.assigned_user_id = u.id
      )
    FROM public.users u
    WHERE u.auth_user_id = auth.uid()
      AND u.is_active IS TRUE
    LIMIT 1
  ), false);
$$;

DROP POLICY IF EXISTS cases_role_visibility_guard ON public.cases;
CREATE POLICY cases_role_visibility_guard ON public.cases
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.current_user_can_access_case(assigned_user_id, conversation_id)));

REVOKE ALL ON FUNCTION public.current_user_can_access_case(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_user_can_access_case(uuid, uuid) TO authenticated, service_role;
NOTIFY pgrst, 'reload schema';
